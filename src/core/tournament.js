'use strict';

/** Creating tournaments and categories by hand (without dancesport.ge). */

const crypto = require('node:crypto');
const { audit, ROUND_LADDER } = require('../db');
const { UserError } = require('./errors');

const PARTICIPANTS = ['solo', 'couple', 'group'];
const JUDGING_SYSTEMS = ['skating', 'js3.0', 'grading', 'criteria', 'battle'];
const programme = require('../../public/programme');

// dancesport.ge uses some other codes for the same dances
const DANCE_ALIAS = { SW: 'W', SF: 'F', S: 'SB', CH: 'CC', R: 'RU', J: 'JI' };

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes (0/O, 1/I/L)
/** Typed once on every tablet: digits only. The database keeps it unique, so no two tournaments share it. */
const joinCodeOf = () => String(crypto.randomInt(10000, 100000));
const randomCode = (n) => Array.from({ length: n }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');

const text = (v, max = 200) => String(v ?? '').trim().slice(0, max) || null;

function integer(v, { min, max, name, fallback }) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new UserError(`${name} must be a whole number from ${min} to ${max}`);
  return n;
}

function dateOrNull(v) {
  if (!v) return null;
  const s = String(v);
  const day = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(+day) || day.toISOString().slice(0, 10) !== s) {
    throw new UserError('Date must look like 2026-07-01');
  }
  return s;
}

/** "SW,Q,CH" (or an array) -> ['W','Q','CC'], without unknown codes or repeats. */
function parseDances(value) {
  const codes = (Array.isArray(value) ? value : String(value ?? '').split(','))
    .map((c) => String(c).trim())
    .map((c) => (c.startsWith('~') ? c : DANCE_ALIAS[c.toUpperCase()] || c.toUpperCase()));
  return [...new Set(codes.map(programme.danceCode))].filter(Boolean);
}

/** Older imports have no dance list; read the codes from the category name. */
function dancesOf(category) {
  const listed = parseDances(category.dances);
  if (listed.length) return listed;
  const named = parseDances(String(category.name).toUpperCase().match(/\b(VW|SB|CC|RU|PD|JI|CH|W|T|F|Q|J)\b/g) || []);
  return named.length ? named : ['W'];
}

function competitionFields(b) {
  const name = text(b.name);
  if (!name) throw new UserError('Tournament name is required');
  return { name, event_date: dateOrNull(b.event_date), location: text(b.location), organizer_names: text(b.organizer_names) };
}

/** Insert a tournament under a fresh join code. Returns { id, join_code }. */
async function createCompetition(db, organizerId, body) {
  const f = competitionFields(body);
  for (let i = 0; i < 50; i++) {
    const joinCode = joinCodeOf();
    const { id } = await db.prepare(
      `INSERT INTO competition (organizer_id, src_id, name, event_date, location, organizer_names, join_code, public_slug)
       VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id`
    ).run(organizerId, body.src_id ?? null, f.name, f.event_date, f.location, f.organizer_names,
      joinCode, `t-${randomCode(8).toLowerCase()}`);
    if (id) {
      await audit(db.forCompetition(id), 'organizer', 'competition.create', { name: f.name });
      return { id, join_code: joinCode };
    }
  }
  throw new Error('Could not create the tournament');
}

async function updateCompetition(db, body) {
  const f = competitionFields(body);
  await db.prepare(
    'UPDATE competition SET name=?, event_date=?, location=?, organizer_names=?, results_public=? WHERE id=?'
  ).run(f.name, f.event_date, f.location, f.organizer_names, !!body.results_public, db.competitionId);
}

const finalsCount = (v) => integer(v, { min: 6, max: 8, name: 'Finalists', fallback: 6 });

function categoryFields(b) {
  const name = text(b.name);
  if (!name) throw new UserError('Category name is required');
  const dances = parseDances(b.dances);
  if (!dances.length) throw new UserError('Choose at least one dance');
  const system = b.judging_system || 'skating';
  if (!JUDGING_SYSTEMS.includes(system)) throw new UserError('Unknown judging system');
  if (system === 'battle' && dances.length > 1) throw new UserError('error_battle_one_dance');
  const f = {
    name,
    dances: dances.join(','),
    judging_system: system,
    finals_count: finalsCount(b.finals_count),
    session_number: integer(b.session_number, { min: 0, max: 99, name: 'Session', fallback: 1 }),
    session_time: text(b.session_time, 40),
    min_age: integer(b.min_age, { min: 0, max: 120, name: 'Minimum age', fallback: 0 }),
    max_age: integer(b.max_age, { min: 0, max: 120, name: 'Maximum age', fallback: 99 }),
  };
  if (b.age_group !== undefined) {
    const ages = b.age_group ? programme.agesOf(String(b.age_group)) : {};
    if (!ages) throw new UserError('Unknown age group');
    Object.assign(f, ages, { age_group: b.age_group || null });
  }
  if (f.min_age > f.max_age) throw new UserError('Minimum age is above the maximum');
  if (b.participants !== undefined) { // pages that do not know this field leave it as it is
    if (b.participants && !PARTICIPANTS.includes(b.participants)) throw new UserError('Unknown kind of participants');
    f.participants = b.participants || null;
  }
  return f;
}

async function createCategory(db, body) {
  const f = categoryFields(body);
  const { n } = await db.prepare('SELECT COALESCE(MAX(category_order),0)+1 n FROM category WHERE competition_id=?').get(db.competitionId);
  const cols = Object.keys(f);
  const { id } = await db.prepare(
    `INSERT INTO category (competition_id, category_order, ${cols.join(',')})
     VALUES (?,?,${cols.map(() => '?').join(',')}) RETURNING id`
  ).run(db.competitionId, n, ...Object.values(f));
  return { id };
}

async function updateCategory(db, catId, body) {
  const f = categoryFields(body);
  const set = Object.keys(f).map((c) => `${c}=?`);
  const values = Object.values(f);
  if (f.age_group === undefined) { // ages typed in on another page: the group stays only while it still fits
    set.push('age_group=CASE WHEN min_age=? AND max_age=? THEN age_group END');
    values.push(f.min_age, f.max_age);
  }
  await db.prepare(`UPDATE category SET ${set.join(', ')} WHERE id=?`).run(...values, catId);
}

const isRoundKind = (kind) => ROUND_LADDER.some((s) => s.kind === kind);

module.exports = {
  JUDGING_SYSTEMS, parseDances, dancesOf, integer, finalsCount, text, isRoundKind, dateOrNull,
  createCompetition, updateCompetition, createCategory, updateCategory,
};
