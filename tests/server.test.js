'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { emptyDb, startServer, as, organizer } = require('./helpers');

/** Plays a whole tournament through the API, the way the pages do. */
async function play({ couples, judges = 3, category = {} }) {
  const db = await emptyDb();
  const srv = await startServer(db);
  const org = await organizer(srv);
  const ok = async (p) => { const r = await p; assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
  await ok(org.post('/api/competitions', { name: 'Tbilisi Open', event_date: '2026-07-01' }));
  const catId = (await ok(org.post('/api/categories', { name: 'Adults Latin', dances: 'SB,CC', ...category }))).id;
  for (let i = 1; i <= couples; i++) await ok(org.post(`/api/categories/${catId}/entries`, { name1: `C${String(i).padStart(2, '0')}` }));
  const panel = [];
  for (let i = 1; i <= judges; i++) panel.push(await ok(org.post('/api/judges', { full_name: `Judge ${i}` })));
  assert.strictEqual((await org.post('/api/scrutineer/numbering')).status, 400); // structure not confirmed yet
  await ok(org.post(`/api/chairman/category/${catId}/confirm-structure`, {}));
  await ok(org.post('/api/scrutineer/numbering'));
  await ok(org.post(`/api/scrutineer/category/${catId}/init-round`, {}));

  assert.strictEqual((await org.post('/api/scrutineer/numbering')).status, 409); // numbers are fixed once a round is drawn

  const cat = async () => (await ok(org.get('/api/scrutineer/overview'))).categories[0];
  const lastRound = async () => (await cat()).rounds.at(-1);

  /** crossesFor(number, judgeIndex) -> true to recall. For finals couples are placed by number. */
  async function judgeRound(round, crossesFor) {
    for (const d of round.dances) {
      await ok(org.post(`/api/scrutineer/dance/${d.id}/open`));
      for (const [ji, j] of panel.entries()) {
        const url = `/api/judge/${j.id}/dance/${d.id}`;
        const view = await ok(org.get(url));
        const list = Object.values(view.heats).flat().sort((x, y) => x.number - y.number);
        for (const [i, c] of list.entries()) {
          if (round.kind === 'final') await ok(org.post(`${url}/place`, { entryId: c.entry_id, place: i + 1 }));
          else if (round.kind === 'grading') await ok(org.post(`${url}/score`, { entryId: c.entry_id, value: 1 + (i % 3) }));
          else if (crossesFor(c.number, ji)) assert.strictEqual((await ok(org.post(`${url}/cross`, { entryId: c.entry_id, value: 1 }))).ok, true);
        }
        const c = await ok(org.post(`${url}/confirm`));
        assert.strictEqual(c.ok, true, JSON.stringify(c));
      }
    }
    return ok(org.post(`/api/scrutineer/round/${round.id}/${['final', 'grading'].includes(round.kind) ? 'final' : 'recall'}`));
  }
  return { db, srv, org, ok, cat, catId, lastRound, judgeRound, panel };
}

test('18 couples: 1/4 final, 1/2 final, final, results', async () => {
  const t = await play({ couples: 18 });
  let round = await t.lastRound();
  assert.strictEqual(round.kind, 'quarterfinal');
  assert.strictEqual(round.recall_count, 12);
  assert.deepStrictEqual(round.dances.map((d) => d.dance_code), ['SB', 'CC']); // from the category, not its name
  await t.judgeRound(round, (n) => n <= 12);

  const next = await t.ok(t.org.post(`/api/scrutineer/round/${round.id}/next-round`));
  assert.strictEqual(next.recalledCount, 12);
  round = await t.lastRound();
  assert.strictEqual(round.kind, 'semifinal');
  await t.judgeRound(round, (n) => n <= 6);
  await t.ok(t.org.post(`/api/scrutineer/round/${round.id}/next-round`));

  round = await t.lastRound();
  assert.strictEqual(round.kind, 'final');
  const fin = await t.judgeRound(round);
  assert.deepStrictEqual(fin.final.map((r) => r.number), [1, 2, 3, 4, 5, 6]);
  assert.strictEqual((await t.cat()).status, 'finished');
  assert.strictEqual((await t.org.post(`/api/scrutineer/round/${round.id}/next-round`)).status, 400);
  // a closed round no longer takes marks
  const late = await t.org.post(`/api/judge/${t.panel[0].id}/dance/${round.dances[0].id}/place`, { entryId: 1, place: 1 });
  assert.strictEqual(late.status, 409);
  // an earlier round cannot be replaced once the next has marks
  const first = (await t.cat()).rounds[0];
  assert.strictEqual((await t.org.post(`/api/scrutineer/round/${first.id}/next-round`)).status, 409);
  await t.srv.close();
});

test('tie at the cut: redance fills the places still open, then the final', async () => {
  const t = await play({ couples: 8, judges: 2 });
  let round = await t.lastRound();
  assert.strictEqual(round.kind, 'semifinal');
  // both judges take 1-4; then judge 1 takes 5,6 and judge 2 takes 7,8 -> four tied for two places
  await t.judgeRound(round, (n, j) => n <= 4 || (j === 0 ? n <= 6 : n >= 7));
  await t.ok(t.org.post(`/api/chairman/round/${round.id}/redance`));
  const redance = await t.lastRound();
  assert.strictEqual(redance.kind, 'redance');
  assert.strictEqual(redance.recall_count, 2);
  await t.judgeRound(redance, (n) => n === 5 || n === 8);
  const next = await t.ok(t.org.post(`/api/scrutineer/round/${redance.id}/next-round`));
  assert.strictEqual(next.kind, 'Final');
  assert.strictEqual(next.recalledCount, 6);
  const fin = await t.judgeRound(await t.lastRound());
  assert.deepStrictEqual(fin.final.map((r) => r.number), [1, 2, 3, 4, 5, 8]);
  await t.srv.close();
});

test('festival grading: scores become grades', async () => {
  const t = await play({ couples: 3, category: { judging_system: 'grading', dances: ['W'] } });
  const round = await t.lastRound();
  assert.strictEqual(round.kind, 'grading');
  await t.judgeRound(round);
  const res = await t.ok(t.org.get(`/api/scrutineer/round/${round.id}/results`));
  assert.strictEqual(res.kind, 'grading');
  assert.deepStrictEqual(res.rows.map((r) => [r.number, r.grade]), [[3, 'I'], [2, 'II'], [1, 'III']]);
  await t.srv.close();
});

test('lock stops marks; clearing results keeps couples and numbers; export; delete', async () => {
  const t = await play({ couples: 6 });
  const round = await t.lastRound();
  const place = () => t.org.post(`/api/judge/${t.panel[0].id}/dance/${round.dances[0].id}/place`, { entryId: 1, place: 1 });
  await t.ok(t.org.post('/api/chairman/lock'));
  assert.strictEqual((await place()).status, 403);
  await t.ok(t.org.post('/api/chairman/unlock'));
  assert.strictEqual((await place()).status, 200);
  await t.judgeRound(round);

  const dump = await t.ok(t.org.get('/api/backup'));
  assert.ok(JSON.stringify(dump).includes('Tbilisi Open'));
  assert.ok(!JSON.stringify(dump).includes('chairman_pin_salt'));

  await t.ok(t.org.post(`/api/scrutineer/category/${t.catId}/reset-scrutiny`));
  const cat = await t.cat();
  assert.deepStrictEqual([cat.rounds.length, cat.status, cat.entries], [0, 'pending', 6]);
  const entries = await t.ok(t.org.get(`/api/categories/${t.catId}/entries`));
  assert.ok(entries.every((e) => e.start_number && e.final_place === null));

  const { id } = await t.ok(t.org.get('/api/competition'));
  await t.ok(t.org.delete(`/api/competition/${id}`));
  assert.strictEqual(await t.ok(t.org.get('/api/competition')), null);
  for (const table of ['category', 'entry', 'official', 'round', 'mark']) {
    assert.strictEqual((await t.db.prepare(`SELECT COUNT(*) n FROM ${table}`).get()).n, 0, table);
  }
  await t.srv.close();
});

test('bad input gets a clear answer, not a crash', async () => {
  const t = await play({ couples: 6 });
  const status = async (p) => (await p).status;
  assert.strictEqual(await status(t.org.post('/api/competitions', { name: '' })), 400);
  assert.strictEqual(await status(t.org.post('/api/competitions', { name: 'x', event_date: '2026-02-31' })), 400);
  assert.strictEqual(await status(t.org.post('/api/competitions', { name: 'x', event_date: 'soon' })), 400);
  assert.strictEqual(await status(t.org.post('/api/categories', { name: 'x', dances: 'nope' })), 400);
  assert.strictEqual(await status(t.org.post('/api/criteria/save', { items: [{ id: 'abc' }] })), 400);
  assert.strictEqual(await status(t.org.get('/api/categories/abc/entries')), 404);
  assert.strictEqual(await status(t.org.delete('/api/criteria/abc')), 400);
  const broken = await fetch(`${t.srv.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  assert.strictEqual(broken.status, 400);
  await t.srv.close();
});

test('points category: the semifinal is judged with crosses, the category status follows', async () => {
  const t = await play({ couples: 8, category: { judging_system: 'js3.0' } });
  const round = await t.lastRound();
  assert.strictEqual(round.kind, 'semifinal');
  assert.strictEqual((await t.cat()).status, 'running');
  await t.judgeRound(round, (n) => n <= 6); // confirming works without component scores
  await t.srv.close();
});

test('grading closes the category', async () => {
  const t = await play({ couples: 3, category: { judging_system: 'grading' } });
  await t.judgeRound(await t.lastRound());
  assert.strictEqual((await t.cat()).status, 'finished');
  await t.srv.close();
});

test('a couple added after the start gets the next number, others keep theirs', async () => {
  const t = await play({ couples: 4 });
  const late = (await t.ok(t.org.post('/api/categories', { name: 'Late', dances: 'W' }))).id;
  await t.ok(t.org.post(`/api/categories/${late}/entries`, { name1: 'Late One' }));
  await t.ok(t.org.post(`/api/chairman/category/${late}/confirm-structure`));
  await t.ok(t.org.post('/api/scrutineer/numbering'));
  const numbers = async (id) => (await t.ok(t.org.get(`/api/categories/${id}/entries`))).map((e) => e.start_number);
  assert.deepStrictEqual(await numbers(late), [5]);
  assert.deepStrictEqual(await numbers(t.catId), [1, 2, 3, 4]);
  await t.srv.close();
});

test('the sign-in QR is made here and only for staff', async () => {
  const t = await play({ couples: 2, judges: 1 });
  const url = `/api/judges/${t.panel[0].id}/qr`;
  assert.match((await t.ok(t.org.get(url))).src, /^data:image\/png/);
  assert.strictEqual((await t.srv.call('GET', url)).status, 401);
  await t.srv.close();
});
