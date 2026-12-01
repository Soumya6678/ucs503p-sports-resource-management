'use strict';

// Phase 6: a sweep over EVERY registered endpoint.
//  1. Every non-public endpoint refuses requests without a token (401).
//  2. Every endpoint is exercised by the Postman collection (documentation stays complete).
//  3. Every Postman request, sent as each of the five roles, gets a well-formed JSON answer
//     and never a 500 — i.e. no unhandled crash for any actor on any endpoint.

const collection = require('../postman/sports-rms.postman_collection.json');
const { db, resetDb } = require('./helpers/db');
const { app, api, tokenFor, bearer, ACCOUNTS } = require('./helpers/api');
const { listRoutes, matches } = require('./helpers/routes');

const ROUTES = listRoutes(app);
const PUBLIC = [
  'GET /api/health', 'POST /api/auth/register/student', 'POST /api/auth/register/coach',
  'POST /api/auth/login', 'POST /api/auth/refresh', 'GET /api/sports',
];

// Flatten the Postman collection into { name, method, path, body }.
const variables = Object.fromEntries(collection.variable.map((v) => [v.key, v.value]));
const fill = (s) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => variables[k] ?? '1');
const REQUESTS = collection.item.flatMap((folder) => folder.item.map((r) => ({
  name: `${folder.name} › ${r.name}`,
  method: r.request.method,
  path: `/api${fill(r.request.url.raw.replace('{{baseUrl}}', ''))}`,
  body: r.request.body ? JSON.parse(fill(r.request.body.raw)) : undefined,
})));

beforeAll(async () => {
  await resetDb({ seed: true });
});
afterAll(async () => {
  await db.pool.end();
});

test('the app exposes a sensible number of routes', () => {
  expect(ROUTES.length).toBeGreaterThan(100);
});

describe('authentication is required everywhere except public endpoints', () => {
  test.each(ROUTES.map((r) => [`${r.method} ${r.path}`, r]))('%s', async (key, r) => {
    const url = r.path.replace(/:\w+/g, '1');
    const res = await api()[r.method.toLowerCase()](url).send({});
    if (PUBLIC.includes(key)) {
      expect(res.status).not.toBe(401);
    } else {
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({ success: false, error: { code: 'TOKEN_MISSING' } });
    }
  });
});

test('every route is covered by the Postman collection', () => {
  const missing = ROUTES.filter((r) => !REQUESTS.some((q) => q.method === r.method && matches(r.path, q.path)));
  expect(missing).toEqual([]);
});

test('every Postman request targets a real route', () => {
  const unknown = REQUESTS.filter((q) => !ROUTES.some((r) => r.method === q.method && matches(r.path, q.path)));
  expect(unknown.map((q) => q.name)).toEqual([]);
});

describe('no endpoint crashes for any role', () => {
  const ROLES = ['STUDENT', 'COACH', 'SPORTS_OFFICER', 'MAINTENANCE_STAFF', 'ADMIN'];
  // Requests that would end the session or change the password are skipped so the sweep can continue.
  const SKIP = /Logout|Change password|Change role|Deactivate user/;

  test.each(ROLES)('%s', async (role) => {
    const token = await tokenFor(ACCOUNTS[role]);
    const failures = [];
    for (const q of REQUESTS.filter((r) => !SKIP.test(r.name))) {
      const res = await api()[q.method.toLowerCase()](q.path).set(bearer(token)).send(q.body ?? {});
      const wellFormed = typeof res.body === 'object' && typeof res.body.success === 'boolean'
        && (res.body.success ? 'data' in res.body : typeof res.body.error?.code === 'string');
      if (res.status >= 500 || !wellFormed) failures.push(`${q.name} → ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    }
    expect(failures).toEqual([]);
  }, 120000);
});

test('after the whole sweep, every cross-table consistency rule still holds', async () => {
  const { brokenInvariants } = require('./helpers/invariants');
  expect(await brokenInvariants(db)).toEqual({});
});
