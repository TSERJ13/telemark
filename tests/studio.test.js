'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { emptyDb, startServer, as, organizer } = require('./helpers');
const { parseDancer } = require('../src/core/studio');

let db, srv, org;
before(async () => { db = await emptyDb(); srv = await startServer(db); org = await organizer(srv); });
after(() => srv.close());

const names = (n) => Array.from({ length: n }, (_, i) => `Dancer ${String(i + 1).padStart(2, '0')}`);
const ok = async (p) => { const r = await p; assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
const state = () => ok(org.get('/api/studio'));
const create = (dancers, extra = {}, judges = ['Ana', 'Beka', 'Gio']) => ok(org.post('/api/studio/tournaments', {
  name: 'Studio Cup', judges, category: { name: 'Kids', dances: ['W', 'CC'], dancers, ...extra },
}));

/** Every judge signs in with the passcode and marks the whole round. */
async function judgeRound(s) {
  for (const j of s.judges) {
    const me = await ok(srv.call('POST', '/api/judges/login', { code: j.passcode }));
    const judge = as(srv, me.token);
    const round = await ok(judge.get(`/api/judge/${me.id}/active-round`));
    assert.strictEqual(round.studioMode, true);
    for (const d of round.dances) {
      const url = `/api/judge/${me.id}/dance/${d.id}`;
      const view = await ok(judge.get(url));
      const list = Object.values(view.heats).flat().sort((a, b) => a.number - b.number);
      for (const [i, c] of list.entries()) {
        if (view.isGrading) await ok(judge.post(`${url}/score`, { entryId: c.entry_id, value: 3 }));
        else if (!view.isFinal) { if (i < view.target) await ok(judge.post(`${url}/cross`, { entryId: c.entry_id, value: true })); }
        else if (view.judgingSystem === 'js3.0') await ok(judge.post(`${url}/components`, { entryId: c.entry_id, tq: 9 - i / 2, mm: 8, ps: 8, cp: 8 }));
        else await ok(judge.post(`${url}/place`, { entryId: c.entry_id, place: i + 1 }));
      }
      assert.strictEqual((await ok(judge.post(`${url}/confirm`))).ok, true);
    }
  }
}

test('dancer names: couples and solos', () => {
  for (const s of ['Nino & Giorgi', 'Nino+Giorgi', 'Nino, Giorgi', 'Nino და Giorgi', 'Nino and Giorgi']) {
    assert.deepStrictEqual(parseDancer(s), { name1: 'Nino', name2: 'Giorgi' }, s);
  }
  assert.deepStrictEqual(parseDancer('Nino Beridze-Dolidze'), { name1: 'Nino Beridze-Dolidze', name2: null });
});

test('ten dancers: semifinal, final, results', async () => {
  await create(names(10));
  let s = await state();
  const cat = s.categories[0];
  assert.deepStrictEqual(cat.dancers.map((d) => d.start_number), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  await ok(org.post(`/api/studio/categories/${cat.id}/start`));
  assert.strictEqual((await org.post(`/api/studio/categories/${cat.id}/start`)).status, 409);
  s = await state();
  const semi = s.categories[0].rounds[0];
  assert.strictEqual(semi.kind, 'semifinal');
  assert.strictEqual((await org.post(`/api/studio/rounds/${semi.id}/finish`)).status, 409); // nobody has marked yet
  await judgeRound(s);
  s = await state();
  assert.deepStrictEqual(s.categories[0].progress.judges.map((j) => [j.done, j.total]), [[2, 2], [2, 2], [2, 2]]);
  await ok(org.post(`/api/studio/rounds/${semi.id}/finish`));
  await ok(org.post(`/api/studio/rounds/${semi.id}/next`));
  s = await state();
  const final = s.categories[0].rounds[1];
  assert.strictEqual(final.kind, 'final');
  await judgeRound(s);
  await ok(org.post(`/api/studio/rounds/${final.id}/finish`));
  s = await state();
  assert.strictEqual(s.categories[0].status, 'finished');
  const { rows } = await ok(org.get(`/api/scrutineer/round/${final.id}/results`));
  assert.deepStrictEqual(rows.map((r) => [r.place, r.number]), [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6]]);
});

for (const [system, kind] of [['skating', 'final'], ['js3.0', 'final'], ['grading', 'grading']]) {
  test(`eight dancers go straight to the ${kind} (${system})`, async () => {
    await create(names(8), { judging_system: system }, ['Ana']);
    let s = await state();
    await ok(org.post(`/api/studio/categories/${s.categories[0].id}/start`));
    s = await state();
    assert.strictEqual(s.categories[0].rounds[0].kind, kind);
    await judgeRound(s);
    await ok(org.post(`/api/studio/rounds/${s.categories[0].rounds[0].id}/finish`));
    const { rows } = await ok(org.get(`/api/scrutineer/round/${s.categories[0].rounds[0].id}/results`));
    assert.strictEqual(rows.length, 8);
    if (kind === 'final') assert.deepStrictEqual(rows.map((r) => r.number), [1, 2, 3, 4, 5, 6, 7, 8]);
  });
}

test('one category at a time; new dancers continue the numbers', async () => {
  await create(names(3));
  const second = await ok(org.post('/api/studio/categories', { name: 'Adults', dances: ['T'], dancers: ['Lia & Dato'] }));
  await ok(org.post(`/api/studio/categories/${second.id}/dancers`, { dancers: 'Eka\nZura\n' }));
  const s = await state();
  assert.deepStrictEqual(s.categories[1].dancers.map((d) => [d.start_number, d.name1, d.name2]), [[4, 'Lia', 'Dato'], [5, 'Eka', null], [6, 'Zura', null]]);
  await ok(org.post(`/api/studio/categories/${s.categories[0].id}/start`));
  const busy = await org.post(`/api/studio/categories/${second.id}/start`);
  assert.strictEqual(busy.status, 409);
  assert.match(busy.body.error, /Kids/);
  assert.strictEqual((await org.post(`/api/studio/categories/${s.categories[0].id}/dancers`, { dancers: 'Late' })).status, 409);
});

test('a mistake in the form creates nothing', async () => {
  const before = (await ok(org.get('/api/competitions'))).length;
  for (const category of [{ name: 'X', dances: [], dancers: 'A' }, { name: 'X', dances: ['W'], participants: 'couple', dancers: 'Alone' }, { name: '', dances: ['W'], dancers: 'A' }]) {
    assert.strictEqual((await org.post('/api/studio/tournaments', { name: 'Bad', judges: [], category })).status, 400);
  }
  assert.strictEqual((await ok(org.get('/api/competitions'))).length, before);
});

test('the list of tournaments says how far each one is', async () => {
  const day = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
  await create(names(2), {}, ['Ana', 'Gio']);
  await ok(org.post('/api/studio/tournaments', { name: 'Later', event_date: day }));
  const list = await ok(org.get('/api/competitions'));
  const later = list.find((c) => c.name === 'Later');
  assert.deepStrictEqual([later.phase, later.categories, later.dancers, later.judges, later.is_owner, later.event_date], ['soon', 0, 0, 0, true, day]);
  assert.ok(list.some((c) => c.categories === 1 && c.dancers === 2 && c.judges === 2));
  assert.ok(list.every((c) => !('join_code' in c)));
});

test('a judge can sign in before anything has started', async () => {
  await create(names(2), {}, ['Ana']);
  const [j] = (await state()).judges;
  const typed = `${j.passcode.slice(0, 3)} ${j.passcode.slice(3)}`;
  const me = await ok(srv.call('POST', '/api/judges/login', { code: typed }));
  const round = await ok(as(srv, me.token).get(`/api/judge/${me.id}/active-round`));
  assert.strictEqual(round.activeRoundId, null);
  assert.strictEqual((await srv.call('POST', '/api/judges/login', { code: j.passcode.slice(0, 5) })).status, 401);
});

test('codes stop working a while after the tournament', async () => {
  await create(names(2), {}, ['Ana']);
  const { judges: [j], competition } = await state();
  assert.match(j.passcode, /^\d{6}$/);
  const login = () => srv.call('POST', '/api/judges/login', { code: j.passcode });
  await db.prepare("UPDATE competition SET event_date=current_date - 5, created_at=now() - interval '9 days' WHERE id=?").run(competition.id);
  assert.strictEqual((await login()).body.error, 'error_passcode_expired');
  await db.prepare('UPDATE competition SET event_date=current_date WHERE id=?').run(competition.id);
  assert.strictEqual((await login()).status, 200);
});

test('results are public only after the organizer shares them', async () => {
  await create(names(2));
  const { competition } = await state();
  assert.strictEqual(competition.results_public, false);
  const look = () => srv.call('GET', '/api/scrutineer/overview', undefined, undefined, { 'x-tournament': competition.public_slug });
  assert.strictEqual((await look()).status, 401);
  assert.strictEqual((await srv.call('PUT', '/api/studio/results-public', { on: true })).status, 401);
  await ok(org.put('/api/studio/results-public', { on: true }));
  assert.strictEqual((await look()).status, 200);
  await ok(org.put('/api/studio/results-public', { on: false }));
  assert.strictEqual((await look()).status, 401);
});
