'use strict';

/**
 * Database access.
 *
 *   DATABASE_URL set  -> Postgres (Supabase, schema "telemark")
 *   otherwise         -> embedded Postgres (PGlite) in a local folder, so the
 *                        app also runs on a venue laptop without internet
 *
 * Every request works on a Db bound to one tournament (`db.forCompetition(id)`);
 * getActiveCompetition() and audit() use that binding.
 */

const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'db', 'postgres');

// The open transaction of the current async call chain, if any. Queries made
// inside db.tx() reach it automatically, whichever Db object they go through.
const currentTx = new AsyncLocalStorage();

const OID = { INT8: 20, DATE: 1082, NUMERIC: 1700 };

/** `?` placeholders -> $1, $2 ... (question marks inside quotes are kept). */
const sqlCache = new Map();
function toPg(sql) {
  let out = sqlCache.get(sql);
  if (out === undefined) {
    let n = 0;
    out = sql.replace(/'(?:[^']|'')*'|\?/g, (m) => (m === '?' ? `$${++n}` : m));
    if (sqlCache.size < 1000) sqlCache.set(sql, out);
  }
  return out;
}

class Db {
  constructor(driver, competitionId = null) {
    this.driver = driver;
    this.competitionId = competitionId;
  }

  /** The same database, bound to one tournament. */
  forCompetition(id) { return new Db(this.driver, id); }

  async query(sql, params = []) {
    const runner = currentTx.getStore() || this.driver;
    return runner.query(toPg(sql), params.map((p) => (p === undefined ? null : p)));
  }

  /** prepare(sql).all / get / run — all return promises. */
  prepare(sql) {
    return {
      all: async (...params) => (await this.query(sql, params)).rows,
      get: async (...params) => (await this.query(sql, params)).rows[0],
      // `id` is set when the statement ends with RETURNING id
      run: async (...params) => {
        const r = await this.query(sql, params);
        return { changes: r.changes, id: r.rows[0]?.id };
      },
    };
  }

  /**
   * Run reads that do not need each other at the same time: the database is a
   * network trip away. Inside a transaction there is one connection, so in turn.
   */
  async together(...reads) {
    if (!currentTx.getStore()) return Promise.all(reads.map((f) => f()));
    const out = [];
    for (const f of reads) out.push(await f());
    return out;
  }

  /** Run fn in a transaction. Nested calls join the outer one. */
  async tx(fn, lock) {
    if (currentTx.getStore()) return fn();
    return this.driver.transaction((runner) => currentTx.run(runner, fn), lock);
  }

  /** Transaction that also waits for others using the same key. */
  async lockTx(key, fn) {
    const name = `telemark:${key}`;
    if (!currentTx.getStore() && this.driver.locksOnBegin && /^[\w:-]+$/.test(name)) return this.tx(fn, name);
    return this.tx(async () => {
      await this.query('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [name]);
      return fn();
    });
  }

  close() { return this.driver.close(); }
}

/* ---- hosted Postgres ------------------------------------------------ */
function pgDriver(connectionString) {
  const { Pool, types } = require('pg');
  const parsers = { [OID.INT8]: Number, [OID.NUMERIC]: Number, [OID.DATE]: (v) => v };
  const pool = new Pool({
    connectionString,
    // Supabase signs with its own CA. The certificate is public and is given in DATABASE_CA.
    ...(process.env.DATABASE_CA ? { ssl: { ca: process.env.DATABASE_CA.replace(/\\n/g, '\n') } } : {}),
    max: Number(process.env.DB_POOL_MAX) || 8,
    connectionTimeoutMillis: 10000,
    onConnect: (client) => client.query('SET search_path TO telemark'),
    types: { getTypeParser: (oid, format) => parsers[oid] || types.getTypeParser(oid, format) },
  });
  pool.on('error', (e) => console.error('[DB] idle connection error:', e.message));
  const shape = (r) => ({ rows: r.rows || [], changes: r.rowCount || 0 });

  return {
    query: async (sql, params) => shape(await pool.query(sql, params)),
    locksOnBegin: true,
    async transaction(fn, lock) {
      const client = await pool.connect();
      let broken = null;
      try {
        // the lock goes in the same message; its name is only letters, digits, ':' and '-'
        await client.query(lock ? `BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('${lock}', 0))` : 'BEGIN');
        const out = await fn({ query: async (sql, params) => shape(await client.query(sql, params)) });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch((err) => { broken = err; });
        throw e;
      } finally {
        client.release(broken || undefined);
      }
    },
    close: () => pool.end(),
  };
}

/* ---- embedded Postgres ---------------------------------------------- */
async function embeddedDriver(dir) {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const lite = await PGlite.create({
    ...(dir ? { dataDir: dir } : {}),
    parsers: { [OID.INT8]: Number, [OID.NUMERIC]: Number, [OID.DATE]: (v) => v },
  });
  await migrate(lite);
  await lite.exec('SET search_path TO telemark');
  const shape = (r) => ({ rows: r.rows, changes: r.affectedRows || 0 });
  return {
    query: async (sql, params) => shape(await lite.query(sql, params)),
    transaction: (fn) => lite.transaction((t) => fn({
      query: async (sql, params) => shape(await t.query(sql, params)),
    })),
    close: () => lite.close(),
  };
}

/** Apply db/postgres/*.sql once each. The hosted database is migrated separately. */
async function migrate(lite) {
  await lite.exec('CREATE TABLE IF NOT EXISTS public.telemark_migration (name text PRIMARY KEY)');
  const done = new Set((await lite.query('SELECT name FROM public.telemark_migration')).rows.map((r) => r.name));
  for (const name of fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(name)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8');
    await lite.transaction(async (t) => {
      await t.exec(sql);
      await t.query('INSERT INTO public.telemark_migration (name) VALUES ($1)', [name]);
    });
  }
}

/** @param opts { url } hosted Postgres | { dir } local folder | {} in memory */
async function openDb({ url, dir } = {}) {
  return new Db(url ? pgDriver(url) : await embeddedDriver(dir));
}

/**
 * Round kind helpers — single source of truth for the progression ladder.
 *
 * Ladder (min couples that need this round):
 *   final        ≤ 6  (or up to 8 if chairman chose finals_count=8)
 *   semifinal    7-12   places 7-12
 *   quarterfinal 13-24  places 13-24
 *   r8           25-48  places 25-48  (1/8 final)
 *   r16          49-96  places 49-96  (1/16 final)
 *   r32          97-192
 *   r64          193-384
 *   r128         385+
 */
const ROUND_LADDER = [
  { kind: 'r128',         minCouples: 385, recallTo: 192 },
  { kind: 'r64',          minCouples: 193, recallTo: 96  },
  { kind: 'r32',          minCouples: 97,  recallTo: 48  },
  { kind: 'r16',          minCouples: 49,  recallTo: 24  },
  { kind: 'r8',           minCouples: 25,  recallTo: 12  },
  { kind: 'quarterfinal', minCouples: 13,  recallTo: 6   },
  { kind: 'semifinal',    minCouples: 7,   recallTo: 6   },
  { kind: 'final',        minCouples: 1,   recallTo: null },
];

/** How many couples a round of this kind recalls. */
function recallFor(kind, finalsCount = 6) {
  if (kind === 'semifinal') return finalsCount;
  if (kind === 'quarterfinal') return Math.min(12, finalsCount * 2);
  return ROUND_LADDER.find((s) => s.kind === kind)?.recallTo ?? null;
}

/** Given entry count and finals_count, return the first round kind + recallCount */
function firstRoundKind(entryCount, finalsCount = 6) {
  if (entryCount <= finalsCount) return { kind: 'final', recallCount: null };
  for (const step of ROUND_LADDER) {
    if (entryCount >= step.minCouples) {
      return { kind: step.kind, recallCount: recallFor(step.kind, finalsCount) };
    }
  }
  return { kind: 'final', recallCount: null };
}

/**
 * Next round after `prevKind`, given how many couples were recalled.
 * Always moves down the ladder: a borderline recall (e.g. 13-15 out of a 1/4
 * final) goes to the 1/2 final instead of repeating the 1/4, and a 1/2 final is
 * always followed by the final.
 */
function nextRoundKind(prevKind, recalledCount, finalsCount = 6) {
  const next = firstRoundKind(recalledCount, finalsCount);
  const at = (kind) => ROUND_LADDER.findIndex((s) => s.kind === kind);
  const prev = at(prevKind);
  if (prev === -1 || at(next.kind) > prev) return next;
  const step = ROUND_LADDER[Math.min(prev + 1, ROUND_LADDER.length - 1)];
  return { kind: step.kind, recallCount: recallFor(step.kind, finalsCount) };
}

/** Human-readable label for a round kind */
function roundLabel(kind) {
  const MAP = {
    final: 'Final', semifinal: '1/2 Final', quarterfinal: '1/4 Final',
    r8: '1/8 Final', r16: '1/16 Final', r32: '1/32 Final',
    r64: '1/64 Final', r128: '1/128 Final', redance: 'Redance', grading: 'Grading', qualification: 'Selection',
  };
  return MAP[kind] || kind;
}

/** Place range for a round kind */
function placeRange(kind, finalsCount = 6) {
  const MAP = {
    final:        [1,  finalsCount],
    semifinal:    [finalsCount + 1, 12],
    quarterfinal: [13, 24],
    r8:           [25, 48],
    r16:          [49, 96],
    r32:          [97, 192],
    r64:          [193, 384],
    r128:         [385, 768],
  };
  return MAP[kind] || [null, null];
}

async function getActiveCompetition(db) {
  if (!db.competitionId) return null;
  return (await db.prepare('SELECT * FROM competition WHERE id=?').get(db.competitionId)) || null;
}

async function audit(db, actor, action, detail) {
  await db.prepare('INSERT INTO audit_log (competition_id, actor, action, detail) VALUES (?,?,?,?)').run(
    db.competitionId,
    String(actor ?? 'system'),
    String(action),
    detail == null ? null : JSON.stringify(detail)
  );
}

function suggestedFirstRound(entryCount, finalsCount = 6) {
  if (entryCount >= 7 && entryCount <= 8) {
    return 'Final / 1/2 Final';
  }
  if (entryCount >= 13 && entryCount <= 15) {
    return '1/2 Final / 1/4 Final';
  }
  if (entryCount >= 25 && entryCount <= 27) {
    return '1/4 Final / 1/8 Final';
  }
  if (entryCount >= 49 && entryCount <= 51) {
    return '1/8 Final / 1/16 Final';
  }
  
  const { kind } = firstRoundKind(entryCount, finalsCount);
  return roundLabel(kind);
}

function getStartingRoundOptions(entryCount) {
  if (entryCount >= 7 && entryCount <= 8) {
    return [
      { kind: 'final', label: 'Final' },
      { kind: 'semifinal', label: '1/2 Final' }
    ];
  }
  if (entryCount >= 13 && entryCount <= 15) {
    return [
      { kind: 'semifinal', label: '1/2 Final' },
      { kind: 'quarterfinal', label: '1/4 Final' }
    ];
  }
  if (entryCount >= 25 && entryCount <= 27) {
    return [
      { kind: 'quarterfinal', label: '1/4 Final' },
      { kind: 'r8', label: '1/8 Final' }
    ];
  }
  if (entryCount >= 49 && entryCount <= 51) {
    return [
      { kind: 'r8', label: '1/8 Final' },
      { kind: 'r16', label: '1/16 Final' }
    ];
  }
  
  // Default: only one natural option
  const { kind } = firstRoundKind(entryCount);
  return [
    { kind, label: roundLabel(kind) }
  ];
}

module.exports = {
  openDb, Db, getActiveCompetition, audit,
  recallFor, firstRoundKind, nextRoundKind, roundLabel, placeRange, ROUND_LADDER,
  suggestedFirstRound, getStartingRoundOptions,
};
