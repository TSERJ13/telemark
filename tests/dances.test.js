'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { testDb } = require('./helpers');

const ownerOf = async (db) => (await db.prepare('SELECT id FROM organizer').get()).id;
const { createRound } = require('../src/core/draw');

const { pullCompetition } = require('../src/sync/pull');

// Fake supabase that returns categories with explicit `dances` (dancesport codes)
function fakeSupabase(cats) {
  return {
    tournament: async () => [{ id: 'T1', name: 'Test Cup', event_date: '2026-06-09' }],
    categories: async () => cats,
    judges: async () => [
      { id: 'J1', full_name: 'Judge A', role: 'judge' },
      { id: 'J2', full_name: 'Judge B', role: 'judge' },
      { id: 'CH', full_name: 'Chair', role: 'chairman' },
    ],
    registrations: async () => {
      // 8 couples in each category so the first round is a 1/2 Final
      const regs = [];
      for (const c of cats) {
        for (let i = 1; i <= 8; i++) {
          regs.push({ id: `${c.id}-E${i}`, category_id: c.id, athlete1_id: `${c.id}-A${i}`, studio_id: null });
        }
      }
      return regs;
    },
    athletes: async (ids) => ids.map((id) => ({ id, first_name: 'X', last_name: id })),
    studios: async () => [],
  };
}

test('sync stores dances column from dancesport', async () => {
  const db = await testDb();
  const cats = [
    { id: 'C1', category_name: 'N4 Mixed', allowed_classes: 'N4', dances: 'SW,Q,CH,J', category_order: 0 },
    { id: 'C2', category_name: 'C Standard', allowed_classes: 'C', dances: 'SW,T,VW,SF,Q', category_order: 1 },
  ];
  await pullCompetition(db, fakeSupabase(cats), 'T1', await ownerOf(db));
  const c1 = await db.prepare("SELECT dances FROM category WHERE src_id='C1'").get();
  const c2 = await db.prepare("SELECT dances FROM category WHERE src_id='C2'").get();
  assert.strictEqual(c1.dances, 'SW,Q,CH,J');
  assert.strictEqual(c2.dances, 'SW,T,VW,SF,Q');
});

test('competition is unlocked after sync (default behaviour)', async () => {
  const db = await testDb();
  await pullCompetition(db, fakeSupabase([
    { id: 'C1', category_name: 'N4', dances: 'SW,CH', category_order: 0 },
  ]), 'T1', await ownerOf(db));
  const comp = await db.prepare("SELECT is_locked FROM competition WHERE src_id='T1'").get();
  assert.strictEqual(comp.is_locked, 0);
});

const { parseDances: mapDances } = require('../src/core/tournament');

test('N4 mixed (SW,Q,CH,J) maps to 4 telemark dances W,Q,CC,JI', async () => {
  assert.deepStrictEqual(mapDances('SW,Q,CH,J'), ['W','Q','CC','JI']);
});

test('C standard (SW,T,VW,SF,Q) maps to W,T,VW,F,Q', async () => {
  assert.deepStrictEqual(mapDances('SW,T,VW,SF,Q'), ['W','T','VW','F','Q']);
});

test('10-dance C class maps to all ten telemark codes', async () => {
  assert.deepStrictEqual(
    mapDances('SW,T,VW,SF,Q,S,CH,R,PD,J'),
    ['W','T','VW','F','Q','SB','CC','RU','PD','JI']
  );
});

test('round created with mapped dances has one round_dance per dance, in order', async () => {
  const db = await testDb();
  const compId = (await db.prepare('SELECT id FROM competition').get()).id;
  await db.prepare("INSERT INTO category (src_id,competition_id,name,dances) VALUES ('CAT',?,'N4 Mixed','SW,Q,CH,J')").run(compId);
  const catId = (await db.prepare('SELECT id FROM category').get()).id;

  const dances = mapDances('SW,Q,CH,J');
  await createRound(db, catId, { ordinal: 1, kind: 'final', dances, recallCount: null, drawMode: 'fixed_heats' });
  const roundId = (await db.prepare('SELECT id FROM round WHERE category_id=?').get(catId)).id;
  const rows = await db.prepare('SELECT dance_code FROM round_dance WHERE round_id=? ORDER BY dance_order').all(roundId);
  assert.deepStrictEqual(rows.map(r => r.dance_code), ['W','Q','CC','JI']);
});

test('roundLabel uses fraction style (1/2 Final not Semifinal)', async () => {
  const { roundLabel } = require('../src/db');
  assert.strictEqual(roundLabel('semifinal'), '1/2 Final');
  assert.strictEqual(roundLabel('quarterfinal'), '1/4 Final');
  assert.strictEqual(roundLabel('r8'), '1/8 Final');
  assert.strictEqual(roundLabel('final'), 'Final');
});

test('round ladder never repeats a kind (18 couples)', async () => {
  const { firstRoundKind, nextRoundKind } = require('../src/db');
  let cur = firstRoundKind(18, 6);
  const kinds = [cur.kind];
  let guard = 0;
  while (cur.kind !== 'final' && guard++ < 10) {
    cur = nextRoundKind(cur.kind, cur.recallCount, 6);
    kinds.push(cur.kind);
  }
  assert.deepStrictEqual(kinds, ['quarterfinal', 'semifinal', 'final']);
});

test('borderline recall does NOT repeat the round (1/4 recalls 13-15 -> 1/2)', async () => {
  const { nextRoundKind } = require('../src/db');
  assert.strictEqual(nextRoundKind('quarterfinal', 15, 6).kind, 'semifinal');
  assert.strictEqual(nextRoundKind('quarterfinal', 13, 6).kind, 'semifinal');
  assert.strictEqual(nextRoundKind('quarterfinal', 12, 6).kind, 'semifinal');
});

test('semifinal always goes to final, never another semifinal', async () => {
  const { nextRoundKind } = require('../src/db');
  assert.strictEqual(nextRoundKind('semifinal', 6, 6).kind, 'final');
  assert.strictEqual(nextRoundKind('semifinal', 8, 6).kind, 'final');
});

test('larger field descends without repeats (50 couples)', async () => {
  const { firstRoundKind, nextRoundKind } = require('../src/db');
  let cur = firstRoundKind(50, 6);
  const kinds = [cur.kind];
  let guard = 0;
  while (cur.kind !== 'final' && guard++ < 10) {
    cur = nextRoundKind(cur.kind, cur.recallCount, 6);
    kinds.push(cur.kind);
  }
  // no kind appears twice
  assert.strictEqual(new Set(kinds).size, kinds.length);
  assert.strictEqual(kinds[kinds.length - 1], 'final');
});
