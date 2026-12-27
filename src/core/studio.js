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
const registration = require('./registration');
const battle = require('./battle');
const { shortPin } = require('./officials');

const MAX_DANCERS = 200;
const MAX_JUDGES = 15;
const MAX_CATEGORIES = 200;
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

/** Add dancers by hand. They get numbers at once, unless registration is still open. */
async function addDancers(db, catId, value) {
  const list = lines(value);
  if (!list.length) throw new UserError('Add at least one dancer');
  if (await db.prepare('SELECT 1 FROM round WHERE category_id=? LIMIT 1').get(catId)) {
    throw new UserError('This category has already started', 409);
  }
  const { n } = await db.prepare('SELECT COUNT(*) n FROM entry WHERE category_id=?').get(catId);
  if (n + list.length > MAX_DANCERS) throw new UserError(`No more than ${MAX_DANCERS} dancers in a category`);
  const { participants } = await db.prepare('SELECT participants FROM category WHERE id=?').get(catId);
  const people = list.map((line) => {
    const { name1, name2 } = participants === 'group' ? { name1: tournament.text(line, 120), name2: null } : parseDancer(line);
    if (participants === 'couple' && !name2) throw new UserError('error_need_partner');
    if (participants === 'solo' && name2) throw new UserError('error_solo_only');
    return { name1, name2 };
  });
  await db.prepare(
    `INSERT INTO entry (competition_id, category_id, name1, name2, added_manually, status)
     SELECT ?::bigint, ?::bigint, name1, name2, 1, 'active' FROM unnest(?::text[], ?::text[]) WITH ORDINALITY v(name1, name2, n) ORDER BY n`
  ).run(db.competitionId, catId, people.map((p) => p.name1), people.map((p) => p.name2));
  const { registration_open } = await db.prepare('SELECT registration_open FROM competition WHERE id=?').get(db.competitionId);
  if (!registration_open) await registration.assignNumbers(db); // otherwise when it closes
}

async function addCategory(db, body = {}) {
  const { id } = await tournament.createCategory(db, {
    name: body.name, dances: body.dances, judging_system: body.judging_system,
    participants: body.participants, min_age: body.min_age, max_age: body.max_age, age_group: body.age_group,
  });
  await db.prepare('UPDATE category SET chairman_confirmed=1 WHERE id=?').run(id);
  if (lines(body.dancers).length) await addDancers(db, id, body.dancers);
  return { id };
}

/** Change a category that has not started; what the page does not send stays. */
async function updateCategory(db, id, body = {}) {
  if (await db.prepare('SELECT 1 FROM round WHERE category_id=? LIMIT 1').get(id)) {
    throw new UserError('This category has already started', 409);
  }
  const old = await db.prepare('SELECT * FROM category WHERE id=?').get(id);
  const kept = {};
  for (const key of ['name', 'dances', 'judging_system', 'participants', 'min_age', 'max_age']) if (body[key] !== undefined) kept[key] = body[key];
  await tournament.updateCategory(db, id, { ...old, ...kept, age_group: body.age_group });
}

/** Many categories at once, from the ready-made programme: all of them or none. */
function addCategories(db, list) {
  if (!Array.isArray(list) || !list.length) throw new UserError('Add at least one category');
  return db.tx(async () => {
    const { n } = await db.prepare('SELECT COUNT(*) n FROM category WHERE competition_id=?').get(db.competitionId);
    if (n + list.length > MAX_CATEGORIES) throw new UserError(`No more than ${MAX_CATEGORIES} categories`);
    for (const c of list) await addCategory(db, c);
  });
}

/** Day, time and entry fee of the categories sent. */
function saveProgramme(db, rows) {
  return db.tx(async () => {
    for (const r of Array.isArray(rows) ? rows : []) {
      const time = String(r.time ?? '').trim();
      if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new UserError('st_bad_time');
      const fee = Number(String(r.fee ?? '').trim().replace(',', '.') || 0);
      if (!(fee >= 0 && fee < 1e6)) throw new UserError('st_bad_fee');
      await db.prepare('UPDATE category SET starts_on=?, session_time=?, entry_fee=? WHERE id=? AND competition_id=?')
        .run(time ? tournament.dateOrNull(r.day) : null, time || null, fee, Number(r.id), db.competitionId);
    }
  });
}

/** Everything or nothing: a mistake in the form leaves no half-made tournament. */
function createTournament(db, organizerId, body) {
  return db.tx(async () => {
    const created = await tournament.createCompetition(db, organizerId, {
      name: body.name, event_date: body.event_date, location: body.location,
    });
    await db.prepare('UPDATE competition SET studio_mode=true WHERE id=?').run(created.id);
    const own = db.forCompetition(created.id);
    await registration.saveSettings(own, body.registration || {});
    if (body.category) await addCategory(own, body.category);
    if (body.categories?.length) await addCategories(own, body.categories);
    await addJudges(own, body.judges);
    return created;
  });
}

/** All the studio page shows, in one answer. */
async function state(db, comp, { isOnline, panelOf }) {
  const all = (sql) => db.prepare(sql).all(comp.id);
  const [judges, chairmen, answers, categories, entries, rounds, deadline] = await db.together(
    () => all("SELECT id, full_name, judge_letter, pin FROM official WHERE competition_id=? AND role='judge' ORDER BY judge_letter NULLS LAST, id"),
    () => all("SELECT id, full_name, pin FROM official WHERE competition_id=? AND role='chairman' ORDER BY id"),
    () => registration.answersByEntry(db),
    () => all('SELECT id, name, dances, judging_system, status, participants, age_group, min_age, max_age, starts_on, session_time, entry_fee FROM category WHERE competition_id=? ORDER BY category_order, id'),
    () => all(`SELECT id, category_id, start_number, name1, name2, studio_name FROM entry
     WHERE competition_id=? AND status<>'withdrawn' ORDER BY start_number NULLS LAST, id`),
    () => all(`SELECT r.id, r.category_id, r.kind, r.status, r.recall_count, r.active_judges_limit
     FROM round r JOIN category c ON c.id=r.category_id WHERE c.competition_id=? ORDER BY r.ordinal`),
    () => registration.deadlineDay(db, comp.id));

  for (const c of categories) {
    c.dances = tournament.dancesOf(c);
    c.dancers = entries.filter((e) => e.category_id === c.id).map(({ category_id, ...e }) => ({ ...e, answers: answers.get(e.id) || null }));
    c.rounds = rounds.filter((r) => r.category_id === c.id).map((r) => ({ id: r.id, kind: r.kind, label: roundLabel(r.kind), status: r.status }));
    const last = rounds.filter((r) => r.category_id === c.id).at(-1);
    if (!last || last.status === 'closed') continue;
    // who has confirmed which dance of the round being judged
    const [battles, dances, done, panel] = await db.together(
      () => (battle.isBattle(c, last.kind) ? battle.battlesOf(db, last.id) : null),
      () => db.prepare('SELECT id, dance_code FROM round_dance WHERE round_id=? ORDER BY dance_order').all(last.id),
      () => db.prepare('SELECT c.official_id, c.round_dance_id FROM checksum c JOIN round_dance d ON d.id=c.round_dance_id WHERE d.round_id=?').all(last.id),
      () => panelOf(db, last));
    if (battles) c.battles = battles;
    c.progress = {
      firstDance: dances[0]?.id ?? null,
      judges: panel.map((j) => ({
        id: j.id, name: j.full_name, total: dances.length,
        done: done.filter((x) => x.official_id === j.id).length,
      })),
    };
  }
  return {
    competition: {
      id: comp.id, name: comp.name, event_date: comp.event_date, location: comp.location, studio_mode: comp.studio_mode,
      results_public: comp.results_public, public_slug: comp.public_slug, join_code: comp.join_code, listed: comp.listed, description: comp.description,
    },
    registration: {
      open: registration.isOpen(comp), opened: !!comp.registration_opened_at,
      deadline: deadline,
      fields: comp.registration_fields, asked: registration.askedFields(comp, categories),
      list_public: comp.registration_list_public,
    },
    chairmen: chairmen.map((c) => ({ id: c.id, name: c.full_name, passcode: c.pin, pin: shortPin(c.pin), online: isOnline(c.id) })),
    judges: judges.map((j) => ({ id: j.id, name: j.full_name, letter: j.judge_letter, online: isOnline(j.id), passcode: j.pin, pin: shortPin(j.pin) })),
    categories,
  };
}

module.exports = { finalists, parseDancer, addJudges, addDancers, addCategory, addCategories, updateCategory, saveProgramme, createTournament, state };
