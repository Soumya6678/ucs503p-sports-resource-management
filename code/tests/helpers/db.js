'use strict';

const { reset } = require('../../db/reset');
const db = require('../../src/config/db');

const silent = () => {};

/** Drop and rebuild the test database, optionally with demo seed data. */
async function resetDb({ seed = true } = {}) {
  await reset({ seed, log: silent });
}

/** Look up a seeded user's id by email. */
async function userId(email) {
  const { rows } = await db.query('SELECT user_id FROM users WHERE email = $1', [email]);
  if (!rows.length) throw new Error(`No seeded user ${email}`);
  return rows[0].user_id;
}

/** Expect a promise to fail with a given PostgreSQL error code / constraint. */
async function expectPgError(promise, { code, constraint } = {}) {
  let error;
  try {
    await promise;
  } catch (err) {
    error = err;
  }
  expect(error).toBeDefined();
  if (code) expect(error.code).toBe(code);
  if (constraint) expect(error.constraint).toBe(constraint);
  return error;
}

module.exports = { db, resetDb, userId, expectPgError, silent };
