'use strict';

/** Judge letters (A, B, C...) and tablet PINs. */

const crypto = require('node:crypto');
const { UserError } = require('./errors');

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

async function freeLetter(db) {
  const rows = await db.prepare(
    'SELECT judge_letter FROM official WHERE competition_id=? AND judge_letter IS NOT NULL'
  ).all(db.competitionId);
  const used = new Set(rows.map((r) => r.judge_letter));
  return LETTERS.find((l) => !used.has(l)) || null;
}

/** Give judges A, B, C... in the order they were added. */
const resequenceLetters = (db) => db.prepare(
  `UPDATE official o SET judge_letter = CASE WHEN s.n <= 26 THEN chr((64 + s.n)::int) END
   FROM (SELECT id, row_number() OVER (ORDER BY id) n FROM official
         WHERE role='judge' AND competition_id=?) s
   WHERE o.id = s.id`
).run(db.competitionId);

/** A 4-digit PIN nobody else in this tournament has. */
async function freePin(db) {
  const rows = await db.prepare('SELECT pin FROM official WHERE competition_id=? AND pin IS NOT NULL').all(db.competitionId);
  const used = new Set(rows.map((r) => r.pin));
  if (used.size > 5000) throw new UserError('Too many officials in this tournament');
  let pin;
  do { pin = String(crypto.randomInt(1000, 10000)); } while (used.has(pin));
  return pin;
}

/** Imported officials arrive without a PIN; give them one. */
async function fillMissingPins(db) {
  const rows = await db.prepare('SELECT id FROM official WHERE competition_id=? AND pin IS NULL').all(db.competitionId);
  for (const r of rows) await db.prepare('UPDATE official SET pin=? WHERE id=?').run(await freePin(db), r.id);
}

module.exports = { freeLetter, resequenceLetters, freePin, fillMissingPins };
