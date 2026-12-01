'use strict';

// DROPS every table in the target database, then re-applies all migrations and the seed.
// Development and test only – refuses to run when NODE_ENV=production.
// Usage: npm run db:reset              (development database, with demo data)
//        npm run db:reset -- --test    (test database)
//        npm run db:reset -- --no-seed (schema + reference data only)
//        npm run db:reset -- --force   (also wipe a database containing tables from elsewhere)

async function reset({ seed = true, force = false, log = console.log } = {}) {
  const env = require('../src/config/env');
  if (env.nodeEnv === 'production') {
    throw new Error('db:reset is disabled when NODE_ENV=production');
  }
  const { pool } = require('../src/config/db');

  // Safety: only wipe a database that this project created (it has schema_migrations),
  // or an empty one. Anything else needs an explicit --force.
  const { rows } = await pool.query(
    `SELECT count(*)::int AS tables,
            bool_or(table_name = 'schema_migrations') AS ours
     FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  if (rows[0].tables > 0 && !rows[0].ours && !force) {
    throw new Error(
      `Database "${env.db.database}" has ${rows[0].tables} table(s) not created by this project. ` +
        'Refusing to wipe it. Re-run with --force if you really want to delete them.',
    );
  }

  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  log(`✔ cleared database "${env.db.database}"`);

  await require('./migrate').migrate({ log });
  if (seed) await require('./seed').seed({ log });
}

module.exports = { reset };

if (require.main === module) {
  const { run } = require('./cli');
  run(() => reset({ seed: !process.argv.includes('--no-seed'), force: process.argv.includes('--force') }));
}
