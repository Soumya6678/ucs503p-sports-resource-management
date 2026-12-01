'use strict';

// Phase 6: security hardening checks.

// Low limits for this file only (read when the app's config loads below).
process.env.LOGIN_MAX_FAILURES = '3';
process.env.REGISTER_MAX_PER_HOUR = '3';

const env = require('../src/config/env');
const { db, resetDb } = require('./helpers/db');
const { api, tokenFor, bearer, ACCOUNTS, PASSWORD } = require('./helpers/api');

beforeAll(async () => {
  await resetDb({ seed: true });
});
afterAll(async () => {
  await db.pool.end();
});

describe('brute-force protection', () => {
  const attempt = (email, password) => api().post('/api/auth/login').send({ email, password });

  test('after 3 failed logins the account is locked for this IP, even with the right password', async () => {
    for (let i = 0; i < 3; i += 1) expect((await attempt('sneha@thapar.edu', 'Wrong1234')).status).toBe(401);
    const res = await attempt('sneha@thapar.edu', PASSWORD);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('TOO_MANY_LOGIN_ATTEMPTS');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  test('other accounts are not affected', async () => {
    expect((await attempt('kavya@thapar.edu', PASSWORD)).status).toBe(200);
  });

  test('a successful login clears the failure count', async () => {
    for (let i = 0; i < 2; i += 1) await attempt('rohit@thapar.edu', 'Wrong1234');
    expect((await attempt('rohit@thapar.edu', PASSWORD)).status).toBe(200);
    for (let i = 0; i < 2; i += 1) expect((await attempt('rohit@thapar.edu', 'Wrong1234')).status).toBe(401);
    expect((await attempt('rohit@thapar.edu', PASSWORD)).status).toBe(200);
  });

  test('registrations are limited per IP', async () => {
    const reg = (n) => api().post('/api/auth/register/student').send({
      name: `Bulk ${n}`, email: `bulk${n}@thapar.edu`, password: 'Secret123', phone: '9876543210',
      roll_number: `B${n}00`, department: 'CSE', year: 1, gender: 'MALE',
    });
    for (let n = 1; n <= 3; n += 1) expect((await reg(n)).status).toBe(201);
    expect((await reg(4)).status).toBe(429);
  });
});

describe('privacy', () => {
  test('teammates do not see each other\'s contact details; the coach does', async () => {
    const team = (await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Cricket XI'`)).rows[0].team_id;
    const student = await api().get(`/api/teams/${team}/members`).set(bearer(await tokenFor('aman@thapar.edu')));
    expect(student.body.data[0].name).toBe('Aman Gupta');
    expect(student.body.data[0]).not.toHaveProperty('email');
    expect(student.body.data[0]).not.toHaveProperty('phone');
    const coach = await api().get(`/api/teams/${team}/members`).set(bearer(await tokenFor(ACCOUNTS.COACH)));
    expect(coach.body.data[0]).toHaveProperty('email', 'aman@thapar.edu');
  });

  test('password hashes never appear in any user response', async () => {
    const admin = await tokenFor(ACCOUNTS.ADMIN);
    const res = await api().get('/api/users?limit=100').set(bearer(admin));
    expect(JSON.stringify(res.body)).not.toMatch(/password|\$2[aby]\$/);
  });
});

describe('input handling', () => {
  test('SQL in a search term is treated as text', async () => {
    const admin = await tokenFor(ACCOUNTS.ADMIN);
    const res = await api().get(`/api/users?search=${encodeURIComponent("'; DROP TABLE users; --")}`).set(bearer(admin));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect((await db.query('SELECT count(*) AS n FROM users')).rows[0].n).toBeGreaterThan(10);
  });

  test('oversized bodies are rejected', async () => {
    const res = await api().post('/api/auth/login').send({ email: 'a@thapar.edu', password: 'x'.repeat(200000) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  test('ids must be positive integers', async () => {
    const t = await tokenFor(ACCOUNTS.SPORTS_OFFICER);
    for (const bad of ['-1', '0', '1.5', '1e3', 'abc', '99999999999999999999']) {
      expect((await api().get(`/api/equipment/${bad}`).set(bearer(t))).status).toBe(400);
    }
  });
});

describe('HTTP hardening', () => {
  test('security headers are set and the framework is not advertised', async () => {
    const res = await api().get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  test('CORS answers preflight requests', async () => {
    const res = await api().options('/api/auth/login').set('Origin', 'http://localhost:5000').set('Access-Control-Request-Method', 'POST');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });

  test('production refuses to start with an example JWT secret', () => {
    const saved = { nodeEnv: env.nodeEnv, secret: process.env.JWT_ACCESS_SECRET };
    try {
      env.nodeEnv = 'production';
      process.env.JWT_ACCESS_SECRET = 'change_me_access_secret';
      expect(() => env.assertProductionSafe()).toThrow(/JWT_ACCESS_SECRET/);
      process.env.JWT_ACCESS_SECRET = 'x'.repeat(48);
      expect(() => env.assertProductionSafe()).not.toThrow();
    } finally {
      env.nodeEnv = saved.nodeEnv;
      process.env.JWT_ACCESS_SECRET = saved.secret;
    }
  });
});
