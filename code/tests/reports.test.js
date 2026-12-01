'use strict';

// Phase 5: dashboards, reports, audit log and scheduled jobs.

const { db, resetDb, userId } = require('./helpers/db');
const { api, tokenFor, bearer, ACCOUNTS } = require('./helpers/api');
const housekeeping = require('../src/services/housekeepingService');
const { runJob } = require('../src/jobs');

const t = {};
const ids = {};
const as = (who) => ({
  get: (url) => api().get(url).set(bearer(t[who])),
  post: (url, body) => api().post(url).set(bearer(t[who])).send(body),
});
const notified = async (uid, type) => (await db.query(
  `SELECT 1 FROM notifications n JOIN notification_recipients r USING (notification_id) WHERE r.user_id = $1 AND n.notification_type = $2`,
  [uid, type])).rowCount;

beforeAll(async () => {
  await resetDb({ seed: true });
  for (const [k, email] of Object.entries({
    aman: 'aman@thapar.edu', sneha: 'sneha@thapar.edu', coach: ACCOUNTS.COACH, officer: ACCOUNTS.SPORTS_OFFICER,
    maint: ACCOUNTS.MAINTENANCE_STAFF, admin: ACCOUNTS.ADMIN,
  })) {
    t[k] = await tokenFor(email);
    ids[k] = await userId(email);
  }
  ids.football = (await db.query(`SELECT equipment_id FROM equipment WHERE name = 'Football (Size 5)'`)).rows[0].equipment_id;
});
afterAll(async () => {
  await db.pool.end();
});

describe('dashboards', () => {
  test.each([
    ['aman', 'STUDENT', ['equipment', 'upcoming_bookings', 'teams', 'team_sessions', 'pending_invitations']],
    ['coach', 'COACH', ['teams', 'auditions', 'upcoming_bookings', 'equipment']],
    ['officer', 'SPORTS_OFFICER', ['equipment', 'bookings', 'maintenance', 'unpaid_fines', 'open_feedback']],
    ['maint', 'MAINTENANCE_STAFF', ['my_work', 'unassigned', 'completed_last_30_days']],
    ['admin', 'ADMIN', ['users', 'pending_coach_approvals', 'operations']],
  ])('%s gets the %s dashboard', async (who, role, keys) => {
    const res = await as(who).get('/api/reports/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe(role);
    for (const k of keys) expect(res.body.data).toHaveProperty(k);
  });

  test('dashboard numbers come from the database', async () => {
    const student = await as('aman').get('/api/reports/dashboard');
    expect(student.body.data.teams.map((x) => x.name)).toEqual(['TIET Cricket XI']);
    const officer = await as('officer').get('/api/reports/dashboard');
    const { rows } = await db.query(`SELECT sum(total_quantity) AS n FROM equipment WHERE status = 'ACTIVE'`);
    expect(officer.body.data.equipment.total_units).toBe(Number(rows[0].n));
    const admin = await as('admin').get('/api/reports/dashboard');
    expect(admin.body.data.pending_coach_approvals).toBe(1);
    expect(admin.body.data.users.find((u) => u.role === 'STUDENT')).toMatchObject({ total: 5, deactivated: 1 });
  });
});

describe('student team sessions', () => {
  test("a coach's team booking shows as a practice session for team members only", async () => {
    const { rows } = await db.query(
      `SELECT (SELECT team_id FROM teams WHERE name = 'TIET Cricket XI') AS team_id,
              (SELECT facility_id FROM facilities WHERE name = 'Main Cricket Ground') AS facility_id,
              to_char((now() AT TIME ZONE 'Asia/Kolkata')::date + 3, 'YYYY-MM-DD') AS day`,
    );
    const { team_id: teamId, facility_id: facilityId, day } = rows[0];
    const booked = await as('coach').post('/api/bookings', {
      facility_id: facilityId, date: day, start_time: '16:00', end_time: '18:00', team_id: teamId, purpose: 'Nets practice',
    });
    expect(booked.status).toBe(201);

    const member = await as('aman').get('/api/reports/dashboard');
    expect(member.body.data.team_sessions).toEqual([
      expect.objectContaining({
        booking_id: booked.body.data.booking_id, team_name: 'TIET Cricket XI', facility_name: 'Main Cricket Ground',
        date: day, start_time: '16:00', end_time: '18:00', purpose: 'Nets practice',
      }),
    ]);
    const outsider = await as('sneha').get('/api/reports/dashboard');
    expect(outsider.body.data.team_sessions).toEqual([]);

    // A cancelled session disappears.
    await api().patch(`/api/bookings/${booked.body.data.booking_id}/cancel`).set(bearer(t.coach)).send({});
    const after = await as('aman').get('/api/reports/dashboard');
    expect(after.body.data.team_sessions).toEqual([]);
  });
});

describe('reports', () => {
  test('equipment report reflects requests and inventory', async () => {
    await as('aman').post('/api/equipment-requests', { equipment_id: ids.football });
    const res = await as('officer').get('/api/reports/equipment');
    expect(res.status).toBe(200);
    expect(res.body.data.inventory).toHaveLength(11);
    expect(res.body.data.requests_by_status.ACCEPTED).toBe(1);
    expect(res.body.data.most_requested[0].name).toBe('Football (Size 5)');
  });

  test('booking, maintenance and fine reports', async () => {
    for (const r of ['bookings', 'maintenance', 'fines']) {
      const res = await as('admin').get(`/api/reports/${r}?from=2026-01-01&to=2026-12-31`);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ from: '2026-01-01', to: '2026-12-31' });
    }
    const b = await as('officer').get('/api/reports/bookings');
    expect(b.body.data.by_facility).toHaveLength(7);
  });

  test('bookings report has one row per day, counting bookings on their local start date', async () => {
    const { rows } = await db.query(
      `SELECT (SELECT facility_id FROM facilities WHERE name = 'Badminton Court 1') AS fid,
              to_char((now() AT TIME ZONE 'Asia/Kolkata')::date + 2, 'YYYY-MM-DD') AS day,
              to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS today,
              to_char((now() AT TIME ZONE 'Asia/Kolkata')::date + 6, 'YYYY-MM-DD') AS week`,
    );
    const { fid, day, today, week } = rows[0];
    const a = await as('aman').post('/api/bookings', { facility_id: fid, date: day, start_time: '07:00', end_time: '08:00' });
    const s = await as('sneha').post('/api/bookings', { facility_id: fid, date: day, start_time: '09:00', end_time: '10:00' });
    expect([a.status, s.status]).toEqual([201, 201]);
    await api().patch(`/api/bookings/${s.body.data.booking_id}/cancel`).set(bearer(t.sneha)).send({});

    const res = await as('officer').get(`/api/reports/bookings?from=${today}&to=${week}`);
    const days = res.body.data.by_day;
    expect(days).toHaveLength(7);
    expect(days[0].date).toBe(today);
    expect(days.find((d) => d.date === day)).toEqual({ date: day, bookings: 2, used: 1, cancelled: 1, no_shows: 0 });
    // Every day matches a direct count of bookings starting on that local date.
    const direct = await db.query(
      `SELECT to_char(starts_at::date, 'YYYY-MM-DD') AS date, count(*)::int AS n FROM bookings
       WHERE starts_at::date BETWEEN $1::date AND $2::date GROUP BY 1`, [today, week],
    );
    const byDate = Object.fromEntries(direct.rows.map((r) => [r.date, r.n]));
    for (const d of days) expect(d.bookings).toBe(byDate[d.date] || 0);

    await api().patch(`/api/bookings/${a.body.data.booking_id}/cancel`).set(bearer(t.aman)).send({});
  });

  test('the daily series is capped at 366 days', async () => {
    const res = await as('admin').get('/api/reports/bookings?from=2020-01-01&to=2026-12-31');
    expect(res.body.data.by_day).toHaveLength(366);
  });

  test('user report is admin-only; reports are closed to students, coaches and maintenance', async () => {
    expect((await as('admin').get('/api/reports/users')).status).toBe(200);
    expect((await as('officer').get('/api/reports/users')).status).toBe(403);
    for (const who of ['aman', 'coach', 'maint']) expect((await as(who).get('/api/reports/equipment')).status).toBe(403);
  });

  test('invalid ranges are rejected', async () => {
    expect((await as('officer').get('/api/reports/equipment?from=2026-12-31&to=2026-01-01')).status).toBe(400);
  });
});

describe('audit log', () => {
  test('admin can search the audit log', async () => {
    const res = await as('admin').get('/api/audit-logs?action=equipment_requested');
    expect(res.status).toBe(200);
    expect(res.body.data[0]).toMatchObject({ action: 'EQUIPMENT_REQUESTED', actor_name: 'Aman Gupta', entity_type: 'equipment_request' });
  });

  test('nobody else can read it', async () => {
    for (const who of ['officer', 'coach', 'aman', 'maint']) expect((await as(who).get('/api/audit-logs')).status).toBe(403);
  });
});

describe('scheduled jobs', () => {
  test('expired equipment requests notify the requester', async () => {
    await db.query(`UPDATE equipment_requests SET expires_at = now() - interval '1 minute' WHERE user_id = $1`, [ids.aman]);
    expect(await runJob('expire-equipment-requests')).toBe(1);
    expect(await notified(ids.aman, 'EQUIPMENT_REQUEST_EXPIRED')).toBe(1);
    expect(await runJob('expire-equipment-requests')).toBe(0); // idempotent
  });

  test('expired invitations notify the student and the coach', async () => {
    const team = (await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Cricket XI'`)).rows[0].team_id;
    await db.query(`INSERT INTO team_invitations (team_id, student_id, invited_by, expires_at) VALUES ($1,$2,$3, now() - interval '1 minute')`,
      [team, ids.sneha, ids.coach]);
    expect(await runJob('expire-team-invitations')).toBe(1);
    expect(await notified(ids.sneha, 'TEAM_INVITATION_EXPIRED')).toBe(1);
    expect(await notified(ids.coach, 'TEAM_INVITATION_EXPIRED')).toBe(1);
  });

  test('auditions close at the deadline and the coach is told how many applied', async () => {
    await db.query(`UPDATE selection_events SET registration_deadline = now() - interval '1 minute'`);
    expect(await runJob('close-due-auditions')).toBe(1);
    const { rows } = await db.query(`SELECT n.message FROM notifications n JOIN notification_recipients r USING (notification_id)
      WHERE r.user_id = $1 AND n.notification_type = 'AUDITION_REGISTRATION_CLOSED'`, [ids.coach]);
    expect(rows[0].message).toMatch(/1 applicant/);
  });

  test('overdue items are flagged with a notice, and reminders go out once a day', async () => {
    const req = await as('sneha').post('/api/equipment-requests', { equipment_id: ids.football });
    const issue = await as('officer').post('/api/equipment-issues', { request_id: req.body.data.request_id });
    await db.query(`UPDATE equipment_issues SET due_at = now() - interval '1 hour' WHERE issue_id = $1`, [issue.body.data.issue_id]);
    expect(await runJob('mark-overdue-equipment')).toBe(1);
    expect(await notified(ids.sneha, 'EQUIPMENT_OVERDUE')).toBe(1);
    expect(await runJob('overdue-reminders')).toBe(0); // already notified today
    await db.query(`UPDATE equipment_issues SET last_overdue_notice = now() - interval '1 day' WHERE issue_id = $1`, [issue.body.data.issue_id]);
    expect(await runJob('overdue-reminders')).toBe(1);
  });

  test('old bookings are completed; recent ones stay open for no-show marking', async () => {
    const { rows: [f] } = await db.query(`SELECT facility_id FROM facilities LIMIT 1`);
    await db.query(`INSERT INTO bookings (user_id, facility_id, starts_at, ends_at) VALUES
      ($1,$2, now() - interval '3 days', now() - interval '3 days' + interval '1 hour'),
      ($1,$2, now() - interval '3 hours', now() - interval '2 hours')`, [ids.aman, f.facility_id]);
    expect(await housekeeping.completePastBookings()).toBe(1);
  });

  test('unknown job names are rejected', async () => {
    await expect(runJob('nope')).rejects.toThrow(/Unknown job/);
  });
});
