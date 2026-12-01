'use strict';

const request = require('supertest');
const { createApp } = require('../../src/app');

const app = createApp();
const PASSWORD = 'Password@123';

/** Seeded demo accounts, one per role (see db/seed.js). */
const ACCOUNTS = {
  ADMIN: 'admin@thapar.edu',
  SPORTS_OFFICER: 'officer@thapar.edu',
  MAINTENANCE_STAFF: 'maintenance1@thapar.edu',
  COACH: 'coach.cricket@thapar.edu',
  COACH_2: 'coach.football@thapar.edu',
  COACH_PENDING: 'coach.pending@thapar.edu',
  STUDENT: 'aman@thapar.edu',
  STUDENT_2: 'sneha@thapar.edu',
  STUDENT_INACTIVE: 'inactive@thapar.edu',
};

const api = () => request(app);

/** Logs in and returns the full token response body (data). */
async function login(email, password = PASSWORD) {
  const res = await api().post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login ${email} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}

/** Logs in and returns just the access token. */
async function tokenFor(email) {
  return (await login(email)).access_token;
}

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

module.exports = { app, api, login, tokenFor, bearer, ACCOUNTS, PASSWORD };
