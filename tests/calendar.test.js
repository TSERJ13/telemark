'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { emptyDb, startServer, organizer } = require('./helpers');

let db, srv, org;
before(async () => { db = await emptyDb(); srv = await startServer(db); org = await organizer(srv); });
after(() => srv.close());
const ok = async (p) => { const r = await p; assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
const calendar = () => ok(srv.call('GET', '/api/calendar'));
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

test('a tournament is public only after the organizer publishes it', async () => {
  await ok(org.post('/api/studio/tournaments', { name: 'Hidden', event_date: day(30), location: 'Tbilisi' }));
  const { competition: { public_slug: slug } } = await ok(org.get('/api/studio'));
  assert.deepStrictEqual(await calendar(), []);
  assert.strictEqual((await srv.call('GET', `/api/register/${slug}`)).status, 404);
  assert.strictEqual((await org.put('/api/studio/tournament', { listed: true })).body.error, 'error_rg_no_category');
  await ok(org.post('/api/studio/categories', { name: 'Solo', dances: ['CC'], participants: 'solo', dancers: ['Nino'] }));
  await ok(org.put('/api/studio/tournament', { listed: true }));
  const [c] = await calendar();
  assert.deepStrictEqual([c.name, c.location, c.phase, c.categories, c.dancers], ['Hidden', 'Tbilisi', 'soon', 1, 1]);

  const page = await ok(srv.call('GET', `/api/register/${slug}`));
  assert.strictEqual(page.open, false);
  assert.ok(!JSON.stringify(page).includes('Nino'), 'names only when the organizer allows it');
  assert.strictEqual((await srv.call('POST', `/api/register/${slug}`, { people: [{ first: 'A', last: 'B' }] })).status, 404, 'registration was never opened');
  assert.strictEqual((await srv.call('GET', `/api/calendar/${slug}/results`)).status, 403);
  await ok(org.post('/api/studio/registration/open'));
  assert.strictEqual((await calendar())[0].phase, 'open');
  await ok(org.post('/api/studio/registration/close'));
  await ok(org.put('/api/studio/tournament', { listed: false }));
  assert.deepStrictEqual(await calendar(), []);
});

test('details can be changed, and other settings stay', async () => {
  await ok(org.put('/api/studio/results-public', { on: true }));
  await ok(org.put('/api/studio/tournament', { name: 'Cup', event_date: day(-2), location: 'Batumi', description: 'Rules' }));
  const { competition: c } = await ok(org.get('/api/studio'));
  assert.deepStrictEqual([c.name, c.location, c.description, c.results_public, c.listed], ['Cup', 'Batumi', 'Rules', true, false]);
  assert.strictEqual((await org.put('/api/studio/tournament', { name: ' ' })).status, 400);
  await ok(org.put('/api/studio/tournament', { listed: true }));
  assert.strictEqual((await calendar())[0].phase, 'over');
  assert.strictEqual((await srv.call('PUT', '/api/studio/tournament', { name: 'x' })).status, 401);
});

test('public results: places of the finished categories', async () => {
  await ok(org.post('/api/studio/tournaments', { name: 'Jam', event_date: day(0), judges: ['A'], category: { name: 'Breaking', dances: ['BR'], judging_system: 'battle', participants: 'solo', dancers: ['X', 'Y'] } }));
  let s = await ok(org.get('/api/studio'));
  const [c] = s.categories;
  await ok(org.post(`/api/studio/categories/${c.id}/start`));
  await ok(org.put('/api/studio/results-public', { on: true }));
  const read = () => ok(srv.call('GET', `/api/calendar/${s.competition.public_slug}/results`));
  assert.deepStrictEqual((await read()).map((x) => [x.over, x.round, x.rows.length]), [[false, 'final', 0]]);
  s = await ok(org.get('/api/studio'));
  const login = await ok(srv.call('POST', '/api/judges/login', { tournament: s.competition.join_code, official_id: s.judges[0].id, code: s.judges[0].pin }));
  const me = { 'x-auth-token': login.token };
  const [d] = (await ok(srv.call('GET', `/api/judge/${login.id}/active-round`, null, null, me))).dances;
  const url = `/api/judge/${login.id}/dance/${d.id}`;
  const view = await ok(srv.call('GET', url, null, null, me));
  await ok(srv.call('POST', `${url}/cross`, { entryId: Object.values(view.heats)[0][0].entry_id, value: true }, null, me));
  await ok(srv.call('POST', `${url}/confirm`, {}, null, me));
  await ok(org.post(`/api/studio/rounds/${s.categories[0].rounds[0].id}/finish`));
  const [done] = await read();
  assert.deepStrictEqual([done.over, done.rows.map((r) => r.place)], [true, [1, 2]]);
});
