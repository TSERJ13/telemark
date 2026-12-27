'use strict';

/**
 * Results — turns stored marks into placings via the skating engine.
 *
 *   computeRecall(db, roundId)  -> intermediate rounds (cross counting, rules 9-11)
 *   computeFinal(db, roundId)   -> final rounds (rules 1-8), writes placing + entry.final_place
 *
 * WDSF requirements: 2.1/2.2/2.4 (correct skating placing), 5.6 (redance flag).
 */

const skating = require('./skating');
const { UserError } = require('./errors');
const battle = require('./battle');

/* judges (officials) that participate, ordered by letter for stable columns */
async function judgesOf(db, competitionId) {
  return await db
    .prepare(
      `SELECT id, judge_letter FROM official
       WHERE competition_id=? AND role='judge'
       ORDER BY judge_letter`
    )
    .all(competitionId);
}

async function roundContext(db, roundId) {
  const round = await db.prepare('SELECT * FROM round WHERE id=?').get(roundId);
  if (!round) throw new Error('round not found');
  const [cat, dances, assigned, everyone] = await db.together(
    () => db.prepare('SELECT * FROM category WHERE id=?').get(round.category_id),
    () => db.prepare('SELECT * FROM round_dance WHERE round_id=? ORDER BY dance_order').all(roundId),
    () => db.prepare(`
      SELECT o.id, o.judge_letter FROM category_judge cj
      JOIN official o ON o.id = cj.official_id
      WHERE cj.category_id=? AND o.role='judge'
      ORDER BY o.judge_letter
    `).all(round.category_id),
    () => db.prepare(`
      SELECT id, judge_letter FROM official
      WHERE competition_id=(SELECT competition_id FROM category WHERE id=?) AND role='judge'
      ORDER BY judge_letter
    `).all(round.category_id));
  let judges = assigned.length ? assigned : everyone;
  if (round.active_judges_limit) {
    judges = judges.slice(0, round.active_judges_limit);
  }
  return { round, cat, dances, judges };
}

/* entries actually dancing this round (drawn into at least one dance) */
async function entriesInRound(db, roundId) {
  return await db
    .prepare(
      `SELECT DISTINCT e.id, e.start_number, e.name1, e.name2
       FROM heat_entry he
       JOIN round_dance rd ON rd.id = he.round_dance_id
       JOIN entry e ON e.id = he.entry_id
       WHERE rd.round_id=?
       ORDER BY e.start_number`
    )
    .all(roundId);
}

/**
 * All marks of a round in one query.
 * `get(roundDanceId, officialId, entryId)` returns that mark or undefined.
 */
async function loadMarks(db, roundId) {
  const rows = await db.prepare(
    `SELECT m.* FROM mark m JOIN round_dance rd ON rd.id = m.round_dance_id WHERE rd.round_id=?`
  ).all(roundId);
  const map = new Map(rows.map((m) => [`${m.round_dance_id}:${m.official_id}:${m.entry_id}`, m]));
  return { rows, get: (dance, official, entry) => map.get(`${dance}:${official}:${entry}`) };
}

/**
 * The database is a network trip away, so a result is written with one statement:
 * everything or nothing, and as fast for a hundred dancers as for one.
 */
const AUDIT = 'INSERT INTO audit_log (competition_id, actor, action, detail) VALUES (?::bigint, ?, ?, ?::jsonb)';

/** Who goes on; the round is closed. rows: [{ id, crosses, recalled, tie }] */
function saveRecall(db, roundId, rows, { action, detail }) {
  const ids = rows.map((r) => r.id);
  return db.prepare(
    `WITH gone AS (DELETE FROM recall_result WHERE round_id=?::bigint AND entry_id <> ALL(?::bigint[])),
       put AS (INSERT INTO recall_result (round_id, entry_id, crosses, recalled, borderline_tie)
         SELECT ?::bigint, * FROM unnest(?::bigint[], ?::int[], ?::int[], ?::int[])
         ON CONFLICT (round_id, entry_id) DO UPDATE SET crosses=excluded.crosses, recalled=excluded.recalled, borderline_tie=excluded.borderline_tie),
       shut AS (UPDATE round SET status='closed' WHERE id=?::bigint)
     ${AUDIT}`
  ).run(roundId, ids, roundId, ids, rows.map((r) => r.crosses), rows.map((r) => (r.recalled ? 1 : 0)), rows.map((r) => (r.tie ? 1 : 0)), roundId,
    db.competitionId, 'system', action, JSON.stringify(detail));
}

/** Everyone's place; the round is closed and the category finished. rows: [{ id, place, tie }] */
function savePlaces(db, roundId, categoryId, rows, { action, detail }) {
  const ids = rows.map((r) => r.id);
  const places = rows.map((r) => r.place);
  return db.prepare(
    `WITH gone AS (DELETE FROM category_placing WHERE category_id=?::bigint AND entry_id <> ALL(?::bigint[])),
       put AS (INSERT INTO category_placing (category_id, entry_id, place, tie)
         SELECT ?::bigint, * FROM unnest(?::bigint[], ?::int[], ?::int[])
         ON CONFLICT (category_id, entry_id) DO UPDATE SET place=excluded.place, tie=excluded.tie, computed_at=now(), pushed_at=NULL),
       told AS (UPDATE entry e SET final_place=v.place FROM unnest(?::bigint[], ?::int[]) v(id, place) WHERE e.id=v.id),
       shut AS (UPDATE round SET status='closed' WHERE id=?::bigint),
       over AS (UPDATE category SET status='finished' WHERE id=?::bigint)
     ${AUDIT}`
  ).run(categoryId, ids, categoryId, ids, places, rows.map((r) => (r.tie ? 1 : 0)), ids, places, roundId, categoryId,
    db.competitionId, 'system', action, JSON.stringify(detail));
}

/* ---- INTERMEDIATE: recall by total crosses ------------------------ */
async function computeRecall(db, roundId) {
  const { round, cat, judges } = await roundContext(db, roundId);
  if (battle.isBattle(cat, round.kind)) return battle.compute(db, round, judges, await loadMarks(db, roundId), { saveRecall, savePlaces });
  if (!round.recall_count) throw new UserError('This round has no recall: compute it as a final');
  const [entries, marks] = await db.together(() => entriesInRound(db, roundId), () => loadMarks(db, roundId));
  const counted = new Set(judges.map((j) => j.id));

  const crosses = new Map();
  for (const m of marks.rows) {
    if (m.cross_mark && counted.has(m.official_id)) crosses.set(m.entry_id, (crosses.get(m.entry_id) || 0) + 1);
  }
  const couples = entries.map((e) => ({ id: e.id, crosses: crosses.get(e.id) || 0 }));

  const res = skating.recall(couples, round.recall_count);

  const tied = new Set(res.tiedAtCut);
  await saveRecall(db, roundId, res.ranked.map((r) => ({ id: r.id, crosses: r.crosses, recalled: r.recalled, tie: tied.has(r.id) })), {
    action: 'round.recall', detail: { roundId, recalled: res.recalled.length, borderlineTie: res.borderlineTie },
  });

  return {
    recalled: res.recalled,
    needsRedance: res.needsRedance,
    tiedAtCut: res.tiedAtCut,
    ranked: res.ranked,
  };
}

/* ---- FINAL: rules 1-8, write placing + final_place --------------- */
async function computeFinal(db, roundId) {
  const { round, cat, dances, judges } = await roundContext(db, roundId);
  if (battle.isBattle(cat, round.kind)) return battle.compute(db, round, judges, await loadMarks(db, roundId), { saveRecall, savePlaces });
  const [entries, marks] = await db.together(() => entriesInRound(db, roundId), () => loadMarks(db, roundId));

  if (cat.judging_system === 'grading' || round.kind === 'grading') {
    return await computeGradingResults(db, roundId, { round, cat, dances, judges, entries, marks });
  }

  if (cat.judging_system === 'js3.0') {
    const perDance = [];
    const couplesPoints = entries.map((e) => ({ id: e.id, total: 0 }));

    for (const rd of dances) {
      const dancePlacingCouples = entries.map((e) => {
        const componentSums = { tq: 0, mm: 0, ps: 0, cp: 0 };
        const componentCounts = { tq: 0, mm: 0, ps: 0, cp: 0 };

        for (const j of judges) {
          const m = marks.get(rd.id, j.id, e.id);
          if (m) {
            if (m.score_tq != null) { componentSums.tq += m.score_tq; componentCounts.tq++; }
            if (m.score_mm != null) { componentSums.mm += m.score_mm; componentCounts.mm++; }
            if (m.score_ps != null) { componentSums.ps += m.score_ps; componentCounts.ps++; }
            if (m.score_cp != null) { componentSums.cp += m.score_cp; componentCounts.cp++; }
          }
        }

        const tq = componentCounts.tq > 0 ? componentSums.tq / componentCounts.tq : 0;
        const mm = componentCounts.mm > 0 ? componentSums.mm / componentCounts.mm : 0;
        const ps = componentCounts.ps > 0 ? componentSums.ps / componentCounts.ps : 0;
        const cp = componentCounts.cp > 0 ? componentSums.cp / componentCounts.cp : 0;

        const danceTotal = tq + mm + ps + cp;

        const overallCouple = couplesPoints.find((cpVal) => cpVal.id === e.id);
        if (overallCouple) {
          overallCouple.total += danceTotal;
        }

        return {
          id: e.id,
          total: danceTotal,
        };
      });

      const dancePlacings = skating.placePointsFinal(dancePlacingCouples);
      perDance.push({
        name: rd.dance_code,
        placing: dancePlacings,
      });
    }

    const finalPlacings = skating.placePointsFinal(couplesPoints);

    await savePlaces(db, roundId, cat.id, finalPlacings, { action: 'round.final', detail: { roundId, placed: finalPlacings.length } });

    const numById = new Map(entries.map((e) => [e.id, e.start_number]));
    return {
      final: finalPlacings.map((r) => ({ ...r, number: numById.get(r.id) })),
      perDance,
    };
  }

  // build dances[] for the engine: each couple has a row of judge places
  const enginedances = dances.map((rd) => ({
    name: rd.dance_code,
    couples: entries.map((e) => ({
      id: e.id,
      marks: judges.map((j) => {
        const m = marks.get(rd.id, j.id, e.id);
        return m && m.place != null ? m.place : entries.length; // unmarked -> worst
      }),
    })),
  }));

  const { final, perDance } = skating.placeMultiDanceFinal(enginedances);

  await savePlaces(db, roundId, cat.id, final, { action: 'round.final', detail: { roundId, placed: final.length } });

  // attach start numbers for display
  const numById = new Map(entries.map((e) => [e.id, e.start_number]));
  return {
    final: final.map((r) => ({ ...r, number: numById.get(r.id) })),
    perDance,
  };
}

/* ---- GRADING: average scores -> grades (no ranking) -------------- */
async function computeGradingResults(db, roundId, ctx) {
  const grading = require('./grading');
  const { dances, judges, entries, marks } = ctx;

  // Collect every score each dancer received, across all judges and dances.
  const rows = entries.map((e) => {
    const scores = [];
    for (const rd of dances) {
      for (const j of judges) {
        const m = marks.get(rd.id, j.id, e.id);
        if (m && m.grade_score != null) scores.push(m.grade_score);
      }
    }
    return { entry_id: e.id, scores };
  });

  const graded = grading.computeGrades(rows); // sorted by average desc

  await db.prepare(
    `WITH told AS (UPDATE entry e SET grade=v.grade, grade_average=v.average, final_place=v.place
         FROM unnest(?::bigint[], ?::text[], ?::float8[], ?::int[]) v(id, grade, average, place) WHERE e.id=v.id),
       shut AS (UPDATE round SET status='closed' WHERE id=?::bigint),
       over AS (UPDATE category SET status='finished' WHERE id=(SELECT category_id FROM round WHERE id=?::bigint))
     ${AUDIT}`
  ).run(graded.map((g) => g.entry_id), graded.map((g) => g.grade), graded.map((g) => g.average), graded.map((g, i) => i + 1), roundId, roundId,
    db.competitionId, 'scrutineer', 'grading.compute', JSON.stringify({ roundId, count: graded.length }));

  return {
    kind: 'grading',
    label: 'Grading',
    results: graded.map((g) => {
      const e = entries.find((x) => x.id === g.entry_id) || {};
      return {
        entry_id: g.entry_id,
        number: e.start_number,
        name: e.name2 ? `${e.name1} & ${e.name2}` : e.name1,
        average: g.average,
        grade: g.grade,
        label: g.label,
      };
    }),
  };
}

module.exports = { computeRecall, computeFinal, computeGradingResults, entriesInRound, judgesOf, loadMarks };
