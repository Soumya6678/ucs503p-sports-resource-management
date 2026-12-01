'use strict';

// Phase 5: notification inbox, sending rules and push dispatch.

const { db, resetDb, userId } = require('./helpers/db');
const { api, tokenFor, bearer, ACCOUNTS } = require('./helpers/api');
const { setPushProvider, NoopPushProvider } = require('../src/notifications/pushProvider');
const { dispatchPush } = require('../src/notifications/notificationCenter');
const { localDate, addDays } = require('../src/utils/time');

const t = {};
const ids = {};
const as = (who) => ({
  get: (url) => api().get(url).set(bearer(t[who])),
  post: (url, body) => api().post(url).set(bearer(t[who])).send(body),
  patch: (url, body) => api().patch(url).set(bearer(t[who])).send(body || {}),
});

beforeAll(async () => {
  await resetDb({ seed: true });
  for (const [k, email] of Object.entries({
    aman: 'aman@thapar.edu', sneha: 'sneha@thapar.edu', rohit: 'rohit@thapar.edu', coach: ACCOUNTS.COACH, coach2: ACCOUNTS.COACH_2,
    officer: ACCOUNTS.SPORTS_OFFICER, maint: ACCOUNTS.MAINTENANCE_STAFF, admin: ACCOUNTS.ADMIN,
  })) {
    t[k] = await tokenFor(email);
    ids[k] = await userId(email);
  }
  ids.cricketXI = (await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Cricket XI'`)).rows[0].team_id;
  ids.footballClub = (await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Football Club'`)).rows[0].team_id;
  ids.event = (await db.query(`SELECT event_id FROM selection_events LIMIT 1`)).rows[0].event_id;
});
afterAll(async () => {
  setPushProvider(new NoopPushProvider());
  await db.pool.end();
});

describe('inbox', () => {
  test('an action generates a notification in the user\'s inbox', async () => {
    const { rows } = await db.query(`SELECT facility_id FROM facilities WHERE name = 'Table Tennis Room'`);
    await as('sneha').post('/api/bookings', { facility_id: rows[0].facility_id, date: addDays(localDate(), 1), start_time: '08:00', end_time: '09:00' });
    const res = await as('sneha').get('/api/notifications');
    expect(res.status).toBe(200);
    expect(res.body.data[0]).toMatchObject({ notification_type: 'BOOKING_CONFIRMED', is_read: false });
    expect(res.body.meta.unread_count).toBe(2); // + seeded welcome message
    ids.snehaNotification = res.body.data[0].notification_id;
  });

  test('marking as read updates the unread count', async () => {
    const res = await as('sneha').patch(`/api/notifications/${ids.snehaNotification}/read`);
    expect(res.body.data.is_read).toBe(true);
    const inbox = await as('sneha').get('/api/notifications?unread_only=true');
    expect(inbox.body.meta.unread_count).toBe(1);
    expect(inbox.body.data.map((n) => n.notification_id)).not.toContain(ids.snehaNotification);
  });

  test('another user cannot read or mark someone else\'s notification', async () => {
    expect((await as('aman').patch(`/api/notifications/${ids.snehaNotification}/read`)).status).toBe(404);
    const inbox = await as('aman').get('/api/notifications');
    expect(inbox.body.data.map((n) => n.notification_id)).not.toContain(ids.snehaNotification);
  });

  test('mark all as read', async () => {
    const res = await as('sneha').patch('/api/notifications/read-all');
    expect(res.body.data.marked_read).toBe(1);
    expect((await as('sneha').get('/api/notifications')).body.meta.unread_count).toBe(0);
  });
});

describe('sending', () => {
  const msg = (audience) => ({ title: 'Practice moved', message: 'Practice moves to 6 pm today.', audience });

  test('coach messages their own team', async () => {
    const res = await as('coach').post('/api/notifications', msg({ type: 'TEAM', team_id: ids.cricketXI }));
    expect(res.status).toBe(201);
    expect(res.body.data.recipients).toBe(1); // Aman
    const inbox = await as('aman').get('/api/notifications');
    expect(inbox.body.data[0]).toMatchObject({ title: 'Practice moved', notification_type: 'COACH_ANNOUNCEMENT', created_by_name: 'Coach Arjun Singh' });
  });

  test('coach messages applicants of their audition, or all students', async () => {
    expect((await as('coach').post('/api/notifications', msg({ type: 'EVENT_APPLICANTS', event_id: ids.event }))).body.data.recipients).toBe(1);
    const all = await as('coach').post('/api/notifications', msg({ type: 'ALL_STUDENTS' }));
    const { rows } = await db.query(`SELECT count(*) AS n FROM users u JOIN roles r USING (role_id) WHERE r.code = 'STUDENT' AND u.account_status = 'ACTIVE'`);
    expect(all.body.data.recipients).toBe(rows[0].n);
  });

  test('coach limits: not another coach\'s team, not staff, not everyone', async () => {
    expect((await as('coach2').post('/api/notifications', msg({ type: 'TEAM', team_id: ids.cricketXI }))).status).toBe(403);
    expect((await as('coach2').post('/api/notifications', msg({ type: 'EVENT_APPLICANTS', event_id: ids.event }))).status).toBe(403);
    expect((await as('coach').post('/api/notifications', msg({ type: 'ALL' }))).status).toBe(403);
    expect((await as('coach').post('/api/notifications', msg({ type: 'ROLE', role: 'COACH' }))).status).toBe(403);
    const staff = await as('coach').post('/api/notifications', msg({ type: 'USERS', user_ids: [ids.aman, ids.officer] }));
    expect(staff.status).toBe(400);
    expect(staff.body.error.details.user_ids).toEqual([ids.officer]);
    expect((await as('coach').post('/api/notifications', msg({ type: 'USERS', user_ids: [ids.sneha] }))).status).toBe(201);
  });

  test('officer and admin can reach any role or everyone', async () => {
    const res = await as('officer').post('/api/notifications', msg({ type: 'ROLE', role: 'COACH' }));
    expect(res.body.data.recipients).toBe(2);
    const all = await as('admin').post('/api/notifications', { title: 'Holiday', message: 'Complex closed on Friday.', audience: { type: 'ALL' } });
    const { rows } = await db.query(`SELECT count(*) - 1 AS n FROM users WHERE account_status = 'ACTIVE'`); // minus the sender
    expect(all.body.data.recipients).toBe(rows[0].n);
    const n = await db.query(`SELECT notification_type FROM notifications WHERE notification_id = $1`, [all.body.data.notification_id]);
    expect(n.rows[0].notification_type).toBe('SYSTEM_ANNOUNCEMENT');
  });

  test('students and maintenance staff cannot send', async () => {
    expect((await as('aman').post('/api/notifications', msg({ type: 'ALL_STUDENTS' }))).status).toBe(403);
    expect((await as('maint').post('/api/notifications', msg({ type: 'ALL_STUDENTS' }))).status).toBe(403);
  });

  test('an empty audience is refused', async () => {
    const res = await as('coach2').post('/api/notifications', msg({ type: 'TEAM', team_id: ids.footballClub }));
    expect(res.body.error.code).toBe('NO_RECIPIENTS');
  });
});

describe('push delivery', () => {
  test('without a push provider nothing is claimed as delivered', async () => {
    const res = await as('officer').post('/api/notifications', { title: 'Test', message: 'Push check', audience: { type: 'USERS', user_ids: [ids.aman, ids.sneha] } });
    expect(res.body.data.push).toEqual({ attempted: 2, sent: 0, failed: 0, not_sent: 2 });
    const { rows } = await db.query(`SELECT push_status, push_attempted_at FROM notification_recipients WHERE notification_id = $1`, [res.body.data.notification_id]);
    expect(rows.every((r) => r.push_status === 'NOT_SENT' && r.push_attempted_at)).toBe(true);
  });

  test('a provider\'s results are recorded per recipient', async () => {
    setPushProvider({ send: async ({ userIds }) => ({ sent: userIds.filter((u) => u === ids.aman), failed: userIds.filter((u) => u !== ids.aman) }) });
    const res = await as('officer').post('/api/notifications', { title: 'Test 2', message: 'Push check 2', audience: { type: 'USERS', user_ids: [ids.aman, ids.sneha] } });
    expect(res.body.data.push).toMatchObject({ sent: 1, failed: 1 });
    const { rows } = await db.query(`SELECT user_id, push_status FROM notification_recipients WHERE notification_id = $1 ORDER BY user_id`, [res.body.data.notification_id]);
    expect(Object.fromEntries(rows.map((r) => [r.user_id, r.push_status]))).toEqual({ [ids.aman]: 'SENT', [ids.sneha]: 'FAILED' });
  });

  test('the dispatch job picks up automatic notifications once, and survives provider errors', async () => {
    setPushProvider({ send: async () => { throw new Error('provider down'); } });
    const first = await dispatchPush();
    expect(first.attempted).toBeGreaterThan(0);
    expect(first.failed).toBe(first.attempted);
    expect((await dispatchPush()).attempted).toBe(0);
  });
});
