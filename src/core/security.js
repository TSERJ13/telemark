'use strict';

/**
 * Accounts, PINs, sessions and login limits.
 *
 * Three kinds of session, each tied to what it may touch:
 *   organizer  an account; works on the tournament it has open
 *   chairman   one tournament, entered with join code + chairman PIN
 *   judge      one judge of one tournament, entered with a 6-digit code
 *
 * Only a hash of each session token is stored.
 */

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { audit, getActiveCompetition } = require('../db');
const { UserError } = require('./errors');

const scrypt = promisify(crypto.scrypt);
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const newSalt = () => crypto.randomBytes(16).toString('hex');

async function hashSecret(secret, salt) {
  const key = await scrypt(String(secret), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return key.toString('hex');
}

async function matches(secret, hash, salt) {
  const got = Buffer.from(await hashSecret(secret, salt), 'hex');
  const want = Buffer.from(hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/* ---- organizer accounts --------------------------------------------- */
const MIN_PASSWORD = 10;
const cleanEmail = (email) => String(email ?? '').trim().toLowerCase();

function checkPassword(password) {
  password = String(password ?? '');
  if (password.length < MIN_PASSWORD) throw new UserError(`Password must be at least ${MIN_PASSWORD} characters`);
  if (password.length > 200) throw new UserError('Password is too long');
  return password;
}

async function createOrganizer(db, { email, password, displayName }) {
  email = cleanEmail(email);
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError('Enter a valid email address');
  password = checkPassword(password);
  const salt = newSalt();
  const { id } = await db.prepare(
    `INSERT INTO organizer (email, display_name, password_hash, password_salt) VALUES (?,?,?,?)
     ON CONFLICT (email) DO NOTHING RETURNING id`
  ).run(email, String(displayName ?? '').trim().slice(0, 120) || null, await hashSecret(password, salt), salt);
  if (!id) throw new UserError('An account with this email already exists', 409);
  return { id, email };
}

/** Returns the organizer when the password matches, otherwise null. */
async function verifyLogin(db, email, password) {
  const user = await db.prepare('SELECT * FROM organizer WHERE email=?').get(cleanEmail(email));
  if (!user) {
    await hashSecret(password, 'none'); // same work, so timing does not reveal which emails exist
    return null;
  }
  return (await matches(password, user.password_hash, user.password_salt)) && user.is_active ? user : null;
}

/** The secret of a reset link for this email, or null when there is no such account. Earlier links stop working. */
async function requestReset(db, email) {
  const user = await db.prepare('SELECT id, email FROM organizer WHERE email=? AND is_active').get(cleanEmail(email));
  if (!user) return null;
  const token = crypto.randomBytes(32).toString('hex');
  await db.prepare("DELETE FROM organizer_token WHERE organizer_id=? AND purpose='reset_password'").run(user.id);
  await db.prepare("INSERT INTO organizer_token (token_hash, organizer_id, purpose, expires_at) VALUES (?,?,'reset_password', now() + interval '1 hour')")
    .run(sha256(token), user.id);
  return { token, email: user.email };
}

/** Set a new password with a reset link, once. Every device is signed out. */
async function resetPassword(db, token, password) {
  password = checkPassword(password);
  const salt = newSalt();
  const hash = await hashSecret(password, salt);
  const { organizer_id: id } = await db.prepare(
    `UPDATE organizer_token SET used_at=now() WHERE token_hash=? AND purpose='reset_password' AND used_at IS NULL AND expires_at > now()
     RETURNING organizer_id`).get(sha256(token)) || {};
  const user = id && await db.prepare(
    `UPDATE organizer SET password_hash=?, password_salt=?, email_verified_at=COALESCE(email_verified_at, now())
     WHERE id=? AND is_active RETURNING id, email, display_name`).get(hash, salt, id);
  if (!user) throw new UserError('error_reset_link', 400);
  await db.prepare('DELETE FROM auth_session WHERE organizer_id=?').run(user.id);
  forgetSessions();
  return user;
}

/** Change the password of a signed-in organizer; their other devices are signed out. */
async function changePassword(db, session, current, password) {
  password = checkPassword(password);
  if (!(await verifyLogin(db, session.email, current))) throw new UserError('error_password_now', 400);
  const salt = newSalt();
  await db.prepare('UPDATE organizer SET password_hash=?, password_salt=? WHERE id=?').run(await hashSecret(password, salt), salt, session.organizerId);
  await db.prepare('DELETE FROM auth_session WHERE organizer_id=? AND token_hash<>?').run(session.organizerId, session.tokenHash);
  forgetSessions();
  await db.prepare('DELETE FROM organizer_token WHERE organizer_id=?').run(session.organizerId);
}

/**
 * Create or update the account configured through ADMIN_EMAIL / ADMIN_PASSWORD.
 * Changing the password there signs that account out everywhere.
 */
async function syncAdminAccount(db, { email, password } = {}) {
  email = cleanEmail(email);
  password = String(password ?? '');
  if (!email || !password) return false;
  if (password.length < MIN_PASSWORD) throw new Error(`ADMIN_PASSWORD must be at least ${MIN_PASSWORD} characters`);
  if (await verifyLogin(db, email, password)) return true;
  const existing = await db.prepare('SELECT id FROM organizer WHERE email=?').get(email);
  if (!existing) {
    await createOrganizer(db, { email, password });
    return true;
  }
  const salt = newSalt();
  await db.prepare('UPDATE organizer SET password_hash=?, password_salt=?, is_active=true WHERE id=?')
    .run(await hashSecret(password, salt), salt, existing.id);
  await db.prepare('DELETE FROM auth_session WHERE organizer_id=?').run(existing.id);
  forgetSessions();
  return true;
}

/* ---- chairman PIN and tournament lock ------------------------------- */
async function isPinSet(db) {
  return !!(await getActiveCompetition(db))?.chairman_pin_hash;
}

async function setChairmanPin(db, pin) {
  if (!/^\d{4,8}$/.test(String(pin ?? ''))) throw new UserError('PIN must be 4 to 8 digits');
  const salt = newSalt();
  await db.prepare('UPDATE competition SET chairman_pin_hash=?, chairman_pin_salt=? WHERE id=?')
    .run(await hashSecret(pin, salt), salt, db.competitionId);
  // sessions opened with the previous PIN stop working
  await db.prepare("DELETE FROM auth_session WHERE kind='chairman' AND official_id IS NULL AND competition_id=?").run(db.competitionId);
  forgetSessions();
  await audit(db, 'system', 'chairman.pin_set', null);
}

async function verifyPin(db, pin) {
  const c = await getActiveCompetition(db);
  if (!c?.chairman_pin_hash) return false;
  return matches(pin, c.chairman_pin_hash, c.chairman_pin_salt);
}

async function setLocked(db, locked) {
  await db.prepare('UPDATE competition SET is_locked=? WHERE id=?').run(locked ? 1 : 0, db.competitionId);
  await audit(db, 'chairman', locked ? 'comp.lock' : 'comp.unlock', null);
}

async function isLocked(db) {
  const c = await getActiveCompetition(db);
  return !c || c.is_locked === 1;
}

/* ---- sessions ------------------------------------------------------- */
const DAY = 24 * 60 * 60 * 1000;
const SESSION_TTL = { organizer: 14 * DAY, chairman: 3 * DAY, judge: 3 * DAY };

async function issueSession(db, { kind, organizerId = null, competitionId = null, officialId = null }) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.prepare(
    `INSERT INTO auth_session (token_hash, kind, organizer_id, competition_id, official_id, expires_at)
     VALUES (?,?,?,?,?,?)`
  ).run(sha256(token), kind, organizerId, competitionId, officialId, new Date(Date.now() + SESSION_TTL[kind]));
  return token;
}

/** The session behind a token, with `competitionId` = the tournament it may work on. */
async function findSession(db, token) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const hash = sha256(token);
  const known = recent.get(hash);
  if (known && known.until > Date.now()) return { ...known.session };
  const asked = changes;
  const session = await readSession(db, hash);
  if (session && asked === changes) {
    if (recent.size > 5000) recent.clear();
    recent.set(hash, { session, until: Date.now() + REMEMBER });
  }
  return session && { ...session };
}

/**
 * Tablets ask often, and the same session is behind every question, so it is
 * remembered for a few seconds. Anything that may change a session forgets all.
 */
const REMEMBER = 5000;
const recent = new Map();
let changes = 0;
function forgetSessions() { changes++; recent.clear(); }

async function readSession(db, hash) {
  const s = await db.prepare(
    `SELECT s.kind, s.organizer_id, s.competition_id, s.official_id, s.token_hash, o.email, c.id AS open_id
     FROM auth_session s
     LEFT JOIN organizer o ON o.id = s.organizer_id
     LEFT JOIN competition c ON c.id = s.active_competition_id
       AND (c.organizer_id = s.organizer_id OR EXISTS (
         SELECT 1 FROM competition_member m
         WHERE m.competition_id = c.id AND m.organizer_id = s.organizer_id AND m.role IN ('admin','scrutineer')))
     WHERE s.token_hash=? AND s.expires_at > now() AND (s.organizer_id IS NULL OR o.is_active)`
  ).get(hash);
  if (!s) return null;
  return {
    kind: s.kind,
    tokenHash: s.token_hash,
    organizerId: s.organizer_id,
    officialId: s.official_id,
    email: s.email,
    competitionId: s.kind === 'organizer' ? s.open_id : s.competition_id,
  };
}

const openTournament = (db, session, competitionId) =>
  db.prepare('UPDATE auth_session SET active_competition_id=? WHERE token_hash=?').run(competitionId, session.tokenHash).finally(forgetSessions);

const revokeSession = (db, session) =>
  db.prepare('DELETE FROM auth_session WHERE token_hash=?').run(session.tokenHash).finally(forgetSessions);

const revokeOfficial = (db, officialId) =>
  db.prepare('DELETE FROM auth_session WHERE official_id=?').run(officialId).finally(forgetSessions);

async function cleanup(db) {
  await db.prepare('DELETE FROM auth_session WHERE expires_at < now()').run();
  forgetSessions();
  await db.prepare("DELETE FROM login_attempt WHERE attempted_at < now() - interval '1 day'").run();
  await db.prepare("DELETE FROM organizer_token WHERE expires_at < now() - interval '1 day'").run();
}

/* ---- login limits --------------------------------------------------- */
const WINDOW = "interval '15 minutes'";

/**
 * Count a login attempt against each key ({ key, max }) before the secret is
 * checked, so parallel guesses are counted too. Throws when a key is over its
 * limit. Call the returned function on success to forget this attempt.
 */
async function countAttempt(db, scope, limits) {
  const ids = [];
  const forget = async () => {
    for (const id of ids) await db.prepare('DELETE FROM login_attempt WHERE id=?').run(id);
  };
  for (const { key, max } of limits) {
    const hash = sha256(key);
    const { id } = await db.prepare('INSERT INTO login_attempt (scope, key_hash) VALUES (?,?) RETURNING id').run(scope, hash);
    ids.push(id);
    const { n } = await db.prepare(
      `SELECT COUNT(*) n FROM login_attempt WHERE scope=? AND key_hash=? AND attempted_at > now() - ${WINDOW}`
    ).get(scope, hash);
    if (n > max) {
      await forget();
      throw new UserError('Too many attempts. Try again in 15 minutes.', 429);
    }
  }
  return forget;
}

module.exports = {
  createOrganizer, verifyLogin, requestReset, resetPassword, changePassword, syncAdminAccount,
  isPinSet, setChairmanPin, verifyPin, setLocked, isLocked,
  issueSession, findSession, forgetSessions, openTournament, revokeSession, revokeOfficial, cleanup,
  countAttempt,
};
