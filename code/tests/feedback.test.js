'use strict';

// Phase 5: feedback, suggestions and complaints.

const { db, resetDb, userId } = require('./helpers/db');
const { api, tokenFor, bearer, ACCOUNTS } = require('./helpers/api');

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
    aman: 'aman@thapar.edu', sneha: 'sneha@thapar.edu', coach: ACCOUNTS.COACH, officer: ACCOUNTS.SPORTS_OFFICER,
    maint: ACCOUNTS.MAINTENANCE_STAFF, admin: ACCOUNTS.ADMIN,
  })) {
    t[k] = await tokenFor(email);
    ids[k] = await userId(email);
  }
});
afterAll(async () => {
  await db.pool.end();
});

describe('submitting', () => {
  test('student submits feedback and gets an id back', async () => {
    const res = await as('aman').post('/api/feedback', { feedback_type: 'SUGGESTION', subject: 'More shuttlecocks', description: 'Evening slots run out of shuttles.', rating: 4 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ feedback_id: expect.any(Number), status: 'OPEN', rating: 4, user_role: 'STUDENT' });
    ids.amanFb = res.body.data.feedback_id;
  });

  test('a complaint alerts the Sports Officer', async () => {
    const res = await as('coach').post('/api/feedback', { feedback_type: 'COMPLAINT', subject: 'Ground not marked', description: 'Pitch lines missing before practice.' });
    expect(res.status).toBe(201);
    const n = await db.query(`SELECT 1 FROM notifications n JOIN notification_recipients r USING (notification_id)
                              WHERE r.user_id = $1 AND n.notification_type = 'FEEDBACK_RECEIVED'`, [ids.officer]);
    expect(n.rowCount).toBe(1);
  });

  test('maintenance staff may submit; admin may not', async () => {
    expect((await as('maint').post('/api/feedback', { feedback_type: 'FEEDBACK', subject: 'Tools', description: 'Need a new pump.' })).status).toBe(201);
    expect((await as('admin').post('/api/feedback', { feedback_type: 'FEEDBACK', subject: 'x', description: 'Admin note' })).status).toBe(403);
  });

  test('validation', async () => {
    expect((await as('aman').post('/api/feedback', { feedback_type: 'PRAISE', subject: 'Hi', description: 'Great place' })).status).toBe(400);
    expect((await as('aman').post('/api/feedback', { feedback_type: 'FEEDBACK', subject: 'Rating', description: 'Out of range', rating: 6 })).status).toBe(400);
  });
});

describe('viewing', () => {
  test('users see only their own feedback', async () => {
    const res = await as('aman').get('/api/feedback/my');
    expect(res.body.data.map((f) => f.feedback_id)).toEqual([ids.amanFb]);
    expect((await as('sneha').get(`/api/feedback/${ids.amanFb}`)).status).toBe(404);
    expect((await as('aman').get(`/api/feedback/${ids.amanFb}`)).status).toBe(200);
  });

  test('administrative feedback list is restricted to officer and admin', async () => {
    expect((await as('aman').get('/api/feedback')).status).toBe(403);
    expect((await as('coach').get('/api/feedback')).status).toBe(403);
    expect((await as('maint').get('/api/feedback')).status).toBe(403);
    const res = await as('admin').get('/api/feedback?feedback_type=COMPLAINT');
    expect(res.body.meta.total).toBe(1);
    expect((await as('officer').get('/api/feedback')).body.meta.total).toBe(3);
  });
});

describe('responding', () => {
  test('resolving needs a response; the user is notified', async () => {
    expect((await as('officer').patch(`/api/feedback/${ids.amanFb}/respond`, { status: 'RESOLVED' })).status).toBe(400);
    const res = await as('officer').patch(`/api/feedback/${ids.amanFb}/respond`, { status: 'RESOLVED', response: 'Ordered 20 more tubes.' });
    expect(res.body.data).toMatchObject({ status: 'RESOLVED', response: 'Ordered 20 more tubes.', responded_by: ids.officer });
    const n = await db.query(`SELECT 1 FROM notifications n JOIN notification_recipients r USING (notification_id)
                              WHERE r.user_id = $1 AND n.notification_type = 'FEEDBACK_RESPONDED'`, [ids.aman]);
    expect(n.rowCount).toBe(1);
  });

  test('students and coaches cannot respond', async () => {
    expect((await as('aman').patch(`/api/feedback/${ids.amanFb}/respond`, { status: 'OPEN' })).status).toBe(403);
    expect((await as('coach').patch(`/api/feedback/${ids.amanFb}/respond`, { status: 'OPEN' })).status).toBe(403);
  });
});
