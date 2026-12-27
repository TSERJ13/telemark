'use strict';

/**
 * Start-number generation.
 * Continuous across categories ordered by (session_number, category_order, name).
 * If session_number is passed, only numbers for that session's categories are generated.
 * With onlyMissing, existing numbers stay and new couples continue from the highest one.
 */

const { audit, getActiveCompetition } = require('../db');
const { UserError } = require('./errors');

const ORDERS = {
  studio: 'ORDER BY lower(studio_name), lower(name1), id',
  name:   'ORDER BY lower(name1), id',
  entry:  'ORDER BY id',
};

async function generateStartNumbers(db, opts = {}) {
  const startFrom   = opts.startFrom ?? 1;
  const orderSql    = ORDERS[opts.order] || ORDERS.studio;
  const sessionNum  = opts.session_number != null ? opts.session_number : null;

  const comp = await getActiveCompetition(db);
  if (!comp) throw new UserError('No tournament is open');

  // Determine starting counter: if numbering a specific session, continue from
  // the highest existing number across the whole competition.
  let counter = startFrom;
  if (sessionNum != null || opts.onlyMissing) {
    const maxNum = (await db.prepare('SELECT MAX(start_number) n FROM entry WHERE competition_id=?').get(comp.id)).n;
    if (maxNum != null) counter = maxNum + 1;
  }

  const catQuery = sessionNum != null
    ? `SELECT id, name FROM category WHERE competition_id=? AND session_number=?
       AND chairman_confirmed=1
       ORDER BY category_order ASC, lower(name) ASC`
    : `SELECT id, name FROM category WHERE competition_id=?
       AND chairman_confirmed=1
       ORDER BY session_number ASC, category_order ASC, lower(name) ASC`;

  const categories = sessionNum != null
    ? await db.prepare(catQuery).all(comp.id, sessionNum)
    : await db.prepare(catQuery).all(comp.id);

  if (!categories.length) return { startFrom: counter, lastNumber: counter - 1, categories: [] };

  const selectEntries = db.prepare(
    `SELECT id FROM entry WHERE category_id=? AND status != 'withdrawn'
     ${opts.onlyMissing ? 'AND start_number IS NULL' : ''} ${orderSql}`
  );
  const setNumbers = db.prepare(
    `UPDATE entry e SET start_number=v.n FROM unnest(?::bigint[], ?::int[]) v(id, n) WHERE e.id=v.id`);

  const summary = [];
  await db.tx(async () => {
    for (const cat of categories) {
      const entries = await selectEntries.all(cat.id);
      if (!entries.length) {
        summary.push({ name: cat.name, from: null, to: null, count: 0 });
        continue;
      }
      const from = counter;
      await setNumbers.run(entries.map((e) => e.id), entries.map(() => counter++));
      summary.push({ name: cat.name, from, to: counter - 1, count: entries.length });
    }
    await audit(db, 'system', 'numbering.generate', {
      startFrom, sessionNum,
      lastNumber: counter - 1, order: opts.order || 'studio',
    });
  });

  return { startFrom, lastNumber: counter - 1, categories: summary };
}

module.exports = { generateStartNumbers };
