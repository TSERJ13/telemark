'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { openDb } = require('../src/db');
const { createServer } = require('../src/server');
const security = require('../src/core/security');

const admin = { email: 'Admin@Example.com', password: 'correct horse battery' };

async function withServer(opts, fn) {
  const { server, wss } = createServer(openDb(':memory:'), opts);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = (email, password) => fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  try { await fn(base, login); } finally { wss?.close(); server.closeAllConnections?.(); server.close(); }
}

test('configured admin can log in; wrong password cannot', () => withServer({ admin }, async (_b, login) => {
  const ok = await login('admin@example.com', admin.password);
  assert.strictEqual(ok.status, 200);
  assert.ok((await ok.json()).token);
  assert.strictEqual((await login('admin@example.com', 'wrong')).status, 401);
}));

test('no built-in account and no public password reset', () => withServer({ admin: {} }, async (base, login) => {
  assert.strictEqual((await login('admin@example.com', admin.password)).status, 401);
  assert.strictEqual((await fetch(base + '/api/auth/reset', { method: 'POST' })).status, 404);
}));

test('repeated failures are throttled', () => withServer({ admin }, async (_b, login) => {
  for (let i = 0; i < 10; i++) assert.strictEqual((await login('admin@example.com', 'x')).status, 401);
  assert.strictEqual((await login('admin@example.com', admin.password)).status, 429);
}));

test('sync removes accounts left in old databases', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO scrutineer_user (email,password_hash,password_salt,has_license) VALUES ('old@x.y','aa','bb',1)").run();
  security.syncAdminAccount(db, admin);
  assert.deepStrictEqual(db.prepare('SELECT email FROM scrutineer_user').all().map((r) => r.email), ['admin@example.com']);
  security.syncAdminAccount(db, {});
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM scrutineer_user').get().n, 0);
});

test('short admin password is refused', () => {
  assert.throws(() => security.syncAdminAccount(openDb(':memory:'), { email: 'a@b.c', password: 'short' }));
});
