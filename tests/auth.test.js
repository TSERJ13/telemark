'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { emptyDb, testDb, startServer, as, organizer } = require('./helpers');
const security = require('../src/core/security');

const admin = { email: 'Admin@Example.com', password: 'correct horse battery' };

async function withServer(opts, fn) {
  const db = await emptyDb();
  const srv = await startServer(db, opts);
  const login = (email, password) => srv.call('POST', '/api/auth/login', { email, password });
  try { await fn({ srv, db, login }); } finally { await srv.close(); }
}

test('configured admin can log in; wrong password cannot', () => withServer({ admin }, async ({ srv, login }) => {
  const ok = await login('admin@example.com', admin.password);
  assert.strictEqual(ok.status, 200);
  assert.ok(ok.body.token);
  assert.strictEqual((await as(srv, ok.body.token).get('/api/me')).body.isAdmin, true);
  assert.strictEqual((await login('admin@example.com', 'wrong')).status, 401);
}));

test('no built-in account; without a link from a letter nobody can set a password', () => withServer({}, async ({ srv, login }) => {
  assert.strictEqual((await login('admin@example.com', admin.password)).status, 401);
  assert.strictEqual((await srv.call('POST', '/api/auth/reset', { email: admin.email, password: 'a brand new password' })).status, 400);
}));

test('repeated failures are throttled', () => withServer({ admin }, async ({ login }) => {
  for (let i = 0; i < 10; i++) assert.strictEqual((await login('admin@example.com', 'x')).status, 401);
  assert.strictEqual((await login('admin@example.com', admin.password)).status, 429);
}));

test('admin sync keeps other accounts and a new password signs the admin out', async () => {
  const db = await emptyDb();
  await security.createOrganizer(db, { email: 'other@example.com', password: 'another password' });
  await security.syncAdminAccount(db, admin);
  const user = await security.verifyLogin(db, admin.email, admin.password);
  const token = await security.issueSession(db, { kind: 'organizer', organizerId: user.id });
  await security.syncAdminAccount(db, admin);
  assert.ok(await security.findSession(db, token));
  await security.syncAdminAccount(db, { ...admin, password: 'a brand new password' });
  assert.strictEqual(await security.findSession(db, token), null);
  assert.ok(await security.verifyLogin(db, 'other@example.com', 'another password'));
});

test('short admin password is refused', async () => {
  const db = await emptyDb();
  await assert.rejects(() => security.syncAdminAccount(db, { email: 'a@b.c', password: 'short' }));
});

test('registration: creates an account, refuses bad input and duplicates', () => withServer({}, async ({ srv, login }) => {
  const reg = (body) => srv.call('POST', '/api/auth/register', body);
  assert.strictEqual((await reg({ email: 'nope', password: 'long enough password' })).status, 400);
  assert.strictEqual((await reg({ email: 'a@b.ge', password: 'short' })).status, 400);
  const r = await reg({ email: 'Nino@Example.com', password: 'long enough password' });
  assert.strictEqual(r.status, 201);
  assert.strictEqual((await reg({ email: 'nino@example.com', password: 'long enough password' })).status, 409);
  assert.strictEqual((await login('nino@example.com', 'long enough password')).status, 200);
  // an ordinary organizer is not the administrator
  const api = as(srv, r.body.token);
  assert.strictEqual((await api.get('/api/me')).body.isAdmin, false);
  assert.strictEqual((await api.get('/api/tournaments')).status, 403);
  assert.strictEqual((await api.post('/api/push-results')).status, 403);
  // signing out ends the session
  await api.post('/api/auth/logout');
  assert.strictEqual((await api.get('/api/me')).status, 401);
}));

test('registration can be closed', () => withServer({ registration: false }, async ({ srv }) => {
  assert.strictEqual((await srv.call('POST', '/api/auth/register', { email: 'a@b.ge', password: 'long enough password' })).status, 403);
}));

test('secrets are stored hashed; lock toggles', async () => {
  const db = await testDb();
  assert.strictEqual(await security.isPinSet(db), false);
  await security.setChairmanPin(db, '2468');
  const row = await db.prepare('SELECT chairman_pin_hash FROM competition WHERE id=?').get(db.competitionId);
  assert.ok(!row.chairman_pin_hash.includes('2468'));
  assert.strictEqual(await security.verifyPin(db, '2468'), true);
  assert.strictEqual(await security.verifyPin(db, '0000'), false);
  await security.setLocked(db, true);
  assert.strictEqual(await security.isLocked(db), true);
  await security.setLocked(db, false);
  assert.strictEqual(await security.isLocked(db), false);
});
