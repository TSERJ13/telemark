'use strict';

/**
 * Pull a competition from dancesport.ge into the local telemark DB.
 * Uses UPSERT (ON CONFLICT ... DO UPDATE) throughout so local IDs
 * (category.id, entry.id, official.id) are NEVER changed on re-sync.
 * This prevents the "Category not found" bug when the browser still
 * holds the old ID.
 *
 * Scrutiny data (rounds, marks, placings) is never touched here.
 */

const { audit } = require('../db');
const { UserError } = require('../core/errors');
const { createCompetition } = require('../core/tournament');
const { fillMissingPins } = require('../core/officials');

const latin = (f, l) => [f, l].filter(Boolean).join(' ').trim() || null;
const geo   = (f, l) => [f, l].filter(Boolean).join(' ').trim() || null;

async function upsertCompetition(db, organizerId, t) {
  const existing = await db.prepare('SELECT id FROM competition WHERE organizer_id=? AND src_id=?').get(organizerId, String(t.id));
  const { id } = existing || await createCompetition(db, organizerId, { ...t, src_id: String(t.id) });
  await db.prepare(
    'UPDATE competition SET name=?, event_date=?, location=?, organizer_names=?, synced_at=now() WHERE id=?'
  ).run(t.name, t.event_date ?? null, t.location ?? null, t.organizer_names ?? null, id);
  return id;
}

async function upsertCategory(db, compId, c) {
  await db.prepare(
    `INSERT INTO category
       (src_id, competition_id, name, allowed_classes, dances,
        min_age, max_age, session_number, session_time, category_order, entry_fee, synced_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?, now())
     ON CONFLICT(competition_id, src_id) DO UPDATE SET
       name=excluded.name, allowed_classes=excluded.allowed_classes,
       dances=excluded.dances,
       min_age=excluded.min_age, max_age=excluded.max_age,
       session_number=excluded.session_number, session_time=excluded.session_time,
       category_order=excluded.category_order, entry_fee=excluded.entry_fee,
       synced_at=now()`
  ).run(
    c.id, compId, c.category_name, c.allowed_classes ?? '', c.dances ?? '',
    c.min_age ?? 0, c.max_age ?? 99, c.session_number ?? 0,
    c.session_time ?? '', c.category_order ?? 0, c.entry_fee ?? 0
  );
  return (await db.prepare('SELECT id FROM category WHERE competition_id=? AND src_id=?').get(compId, c.id)).id;
}

async function upsertOfficial(db, compId, j, letter) {
  await db.prepare(
    `INSERT INTO official (src_id, competition_id, full_name, role, judge_letter, synced_at)
     VALUES (?,?,?,?,?, now())
     ON CONFLICT(competition_id, src_id) DO UPDATE SET
       full_name=excluded.full_name, role=excluded.role,
       judge_letter=excluded.judge_letter, synced_at=now()`
  ).run(j.id, compId, j.full_name, j.role ?? 'judge', letter);
}

async function upsertEntry(db, compId, catLocalId, r, athletes, studios) {
  const a1 = athletes.get(r.athlete1_id);
  const a2 = r.athlete2_id ? athletes.get(r.athlete2_id) : null;

  const name1    = a1 ? latin(a1.first_name, a1.last_name) : '(unknown)';
  const name1_ka = a1 ? geo(a1.first_name_ka, a1.last_name_ka) : null;

  let name2 = null, name2_ka = null;
  if (a2) {
    name2    = latin(a2.first_name, a2.last_name);
    name2_ka = geo(a2.first_name_ka, a2.last_name_ka);
  } else if (a1 && a1.is_couple && a1.partner_first_name) {
    name2    = latin(a1.partner_first_name, a1.partner_last_name);
    name2_ka = geo(a1.partner_first_name_ka, a1.partner_last_name_ka);
  }

  const studio = r.studio_id ? studios.get(r.studio_id) : null;

  await db.prepare(
    `INSERT INTO entry
       (src_id, competition_id, category_id, athlete1_src_id, name1, name1_ka,
        athlete2_src_id, name2, name2_ka, studio_src_id, studio_name, final_place, synced_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?, now())
     ON CONFLICT(competition_id, src_id) DO UPDATE SET
       category_id=excluded.category_id,
       name1=excluded.name1, name1_ka=excluded.name1_ka,
       name2=excluded.name2, name2_ka=excluded.name2_ka,
       studio_name=excluded.studio_name,
       synced_at=now()`
  ).run(
    r.id, compId, catLocalId, r.athlete1_id ?? null, name1, name1_ka,
    r.athlete2_id ?? null, name2, name2_ka,
    r.studio_id ?? null, studio ? studio.studio_name : null, r.result_place ?? null
  );
}

async function pullCompetition(db, supabase, srcId, organizerId) {
  // 1. Fetch all data remotely (async, read-only)
  const [tournamentRows, categories, judges, registrations] = await Promise.all([
    supabase.tournament(srcId),
    supabase.categories(srcId),
    supabase.judges(srcId),
    supabase.registrations(srcId),
  ]);
  const tournament = Array.isArray(tournamentRows) ? tournamentRows[0] : tournamentRows;
  if (!tournament) throw new UserError('Tournament not found on dancesport.ge', 404);

  const athleteIds = [...new Set(registrations.flatMap(r => [r.athlete1_id, r.athlete2_id]).filter(Boolean))];
  const studioIds  = [...new Set(registrations.map(r => r.studio_id).filter(Boolean))];
  const [athleteRows, studioRows] = await Promise.all([
    supabase.athletes(athleteIds),
    supabase.studios(studioIds),
  ]);
  const athletes = new Map(athleteRows.map(a => [a.id, a]));
  const studios  = new Map(studioRows.map(s => [s.id, s]));

  // 2. Write everything in one transaction — UPSERT only, no DELETE
  const competitionId = await db.tx(async () => {
    const compId = await upsertCompetition(db, organizerId, tournament);
    const bound = db.forCompetition(compId);

    const catLocal = new Map();
    for (const c of categories) {
      catLocal.set(c.id, await upsertCategory(db, compId, c));
    }

    // Assign letters A,B,C... to judges in fetch order, preserving existing ones
    const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const usedLetters = new Set(
      (await db.prepare("SELECT judge_letter FROM official WHERE competition_id=? AND judge_letter IS NOT NULL").all(compId)).map(r => r.judge_letter)
    );
    let li = 0;
    for (const j of judges) {
      const isJudge = (j.role ?? 'judge') === 'judge';
      // If this official already has a letter, keep it
      const existing = await db.prepare("SELECT judge_letter FROM official WHERE competition_id=? AND src_id=?").get(compId, j.id);
      let letter = existing ? existing.judge_letter : null;
      if (isJudge && !letter) {
        while (li < LETTERS.length && usedLetters.has(LETTERS[li])) li++;
        letter = LETTERS[li++] ?? null;
        if (letter) usedLetters.add(letter);
      }
      await upsertOfficial(db, compId, j, letter);
    }

    for (const r of registrations) {
      const catLocalId = catLocal.get(r.category_id);
      if (!catLocalId) continue;
      await upsertEntry(db, compId, catLocalId, r, athletes, studios);
    }

    await fillMissingPins(bound);
    await audit(bound, 'system', 'sync.pull', {
      srcId,
      categories: categories.length,
      judges: judges.length,
      registrations: registrations.length,
    });
    return compId;
  });

  return {
    competitionId,
    competitionSrcId: srcId,
    categories: categories.length,
    judges: judges.length,
    entries: registrations.length,
  };
}

module.exports = { pullCompetition };
