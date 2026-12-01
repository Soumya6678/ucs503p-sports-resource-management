'use strict';

// Phase 3: role-based authorization for all five roles.
// Module-specific ownership rules (own team, own booking...) are tested with each module in Phase 4/5.

const express = require('express');
const request = require('supertest');
const { authenticate, authorize } = require('../src/middleware/auth');
const { errorHandler } = require('../src/middleware/errorHandler');
const { db, resetDb } = require('./helpers/db');
const { api, tokenFor, bearer, ACCOUNTS } = require('./helpers/api');

const ROLES = ['STUDENT', 'COACH', 'SPORTS_OFFICER', 'MAINTENANCE_STAFF', 'ADMIN'];
const tokens = {};

// A tiny app that exposes one route per permission, using the real middleware,
// so the seeded permission matrix can be checked for every role.
const probe = express();
probe.get('/probe/:perm', authenticate, (req, res, next) => authorize(req.params.perm)(req, res, next),
  (req, res) => res.json({ ok: true, role: req.user.role }));
probe.use(errorHandler);

beforeAll(async () => {
  await resetDb({ seed: true });
  for (const role of ROLES) tokens[role] = await tokenFor(ACCOUNTS[role]);
});
afterAll(async () => {
  await db.pool.end();
});

describe('every role can authenticate and read its own profile', () => {
  test.each(ROLES)('%s', async (role) => {
    const res = await api().get('/api/auth/me').set(bearer(tokens[role]));
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe(role);
  });
});

describe('admin-only API', () => {
  test.each(ROLES.filter((r) => r !== 'ADMIN'))('%s is refused GET /api/roles', async (role) => {
    const res = await api().get('/api/roles').set(bearer(tokens[role]));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  test('ADMIN can read the role matrix', async () => {
    const res = await api().get('/api/roles').set(bearer(tokens.ADMIN));
    expect(res.status).toBe(200);
    expect(res.body.data.roles).toHaveLength(5);
  });

  test('no token at all is 401, not 403', async () => {
    expect((await api().get('/api/roles')).status).toBe(401);
  });
});

// Expected matrix (mirrors docs/phase1-plan.md §3). S=Student C=Coach O=Officer M=Maintenance A=Admin
const MATRIX = {
  'equipment.view': 'SCOMA',
  'equipment.manage': 'OA',
  'equipment.request': 'SC',
  'equipment.issue': 'OA',
  'equipment.return': 'OA',
  'facility.view': 'SCOMA',
  'facility.manage': 'OA',
  'booking.create': 'SC',
  'booking.manage': 'OA',
  'team.manage_own': 'C',
  'team.view_all': 'A',
  'audition.apply': 'S',
  'maintenance.report': 'SCO',
  'maintenance.work': 'M',
  'maintenance.close': 'OA',
  'feedback.submit': 'SCOM',
  'feedback.view_all': 'OA',
  'notification.send_coach': 'C',
  'notification.send_any': 'OA',
  'users.manage': 'A',
  'roles.manage': 'A',
};
const LETTER = { STUDENT: 'S', COACH: 'C', SPORTS_OFFICER: 'O', MAINTENANCE_STAFF: 'M', ADMIN: 'A' };

const cases = [];
for (const [perm, allowed] of Object.entries(MATRIX)) {
  for (const role of ROLES) cases.push([role, perm, allowed.includes(LETTER[role])]);
}

describe('permission matrix enforced by middleware', () => {
  test.each(cases)('%s → %s allowed=%s', async (role, perm, allowed) => {
    const res = await request(probe).get(`/probe/${perm}`).set(bearer(tokens[role]));
    expect(res.status).toBe(allowed ? 200 : 403);
  });
});

describe('specific scenarios', () => {
  test('maintenance staff cannot manage inventory', async () => {
    const res = await request(probe).get('/probe/equipment.manage').set(bearer(tokens.MAINTENANCE_STAFF));
    expect(res.status).toBe(403);
  });

  test('student cannot make team selection decisions', async () => {
    const res = await request(probe).get('/probe/team.manage_own').set(bearer(tokens.STUDENT));
    expect(res.status).toBe(403);
  });

  test('pending coach is blocked from coach features', async () => {
    const token = await tokenFor(ACCOUNTS.COACH_PENDING);
    const res = await request(probe).get('/probe/team.manage_own').set(bearer(token));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_PENDING');
  });

  test('permissions come from the database, not the token', async () => {
    // Officer logs in, then their role is changed directly in the DB (no new token issued).
    const token = await tokenFor('officer@thapar.edu');
    expect((await request(probe).get('/probe/equipment.manage').set(bearer(token))).status).toBe(200);

    await db.query(`UPDATE users SET role_id = (SELECT role_id FROM roles WHERE code = 'STUDENT')
                    WHERE email = 'officer@thapar.edu'`);
    expect((await request(probe).get('/probe/equipment.manage').set(bearer(token))).status).toBe(403);

    await db.query(`UPDATE users SET role_id = (SELECT role_id FROM roles WHERE code = 'SPORTS_OFFICER')
                    WHERE email = 'officer@thapar.edu'`);
  });

  test('removing a permission from a role takes effect immediately', async () => {
    const token = await tokenFor(ACCOUNTS.STUDENT);
    expect((await request(probe).get('/probe/booking.create').set(bearer(token))).status).toBe(200);
    await db.query(`DELETE FROM role_permissions
                    WHERE role_id = (SELECT role_id FROM roles WHERE code = 'STUDENT')
                      AND permission_id = (SELECT permission_id FROM permissions WHERE code = 'booking.create')`);
    expect((await request(probe).get('/probe/booking.create').set(bearer(token))).status).toBe(403);
  });

  test('bumping token_version revokes existing tokens', async () => {
    const token = await tokenFor(ACCOUNTS.COACH);
    await db.query(`UPDATE users SET token_version = token_version + 1 WHERE email = $1`, [ACCOUNTS.COACH]);
    const res = await api().get('/api/auth/me').set(bearer(token));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_REVOKED');
  });
});
