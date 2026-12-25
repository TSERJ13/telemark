'use strict';

/**
 * Studio mode: a whole small tournament from one form.
 * Categories are ready to start as soon as they are created (confirmed and
 * numbered), so the organizer has a single next step at any time.
 */

const { roundLabel } = require('../db');
const { UserError } = require('./errors');
const tournament = require('./tournament');
const officials = require('./officials');

const MAX_DANCERS = 200;
const MAX_JUDGES = 15;
// Up to 8 go straight to the final; from 9 on, a semifinal recalls 6.
const finalists = (dancers) => (dancers <= 8 ? 8 : 6);

/** Lines of text or an array -> trimmed, non-empty strings. */
const lines = (v) => (Array.isArray(v) ? v : String(v ?? '').split('\n'))
  .map((s) => String(s ?? '').trim()).filter(Boolean);

/** "Nino & Giorgi" -> [Nino, Giorgi]; a single name is a solo dancer. */
function parseDancer(line) {
  const [, first, second] = line.match(/^(.+?)(?:\s*[&+,/]\s*|\s+(?:და|and|и)\s+)(.+)$/i) || [null, line, null];
  return { name1: tournament.text(first, 120), name2: tournament.text(second, 120) };
}

async function addJudges(db, names) {
  const list = lines(names);
  const { n } = await db.prepare("SELECT COUNT(*) n FROM official WHERE competition_id=? AND role='judge'").get(db.competitionId);
  if (n + list.length > MAX_JUDGES) throw new UserError(`No more than ${MAX_JUDGES} judges`);
  for (const name of list) {
    await db.prepare(
      "INSERT INTO official (competition_id, full_name, role, judge_letter, pin) VALUES (?,?,'judge',?,?)"
    ).run(db.competitionId, tournament.text(name, 120), await officials.freeLetter(db), await officials.freePin(db));
  }
}

/** Add dancers with the next free numbers of the tournament. */
async function addDancers(db, catId, value) {
  const list = lines(value);
  if (!list.length) throw new UserError('Add at least one dancer');
  if (await db.prepare('SELECT 1 FROM round WHERE category_id=? LIMIT 1').get(catId)) {
    throw new UserError('This category has already started', 409);
  }
  const { n } = await db.prepare('SELECT COUNT(*) n FROM entry WHERE category_id=?').get(catId);
  if (n + list.length > MAX_DANCERS) throw new UserError(`No more than ${MAX_DANCERS} dancers in a category`);
  let { last } = await db.prepare('SELECT COALESCE(MAX(start_number),0) AS last FROM entry WHERE competition_id=?').get(db.competitionId);
  for (const line of list) {
    const { name1, name2 } = parseDancer(line);
    await db.prepare(
      `INSERT INTO entry (competition_id, category_id, name1, name2, start_number, added_manually, status)
       VALUES (?,?,?,?,?,1,'active')`
    ).run(db.competitionId, catId, name1, name2, ++last);
  }
}

async function addCategory(db, body = {}) {
  const { id } = await tournament.createCategory(db, {
    name: body.name, dances: body.dances, judging_system: body.judging_system,
  });
  await db.prepare('UPDATE category SET chairman_confirmed=1 WHERE id=?').run(id);
  await addDancers(db, id, body.dancers);
  return { id };
}

/** Everything or nothing: a mistake in the form leaves no half-made tournament. */
function createTournament(db, organizerId, body) {
  return db.tx(async () => {
    const created = await tournament.createCompetition(db, organizerId, {
      name: body.name, event_date: body.event_date, location: body.location,
    });
    await db.prepare('UPDATE competition SET studio_mode=true WHERE id=?').run(created.id);
    const own = db.forCompetition(created.id);
    await addCategory(own, body.category);
    await addJudges(own, body.judges);
    return created;
  });
}

/** All the studio page shows, in one answer. */
async function state(db, comp, { isOnline, panelOf }) {
  const all = (sql) => db.prepare(sql).all(comp.id);
  const judges = await all(
    "SELECT id, full_name, judge_letter, pin FROM official WHERE competition_id=? AND role='judge' ORDER BY judge_letter NULLS LAST, id");
  const categories = await all(
    `SELECT id, name, dances, judging_system, status FROM category WHERE competition_id=? ORDER BY category_order, id`);
  const entries = await all(
    `SELECT id, category_id, start_number, name1, name2 FROM entry
     WHERE competition_id=? AND status<>'withdrawn' ORDER BY start_number NULLS LAST, id`);
  const rounds = await all(
    `SELECT r.id, r.category_id, r.kind, r.status, r.recall_count, r.active_judges_limit
     FROM round r JOIN category c ON c.id=r.category_id WHERE c.competition_id=? ORDER BY r.ordinal`);

  for (const c of categories) {
    c.dances = tournament.dancesOf(c);
    c.dancers = entries.filter((e) => e.category_id === c.id).map(({ id, start_number, name1, name2 }) => ({ id, start_number, name1, name2 }));
    c.rounds = rounds.filter((r) => r.category_id === c.id).map((r) => ({ id: r.id, kind: r.kind, label: roundLabel(r.kind), status: r.status }));
    const last = rounds.filter((r) => r.category_id === c.id).at(-1);
    if (!last || last.status === 'closed') continue;
    // who has confirmed which dance of the round being judged
    const dances = await db.prepare('SELECT id, dance_code FROM round_dance WHERE round_id=? ORDER BY dance_order').all(last.id);
    const done = await db.prepare(
      'SELECT c.official_id, c.round_dance_id FROM checksum c JOIN round_dance d ON d.id=c.round_dance_id WHERE d.round_id=?').all(last.id);
    c.progress = {
      firstDance: dances[0]?.id ?? null,
      judges: (await panelOf(db, last)).map((j) => ({
        id: j.id, name: j.full_name, total: dances.length,
        done: done.filter((x) => x.official_id === j.id).length,
      })),
    };
  }
  return {
    competition: {
      id: comp.id, name: comp.name, event_date: comp.event_date, studio_mode: comp.studio_mode,
      results_public: comp.results_public, public_slug: comp.public_slug,
    },
    judges: judges.map((j) => ({ id: j.id, name: j.full_name, letter: j.judge_letter, online: isOnline(j.id), passcode: j.pin ? `${comp.join_code}${j.pin}` : null })),
    categories,
  };
}

module.exports = { finalists, parseDancer, addJudges, addDancers, addCategory, createTournament, state };
