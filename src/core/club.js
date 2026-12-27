'use strict';

/**
 * A dance studio's own list of dancers. It belongs to an account, not to a
 * tournament: the coach types a dancer once and then only picks who dances what.
 */

const { UserError } = require('./errors');
const registration = require('./registration');

const MAX_DANCERS = 1000;
const { line } = registration;
const DETAILS = ['city', 'country', 'coach', 'phone', 'email'];

const clubOf = (db, organizerId) => db.prepare('SELECT * FROM club WHERE organizer_id=?').get(organizerId);
async function requireClub(db, organizerId) {
  const club = await clubOf(db, organizerId);
  if (!club) throw new UserError('error_cl_none', 409);
  return club;
}
const dancersOf = (db, organizerId) => db.prepare(
  `SELECT id, first_name AS first, last_name AS last, birth_year, licence, class, partner_id
   FROM club_dancer WHERE organizer_id=? ORDER BY lower(last_name), lower(first_name), id`).all(organizerId);

/** The studio with its dancers; null before it is created. */
async function state(db, organizerId) {
  const club = await clubOf(db, organizerId);
  if (!club) return null;
  return { name: club.name, slug: club.slug, listed: club.listed, about: club.about, ...Object.fromEntries(DETAILS.map((k) => [k, club[k]])), dancers: await dancersOf(db, organizerId) };
}

/** Create the studio or change its details; what is not sent stays. */
async function save(db, organizerId, body) {
  return db.tx(async () => {
    const old = await clubOf(db, organizerId);
    const name = body.name === undefined ? old?.name : line(body.name, 120);
    if (!name) throw new UserError('error_cl_name');
    const rest = DETAILS.map((k) => (body[k] === undefined ? old?.[k] ?? null : line(body[k], registration.FIELDS[k].max)));
    const email = rest[DETAILS.indexOf('email')];
    if (email) registration.checkEmail(email);
    const about = body.about === undefined ? old?.about ?? null : String(body.about ?? '').trim().slice(0, 1000) || null;
    const listed = body.listed === undefined ? old?.listed ?? false : body.listed === true;
    await db.prepare(
      `INSERT INTO club (organizer_id, name, ${DETAILS}, about, listed) VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT (organizer_id) DO UPDATE SET name=excluded.name, ${[...DETAILS, 'about', 'listed'].map((k) => `${k}=excluded.${k}`)}`).run(organizerId, name, ...rest, about, listed);
  });
}

function readDancer(d) {
  const p = registration.readPerson(d, { birth_year: 'optional', licence: 'optional' }, new Date().getFullYear());
  return [p.first, p.last, p.birth_year ?? null, p.licence || null, line(d.class, 40)];
}

/** Add one dancer or a whole list, all or nothing. A name that is already there with the same year is not added twice. */
function addDancers(db, organizerId, list) {
  if (!Array.isArray(list) || !list.length) throw new UserError('error_rg_name');
  const rows = list.slice(0, MAX_DANCERS + 1).map(readDancer);
  return db.lockTx(`club:${organizerId}`, async () => {
    await requireClub(db, organizerId);
    const key = (first, last, year) => `${first} ${last} ${year ?? ''}`.toLowerCase();
    const known = new Map((await dancersOf(db, organizerId)).map((d) => [key(d.first, d.last, d.birth_year), d.id]));
    if (known.size + rows.length > MAX_DANCERS) throw new UserError('error_cl_full');
    const ids = [];
    let added = 0;
    for (const row of rows) {
      const k = key(...row);
      if (!known.has(k)) {
        known.set(k, (await db.prepare(
          'INSERT INTO club_dancer (organizer_id, first_name, last_name, birth_year, licence, class) VALUES (?,?,?,?,?,?) RETURNING id').run(organizerId, ...row)).id);
        added++;
      }
      ids.push(known.get(k));
    }
    if (rows.length === 1 && !added) throw new UserError('error_cl_twice', 409);
    return { ids, added };
  });
}

const found = (r) => { if (!r.changes) throw new UserError('Not found', 404); };
/** Change a dancer; what is not sent stays. */
async function updateDancer(db, organizerId, id, body) {
  const old = (await dancersOf(db, organizerId)).find((d) => d.id === id);
  if (!old) throw new UserError('Not found', 404);
  found(await db.prepare('UPDATE club_dancer SET first_name=?, last_name=?, birth_year=?, licence=?, class=? WHERE id=? AND organizer_id=?')
    .run(...readDancer({ ...old, ...body }), id, organizerId));
}
async function removeDancer(db, organizerId, id) {
  found(await db.prepare('DELETE FROM club_dancer WHERE id=? AND organizer_id=?').run(id, organizerId));
}

/** What this studio has already sent to a tournament. */
async function sent(rootDb, organizerId, slug) {
  return rootDb.prepare(
    `SELECT e.id, e.category_id, c.name AS category, e.name1, e.name2, e.start_number, r.dancer1_id, r.dancer2_id,
       EXISTS (SELECT 1 FROM round x WHERE x.category_id=c.id) AS started
     FROM registration r JOIN entry e ON e.id=r.entry_id JOIN category c ON c.id=e.category_id JOIN competition t ON t.id=r.competition_id
     WHERE r.club_id=? AND t.public_slug=? AND e.status<>'withdrawn' ORDER BY lower(e.name1), c.category_order, e.id`).all(organizerId, String(slug));
}

/**
 * Every tournament this studio has entered, the latest first, with who dances
 * when and, once the organizer shows results, the places.
 * `open`: only what strangers may see too.
 */
async function competitions(rootDb, organizerId, { open = false } = {}) {
  const rows = await rootDb.prepare(
    `SELECT t.public_slug AS slug, t.name AS tournament, t.event_date, t.location, t.results_public, t.registration_open, t.registration_deadline,
       t.event_date < current_date AS past, e.id, e.name1, e.name2, e.start_number AS number, r.dancer1_id, r.dancer2_id,
       c.name AS category, COALESCE(c.starts_on, t.event_date) AS day, c.session_time AS time, c.entry_fee AS fee, ${registration.OVER} AS over, p.place, e.grade
     FROM registration r JOIN entry e ON e.id=r.entry_id JOIN category c ON c.id=e.category_id JOIN competition t ON t.id=r.competition_id
       LEFT JOIN category_placing p ON p.entry_id=e.id AND p.category_id=c.id
     WHERE r.club_id=? AND e.status<>'withdrawn' ${open ? 'AND t.listed' : ''}
     ORDER BY t.event_date DESC NULLS LAST, t.id DESC, day, c.session_time NULLS LAST, c.category_order, c.id, lower(e.name1), e.id`).all(organizerId);
  const list = new Map();
  for (const x of rows) {
    const shown = x.results_public && x.over;
    if (!list.has(x.slug)) list.set(x.slug, { slug: x.slug, name: x.tournament, event_date: x.event_date, location: x.location, past: !!x.past, open: registration.isOpen(x), entries: [], count: 0 });
    const t = list.get(x.slug);
    t.count += 1;
    if (open && !(shown && (x.place || x.grade))) continue; // names of children stay with the studio until the results are public
    t.entries.push({
      id: x.id, name1: x.name1, name2: x.name2, category: x.category, number: x.number, place: shown ? x.place : null, grade: shown ? x.grade : null,
      ...(open ? {} : { dancers: [x.dancer1_id, x.dancer2_id].filter(Boolean), day: x.day, time: x.time, fee: Number(x.fee) || 0 }),
    });
  }
  return [...list.values()];
}

/** Studios that show themselves. */
const directory = (rootDb) => rootDb.prepare(
  `SELECT k.slug, k.name, k.city, k.country,
     (SELECT COUNT(DISTINCT r.competition_id) FROM registration r JOIN competition t ON t.id=r.competition_id WHERE r.club_id=k.organizer_id AND t.listed) AS tournaments
   FROM club k JOIN organizer o ON o.id=k.organizer_id WHERE k.listed AND o.is_active ORDER BY lower(k.name), k.organizer_id LIMIT 500`).all();

async function publicPage(rootDb, slug) {
  const club = await rootDb.prepare('SELECT k.* FROM club k JOIN organizer o ON o.id=k.organizer_id WHERE k.slug=? AND k.listed AND o.is_active').get(String(slug));
  if (!club) throw new UserError('error_cl_not_found', 404);
  return { slug: club.slug, name: club.name, city: club.city, country: club.country, about: club.about, tournaments: await competitions(rootDb, club.organizer_id, { open: true }) };
}

/** Enter several dancers and couples at once, or none of them. */
async function enter(rootDb, organizerId, slug, body) {
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length || items.length > MAX_DANCERS) throw new UserError('error_rg_category');
  const club = await requireClub(rootDb, organizerId);
  const dancers = new Map((await dancersOf(rootDb, organizerId)).map((d) => [d.id, d]));
  const forms = items.map((item) => {
    const ids = [...new Set((Array.isArray(item?.dancers) ? item.dancers : []).map(Number))];
    const people = ids.map((id) => dancers.get(id));
    if (!people.length || people.length > 2 || people.includes(undefined)) throw new UserError('error_rg_name');
    return {
      ...Object.fromEntries(DETAILS.map((k) => [k, club[k]])), studio: club.name, note: body.note, class: people.map((p) => p.class).find(Boolean),
      people, kind: people.length === 2 ? 'couple' : 'solo', categoryIds: item.categoryIds, consent: body.consent,
      from: { club: organizerId, dancers: ids },
    };
  });
  return rootDb.tx(async () => {
    const done = await registration.submitAll(rootDb, slug, forms);
    for (const { from: { dancers: [a, b] } } of forms) {
      if (b) await rootDb.prepare('UPDATE club_dancer SET partner_id=CASE id WHEN ? THEN ?::bigint ELSE ?::bigint END WHERE id IN (?,?) AND organizer_id=?').run(a, b, a, a, b, organizerId);
    }
    return done;
  });
}

/** Take back an entry while registration is still open. */
function cancel(rootDb, organizerId, slug, entryId) {
  return rootDb.tx(async () => {
    const { id } = await registration.openedBySlug(rootDb, slug);
    return rootDb.lockTx(`numbers:${id}`, async () => {
      if (!registration.isOpen(await registration.openedBySlug(rootDb, slug))) throw new UserError('error_rg_closed', 409);
      const entry = (await sent(rootDb, organizerId, slug)).find((e) => e.id === entryId);
      if (!entry) throw new UserError('Not found', 404);
      if (entry.started) throw new UserError('error_rg_started', 409);
      await rootDb.prepare('DELETE FROM registration WHERE entry_id=?').run(entryId);
      await rootDb.prepare('DELETE FROM entry WHERE id=?').run(entryId);
      return { competitionId: id };
    });
  });
}

module.exports = { state, save, addDancers, updateDancer, removeDancer, sent, enter, cancel, competitions, directory, publicPage };
