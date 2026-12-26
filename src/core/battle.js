'use strict';

/**
 * Battles: two dance against each other, every judge points at the winner, the
 * winner goes on. Up to 16 start in battles at once; from 17 on everyone first
 * dances in a selection round, where judges choose the 16 who go on.
 *
 * A heat is a battle. A heat with one dancer is a free pass: when their number is
 * not 2, 4, 8 ..., some start one round later. The winners of battles 1 and 2 meet
 * in battle 1 of the next round, and so on. The final round has two battles: 1 is
 * the final, 2 is for the third place.
 *
 * The vote is `mark.cross_mark`. With an even number of judges the votes can be
 * equal; then the vote of the first judge (letter A) decides.
 */

const crypto = require('node:crypto');
const { audit } = require('../db');
const { UserError } = require('./errors');
const { BATTLE_FROM_SELECTION, battleRound } = require('../../public/programme');

const isBattle = (cat, kind) => cat.judging_system === 'battle' && kind !== 'qualification';

/** [1,2] -> [1,4,3,2]...: the best are kept apart and get the free passes. */
function bracket(size) {
  let order = [1];
  while (order.length < size) order = order.flatMap((x) => [x, order.length * 2 + 1 - x]);
  return order;
}
/** Entries, best first -> Map(entryId -> battle number). */
function pairUp(entries) {
  const size = 2 ** Math.ceil(Math.log2(Math.max(2, entries.length)));
  const heats = new Map();
  bracket(size).forEach((seed, i) => { if (entries[seed - 1]) heats.set(entries[seed - 1].id, Math.floor(i / 2) + 1); });
  return heats;
}
function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

const PRESENT = "e.status NOT IN ('withdrawn','disqualified')";

/** The first round of a category: { kind, recallCount, heats }; no heats for a selection round. */
async function firstRound(db, categoryId) {
  const entries = await db.prepare(`SELECT e.id FROM entry e WHERE e.category_id=? AND ${PRESENT}`).all(categoryId);
  if (entries.length < 2) throw new UserError('error_battle_two');
  const kind = battleRound(entries.length);
  return kind === 'qualification' ? { kind, recallCount: BATTLE_FROM_SELECTION } : { kind, recallCount: null, heats: pairUp(shuffled(entries)) };
}

/** The round after a closed one: the same shape as firstRound. */
async function nextRound(db, prev) {
  if (prev.kind === 'qualification') {
    const chosen = await db.prepare(
      `SELECT e.id, rr.crosses FROM recall_result rr JOIN entry e ON e.id=rr.entry_id WHERE rr.round_id=? AND rr.recalled=1 AND ${PRESENT}`).all(prev.id);
    if (chosen.length < 2) throw new UserError('error_battle_two');
    // the draw decides between those with the same number of votes
    const seeds = shuffled(chosen).sort((a, b) => b.crosses - a.crosses);
    return { kind: battleRound(seeds.length, true), recallCount: null, heats: pairUp(seeds) };
  }
  const rows = await db.prepare(
    `SELECT e.id, he.heat_number, rr.recalled FROM recall_result rr JOIN entry e ON e.id=rr.entry_id
     JOIN round_dance rd ON rd.round_id=rr.round_id JOIN heat_entry he ON he.round_dance_id=rd.id AND he.entry_id=e.id
     WHERE rr.round_id=? AND ${PRESENT} ORDER BY he.heat_number`).all(prev.id);
  const { num_heats: battles } = prev;
  const heats = new Map();
  for (const r of rows) {
    if (r.recalled) heats.set(r.id, Math.ceil(r.heat_number / 2));
    else if (battles === 2) heats.set(r.id, 2); // lost the semifinal: dances for the third place
  }
  if (!heats.size) throw new UserError('No recalled entries.');
  return { kind: battleRound(battles, true), recallCount: null, heats, battles: battles === 2 ? 2 : battles / 2 };
}

/** Battles of a round: [{ heat, sides: [{ id, number, name1, name2, votes, won }] }]; votes only once it is counted. */
async function battlesOf(db, roundId) {
  const rows = await db.prepare(
    `SELECT he.heat_number AS heat, e.id, e.start_number AS number, e.name1, e.name2, rr.crosses AS votes, rr.recalled AS won
     FROM round_dance rd JOIN heat_entry he ON he.round_dance_id=rd.id JOIN entry e ON e.id=he.entry_id
     LEFT JOIN recall_result rr ON rr.round_id=rd.round_id AND rr.entry_id=e.id
     WHERE rd.round_id=? ORDER BY he.heat_number, he.order_index, e.start_number`).all(roundId);
  const heats = new Map();
  for (const { heat, ...side } of rows) heats.set(heat, [...(heats.get(heat) || []), { ...side, won: !!side.won }]);
  return [...heats].map(([heat, sides]) => ({ heat, sides }));
}

/** Everyone's place once the final is danced: 1-4, then by the round they left in. */
async function placings(db, categoryId, finalId) {
  const places = [];
  const seen = new Set();
  const add = (ids) => {
    const fresh = ids.filter((id) => !seen.has(id));
    const place = seen.size + 1;
    for (const id of fresh) { seen.add(id); places.push({ id, place, tie: fresh.length > 1 }); }
  };
  for (const { sides } of await battlesOf(db, finalId)) {
    add(sides.filter((s) => s.won).map((s) => s.id));
    add(sides.filter((s) => !s.won).map((s) => s.id));
  }
  const earlier = await db.prepare(
    `SELECT rr.entry_id AS id, rr.crosses, r.id AS round, r.kind FROM round r JOIN recall_result rr ON rr.round_id=r.id
     WHERE r.category_id=? AND r.id<>? ORDER BY r.ordinal DESC, rr.crosses DESC`).all(categoryId, finalId);
  for (const round of [...new Set(earlier.map((r) => r.round))]) {
    const rows = earlier.filter((r) => r.round === round);
    if (rows[0].kind !== 'qualification') add(rows.map((r) => r.id));
    else for (const crosses of new Set(rows.map((r) => r.crosses))) add(rows.filter((r) => r.crosses === crosses).map((r) => r.id));
  }
  return places;
}

/** Count the votes of a round; the final also gives the places. */
async function compute(db, round, judges, marks) {
  const [dance] = await db.prepare('SELECT id FROM round_dance WHERE round_id=?').all(round.id);
  const battles = await battlesOf(db, round.id);
  await db.tx(async () => {
    await db.prepare('DELETE FROM recall_result WHERE round_id=?').run(round.id);
    for (const { sides } of battles) {
      const votes = sides.map((s) => judges.filter((j) => marks.get(dance.id, j.id, s.id)?.cross_mark).length);
      const first = judges.map((j) => sides.findIndex((s) => marks.get(dance.id, j.id, s.id)?.cross_mark)).find((i) => i >= 0);
      const winner = sides.length === 1 ? 0 : votes[0] === votes[1] ? first : votes[0] > votes[1] ? 0 : 1;
      if (winner === undefined) throw new UserError('Some judges have not finished yet', 409);
      for (const [i, s] of sides.entries()) {
        await db.prepare('INSERT INTO recall_result (round_id, entry_id, crosses, recalled, borderline_tie) VALUES (?,?,?,?,0)')
          .run(round.id, s.id, votes[i], i === winner ? 1 : 0);
      }
    }
    await db.prepare("UPDATE round SET status='closed' WHERE id=?").run(round.id);
    if (round.kind === 'final') {
      await db.prepare('DELETE FROM category_placing WHERE category_id=?').run(round.category_id);
      for (const p of await placings(db, round.category_id, round.id)) {
        await db.prepare('INSERT INTO category_placing (category_id, entry_id, place, tie) VALUES (?,?,?,?)').run(round.category_id, p.id, p.place, p.tie ? 1 : 0);
        await db.prepare('UPDATE entry SET final_place=? WHERE id=?').run(p.place, p.id);
      }
      await db.prepare("UPDATE category SET status='finished' WHERE id=?").run(round.category_id);
    }
    await audit(db, 'system', 'round.battle', { roundId: round.id, battles: battles.length });
  });
  return { battles: await battlesOf(db, round.id) };
}

module.exports = { isBattle, bracket, pairUp, firstRound, nextRound, battlesOf, compute };
