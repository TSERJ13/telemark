'use strict';

/**
 * Telemark.one — REST API + WebSocket real-time bus.
 *
 * Many tournaments share one server. Every request is tied to one tournament by
 * its session, and every id in a URL is checked to belong to that tournament.
 * Needs a persistent host (Render/Railway/VPS/venue laptop), not serverless.
 */

const express = require('express');
const fs      = require('fs');
const http    = require('http');
const path    = require('path');
const { WebSocketServer } = require('ws');

const J          = require('./core/judging');
const results    = require('./core/results');
const security   = require('./core/security');
const { mailer, resetLetter } = require('./core/mail');
const officials  = require('./core/officials');
const tournament = require('./core/tournament');
const printouts  = require('./core/printouts');
const { exportCompetition } = require('./core/backup');
const studio = require('./core/studio');
const registration = require('./core/registration');
const club = require('./core/club');
const battle = require('./core/battle');
const { UserError } = require('./core/errors');
const { createSupabase } = require('./sync/supabaseClient');
const { pushResults }    = require('./sync/push');
const { pullCompetition } = require('./sync/pull');
const { generateStartNumbers } = require('./core/numbering');
const { createRound, drawRound, entriesForRound } = require('./core/draw');
const wdsf = require('./sync/wdsfExport');
const {
  getActiveCompetition, audit, recallFor, firstRoundKind, nextRoundKind,
  roundLabel, suggestedFirstRound, getStartingRoundOptions,
} = require('./db');

// ─── Outlier detection for chairman live view ─────────────────────────────────
/**
 * For a given round_dance, compute each judge's marks and flag outliers.
 * An outlier is a judge whose median rank differs from the group median by ≥ 2.
 */
async function computeOutliers(db, roundDanceId) {
  const marks = await db.prepare(
    `SELECT m.official_id, o.judge_letter, m.entry_id,
            m.place, m.cross_mark
     FROM mark m
     JOIN official o ON o.id = m.official_id
     WHERE m.round_dance_id=?
     ORDER BY m.official_id, m.entry_id`
  ).all(roundDanceId);

  if (!marks.length) return [];

  const byJudge = new Map();
  for (const m of marks) {
    if (!byJudge.has(m.official_id)) byJudge.set(m.official_id, { letter: m.judge_letter, places: [] });
    if (m.place != null) byJudge.get(m.official_id).places.push(m.place);
  }

  // Per entry, collect all judges' places
  const byEntry = new Map();
  for (const m of marks) {
    if (m.place == null) continue;
    if (!byEntry.has(m.entry_id)) byEntry.set(m.entry_id, []);
    byEntry.get(m.entry_id).push(m.place);
  }

  const median = arr => {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  };

  // For each judge, compare their places to group median per entry
  const outliers = [];
  for (const [judgeId, judgeData] of byJudge) {
    const judgePlaces = marks.filter(m => m.official_id === judgeId && m.place != null);
    const deviations = [];
    for (const m of judgePlaces) {
      const allPlaces = byEntry.get(m.entry_id) || [];
      const groupMedian = median(allPlaces);
      if (groupMedian != null) deviations.push(Math.abs(m.place - groupMedian));
    }
    const avgDeviation = deviations.length ? deviations.reduce((a, b) => a + b, 0) / deviations.length : 0;
    if (avgDeviation >= 2) {
      outliers.push({
        officialId: judgeId,
        letter: judgeData.letter,
        avgDeviation: Math.round(avgDeviation * 10) / 10,
      });
    }
  }
  return outliers;
}

/** Postgres errors caused by the request rather than by a bug. */
const DB_ERRORS = {
  23505: [409, 'This already exists'],
  23503: [409, 'A linked record is missing'],
  23502: [400, 'A required value is missing'],
  23514: [400, 'A value is not allowed'],
  22001: [400, 'A value is too long'],
  22003: [400, 'A number is out of range'],
  22007: [400, 'Invalid date'],
  '22P02': [400, 'A value has the wrong format'],
};

function sendError(res, e) {
  if (res.headersSent) return;
  if (e instanceof UserError) return res.status(e.status).json({ error: e.message, ...(e.who ? { who: e.who } : {}) });
  const known = DB_ERRORS[e.code];
  if (known) return res.status(known[0]).json({ error: known[1] });
  console.error(e);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

const COOKIE = 'telemark_';
const readCookies = (req) => Object.fromEntries(
  String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p.length === 2)
);

async function createServer(rootDb, opts = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.RENDER || process.env.TRUST_PROXY) app.set('trust proxy', 1); // real client IP for login limits
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, x-auth-token, x-tournament');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.header('X-Content-Type-Options', 'nosniff');
    res.header('Referrer-Policy', 'same-origin');
    if (req.method === 'OPTIONS') return res.sendStatus(200);
    if (req.path.startsWith('/api/') || req.path.startsWith('/print/')) res.header('Cache-Control', 'no-store');
    next();
  });
  // Messengers read only this html, so a shared link shows the tournament's own name, day and place
  const tournamentHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'tournament.html'), 'utf8');
  app.get('/tournament.html', async (req, res) => {
    const card = await registration.shareCard(rootDb, req.query.t, req.query.lang).catch(() => null); // the page itself says what is wrong
    const text = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const put = (html, name, value) => html.replace(new RegExp(`(<meta property="og:${name}" content=")[^"]*`), (_, start) => start + text(value));
    res.set('Cache-Control', 'no-cache').type('html').send(card ? put(put(tournamentHtml, 'title', card.title), 'description', card.text) : tournamentHtml);
  });
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.get('/tournaments', (req, res) => res.redirect('/tournaments.html'));
  app.get('/judge', (req, res) => res.redirect('/judge.html')); // short enough to type

  const admin = opts.admin || { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD };
  await security.syncAdminAccount(rootDb, admin);
  await security.cleanup(rootDb);
  const cleaner = setInterval(() => security.cleanup(rootDb).catch((e) => console.error(e)), 60 * 60 * 1000);
  cleaner.unref();

  const supaCfg     = opts.supabase || { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_KEY };
  const dancesportCfg = {
    url: process.env.DANCESPORT_URL || supaCfg.url,
    key: process.env.DANCESPORT_KEY || supaCfg.key,
  };
  const wdsfCfg = opts.wdsf || { url: process.env.WDSF_URL, apiKey: process.env.WDSF_KEY };
  const sendMail = opts.mail !== undefined ? opts.mail : mailer({ key: process.env.RESEND_API_KEY, from: process.env.MAIL_FROM });
  // Links in letters never follow the Host header, which anyone can fake
  const siteUrl = process.env.PUBLIC_URL || (process.env.RENDER ? 'https://telemark.one' : null);
  // This account's password is ADMIN_PASSWORD: a password chosen on the site would last until the next start
  const isAdmin = (email) => !!admin.email && !!admin.password && email === String(admin.email).trim().toLowerCase();
  const registrationOpen = opts.registration ?? process.env.REGISTRATION !== 'off';

  // ── HTTP + WebSocket server ────────────────────────────────────────────────
  const server = http.createServer(app);
  const wss    = new WebSocketServer({ server, maxPayload: 16 * 1024 });
  const judgeDiagnostics = new Map(); // officialId -> { competitionId, ... }

  const STAFF = ['organizer', 'chairman'];
  const STAFF_EVENTS = new Set(['mark:update', 'dance:confirmed', 'judges:diagnostics', 'criteria:score', 'results:pushed']);

  /** Send an event to everyone connected to this tournament (some only to its staff). */
  function broadcast(db, type, payload) {
    const msg = JSON.stringify({ type, payload, ts: Date.now() });
    for (const c of wss.clients) {
      if (c.readyState !== 1 || !c.session || c.session.competitionId !== db.competitionId) continue;
      if (STAFF_EVENTS.has(type) && !STAFF.includes(c.session.kind)) continue;
      c.send(msg);
    }
  }

  const diagnosticsOf = (competitionId) =>
    [...judgeDiagnostics.values()].filter((d) => d.competitionId === competitionId);

  // A client gets nothing until its first message proves who it is:
  // { type: 'auth', token }
  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'hello', payload: { ok: true } }));
    ws.on('error', () => {});
    ws.on('message', async (data) => {
      try {
        const msg = JSON.parse(data);
        if (msg?.type === 'auth') {
          ws.token = String(msg.token || '');
          ws.session = await security.findSession(rootDb, ws.token);
          if (!ws.session) return ws.close(4401, 'Sign in again');
          ws.send(JSON.stringify({ type: 'ready', payload: { ok: true } }));
          if (STAFF.includes(ws.session.kind)) {
            ws.send(JSON.stringify({ type: 'judges:diagnostics', payload: diagnosticsOf(ws.session.competitionId) }));
          }
        } else if (msg?.type === 'judge:diagnostics' && ws.session?.kind === 'judge') {
          const { officialId, competitionId } = ws.session;
          const number = (v) => (Number.isFinite(+v) && v !== null ? +v : null);
          judgeDiagnostics.set(officialId, {
            competitionId, officialId, lastSeen: Date.now(),
            battery: number(msg.payload?.battery), ping: number(msg.payload?.ping),
          });
          broadcast(rootDb.forCompetition(competitionId), 'judges:diagnostics', diagnosticsOf(competitionId));
        }
      } catch (_) {}
    });
  });

  // Signed-out or replaced sessions stop receiving events within a minute.
  const wsRecheck = setInterval(async () => {
    for (const ws of wss.clients) {
      if (!ws.session) continue;
      try { ws.session = await security.findSession(rootDb, ws.token); } catch (_) { continue; }
      if (!ws.session) ws.close(4401, 'Sign in again');
    }
  }, 60 * 1000);
  wsRecheck.unref();

  // ── Who is asking ──────────────────────────────────────────────────────────
  // Pages send their token in x-auth-token. Print pages open in a new tab, where
  // headers cannot be set, so GET /print also accepts the HttpOnly cookies.
  // A public results page sends only the tournament's public address.
  async function sessionOf(req) {
    const token = req.get('x-auth-token');
    if (token) return security.findSession(rootDb, token);
    if (req.method === 'GET' && req.path.startsWith('/print/')) {
      const cookies = readCookies(req);
      for (const kind of STAFF) {
        const session = await security.findSession(rootDb, cookies[COOKIE + kind]);
        if (session) return session;
      }
    }
    const slug = req.get('x-tournament') || (req.path.startsWith('/print/') ? req.query.t : null);
    if (slug && req.method === 'GET') {
      const c = await rootDb.prepare('SELECT id FROM competition WHERE public_slug=? AND results_public').get(String(slug));
      if (c) return { kind: 'public', competitionId: c.id };
    }
    return null;
  }

  // Changes other than marks may sign someone out or open another tournament
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && !req.path.startsWith('/judge/')) {
      const { json } = res;
      res.json = (body) => { security.forgetSessions(); return json.call(res, body); };
    }
    next();
  });

  app.use(['/api', '/print'], (req, res, next) => {
    // req.path is relative to the mount point here
    const full = { method: req.method, path: req.baseUrl + req.path, query: req.query, headers: req.headers, get: (h) => req.get(h) };
    sessionOf(full).then((session) => {
      req.session = session;
      req.db = rootDb.forCompetition(session?.competitionId ?? null);
      next();
    }, (e) => sendError(res, e));
  });

  function setSessionCookie(req, res, kind, token) {
    res.cookie(COOKIE + kind, token, {
      httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/print', maxAge: 14 * 24 * 60 * 60 * 1000,
    });
  }

  /** Every route names who may call it. */
  const allow = (...kinds) => (req, res, next) => {
    if (!req.session) return res.status(401).json({ error: 'Please sign in' });
    if (!kinds.includes(req.session.kind)) return res.status(403).json({ error: 'You do not have access to this' });
    next();
  };
  const anyone    = (req, res, next) => next();
  const organizer = allow('organizer');
  const staff     = allow('organizer', 'chairman');
  const signedIn  = allow('organizer', 'chairman', 'judge');
  const viewer    = allow('organizer', 'chairman', 'public');
  // Features that use this server's own outside credentials.
  const adminOnly = (req, res, next) => {
    const email = String(admin.email || '').trim().toLowerCase();
    if (!req.session) return res.status(401).json({ error: 'Please sign in' });
    if (!email || req.session.kind !== 'organizer' || req.session.email !== email) {
      return res.status(403).json({ error: 'Only the site administrator can do this' });
    }
    next();
  };

  // ── Ids in the URL must belong to the open tournament ──────────────────────
  const IN_CATEGORY = 'JOIN category c ON c.id=x.category_id WHERE x.id=? AND c.competition_id=?';
  const OWNED = {
    catId:        'SELECT 1 FROM category x WHERE x.id=? AND x.competition_id=?',
    judgeId:      'SELECT 1 FROM official x WHERE x.id=? AND x.competition_id=?',
    entryId:      'SELECT 1 FROM entry x WHERE x.id=? AND x.competition_id=?',
    roundId:      `SELECT 1 FROM round x ${IN_CATEGORY}`,
    roundDanceId: `SELECT 1 FROM round_dance d JOIN round x ON x.id=d.round_id JOIN category c ON c.id=x.category_id
                   WHERE d.id=? AND c.competition_id=?`,
  };
  OWNED.oid = OWNED.judgeId;
  OWNED.rid = OWNED.roundId;
  OWNED.rdid = OWNED.roundDanceId;

  for (const [name, sql] of Object.entries(OWNED)) {
    app.param(name, (req, res, next, value) => {
      if (!req.session) return res.status(401).json({ error: 'Please sign in' });
      const id = Number(value);
      if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ error: 'Not found' });
      // asked together with the other ids; wrap() waits for the answers before the handler runs
      const check = req.db.prepare(sql).get(id, req.db.competitionId).then((row) => { if (!row) throw new UserError('Not found', 404); });
      check.catch(() => {});
      (req.checks ||= []).push(check);
      next();
    });
  }

  // ── Helpers ────────────────────────────────────────────────────────────────
  const wrap = (fn) => (req, res) =>
    Promise.all(req.checks || []).then(() => fn(req, res, req.db)).catch((e) => sendError(res, e));
  const idOf = (value) => {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id < 1) throw new UserError('Not found', 404);
    return id;
  };
  const html = (res, s) => res.type('html').send(s);
  const originOf = (req) => `${req.protocol}://${req.get('host')}`;

  /** The open tournament, or an error the page can show. */
  async function requireCompetition(db) {
    const comp = await getActiveCompetition(db);
    if (!comp) throw new UserError('No tournament is open');
    return comp;
  }
  async function requireUnlocked(db) {
    if (await security.isLocked(db)) throw new UserError('Competition is locked.', 403);
  }

  /**
   * Create and draw the next round of a category. Creating a round replaces one
   * with the same number, so refuse once judges have started marking that one.
   */
  function startRound(db, categoryId, { ordinal, judgesLimit, heats, battles, ...round }) {
    return db.lockTx(`rounds:${categoryId}`, async () => {
      const { judging_system, marked } = await db.prepare(
        `SELECT judging_system, EXISTS (SELECT 1 FROM round r JOIN round_dance rd ON rd.round_id=r.id JOIN mark m ON m.round_dance_id=rd.id
         WHERE r.category_id=category.id AND r.ordinal>=?) AS marked FROM category WHERE id=?`
      ).get(ordinal, categoryId);
      if (marked) throw new UserError('The next round already has marks.', 409);
      if (battle.isBattle({ judging_system }, round.kind) && !heats) throw new UserError('error_battle_draw', 409);
      await db.prepare('DELETE FROM round WHERE category_id=? AND ordinal>?').run(categoryId, ordinal);
      const created = await createRound(db, categoryId, { ordinal, ...round });
      if (judgesLimit) await db.prepare('UPDATE round SET active_judges_limit=? WHERE id=?').run(judgesLimit, created.id);
      const draw = await drawRound(db, created.id, { created, ...(heats ? { heats, numHeats: battles || Math.max(...heats.values()) } : {}) });
      await db.prepare("UPDATE category SET status='running' WHERE id=?").run(categoryId);
      broadcast(db, 'round:created', { categoryId, roundId: created.id, kind: round.kind });
      return { id: created.id, numHeats: draw.numHeats, firstDance: created.danceRows[0] };
    });
  }

  /** The round being judged now: the one the scrutineer opened last. */
  const roundOnFloor = (db) => db.prepare(
    `SELECT r.id, r.kind, r.category_id, c.name AS category_name
     FROM round r JOIN category c ON c.id=r.category_id
     WHERE r.status='judging' AND c.competition_id=? ORDER BY r.opened_at DESC NULLS LAST, r.id DESC LIMIT 1`
  ).get(db.competitionId);

  const dancesOfRound = async (db, roundId) =>
    (await db.prepare('SELECT dance_code FROM round_dance WHERE round_id=? ORDER BY dance_order').all(roundId)).map((d) => d.dance_code);

  // ══════════════════════════════════════════════════════════════════════════
  // COMPETITION
  // ══════════════════════════════════════════════════════════════════════════

  app.get('/api/competition', anyone, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.json(null);
    const { id, name, event_date, location, organizer_names, is_locked, language, results_public, studio_mode } = comp;
    const out = { id, name, event_date, location, organizer_names, is_locked, language, results_public, studio_mode };
    if (STAFF.includes(req.session.kind)) Object.assign(out, { join_code: comp.join_code, public_slug: comp.public_slug });
    res.json(out);
  }));

  app.get('/api/competitions', organizer, wrap(async (req, res, db) => {
    res.json(await registration.ofOrganizer(rootDb, req.session.organizerId));
  }));

  async function requireRoomForTournament(organizerId) {
    const { n } = await rootDb.prepare('SELECT COUNT(*) n FROM competition WHERE organizer_id=?').get(organizerId);
    if (n >= 200) throw new UserError('Too many tournaments on this account');
  }

  /** Create a tournament and open it. */
  app.post('/api/competitions', organizer, wrap(async (req, res, db) => {
    await requireRoomForTournament(req.session.organizerId);
    const { src_id, ...fields } = req.body;
    const created = await tournament.createCompetition(db, req.session.organizerId, fields);
    await security.openTournament(db, req.session, created.id);
    res.status(201).json(created);
  }));

  app.put('/api/competition', organizer, wrap(async (req, res, db) => {
    await requireCompetition(db);
    await tournament.updateCompetition(db, req.body);
    res.json({ ok: true });
  }));

  app.post('/api/active-competition', organizer, wrap(async (req, res, db) => {
    const id = Number(req.body.id);
    const mine = Number.isSafeInteger(id) && await db.prepare(
      `SELECT 1 FROM competition WHERE id=? AND (organizer_id=? OR id IN (
         SELECT competition_id FROM competition_member WHERE organizer_id=? AND role IN ('admin','scrutineer')))`
    ).get(id, req.session.organizerId, req.session.organizerId);
    if (!mine) throw new UserError('Tournament not found', 404);
    await security.openTournament(db, req.session, id);
    res.json({ ok: true });
  }));

  app.delete('/api/competition/:id', organizer, wrap(async (req, res, db) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) throw new UserError('Tournament not found', 404);
    const r = await db.prepare('DELETE FROM competition WHERE id=? AND organizer_id=?').run(id, req.session.organizerId);
    if (!r.changes) throw new UserError('Tournament not found', 404);
    res.json({ ok: true });
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // CATEGORIES
  // ══════════════════════════════════════════════════════════════════════════

  app.post('/api/categories', organizer, wrap(async (req, res, db) => {
    await requireCompetition(db);
    const created = await tournament.createCategory(db, req.body);
    broadcast(db, 'categories:updated', {});
    res.status(201).json(created);
  }));

  app.put('/api/categories/:catId', organizer, wrap(async (req, res, db) => {
    const started = await db.prepare('SELECT 1 FROM round WHERE category_id=? LIMIT 1').get(+req.params.catId);
    if (started) throw new UserError('This category has already started', 409);
    await tournament.updateCategory(db, +req.params.catId, req.body);
    broadcast(db, 'categories:updated', {});
    res.json({ ok: true });
  }));

  app.delete('/api/categories/:catId', organizer, wrap(async (req, res, db) => {
    await db.prepare('DELETE FROM category WHERE id=?').run(+req.params.catId);
    broadcast(db, 'categories:updated', {});
    res.json({ ok: true });
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // OFFICIALS (judges, chairman)
  // ══════════════════════════════════════════════════════════════════════════

  /** Who this session belongs to; used by pages to restore themselves. */
  app.get('/api/me', signedIn, wrap(async (req, res, db) => {
    const { kind, email, officialId } = req.session;
    const official = officialId
      ? await db.prepare('SELECT id, full_name, role, judge_letter FROM official WHERE id=?').get(officialId)
      : null;
    const { name } = (kind === 'organizer' && await rootDb.prepare('SELECT display_name AS name FROM organizer WHERE id=?').get(req.session.organizerId)) || {};
    res.json({ kind, email, name: name || null, official, isAdmin: kind === 'organizer' && isAdmin(email) });
  }));

  app.put('/api/account', organizer, wrap(async (req, res) => {
    const name = String(req.body.display_name ?? '').trim().slice(0, 120);
    if (!name) throw new UserError('error_no_name');
    await rootDb.prepare('UPDATE organizer SET display_name=? WHERE id=?').run(name, req.session.organizerId);
    res.json({ ok: true, name });
  }));

  app.post('/api/account/password', organizer, wrap(async (req, res) => {
    if (isAdmin(req.session.email)) throw new UserError('error_admin_password');
    const forget = await security.countAttempt(rootDb, 'organizer', [{ key: `password:${req.session.organizerId}`, max: 10 }]);
    await security.changePassword(rootDb, req.session, req.body.current, req.body.password);
    await forget();
    res.json({ ok: true });
  }));

  app.get('/api/judges', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.json([]);
    res.json(await db.prepare(
      `SELECT id, full_name, role, judge_letter, studio_name, pin
       FROM official WHERE competition_id=? ORDER BY role DESC, judge_letter NULLS LAST`
    ).all(comp.id));
  }));

  /** Add a judge or chairman manually */
  app.post('/api/judges', staff, wrap(async (req, res, db) => {
    await requireCompetition(db);
    const { role = 'judge' } = req.body;
    const full_name = tournament.text(req.body.full_name);
    const studio_name = tournament.text(req.body.studio_name);
    if (!full_name) throw new UserError('full_name is required');
    if (!['judge', 'chairman'].includes(role)) throw new UserError('role must be judge or chairman');

    const judge = await db.lockTx(`officials:${db.competitionId}`, async () => {
      const judge_letter = role === 'judge' ? await officials.freeLetter(db) : null;
      const pin = await officials.freePin(db);
      const { id } = await db.prepare(
        'INSERT INTO official (competition_id, full_name, role, judge_letter, studio_name, pin) VALUES (?,?,?,?,?,?) RETURNING id'
      ).run(db.competitionId, full_name, role, judge_letter, studio_name, pin);
      return { id, full_name, role, judge_letter, studio_name, pin };
    });
    broadcast(db, 'judges:updated', {});
    res.json(judge);
  }));

  const digits = (v) => String(v ?? '').replace(/[\s-]/g, '');
  const STILL_ON = `CASE WHEN c.event_date IS NULL THEN c.created_at::date + 30
                         ELSE GREATEST(c.event_date, c.created_at::date) + 3 END >= current_date`;

  /** The first step on a tablet: the tournament's code gives the names to choose from. */
  app.post('/api/judges/tournament', anyone, wrap(async (req, res) => {
    const code = digits(req.body.code);
    if (!/^\d{5}$/.test(code)) throw new UserError('error_no_tournament', 404);
    const forget = await security.countAttempt(rootDb, 'tournament', [{ key: `ip:${req.ip}`, max: 30 }]);
    const c = await rootDb.prepare(`SELECT c.id, c.name, c.event_date, c.location, ${STILL_ON} AS current FROM competition c WHERE c.join_code=?`).get(code);
    if (!c) throw new UserError('error_no_tournament', 404);
    if (!c.current) throw new UserError('error_passcode_expired', 410);
    await forget();
    const people = await rootDb.prepare(
      "SELECT id, full_name AS name, role, judge_letter AS letter FROM official WHERE competition_id=? AND pin IS NOT NULL ORDER BY role='chairman', judge_letter NULLS LAST, id").all(c.id);
    res.json({ code, name: c.name, event_date: c.event_date, location: c.location, officials: people });
  }));

  app.post('/api/judges/login', anyone, wrap(async (req, res) => {
    const code = digits(req.body.code);
    const named = req.body.official_id !== undefined; // chose their name in the list, and typed the short PIN
    if (!(named ? /^\d{4}$/ : /^\d{6}$/).test(code)) throw new UserError('error_invalid_passcode', 401);
    // Codes are short, so guesses are limited and old tournaments stop accepting them
    const who = Number.isSafeInteger(+req.body.official_id) ? +req.body.official_id : 0;
    const forget = await security.countAttempt(rootDb, 'judge', [
      { key: `ip:${req.ip}`, max: 20 }, ...(named ? [{ key: `official:${who}`, max: 10 }] : []),
    ]);
    const official = await rootDb.prepare(
      `SELECT o.id, o.full_name, o.role, o.judge_letter, o.competition_id, c.name AS competition, ${STILL_ON} AS current
       FROM official o JOIN competition c ON c.id = o.competition_id
       WHERE ${named ? 'o.id=? AND c.join_code=? AND right(o.pin, 4)=?' : 'o.pin=?'}`
    ).get(...(named ? [who, digits(req.body.tournament), code] : [code]));
    if (!official) throw new UserError('error_invalid_passcode', 401);
    if (!official.current) throw new UserError('error_passcode_expired', 401);
    await forget();
    const kind = official.role === 'chairman' ? 'chairman' : 'judge';
    const token = await security.issueSession(rootDb, { kind, competitionId: official.competition_id, officialId: official.id });
    if (kind === 'chairman') setSessionCookie(req, res, kind, token);
    const { id, full_name, role, judge_letter } = official;
    res.json({ id, full_name, role, judge_letter, token, competition: official.competition });
  }));

  /** Sign-in QR for one judge's tablet. */
  app.get('/api/judges/:judgeId/qr', staff, wrap(async (req, res, db) => {
    const { pin } = await db.prepare('SELECT pin FROM official WHERE id=?').get(+req.params.judgeId);
    if (!pin) throw new UserError('This judge has no code yet', 404);
    res.json({ src: await printouts.loginQr(originOf(req), pin, req.query.lang) });
  }));

  app.delete('/api/judges/:judgeId', staff, wrap(async (req, res, db) => {
    await db.lockTx(`officials:${db.competitionId}`, async () => {
      await db.prepare('DELETE FROM official WHERE id=?').run(+req.params.judgeId);
      await officials.resequenceLetters(db);
    });
    broadcast(db, 'judges:updated', {});
    res.json({ ok: true });
  }));

  app.post('/api/judges/:judgeId/update', staff, wrap(async (req, res, db) => {
    const id = +req.params.judgeId;
    const { role } = req.body;
    const full_name = tournament.text(req.body.full_name);
    if (!full_name) throw new UserError('full_name is required');
    if (!['judge', 'chairman'].includes(role)) throw new UserError('invalid role');

    await db.lockTx(`officials:${db.competitionId}`, async () => {
      const old = await db.prepare('SELECT role, pin FROM official WHERE id=?').get(id);
      const pin = req.body.new_code || !old.pin ? await officials.freePin(db) : old.pin;
      if (role === 'chairman') await db.prepare('DELETE FROM category_judge WHERE official_id=?').run(id);
      await db.prepare('UPDATE official SET full_name=?, role=?, judge_letter=NULL, pin=?, studio_name=? WHERE id=?')
        .run(full_name, role, pin, tournament.text(req.body.studio_name), id);
      await officials.resequenceLetters(db);
      if (old.role !== role || old.pin !== pin) await security.revokeOfficial(db, id);
    });
    broadcast(db, 'judges:updated', {});
    res.json({ ok: true });
  }));

  // ── Criteria catalogue (FlyMark-style artistic judging) ──────────────
  // Additive & self-contained. Remove this block + criteria.html + the
  // criteria table to fully revert.
  app.get('/api/criteria', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.json([]);
    const rows = await db.prepare(
      `SELECT id, name, name_en, range_min, range_max, sort_order, allow_double, active
       FROM criteria WHERE competition_id=? ORDER BY sort_order, id`
    ).all(comp.id);
    res.json(rows);
  }));

  app.post('/api/criteria', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.status(400).json({ error: 'No competition loaded.' });
    const { name, name_en, range_min, range_max, allow_double } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'name is required' });

    const rmin = Number.isFinite(+range_min) ? +range_min : 1;
    const rmax = Number.isFinite(+range_max) ? +range_max : 20;
    if (rmax <= rmin) return res.status(400).json({ error: 'range_max must be greater than range_min' });

    const maxOrder = (await db.prepare('SELECT COALESCE(MAX(sort_order),0) AS m FROM criteria WHERE competition_id=?').get(comp.id)).m;
    const result = await db.prepare(
      `INSERT INTO criteria (competition_id, name, name_en, range_min, range_max, sort_order, allow_double)
       VALUES (?,?,?,?,?,?,?) RETURNING id`
    ).run(comp.id, name.trim(), name_en?.trim() || null, rmin, rmax, maxOrder + 1, allow_double ? 1 : 0);

    broadcast(db, 'criteria:updated', {});
    res.json({ id: result.id });
  }));

  // Bulk save (used by the grid "Save" button): updates existing rows in place.
  app.post('/api/criteria/save', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.status(400).json({ error: 'No competition loaded.' });
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const upd = db.prepare(
      `UPDATE criteria SET name=?, name_en=?, range_min=?, range_max=?, sort_order=?, allow_double=?
       WHERE id=? AND competition_id=?`
    );
    await db.tx(async () => {
      for (const [i, it] of items.entries()) {
        if (!it || !it.id) continue;
        const rmin = Number.isFinite(+it.range_min) ? +it.range_min : 1;
        const rmax = Number.isFinite(+it.range_max) ? +it.range_max : 20;
        await upd.run(
          String(it.name ?? '').trim() || 'Criterion',
          (it.name_en ?? '').trim() || null,
          rmin, rmax,
          Number.isFinite(+it.sort_order) ? +it.sort_order : i + 1,
          it.allow_double ? 1 : 0,
          +it.id, comp.id
        );
      }
    });
    broadcast(db, 'criteria:updated', {});
    res.json({ ok: true, saved: items.length });
  }));

  app.delete('/api/criteria/:id', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.status(400).json({ error: 'No competition loaded.' });
    await db.prepare('DELETE FROM criteria WHERE id=? AND competition_id=?').run(+req.params.id, comp.id);
    broadcast(db, 'criteria:updated', {});
    res.json({ ok: true });
  }));

  // Seed a standard artistic-criteria set for quick testing (idempotent-ish:
  // only seeds when the competition currently has zero criteria).
  app.post('/api/criteria/seed-defaults', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.status(400).json({ error: 'No competition loaded.' });
    const count = (await db.prepare('SELECT COUNT(*) AS c FROM criteria WHERE competition_id=?').get(comp.id)).c;
    if (count > 0) return res.json({ ok: true, seeded: 0, note: 'criteria already exist' });

    // FlyMark's full criteria set (Img 12) — English names are exact;
    // Georgian names are localized translations the organizer can edit.
    const defaults = [
      ['არტისტიზმი', 'Artistry'],
      ['იმიჯი', 'Image'],
      ['კრეატიულობა', 'Creativity'],
      ['სანახაობრიობა', 'Entertainment'],
      ['დინამიკა', 'Dynamic'],
      ['მუსიკალურობა', 'Musicality'],
      ['სინქრონულობა', 'Synchronization'],
      ['სტილების რაოდენობა', 'Number of style'],
      ['სირთულე', 'Complexity'],
      ['შესრულების დონე', 'Level of execution'],
      ['ტექნიკა', 'Technique'],
      ['კომპოზიცია', 'Composition'],
      ['სახე / образ', 'Character'],
      ['ლექსიკა', 'Vocabulary'],
      ['სტილი', 'Style'],
      ['შესრულების ხარისხი', 'Quality'],
      ['ქორეოგრაფია', 'Choreographic'],
      ['გამომსახველობა', 'Expression'],
      ['ურთიერთქმედება', 'Interaction'],
      ['სტილთან შესაბამისობა', 'Consistency of style'],
      ['ჰარმონიულობა', 'Harmony'],
      ['შოუ', 'Show'],
      ['შეთანხმებულობა', 'Coherence']
    ];
    const ins = db.prepare(
      `INSERT INTO criteria (competition_id, name, name_en, range_min, range_max, sort_order, allow_double)
       VALUES (?,?,?,1,20,?,0)`
    );
    await db.tx(async () => {
      for (const [i, d] of defaults.entries()) await ins.run(comp.id, d[0], d[1], i + 1);
    });
    broadcast(db, 'criteria:updated', {});
    res.json({ ok: true, seeded: defaults.length });
  }));

  // ── Criteria scoring (step 3+4): judge input + results ───────────────
  // Everything needed to render the grid and compute results for one
  // criteria-based category. Additive; touches no existing judging flow.
  app.get('/api/criteria-scoring/:catId', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.status(400).json({ error: 'No competition loaded.' });
    const catId = +req.params.catId;
    const category = await db.prepare('SELECT id, name, judging_system FROM category WHERE id=? AND competition_id=?').get(catId, comp.id);
    if (!category) return res.status(404).json({ error: 'Category not found' });

    const criteria = await db.prepare(
      `SELECT id, name, name_en, range_min, range_max FROM criteria
       WHERE competition_id=? AND active=1 ORDER BY sort_order, id`
    ).all(comp.id);

    const judges = await db.prepare(
      `SELECT id, full_name, judge_letter FROM official
       WHERE competition_id=? AND role='judge' ORDER BY judge_letter NULLS LAST, id`
    ).all(comp.id);

    const entries = await db.prepare(
      `SELECT id, start_number, name1, name2, studio_name FROM entry
       WHERE category_id=? AND status!='withdrawn' ORDER BY start_number NULLS LAST, name1`
    ).all(catId);

    const marks = await db.prepare(
      `SELECT official_id, entry_id, criterion_id, score FROM criteria_mark WHERE category_id=?`
    ).all(catId);

    res.json({ category, criteria, judges, entries, marks });
  }));

  app.post('/api/criteria-scoring/:catId/score', staff, wrap(async (req, res, db) => {
    await requireUnlocked(db);
    const comp = await getActiveCompetition(db);
    if (!comp) return res.status(400).json({ error: 'No competition loaded.' });
    const catId = +req.params.catId;
    const { official_id, entry_id, criterion_id } = req.body;
    let { score } = req.body;
    if (!official_id || !entry_id || !criterion_id)
      return res.status(400).json({ error: 'official_id, entry_id, criterion_id are required' });

    const valid = await db.prepare(
      `SELECT 1 FROM entry e, official o, criteria k
       WHERE e.id=? AND e.category_id=? AND o.id=? AND o.competition_id=? AND k.id=? AND k.competition_id=?`
    ).get(+entry_id, catId, +official_id, comp.id, +criterion_id, comp.id);
    if (!valid) throw new UserError('Not found', 404);

    // clamp to the criterion range; empty score clears the cell
    const crit = await db.prepare('SELECT range_min, range_max FROM criteria WHERE id=?').get(+criterion_id);
    if (score === '' || score === null || score === undefined) {
      await db.prepare('DELETE FROM criteria_mark WHERE category_id=? AND official_id=? AND entry_id=? AND criterion_id=?')
        .run(catId, +official_id, +entry_id, +criterion_id);
      broadcast(db, 'criteria:score', { catId });
      return res.json({ ok: true, cleared: true });
    }
    score = +score;
    if (!Number.isFinite(score)) return res.status(400).json({ error: 'score must be a number' });
    if (crit) score = Math.max(crit.range_min, Math.min(crit.range_max, score));

    await db.prepare(
      `INSERT INTO criteria_mark (category_id, official_id, entry_id, criterion_id, score, updated_at)
       VALUES (?,?,?,?,?,now())
       ON CONFLICT(category_id, official_id, entry_id, criterion_id)
       DO UPDATE SET score=excluded.score, updated_at=now()`
    ).run(catId, +official_id, +entry_id, +criterion_id, score);

    broadcast(db, 'criteria:score', { catId });
    res.json({ ok: true, score });
  }));

  // Aggregated results: total per entry across all criteria & all judges.
  app.get('/api/criteria-scoring/:catId/results', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.status(400).json({ error: 'No competition loaded.' });
    const catId = +req.params.catId;

    const entries = await db.prepare(
      `SELECT id, start_number, name1, name2, studio_name FROM entry
       WHERE category_id=? AND status!='withdrawn'`
    ).all(catId);

    const rows = await db.prepare(
      `SELECT entry_id, official_id, SUM(score) AS judge_total, COUNT(*) AS n
       FROM criteria_mark WHERE category_id=? GROUP BY entry_id, official_id`
    ).all(catId);

    const byEntry = {};
    for (const r of rows) {
      (byEntry[r.entry_id] ||= { total: 0, judges: 0 });
      byEntry[r.entry_id].total += r.judge_total;
      byEntry[r.entry_id].judges += 1;
    }

    const results = entries.map(e => {
      const agg = byEntry[e.id] || { total: 0, judges: 0 };
      return {
        entry_id: e.id,
        start_number: e.start_number,
        name: e.name2 ? `${e.name1} & ${e.name2}` : e.name1,
        studio_name: e.studio_name,
        total: Math.round(agg.total * 100) / 100,
        judges_scored: agg.judges,
        average: agg.judges ? Math.round((agg.total / agg.judges) * 100) / 100 : 0
      };
    }).sort((a, b) => b.total - a.total);

    results.forEach((r, i) => { r.place = i + 1; });
    res.json({ results });
  }));

  // Detailed protocol for printing: competition + category + full per-judge
  // and per-criterion breakdown, ranked. Read-only, additive.
  app.get('/api/criteria-scoring/:catId/protocol', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.status(400).json({ error: 'No competition loaded.' });
    const catId = +req.params.catId;
    const category = await db.prepare('SELECT id, name FROM category WHERE id=? AND competition_id=?').get(catId, comp.id);
    if (!category) return res.status(404).json({ error: 'Category not found' });

    const criteria = await db.prepare(
      `SELECT id, name, name_en, range_min, range_max FROM criteria
       WHERE competition_id=? AND active=1 ORDER BY sort_order, id`
    ).all(comp.id);
    const judges = await db.prepare(
      `SELECT id, full_name, judge_letter FROM official
       WHERE competition_id=? AND role='judge' ORDER BY judge_letter NULLS LAST, id`
    ).all(comp.id);
    const entries = await db.prepare(
      `SELECT id, start_number, name1, name2, studio_name FROM entry
       WHERE category_id=? AND status!='withdrawn'`
    ).all(catId);
    const marks = await db.prepare(
      `SELECT official_id, entry_id, criterion_id, score FROM criteria_mark WHERE category_id=?`
    ).all(catId);

    // build per-entry aggregation
    const detail = entries.map(e => {
      const perJudge = {};
      let grand = 0;
      for (const j of judges) {
        const jm = marks.filter(m => m.entry_id === e.id && m.official_id === j.id);
        const jt = jm.reduce((s, m) => s + (m.score || 0), 0);
        perJudge[j.id] = jm.length ? jt : null;
        grand += jt;
      }
      return {
        entry_id: e.id,
        start_number: e.start_number,
        name: e.name2 ? `${e.name1} & ${e.name2}` : e.name1,
        studio_name: e.studio_name,
        perJudge,
        total: Math.round(grand * 100) / 100
      };
    }).sort((a, b) => b.total - a.total);
    detail.forEach((d, i) => { d.place = d.total > 0 ? i + 1 : null; });

    res.json({
      competition: { name: comp.name, event_date: comp.event_date, location: comp.location, organizer_names: comp.organizer_names },
      category, criteria, judges, results: detail
    });
  }));

  // ── Rich judge metadata (FlyMark-style judges table) ─────────────────
  // Separate from the basic /api/judges routes so the existing add flow is
  // untouched. Purely additive.
  app.get('/api/judges/details', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.json([]);
    const rows = await db.prepare(
      `SELECT id, full_name, judge_letter, role, studio_name, city, email, language,
              is_chairman, is_sport_inspector
       FROM official WHERE competition_id=? AND role='judge'
       ORDER BY judge_letter NULLS LAST, full_name`
    ).all(comp.id);
    res.json(rows);
  }));

  app.patch('/api/judges/:judgeId/details', staff, wrap(async (req, res, db) => {
    await requireUnlocked(db);
    const comp = await getActiveCompetition(db);
    if (!comp) return res.status(400).json({ error: 'No competition loaded.' });
    const id = +req.params.judgeId;
    const cur = await db.prepare('SELECT id FROM official WHERE id=? AND competition_id=?').get(id, comp.id);
    if (!cur) return res.status(404).json({ error: 'Judge not found' });

    const b = req.body || {};
    // only update provided fields (partial update)
    const sets = [], vals = [];
    const setIf = (key, col, transform) => {
      if (Object.prototype.hasOwnProperty.call(b, key)) {
        sets.push(`${col}=?`);
        vals.push(transform ? transform(b[key]) : (b[key] ?? null));
      }
    };
    setIf('full_name', 'full_name', v => String(v || '').trim() || 'Judge');
    setIf('studio_name', 'studio_name', v => (String(v || '').trim() || null));
    setIf('city', 'city', v => (String(v || '').trim() || null));
    setIf('email', 'email', v => (String(v || '').trim() || null));
    setIf('language', 'language', v => (String(v || '').trim() || null));
    setIf('is_chairman', 'is_chairman', v => (v ? 1 : 0));
    setIf('is_sport_inspector', 'is_sport_inspector', v => (v ? 1 : 0));
    if (!sets.length) return res.json({ ok: true, unchanged: true });

    vals.push(id, comp.id);
    await db.prepare(`UPDATE official SET ${sets.join(', ')} WHERE id=? AND competition_id=?`).run(...vals);
    broadcast(db, 'judges:updated', {});
    res.json({ ok: true });
  }));

  app.get('/api/judges/assignments', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.json([]);
    const judges = await db.prepare(
      `SELECT id, full_name, role, judge_letter, studio_name, pin
       FROM official WHERE competition_id=? ORDER BY role DESC, judge_letter NULLS LAST`
    ).all(comp.id);
    const assignments = await db.prepare(
      `SELECT cj.official_id, cj.category_id FROM category_judge cj
       JOIN category c ON c.id=cj.category_id WHERE c.competition_id=?`
    ).all(comp.id);
    const map = {};
    for (const a of assignments) (map[a.official_id] ||= []).push(a.category_id);
    judges.forEach(j => { j.categories = map[j.id] || []; });
    res.json(judges);
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // ENTRIES (manual add/remove/status/DQ)
  // ══════════════════════════════════════════════════════════════════════════

  app.get('/api/categories/:catId/entries', staff, wrap(async (req, res, db) => {
    const catId = +req.params.catId;
    const rows = await db.prepare(
      `SELECT id, start_number, name1, name1_ka, name2, name2_ka,
              studio_name, status, is_present, is_seeded, added_manually,
              disqualified, dq_reason, final_place
       FROM entry WHERE category_id=? ORDER BY start_number NULLS LAST, name1`
    ).all(catId);
    res.json(rows);
  }));

  /** Manually add an entry to a category */
  app.post('/api/categories/:catId/entries', staff, wrap(async (req, res, db) => {
    const catId = +req.params.catId;
    const name1 = tournament.text(req.body.name1, 120);
    if (!name1) throw new UserError('name1 is required');
    const r = await db.prepare(
      `INSERT INTO entry (competition_id, category_id, name1, name2, studio_name, added_manually, status)
       VALUES (?,?,?,?,?,1,'active') RETURNING id`
    ).run(db.competitionId, catId, name1, tournament.text(req.body.name2, 120), tournament.text(req.body.studio_name, 120));
    broadcast(db, 'entries:updated', { categoryId: catId });
    res.json({ id: r.id, name1 });
  }));

  app.delete('/api/entries/:entryId', staff, wrap(async (req, res, db) => {
    const id = +req.params.entryId;
    const drawn = await db.prepare('SELECT 1 FROM heat_entry WHERE entry_id=? LIMIT 1').get(id);
    if (drawn) throw new UserError('This couple is already in a draw. Mark it as withdrawn instead.', 409);
    await db.prepare('DELETE FROM registration WHERE entry_id=?').run(id); // what the dancer wrote goes too
    await db.prepare('DELETE FROM entry WHERE id=?').run(id);
    broadcast(db, 'entries:updated', {});
    res.json({ ok: true });
  }));

  /** Update entry status (present/missing/withdrawn/excused) */
  app.post('/api/entries/:entryId/status', staff, wrap(async (req, res, db) => {
    const { status } = req.body;
    const allowed = ['active', 'missing', 'excused', 'withdrawn'];
    if (!allowed.includes(status)) return res.status(400).json({ error: 'invalid status' });
    await db.prepare('UPDATE entry SET status=? WHERE id=?').run(status, +req.params.entryId);
    broadcast(db, 'entries:updated', {});
    res.json({ ok: true });
  }));

  /** Disqualify / un-disqualify an entry */
  app.post('/api/entries/:entryId/disqualify', staff, wrap(async (req, res, db) => {
    const { disqualified, reason } = req.body;
    const dq = disqualified ? 1 : 0;
    await db.prepare('UPDATE entry SET disqualified=?, dq_reason=? WHERE id=?').run(dq, reason || null, +req.params.entryId);
    // If disqualified and this entry has a final placing, push it to last
    if (dq) {
      const entry = await db.prepare('SELECT category_id FROM entry WHERE id=?').get(+req.params.entryId);
      if (entry) {
        // Re-compute placings to push DQ to last
        const allPlacings = await db.prepare('SELECT id, place FROM category_placing WHERE category_id=? ORDER BY place').all(entry.category_id);
        if (allPlacings.length) {
          const maxPlace = allPlacings[allPlacings.length - 1].place;
          await db.prepare('UPDATE category_placing SET place=? WHERE entry_id=? AND category_id=?').run(maxPlace + 1, +req.params.entryId, entry.category_id);
          await db.prepare('UPDATE entry SET final_place=? WHERE id=?').run(maxPlace + 1, +req.params.entryId);
        }
      }
    }
    await audit(db, 'system', dq ? 'entry.disqualify' : 'entry.reinstate', { entryId: +req.params.entryId, reason });
    broadcast(db, 'entries:updated', {});
    res.json({ ok: true });
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // CATEGORY ↔ JUDGE ASSIGNMENTS
  // ══════════════════════════════════════════════════════════════════════════

  app.post('/api/categories/:catId/judges/:judgeId', staff, wrap(async (req, res, db) => {
    await db.prepare('INSERT INTO category_judge (category_id, official_id) VALUES (?,?) ON CONFLICT DO NOTHING').run(+req.params.catId, +req.params.judgeId);
    res.json({ ok: true });
  }));

  app.delete('/api/categories/:catId/judges/:judgeId', staff, wrap(async (req, res, db) => {
    await db.prepare('DELETE FROM category_judge WHERE category_id=? AND official_id=?').run(+req.params.catId, +req.params.judgeId);
    res.json({ ok: true });
  }));

  app.put('/api/categories/:catId/judges', staff, wrap(async (req, res, db) => {
    const catId = +req.params.catId;
    const { judgeIds } = req.body;
    if (!Array.isArray(judgeIds)) throw new UserError('judgeIds array required');
    const count = await db.tx(async () => {
      await db.prepare('DELETE FROM category_judge WHERE category_id=?').run(catId);
      return (await db.prepare(
        `INSERT INTO category_judge (category_id, official_id)
         SELECT ?::bigint, id FROM official WHERE competition_id=? AND id = ANY(?::bigint[])`
      ).run(catId, db.competitionId, judgeIds.map(Number))).changes;
    });
    res.json({ ok: true, count });
  }));

  app.get('/api/categories/:catId/judge-conflicts', staff, wrap(async (req, res, db) => {
    const catId = +req.params.catId;
    const judges = await db.prepare(
      `SELECT o.id, o.full_name, o.judge_letter, o.studio_name
       FROM official o JOIN category_judge cj ON cj.official_id=o.id
       WHERE cj.category_id=? AND o.studio_name IS NOT NULL AND trim(o.studio_name)!=''`
    ).all(catId);
    if (!judges.length) return res.json({ conflicts: [] });
    const entries = await db.prepare(
      `SELECT start_number, name1, name2, studio_name FROM entry
       WHERE category_id=? AND status='active' AND studio_name IS NOT NULL AND trim(studio_name)!=''`
    ).all(catId);
    const conflicts = [];
    for (const j of judges) {
      const js = j.studio_name.toLowerCase().trim();
      const conflicting = entries.filter(e => {
        const es = e.studio_name.toLowerCase().trim();
        return js === es || js.includes(es) || es.includes(js);
      });
      if (conflicting.length) conflicts.push({
        judgeId: j.id, judgeName: j.full_name, judgeLetter: j.judge_letter, studio: j.studio_name,
        entries: conflicting.map(e => ({ startNumber: e.start_number, couple: e.name2 ? `${e.name1} & ${e.name2}` : e.name1, studio: e.studio_name })),
      });
    }
    res.json({ conflicts });
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // SCRUTINEER AUTH
  // ══════════════════════════════════════════════════════════════════════════

  app.post('/api/auth/register', anyone, wrap(async (req, res) => {
    if (!registrationOpen) throw new UserError('Registration is closed', 403);
    const { email, password, display_name } = req.body;
    await security.countAttempt(rootDb, 'organizer', [{ key: `register:${req.ip}`, max: 10 }]);
    // a studio signs up with its name in the same form: both are made, or neither
    const user = await rootDb.tx(async () => {
      const made = await security.createOrganizer(rootDb, { email, password, displayName: display_name });
      if (req.body.studio) await club.save(rootDb, made.id, { name: String(req.body.studio.name ?? ''), city: req.body.studio.city, email });
      return made;
    });
    const token = await security.issueSession(rootDb, { kind: 'organizer', organizerId: user.id });
    setSessionCookie(req, res, 'organizer', token);
    res.status(201).json({ ok: true, token, email: user.email, name: String(display_name ?? '').trim() });
  }));

  app.post('/api/auth/login', anyone, wrap(async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) throw new UserError('Email and password required');
    const forget = await security.countAttempt(rootDb, 'organizer', [
      { key: `ip:${req.ip}`, max: 20 },
      { key: `email:${String(email).trim().toLowerCase()}`, max: 10 },
    ]);
    const user = await security.verifyLogin(rootDb, email, password);
    if (!user) throw new UserError('Invalid email or password', 401);
    await forget();
    const token = await security.issueSession(rootDb, { kind: 'organizer', organizerId: user.id });
    // continue with the tournament created last
    const last = await rootDb.prepare('SELECT id FROM competition WHERE organizer_id=? ORDER BY id DESC LIMIT 1').get(user.id);
    if (last) await security.openTournament(rootDb, await security.findSession(rootDb, token), last.id);
    setSessionCookie(req, res, 'organizer', token);
    res.json({ ok: true, token, email: user.email, name: user.display_name });
  }));

  /** The answer is the same whether or not the account exists. */
  app.post('/api/auth/forgot', anyone, wrap(async (req, res) => {
    if (!sendMail) throw new UserError('error_mail_off', 503);
    const email = String(req.body.email ?? '').trim().toLowerCase();
    if (!email.includes('@')) throw new UserError('Enter a valid email address');
    await security.countAttempt(rootDb, 'organizer', [{ key: `forgot:${req.ip}`, max: 10 }, { key: `forgot:${email}`, max: 3 }]);
    res.json({ ok: true });
    // after the answer, so its time does not show which emails have an account
    try {
      if (isAdmin(email)) return console.warn('Password letter not sent: this account uses ADMIN_PASSWORD');
      const reset = await security.requestReset(rootDb, email);
      if (reset) await sendMail({ to: reset.email, ...resetLetter(`${siteUrl || originOf(req)}/#reset=${reset.token}`, req.body.lang) });
    } catch (e) {
      console.error('Password letter was not sent:', e.message);
    }
  }));

  app.post('/api/auth/reset', anyone, wrap(async (req, res) => {
    const forget = await security.countAttempt(rootDb, 'organizer', [{ key: `reset:${req.ip}`, max: 20 }]);
    const user = await security.resetPassword(rootDb, req.body.token, req.body.password);
    await forget();
    const token = await security.issueSession(rootDb, { kind: 'organizer', organizerId: user.id });
    setSessionCookie(req, res, 'organizer', token);
    res.json({ ok: true, token, email: user.email, name: user.display_name });
  }));

  app.post('/api/auth/logout', signedIn, wrap(async (req, res, db) => {
    if (req.session.tokenHash) await security.revokeSession(db, req.session);
    if (STAFF.includes(req.session.kind)) res.clearCookie(COOKIE + req.session.kind, { path: '/print' });
    res.json({ ok: true });
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // CHAIRMAN SECURITY
  // ══════════════════════════════════════════════════════════════════════════

  app.get('/api/chairman/status', staff, wrap(async (req, res, db) => {
    res.json({ pinSet: await security.isPinSet(db), locked: await security.isLocked(db) });
  }));

  app.post('/api/chairman/setup', organizer, wrap(async (req, res, db) => {
    await requireCompetition(db);
    await security.setChairmanPin(db, req.body.pin);
    res.json({ ok: true });
  }));

  /** Change PIN — requires current PIN */
  app.post('/api/chairman/change-pin', allow('chairman'), wrap(async (req, res, db) => {
    const { currentPin, newPin } = req.body;
    const { officialId, competitionId } = req.session;
    const forget = await security.countAttempt(rootDb, 'chairman', [{ key: `change:${competitionId}`, max: 10 }]);
    if (officialId) {
      throw new UserError('Ask the organizer for a new code', 400);
    } else {
      if (!(await security.verifyPin(db, currentPin))) throw new UserError('Current PIN incorrect', 400);
      await security.setChairmanPin(db, newPin);
    }
    await forget();
    res.json({ ok: true });
  }));

  app.post('/api/chairman/login', anyone, wrap(async (req, res) => {
    const code = String(req.body.code ?? '').trim().toUpperCase();
    const pin = String(req.body.pin ?? '').trim();
    if (!code) throw new UserError('error_code_required');
    if (!/^\d{4,8}$/.test(pin)) throw new UserError('error_invalid_pin', 401);
    const forget = await security.countAttempt(rootDb, 'chairman', [
      { key: `ip:${req.ip}`, max: 20 },
      { key: `code:${code}`, max: 30 },
    ]);
    const comp = await rootDb.prepare('SELECT id, name FROM competition WHERE join_code=?').get(code);
    if (!comp) throw new UserError('error_invalid_pin', 401);
    const asOfficial = await rootDb.prepare(
      "SELECT id, full_name FROM official WHERE competition_id=? AND ? IN (pin, right(pin, 4)) AND role='chairman'").get(comp.id, pin); // the whole code or the short PIN
    if (!asOfficial && !(await security.verifyPin(rootDb.forCompetition(comp.id), pin))) throw new UserError('error_invalid_pin', 401);
    await forget();
    const token = await security.issueSession(rootDb, { kind: 'chairman', competitionId: comp.id, officialId: asOfficial?.id });
    setSessionCookie(req, res, 'chairman', token);
    res.json({ ok: true, token, full_name: asOfficial?.full_name || null, competition: comp.name });
  }));

  app.post('/api/chairman/lock', staff, wrap(async (req, res, db) => {
    await security.setLocked(db, true); broadcast(db, 'comp:lock', { locked: true }); res.json({ ok: true });
  }));

  app.post('/api/chairman/unlock', staff, wrap(async (req, res, db) => {
    await security.setLocked(db, false); broadcast(db, 'comp:lock', { locked: false }); res.json({ ok: true });
  }));

  // ── Chairman: category structure confirmation ──────────────────────────────

  /**
   * GET all categories with entry counts for the chairman to review.
   * Grouped by session so the chairman can approve one session at a time.
   */
  app.get('/api/chairman/categories', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.json([]);
    const cats = await db.prepare(
      `SELECT id, name, session_number, session_time, category_order,
              chairman_confirmed, finals_count, first_round_kind, status
       FROM category WHERE competition_id=? ORDER BY session_number, category_order, name`
    ).all(comp.id);
    for (const c of cats) {
      c.entry_count = (await db.prepare("SELECT COUNT(*) n FROM entry WHERE category_id=? AND status!='withdrawn'").get(c.id)).n;
      c.starting_round_options = getStartingRoundOptions(c.entry_count);
      const { kind, recallCount } = firstRoundKind(c.entry_count, c.finals_count || 6);
      c.suggested_first_round = suggestedFirstRound(c.entry_count, c.finals_count || 6);
      c.suggested_recall = recallCount;
    }
    res.json(cats);
  }));

  /**
   * Confirm a category's structure (finals_count + first_round_kind + confirm flag).
   * After ALL categories in a session are confirmed, numbering can be triggered.
   */
  app.post('/api/chairman/category/:catId/confirm-structure', staff, wrap(async (req, res, db) => {
    const catId = +req.params.catId;
    const { finals_count, first_round_kind } = req.body;
    if (finals_count != null) {
      const fc = tournament.finalsCount(finals_count);
      await db.prepare('UPDATE category SET finals_count=? WHERE id=?').run(fc, catId);
    }
    if (first_round_kind != null) {
      if (!tournament.isRoundKind(first_round_kind)) throw new UserError('Unknown round');
      await db.prepare('UPDATE category SET first_round_kind=? WHERE id=?').run(first_round_kind, catId);
    }
    await db.prepare('UPDATE category SET chairman_confirmed=1 WHERE id=?').run(catId);
    broadcast(db, 'category:confirmed', { catId });
    await audit(db, 'chairman', 'category.confirm', { catId, finals_count, first_round_kind });
    res.json({ ok: true });
  }));

  /** Un-confirm a category (before numbering) */
  app.post('/api/chairman/category/:catId/unconfirm', staff, wrap(async (req, res, db) => {
    await db.prepare('UPDATE category SET chairman_confirmed=0 WHERE id=?').run(+req.params.catId);
    broadcast(db, 'category:unconfirmed', { catId: +req.params.catId });
    res.json({ ok: true });
  }));

  /** Confirm all categories in a session at once */
  app.post('/api/chairman/session/:session/confirm', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.status(400).json({ error: 'No active competition' });
    const session = +req.params.session;
    const { changes } = await db.prepare('UPDATE category SET chairman_confirmed=1 WHERE competition_id=? AND session_number=?').run(comp.id, session);
    broadcast(db, 'session:confirmed', { session });
    res.json({ ok: true, confirmed: changes });
  }));

  // ── Chairman: override recall ──────────────────────────────────────────────

  app.post('/api/chairman/round/:rid/override-recall', staff, wrap(async (req, res, db) => {
    const rid = +req.params.rid;
    const { entryIds } = req.body;
    if (!Array.isArray(entryIds)) return res.status(400).json({ error: 'entryIds must be an array' });
    await db.tx(async () => {
      await db.prepare('UPDATE recall_result SET recalled=0, borderline_tie=0 WHERE round_id=?').run(rid);
      const upd = db.prepare('UPDATE recall_result SET recalled=1 WHERE round_id=? AND entry_id=?');
      for (const eid of entryIds) await upd.run(rid, eid);
    });
    await audit(db, 'chairman', 'recall.override', { rid, entryIds });
    broadcast(db, 'round:result', { roundId: rid, kind: 'recall_override' });
    res.json({ ok: true });
  }));

  app.post('/api/chairman/round/:rid/redance', staff, wrap(async (req, res, db) => {
    const prev = await db.prepare('SELECT * FROM round WHERE id=?').get(+req.params.rid);
    const { tied, safe } = await db.prepare(
      `SELECT COUNT(*) FILTER (WHERE borderline_tie=1) tied,
              COUNT(*) FILTER (WHERE recalled=1 AND borderline_tie=0) safe
       FROM recall_result WHERE round_id=?`
    ).get(prev.id);
    if (!tied) throw new UserError('There is no tie to dance off');
    const round = await startRound(db, prev.category_id, {
      ordinal: prev.ordinal + 1,
      kind: 'redance',
      dances: await dancesOfRound(db, prev.id),
      recallCount: prev.recall_count - safe, // places still open for the tied couples
      drawMode: 'fixed_heats',
      judgesLimit: prev.active_judges_limit,
    });
    res.json({ ok: true, roundId: round.id, numHeats: round.numHeats });
  }));

  app.post('/api/chairman/round/:rid/make-final', staff, wrap(async (req, res, db) => {
    const prev = await db.prepare('SELECT * FROM round WHERE id=?').get(+req.params.rid);
    const recalled = await db.prepare('SELECT 1 FROM recall_result WHERE round_id=? AND recalled=1 LIMIT 1').get(prev.id);
    if (!recalled) throw new UserError('No recalled entries — run recall first');
    const round = await startRound(db, prev.category_id, {
      ordinal: prev.ordinal + 1,
      kind: 'final',
      dances: await dancesOfRound(db, prev.id),
      recallCount: null,
      drawMode: 'fixed_heats',
      judgesLimit: prev.active_judges_limit,
    });
    res.json({ ok: true, roundId: round.id });
  }));

  // ── Chairman: judge ↔ category bulk assignment ────────────────────────────

  app.get('/api/chairman/category-judges', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.json([]);
    const rows = await db.prepare(
      `SELECT cj.category_id, cj.official_id FROM category_judge cj
       JOIN category c ON c.id=cj.category_id WHERE c.competition_id=?`
    ).all(comp.id);
    res.json(rows);
  }));

  app.post('/api/chairman/category-judges', staff, wrap(async (req, res, db) => {
    const { assignments } = req.body;
    if (!Array.isArray(assignments)) throw new UserError('assignments array required');
    await requireCompetition(db);
    await db.tx(async () => {
      await db.prepare('DELETE FROM category_judge WHERE category_id IN (SELECT id FROM category WHERE competition_id=?)').run(db.competitionId);
      await db.prepare(
        `INSERT INTO category_judge (category_id, official_id)
         SELECT c.id, o.id FROM unnest(?::bigint[], ?::bigint[]) AS a(category_id, official_id)
         JOIN category c ON c.id=a.category_id AND c.competition_id=?
         JOIN official o ON o.id=a.official_id AND o.competition_id=?
         ON CONFLICT DO NOTHING`
      ).run(assignments.map((a) => Number(a.category_id)), assignments.map((a) => Number(a.official_id)), db.competitionId, db.competitionId);
    });
    res.json({ ok: true });
  }));

  // ── Chairman: LIVE monitoring ─────────────────────────────────────────────

  /**
   * Live marks view: for a round_dance, return all judges' current marks
   * and flag outliers (judges whose average rank deviates ≥ 2 from group).
   */
  app.get('/api/chairman/live/:roundDanceId', staff, wrap(async (req, res, db) => {
    const rdid = +req.params.roundDanceId;
    const rd = await db.prepare(
      `SELECT rd.id, rd.dance_code, r.id AS round_id, r.kind, r.category_id,
              c.name AS category_name, c.finals_count
       FROM round_dance rd JOIN round r ON r.id=rd.round_id JOIN category c ON c.id=r.category_id
       WHERE rd.id=?`
    ).get(rdid);
    if (!rd) return res.status(404).json({ error: 'round_dance not found' });

    // All marks for this dance
    const marks = await db.prepare(
      `SELECT m.official_id, o.judge_letter, m.entry_id, e.start_number,
              e.name1, e.name2, m.place, m.cross_mark, m.is_helpmark,
              m.confirmed_at, e.disqualified
       FROM mark m
       JOIN official o ON o.id=m.official_id
       JOIN entry e ON e.id=m.entry_id
       WHERE m.round_dance_id=?
       ORDER BY o.judge_letter, e.start_number`
    ).all(rdid);

    const outliers = await computeOutliers(db, rdid);
    const outlierIds = new Set(outliers.map(o => o.officialId));

    // Group by judge
    const byJudge = {};
    for (const m of marks) {
      if (!byJudge[m.official_id]) {
        byJudge[m.official_id] = {
          officialId: m.official_id,
          letter: m.judge_letter,
          isOutlier: outlierIds.has(m.official_id),
          marks: [],
        };
      }
      byJudge[m.official_id].marks.push({
        entryId: m.entry_id,
        startNumber: m.start_number,
        name: m.name2 ? `${m.name1} & ${m.name2}` : m.name1,
        place: m.place,
        crossMark: m.cross_mark,
        confirmed: !!m.confirmed_at,
        disqualified: !!m.disqualified,
      });
    }

    res.json({
      roundDanceId: rdid,
      dance: rd.dance_code,
      categoryName: rd.category_name,
      kind: rd.kind,
      judges: Object.values(byJudge),
      outliers,
    });
  }));

  /** Active round dances right now — for chairman dashboard */
  app.get('/api/chairman/active-dances', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.json([]);
    const rows = await db.prepare(
      `SELECT rd.id AS round_dance_id, rd.dance_code, r.id AS round_id, r.kind,
              c.id AS category_id, c.name AS category_name
       FROM round_dance rd
       JOIN round r ON r.id=rd.round_id
       JOIN category c ON c.id=r.category_id
       WHERE r.status='judging' AND c.competition_id=?`
    ).all(comp.id);
    res.json(rows);
  }));

  /** Everything the chairman dashboard shows, in one call. */
  app.get('/api/chairman/app-dashboard', staff, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.json({ competition: null, judges: [], activeCategory: null, nextCategory: null });
    const judges = await db.prepare(
      'SELECT id, full_name, role, judge_letter FROM official WHERE competition_id=? ORDER BY judge_letter NULLS LAST, id'
    ).all(comp.id);
    for (const j of judges) {
      const d = judgeDiagnostics.get(j.id);
      j.online = !!d && Date.now() - d.lastSeen < 15000;
      j.battery = d?.battery ?? null;
    }
    const cats = await db.prepare(
      `SELECT c.id, c.name, c.status,
              (SELECT COUNT(*) FROM entry e WHERE e.category_id=c.id AND e.status<>'withdrawn') entry_count,
              (SELECT r.id FROM round r WHERE r.category_id=c.id AND r.status='judging' ORDER BY r.ordinal DESC LIMIT 1) active_round
       FROM category c WHERE c.competition_id=? ORDER BY c.session_number, c.category_order, c.name`
    ).all(comp.id);
    const assigned = await db.prepare(
      'SELECT cj.category_id, cj.official_id FROM category_judge cj JOIN category c ON c.id=cj.category_id WHERE c.competition_id=?'
    ).all(comp.id);
    // a category without assignments is judged by everyone
    const judgesOf = (catId) => {
      const ids = new Set(assigned.filter((a) => a.category_id === catId).map((a) => a.official_id));
      return judges.filter((j) => j.role === 'judge' && (!ids.size || ids.has(j.id)));
    };

    const active = cats.find((c) => c.active_round);
    let activeCategory = null;
    if (active) {
      const round = await db.prepare('SELECT kind FROM round WHERE id=?').get(active.active_round);
      const entries = await results.entriesInRound(db, active.active_round);
      activeCategory = {
        id: active.id, name: active.name, kind: round.kind, entry_count: active.entry_count,
        floor_count: entries.length, judges: judgesOf(active.id), entries,
      };
    }
    const rest = active ? cats.slice(cats.indexOf(active) + 1) : cats;
    const next = rest.find((c) => c.status !== 'finished');
    let nextCategory = null;
    if (next) {
      const panel = judgesOf(next.id);
      const now = new Set((activeCategory?.judges || []).map((j) => j.id));
      nextCategory = {
        id: next.id, name: next.name, entry_count: next.entry_count, judges: panel,
        staying: panel.filter((j) => now.has(j.id)), newJudges: panel.filter((j) => !now.has(j.id)),
      };
    }
    const { name, event_date, location } = comp;
    res.json({ competition: { name, event_date, location }, judges, activeCategory, nextCategory });
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // BACKUPS
  // ══════════════════════════════════════════════════════════════════════════

  /** Download everything about the open tournament as one file. */
  app.get('/api/backup', organizer, wrap(async (req, res, db) => {
    const data = await exportCompetition(db);
    if (!data) throw new UserError('No tournament is open');
    res.attachment(`telemark-${db.competitionId}-${data.exportedAt.slice(0, 10)}.json`).json(data);
  }));
  /** Network info endpoint for settings page */
  app.get('/api/network-info', staff, wrap(async (req, res, db) => {
    const os = require("os");
    const addresses = [];
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const ni of (nets[name] || [])) {
        if (ni.family === "IPv4" && !ni.internal) addresses.push(ni.address);
      }
    }
    const port = server.address()?.port || process.env.PORT || 4000;
    res.json({ addresses, port, mode: process.env.DATABASE_URL ? "render" : "local" });
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // PRINTOUTS & EXPORTS
  // ══════════════════════════════════════════════════════════════════════════

  app.get('/print/couples/:catId', staff, wrap(async (req, res, db) => html(res, await printouts.couplesList(db, +req.params.catId))));
  app.get('/print/draw/:roundId', staff, wrap(async (req, res, db) => html(res, await printouts.roundDraw(db, +req.params.roundId))));
  app.get('/print/draw-by-couple/:roundId', staff, wrap(async (req, res, db) => html(res, await printouts.roundDrawByCouple(db, +req.params.roundId))));
  app.get('/print/sheet/:roundId/:oid', staff, wrap(async (req, res, db) => html(res, await printouts.judgingSheet(db, +req.params.roundId, +req.params.oid))));
  app.get('/print/checksum/:roundId', staff, wrap(async (req, res, db) => html(res, await printouts.checksumReport(db, +req.params.roundId))));
  app.get('/print/results/:roundId', viewer, wrap(async (req, res, db) => {
    const rd = await db.prepare('SELECT kind FROM round WHERE id=?').get(+req.params.roundId);
    const isFinal = rd && rd.kind === 'final';
    html(res, isFinal ? await printouts.resultsSkating(db, +req.params.roundId) : await printouts.resultsQualification(db, +req.params.roundId));
  }));
  app.get('/print/dropped/:roundId', viewer, wrap(async (req, res, db) => html(res, await printouts.droppedOutList(db, +req.params.roundId))));
  app.get('/print/programme', staff, wrap(async (req, res, db) => html(res, await printouts.programme(db, req.query.lang))));
  app.get('/print/officials', staff, wrap(async (req, res, db) => html(res, await printouts.officialsList(db))));
  app.get('/print/missing', staff, wrap(async (req, res, db) => html(res, await printouts.missingList(db))));
  app.get('/print/judges-summary', staff, wrap(async (req, res, db) => html(res, await printouts.judgesSummaryList(db))));
  app.get('/print/judges-slips', staff, wrap(async (req, res, db) => html(res, await printouts.judgesSlips(db, originOf(req)))));

  // ── NEW print routes ──────────────────────────────────────────────────────
  /** PIN sheet: /print/pins  or  /print/pins/2  (session 2) */
  app.get('/print/pins/:session?', staff, wrap(async (req, res, db) => {
    const sess = req.params.session != null ? +req.params.session : null;
    html(res, await printouts.judgesPinSheet(db, sess, originOf(req)));
  }));
  /** Judges by session matrix */
  app.get('/print/judges-session/:session?', staff, wrap(async (req, res, db) => {
    const sess = req.params.session != null ? +req.params.session : null;
    html(res, await printouts.judgesSessionSheet(db, sess));
  }));
  /** All rounds of a category */
  app.get('/print/all-rounds/:catId', staff, wrap(async (req, res, db) => html(res, await printouts.resultsAllRounds(db, +req.params.catId))));
  /** Results by round + judges (full detail) */
  app.get('/print/results-full/:roundId', staff, wrap(async (req, res, db) => {
    const rd = await db.prepare('SELECT kind FROM round WHERE id=?').get(+req.params.roundId);
    const isFinal = rd?.kind === 'final';
    html(res, isFinal ? await printouts.resultsSkating(db, +req.params.roundId) : await printouts.resultsQualification(db, +req.params.roundId));
  }));

  app.get('/api/export/wdsf/:catId', staff, wrap(async (req, res, db) => res.json(await wdsf.buildPayload(db, +req.params.catId))));
  app.get('/api/export/html/:catId', staff, wrap(async (req, res, db) => res.type('html').send(await wdsf.toHtml(db, +req.params.catId))));
  app.post('/api/export/wdsf/:catId/send', adminOnly, wrap(async (req, res, db) => {
    try { res.json(await wdsf.send(db, +req.params.catId, wdsfCfg)); }
    catch (e) { console.error(e); throw new UserError('Sending to WDSF failed', 502); }
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // SYNC (pull from dancesport.ge, push results)
  // ══════════════════════════════════════════════════════════════════════════

  app.post('/api/push-results', adminOnly, wrap(async (req, res, db) => {
    if (!dancesportCfg.url || !dancesportCfg.key) return res.status(400).json({ error: 'dancesport.ge credentials not configured' });
    try {
      const supa = createSupabase(dancesportCfg);
      const r = await pushResults(db, supa);
      broadcast(db, 'results:pushed', r);
      res.json(r);
    } catch (e) {
      if (e instanceof UserError) throw e;
      console.error(e);
      throw new UserError('dancesport.ge did not answer correctly', 502);
    }
  }));

  app.post('/api/pull-competition', adminOnly, wrap(async (req, res, db) => {
    if (!dancesportCfg.url || !dancesportCfg.key) return res.status(400).json({ error: 'dancesport.ge credentials not configured' });
    const { srcId } = req.body;
    if (!/^[\w-]{1,64}$/.test(String(srcId ?? ''))) throw new UserError('srcId is required');
    try {
      const supa = createSupabase(dancesportCfg);
      const r = await pullCompetition(db, supa, String(srcId), req.session.organizerId);
      await security.openTournament(db, req.session, r.competitionId);
      broadcast(db.forCompetition(r.competitionId), 'competition:pulled', r);
      res.json(r);
    } catch (e) {
      if (e instanceof UserError) throw e;
      console.error(e);
      throw new UserError('dancesport.ge did not answer correctly', 502);
    }
  }));

  app.get('/api/tournaments', adminOnly, wrap(async (req, res, db) => {
    if (!dancesportCfg.url || !dancesportCfg.key) return res.status(400).json({ error: 'dancesport.ge credentials not configured' });
    try {
      const supa = createSupabase(dancesportCfg);
      const list = await supa.tournamentsList();
      res.json(list);
    } catch (e) {
      if (e instanceof UserError) throw e;
      console.error(e);
      throw new UserError('dancesport.ge did not answer correctly', 502);
    }
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // SCRUTINEER: NUMBERING & ROUND INIT
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Generate start numbers for a session.
   * Requires all categories in that session to be chairman_confirmed=1.
   */
  app.post('/api/scrutineer/numbering', staff, wrap(async (req, res, db) => {
    const { session_number } = req.body;
    const comp = await requireCompetition(db);

    // If session_number specified, check all cats in session are confirmed
    if (session_number != null) {
      const unconfirmed = (await db.prepare(
        "SELECT COUNT(*) n FROM category WHERE competition_id=? AND session_number=? AND chairman_confirmed=0"
      ).get(comp.id, session_number)).n;
      if (unconfirmed > 0) {
        return res.status(400).json({ error: `${unconfirmed} categories in session ${session_number} not yet confirmed by chairman.` });
      }
    }

    // couples already on the floor must keep the numbers they wear
    const started = await db.prepare(
      `SELECT 1 FROM round r JOIN category c ON c.id=r.category_id
       WHERE c.competition_id=? AND (?::int IS NULL OR c.session_number=?::int) LIMIT 1`
    ).get(comp.id, session_number, session_number);
    // couples added after the start get the next free numbers
    const r = await db.lockTx(`numbers:${comp.id}`, () => generateStartNumbers(db, { session_number, onlyMissing: !!started }));
    if (started && !r.categories.some((c) => c.count)) throw new UserError('Rounds have already started, so numbers can no longer change.', 409);
    if (!r.categories.length) throw new UserError('No confirmed categories. The chairman confirms the structure first.');
    broadcast(db, 'numbering:done', r);
    res.json(r);
  }));

  /** Clear rounds and results; keep couples, numbers and judges. */
  async function clearResults(db, where, id) {
    await db.tx(async () => {
      await db.prepare(`DELETE FROM round WHERE category_id IN (SELECT id FROM category WHERE ${where})`).run(id);
      await db.prepare(`DELETE FROM category_placing WHERE category_id IN (SELECT id FROM category WHERE ${where})`).run(id);
      await db.prepare(`UPDATE entry SET final_place=NULL, grade=NULL, grade_average=NULL
                        WHERE category_id IN (SELECT id FROM category WHERE ${where})`).run(id);
      await db.prepare(`UPDATE category SET status='pending' WHERE ${where}`).run(id);
      await audit(db, 'organizer', 'results.clear', { where, id });
    });
    broadcast(db, 'categories:updated', {});
  }

  app.post('/api/scrutineer/category/:catId/reset-scrutiny', organizer, wrap(async (req, res, db) => {
    await requireUnlocked(db);
    await clearResults(db, 'id=?', +req.params.catId);
    res.json({ ok: true });
  }));

  app.post('/api/scrutineer/reset-categories', organizer, wrap(async (req, res, db) => {
    await requireUnlocked(db);
    await clearResults(db, 'competition_id=?', db.competitionId);
    res.json({ ok: true });
  }));

  app.post('/api/scrutineer/category/:catId/judging-system', staff, wrap(async (req, res, db) => {
    await requireUnlocked(db);
    if (!tournament.JUDGING_SYSTEMS.includes(req.body.system)) throw new UserError('Unknown judging system');
    const started = await db.prepare('SELECT 1 FROM round WHERE category_id=? LIMIT 1').get(+req.params.catId);
    if (started) throw new UserError('This category has already started', 409);
    const cat = await db.prepare('SELECT name, dances FROM category WHERE id=?').get(+req.params.catId);
    if (req.body.system === 'battle' && tournament.dancesOf(cat).length > 1) throw new UserError('error_battle_one_dance');
    await db.prepare('UPDATE category SET judging_system=? WHERE id=?').run(req.body.system, +req.params.catId);
    res.json({ ok: true });
  }));

  /** Create and draw the first round of a confirmed, numbered category. */
  async function startFirstRound(db, catId, { judgesLimit, starCouplesEnabled } = {}) {
    const { n, unnumbered, begun, ...cat } = await db.prepare(
      `SELECT c.*, e.n, e.unnumbered, EXISTS (SELECT 1 FROM round WHERE category_id=c.id) AS begun
       FROM category c, (SELECT COUNT(*) n, COUNT(*) FILTER (WHERE start_number IS NULL) unnumbered FROM entry WHERE category_id=? AND status<>'withdrawn') e
       WHERE c.id=?`
    ).get(catId, catId);
    if (!cat.chairman_confirmed) throw new UserError('This category has not been confirmed by the chairman yet.');

    if (!n) throw new UserError('No active entries in this category.');
    if (unnumbered) throw new UserError('Start numbers not yet generated for this category.');
    if (begun) {
      throw new UserError('Round already initialised for this category.', 409);
    }

    const dances = tournament.dancesOf(cat);
    const finalsCount = cat.finals_count || 6;
    const versus = cat.judging_system === 'battle' ? await battle.firstRound(db, catId) : {};
    const { kind, recallCount } = cat.judging_system === 'battle' ? versus
      : cat.judging_system === 'grading' ? { kind: 'grading', recallCount: null }
      : cat.first_round_kind
        ? { kind: cat.first_round_kind, recallCount: recallFor(cat.first_round_kind, finalsCount) }
        : firstRoundKind(n, finalsCount);
    const round = await startRound(db, catId, {
      ordinal: 1, kind, dances, recallCount,
      drawMode: versus.heats ? 'battle' : kind === 'final' || kind === 'grading' ? 'fixed_heats' : 'random_all_same',
      heats: versus.heats,
      starCouplesEnabled: !!starCouplesEnabled,
      judgesLimit: tournament.integer(judgesLimit, { min: 1, max: 99, name: 'Number of judges', fallback: null }),
    });
    return { roundId: round.id, kind: roundLabel(kind), dances, numHeats: round.numHeats, firstDance: round.firstDance };
  }

  app.post('/api/scrutineer/category/:catId/init-round', staff, wrap(async (req, res, db) => {
    res.json({ ok: true, ...await startFirstRound(db, +req.params.catId, req.body) });
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // SCRUTINEER: OVERVIEW & RESULTS
  // ══════════════════════════════════════════════════════════════════════════

  app.get('/api/scrutineer/overview', viewer, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.json({ categories: [], numberingRequired: false });

    const cats = await db.prepare(
      `SELECT c.id, c.src_id, c.name, c.status, c.category_order, c.session_number, c.session_time, c.dances,
              c.judging_system, c.chairman_confirmed, c.finals_count, c.min_age, c.max_age,
              (SELECT COUNT(*) FROM entry e WHERE e.category_id=c.id AND e.status<>'withdrawn') entry_count,
              (SELECT COUNT(*) FROM entry e WHERE e.category_id=c.id AND e.status<>'withdrawn' AND e.start_number IS NULL) unnumbered
       FROM category c WHERE c.competition_id=? ORDER BY c.session_number, c.category_order, c.name`
    ).all(comp.id);
    const rounds = await db.prepare(
      `SELECT r.id, r.category_id, r.ordinal, r.kind, r.recall_count, r.status, r.num_heats
       FROM round r JOIN category c ON c.id=r.category_id WHERE c.competition_id=? ORDER BY r.ordinal`
    ).all(comp.id);
    const dances = await db.prepare(
      `SELECT rd.id, rd.round_id, rd.dance_code, rd.dance_order
       FROM round_dance rd JOIN round r ON r.id=rd.round_id JOIN category c ON c.id=r.category_id
       WHERE c.competition_id=? ORDER BY rd.dance_order`
    ).all(comp.id);

    for (const c of cats) {
      c.entries = c.entry_count;
      c.rounds = rounds.filter((r) => r.category_id === c.id);
      for (const r of c.rounds) {
        r.dances = dances.filter((d) => d.round_id === r.id);
        r.label  = roundLabel(r.kind);
      }
      c.suggested_first_round = suggestedFirstRound(c.entry_count, c.finals_count || 6);
    }
    res.json({ categories: cats, numberingRequired: cats.some((c) => c.unnumbered > 0) });
  }));

  app.get('/api/scrutineer/round/:rid/progress', viewer, wrap(async (req, res, db) => {
    const rid = +req.params.rid;
    const dances = await db.prepare('SELECT id, dance_code FROM round_dance WHERE round_id=? ORDER BY dance_order').all(rid);
    const round  = await db.prepare('SELECT category_id, active_judges_limit FROM round WHERE id=?').get(rid);
    if (!round) return res.status(404).json({ error: 'Round not found' });

    const judges = await panelOf(db, round);

    const danceIds = dances.map(d => d.id);
    const rows = danceIds.length
      ? await db.prepare(`SELECT round_dance_id, official_id FROM checksum WHERE round_dance_id IN (${danceIds.map(() => '?').join(',')})`).all(...danceIds)
      : [];
    const done = new Set(rows.map(r => r.round_dance_id + ':' + r.official_id));

    res.json({
      dances, judges,
      matrix: dances.map(d => ({
        roundDanceId: d.id, dance: d.dance_code,
        confirmed: judges.map(j => ({ officialId: j.id, letter: j.judge_letter, done: done.has(d.id + ':' + j.id) })),
      })),
    });
  }));

  app.get('/api/scrutineer/round-dance/:rdid/draw', staff, wrap(async (req, res, db) => {
    const rows = await db.prepare(
      `SELECT he.entry_id, he.heat_number, he.order_index,
              e.start_number, e.name1, e.name2
       FROM heat_entry he JOIN entry e ON e.id=he.entry_id
       WHERE he.round_dance_id=?
       ORDER BY he.heat_number, he.order_index, e.start_number`
    ).all(+req.params.rdid);
    res.json(rows);
  }));

  app.get('/api/scrutineer/round/:rid/results', viewer, wrap(async (req, res, db) => {
    res.json(await resultsOf(db, +req.params.rid));
  }));

  async function resultsOf(db, rid) {
    const { judging_system, ...round } = await db.prepare('SELECT r.*, c.judging_system FROM round r JOIN category c ON c.id=r.category_id WHERE r.id=?').get(rid);
    const battles = battle.isBattle({ judging_system }, round.kind) ? await battle.battlesOf(db, round.id) : undefined;
    if (round.kind === 'final') {
      const rows = await db.prepare(
        `SELECT p.place, p.tie, e.start_number AS number, e.name1, e.name2, e.disqualified
         FROM category_placing p JOIN entry e ON e.id=p.entry_id
         WHERE p.category_id=? ORDER BY p.place, e.start_number`
      ).all(round.category_id);
      return { kind: 'final', label: 'Final', rows, battles };
    }
    if (round.kind === 'grading') {
      const rows = await db.prepare(
        `SELECT e.grade, e.grade_average, e.start_number AS number, e.name1, e.name2, e.disqualified
         FROM entry e WHERE e.grade IS NOT NULL
           AND e.id IN (SELECT he.entry_id FROM heat_entry he JOIN round_dance rd ON rd.id=he.round_dance_id WHERE rd.round_id=?)
         ORDER BY e.grade_average DESC, e.start_number`
      ).all(round.id);
      return { kind: 'grading', label: 'Grading', rows };
    }
    const rows = await db.prepare(
      `SELECT rr.crosses, rr.recalled, rr.borderline_tie,
              e.start_number AS number, e.name1, e.name2, e.disqualified
       FROM recall_result rr JOIN entry e ON e.id=rr.entry_id
       WHERE rr.round_id=? ORDER BY rr.recalled DESC, rr.crosses DESC, e.start_number`
    ).all(round.id);
    return { kind: 'recall', label: roundLabel(round.kind), rows, battles };
  }

  app.post('/api/scrutineer/round/:rid/recall', staff, wrap(async (req, res, db) => {
    const rid = +req.params.rid;
    const r = await db.lockTx(`compute:${rid}`, () => results.computeRecall(db, rid));
    broadcast(db, 'round:result', { roundId: rid, kind: 'recall' });
    res.json(r);
  }));

  app.post('/api/scrutineer/round/:rid/final', staff, wrap(async (req, res, db) => {
    const rid = +req.params.rid;
    const r = await db.lockTx(`compute:${rid}`, () => results.computeFinal(db, rid));
    broadcast(db, 'round:result', { roundId: rid, kind: 'final' });
    res.json(r);
  }));

  app.post('/api/scrutineer/round/:rid/move-heat', staff, wrap(async (req, res, db) => {
    const { entryId, roundDanceId } = req.body;
    const heat = tournament.integer(req.body.heatNumber, { min: 1, max: 99, name: 'Heat' });
    const order = tournament.integer(req.body.orderIndex, { min: 0, max: 999, name: 'Order', fallback: 0 });
    if (!heat) throw new UserError('Heat is required');
    const r = await db.prepare(
      `UPDATE heat_entry SET heat_number=?, order_index=?
       WHERE round_dance_id=? AND entry_id=? AND round_dance_id IN (SELECT id FROM round_dance WHERE round_id=?)`
    ).run(heat, order, Number(roundDanceId), Number(entryId), +req.params.rid);
    if (!r.changes) throw new UserError('Not found', 404);
    broadcast(db, 'draw:update', { roundId: +req.params.rid });
    res.json({ ok: true });
  }));

  /** Create and draw the round after a closed one, with the recalled couples. */
  async function startNextRound(db, roundId) {
    const prev = await db.prepare('SELECT * FROM round WHERE id=?').get(roundId);
    if (prev.status !== 'closed') throw new UserError('Round must be closed before creating the next one.');
    if (['final', 'grading'].includes(prev.kind)) throw new UserError('This was the last round.');
    const own = await db.prepare('SELECT judging_system FROM category WHERE id=?').get(prev.category_id);
    if (own.judging_system === 'battle') {
      const next = await battle.nextRound(db, prev);
      const round = await startRound(db, prev.category_id, {
        ordinal: prev.ordinal + 1, ...next, dances: await dancesOfRound(db, prev.id), drawMode: 'battle', judgesLimit: prev.active_judges_limit,
      });
      return { roundId: round.id, kind: roundLabel(next.kind), recalledCount: next.heats.size, numHeats: round.numHeats, firstDance: round.firstDance };
    }

    const next = { category_id: prev.category_id, ordinal: prev.ordinal + 1, star_couples_enabled: prev.star_couples_enabled };
    const couples = (await entriesForRound(db, next)).length;
    if (couples === 0) throw new UserError('No recalled entries.');

    // A redance only settles a tie, so continue from the round it belongs to.
    const from = prev.kind === 'redance'
      ? await db.prepare("SELECT kind FROM round WHERE category_id=? AND ordinal<? AND kind<>'redance' ORDER BY ordinal DESC LIMIT 1").get(prev.category_id, prev.ordinal)
      : prev;
    const cat = await db.prepare('SELECT finals_count FROM category WHERE id=?').get(prev.category_id);
    const { kind, recallCount } = nextRoundKind(from?.kind, couples, cat.finals_count);

    const round = await startRound(db, prev.category_id, {
      ordinal: next.ordinal, kind, recallCount,
      dances: await dancesOfRound(db, prev.id),
      drawMode: kind === 'final' ? 'fixed_heats' : 'random_all_same',
      starCouplesEnabled: prev.star_couples_enabled === 1,
      judgesLimit: prev.active_judges_limit,
    });
    return { roundId: round.id, kind: roundLabel(kind), recalledCount: couples, numHeats: round.numHeats, firstDance: round.firstDance };
  }

  app.post('/api/scrutineer/round/:rid/next-round', staff, wrap(async (req, res, db) => {
    res.json({ ok: true, ...await startNextRound(db, +req.params.rid) });
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // JUDGE: marking
  // ══════════════════════════════════════════════════════════════════════════

  /** A judge may only act as themselves; staff may enter marks for a judge (paper sheets). */
  const asJudge = (req, res, next) => {
    if (!req.session) return res.status(401).json({ error: 'Please sign in' });
    const { kind, officialId } = req.session;
    if (STAFF.includes(kind) || (kind === 'judge' && officialId === +req.params.oid)) return next();
    res.status(403).json({ error: 'You do not have access to this' });
  };

  /** Judges of a round, in letter order. Without assignments everyone judges. */
  async function panelOf(db, round) {
    const judges = await db.prepare(
      `WITH own AS (SELECT cj.official_id FROM category_judge cj JOIN official o ON o.id=cj.official_id WHERE cj.category_id=? AND o.role='judge')
       SELECT id, judge_letter, full_name FROM official
       WHERE role='judge' AND CASE WHEN EXISTS (SELECT 1 FROM own) THEN id IN (SELECT official_id FROM own) ELSE competition_id=? END
       ORDER BY judge_letter`
    ).all(round.category_id, db.competitionId);
    return round.active_judges_limit ? judges.slice(0, round.active_judges_limit) : judges;
  }
  const roundOfDance = (db, rdid) => db.prepare(
    'SELECT r.* FROM round r JOIN round_dance rd ON rd.round_id=r.id WHERE rd.id=?').get(rdid);
  /** The round of a dance, if this judge is on its panel. */
  async function roundFor(db, rdid, oid) {
    const round = await roundOfDance(db, rdid);
    if (!(await panelOf(db, round)).some((j) => j.id === oid)) throw new UserError('Not assigned to this round.', 403);
    return round;
  }

  /** Checks before a mark is written. Returns { rdid, oid }. */
  async function markTarget(req, db, { withEntry = false } = {}) {
    const rdid = +req.params.rdid, oid = +req.params.oid;
    const [, round, dancing] = await db.together(
      () => requireUnlocked(db),
      () => roundFor(db, rdid, oid),
      () => withEntry && db.prepare('SELECT 1 FROM heat_entry WHERE round_dance_id=? AND entry_id=?').get(rdid, Number(req.body.entryId)));
    if (round.status === 'closed') throw new UserError('This round is closed.', 409);
    if (req.session.kind === 'judge' && round.status !== 'judging') throw new UserError('This round is not open.', 409);
    if (withEntry && !dancing) throw new UserError('This couple is not in this dance', 404);
    return { rdid, oid, entryId: Number(req.body.entryId) };
  }

  const score = (v, max, name) => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > max) throw new UserError(`${name} must be from 0 to ${max}`);
    return n;
  };

  app.get('/api/judge/:oid/active-dance', asJudge, wrap(async (req, res, db) => {
    const comp = await getActiveCompetition(db);
    if (!comp) return res.json({ activeDanceId: null });
    const activeRound = await roundOnFloor(db);
    if (!activeRound) return res.json({ activeDanceId: null });

    const assigned = await db.prepare('SELECT official_id FROM category_judge WHERE category_id=?').all(activeRound.category_id);
    if (assigned.length > 0 && !assigned.some(a => a.official_id === +req.params.oid))
      return res.json({ activeDanceId: null, notAssigned: true });

    const dance = await db.prepare('SELECT id FROM round_dance WHERE round_id=? ORDER BY dance_order LIMIT 1').get(activeRound.id);
    res.json({ activeDanceId: dance?.id ?? null });
  }));

  app.get('/api/judge/:oid/active-round', asJudge, wrap(async (req, res, db) => {
    const oid  = +req.params.oid;
    const [comp, activeRound] = await db.together(() => getActiveCompetition(db), () => roundOnFloor(db));
    if (!comp) return res.json({ activeRoundId: null });
    if (!activeRound) return res.json({ activeRoundId: null, studioMode: comp.studio_mode });

    const [assigned, dances] = await db.together(
      () => db.prepare('SELECT official_id FROM category_judge WHERE category_id=?').all(activeRound.category_id),
      () => db.prepare(
        `SELECT rd.id, rd.dance_code, rd.dance_order, c.id IS NOT NULL AS confirmed, c.signed_at IS NOT NULL AS signed
         FROM round_dance rd LEFT JOIN checksum c ON c.round_dance_id=rd.id AND c.official_id=?
         WHERE rd.round_id=? ORDER BY rd.dance_order`).all(oid, activeRound.id));
    if (assigned.length > 0 && !assigned.some(a => a.official_id === oid))
      return res.json({ activeRoundId: null, notAssigned: true });

    res.json({
      activeRoundId: activeRound.id,
      categoryName: activeRound.category_name,
      kind: roundLabel(activeRound.kind),
      isFinal: activeRound.kind === 'final',
      locked: comp.is_locked === 1,
      studioMode: comp.studio_mode,
      dances
    });
  }));

  app.get('/api/judge/:oid/dance/:rdid', asJudge, wrap(async (req, res, db) => {
    const oid = +req.params.oid, rdid = +req.params.rdid;
    const [view] = await db.together(() => J.getMarkingView(db, rdid, oid), () => roundFor(db, rdid, oid));
    res.json(view);
  }));

  app.post('/api/judge/:oid/dance/:rdid/place', asJudge, wrap(async (req, res, db) => {
    const { rdid, oid, entryId } = await markTarget(req, db, { withEntry: true });
    const { couples } = await db.prepare('SELECT COUNT(*) couples FROM heat_entry WHERE round_dance_id=?').get(rdid);
    const place = tournament.integer(req.body.place, { min: 1, max: couples, name: 'Place', fallback: null });
    const r = await J.setPlace(db, rdid, oid, entryId, place);
    if (r.ok) broadcast(db, 'mark:update', { roundDanceId: rdid, officialId: oid });
    res.json(r);
  }));

  /** Festival grading: one score per couple. */
  app.post('/api/judge/:oid/dance/:rdid/score', asJudge, wrap(async (req, res, db) => {
    const { rdid, oid, entryId } = await markTarget(req, db, { withEntry: true });
    const value = tournament.integer(req.body.value, { min: 1, max: 3, name: 'Score', fallback: null });
    const r = await J.setScore(db, rdid, oid, entryId, value);
    if (r.ok) broadcast(db, 'mark:update', { roundDanceId: rdid, officialId: oid });
    res.json(r);
  }));

  app.post('/api/judge/:oid/dance/:rdid/components', asJudge, wrap(async (req, res, db) => {
    const { rdid, oid, entryId } = await markTarget(req, db, { withEntry: true });
    const { tq, mm, ps, cp } = req.body;
    const r = await J.setComponents(db, rdid, oid, entryId, {
      tq: score(tq, 10, 'TQ'), mm: score(mm, 10, 'MM'), ps: score(ps, 10, 'PS'), cp: score(cp, 10, 'CP'),
    });
    if (r.ok) broadcast(db, 'mark:update', { roundDanceId: rdid, officialId: oid });
    res.json(r);
  }));

  app.post('/api/judge/:oid/dance/:rdid/cross', asJudge, wrap(async (req, res, db) => {
    const { rdid, oid, entryId } = await markTarget(req, db, { withEntry: true });
    const r = await J.setCross(db, rdid, oid, entryId, !!req.body.value);
    if (r.ok) broadcast(db, 'mark:update', { roundDanceId: rdid, officialId: oid });
    res.json(r);
  }));

  app.post('/api/judge/:oid/dance/:rdid/help', asJudge, wrap(async (req, res, db) => {
    const { rdid, oid, entryId } = await markTarget(req, db, { withEntry: true });
    const value = tournament.integer(Number(req.body.value) || 0, { min: 0, max: 9, name: 'Helpmark' });
    res.json(await J.setHelp(db, rdid, oid, entryId, value));
  }));

  /** All the judge's marks of a dance at once, as they stand on the tablet. */
  async function allMarks(req, db, options) {
    const whole = (v, max, name) => tournament.integer(v ?? null, { min: 0, max, name, fallback: null });
    const marks = (Array.isArray(req.body.marks) ? req.body.marks : []).map((m) => ({
      entry_id: Number(m?.entryId), place: whole(m?.place, 999, 'Place') || null, cross_mark: m?.cross ? 1 : 0, is_helpmark: whole(m?.help, 9, 'Helpmark') || 0,
      grade_score: whole(m?.score, 3, 'Score') || null,
      score_tq: score(m?.tq, 10, 'TQ'), score_mm: score(m?.mm, 10, 'MM'), score_ps: score(m?.ps, 10, 'PS'), score_cp: score(m?.cp, 10, 'CP'),
    }));
    const rdid = +req.params.rdid, oid = +req.params.oid;
    const [, view] = await db.together(() => markTarget(req, db), () => J.getMarkingView(db, rdid, oid));
    return J.saveMarks(db, view, oid, marks, options);
  }
  app.post('/api/judge/:oid/dance/:rdid/marks', asJudge, wrap(async (req, res, db) => {
    const r = await allMarks(req, db);
    if (r.ok) broadcast(db, 'mark:update', { roundDanceId: +req.params.rdid, officialId: +req.params.oid });
    res.json(r);
  }));

  app.post('/api/judge/:oid/dance/:rdid/confirm', asJudge, wrap(async (req, res, db) => {
    const rdid = +req.params.rdid, oid = +req.params.oid;
    if (!req.body.marks) await markTarget(req, db);
    const r = req.body.marks ? await allMarks(req, db, { confirm: true }) : await J.confirmDance(db, rdid, oid);
    if (r.ok) {
      if (req.session.kind !== 'judge') await audit(db, req.session.kind, 'mark.entered_for_judge', { roundDanceId: rdid, officialId: oid });
      broadcast(db, 'dance:confirmed', { roundDanceId: rdid, officialId: oid, checksum: r.checksum.value });
    }
    res.json(r);
  }));

  app.post('/api/judge/:oid/dance/:rdid/sign', asJudge, wrap(async (req, res, db) => {
    const { rdid, oid } = await markTarget(req, db);
    const signature = req.body.signature == null ? null : String(req.body.signature).slice(0, 200000);
    res.json(await J.signChecksum(db, rdid, oid, signature));
  }));

  app.post('/api/judge/:oid/dance/:rdid/unconfirm', asJudge, wrap(async (req, res, db) => {
    const { rdid, oid } = await markTarget(req, db);
    const chk = await db.prepare('SELECT signed_at FROM checksum WHERE round_dance_id=? AND official_id=?').get(rdid, oid);
    if (chk?.signed_at) throw new UserError('Already signed. Cannot unconfirm.');
    await J.reopenDance(db, rdid, oid, 'judge');
    res.json({ ok: true });
  }));

  /** Let the tablets mark the round of this dance. */
  async function openDance(db, roundDanceId) {
    const rd = await db.prepare('SELECT id, dance_code, round_id FROM round_dance WHERE id=?').get(roundDanceId);
    const opened = await db.prepare("UPDATE round SET status='judging', opened_at=now() WHERE id=? AND status<>'closed'").run(rd.round_id);
    if (!opened.changes) throw new UserError('This round is closed.', 409);
    broadcast(db, 'dance:open', { roundDanceId: rd.id, dance: rd.dance_code });
    return rd.dance_code;
  }

  app.post('/api/scrutineer/dance/:rdid/open', staff, wrap(async (req, res, db) => {
    res.json({ ok: true, dance: await openDance(db, +req.params.rdid) });
  }));

  app.post('/api/scrutineer/dance/:rdid/reopen/:oid', staff, wrap(async (req, res, db) => {
    const r = await J.reopenDance(db, +req.params.rdid, +req.params.oid);
    broadcast(db, 'dance:reopened', { roundDanceId: +req.params.rdid, officialId: +req.params.oid });
    res.json(r);
  }));

  // ══════════════════════════════════════════════════════════════════════════
  // STUDIO MODE: a small tournament on one page
  // ══════════════════════════════════════════════════════════════════════════

  const isOnline = (officialId) => [...wss.clients].some((c) => c.readyState === 1 && c.session?.officialId === officialId);

  app.post('/api/studio/tournaments', organizer, wrap(async (req, res) => {
    await requireRoomForTournament(req.session.organizerId);
    const created = await studio.createTournament(rootDb, req.session.organizerId, req.body);
    await security.openTournament(rootDb, req.session, created.id);
    res.status(201).json(created);
  }));

  /** After the last day registration closes by itself; the numbers are given then. */
  async function closeIfOver(db) {
    const over = (c) => c?.registration_open && !registration.isOpen(c);
    const comp = await getActiveCompetition(db);
    if (!over(comp)) return comp;
    return db.lockTx(`numbers:${db.competitionId}`, async () => {
      if (over(await getActiveCompetition(db))) await registration.close(db);
      return getActiveCompetition(db);
    });
  }

  app.get('/api/studio', organizer, wrap(async (req, res, db) => {
    const comp = await closeIfOver(db);
    res.json(comp ? await studio.state(db, comp, { isOnline, panelOf }) : null);
  }));

  app.post('/api/studio/judges', organizer, wrap(async (req, res, db) => {
    await requireCompetition(db);
    await db.lockTx(`officials:${db.competitionId}`, () => studio.addJudges(db, req.body.names));
    broadcast(db, 'judges:updated', {});
    res.status(201).json({ ok: true });
  }));

  app.post('/api/studio/categories', organizer, wrap(async (req, res, db) => {
    await requireCompetition(db);
    const created = await db.lockTx(`numbers:${db.competitionId}`, () => studio.addCategory(db, req.body));
    broadcast(db, 'categories:updated', {});
    res.status(201).json(created);
  }));

  app.post('/api/studio/categories/batch', organizer, wrap(async (req, res, db) => {
    await requireCompetition(db);
    await db.lockTx(`numbers:${db.competitionId}`, () => studio.addCategories(db, req.body.categories));
    broadcast(db, 'categories:updated', {});
    res.status(201).json({ ok: true });
  }));

  app.put('/api/studio/programme', organizer, wrap(async (req, res, db) => {
    await requireCompetition(db);
    await studio.saveProgramme(db, req.body.rows);
    broadcast(db, 'categories:updated', {});
    res.json({ ok: true });
  }));

  app.put('/api/studio/categories/:catId', organizer, wrap(async (req, res, db) => {
    await studio.updateCategory(db, +req.params.catId, req.body);
    broadcast(db, 'categories:updated', {});
    res.json({ ok: true });
  }));

  app.put('/api/studio/registration', organizer, wrap(async (req, res, db) => {
    await requireCompetition(db);
    await db.tx(() => registration.saveSettings(db, req.body));
    res.json({ ok: true });
  }));

  app.post('/api/studio/registration/open', organizer, wrap(async (req, res, db) => {
    await requireCompetition(db);
    await db.lockTx(`numbers:${db.competitionId}`, () => registration.open(db));
    res.json({ ok: true });
  }));

  app.post('/api/studio/registration/close', organizer, wrap(async (req, res, db) => {
    await requireCompetition(db);
    await db.lockTx(`numbers:${db.competitionId}`, () => registration.close(db));
    broadcast(db, 'entries:updated', {});
    res.json({ ok: true });
  }));

  app.get('/api/studio/registration/qr', organizer, wrap(async (req, res, db) => {
    const comp = await requireCompetition(db);
    res.json({ src: await printouts.registrationQr(`${originOf(req)}/r/${comp.public_slug}${['ka', 'ru'].includes(req.query.lang) ? `?lang=${req.query.lang}` : ''}`) });
  }));

  // ── The page dancers open from the link ──
  const pageOf = (tab) => (req, res) => res.redirect(
    `/tournament.html?t=${encodeURIComponent(req.params.slug)}${['ka', 'ru'].includes(req.query.lang) ? `&lang=${req.query.lang}` : ''}${tab}`);
  app.get('/r/:slug', pageOf('#register'));
  app.get('/t/:slug', pageOf(''));
  app.get('/register.html', (req, res) => res.redirect( // links sent before
    `/tournament.html?t=${encodeURIComponent(String(req.query.t || ''))}#register`));

  app.get('/api/calendar', anyone, wrap(async (req, res) => {
    res.json(await registration.calendar(rootDb));
  }));

  app.get('/api/calendar/:slug/results', anyone, wrap(async (req, res) => {
    res.json(await registration.publicResults(rootDb, req.params.slug));
  }));

  app.get('/api/register/:slug', anyone, wrap(async (req, res) => {
    res.json(await registration.publicPage(rootDb, req.params.slug));
  }));

  app.post('/api/register/:slug', anyone, wrap(async (req, res) => {
    // a coach may enter a whole studio from one place, so the limit is wide
    await security.countAttempt(rootDb, 'registration', [{ key: `ip:${req.ip}`, max: 150 }]);
    const done = await registration.submit(rootDb, req.params.slug, req.body);
    broadcast(rootDb.forCompetition(done.competitionId), 'entries:updated', {});
    res.status(201).json({ ok: true, categories: done.categories });
  }));

  // ── A dance studio and its dancers ───────────────────────────────────────
  app.get('/api/club', organizer, wrap(async (req, res) => {
    res.json(await club.state(rootDb, req.session.organizerId));
  }));

  app.get('/api/club/competitions', organizer, wrap(async (req, res) => {
    res.json(await club.competitions(rootDb, req.session.organizerId));
  }));

  app.get('/api/studios', anyone, wrap(async (req, res) => {
    res.json(await club.directory(rootDb));
  }));

  app.get('/api/studios/:slug', anyone, wrap(async (req, res) => {
    res.json(await club.publicPage(rootDb, req.params.slug));
  }));

  app.put('/api/club', organizer, wrap(async (req, res) => {
    await club.save(rootDb, req.session.organizerId, req.body);
    res.json(await club.state(rootDb, req.session.organizerId));
  }));

  app.post('/api/club/dancers', organizer, wrap(async (req, res) => {
    res.status(201).json(await club.addDancers(rootDb, req.session.organizerId, req.body.dancers));
  }));

  app.put('/api/club/dancers/:dancer', organizer, wrap(async (req, res) => {
    await club.updateDancer(rootDb, req.session.organizerId, idOf(req.params.dancer), req.body);
    res.json({ ok: true });
  }));

  app.delete('/api/club/dancers/:dancer', organizer, wrap(async (req, res) => {
    await club.removeDancer(rootDb, req.session.organizerId, idOf(req.params.dancer));
    res.json({ ok: true });
  }));

  app.get('/api/club/entries/:slug', organizer, wrap(async (req, res) => {
    res.json(await club.sent(rootDb, req.session.organizerId, req.params.slug));
  }));

  app.post('/api/club/entries/:slug', organizer, wrap(async (req, res) => {
    const done = await club.enter(rootDb, req.session.organizerId, req.params.slug, req.body);
    broadcast(rootDb.forCompetition(done.competitionId), 'entries:updated', {});
    res.status(201).json({ ok: true, categories: done.categories });
  }));

  app.delete('/api/club/entries/:slug/:entry', organizer, wrap(async (req, res) => {
    const done = await club.cancel(rootDb, req.session.organizerId, req.params.slug, idOf(req.params.entry));
    broadcast(rootDb.forCompetition(done.competitionId), 'entries:updated', {});
    res.json({ ok: true });
  }));

  app.post('/api/studio/categories/:catId/dancers', organizer, wrap(async (req, res, db) => {
    await db.lockTx(`numbers:${db.competitionId}`, () => studio.addDancers(db, +req.params.catId, req.body.dancers));
    broadcast(db, 'entries:updated', { categoryId: +req.params.catId });
    res.status(201).json({ ok: true });
  }));

  /** Name, day, place, description, and whether the tournament is in the public calendar. */
  app.put('/api/studio/tournament', organizer, wrap(async (req, res, db) => {
    const c = await requireCompetition(db);
    const b = req.body;
    if (b.listed && !(await db.prepare('SELECT 1 FROM category WHERE competition_id=? LIMIT 1').get(c.id))) throw new UserError('error_rg_no_category');
    if (b.name !== undefined) await tournament.updateCompetition(db, { ...c, ...b });
    if (b.description !== undefined) await db.prepare('UPDATE competition SET description=? WHERE id=?').run(tournament.text(b.description, 3000), c.id);
    if (b.listed !== undefined) await db.prepare('UPDATE competition SET listed=? WHERE id=?').run(!!b.listed, c.id);
    res.json({ ok: true });
  }));

  app.get('/api/studio/tablet-qr', organizer, wrap(async (req, res, db) => {
    const c = await requireCompetition(db);
    res.json({ src: await printouts.registrationQr(`${originOf(req)}/judge.html#t=${c.join_code}`) });
  }));

  app.put('/api/studio/results-public', organizer, wrap(async (req, res, db) => {
    await requireCompetition(db);
    await db.prepare('UPDATE competition SET results_public=? WHERE id=?').run(!!req.body.on, db.competitionId);
    res.json({ ok: true });
  }));

  /** Tablets follow one round at a time, so a second one must wait. */
  async function requireFreeFloor(db) {
    const { busy, judges } = await db.prepare(
      `SELECT EXISTS (SELECT 1 FROM official WHERE competition_id=? AND role='judge') AS judges,
         (SELECT c.name FROM round r JOIN category c ON c.id=r.category_id WHERE r.status='judging' AND c.competition_id=? LIMIT 1) AS busy`
    ).get(db.competitionId, db.competitionId);
    if (busy) throw new UserError(`Finish "${busy}" first`, 409);
    if (!judges) throw new UserError('Add at least one judge');
  }

  /** Start a round and open it for the judges at once. */
  const startAndOpen = (db, start) => db.lockTx(`floor:${db.competitionId}`, async () => {
    await requireFreeFloor(db);
    const round = await start();
    await db.prepare("UPDATE round SET status='judging', opened_at=now() WHERE id=?").run(round.roundId);
    return round;
  }).then((round) => { // the tablets ask as soon as they hear, so only after everything is saved
    broadcast(db, 'dance:open', { roundDanceId: round.firstDance.id, dance: round.firstDance.dance_code });
    return round;
  });

  app.post('/api/studio/categories/:catId/start', organizer, wrap(async (req, res, db) => {
    const catId = +req.params.catId;
    const comp = await closeIfOver(db);
    if (!comp) throw new UserError('No tournament is open');
    if (comp.registration_open) throw new UserError('error_rg_still_open', 409);
    res.json(await startAndOpen(db, async () => {
      await db.lockTx(`numbers:${db.competitionId}`, () => registration.assignNumbers(db));
      const { n } = await db.prepare("SELECT COUNT(*) n FROM entry WHERE category_id=? AND status<>'withdrawn'").get(catId);
      await db.prepare('UPDATE category SET finals_count=? WHERE id=?').run(studio.finalists(n), catId);
      return startFirstRound(db, catId);
    }));
  }));

  app.post('/api/studio/rounds/:rid/next', organizer, wrap(async (req, res, db) => {
    res.json(await startAndOpen(db, () => startNextRound(db, +req.params.rid)));
  }));

  /** Count the round once every judge has confirmed every dance. */
  app.post('/api/studio/rounds/:rid/finish', organizer, wrap(async (req, res, db) => {
    const rid = +req.params.rid;
    const round = await db.prepare('SELECT * FROM round WHERE id=?').get(rid);
    if (round.status !== 'closed') {
      const [judges, dances, done] = await db.together(
        () => panelOf(db, round),
        () => db.prepare('SELECT id FROM round_dance WHERE round_id=?').all(rid),
        () => db.prepare('SELECT c.official_id FROM checksum c JOIN round_dance d ON d.id=c.round_dance_id WHERE d.round_id=?').all(rid));
      const panel = new Set(judges.map((j) => j.id));
      if (!panel.size || done.filter((d) => panel.has(d.official_id)).length < panel.size * dances.length) {
        throw new UserError('Some judges have not finished yet', 409);
      }
      // the same marks give the same result, and it is written in one step: no lock is needed
      const recall = !['final', 'grading'].includes(round.kind);
      await (recall ? results.computeRecall(db, rid) : results.computeFinal(db, rid));
      broadcast(db, 'round:result', { roundId: rid, kind: recall ? 'recall' : 'final' });
    }
    res.json({ ok: true, results: await resultsOf(db, rid) }); // shown at once, without asking again
  }));

  app.use(['/api', '/print'], (req, res) => res.status(404).json({ error: 'Not found' }));
  // malformed JSON and other errors before a route runs
  app.use((err, req, res, next) => sendError(res, err.status === 400 || err.status === 413 ? new UserError('Invalid request', err.status) : err));

  const close = () => new Promise((resolve) => {
    clearInterval(cleaner);
    clearInterval(wsRecheck);
    for (const c of wss.clients) c.terminate();
    wss.close(() => server.close(() => resolve()));
    server.closeAllConnections();
  });

  return { app, server, broadcast, close };
}

module.exports = { createServer };
