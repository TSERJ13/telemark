'use strict';

/**
 * Registration by link: the organizer chooses what the form asks, dancers fill
 * it in, and each one lands in the chosen categories. Start numbers are given
 * when registration closes. Messages are keys, translated by the pages.
 */

const { audit } = require('../db');
const { UserError } = require('./errors');
const tournament = require('./tournament');
const { hasAgeLimit, fits, yearOf } = require('../../public/programme');

const MAX_PER_CATEGORY = 200;
// `person`: asked of each dancer; the others are asked once per form
const FIELDS = {
  birth_year: { person: true, max: 4 },
  licence:    { person: true, max: 40 },
  studio:     { max: 120 },
  coach:      { max: 120 },
  class:      { max: 40 },
  country:    { max: 60 },
  city:       { max: 60 },
  phone:      { max: 40 },
  email:      { max: 200 },
  note:       { max: 500 },
};
const DEFAULT_FIELDS = { birth_year: 'required', studio: 'required' };

const line = (v, max) => tournament.text(String(v ?? '').replace(/\s+/g, ' '), max);

/** Keep known fields that are asked: { studio: 'required', email: 'optional' }. */
function cleanFields(input) {
  const out = {};
  for (const key of Object.keys(FIELDS)) {
    if (['optional', 'required'].includes(input?.[key])) out[key] = input[key];
  }
  return out;
}

/** Fields of the form as dancers see it: an age limit always needs the birth year. */
const askedFields = (comp, categories) => ({
  ...comp.registration_fields,
  ...(categories.some((c) => hasAgeLimit(c) && c.participants !== 'group') ? { birth_year: 'required' } : {}),
});

const isOpen = (comp) => comp.registration_open
  && !(comp.registration_deadline && new Date(comp.registration_deadline) <= new Date());

/** The last day dancers can register, as the organizer typed it. */
async function deadlineDay(db, id) {
  const row = await db.prepare(
    `SELECT to_char((registration_deadline AT TIME ZONE timezone) - interval '1 day', 'YYYY-MM-DD') AS day
     FROM competition WHERE id=?`).get(id);
  return row?.day || null;
}

async function saveSettings(db, body) {
  const set = (sql, v) => db.prepare(`UPDATE competition SET ${sql} WHERE id=?`).run(v, db.competitionId);
  if (body.fields !== undefined) await set('registration_fields=?::jsonb', JSON.stringify(cleanFields(body.fields)));
  if (body.list_public !== undefined) await set('registration_list_public=?', !!body.list_public);
  if (body.deadline !== undefined) { // until the end of that day, where the tournament is
    await set('registration_deadline=((?::date + 1)::timestamp AT TIME ZONE timezone)', tournament.dateOrNull(body.deadline));
  }
}

/**
 * Give numbers to everyone who has none. Whoever dances in several categories
 * keeps one number in all of them.
 */
async function assignNumbers(db) {
  const rows = await db.prepare(
    `SELECT e.id, e.category_id, e.start_number, e.name1, e.name2, e.studio_name,
            (SELECT r.details->'people' FROM registration r WHERE r.entry_id=e.id LIMIT 1) AS people
     FROM entry e JOIN category c ON c.id=e.category_id
     WHERE e.competition_id=? AND e.status<>'withdrawn' ORDER BY c.category_order, c.id, e.id`
  ).all(db.competitionId);
  if (rows.every((e) => e.start_number)) return;
  let { last } = await db.prepare('SELECT COALESCE(MAX(start_number),0) AS last FROM entry WHERE competition_id=?').get(db.competitionId);
  const who = (e) => JSON.stringify([e.name1, e.name2, e.studio_name].map((s) => String(s ?? '').toLowerCase())
    .concat((e.people || []).map((p) => p.birth_year ?? '')));
  const numbers = new Map();
  const taken = new Set();
  const keep = (e, n) => { taken.add(`${e.category_id}:${n}`); if (!numbers.has(who(e))) numbers.set(who(e), n); };
  rows.filter((e) => e.start_number).forEach((e) => keep(e, e.start_number));
  const given = [];
  for (const e of rows.filter((x) => !x.start_number)) {
    const same = numbers.get(who(e));
    const n = same && !taken.has(`${e.category_id}:${same}`) ? same : ++last;
    keep(e, n);
    given.push([e.id, n]);
  }
  await db.prepare(`UPDATE entry e SET start_number=v.n FROM unnest(?::bigint[], ?::int[]) v(id, n) WHERE e.id=v.id`).run(given.map((g) => g[0]), given.map((g) => g[1]));
}

/** Call inside the `numbers` lock, so nobody registers while numbers are given. */
async function close(db) {
  await db.prepare('UPDATE competition SET registration_open=false WHERE id=?').run(db.competitionId);
  await assignNumbers(db);
  await audit(db, 'organizer', 'registration.close', null);
}

async function open(db) {
  const { n } = await db.prepare('SELECT COUNT(*) n FROM category WHERE competition_id=?').get(db.competitionId);
  if (!n) throw new UserError('error_rg_no_category');
  const { passed } = await db.prepare('SELECT registration_deadline <= now() AS passed FROM competition WHERE id=?').get(db.competitionId);
  if (passed) throw new UserError('error_rg_deadline');
  await db.prepare('UPDATE competition SET registration_open=true, registration_opened_at=COALESCE(registration_opened_at, now()) WHERE id=?')
    .run(db.competitionId);
  await audit(db, 'organizer', 'registration.open', null);
}

/* ---- the dancer's side ------------------------------------------------ */

async function openedBySlug(rootDb, slug) {
  const comp = await rootDb.prepare('SELECT * FROM competition WHERE public_slug=? AND registration_opened_at IS NOT NULL').get(String(slug));
  if (!comp) throw new UserError('error_rg_not_found', 404);
  return comp;
}

const categoriesOf = (db, id) => db.prepare(
  `SELECT c.id, c.name, c.dances, c.participants, c.age_group, c.min_age, c.max_age, c.starts_on, c.session_time, c.entry_fee,
          EXISTS (SELECT 1 FROM round r WHERE r.category_id=c.id) AS started
   FROM category c WHERE c.competition_id=? ORDER BY c.category_order, c.id`).all(id);

/** A tournament has a public page once it is published, opened for registration or its results are shared. */
async function publicTournament(rootDb, slug) {
  const comp = await rootDb.prepare(
    'SELECT * FROM competition WHERE public_slug=? AND (listed OR results_public OR registration_opened_at IS NOT NULL)').get(String(slug));
  if (!comp) throw new UserError('error_rg_not_found', 404);
  return comp;
}

const KA_MONTHS = ['იანვარი', 'თებერვალი', 'მარტი', 'აპრილი', 'მაისი', 'ივნისი', 'ივლისი', 'აგვისტო', 'სექტემბერი', 'ოქტომბერი', 'ნოემბერი', 'დეკემბერი'];
/** What a messenger shows under a shared link. */
async function shareCard(rootDb, slug, lang) {
  const comp = await publicTournament(rootDb, slug);
  const [y, m, d] = (comp.event_date || '').split('-').map(Number);
  const day = !d ? '' : lang === 'ka' ? `${d} ${KA_MONTHS[m - 1]}, ${y}`
    : new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return { title: comp.name, text: [day, comp.location].filter(Boolean).join(', ') || 'Telemark Judging' };
}

const OVER = "EXISTS (SELECT 1 FROM round r WHERE r.category_id=c.id AND r.status='closed' AND r.kind IN ('final','grading'))";
/** open, live, over or soon. */
const phaseOf = (comp, { categories, started, over }) => (isOpen(comp) && !comp.past ? 'open'
  : comp.past || (categories && over === categories) ? 'over' : started ? 'live' : 'soon');

/** Published tournaments: the coming ones first, then the latest ones that are over. */
async function calendar(rootDb) {
  const rows = await rootDb.prepare(
    `SELECT t.*, t.event_date < current_date AS past,
       (SELECT COUNT(*) FROM category c WHERE c.competition_id=t.id) AS categories,
       (SELECT COUNT(*) FROM category c WHERE c.competition_id=t.id AND ${OVER}) AS over,
       (SELECT COUNT(*) FROM round r JOIN category c ON c.id=r.category_id WHERE c.competition_id=t.id) AS started,
       (SELECT COUNT(*) FROM entry e WHERE e.competition_id=t.id AND e.status<>'withdrawn') AS dancers
     FROM competition t WHERE t.listed AND t.archived_at IS NULL
     ORDER BY t.event_date DESC NULLS LAST, t.id DESC LIMIT 300`).all();
  const list = rows.map((t) => ({
    slug: t.public_slug, name: t.name, event_date: t.event_date, location: t.location, phase: phaseOf(t, t),
    categories: t.categories, dancers: t.dancers, results: t.results_public,
  }));
  return [...list.filter((t) => t.phase !== 'over').reverse(), ...list.filter((t) => t.phase === 'over')];
}

/** The organizer's own and shared tournaments, with how far each one is. */
async function ofOrganizer(rootDb, organizerId) {
  const rows = await rootDb.prepare(
    `SELECT t.*, t.event_date < current_date AS past,
       (SELECT COUNT(*) FROM category c WHERE c.competition_id=t.id) AS categories,
       (SELECT COUNT(*) FROM category c WHERE c.competition_id=t.id AND ${OVER}) AS over,
       (SELECT COUNT(*) FROM round r JOIN category c ON c.id=r.category_id WHERE c.competition_id=t.id) AS started,
       (SELECT COUNT(*) FROM entry e WHERE e.competition_id=t.id AND e.status<>'withdrawn') AS dancers,
       (SELECT COUNT(*) FROM official o WHERE o.competition_id=t.id AND o.role='judge') AS judges
     FROM competition t WHERE t.organizer_id=? OR t.id IN (
       SELECT competition_id FROM competition_member WHERE organizer_id=? AND role IN ('admin','scrutineer'))
     ORDER BY t.event_date DESC NULLS LAST, t.id DESC`).all(organizerId, organizerId);
  return rows.map((t) => ({
    id: t.id, src_id: t.src_id, name: t.name, event_date: t.event_date, location: t.location,
    is_locked: t.is_locked, studio_mode: t.studio_mode, is_owner: t.organizer_id === organizerId,
    phase: phaseOf(t, t), categories: t.categories, dancers: t.dancers, judges: t.judges,
  }));
}

/** Places of every category that is over, and what is happening in the others. */
async function publicResults(rootDb, slug) {
  const comp = await publicTournament(rootDb, slug);
  if (!comp.results_public) throw new UserError('error_results_hidden', 403);
  const categories = await categoriesOf(rootDb, comp.id);
  const rounds = await rootDb.prepare(
    `SELECT DISTINCT ON (r.category_id) r.category_id, r.kind, r.status FROM round r JOIN category c ON c.id=r.category_id
     WHERE c.competition_id=? ORDER BY r.category_id, r.ordinal DESC`).all(comp.id);
  const rows = await rootDb.prepare(
    `SELECT e.category_id, p.place, e.grade, e.start_number AS number, e.name1, e.name2, e.studio_name AS studio
     FROM entry e LEFT JOIN category_placing p ON p.entry_id=e.id AND p.category_id=e.category_id
     WHERE e.competition_id=? AND (p.place IS NOT NULL OR e.grade IS NOT NULL) AND e.status<>'withdrawn'
     ORDER BY p.place NULLS LAST, e.grade_average DESC NULLS LAST, e.start_number`).all(comp.id);
  return categories.map((c) => {
    const last = rounds.find((r) => r.category_id === c.id);
    const over = last?.status === 'closed' && ['final', 'grading'].includes(last.kind);
    return {
      id: c.id, name: c.name, round: last?.kind || null, over,
      rows: over ? rows.filter((r) => r.category_id === c.id).map(({ category_id, ...r }) => r) : [],
    };
  });
}

/** What the public page shows. Birth years and contacts never leave the organizer. */
async function publicPage(rootDb, slug) {
  const comp = await publicTournament(rootDb, slug);
  const categories = await categoriesOf(rootDb, comp.id);
  const entries = await rootDb.prepare(
    `SELECT category_id, name1, name2, studio_name FROM entry WHERE competition_id=? AND status<>'withdrawn' ORDER BY lower(name1), id`).all(comp.id);
  return {
    name: comp.name, event_date: comp.event_date, location: comp.location, description: comp.description, results: comp.results_public,
    names_public: comp.registration_list_public, year: yearOf(comp.event_date),
    open: isOpen(comp), deadline: await deadlineDay(rootDb, comp.id),
    fields: askedFields(comp, categories),
    categories: categories.map((c) => {
      const list = entries.filter((e) => e.category_id === c.id);
      return {
        id: c.id, name: c.name, dances: tournament.dancesOf(c), participants: c.participants,
        age_group: c.age_group, min_age: c.min_age, max_age: c.max_age,
        starts_on: c.starts_on, session_time: c.session_time, entry_fee: c.entry_fee, started: c.started, count: list.length,
        ...(comp.registration_list_public ? { dancers: list.map((e) => ({ name1: e.name1, name2: e.name2, studio: e.studio_name })) } : {}),
      };
    }),
  };
}

function readPerson(p, fields, year) {
  const first = line(p?.first, 50);
  const last = line(p?.last, 50);
  if (!first || !last) throw new UserError('error_rg_name');
  const out = { first, last };
  if (fields.birth_year) {
    const raw = String(p.birth_year ?? '').trim();
    if (raw) {
      const n = Number(raw);
      if (!/^\d{4}$/.test(raw) || n < year - 110 || n > year) throw new UserError('error_rg_birth_year');
      out.birth_year = n;
    } else if (fields.birth_year === 'required') throw new UserError('error_rg_birth_year');
  }
  if (fields.licence) {
    out.licence = line(p.licence, FIELDS.licence.max);
    if (!out.licence && fields.licence === 'required') throw new UserError('error_rg_required');
  }
  return out;
}

const checkEmail = (email) => { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError('st_bad_email'); };

/** One form -> an entry in every chosen category, or nothing at all. */
const submit = (rootDb, slug, body) => submitAll(rootDb, slug, [{ ...body, from: null }]);

/** Several forms from one studio, all or nothing. `from` says which studio and dancers; an error says whose form it was. */
function submitAll(rootDb, slug, forms) {
  return rootDb.tx(async () => {
    const { id } = await openedBySlug(rootDb, slug);
    const db = rootDb.forCompetition(id);
    return db.lockTx(`numbers:${id}`, async () => {
      const comp = await openedBySlug(rootDb, slug); // as it is now that nobody else can change it
      if (!isOpen(comp)) throw new UserError('error_rg_closed', 409);
      const categories = await categoriesOf(db, id);
      const names = [];
      for (const form of forms) {
        try { names.push(...await enterForm(db, comp, categories, form)); } catch (e) {
          if (e instanceof UserError && form.from) e.who = form.people.map((p) => `${p.first} ${p.last}`).join(' & ');
          throw e;
        }
      }
      return { competitionId: id, categories: names };
    });
  });
}

async function enterForm(db, comp, categories, body) {
  const { id } = comp;
  const fields = askedFields(comp, categories);
  const year = yearOf(comp.event_date);

  const input = Array.isArray(body.people) ? body.people : [];
  if (body.kind !== 'group' && (input.length < 1 || input.length > 2)) throw new UserError('error_rg_name');
  const group = body.kind === 'group';
  const team = group ? { name: line(body.team, 100), members: line(body.members, 500) } : null;
  if (group && !team.name) throw new UserError('error_rg_team');
  const people = group ? [] : input.map((p) => readPerson(p, fields, year));
  const answers = {};
  for (const [key, spec] of Object.entries(FIELDS)) {
    if (spec.person || !fields[key]) continue;
    answers[key] = line(body[key], spec.max);
    if (!answers[key] && fields[key] === 'required') throw new UserError('error_rg_required');
  }
  if (body.from) answers.studio = line(body.studio, FIELDS.studio.max); // known even when the form does not ask it
  if (answers.email) checkEmail(answers.email);
  if (body.consent !== true) throw new UserError('error_rg_consent');

  const chosen = [...new Set((Array.isArray(body.categoryIds) ? body.categoryIds : []).map(Number))]
    .map((cid) => categories.find((c) => c.id === cid));
  if (!chosen.length || chosen.includes(undefined)) throw new UserError('error_rg_category');
  const type = group ? 'group' : people.length === 2 ? 'couple' : 'solo';
  const ages = !group && people.every((p) => p.birth_year) ? people.map((p) => year - p.birth_year) : null;
  const [name1, name2 = null] = group ? [team.name] : people.map((p) => `${p.first} ${p.last}`);
  for (const c of chosen) {
    if (c.started) throw new UserError('error_rg_started', 409);
    if (c.participants ? c.participants !== type : group) throw new UserError('error_rg_type');
    // a group knows its own ages
    if (!group && hasAgeLimit(c) && (!ages || !fits(c, ages))) throw new UserError('error_rg_age');
    const { n, twice } = await db.prepare(
      `SELECT COUNT(*) n, COUNT(*) FILTER (WHERE (lower(e.name1), lower(COALESCE(e.name2,''))) IN ((lower(x.a), lower(x.b)), (lower(x.b), lower(x.a)))
         AND COALESCE(e.studio_name,'')=x.studio) twice
       FROM entry e, (SELECT ?::text AS a, ?::text AS b, ?::text AS studio) x WHERE e.category_id=? AND e.status<>'withdrawn'`).get(name1, name2 || '', answers.studio || '', c.id);
    if (twice) throw new UserError('error_rg_twice', 409);
    if (n >= MAX_PER_CATEGORY) throw new UserError('error_rg_full', 409);
  }

  const { studio = null, phone = null, email = null, note = null, ...rest } = answers;
  for (const c of chosen) {
    const entry = await db.prepare(
      `INSERT INTO entry (competition_id, category_id, name1, name2, studio_name, status) VALUES (?,?,?,?,?,'active') RETURNING id`
    ).run(id, c.id, name1, name2, studio);
    await db.prepare(
      `INSERT INTO registration (competition_id, category_id, entry_id, name1, name2, studio_name, contact_phone,
         contact_email, note, details, club_id, dancer1_id, dancer2_id, status, consent_at)
       VALUES (?,?,?,?,?,?,?,?,?,?::jsonb,?,?,?,'approved',now())`
    ).run(id, c.id, entry.id, name1, name2, studio, phone, email, note, JSON.stringify({ people, ...(group ? { members: team.members } : {}), ...rest }),
      body.from?.club ?? null, body.from?.dancers[0] ?? null, body.from?.dancers[1] ?? null);
  }
  return chosen.map((c) => c.name);
}

/** Everything a dancer wrote, by entry; for the organizer only. */
async function answersByEntry(db) {
  const rows = await db.prepare(
    'SELECT entry_id, studio_name, contact_phone, contact_email, note, details FROM registration WHERE competition_id=? AND entry_id IS NOT NULL'
  ).all(db.competitionId);
  return new Map(rows.map((r) => [r.entry_id, {
    ...r.details, studio: r.studio_name, phone: r.contact_phone, email: r.contact_email, note: r.note,
  }]));
}

module.exports = {
  FIELDS, DEFAULT_FIELDS, cleanFields, askedFields, isOpen, shareCard, deadlineDay, saveSettings,
  assignNumbers, open, close, publicPage, publicResults, calendar, ofOrganizer, submit, submitAll, answersByEntry,
  line, readPerson, checkEmail, openedBySlug, OVER, phaseOf,
};
