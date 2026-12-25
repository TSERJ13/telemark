'use strict';

/**
 * Tournament export: every row of one tournament as JSON, so the organizer can
 * keep a copy. Secrets (PINs, sessions, signatures) are left out.
 * Backups of the whole database are made by the hosting provider.
 */

const { getActiveCompetition } = require('../db');

const BY_CATEGORY = 'category_id IN (SELECT id FROM category WHERE competition_id=?)';
const BY_ROUND = `round_id IN (SELECT id FROM round WHERE ${BY_CATEGORY})`;
const BY_DANCE = `round_dance_id IN (SELECT id FROM round_dance WHERE ${BY_ROUND})`;

const TABLES = {
  category: 'competition_id=?',
  official: 'competition_id=?',
  entry: 'competition_id=?',
  registration: 'competition_id=?',
  category_judge: BY_CATEGORY,
  round: BY_CATEGORY,
  round_dance: BY_ROUND,
  heat_entry: BY_DANCE,
  mark: BY_DANCE,
  checksum: BY_DANCE,
  recall_result: BY_ROUND,
  category_placing: BY_CATEGORY,
  criteria: 'competition_id=?',
  criteria_mark: BY_CATEGORY,
  audit_log: 'competition_id=?',
};
const HIDDEN = ['pin', 'signature_blob', 'chairman_pin_hash', 'chairman_pin_salt', 'join_code'];

const withoutSecrets = (row) => {
  for (const key of HIDDEN) delete row[key];
  return row;
};

async function exportCompetition(db) {
  const competition = await getActiveCompetition(db);
  if (!competition) return null;
  const out = { format: 'telemark-1', exportedAt: new Date().toISOString(), competition: withoutSecrets(competition) };
  await db.tx(async () => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'); // one consistent moment
    for (const [table, where] of Object.entries(TABLES)) {
      out[table] = (await db.prepare(`SELECT * FROM ${table} WHERE ${where}`).all(competition.id)).map(withoutSecrets);
    }
  });
  return out;
}

module.exports = { exportCompetition };
