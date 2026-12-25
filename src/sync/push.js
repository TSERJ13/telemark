'use strict';

/**
 * Push computed placings back to dancesport.ge (tournament_registrations.result_place),
 * so results appear on the public site. entry.src_id == registration id.
 */

const { audit, getActiveCompetition } = require('../db');

async function pushResults(db, supabase) {
  const comp = await getActiveCompetition(db);
  if (!comp) return { ok: 0, fail: 0, errors: [] };

  const rows = await db.prepare(
    `SELECT p.id AS pid, p.place, e.src_id
     FROM category_placing p JOIN entry e ON e.id = p.entry_id
     WHERE e.src_id IS NOT NULL AND e.competition_id = ?`
  ).all(comp.id);

  let ok = 0, fail = 0;
  const errors = [];
  const markPushed = db.prepare("UPDATE category_placing SET pushed_at=now() WHERE id=?");

  for (const r of rows) {
    try {
      await supabase.pushResult(r.src_id, r.place);
      await markPushed.run(r.pid);
      ok++;
    } catch (e) {
      fail++;
      errors.push({ src_id: r.src_id, error: e.message });
    }
  }
  await audit(db, 'system', 'sync.push_results', { ok, fail });
  return { ok, fail, errors };
}

module.exports = { pushResults };
