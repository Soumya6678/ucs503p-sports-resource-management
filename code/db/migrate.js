'use strict';

// Applies pending SQL migrations from db/migrations in file-name order.
// Each migration runs in its own transaction and is recorded in schema_migrations,
// so running this script repeatedly is safe.
// Usage: npm run db:migrate            (development database)
//        npm run db:migrate -- --test  (test database)
const fs = require('fs');
const path = require('path');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

async function migrate({ log = console.log } = {}) {
  const { pool } = require('../src/config/db');
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    // Prevent two migration runs at the same time.
    await client.query('SELECT pg_advisory_lock(727001)');

    const { rows } = await client.query('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.version));
    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();

    let count = 0;
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        err.message = `Migration ${file} failed: ${err.message}`;
        throw err;
      }
      log(`✔ applied ${file}`);
      count += 1;
    }
    log(count ? `✔ ${count} migration(s) applied` : '• database is up to date');
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    client.release();
  }
}

module.exports = { migrate };

if (require.main === module) {
  const { run } = require('./cli');
  run(() => migrate());
}
