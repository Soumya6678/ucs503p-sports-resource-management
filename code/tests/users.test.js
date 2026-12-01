'use strict';

// Phase 4.1: admin user management, coach approval, role permissions, sports, settings.

const { db, resetDb, userId } = require('./helpers/db');
const { api, tokenFor, login, bearer, ACCOUNTS } = require('./helpers/api');

let admin;
let student;

beforeAll(async () => {
  await resetDb({ seed: true });
  admin = await tokenFor(ACCOUNTS.ADMIN);
  student = await tokenFor(ACCOUNTS.STUDENT);
});
afterAll(async () => {
  await db.pool.end();
});

const as = (token) => ({
  get: (url) => api().get(url).set(bearer(token)),
  post: (url, body) => api().post(url).set(bearer(token)).send(body),
  put: (url, body) => api().put(url).set(bearer(token)).send(body),
  patch: (url, body) => api().patch(url).set(bearer(token)).send(body),
});

describe('list and view users', () => {
  test('admin lists users with pagination and filters', async () => {
    const res = await as(admin).get('/api/users?role=STUDENT&limit=2');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta).toMatchObject({ page: 1, limit: 2, total: 5 });
    expect(res.body.data.every((u) => u.role === 'STUDENT')).toBe(true);
  });

  test('search by name, email or roll number', async () => {
    const res = await as(admin).get('/api/users?search=102103002');
    expect(res.body.data.map((u) => u.email)).toEqual(['sneha@thapar.edu']);
  });

  test('student cannot list users', async () => {
    expect((await as(student).get('/api/users')).status).toBe(403);
  });

  test('view one user; unknown id is 404; bad id is 400', async () => {
    const id = await userId('sneha@thapar.edu');
    expect((await as(admin).get(`/api/users/${id}`)).body.data.email).toBe('sneha@thapar.edu');
    expect((await as(admin).get('/api/users/999999')).status).toBe(404);
    expect((await as(admin).get('/api/users/abc')).status).toBe(400);
  });
});

describe('create user', () => {
  test('creates a sports officer with any email domain', async () => {
    const res = await as(admin).post('/api/users', {
      name: 'Second Officer', email: 'officer2@example.com', password: 'Officer123', role: 'SPORTS_OFFICER',
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ role: 'SPORTS_OFFICER', account_status: 'ACTIVE' });
    await login('officer2@example.com', 'Officer123');
    const a = await db.query(`SELECT 1 FROM audit_logs WHERE action = 'USER_CREATED' AND entity_id = $1`, [res.body.data.user_id]);
    expect(a.rowCount).toBe(1);
  });

  test('admin-created coach is active with approved sports', async () => {
    const { rows } = await db.query(`SELECT sport_id FROM sports WHERE name = 'Badminton'`);
    const res = await as(admin).post('/api/users', {
      name: 'Badminton Coach', email: 'coach.badminton@thapar.edu', password: 'Coach1234', role: 'COACH', sport_ids: [rows[0].sport_id],
    });
    expect(res.status).toBe(201);
    expect(res.body.data.account_status).toBe('ACTIVE');
    expect(res.body.data.coach_sports[0].status).toBe('APPROVED');
  });

  test('student needs a profile and a college email', async () => {
    const base = { name: 'S', email: 'stud@thapar.edu', password: 'Secret123', role: 'STUDENT' };
    expect((await as(admin).post('/api/users', base)).status).toBe(400);
    const res = await as(admin).post('/api/users', {
      ...base, email: 'stud@gmail.com', roll_number: 'R123', department: 'CSE', year: 1, gender: 'MALE',
    });
    expect(res.status).toBe(400);
  });

  test('duplicate email is 409', async () => {
    const res = await as(admin).post('/api/users', { name: 'Dup', email: 'officer@thapar.edu', password: 'Secret123', role: 'SPORTS_OFFICER' });
    expect(res.status).toBe(409);
  });
});

describe('edit user', () => {
  test('admin edits name and student profile, with audit before/after', async () => {
    const id = await userId('kavya@thapar.edu');
    const res = await as(admin).put(`/api/users/${id}`, { name: 'Kavya N', year: 6 });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Kavya N');
    expect(res.body.data.student_profile.year).toBe(6); // M.Tech
    const { rows } = await db.query(`SELECT before_data, after_data FROM audit_logs WHERE action = 'USER_UPDATED' AND entity_id = $1`, [id]);
    expect(rows[0].before_data.name).toBe('Kavya Nair');
  });

  test('profile fields cannot be set on a non-student', async () => {
    const id = await userId('officer@thapar.edu');
    expect((await as(admin).put(`/api/users/${id}`, { year: 2 })).status).toBe(422);
  });

  test('changing email ends that user\'s sessions', async () => {
    const id = await userId('rohit@thapar.edu');
    const token = await tokenFor('rohit@thapar.edu');
    const res = await as(admin).put(`/api/users/${id}`, { email: 'rohit.j@thapar.edu' });
    expect(res.status).toBe(200);
    expect((await as(token).get('/api/auth/me')).status).toBe(401);
    await login('rohit.j@thapar.edu');
  });
});

describe('account status', () => {
  test('deactivating releases future bookings and requests, and blocks login', async () => {
    const id = await userId('kavya@thapar.edu');
    const token = await tokenFor('kavya@thapar.edu');
    const { rows: [f] } = await db.query(`SELECT facility_id FROM facilities LIMIT 1`);
    await db.query(`INSERT INTO bookings (user_id, facility_id, starts_at, ends_at)
                    VALUES ($1,$2, now() + interval '1 day', now() + interval '1 day 1 hour')`, [id, f.facility_id]);

    const res = await as(admin).patch(`/api/users/${id}/status`, { status: 'DEACTIVATED', reason: 'Graduated' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.account_status).toBe('DEACTIVATED');
    expect(res.body.data.released.bookings_cancelled).toBe(1);
    expect((await as(token).get('/api/auth/me')).status).toBe(401);
    expect((await api().post('/api/auth/login').send({ email: 'kavya@thapar.edu', password: 'Password@123' })).status).toBe(403);

    const back = await as(admin).patch(`/api/users/${id}/status`, { status: 'ACTIVE' });
    expect(back.status).toBe(200);
    await login('kavya@thapar.edu');
  });

  test('admin cannot deactivate themselves', async () => {
    const id = await userId(ACCOUNTS.ADMIN);
    expect((await as(admin).patch(`/api/users/${id}/status`, { status: 'DEACTIVATED' })).status).toBe(422);
  });

  test('pending coach must be approved via coach-sports, not status', async () => {
    const id = await userId(ACCOUNTS.COACH_PENDING);
    const res = await as(admin).patch(`/api/users/${id}/status`, { status: 'ACTIVE' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('USE_COACH_APPROVAL');
  });
});

describe('year of study', () => {
  test('1–4, M.Tech (6) and PhD (7) are accepted; 5 is not', async () => {
    const id = await userId('sneha@thapar.edu');
    for (const year of [1, 4, 6, 7]) {
      expect((await as(admin).put(`/api/users/${id}`, { year })).status).toBe(200);
    }
    for (const year of [0, 5, 8]) {
      const res = await as(admin).put(`/api/users/${id}`, { year });
      expect(res.status).toBe(400);
    }
    // The database refuses year 5 too, even if validation were bypassed.
    await expect(db.query('UPDATE student_profiles SET year = 5 WHERE user_id = $1', [id])).rejects.toThrow();
    await as(admin).put(`/api/users/${id}`, { year: 3 });
  });
});

describe('password reset by admin', () => {
  test('sets a new password, ends old sessions, notifies and audits without the password', async () => {
    const id = await userId('sneha@thapar.edu');
    const old = await tokenFor('sneha@thapar.edu');

    const res = await as(admin).patch(`/api/users/${id}/password`, { new_password: 'Temp1234x' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ reset: true });

    expect((await as(old).get('/api/auth/me')).status).toBe(401);
    expect((await api().post('/api/auth/login').send({ email: 'sneha@thapar.edu', password: 'Password@123' })).status).toBe(401);
    const fresh = (await login('sneha@thapar.edu', 'Temp1234x')).access_token;

    const { rows: [n] } = await db.query(
      `SELECT n.notification_type FROM notifications n
       JOIN notification_recipients r ON r.notification_id = n.notification_id
       WHERE r.user_id = $1 ORDER BY n.notification_id DESC LIMIT 1`, [id]);
    expect(n.notification_type).toBe('PASSWORD_RESET');
    const { rows: [a] } = await db.query(
      `SELECT * FROM audit_logs WHERE action = 'PASSWORD_RESET' AND entity_id = $1`, [id]);
    expect(JSON.stringify(a)).not.toContain('Temp1234x');

    // Put the demo password back for later tests.
    const restored = await as(fresh).patch('/api/auth/me/password', { current_password: 'Temp1234x', new_password: 'Password@123' });
    expect(restored.status).toBe(200);
  });

  test('rejects weak passwords, self-reset, unknown users and non-admins', async () => {
    const id = await userId('sneha@thapar.edu');
    const weak = await as(admin).patch(`/api/users/${id}/password`, { new_password: 'short' });
    expect(weak.status).toBe(400);
    const self = await as(admin).patch(`/api/users/${await userId(ACCOUNTS.ADMIN)}/password`, { new_password: 'Temp1234x' });
    expect(self.status).toBe(422);
    expect(self.body.error.code).toBe('CANNOT_CHANGE_SELF');
    expect((await as(admin).patch('/api/users/99999/password', { new_password: 'Temp1234x' })).status).toBe(404);
    expect((await as(student).patch(`/api/users/${id}/password`, { new_password: 'Temp1234x' })).status).toBe(403);
  });
});

describe('coach approval', () => {
  test('approving a sport activates a pending coach and notifies them', async () => {
    const id = await userId(ACCOUNTS.COACH_PENDING);
    const token = await tokenFor(ACCOUNTS.COACH_PENDING);
    // Before approval the coach cannot use coach features.
    expect((await as(token).patch('/api/auth/me', { name: 'X Y' })).status).toBe(403);

    const { rows } = await db.query(`SELECT sport_id FROM sports WHERE name = 'Basketball'`);
    const res = await as(admin).patch(`/api/users/${id}/coach-sports`, { decisions: [{ sport_id: rows[0].sport_id, status: 'APPROVED' }] });
    expect(res.status).toBe(200);
    expect(res.body.data.account_status).toBe('ACTIVE');

    // Same token now works, because status is read live.
    expect((await as(token).patch('/api/auth/me', { name: 'Coach Approved' })).status).toBe(200);
    const n = await db.query(`SELECT 1 FROM notifications n JOIN notification_recipients r USING (notification_id)
                              WHERE n.notification_type = 'COACH_APPROVAL_DECIDED' AND r.user_id = $1`, [id]);
    expect(n.rowCount).toBe(1);
  });

  test('rejecting every sport of a pending coach deactivates the registration', async () => {
    const reg = await api().post('/api/auth/register/coach').send({
      name: 'Reject Me', email: 'reject.me@thapar.edu', password: 'Coach1234', phone: '9876500000', sport_ids: [1],
    });
    const id = reg.body.data.user.user_id;
    const res = await as(admin).patch(`/api/users/${id}/coach-sports`, { decisions: [{ sport_id: 1, status: 'REJECTED' }] });
    expect(res.body.data.account_status).toBe('DEACTIVATED');
  });

  test('cannot reject a sport the coach has active teams in', async () => {
    const id = await userId(ACCOUNTS.COACH); // cricket coach with TIET Cricket XI
    const { rows } = await db.query(`SELECT sport_id FROM sports WHERE name = 'Cricket'`);
    const res = await as(admin).patch(`/api/users/${id}/coach-sports`, { decisions: [{ sport_id: rows[0].sport_id, status: 'REJECTED' }] });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('COACH_HAS_TEAMS');
  });

  test('only coaches can have coach sports', async () => {
    const id = await userId('sneha@thapar.edu');
    expect((await as(admin).patch(`/api/users/${id}/coach-sports`, { decisions: [{ sport_id: 1, status: 'APPROVED' }] })).status).toBe(422);
  });
});

describe('role changes', () => {
  test('changing role forces re-login and is audited', async () => {
    const id = await userId('maintenance2@thapar.edu');
    const token = await tokenFor('maintenance2@thapar.edu');
    const res = await as(admin).patch(`/api/users/${id}/role`, { role: 'SPORTS_OFFICER' });
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe('SPORTS_OFFICER');
    expect((await as(token).get('/api/auth/me')).status).toBe(401);
    const a = await db.query(`SELECT before_data, after_data FROM audit_logs WHERE action = 'ROLE_CHANGED' AND entity_id = $1`, [id]);
    expect(a.rows[0]).toEqual({ before_data: { role: 'MAINTENANCE_STAFF' }, after_data: { role: 'SPORTS_OFFICER' } });
  });

  test('a staff member without a student profile cannot become a student', async () => {
    const id = await userId('officer@thapar.edu');
    const res = await as(admin).patch(`/api/users/${id}/role`, { role: 'STUDENT' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PROFILE_REQUIRED');
  });

  test('a coach with active teams cannot change role', async () => {
    const id = await userId(ACCOUNTS.COACH);
    expect((await as(admin).patch(`/api/users/${id}/role`, { role: 'SPORTS_OFFICER' })).body.error.code).toBe('COACH_HAS_TEAMS');
  });

  test('admin cannot change their own role', async () => {
    const id = await userId(ACCOUNTS.ADMIN);
    expect((await as(admin).patch(`/api/users/${id}/role`, { role: 'STUDENT' })).status).toBe(422);
  });
});

describe('role permissions', () => {
  test('admin can change a role\'s permissions; it applies immediately', async () => {
    const { rows: [r] } = await db.query(`SELECT role_id FROM roles WHERE code = 'MAINTENANCE_STAFF'`);
    const res = await as(admin).put(`/api/roles/${r.role_id}/permissions`, {
      permissions: ['profile.own', 'equipment.view', 'facility.view', 'maintenance.work', 'feedback.submit', 'reports.view'],
    });
    expect(res.status).toBe(200);
    expect(res.body.data.permissions).toContain('reports.view');
  });

  test('admin cannot strip roles.manage from ADMIN', async () => {
    const { rows: [r] } = await db.query(`SELECT role_id FROM roles WHERE code = 'ADMIN'`);
    const res = await as(admin).put(`/api/roles/${r.role_id}/permissions`, { permissions: ['profile.own'] });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('ADMIN_LOCKOUT');
  });

  test('unknown permission codes are rejected', async () => {
    const { rows: [r] } = await db.query(`SELECT role_id FROM roles WHERE code = 'STUDENT'`);
    expect((await as(admin).put(`/api/roles/${r.role_id}/permissions`, { permissions: ['fly.planes'] })).status).toBe(400);
  });
});

describe('sports', () => {
  test('public list shows active sports only', async () => {
    const res = await api().get('/api/sports');
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(8);
  });

  test('include_inactive requires admin', async () => {
    expect((await api().get('/api/sports?include_inactive=true')).status).toBe(401);
    expect((await as(student).get('/api/sports?include_inactive=true')).status).toBe(403);
    expect((await as(admin).get('/api/sports?include_inactive=true')).status).toBe(200);
  });

  test('admin creates, renames and deactivates a sport', async () => {
    const res = await as(admin).post('/api/sports', { name: 'Kabaddi' });
    expect(res.status).toBe(201);
    expect((await as(admin).post('/api/sports', { name: 'kabaddi' })).status).toBe(409);
    const upd = await as(admin).put(`/api/sports/${res.body.data.sport_id}`, { is_active: false });
    expect(upd.body.data.is_active).toBe(false);
    expect((await api().get('/api/sports')).body.data.some((s) => s.name === 'Kabaddi')).toBe(false);
  });
});

describe('system settings', () => {
  test('admin reads and changes a setting with type checks', async () => {
    expect((await as(admin).get('/api/settings')).body.data.length).toBeGreaterThan(10);
    expect((await as(admin).put('/api/settings/booking.max_hours_student', { value: 3 })).status).toBe(200);
    expect((await as(admin).put('/api/settings/booking.max_hours_student', { value: '3' })).status).toBe(400);
    expect((await as(admin).put('/api/settings/booking.max_hours_student', { value: -1 })).status).toBe(400);
    expect((await as(admin).put('/api/settings/booking.open_time', { value: '25:00' })).status).toBe(400);
    expect((await as(admin).put('/api/settings/booking.open_time', { value: '22:00' })).status).toBe(400);
    expect((await as(admin).put('/api/settings/nope.key', { value: 1 })).status).toBe(404);
  });

  test('non-admin cannot read settings', async () => {
    expect((await as(student).get('/api/settings')).status).toBe(403);
  });
});
