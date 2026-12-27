'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const WebSocket = require('ws');
const { emptyDb, startServer, as, organizer } = require('./helpers');

/** An organizer with a tournament: one category, 6 couples, 2 judges, round open. */
async function tournament(srv, email) {
  const org = await organizer(srv, email);
  const comp = (await org.post('/api/competitions', { name: `Cup of ${email}` })).body;
  const catId = (await org.post('/api/categories', { name: 'Adults', dances: 'W,T' })).body.id;
  for (let i = 1; i <= 6; i++) await org.post(`/api/categories/${catId}/entries`, { name1: `Couple ${i}` });
  const judges = [];
  for (const n of ['One', 'Two']) judges.push((await org.post('/api/judges', { full_name: `Judge ${n}` })).body);
  await org.post(`/api/chairman/category/${catId}/confirm-structure`, {});
  await org.post('/api/scrutineer/numbering');
  const init = await org.post(`/api/scrutineer/category/${catId}/init-round`, {});
  assert.strictEqual(init.status, 200, JSON.stringify(init.body));
  const round = (await org.get('/api/scrutineer/overview')).body.categories[0].rounds[0];
  await org.post(`/api/scrutineer/dance/${round.dances[0].id}/open`);
  const entries = (await org.get(`/api/categories/${catId}/entries`)).body;
  return { org, comp, catId, judges, round, rdid: round.dances[0].id, entries };
}

let db, srv, a, b;
before(async () => {
  db = await emptyDb();
  srv = await startServer(db);
  a = await tournament(srv, 'a@example.com');
  b = await tournament(srv, 'b@example.com');
});
after(() => srv.close());

const judgeLogin = (t, i = 0) => srv.call('POST', '/api/judges/login', { code: t.judges[i].pin });

const PUBLIC = new Set([
  'get /api/competition', 'post /api/auth/register', 'post /api/auth/login', 'post /api/auth/forgot', 'post /api/auth/reset', 'post /api/judges/login', 'post /api/chairman/login',
  'get /r/:slug', 'get /api/register/:slug', 'post /api/register/:slug', // dancers register through a link
  'get /t/:slug', 'get /register.html', 'get /tournament.html', 'get /api/calendar', 'get /api/calendar/:slug/results', // the public site
  'get /api/studios', 'get /api/studios/:slug', // studios that chose to be public
  'post /api/judges/tournament', // names of the judges, for whoever has the tournament's code
  'get /tournaments', 'get /judge', // only a redirect to the page where the code is entered
]);
const routes = [...fs.readFileSync(path.join(__dirname, '../src/server.js'), 'utf8')
  .matchAll(/app\.(get|post|put|patch|delete)\('([^']+)'/g)].map((m) => [m[1], m[2]]);

test('every route except the login pages needs a session', async () => {
  assert.ok(routes.length > 80);
  for (const [method, route] of routes) {
    if (PUBLIC.has(`${method} ${route}`)) continue;
    const url = route.replace('/:session?', '').replace(/:\w+/g, '1');
    const r = await srv.call(method.toUpperCase(), url);
    assert.strictEqual(r.status, 401, `${method} ${route} answered ${r.status}`);
  }
  assert.strictEqual((await srv.call('GET', '/api/competition')).body, null);
});

test('a judge can only reach judge routes', async () => {
  const { body } = await judgeLogin(a);
  const judge = as(srv, body.token);
  const ids = { catId: a.catId, rid: a.round.id, roundId: a.round.id, rdid: a.rdid, roundDanceId: a.rdid, judgeId: a.judges[0].id, oid: a.judges[0].id, entryId: a.entries[0].id, id: a.comp.id, session: 1 };
  for (const [method, route] of routes) {
    if (PUBLIC.has(`${method} ${route}`) || route.startsWith('/api/judge/') || ['/api/me', '/api/auth/logout'].includes(route)) continue;
    const url = route.replace('?', '').replace(/:(\w+)/g, (_, n) => ids[n]);
    const r = await judge[method](url);
    assert.strictEqual(r.status, 403, `${method} ${route} answered ${r.status}`);
  }
});

test("another organizer's tournament is out of reach", async () => {
  const evil = b.org;
  const judge = a.judges[0].id;
  const refused = [
    ['put', `/api/categories/${a.catId}`, { name: 'x', dances: 'W' }],
    ['delete', `/api/categories/${a.catId}`],
    ['get', `/api/categories/${a.catId}/entries`],
    ['delete', `/api/entries/${a.entries[0].id}`],
    ['post', `/api/entries/${a.entries[0].id}/disqualify`, { disqualified: true }],
    ['delete', `/api/judges/${judge}`],
    ['post', `/api/scrutineer/round/${a.round.id}/final`],
    ['get', `/api/scrutineer/round/${a.round.id}/results`],
    ['get', `/api/chairman/live/${a.rdid}`],
    ['get', `/print/sheet/${a.round.id}/${judge}`],
    ['post', `/api/judge/${judge}/dance/${a.rdid}/confirm`],
    ['post', `/api/categories/${b.catId}/judges/${judge}`],
    ['post', '/api/active-competition', { id: a.comp.id }],
    ['delete', `/api/competition/${a.comp.id}`],
  ];
  for (const [method, url, body] of refused) {
    assert.strictEqual((await evil[method](url, body)).status, 404, `${method} ${url}`);
  }
  // ids inside a body are checked as well
  await evil.put(`/api/categories/${b.catId}/judges`, { judgeIds: [judge] });
  await evil.post('/api/chairman/category-judges', { assignments: [{ category_id: a.catId, official_id: judge }, { category_id: b.catId, official_id: judge }] });
  assert.deepStrictEqual((await evil.get('/api/chairman/category-judges')).body, []);
  assert.deepStrictEqual((await a.org.get('/api/chairman/category-judges')).body, []);
  const r = await evil.post(`/api/scrutineer/round/${b.round.id}/move-heat`, { entryId: a.entries[0].id, roundDanceId: a.rdid, heatNumber: 5 });
  assert.strictEqual(r.status, 404);
  assert.strictEqual((await evil.get('/api/competitions')).body.length, 1);
});

test('login: the whole code leads to their own tournament', async () => {
  assert.strictEqual((await judgeLogin(a)).status, 200);
  const { body } = await judgeLogin(b);
  assert.strictEqual(body.id, b.judges[0].id);
  assert.strictEqual(body.competition, 'Cup of b@example.com');
  for (const code of ['000000', a.judges[0].pin.slice(0, 5), '', null, a.comp.join_code]) {
    assert.strictEqual((await srv.call('POST', '/api/judges/login', { code })).status, 401);
  }
});

test('login on a tablet: tournament code, own name, last four digits', async () => {
  const open = (code) => srv.call('POST', '/api/judges/tournament', { code });
  assert.match(a.comp.join_code, /^\d{5}$/);
  assert.notStrictEqual(a.comp.join_code, b.comp.join_code);
  const { body: place } = await open(a.comp.join_code);
  assert.deepStrictEqual(place.officials.map((o) => o.id), a.judges.map((j) => j.id));
  assert.ok(!JSON.stringify(place).includes(a.judges[0].pin.slice(-4)) || a.comp.join_code.includes(a.judges[0].pin.slice(-4)), 'no PIN in the list');
  for (const code of ['', null, '1', 'abcde', '00000']) assert.strictEqual((await open(code)).status, 404);

  // even when judges of two tournaments have the same PIN, each opens only their own
  await db.prepare("UPDATE official SET pin='114321' WHERE id=?").run(a.judges[0].id);
  await db.prepare("UPDATE official SET pin='224321' WHERE id=?").run(b.judges[0].id);
  const login = (tournament, official_id, code) => srv.call('POST', '/api/judges/login', { tournament, official_id, code });
  for (const x of [a, b]) {
    const r = await login(x.comp.join_code, x.judges[0].id, '4321');
    assert.deepStrictEqual([r.status, r.body.id], [200, x.judges[0].id]);
    await db.prepare('UPDATE official SET pin=? WHERE id=?').run(x.judges[0].pin, x.judges[0].id);
  }
  assert.strictEqual((await login(b.comp.join_code, a.judges[0].id, a.judges[0].pin.slice(-4))).status, 401, 'another tournament');
  assert.strictEqual((await login(a.comp.join_code, a.judges[1].id, a.judges[0].pin.slice(-4))).status, 401, 'another name');
  assert.strictEqual((await srv.call('POST', '/api/judges/login', { code: a.judges[0].pin.slice(-4) })).status, 401, 'PIN alone');
  for (let i = 0; i < 9; i++) await login(a.comp.join_code, a.judges[1].id, 'x');
  await db.prepare('DELETE FROM login_attempt').run();
});

test('a judge marks as themselves only, and only couples on the floor', async () => {
  const judge = as(srv, (await judgeLogin(a)).body.token);
  const [me, other] = a.judges;
  const url = (id, rdid = a.rdid) => `/api/judge/${id}/dance/${rdid}/place`;
  assert.strictEqual((await judge.post(url(me.id), { entryId: a.entries[0].id, place: 1 })).body.ok, true);
  assert.strictEqual((await judge.post(url(other.id), { entryId: a.entries[0].id, place: 1 })).status, 403);
  assert.strictEqual((await judge.post(url(me.id, b.rdid), { entryId: b.entries[0].id, place: 1 })).status, 404);
  assert.strictEqual((await judge.post(url(me.id), { entryId: b.entries[0].id, place: 1 })).status, 404);
  assert.strictEqual((await judge.post(url(me.id), { entryId: a.entries[0].id, place: 7 })).status, 400);
});

test('chairman: PIN set by the organizer, reopen allowed, no access to organizer actions', async () => {
  assert.strictEqual((await a.org.post('/api/chairman/setup', { pin: '12' })).status, 400);
  assert.strictEqual((await a.org.post('/api/chairman/setup', { pin: '86420' })).status, 200);
  const login = (pin) => srv.call('POST', '/api/chairman/login', { code: a.comp.join_code.toLowerCase(), pin });
  assert.strictEqual((await login('99999')).status, 401);
  const { body } = await login('86420');
  const chair = as(srv, body.token);
  assert.strictEqual((await chair.post(`/api/scrutineer/dance/${a.rdid}/reopen/${a.judges[0].id}`)).status, 200);
  assert.strictEqual((await chair.delete(`/api/competition/${a.comp.id}`)).status, 403);
  assert.strictEqual((await chair.get('/api/backup')).status, 403);
  assert.strictEqual((await chair.post('/api/chairman/change-pin', { currentPin: '1', newPin: '1357' })).status, 400);
  // replacing the PIN signs the chairman out
  await a.org.post('/api/chairman/setup', { pin: '11223' });
  assert.strictEqual((await chair.get('/api/chairman/status')).status, 401);
});

test('officials: role change frees the letter, clears assignments and ends the session', async () => {
  const { org, catId, judges: [one, two] } = b;
  const token = (await judgeLogin(b)).body.token;
  await org.put(`/api/categories/${catId}/judges`, { judgeIds: [one.id, two.id] });
  const upd = (body) => org.post(`/api/judges/${one.id}/update`, { full_name: 'Boss', role: 'chairman', ...body });
  assert.strictEqual((await upd({})).status, 200);
  let list = (await org.get('/api/judges/assignments')).body;
  assert.deepStrictEqual(list.map((j) => [j.id, j.judge_letter, j.categories.length]).sort((x, y) => x[0] - y[0]), [[one.id, null, 0], [two.id, 'A', 1]]);
  assert.strictEqual((await as(srv, token).get('/api/me')).status, 401);
  await upd({ role: 'judge', full_name: 'Judge One', new_code: true });
  assert.strictEqual((await judgeLogin(b)).status, 401);
  list = (await org.get('/api/judges')).body;
  assert.strictEqual(list.find((j) => j.id === one.id).judge_letter, 'A');
  assert.strictEqual(list.find((j) => j.id === two.id).judge_letter, 'B');
});

test('live events stay inside the tournament, and marks reach staff only', async () => {
  const open = (token) => new Promise((resolve, reject) => {
    const events = [];
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}`);
    ws.on('open', () => (token ? ws.send(JSON.stringify({ type: 'auth', token })) : null));
    ws.on('message', (d) => {
      const { type } = JSON.parse(d);
      events.push(type);
      if (type === (token ? 'ready' : 'hello')) resolve({ ws, events });
    });
    ws.on('error', reject);
  });
  const judgeToken = (await judgeLogin(a)).body.token;
  const clients = await Promise.all([a.org.token, judgeToken, b.org.token, null].map(open));
  const [orgA, judge, orgB, anon] = clients.map((c) => c.events);
  await a.org.post(`/api/scrutineer/dance/${a.rdid}/open`);
  await as(srv, judgeToken).post(`/api/judge/${a.judges[0].id}/dance/${a.rdid}/place`, { entryId: a.entries[1].id, place: 2 });
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(orgA.includes('dance:open') && orgA.includes('mark:update'));
  assert.ok(judge.includes('dance:open') && !judge.includes('mark:update'));
  for (const list of [orgB, anon]) assert.ok(!list.includes('dance:open') && !list.includes('mark:update'));
  clients.forEach((c) => c.ws.close());
});

test('public results: only when switched on, only results, no secrets', async () => {
  const { public_slug: slug } = (await a.org.get('/api/competition')).body;
  const pub = (url, method = 'GET') => srv.call(method, url, {}, null, { 'x-tournament': slug });
  assert.strictEqual((await pub('/api/scrutineer/overview')).status, 401);
  await a.org.put('/api/competition', { name: 'Cup A', results_public: true });
  assert.strictEqual((await pub('/api/scrutineer/overview')).status, 200);
  const comp = (await pub('/api/competition')).body;
  assert.strictEqual(comp.name, 'Cup A');
  for (const key of ['join_code', 'chairman_pin_hash', 'chairman_pin_salt', 'organizer_id']) assert.ok(!(key in comp), key);
  assert.strictEqual((await pub('/api/judges')).status, 403);
  assert.strictEqual((await pub(`/print/results/${a.round.id}`)).status, 200);
  assert.strictEqual((await pub(`/api/scrutineer/round/${b.round.id}/results`)).status, 404);
  assert.strictEqual((await pub('/api/scrutineer/numbering', 'POST')).status, 401);
});

test('the print cookie opens print pages but is ignored by the API', async () => {
  const r = await srv.call('POST', '/api/auth/login', { email: 'a@example.com', password: 'long enough password' });
  const cookie = r.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  const headers = { cookie: cookie.split(';')[0] };
  const page = await srv.call('GET', '/print/pins', null, null, headers);
  assert.strictEqual(page.status, 200);
  assert.ok(page.body.includes(a.judges[0].pin.slice(3)));
  assert.strictEqual((await srv.call('GET', '/api/judges', null, null, headers)).status, 401);
});

test('typed text cannot become markup on printed pages', async () => {
  await a.org.post('/api/judges', { full_name: '<img src=x onerror=alert(1)>' });
  for (const p of ['/print/officials', '/print/pins', '/print/judges-slips', '/print/judges-summary', '/print/judges-session', `/print/checksum/${a.round.id}`]) {
    const r = await a.org.get(p);
    assert.strictEqual(r.status, 200, p);
    assert.ok(!r.body.includes('<img src=x'), p);
  }
});
