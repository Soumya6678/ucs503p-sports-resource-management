'use strict';

// Phase 5: damage reports and the maintenance workflow.

const { db, resetDb, userId } = require('./helpers/db');
const { api, tokenFor, bearer, ACCOUNTS } = require('./helpers/api');

const t = {};
const ids = {};

const as = (who) => ({
  get: (url) => api().get(url).set(bearer(t[who])),
  post: (url, body) => api().post(url).set(bearer(t[who])).send(body),
  patch: (url, body) => api().patch(url).set(bearer(t[who])).send(body || {}),
});
const counters = async (id) => {
  const { rows: [e] } = await db.query('SELECT * FROM equipment WHERE equipment_id = $1', [id]);
  return { total: e.total_quantity, available: e.available_quantity, issued: e.issued_quantity, maintenance: e.maintenance_quantity };
};
const notified = async (uid, type) => (await db.query(
  `SELECT 1 FROM notifications n JOIN notification_recipients r USING (notification_id) WHERE r.user_id = $1 AND n.notification_type = $2`,
  [uid, type])).rowCount;

beforeAll(async () => {
  await resetDb({ seed: true });
  t.officer = await tokenFor(ACCOUNTS.SPORTS_OFFICER);
  t.m1 = await tokenFor('maintenance1@thapar.edu');
  t.m2 = await tokenFor('maintenance2@thapar.edu');
  t.admin = await tokenFor(ACCOUNTS.ADMIN);
  t.coach = await tokenFor(ACCOUNTS.COACH);
  t.aman = await tokenFor('aman@thapar.edu');
  t.sneha = await tokenFor('sneha@thapar.edu');
  ids.m1 = await userId('maintenance1@thapar.edu');
  ids.m2 = await userId('maintenance2@thapar.edu');
  ids.aman = await userId('aman@thapar.edu');
  ids.football = (await db.query(`SELECT equipment_id FROM equipment WHERE name = 'Football (Size 5)'`)).rows[0].equipment_id;
  ids.racket = (await db.query(`SELECT equipment_id FROM equipment WHERE name = 'Badminton Racket'`)).rows[0].equipment_id;
  ids.court = (await db.query(`SELECT facility_id FROM facilities WHERE name = 'Basketball Court A'`)).rows[0].facility_id;
});
afterAll(async () => {
  await db.pool.end();
});

describe('reporting damage', () => {
  test('student reports damaged equipment: units leave the store at once, staff are notified', async () => {
    const before = await counters(ids.football);
    const res = await as('aman').post('/api/maintenance', { equipment_id: ids.football, quantity: 2, description: 'Two footballs punctured' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'REPORTED', quantity: 2, equipment_name: 'Football (Size 5)', reported_by_name: 'Aman Gupta', assigned_to: null });
    ids.footballReq = res.body.data.maintenance_id;
    expect(await counters(ids.football)).toEqual({ ...before, available: before.available - 2, maintenance: before.maintenance + 2 });
    expect(await notified(ids.m1, 'DAMAGE_REPORTED')).toBe(1);
  });

  test('coach reports a damaged facility (no stock change)', async () => {
    const res = await as('coach').post('/api/maintenance', { facility_id: ids.court, description: 'Broken hoop on the east side' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ facility_name: 'Basketball Court A', equipment_id: null });
    ids.courtReq = res.body.data.maintenance_id;
  });

  test('validation', async () => {
    expect((await as('aman').post('/api/maintenance', { description: 'Something broke' })).status).toBe(400);
    expect((await as('aman').post('/api/maintenance', { equipment_id: ids.football, facility_id: ids.court, description: 'Both' })).status).toBe(400);
    expect((await as('aman').post('/api/maintenance', { equipment_id: 99999, description: 'Unknown item' })).status).toBe(404);
    const tooMany = await as('aman').post('/api/maintenance', { equipment_id: ids.football, quantity: 500, description: 'Everything' });
    expect(tooMany.body.error.code).toBe('NOT_IN_STORE');
  });

  test('maintenance staff and admin do not file damage reports', async () => {
    expect((await as('m1').post('/api/maintenance', { facility_id: ids.court, description: 'Broken hoop' })).status).toBe(403);
    expect((await as('admin').post('/api/maintenance', { facility_id: ids.court, description: 'Broken hoop' })).status).toBe(403);
  });

  test('reporters see only their own reports', async () => {
    const mine = await as('aman').get('/api/maintenance/my-reports');
    expect(mine.body.data.map((m) => m.maintenance_id)).toEqual([ids.footballReq]);
    expect((await as('aman').get(`/api/maintenance/${ids.footballReq}`)).status).toBe(200);
    expect((await as('sneha').get(`/api/maintenance/${ids.footballReq}`)).status).toBe(404);
    expect((await as('aman').get('/api/maintenance')).status).toBe(403);
  });
});

describe('assignment', () => {
  test('staff see unassigned work and can claim it', async () => {
    const list = await as('m1').get('/api/maintenance/assigned?include_unassigned=true');
    expect(list.body.data.map((m) => m.maintenance_id)).toEqual(expect.arrayContaining([ids.footballReq, ids.courtReq]));
    const res = await as('m1').patch(`/api/maintenance/${ids.footballReq}/claim`);
    expect(res.body.data).toMatchObject({ status: 'ASSIGNED', assigned_to: ids.m1 });
    expect((await as('m2').patch(`/api/maintenance/${ids.footballReq}/claim`)).body.error.code).toBe('NOT_CLAIMABLE');
  });

  test('officer assigns to a maintenance staff member only', async () => {
    const bad = await as('officer').patch(`/api/maintenance/${ids.courtReq}/assign`, { assigned_to: ids.aman });
    expect(bad.body.error.code).toBe('INVALID_ASSIGNEE');
    const res = await as('officer').patch(`/api/maintenance/${ids.courtReq}/assign`, { assigned_to: ids.m2 });
    expect(res.body.data).toMatchObject({ status: 'ASSIGNED', assigned_to_name: 'Suresh Kumar (Maintenance)' });
    expect(await notified(ids.m2, 'MAINTENANCE_ASSIGNED')).toBe(1);
  });

  test('staff cannot assign; students cannot claim', async () => {
    expect((await as('m1').patch(`/api/maintenance/${ids.courtReq}/assign`, { assigned_to: ids.m1 })).status).toBe(403);
    expect((await as('aman').patch(`/api/maintenance/${ids.courtReq}/claim`)).status).toBe(403);
  });

  test('assigned list shows only my work by default', async () => {
    const res = await as('m2').get('/api/maintenance/assigned');
    expect(res.body.data.map((m) => m.maintenance_id)).toEqual([ids.courtReq]);
  });
});

describe('repair status', () => {
  test('only the assigned staff member may update status', async () => {
    const res = await as('m2').patch(`/api/maintenance/${ids.footballReq}/status`, { status: 'IN_PROGRESS' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_ASSIGNED');
    expect((await as('officer').patch(`/api/maintenance/${ids.footballReq}/status`, { status: 'IN_PROGRESS' })).status).toBe(403);
    expect((await as('aman').patch(`/api/maintenance/${ids.footballReq}/status`, { status: 'IN_PROGRESS' })).status).toBe(403);
  });

  test('status transitions are validated', async () => {
    const skip = await as('m1').patch(`/api/maintenance/${ids.footballReq}/status`, { status: 'REPAIRED', remarks: 'Done' });
    expect(skip.body.error.code).toBe('INVALID_TRANSITION');
    expect((await as('m1').patch(`/api/maintenance/${ids.footballReq}/status`, { status: 'IN_PROGRESS' })).body.data.status).toBe('IN_PROGRESS');
    expect((await as('m1').patch(`/api/maintenance/${ids.footballReq}/status`, { status: 'REPAIRED' })).status).toBe(400); // remarks required
  });

  test('marking repaired does NOT return items to the store yet', async () => {
    const before = await counters(ids.football);
    const res = await as('m1').patch(`/api/maintenance/${ids.footballReq}/status`, { status: 'REPAIRED', remarks: 'Patched both bladders' });
    expect(res.body.data).toMatchObject({ status: 'REPAIRED', repair_remarks: 'Patched both bladders' });
    expect(res.body.data.completed_at).toBeTruthy();
    expect(await counters(ids.football)).toEqual(before);
    expect(await notified(ids.aman, 'MAINTENANCE_STATUS_UPDATED')).toBe(1);
  });

  test('staff cannot close their own repair', async () => {
    expect((await as('m1').patch(`/api/maintenance/${ids.footballReq}/close`, { decision: 'ACCEPT' })).status).toBe(403);
  });
});

describe('closing', () => {
  test('officer can reopen a repair that is not good enough', async () => {
    const res = await as('officer').patch(`/api/maintenance/${ids.footballReq}/close`, { decision: 'REOPEN', remarks: 'Still losing air' });
    expect(res.body.data.status).toBe('IN_PROGRESS');
    expect(res.body.data.completed_at).toBeNull();
    await as('m1').patch(`/api/maintenance/${ids.footballReq}/status`, { status: 'REPAIRED', remarks: 'Replaced valves' });
  });

  test('accepting a repair puts the units back in the store', async () => {
    const before = await counters(ids.football);
    const res = await as('officer').patch(`/api/maintenance/${ids.footballReq}/close`, { decision: 'ACCEPT' });
    expect(res.body.data).toMatchObject({ status: 'CLOSED', final_outcome: 'REPAIRED' });
    expect(await counters(ids.football)).toEqual({ ...before, available: before.available + 2, maintenance: before.maintenance - 2 });
    expect((await as('officer').patch(`/api/maintenance/${ids.footballReq}/close`, { decision: 'ACCEPT' })).body.error.code).toBe('NOT_READY');
  });

  test('history keeps every status change in order', async () => {
    const res = await as('officer').get(`/api/maintenance/${ids.footballReq}`);
    expect(res.body.data.history.map((h) => h.to_status))
      .toEqual(['REPORTED', 'ASSIGNED', 'IN_PROGRESS', 'REPAIRED', 'IN_PROGRESS', 'REPAIRED', 'CLOSED']);
    expect(res.body.data.repair_remarks).toBe('Patched both bladders\nReplaced valves');
  });

  test('an irreparable item is written off when the officer closes it', async () => {
    const r = await as('sneha').post('/api/maintenance', { equipment_id: ids.racket, description: 'Frame snapped in two' });
    const id = r.body.data.maintenance_id;
    await as('m2').patch(`/api/maintenance/${id}/claim`);
    await as('m2').patch(`/api/maintenance/${id}/status`, { status: 'IN_PROGRESS' });
    await as('m2').patch(`/api/maintenance/${id}/status`, { status: 'IRREPARABLE', remarks: 'Carbon frame cracked' });
    const before = await counters(ids.racket);
    const res = await as('officer').patch(`/api/maintenance/${id}/close`, { decision: 'ACCEPT' });
    expect(res.body.data.final_outcome).toBe('IRREPARABLE');
    expect(await counters(ids.racket)).toEqual({ ...before, total: before.total - 1, maintenance: before.maintenance - 1 });
    const adj = await db.query(`SELECT change, reason FROM equipment_stock_adjustments WHERE equipment_id = $1 ORDER BY adjustment_id DESC LIMIT 1`, [ids.racket]);
    expect(adj.rows[0]).toEqual({ change: -1, reason: 'WRITE_OFF' });
  });

  test('a facility request closes without stock changes', async () => {
    await as('m2').patch(`/api/maintenance/${ids.courtReq}/status`, { status: 'IN_PROGRESS' });
    await as('m2').patch(`/api/maintenance/${ids.courtReq}/status`, { status: 'REPAIRED', remarks: 'New hoop fitted' });
    expect((await as('officer').patch(`/api/maintenance/${ids.courtReq}/close`, { decision: 'ACCEPT' })).body.data.status).toBe('CLOSED');
  });
});

describe('equipment maintenance history and oversight', () => {
  test('maintenance staff look up an equipment ID and see its repair history', async () => {
    const res = await as('m2').get(`/api/maintenance/equipment/${ids.football}`);
    expect(res.status).toBe(200);
    expect(res.body.data.equipment.name).toBe('Football (Size 5)');
    expect(res.body.data.maintenance[0].history.length).toBe(7);
    expect((await as('aman').get(`/api/maintenance/equipment/${ids.football}`)).status).toBe(403);
  });

  test('officer and admin can filter all requests', async () => {
    const res = await as('admin').get('/api/maintenance?status=CLOSED');
    expect(res.body.meta.total).toBe(3);
    expect((await as('officer').get(`/api/maintenance?equipment_id=${ids.football}`)).body.meta.total).toBe(1);
  });

  test('stock counters still balance and every change is audited', async () => {
    const bad = await db.query(`SELECT count(*) AS n FROM equipment WHERE total_quantity <> available_quantity + issued_quantity + maintenance_quantity`);
    expect(bad.rows[0].n).toBe(0);
    const { rows } = await db.query(`SELECT DISTINCT action FROM audit_logs WHERE entity_type = 'maintenance_request'`);
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(
      ['DAMAGE_REPORTED', 'MAINTENANCE_CLAIMED', 'MAINTENANCE_ASSIGNED', 'MAINTENANCE_STATUS_CHANGED', 'MAINTENANCE_REOPENED', 'MAINTENANCE_CLOSED']));
  });
});
