'use strict';

// Reads the configurable business numbers from system_settings.
// Values are read fresh on each call so an Admin change applies immediately.

async function all(db) {
  const { rows } = await db.query('SELECT key, value FROM system_settings');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

async function get(db, key) {
  const { rows } = await db.query('SELECT value FROM system_settings WHERE key = $1', [key]);
  if (!rows.length) throw new Error(`Missing system setting ${key}`);
  return rows[0].value;
}

module.exports = { all, get };
