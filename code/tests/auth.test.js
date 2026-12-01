'use strict';

// Phase 3: registration, login, tokens, logout and own-profile endpoints.

const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
const { db, resetDb } = require('./helpers/db');
const { api, login, bearer, ACCOUNTS, PASSWORD } = require('./helpers/api');

beforeAll(async () => {
  await resetDb({ seed: true });
});
afterAll(async () => {
  await db.pool.end();
});

const newStudent = (overrides = {}) => ({
  name: 'Test Student',
  email: 'test.student@thapar.edu',
  password: 'Secret123',
  phone: '9876543210',
  roll_number: '102199001',
  department: 'Computer Engineering',
  year: 2,
  gender: 'FEMALE',
  ...overrides,
});

describe('POST /api/auth/register/student', () => {
  test('creates an active student with a hashed password', async () => {
    const res = await api().post('/api/auth/register/student').send(newStudent());
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user).toMatchObject({
      email: 'test.student@thapar.edu',
      role: 'STUDENT',
      account_status: 'ACTIVE',
      student_profile: { roll_number: '102199001', year: 2, gender: 'FEMALE' },
    });
    expect(res.body.data.user.password_hash).toBeUndefined();

    const { rows } = await db.query(`SELECT password_hash FROM users WHERE email = 'test.student@thapar.edu'`);
    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$/);
    expect(rows[0].password_hash).not.toContain('Secret123');

    const audit = await db.query(`SELECT 1 FROM audit_logs WHERE action = 'USER_REGISTERED' AND entity_id = $1`,
      [res.body.data.user.user_id]);
    expect(audit.rowCount).toBe(1);
  });

  test('the new student can log in', async () => {
    const data = await login('test.student@thapar.edu', 'Secret123');
    expect(data.user.role).toBe('STUDENT');
  });

  test('rejects a non-college email', async () => {
    const res = await api().post('/api/auth/register/student')
      .send(newStudent({ email: 'someone@gmail.com', roll_number: 'X1' }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].field).toBe('email');
  });

  test('rejects a duplicate email regardless of case', async () => {
    const res = await api().post('/api/auth/register/student')
      .send(newStudent({ email: 'Test.Student@THAPAR.edu', roll_number: '102199002' }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  test('rejects a duplicate roll number', async () => {
    const res = await api().post('/api/auth/register/student')
      .send(newStudent({ email: 'other@thapar.edu', roll_number: '102199001' }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ROLL_NUMBER_TAKEN');
  });

  test.each([
    ['weak password', { password: 'short' }],
    ['password without digit', { password: 'onlyletters' }],
    ['bad phone', { phone: '12345' }],
    ['year 5 is no longer offered', { year: 5 }],
    ['unknown gender', { gender: 'X' }],
    ['missing name', { name: undefined }],
  ])('rejects %s', async (_label, override) => {
    const res = await api().post('/api/auth/register/student')
      .send(newStudent({ email: 'v@thapar.edu', roll_number: 'V1', ...override }));
    expect(res.status).toBe(400);
  });

  test('rejects an attempt to choose a role', async () => {
    const res = await api().post('/api/auth/register/student')
      .send(newStudent({ email: 'sneaky@thapar.edu', roll_number: 'S1', role: 'ADMIN' }));
    expect(res.status).toBe(400);
    const { rowCount } = await db.query(`SELECT 1 FROM users WHERE email = 'sneaky@thapar.edu'`);
    expect(rowCount).toBe(0);
  });

  test('rejects malformed JSON', async () => {
    const res = await api().post('/api/auth/register/student')
      .set('Content-Type', 'application/json').send('{"name": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});

describe('POST /api/auth/register/coach', () => {
  test('creates a coach awaiting approval and notifies admins', async () => {
    const { rows } = await db.query(`SELECT sport_id FROM sports WHERE name IN ('Volleyball','Basketball') ORDER BY name`);
    const res = await api().post('/api/auth/register/coach').send({
      name: 'New Coach', email: 'new.coach@thapar.edu', password: 'Coach1234', phone: '+91 98765 43211',
      sport_ids: rows.map((r) => r.sport_id),
    });
    expect(res.status).toBe(201);
    expect(res.body.data.user.account_status).toBe('PENDING_APPROVAL');
    expect(res.body.data.user.phone).toBe('9876543211');
    expect(res.body.data.user.coach_sports).toHaveLength(2);
    expect(res.body.data.user.coach_sports.every((s) => s.status === 'PENDING')).toBe(true);

    const n = await db.query(
      `SELECT u.email FROM notifications n JOIN notification_recipients nr USING (notification_id)
       JOIN users u ON u.user_id = nr.user_id WHERE n.notification_type = 'COACH_APPROVAL_REQUIRED'`);
    expect(n.rows.map((r) => r.email)).toEqual(['admin@thapar.edu']);
  });

  test('rejects unknown sports', async () => {
    const res = await api().post('/api/auth/register/coach').send({
      name: 'Bad Coach', email: 'bad.coach@thapar.edu', password: 'Coach1234', phone: '9876543212', sport_ids: [99999],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_SPORT');
  });

  test('requires at least one sport', async () => {
    const res = await api().post('/api/auth/register/coach').send({
      name: 'Bad Coach', email: 'bad.coach@thapar.edu', password: 'Coach1234', phone: '9876543212', sport_ids: [],
    });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/auth/login', () => {
  test('valid login returns tokens, role and permissions-free public profile', async () => {
    const res = await api().post('/api/auth/login').send({ email: ACCOUNTS.STUDENT, password: PASSWORD });
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.token_type).toBe('Bearer');
    expect(typeof d.access_token).toBe('string');
    expect(typeof d.refresh_token).toBe('string');
    expect(d.user).toMatchObject({ email: ACCOUNTS.STUDENT, role: 'STUDENT', account_status: 'ACTIVE' });
    const payload = jwt.decode(d.access_token);
    expect(payload.sub).toBe(String(d.user.user_id));
    expect(payload.role).toBeUndefined(); // role is never trusted from the token
  });

  test('email is case-insensitive', async () => {
    const res = await api().post('/api/auth/login').send({ email: 'AMAN@Thapar.EDU', password: PASSWORD });
    expect(res.status).toBe(200);
  });

  test('wrong password is rejected', async () => {
    const res = await api().post('/api/auth/login').send({ email: ACCOUNTS.STUDENT, password: 'Wrong1234' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  test('unknown user gets the same error as a wrong password', async () => {
    const res = await api().post('/api/auth/login').send({ email: 'nobody@thapar.edu', password: PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  test('deactivated account cannot log in', async () => {
    const res = await api().post('/api/auth/login').send({ email: ACCOUNTS.STUDENT_INACTIVE, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DEACTIVATED');
  });

  test('deactivated account with wrong password still gets INVALID_CREDENTIALS', async () => {
    const res = await api().post('/api/auth/login').send({ email: ACCOUNTS.STUDENT_INACTIVE, password: 'Wrong1234' });
    expect(res.status).toBe(401);
  });

  test('pending coach can log in and sees their status', async () => {
    const d = await login(ACCOUNTS.COACH_PENDING);
    expect(d.user.account_status).toBe('PENDING_APPROVAL');
  });

  test('missing fields are a validation error', async () => {
    const res = await api().post('/api/auth/login').send({ email: ACCOUNTS.STUDENT });
    expect(res.status).toBe(400);
  });
});

describe('access tokens', () => {
  test('missing token', async () => {
    const res = await api().get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_MISSING');
  });

  test('garbage token', async () => {
    const res = await api().get('/api/auth/me').set(bearer('not-a-jwt'));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  test('expired token', async () => {
    const { access_token: token } = await login(ACCOUNTS.STUDENT);
    const p = jwt.decode(token);
    const expired = jwt.sign({ tv: p.tv, sid: p.sid, sub: p.sub, exp: Math.floor(Date.now() / 1000) - 10 },
      env.jwt.accessSecret);
    const res = await api().get('/api/auth/me').set(bearer(expired));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  test('token signed with another secret', async () => {
    const { access_token: token } = await login(ACCOUNTS.STUDENT);
    const p = jwt.decode(token);
    const forged = jwt.sign({ tv: p.tv, sid: p.sid, sub: p.sub }, 'attacker-secret', { expiresIn: '1h' });
    const res = await api().get('/api/auth/me').set(bearer(forged));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  test('"none" algorithm token is rejected', async () => {
    const { access_token: token } = await login(ACCOUNTS.STUDENT);
    const p = jwt.decode(token);
    const unsigned = jwt.sign({ tv: p.tv, sid: p.sid, sub: p.sub }, '', { algorithm: 'none' });
    const res = await api().get('/api/auth/me').set(bearer(unsigned));
    expect(res.status).toBe(401);
  });

  test('token stops working when the account is deactivated', async () => {
    const { access_token: token, user } = await login('kavya@thapar.edu');
    await db.query(`UPDATE users SET account_status = 'DEACTIVATED' WHERE user_id = $1`, [user.user_id]);
    const res = await api().get('/api/auth/me').set(bearer(token));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('ACCOUNT_DEACTIVATED');
    await db.query(`UPDATE users SET account_status = 'ACTIVE' WHERE user_id = $1`, [user.user_id]);
  });
});

describe('refresh tokens', () => {
  test('refresh rotates tokens; the old refresh token cannot be reused', async () => {
    const first = await login(ACCOUNTS.STUDENT_2);
    const r1 = await api().post('/api/auth/refresh').send({ refresh_token: first.refresh_token });
    expect(r1.status).toBe(200);
    expect(r1.body.data.refresh_token).not.toBe(first.refresh_token);

    const me = await api().get('/api/auth/me').set(bearer(r1.body.data.access_token));
    expect(me.status).toBe(200);

    // Re-using the old token is treated as theft: the whole session is revoked.
    const reuse = await api().post('/api/auth/refresh').send({ refresh_token: first.refresh_token });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('REFRESH_TOKEN_INVALID');

    const r2 = await api().post('/api/auth/refresh').send({ refresh_token: r1.body.data.refresh_token });
    expect(r2.status).toBe(401);
    const meAfter = await api().get('/api/auth/me').set(bearer(r1.body.data.access_token));
    expect(meAfter.status).toBe(401);
  });

  test('unknown refresh token', async () => {
    const res = await api().post('/api/auth/refresh').send({ refresh_token: 'x'.repeat(64) });
    expect(res.status).toBe(401);
  });

  test('expired refresh token', async () => {
    const d = await login(ACCOUNTS.STUDENT_2);
    await db.query(`UPDATE refresh_tokens SET expires_at = now() - interval '1 minute'
                    WHERE session_id = (SELECT session_id FROM refresh_tokens ORDER BY token_id DESC LIMIT 1)`);
    const res = await api().post('/api/auth/refresh').send({ refresh_token: d.refresh_token });
    expect(res.status).toBe(401);
  });
});

describe('logout', () => {
  test('logout ends this session only', async () => {
    const deviceA = await login(ACCOUNTS.STUDENT_2);
    const deviceB = await login(ACCOUNTS.STUDENT_2);

    const out = await api().post('/api/auth/logout').set(bearer(deviceA.access_token)).send({});
    expect(out.status).toBe(200);

    expect((await api().get('/api/auth/me').set(bearer(deviceA.access_token))).status).toBe(401);
    expect((await api().post('/api/auth/refresh').send({ refresh_token: deviceA.refresh_token })).status).toBe(401);
    expect((await api().get('/api/auth/me').set(bearer(deviceB.access_token))).status).toBe(200);
  });

  test('logout from all devices ends every session', async () => {
    const deviceA = await login(ACCOUNTS.STUDENT_2);
    const deviceB = await login(ACCOUNTS.STUDENT_2);
    const out = await api().post('/api/auth/logout').set(bearer(deviceA.access_token)).send({ all_devices: true });
    expect(out.status).toBe(200);
    expect((await api().get('/api/auth/me').set(bearer(deviceB.access_token))).status).toBe(401);
    expect((await api().post('/api/auth/refresh').send({ refresh_token: deviceB.refresh_token })).status).toBe(401);
  });

  test('logout requires a token', async () => {
    expect((await api().post('/api/auth/logout').send({})).status).toBe(401);
  });
});

describe('own profile', () => {
  test('GET /me returns the profile and live permissions', async () => {
    const { access_token: token } = await login(ACCOUNTS.STUDENT);
    const res = await api().get('/api/auth/me').set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ email: ACCOUNTS.STUDENT, role: 'STUDENT' });
    expect(res.body.data.student_profile.roll_number).toBe('102103001');
    expect(res.body.data.permissions).toContain('equipment.request');
    expect(res.body.data.permissions).not.toContain('equipment.issue');
  });

  test('coach profile lists their sports', async () => {
    const { access_token: token } = await login(ACCOUNTS.COACH_2);
    const res = await api().get('/api/auth/me').set(bearer(token));
    expect(res.body.data.coach_sports.map((s) => s.name)).toEqual(['Athletics', 'Football']);
  });

  test('PATCH /me updates allowed fields', async () => {
    const { access_token: token } = await login(ACCOUNTS.STUDENT);
    const res = await api().patch('/api/auth/me').set(bearer(token)).send({ phone: '9123456789' });
    expect(res.status).toBe(200);
    expect(res.body.data.phone).toBe('9123456789');
  });

  test('PATCH /me cannot change role, email or status', async () => {
    const { access_token: token, user } = await login(ACCOUNTS.STUDENT);
    for (const body of [{ role: 'ADMIN' }, { email: 'x@thapar.edu' }, { account_status: 'ACTIVE' }, {}]) {
      const res = await api().patch('/api/auth/me').set(bearer(token)).send(body);
      expect(res.status).toBe(400);
    }
    const { rows } = await db.query(
      'SELECT r.code FROM users u JOIN roles r USING (role_id) WHERE user_id = $1', [user.user_id]);
    expect(rows[0].code).toBe('STUDENT');
  });

  test('pending coach can read /me but cannot update it', async () => {
    const { access_token: token } = await login(ACCOUNTS.COACH_PENDING);
    expect((await api().get('/api/auth/me').set(bearer(token))).status).toBe(200);
    const res = await api().patch('/api/auth/me').set(bearer(token)).send({ name: 'Changed' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_PENDING');
  });
});

describe('change password', () => {
  const email = 'rohit@thapar.edu';

  test('wrong current password is rejected', async () => {
    const { access_token: token } = await login(email);
    const res = await api().patch('/api/auth/me/password').set(bearer(token))
      .send({ current_password: 'Wrong1234', new_password: 'NewPass123' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('WRONG_PASSWORD');
  });

  test('success signs out everywhere and the new password works', async () => {
    const { access_token: token, refresh_token: refreshToken } = await login(email);
    const res = await api().patch('/api/auth/me/password').set(bearer(token))
      .send({ current_password: PASSWORD, new_password: 'NewPass123' });
    expect(res.status).toBe(200);
    expect((await api().get('/api/auth/me').set(bearer(token))).status).toBe(401);
    expect((await api().post('/api/auth/refresh').send({ refresh_token: refreshToken })).status).toBe(401);
    expect((await api().post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(401);
    await login(email, 'NewPass123');
  });
});

describe('misc', () => {
  test('health check', async () => {
    const res = await api().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
  });

  test('unknown route returns JSON 404', async () => {
    const res = await api().get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
  });
});
