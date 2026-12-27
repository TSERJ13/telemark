'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { emptyDb, startServer, organizer, as } = require('./helpers');

let srv, org;
test.before(async () => { srv = await startServer(await emptyDb()); org = await organizer(srv); });
test.after(() => srv.close());

const ok = async (call) => { const r = await call; assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body; };
const flat = (view) => Object.values(view.heats).flat();
let seed = 7;
const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const shuffle = (list) => list.map((x) => [random(1e6), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);

/** A tournament with the same category twice, `dancers` in each, and its judges signed in. */
async function twins(system, dancers, judges, dances = 'W,CC') {
  await ok(org.post('/api/studio/tournaments', {
    name: 'Cup', event_date: '2030-05-01', judges: Array.from({ length: judges }, (_, i) => `J${i}`).join('\n'),
    categories: ['A', 'B'].map((name) => ({ name, dances, judging_system: system })),
  }));
  let state = await ok(org.get('/api/studio'));
  for (const c of state.categories) await ok(org.post(`/api/studio/categories/${c.id}/dancers`, { dancers: Array.from({ length: dancers }, (_, i) => `D ${i}`).join('\n') }));
  const panel = [];
  for (const j of state.judges) panel.push({ id: j.id, api: as(srv, (await ok(srv.call('POST', '/api/judges/login', { code: j.passcode }))).token) });
  state = await ok(org.get('/api/studio'));
  return { panel, categories: state.categories };
}
const floor = (j) => ok(j.api.get(`/api/judge/${j.id}/active-round`));

/** What one judge thinks of a dance: [{ place, cross, score, tq... }] by position. */
function opinion(view) {
  const n = flat(view).length;
  if (view.battle) return Object.values(view.heats).flatMap(() => { const w = random(2); return [{ cross: w === 0 }, { cross: w === 1 }]; });
  if (view.isGrading) return Array.from({ length: n }, () => ({ score: 1 + random(3) }));
  if (view.isFinal && view.judgingSystem === 'js3.0') return Array.from({ length: n }, () => Object.fromEntries(['tq', 'mm', 'ps', 'cp'].map((k) => [k, 5 + random(20) / 4])));
  const order = shuffle(Array.from({ length: n }, (_, i) => i));
  return Array.from({ length: n }, (_, i) => (view.isFinal ? { place: order[i] + 1 } : { cross: order[i] < view.target }));
}

for (const [system, dancers, judges, dances] of [['skating', 27, 5], ['skating', 7, 7], ['grading', 30, 3], ['js3.0', 8, 5], ['battle', 19, 3, 'BR'], ['battle', 7, 5, 'BR']]) {
  test(`${system}, ${dancers} dancers: marks sent together give the same result as one by one`, async () => {
    const { panel, categories } = await twins(system, dancers, judges, dances);
    const opinions = [];
    const results = [];
    for (const [which, c] of categories.entries()) {
      const mine = [];
      let turn = 0;
      let round = await ok(org.post(`/api/studio/categories/${c.id}/start`));
      for (;;) {
        const { dances: list } = await floor(panel[0]);
        for (const d of list) {
          for (const j of panel) { // battles are drawn by lot, so only the kind of answer is repeated there
            const url = `/api/judge/${j.id}/dance/${d.id}`;
            const view = await ok(j.api.get(url));
            const say = which ? opinions[turn] : (opinions[turn] = opinion(view));
            turn++;
            const marks = flat(view).sort((a, b) => (view.battle ? 0 : a.number - b.number)).map((e, i) => ({ entryId: e.entry_id, ...say[i] }));
            if (which) assert.strictEqual((await ok(j.api.post(`${url}/confirm`, { marks }))).ok, true);
            else {
              for (const m of marks) {
                const [kind, body] = m.score ? ['score', { value: m.score }] : m.place ? ['place', m] : m.tq ? ['components', m] : ['cross', { value: m.cross }];
                if (kind !== 'cross' || m.cross) assert.strictEqual((await ok(j.api.post(`${url}/${kind}`, { entryId: m.entryId, ...body }))).ok, true);
              }
              assert.strictEqual((await ok(j.api.post(`${url}/confirm`))).ok, true);
            }
          }
        }
        const { results: counted } = await ok(org.post(`/api/studio/rounds/${round.roundId}/finish`));
        assert.deepStrictEqual(counted, await ok(org.get(`/api/scrutineer/round/${round.roundId}/results`))); // the answer is the stored result
        const first = Math.min(...(await ok(org.get('/api/studio'))).categories[which].dancers.map((x) => x.start_number));
        mine.push(counted.rows.map((r) => (system === 'battle' ? [r.crosses, r.recalled, r.place] : [r.number - first, r.place, r.tie, r.grade, r.grade_average, r.crosses, r.recalled, r.borderline_tie])));
        if (['final', 'grading'].includes(counted.kind) || counted.rows.length === 0) break;
        round = await ok(org.post(`/api/studio/rounds/${round.roundId}/next`));
      }
      results.push(mine);
    }
    if (system === 'battle') assert.deepStrictEqual(results.map((r) => r.map((x) => x.length)), [results[0].map((x) => x.length), results[0].map((x) => x.length)]);
    else assert.deepStrictEqual(results[1], results[0]);
  });
}

test('marks sent together are checked, locked once confirmed, and may be repeated', async () => {
  const { panel: [a, b], categories: [c] } = await twins('skating', 10, 2, 'W');
  const { roundId } = await ok(org.post(`/api/studio/categories/${c.id}/start`));
  const { dances: [d] } = await floor(a);
  const url = `/api/judge/${a.id}/dance/${d.id}`;
  const list = flat(await ok(a.api.get(url))).map((e) => e.entry_id);
  const set = (crosses) => list.map((entryId, i) => ({ entryId, cross: crosses.includes(i) }));
  const six = [0, 1, 2, 3, 4, 5];

  assert.strictEqual((await a.api.post(`${url}/marks`, { marks: set(six).slice(1) })).status, 409); // someone is missing
  assert.strictEqual((await a.api.post(`${url}/marks`, { marks: [...set(six).slice(1), { entryId: 999999 }] })).status, 409);
  assert.strictEqual((await a.api.post(`${url}/marks`, { marks: [...set(six).slice(1), set(six)[1]] })).status, 409);
  assert.deepStrictEqual(await ok(a.api.post(`${url}/marks`, { marks: set([...six, 6]) })), { ok: false, reason: 'limit', target: 6 });
  assert.strictEqual((await ok(a.api.post(`${url}/confirm`, { marks: set([0, 1]) }))).reason, 'invalid');
  assert.strictEqual((await b.api.post(`${url}/marks`, { marks: set(six) })).status, 403); // another judge's marks

  await ok(a.api.post(`${url}/marks`, { marks: set([7, 8]) }));
  assert.deepStrictEqual(flat(await ok(a.api.get(url))).filter((e) => e.cross).map((e) => e.entry_id), [list[7], list[8]]);
  // the same message twice at once, as after a lost answer
  const twice = await Promise.all([1, 2].map(() => ok(a.api.post(`${url}/confirm`, { marks: set(six) }))));
  assert.deepStrictEqual(twice.map((r) => r.ok), [true, true]);
  assert.strictEqual((await ok(a.api.post(`${url}/marks`, { marks: set([4, 5, 6, 7, 8, 9]) }))).reason, 'locked'); // late message
  const now = await ok(a.api.get(url));
  assert.ok(now.confirmed);
  assert.deepStrictEqual(flat(now).filter((e) => e.cross).map((e) => e.entry_id), list.slice(0, 6));

  assert.strictEqual((await org.post(`/api/studio/rounds/${roundId}/finish`)).status, 409); // the other judge is not ready
  await ok(b.api.post(`/api/judge/${b.id}/dance/${d.id}/confirm`, { marks: set(six) }));
  const both = await Promise.all([1, 2].map(() => ok(org.post(`/api/studio/rounds/${roundId}/finish`))));
  assert.deepStrictEqual(both[0].results, both[1].results);
  assert.strictEqual(both[0].results.rows.filter((r) => r.recalled).length, 6);
  assert.strictEqual((await a.api.post(`${url}/marks`, { marks: set(six) })).status, 409); // closed
});

test('signing out works at once although sessions are remembered', async () => {
  const { panel: [a] } = await twins('skating', 3, 1, 'W');
  await floor(a);
  await a.api.post('/api/auth/logout');
  assert.strictEqual((await a.api.get(`/api/judge/${a.id}/active-round`)).status, 401);
});
