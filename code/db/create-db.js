'use strict';

// Creates the development and test databases if they don't exist yet.
// Usage: npm run db:create
const { Client } = require('pg');
const { run } = require('./cli');
const env = require('../src/config/env');

const names = [
  process.env.DB_NAME || 'sports_rms',
  process.env.DB_NAME_TEST || 'sports_rms_test',
];

run(async () => {
  // Connect to the built-in maintenance database to issue CREATE DATABASE.
  const client = new Client({ ...env.db, database: 'postgres' });
  await client.connect();
  try {
    for (const name of names) {
      if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Invalid database name: ${name}`);
      const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
      if (rowCount) {
        console.log(`• database "${name}" already exists`);
      } else {
        await client.query(`CREATE DATABASE ${name}`);
        console.log(`✔ created database "${name}"`);
      }
    }
  } finally {
    await client.end();
  }
});
