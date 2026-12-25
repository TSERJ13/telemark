'use strict';

/**
 * Telemark.one — server entry point.
 *
 *   DATABASE_URL=postgres://... node index.js   hosted database
 *   node index.js                               local database in ./data (venue laptop)
 *
 * All settings are listed in .env.example.
 */

const os = require('os');
const { openDb } = require('./src/db');
const { createServer } = require('./src/server');

const PORT = process.env.PORT || 4000;
const DATA_DIR = process.env.DATA_DIR || 'data';

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((ni) => ni.family === 'IPv4' && !ni.internal).map((ni) => ni.address);
}

async function main() {
  const url = process.env.DATABASE_URL;
  const db = await openDb(url ? { url } : { dir: DATA_DIR });
  await db.prepare('SELECT 1 FROM competition LIMIT 1').get(); // fail now if the database is unreachable
  const { server, close } = await createServer(db);

  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, async () => {
      await close();
      await db.close();
      process.exit(0);
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n  Telemark.one  ·  database: ${url ? 'hosted' : DATA_DIR}`);
    console.log('  ─────────────────────────────────────────────');
    console.log(`  Organizer:   http://localhost:${PORT}/`);
    for (const ip of lanAddresses()) console.log(`  Judges:      http://${ip}:${PORT}/judge.html`);
    console.log('  ─────────────────────────────────────────────\n');
  });
}

main().catch((e) => {
  console.error('Could not start:', e.message);
  process.exit(1);
});
