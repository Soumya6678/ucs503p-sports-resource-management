'use strict';

const { Pool, types } = require('pg');
const env = require('./env');

// Return BIGINT (ids, count(*)) as JS numbers. Safe: ids/counts stay far below 2^53.
types.setTypeParser(types.builtins.INT8, (v) => (v === null ? null : Number(v)));
// Return NUMERIC (e.g. money) as JS numbers instead of strings.
types.setTypeParser(types.builtins.NUMERIC, (v) => (v === null ? null : Number(v)));
// Return DATE columns as plain 'YYYY-MM-DD' strings (no time-zone shifting).
types.setTypeParser(types.builtins.DATE, (v) => v);

const pool = new Pool({
  // Hosted databases (Neon, Render…) give a single URL and require SSL; locally we use DB_* settings.
  ...(env.databaseUrl ? { connectionString: env.databaseUrl, ssl: { rejectUnauthorized: true } } : env.db),
  max: 10,
});

// Every session works in the business time zone. Set on connect (not as a startup option),
// because connection poolers such as Neon's reject unknown startup parameters.
pool.on('connect', (client) => {
  client.query(`SET TIME ZONE '${env.timezone.replace(/'/g, '')}'`).catch(() => {});
});

/**
 * Run a single query on the shared pool.
 */
function query(text, params) {
  return pool.query(text, params);
}

/**
 * Run `fn(client)` inside a transaction. Commits if fn resolves, rolls back if it throws.
 */
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, query, withTransaction };
