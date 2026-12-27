'use strict';

/**
 * Judging core — the logic a judge's tablet drives.
 *
 * WDSF requirements covered:
 *   7.2  judge sees couples heat by heat
 *   7.3  show a checksum of the marks (computed on device)
 *   7.4  confirm marks after each dance
 *   7.6/7.7 helpmarks (remember-only, NOT a recall)
 *   7.10 marks immutable after confirmation (reopen = chairman only)
 *   7.22 checksum computed locally, not fetched from server
 *   5.5  number of marks for next round is configurable (recall_count)
 *
 * FINAL round       : judge gives each couple a unique place 1..N.
 * BATTLES           : judge gives one cross in every pair, to the winner.
 * INTERMEDIATE round: judge gives crosses to exactly `recall_count` couples.
 */

const { audit } = require('../db');
const { isBattle } = require('./battle');
const { UserError } = require('./errors');

/* ---- read: the marking view for one judge on one dance ------------ */
async function getMarkingView(db, roundDanceId, officialId) {
  const [rd, couples, cs] = await db.together(() => db
    .prepare(
      `SELECT rd.id, rd.dance_code, rd.round_id, r.kind, r.recall_count, r.category_id, c.judging_system
       FROM round_dance rd JOIN round r ON r.id = rd.round_id JOIN category c ON c.id = r.category_id
       WHERE rd.id=?`
    )
    .get(roundDanceId), () => db
    .prepare(
      `SELECT he.heat_number, e.id AS entry_id, e.start_number, e.name1, e.name2, e.status,
              m.place, m.cross_mark, m.is_helpmark, m.confirmed_at,
              m.score_tq, m.score_mm, m.score_ps, m.score_cp, m.grade_score
       FROM heat_entry he
       JOIN entry e ON e.id = he.entry_id
       LEFT JOIN mark m ON m.entry_id = e.id AND m.round_dance_id = he.round_dance_id
                       AND m.official_id = ?
       WHERE he.round_dance_id = ?
       ORDER BY he.heat_number, he.order_index, e.start_number`
    )
    .all(officialId, roundDanceId), () => db
    .prepare('SELECT value, signed_at FROM checksum WHERE round_dance_id=? AND official_id=?')
    .get(roundDanceId, officialId));
  if (!rd) throw new Error('round_dance not found');
  const judgingSystem = rd.judging_system;

  const battle = isBattle({ judging_system: judgingSystem }, rd.kind);
  const heats = {};
  let confirmed = false;
  for (const c of couples) {
    if (c.confirmed_at) confirmed = true;
    (heats[c.heat_number] ||= []).push({
      entry_id: c.entry_id,
      number: c.start_number,
      name: c.name2 ? `${c.name1} & ${c.name2}` : c.name1,
      status: c.status,
      place: c.place ?? null,
      cross: !!c.cross_mark,
      help: c.is_helpmark ?? 0,
      score_tq: c.score_tq ?? null,
      score_mm: c.score_mm ?? null,
      score_ps: c.score_ps ?? null,
      score_cp: c.score_cp ?? null,
      grade_score: c.grade_score ?? null,
  });
  }

  const numCouples = couples.length;
  const pairs = Object.values(heats).filter((h) => h.length > 1).length;
  // someone without an opponent goes on without being judged
  if (battle) for (const [n, h] of Object.entries(heats)) if (h.length < 2) delete heats[n];
  const isFinal = String(rd.kind).toLowerCase() === 'final' && !battle;
  const isGrading = String(rd.kind).toLowerCase() === 'grading' || judgingSystem === 'grading';
  const target = battle ? pairs : isFinal ? numCouples : rd.recall_count;

  return {
    round_dance_id: roundDanceId,
    dance: rd.dance_code,
    kind: rd.kind,
    isFinal,
    battle,
    isGrading,
    gradingScaleMax: 3,
    target,               // final: place 1..N ; intermediate: crosses to give
    numCouples,
    confirmed,
    checksum: cs ? cs.value : null,
    signed: cs ? !!cs.signed_at : false,
    heats,
    judgingSystem,
  };
}

/* ---- guard: is this dance locked for this judge? ------------------ */
async function isConfirmed(db, roundDanceId, officialId) {
  const row = await db
    .prepare(
      `SELECT 1 FROM mark WHERE round_dance_id=? AND official_id=? AND confirmed_at IS NOT NULL LIMIT 1`
    )
    .get(roundDanceId, officialId);
  return !!row;
}

async function upsertMark(db, roundDanceId, officialId, entryId, fields) {
  const cols = Object.keys(fields);
  await db.prepare(
    `INSERT INTO mark (round_dance_id, official_id, entry_id, ${cols.join(', ')})
     VALUES (?,?,?,${cols.map(() => '?').join(',')})
     ON CONFLICT (round_dance_id, official_id, entry_id)
     DO UPDATE SET ${cols.map((c) => `${c}=excluded.${c}`).join(', ')}`
  ).run(roundDanceId, officialId, entryId, ...Object.values(fields));
}

/**
 * Run one change to a judge's marks for a dance. Changes for the same judge and
 * dance wait for each other, so fast taps cannot exceed the limit or slip in
 * after a confirmation. Confirmed marks are not touched.
 */
function changeMarks(db, roundDanceId, officialId, fn) {
  return db.lockTx(`marks:${roundDanceId}:${officialId}`, async () => {
    if (await isConfirmed(db, roundDanceId, officialId)) return { ok: false, reason: 'locked' };
    return (await fn()) || { ok: true };
  });
}

/* ---- write: set a place (final). Place is unique -> swaps out. ---- */
function setPlace(db, roundDanceId, officialId, entryId, place) {
  return changeMarks(db, roundDanceId, officialId, async () => {
    // clear this place from any other couple this judge gave it to
    await db.prepare(
      `UPDATE mark SET place=NULL
       WHERE round_dance_id=? AND official_id=? AND place=? AND entry_id<>?`
    ).run(roundDanceId, officialId, place, entryId);
    await upsertMark(db, roundDanceId, officialId, entryId, { place });
  });
}

/* ---- write: toggle a cross (intermediate). Enforces target cap. --- */
function setCross(db, roundDanceId, officialId, entryId, value) {
  return changeMarks(db, roundDanceId, officialId, async () => {
    if (value) {
      const view = await getMarkingView(db, roundDanceId, officialId);
      if (view.battle) { // one winner in a pair
        const pair = Object.values(view.heats).find((h) => h.some((c) => c.entry_id === entryId));
        if (!pair) return { ok: false, reason: 'not-judged' };
        for (const c of pair) if (c.cross && c.entry_id !== entryId) await upsertMark(db, roundDanceId, officialId, c.entry_id, { cross_mark: 0 });
        return upsertMark(db, roundDanceId, officialId, entryId, { cross_mark: 1 });
      }
      const crossed = Object.values(view.heats).flat().filter((c) => c.cross);
      if (!crossed.some((c) => c.entry_id === entryId) && crossed.length >= view.target) {
        return { ok: false, reason: 'limit', target: view.target };
      }
    }
    await upsertMark(db, roundDanceId, officialId, entryId, { cross_mark: value ? 1 : 0 });
  });
}

/* ---- write: toggle helpmark (independent, never a recall) --------- */
function setHelp(db, roundDanceId, officialId, entryId, value) {
  return changeMarks(db, roundDanceId, officialId, () =>
    upsertMark(db, roundDanceId, officialId, entryId, { is_helpmark: parseInt(value, 10) || 0 }));
}

/* ---- checksum (computed from the judge's marks, on device) -------- */
function computeChecksum(view, marks) {
  if (view.isGrading || view.judgingSystem === 'grading') {
    const scores = marks.map((m) => m.grade_score).filter((s) => s != null);
    const complete = scores.length === view.numCouples && marks.length >= view.numCouples;
    const sum = scores.reduce((a, b) => a + b, 0);
    return {
      value: `Σ${sum.toFixed(1)}`,
      valid: complete,
      detail: { sum, complete, given: scores.length, expected: view.numCouples },
    };
  }
  if (view.isFinal && view.judgingSystem === 'js3.0') {
    const allScores = [];
    let complete = true;
    for (const m of marks) {
      if (m.score_tq == null || m.score_mm == null || m.score_ps == null || m.score_cp == null) {
        complete = false;
      } else {
        allScores.push(m.score_tq, m.score_mm, m.score_ps, m.score_cp);
      }
    }
    if (marks.length < view.numCouples) {
      complete = false;
    }
    const sum = allScores.reduce((a, b) => a + b, 0);
    return {
      value: `Σ${sum.toFixed(2)}`,
      valid: complete,
      detail: { sum, complete, expectedCount: view.numCouples * 4, actualCount: allScores.length },
    };
  }
  if (view.isFinal) {
    const places = marks.map((m) => m.place).filter((p) => p != null);
    const sum = places.reduce((a, b) => a + b, 0);
    const expected = (view.numCouples * (view.numCouples + 1)) / 2;
    const unique = new Set(places).size === places.length;
    const complete = places.length === view.numCouples;
    return {
      value: `Σ${sum}/${expected}`,
      valid: complete && unique && sum === expected,
      detail: { sum, expected, unique, complete, given: places.length },
    };
  }
  const crosses = marks.filter((m) => m.cross_mark).length;
  return {
    value: `×${crosses}/${view.target}`,
    valid: crosses === view.target,
    detail: { crosses, target: view.target },
  };
}

/* ---- write: set component scores (JS 3.0 points scoring) ----------- */
function setComponents(db, roundDanceId, officialId, entryId, scores) {
  return changeMarks(db, roundDanceId, officialId, () =>
    upsertMark(db, roundDanceId, officialId, entryId, {
      score_tq: scores.tq,
      score_mm: scores.mm,
      score_ps: scores.ps,
      score_cp: scores.cp,
    }));
}

/* ---- grading: a single numeric score per dancer ------------------ */
function setScore(db, roundDanceId, officialId, entryId, value) {
  const v = value == null || value === '' ? null : Number(value);
  return changeMarks(db, roundDanceId, officialId, () =>
    upsertMark(db, roundDanceId, officialId, entryId, { grade_score: v }));
}

/* ---- write: every mark of a dance at once ------------------------- *
 * The tablet keeps the marks and sends them all each time, so one message is
 * enough however fast a judge taps, and sending it twice changes nothing.
 * With `confirm` the marks are checked, locked and get their checksum.
 */
async function saveMarks(db, view, officialId, marks, { confirm = false } = {}) {
  const dance = view.round_dance_id;
  const judged = Object.values(view.heats).flat().map((c) => c.entry_id);
  const by = new Map(marks.map((m) => [m.entry_id, m]));
  if (by.size !== marks.length || by.size !== judged.length || judged.some((id) => !by.has(id))) throw new UserError('error_marks_changed', 409);

  const crosses = marks.filter((m) => m.cross_mark).length;
  const places = marks.map((m) => m.place).filter((p) => p != null);
  if (!view.isFinal && !view.isGrading && crosses > view.target) return { ok: false, reason: 'limit', target: view.target };
  if (view.battle && Object.values(view.heats).some((pair) => pair.filter((c) => by.get(c.entry_id).cross_mark).length > 1)) return { ok: false, reason: 'limit', target: 1 };
  if (new Set(places).size !== places.length || places.some((p) => p > view.numCouples)) throw new UserError('error_marks_changed', 409);
  const sum = computeChecksum(view, marks);
  if (confirm && !sum.valid) return { ok: false, reason: 'invalid', checksum: sum };

  const col = (k) => marks.map((m) => m[k] ?? null);
  const COLS = ['place', 'cross_mark', 'is_helpmark', 'grade_score', 'score_tq', 'score_mm', 'score_ps', 'score_cp'];
  const saved = await db.lockTx(`marks:${dance}:${officialId}`, () => db.prepare(
    `WITH put AS (
       INSERT INTO mark (round_dance_id, official_id, confirmed_at, entry_id, ${COLS.join(', ')})
       SELECT ?::bigint, ?::bigint, CASE WHEN ?::boolean THEN now() END, v.*
       FROM unnest(?::bigint[], ?::int[], ?::int[], ?::int[], ?::float8[], ?::float8[], ?::float8[], ?::float8[], ?::float8[]) v
       WHERE NOT EXISTS (SELECT 1 FROM mark WHERE round_dance_id=?::bigint AND official_id=?::bigint AND confirmed_at IS NOT NULL)
       ON CONFLICT (round_dance_id, official_id, entry_id)
       DO UPDATE SET confirmed_at=excluded.confirmed_at, ${COLS.map((c) => `${c}=excluded.${c}`).join(', ')}
       RETURNING 1)
     ${confirm ? `, sum AS (
       INSERT INTO checksum (round_dance_id, official_id, value) SELECT ?::bigint, ?::bigint, ? WHERE EXISTS (SELECT 1 FROM put)
       ON CONFLICT (round_dance_id, official_id) DO UPDATE SET value=excluded.value)
     , log AS (
       INSERT INTO audit_log (competition_id, actor, action, detail) SELECT ?::bigint, ?, 'mark.confirm', ?::jsonb WHERE EXISTS (SELECT 1 FROM put))` : ''}
     SELECT COUNT(*) AS n FROM put`
  ).get(dance, officialId, confirm, col('entry_id'), ...COLS.map(col), dance, officialId,
    ...(confirm ? [dance, officialId, sum.value, db.competitionId, String(officialId), JSON.stringify({ roundDanceId: dance, checksum: sum.value })] : [])));
  if (!saved.n) {
    // the answer to an earlier confirmation was lost on the way and the tablet asks again
    const was = confirm && await db.prepare('SELECT value FROM checksum WHERE round_dance_id=? AND official_id=?').get(dance, officialId);
    if (was?.value !== sum.value) return { ok: false, reason: 'locked' };
  }
  return { ok: true, ...(confirm ? { checksum: sum, confirmedAt: true } : {}) };
}

/* ---- confirm a dance: validate, store checksum, lock marks -------- */
function confirmDance(db, roundDanceId, officialId) {
  return db.lockTx(`marks:${roundDanceId}:${officialId}`, async () => {
    const view = await getMarkingView(db, roundDanceId, officialId);
    const marks = await db
      .prepare('SELECT place, cross_mark, score_tq, score_mm, score_ps, score_cp, grade_score FROM mark WHERE round_dance_id=? AND official_id=?')
      .all(roundDanceId, officialId);
    const cs = computeChecksum(view, marks);
    if (!cs.valid) return { ok: false, reason: 'invalid', checksum: cs };

    await db.prepare(
      'UPDATE mark SET confirmed_at=now() WHERE round_dance_id=? AND official_id=?'
    ).run(roundDanceId, officialId);
    await db.prepare(
      `INSERT INTO checksum (round_dance_id, official_id, value)
       VALUES (?,?,?)
       ON CONFLICT(round_dance_id, official_id) DO UPDATE SET value=excluded.value`
    ).run(roundDanceId, officialId, cs.value);
    await audit(db, officialId, 'mark.confirm', { roundDanceId, checksum: cs.value });
    return { ok: true, checksum: cs, confirmedAt: true };
  });
}

/* ---- judge signs the checksum (WDSF 7.5 digital signature) -------- */
async function signChecksum(db, roundDanceId, officialId, signatureBlob) {
  const signedAt = new Date();
  const r = await db
    .prepare(
      'UPDATE checksum SET signed_at=?, signature_blob=? WHERE round_dance_id=? AND official_id=?'
    )
    .run(signedAt, signatureBlob ?? null, roundDanceId, officialId);
  if (r.changes === 0) return { ok: false, reason: 'no-checksum' };
  await audit(db, officialId, 'checksum.sign', { roundDanceId });
  return { ok: true, signedAt };
}

/* ---- chairman reopens a confirmed dance (WDSF 1.1 / 7.10) --------- */
async function reopenDance(db, roundDanceId, officialId, actor = 'chairman') {
  await db.tx(async () => {
    await db.prepare(
      'UPDATE mark SET confirmed_at=NULL WHERE round_dance_id=? AND official_id=?'
    ).run(roundDanceId, officialId);
    await db.prepare(
      'DELETE FROM checksum WHERE round_dance_id=? AND official_id=?'
    ).run(roundDanceId, officialId);
    await audit(db, actor, 'mark.reopen', { roundDanceId, officialId });
  });
  return { ok: true };
}

module.exports = {
  getMarkingView, setPlace, setCross, setHelp, setComponents, setScore, saveMarks,
  confirmDance, signChecksum, reopenDance, computeChecksum,
};
