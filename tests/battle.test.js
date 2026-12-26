'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { emptyDb, startServer, as, organizer } = require('./helpers');
const { pairUp, bracket } = require('../src/core/battle');
const P = require('../public/programme');

let db, srv, org;
before(async () => { db = await emptyDb(); srv = await startServer(db); org = await organizer(srv); });
after(() => srv.close());
const ok = async (p) => { const r = await p; assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
const state = () => ok(org.get('/api/studio'));
const names = (n) => Array.from({ length: n }, (_, i) => `B${i + 1}`);
const create = async (n, judges, extra = {}) => {
  await ok(org.post('/api/studio/tournaments', { name: 'Jam', judges, category: { name: 'Breaking', dances: ['BR'], judging_system: 'battle', participants: 'solo', dancers: names(n), ...extra } }));
  return (await state()).categories[0].id;
};
const cat = async () => (await state()).categories[0];

/** Judges point at whoever `pick(pair, judgeIndex)` returns. */
async function judge(pick) {
  const s = await state();
  for (const [n, j] of s.judges.entries()) {
    const me = await ok(srv.call('POST', '/api/judges/login', { code: j.passcode }));
    const api = as(srv, me.token);
    const [d] = (await ok(api.get(`/api/judge/${me.id}/active-round`))).dances;
    const url = `/api/judge/${me.id}/dance/${d.id}`;
    const view = await ok(api.get(url));
    if (view.battle) {
      assert.strictEqual((await ok(api.post(`${url}/confirm`))).ok, view.target === 0);
      for (const pair of Object.values(view.heats)) {
        assert.strictEqual(pair.length, 2);
        await ok(api.post(`${url}/cross`, { entryId: pair[0].entry_id, value: true }));
        await ok(api.post(`${url}/cross`, { entryId: pick(pair, n).entry_id, value: true })); // the second tap replaces the first
      }
    } else {
      for (const c of Object.values(view.heats).flat().filter((x) => x.number <= view.target)) await ok(api.post(`${url}/cross`, { entryId: c.entry_id, value: true }));
    }
    assert.strictEqual((await ok(api.post(`${url}/confirm`))).ok, true);
  }
}
const lower = ([a, b]) => (a.number < b.number ? a : b);
const higher = ([a, b]) => (a.number > b.number ? a : b);

/** Runs the category to the end; returns the kinds of its rounds and the results of the final. */
async function play(id, pick = lower) {
  await ok(org.post(`/api/studio/categories/${id}/start`));
  for (;;) {
    await judge(pick);
    const round = (await cat()).rounds.at(-1);
    await ok(org.post(`/api/studio/rounds/${round.id}/finish`));
    if (round.kind === 'final') break;
    await ok(org.post(`/api/studio/rounds/${round.id}/next`));
  }
  const c = await cat();
  return { kinds: c.rounds.map((r) => r.kind), last: await ok(org.get(`/api/scrutineer/round/${c.rounds.at(-1).id}/results`)), c };
}

test('the best are kept apart and get the free passes', () => {
  assert.deepStrictEqual(bracket(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  for (let n = 2; n <= 40; n++) {
    const heats = [...pairUp(Array.from({ length: n }, (_, i) => ({ id: i + 1 }))).values()];
    const size = 2 ** Math.ceil(Math.log2(n));
    assert.strictEqual(new Set(heats).size, size / 2, `${n}: every battle has someone`);
    assert.ok(heats.every((h) => heats.filter((x) => x === h).length <= 2));
  }
});

test('battles from 2 to 20 dancers end with everyone placed', async () => {
  const kinds = {
    2: ['final'], 3: ['semifinal', 'final'], 5: ['quarterfinal', 'semifinal', 'final'], 8: ['quarterfinal', 'semifinal', 'final'],
    20: ['qualification', 'r8', 'quarterfinal', 'semifinal', 'final'],
  };
  for (const [n, expected] of Object.entries(kinds)) {
    const { kinds: got, last, c } = await play(await create(+n, ['A', 'B', 'C']));
    assert.deepStrictEqual(got, expected, `${n} dancers`);
    assert.strictEqual(last.rows.length, +n);
    assert.strictEqual(last.rows[0].number, 1, 'number 1 wins every battle');
    assert.deepStrictEqual(last.rows.slice(0, Math.min(4, n)).map((r) => [r.place, !!r.tie]), [[1, false], [2, false], [3, false], [4, false]].slice(0, n));
    if (n === '8') assert.deepStrictEqual(last.rows.slice(4).map((r) => r.place), [5, 5, 5, 5]);
    assert.strictEqual(c.status, 'finished');
    for (const r of c.rounds) for (const kind of ['results', 'dropped']) assert.strictEqual((await org.get(`/print/${kind}/${r.id}`)).status, 200);
  }
});

test('the majority decides; with equal votes the first judge does', async () => {
  let { last } = await play(await create(2, ['A', 'B', 'C']), (pair, j) => (j === 0 ? lower(pair) : higher(pair)));
  assert.deepStrictEqual(last.rows.map((r) => r.number), [2, 1]);
  assert.deepStrictEqual(last.battles[0].sides.map((s) => s.votes).sort(), [1, 2]);
  ({ last } = await play(await create(2, ['A', 'B']), (pair, j) => (j === 0 ? higher(pair) : lower(pair))));
  assert.deepStrictEqual(last.rows.map((r) => r.number), [2, 1]);
});

test('a battle needs two dancers and one dance, and cannot be drawn again by hand', async () => {
  const id = await create(1, ['A']);
  assert.strictEqual((await org.post(`/api/studio/categories/${id}/start`)).body.error, 'error_battle_two');
  assert.strictEqual((await org.post('/api/studio/categories', { name: 'x', dances: ['W', 'CC'], judging_system: 'battle' })).body.error, 'error_battle_one_dance');
  const five = await create(5, ['A']);
  await ok(org.post(`/api/studio/categories/${five}/start`));
  const c = await cat();
  assert.strictEqual(c.battles.filter((b) => b.sides.length === 1).length, 3);
  await judge(lower);
  await ok(org.post(`/api/studio/rounds/${c.rounds[0].id}/finish`));
  assert.strictEqual((await org.post(`/api/chairman/round/${c.rounds[0].id}/make-final`)).body.error, 'error_battle_draw');
});

test('whoever leaves between rounds gives the opponent a free pass', async () => {
  const id = await create(4, ['A']);
  await ok(org.post(`/api/studio/categories/${id}/start`));
  await judge(lower);
  const c = await cat();
  await ok(org.post(`/api/studio/rounds/${c.rounds[0].id}/finish`));
  await db.prepare("UPDATE entry SET status='withdrawn' WHERE start_number=1 AND category_id=?").run(id);
  await ok(org.post(`/api/studio/rounds/${c.rounds[0].id}/next`));
  await judge(lower);
  const final = (await cat()).rounds.at(-1);
  await ok(org.post(`/api/studio/rounds/${final.id}/finish`));
  const { rows } = await ok(org.get(`/api/scrutineer/round/${final.id}/results`));
  assert.strictEqual(rows.length, 4);
  assert.notStrictEqual(rows[0].number, 1);
});

test('a few answers make all the categories, for any dance', async () => {
  const list = P.combine({ styles: ['BR', P.ownDance('Krump')], who: ['solo', 'group'], styleGroups: ['kids', ''], own: { min_age: 8, max_age: 10 }, system: 'battle', sets: [['W', 'CC']], groups: ['jun1'] });
  assert.deepStrictEqual(list.slice(0, 5).map((c) => [c.name, c.judging_system]), [['Solo 2-Dance Junior 1', 'skating'], ['Solo 2-Dance 8–10', 'skating'],
    ['Breaking 1 vs 1 Kids', 'battle'], ['Breaking 1 vs 1', 'battle'], ['Breaking 1 vs 1 8–10', 'battle']]);
  await ok(org.post('/api/studio/tournaments', { name: 'Mix', judges: [], categories: list }));
  const s = await state();
  assert.strictEqual(s.categories.length, list.length);
  assert.ok(s.categories.some((c) => c.dances[0] === '~Krump' && c.participants === 'group'));
  assert.match((await org.get('/print/programme')).body, /Krump/);
  for (const bad of ['<b>', 'a,b', '"x"', '']) assert.strictEqual(P.ownDance(bad), null);
  assert.strictEqual(P.ownDance('hip-hop'), 'HH');
  assert.strictEqual((await org.post('/api/studio/categories', { name: 'x', dances: ['~<img>'] })).status, 400);
});

test('a crew registers by the link with its name only', async () => {
  await ok(org.post('/api/studio/tournaments', { name: 'Crews', categories: [
    { name: 'Crews 16+', dances: ['BR'], judging_system: 'battle', participants: 'group', age_group: 'plus16' },
    { name: 'Solo', dances: ['BR'], judging_system: 'battle', participants: 'solo' }] }));
  await ok(org.post('/api/studio/registration/open'));
  const s = await state();
  const [crews, solo] = s.categories.map((c) => c.id);
  const send = (body) => srv.call('POST', `/api/register/${s.competition.public_slug}`, { consent: true, studio: 'S', categoryIds: [crews], kind: 'group', ...body });
  assert.strictEqual((await send({})).body.error, 'error_rg_team');
  assert.strictEqual((await send({ team: 'Floor & Fire', categoryIds: [solo] })).body.error, 'error_rg_type');
  await ok(send({ team: 'Floor & Fire', members: 'Ana, Gio' }));
  assert.strictEqual((await send({ team: 'Floor & Fire' })).body.error, 'error_rg_twice');
  const [d] = (await state()).categories[0].dancers;
  assert.deepStrictEqual([d.name1, d.name2, d.answers.members], ['Floor & Fire', null, 'Ana, Gio']);
  await ok(org.post(`/api/studio/categories/${crews}/dancers`, { dancers: 'Rock & Roll' }));
  assert.strictEqual((await state()).categories[0].dancers.length, 2);
});
