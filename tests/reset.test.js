'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { emptyDb, startServer, organizer } = require('./helpers');

let db, srv, org;
const letters = [];
before(async () => {
  db = await emptyDb();
  srv = await startServer(db, { mail: async (m) => { letters.push(m); } });
  org = await organizer(srv, 'anna@example.com', 'the first password');
});
after(() => srv.close());

const forgot = (email, lang) => srv.call('POST', '/api/auth/forgot', { email, lang });
const reset = (token, password = 'the second password') => srv.call('POST', '/api/auth/reset', { token, password });
const login = (password) => srv.call('POST', '/api/auth/login', { email: 'anna@example.com', password });
/** The letter goes out after the answer. */
async function letter(n) {
  for (let i = 0; i < 100 && letters.length < n; i++) await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(letters.length, n);
  return letters[n - 1].text.match(/#reset=([0-9a-f]{64})/)[1];
}

test('a link from the letter sets a new password, once', async () => {
  const known = await forgot(' Anna@Example.com ', 'ka');
  const token = await letter(1);
  assert.strictEqual(letters[0].to, 'anna@example.com');
  assert.match(letters[0].subject, /პაროლი/);
  const unknown = await forgot('nobody@example.com');
  assert.deepStrictEqual([unknown.status, unknown.body], [known.status, known.body], 'the answer does not show who has an account');
  await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual(letters.length, 1);
  assert.ok(!JSON.stringify(await db.prepare('SELECT * FROM organizer_token').all()).includes(token), 'only a hash is kept');

  assert.strictEqual((await reset(token, 'short')).status, 400);
  const r = await reset(token);
  assert.strictEqual(r.status, 200, 'a short password did not use up the link');
  assert.strictEqual((await srv.call('GET', '/api/studio', null, r.body.token)).status, 200);
  assert.strictEqual((await org.get('/api/studio')).status, 401, 'other devices are signed out');
  assert.strictEqual((await login('the first password')).status, 401);
  assert.strictEqual((await login('the second password')).status, 200);
  assert.strictEqual((await reset(token)).body.error, 'error_reset_link');
});

test('old, replaced and made-up links do not work', async () => {
  await forgot('anna@example.com');
  const first = await letter(2);
  await forgot('anna@example.com');
  const second = await letter(3);
  assert.strictEqual((await reset(first)).status, 400, 'replaced by the second');
  await db.prepare("UPDATE organizer_token SET expires_at = now() - interval '1 minute'").run();
  assert.strictEqual((await reset(second)).status, 400, 'expired');
  for (const bad of [undefined, '', 'x', 'f'.repeat(64)]) assert.strictEqual((await reset(bad)).status, 400);
  assert.strictEqual((await forgot('anna@example.com')).status, 429, 'three letters in 15 minutes');
  assert.strictEqual((await login('the second password')).status, 200);
});

test('without a mail service the page says so', async () => {
  const other = await startServer(db, { mail: null });
  const r = await other.call('POST', '/api/auth/forgot', { email: 'anna@example.com' });
  assert.deepStrictEqual([r.status, r.body.error], [503, 'error_mail_off']);
  await other.close();
});

test('the profile: name and password; other devices are signed out', async () => {
  const email = 'lia@example.com';
  const one = await organizer(srv, email, 'the first password');
  const two = await srv.call('POST', '/api/auth/login', { email, password: 'the first password' });
  assert.strictEqual((await one.put('/api/account', { display_name: ' ' })).status, 400);
  assert.strictEqual((await one.put('/api/account', { display_name: ' Lia ' })).status, 200);
  assert.strictEqual((await one.get('/api/me')).body.name, 'Lia');
  const change = (current, password) => one.post('/api/account/password', { current, password });
  assert.strictEqual((await change('wrong', 'the second password')).body.error, 'error_password_now');
  assert.strictEqual((await change('the first password', 'short')).status, 400);
  assert.strictEqual((await change('the first password', 'the second password')).status, 200);
  assert.strictEqual((await one.get('/api/me')).status, 200, 'this device stays');
  assert.strictEqual((await srv.call('GET', '/api/me', null, two.body.token)).status, 401);
  assert.strictEqual((await srv.call('POST', '/api/auth/login', { email, password: 'the second password' })).body.name, 'Lia');
  assert.strictEqual((await srv.call('PUT', '/api/account', { display_name: 'x' })).status, 401);
});

test('the password from the server settings is not changed on the site', async () => {
  const admin = { email: 'boss@example.com', password: 'from the settings' };
  const other = await startServer(db, { admin, mail: async (m) => { letters.push(m); } });
  const { token } = (await other.call('POST', '/api/auth/login', admin)).body;
  const r = await other.call('POST', '/api/account/password', { current: admin.password, password: 'the second password' }, token);
  assert.strictEqual(r.body.error, 'error_admin_password');
  const n = letters.length;
  await other.call('POST', '/api/auth/forgot', { email: admin.email });
  await new Promise((done) => setTimeout(done, 100));
  assert.strictEqual(letters.length, n);
  await other.close();
});
