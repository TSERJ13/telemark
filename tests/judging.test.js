'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { testDb } = require('./helpers');
const { createRound, drawRound } = require('../src/core/draw');
const J = require('../src/core/judging');

/* build comp + category + N entries + a judge, then a round */
async function setup({ entries = 6, kind = 'final', recall = null, dances = ['W'] } = {}) {
  const db = await testDb();
  const compId = (await db.prepare('SELECT id FROM competition').get()).id;
  await db.prepare("INSERT INTO category (src_id,competition_id,name,dances) VALUES ('CAT',?,'Std','W')").run(compId);
  const catId = (await db.prepare('SELECT id FROM category').get()).id;
  for (let i = 1; i <= entries; i++)
    await db.prepare("INSERT INTO entry (src_id,competition_id,category_id,start_number,name1) VALUES (?,?,?,?,?)")
      .run('E' + i, compId, catId, i, 'Couple ' + i);
  await db.prepare("INSERT INTO official (src_id,competition_id,full_name,role,judge_letter) VALUES ('J1',?,'Judge A','judge','A')").run(compId);
  const judge = (await db.prepare('SELECT id FROM official').get()).id;

  await createRound(db, catId, { ordinal: 1, kind, dances, recallCount: recall, drawMode: 'fixed_heats' });
  const roundId = (await db.prepare('SELECT id FROM round WHERE category_id=?').get(catId)).id;
  await drawRound(db, roundId, { numHeats: 1 });
  const rdId = (await db.prepare('SELECT id FROM round_dance WHERE round_id=? ORDER BY dance_order').get(roundId)).id;
  return { db, judge, rdId, catId };
}

test('final: place is unique, swaps out duplicates', async () => {
  const { db, judge, rdId } = await setup({ entries: 6, kind: 'final' });
  const view = await J.getMarkingView(db, rdId, judge);
  const couples = Object.values(view.heats).flat();
  // give couple #1 place 1, couple #2 place 2 ... then reassign place 1 to #2
  await J.setPlace(db, rdId, judge, couples[0].entry_id, 1);
  await J.setPlace(db, rdId, judge, couples[1].entry_id, 2);
  await J.setPlace(db, rdId, judge, couples[1].entry_id, 1); // steal place 1
  const v2 = await J.getMarkingView(db, rdId, judge);
  const c = Object.values(v2.heats).flat();
  assert.strictEqual(c.find((x) => x.number === 2).place, 1);
  assert.strictEqual(c.find((x) => x.number === 1).place, null); // lost place 1
});

test('final: confirm requires a full valid permutation', async () => {
  const { db, judge, rdId } = await setup({ entries: 6, kind: 'final' });
  const couples = Object.values((await J.getMarkingView(db, rdId, judge)).heats).flat();
  // incomplete -> invalid
  await J.setPlace(db, rdId, judge, couples[0].entry_id, 1);
  let r = await J.confirmDance(db, rdId, judge);
  assert.strictEqual(r.ok, false);
  // full permutation 1..6
  for (const [i, c] of couples.entries()) await J.setPlace(db, rdId, judge, c.entry_id, i + 1);
  r = await J.confirmDance(db, rdId, judge);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.checksum.value, 'Σ21/21'); // 1+..+6 = 21
  assert.ok(r.checksum.valid);
});

test('final: locked after confirm, chairman can reopen', async () => {
  const { db, judge, rdId } = await setup({ entries: 6, kind: 'final' });
  const couples = Object.values((await J.getMarkingView(db, rdId, judge)).heats).flat();
  for (const [i, c] of couples.entries()) await J.setPlace(db, rdId, judge, c.entry_id, i + 1);
  await J.confirmDance(db, rdId, judge);
  // attempts to change are blocked
  const blocked = await J.setPlace(db, rdId, judge, couples[0].entry_id, 6);
  assert.strictEqual(blocked.ok, false);
  assert.strictEqual(blocked.reason, 'locked');
  // chairman reopens
  await J.reopenDance(db, rdId, judge);
  const ok = await J.setPlace(db, rdId, judge, couples[0].entry_id, 6);
  assert.strictEqual(ok.ok, true);
});

test('intermediate: crosses capped at recall target', async () => {
  const { db, judge, rdId } = await setup({ entries: 10, kind: 'intermediate', recall: 6 });
  const couples = Object.values((await J.getMarkingView(db, rdId, judge)).heats).flat();
  // mark 6 -> ok
  for (let i = 0; i < 6; i++) {
    const r = await J.setCross(db, rdId, judge, couples[i].entry_id, true);
    assert.strictEqual(r.ok, true);
  }
  // 7th -> blocked by limit
  const over = await J.setCross(db, rdId, judge, couples[6].entry_id, true);
  assert.strictEqual(over.ok, false);
  assert.strictEqual(over.reason, 'limit');
  // confirm valid at exactly target
  const r = await J.confirmDance(db, rdId, judge);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.checksum.value, '×6/6');
});

test('helpmark is independent of cross', async () => {
  const { db, judge, rdId } = await setup({ entries: 10, kind: 'intermediate', recall: 6 });
  const couples = Object.values((await J.getMarkingView(db, rdId, judge)).heats).flat();
  await J.setHelp(db, rdId, judge, couples[8].entry_id, 1);
  const v = await J.getMarkingView(db, rdId, judge);
  const c = Object.values(v.heats).flat().find((x) => x.entry_id === couples[8].entry_id);
  assert.strictEqual(c.help, 1);
  assert.strictEqual(c.cross, false); // help did not become a recall
});

test('judge can sign the checksum', async () => {
  const { db, judge, rdId } = await setup({ entries: 6, kind: 'final' });
  const couples = Object.values((await J.getMarkingView(db, rdId, judge)).heats).flat();
  for (const [i, c] of couples.entries()) await J.setPlace(db, rdId, judge, c.entry_id, i + 1);
  await J.confirmDance(db, rdId, judge);
  const s = await J.signChecksum(db, rdId, judge, 'sig-data');
  assert.strictEqual(s.ok, true);
  const v = await J.getMarkingView(db, rdId, judge);
  assert.strictEqual(v.signed, true);
});
