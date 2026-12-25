'use strict';

const { openDb } = require('../src/db');
const { createServer } = require('../src/server');
const security = require('../src/core/security');
const { createCompetition } = require('../src/core/tournament');

let shared;

/** An empty database (in memory; TEST_DATABASE_URL uses a real Postgres instead). */
async function emptyDb() {
  shared ||= await openDb({ url: process.env.TEST_DATABASE_URL });
  const tables = await shared.prepare("SELECT tablename FROM pg_tables WHERE schemaname='telemark'").all();
  await shared.query(`TRUNCATE ${tables.map((t) => `telemark.${t.tablename}`).join(',')} RESTART IDENTITY CASCADE`);
  return shared;
}

/** An empty database with one organizer and one open tournament. */
async function testDb(fields = {}) {
  const db = await emptyDb();
  const { id: organizerId } = await db.prepare("INSERT INTO organizer (email, password_hash, password_salt) VALUES ('owner@example.com','x','x') RETURNING id").run();
  const { id } = await createCompetition(db, organizerId, { name: 'Cup', src_id: 'C', ...fields });
  return db.forCompetition(id);
}

/** Start the real server on a free port. */
async function startServer(db, opts = {}) {
  const { server, close } = await createServer(db, { admin: {}, supabase: {}, ...opts });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  async function call(method, path, body, token, headers = {}) {
    const r = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { 'x-auth-token': token } : {}), ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    });
    const text = await r.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, body: data, headers: r.headers };
  }
  return { base, port, close, call };
}

/** A signed-in client: api.get(path), api.post(path, body) ... */
const as = (srv, token) => Object.fromEntries(
  ['get', 'post', 'put', 'patch', 'delete'].map((m) => [m, (path, body, headers) => srv.call(m.toUpperCase(), path, body, token, headers)])
);

/** Register an organizer and return its client. */
async function organizer(srv, email = 'anna@example.com', password = 'long enough password') {
  const r = await srv.call('POST', '/api/auth/register', { email, password });
  if (r.status !== 201) throw new Error(JSON.stringify(r));
  return Object.assign(as(srv, r.body.token), { token: r.body.token });
}

/** Sessions for the seeded tournament, without going through the login pages. */
async function sessionsFor(db) {
  const { organizer_id } = await db.prepare('SELECT organizer_id FROM competition WHERE id=?').get(db.competitionId);
  const organizerToken = await security.issueSession(db, { kind: 'organizer', organizerId: organizer_id });
  await security.openTournament(db, await security.findSession(db, organizerToken), db.competitionId);
  const judgeToken = (officialId) => security.issueSession(db, { kind: 'judge', competitionId: db.competitionId, officialId });
  return { organizerToken, judgeToken };
}

module.exports = { emptyDb, testDb, startServer, as, organizer, sessionsFor };
