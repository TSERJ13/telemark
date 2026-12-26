'use strict';

/**
 * Judge letters (A, B, C...) and sign-in codes (column `pin`).
 *
 * The whole code is six digits, unique in all tournaments; it is inside the QR
 * code and the link. On a tablet a judge types less: the tournament's code once,
 * then their own name and the last four digits. Those four count only within
 * the tournament and for that name, so they cannot open another one.
 */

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

/** A 6-digit sign-in code no official of any tournament has. */
async function freePin(db) {
  for (let i = 0; i < 50; i++) {
    const pin = String(crypto.randomInt(100000, 1000000));
    if (!(await db.prepare('SELECT 1 FROM official WHERE pin=?').get(pin))) return pin;
  }
  throw new UserError('No free judge code, try again', 503);
}

/** Imported officials arrive without a PIN; give them one. */
async function fillMissingPins(db) {
  const rows = await db.prepare('SELECT id FROM official WHERE competition_id=? AND pin IS NULL').all(db.competitionId);
  for (const r of rows) await db.prepare('UPDATE official SET pin=? WHERE id=?').run(await freePin(db), r.id);
}

const shortPin = (pin) => (pin ? pin.slice(-4) : null);

module.exports = { shortPin, freeLetter, resequenceLetters, freePin, fillMissingPins };
