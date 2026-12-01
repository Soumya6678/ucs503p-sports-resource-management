'use strict';

// Shared helper for the db/*.js scripts.
// `--test` makes a script work on the test database (DB_NAME_TEST) instead of DB_NAME.
if (process.argv.includes('--test')) {
  process.env.NODE_ENV = 'test';
}

async function run(main) {
  try {
    await main();
    process.exitCode = 0;
  } catch (err) {
    console.error(`\n✖ ${err.message}`);
    if (err.detail) console.error(`  detail: ${err.detail}`);
    if (err.where) console.error(`  where:  ${err.where}`);
    process.exitCode = 1;
  } finally {
    // Close the shared pool if it was opened.
    const dbPath = require.resolve('../src/config/db');
    if (require.cache[dbPath]) {
      await require.cache[dbPath].exports.pool.end().catch(() => {});
    }
  }
}

module.exports = { run };
