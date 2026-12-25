'use strict';

const crypto = require('crypto');
const { audit } = require('../db');

function hashPin(pin, salt) {
  return crypto.pbkdf2Sync(String(pin), salt, 120000, 32, 'sha256').toString('hex');
}

function isPinSet(db) {
  const s = db.prepare('SELECT chairman_pin_hash FROM sync_state WHERE id=1').get();
  return !!(s && s.chairman_pin_hash);
}

function setChairmanPin(db, pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPin(pin, salt);
  // INSERT OR REPLACE guarantees id=1 row exists
  db.prepare(
    `INSERT INTO sync_state (id, chairman_pin_hash, chairman_pin_salt)
     VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET chairman_pin_hash=excluded.chairman_pin_hash,
                                    chairman_pin_salt=excluded.chairman_pin_salt`
  ).run(hash, salt);
  audit(db, 'chairman', 'chairman.pin_set', null);
  return true;
}

function verifyPin(db, pin) {
  const s = db.prepare('SELECT chairman_pin_hash, chairman_pin_salt FROM sync_state WHERE id=1').get();
  if (!s || !s.chairman_pin_hash) return false;
  const got  = Buffer.from(hashPin(pin, s.chairman_pin_salt), 'hex');
  const want = Buffer.from(s.chairman_pin_hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function resetPin(db) {
  db.prepare('UPDATE sync_state SET chairman_pin_hash=NULL, chairman_pin_salt=NULL WHERE id=1').run();
  audit(db, 'system', 'chairman.pin_reset', null);
}

function setLocked(db, locked) {
  const { getActiveCompetition } = require('../db');
  const c = getActiveCompetition(db);
  if (!c) return;
  db.prepare('UPDATE competition SET is_locked=? WHERE id=?').run(locked ? 1 : 0, c.id);
  audit(db, 'chairman', locked ? 'comp.lock' : 'comp.unlock', null);
}

function isLocked(db) {
  const { getActiveCompetition } = require('../db');
  const c = getActiveCompetition(db);
  return !c || c.is_locked === 1;
}

function createSessionStore(db, ttlMs = 8 * 60 * 60 * 1000) {
  return {
    issue() {
      const t = crypto.randomBytes(24).toString('hex');
      db.prepare('INSERT INTO auth_session (token, expires_at) VALUES (?, ?)').run(t, Date.now() + ttlMs);
      return t;
    },
    valid(t) {
      if (!t) return false;
      const s = db.prepare('SELECT expires_at FROM auth_session WHERE token=?').get(t);
      if (!s) return false;
      if (Date.now() > s.expires_at) {
        db.prepare('DELETE FROM auth_session WHERE token=?').run(t);
        return false;
      }
      return true;
    },
    revoke(t) {
      if (t) db.prepare('DELETE FROM auth_session WHERE token=?').run(t);
    },
    cleanup() {
      db.prepare('DELETE FROM auth_session WHERE expires_at < ?').run(Date.now());
    },
  };
}

const MIN_PASSWORD = 10;

/**
 * Make scrutineer_user match the configured admin exactly. Any other account is
 * removed, so databases created with the old built-in password stop accepting it.
 * Without configuration nobody can log in. To change the password, change the
 * variable and restart.
 */
function syncAdminAccount(db, { email, password } = {}) {
  email    = String(email || '').trim().toLowerCase();
  password = String(password || '').trim();
  if (email && password && password.length < MIN_PASSWORD) {
    throw new Error(`ADMIN_PASSWORD must be at least ${MIN_PASSWORD} characters`);
  }
  if (!email || !password) {
    const removed = db.prepare('DELETE FROM scrutineer_user').run().changes;
    if (removed) db.prepare('DELETE FROM auth_session').run();
    return false;
  }
  if (verifyLogin(db, email, password)) {
    db.prepare('DELETE FROM scrutineer_user WHERE email<>?').run(email);
    return true;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare('DELETE FROM scrutineer_user').run();
  db.prepare('DELETE FROM auth_session').run();
  db.prepare('INSERT INTO scrutineer_user (email, password_hash, password_salt, has_license) VALUES (?,?,?,1)')
    .run(email, hashPin(password, salt), salt);
  return true;
}

/** Returns the user when the password matches, otherwise null. */
function verifyLogin(db, email, password) {
  const user = db.prepare('SELECT * FROM scrutineer_user WHERE email=?').get(email);
  // Hash even for unknown emails so timing does not reveal which ones exist.
  const got  = Buffer.from(hashPin(password, user ? user.password_salt : 'none'), 'hex');
  if (!user) return null;
  const want = Buffer.from(user.password_hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want) ? user : null;
}

/** In-memory limit on failed attempts per key. */
function createThrottle(max = 10, windowMs = 15 * 60 * 1000) {
  const fails = new Map();
  const live = (k) => {
    const f = fails.get(k);
    if (f && Date.now() > f.until) { fails.delete(k); return null; }
    return f || null;
  };
  return {
    allowed: (k) => (live(k)?.count || 0) < max,
    fail(k) {
      const f = live(k) || { count: 0, until: Date.now() + windowMs };
      f.count += 1;
      fails.set(k, f);
    },
    clear: (k) => { fails.delete(k); },
  };
}

module.exports = { syncAdminAccount, verifyLogin, createThrottle, hashPin, isPinSet, setChairmanPin, verifyPin, resetPin, setLocked, isLocked, createSessionStore };
