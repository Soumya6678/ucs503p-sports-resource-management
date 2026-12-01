'use strict';

// Phase 4.3: equipment inventory, requests, issue, return, lost items and fines.

const { db, resetDb, userId } = require('./helpers/db');
const { api, tokenFor, bearer, ACCOUNTS } = require('./helpers/api');
const { localDate, addDays } = require('../src/utils/time');

const t = {};
const ids = {};

const as = (who) => ({
  get: (url) => api().get(url).set(bearer(t[who])),
  post: (url, body) => api().post(url).set(bearer(t[who])).send(body),
  put: (url, body) => api().put(url).set(bearer(t[who])).send(body),
  patch: (url, body) => api().patch(url).set(bearer(t[who])).send(body || {}),
  del: (url) => api().delete(url).set(bearer(t[who])),
});

const eq = async (name) => (await db.query('SELECT * FROM equipment WHERE name = $1', [name])).rows[0];
const counters = async (name) => {
  const e = await eq(name);
  return { total: e.total_quantity, available: e.available_quantity, issued: e.issued_quantity, maintenance: e.maintenance_quantity };
};

beforeAll(async () => {
  await resetDb({ seed: true });
  t.officer = await tokenFor(ACCOUNTS.SPORTS_OFFICER);
  t.maint = await tokenFor(ACCOUNTS.MAINTENANCE_STAFF);
  t.admin = await tokenFor(ACCOUNTS.ADMIN);
  t.coach = await tokenFor(ACCOUNTS.COACH);
  t.coach2 = await tokenFor(ACCOUNTS.COACH_2);
  for (const n of ['aman', 'sneha', 'rohit', 'kavya']) {
    t[n] = await tokenFor(`${n}@thapar.edu`);
    ids[n] = await userId(`${n}@thapar.edu`);
  }
  for (const n of ['Cricket Bat (English Willow)', 'Cricket Ball (Leather)', 'Volleyball', 'Training Cones', 'Football (Size 5)', 'Badminton Racket', 'Stopwatch']) {
    ids[n] = (await eq(n)).equipment_id;
  }
  ids.cricketXI = (await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Cricket XI'`)).rows[0].team_id;
  ids.footballClub = (await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Football Club'`)).rows[0].team_id;
  ids.cricket = (await db.query(`SELECT sport_id FROM sports WHERE name = 'Cricket'`)).rows[0].sport_id;
});
afterAll(async () => {
  await db.pool.end();
});

describe('viewing equipment', () => {
  test('every role can view; search, filter and paginate', async () => {
    for (const who of ['aman', 'coach', 'officer', 'maint', 'admin']) {
      expect((await as(who).get('/api/equipment')).status).toBe(200);
    }
    const res = await as('aman').get(`/api/equipment?sport_id=${ids.cricket}&limit=2`);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta.total).toBe(3);
    const search = await as('aman').get('/api/equipment?search=shuttle');
    expect(search.body.data.map((e) => e.name)).toEqual(['Shuttlecock Tube (Feather)']);
  });

  test('detail shows availability; only managers see stock history', async () => {
    const res = await as('aman').get(`/api/equipment/${ids.Volleyball}`);
    expect(res.body.data).toMatchObject({ name: 'Volleyball', total_quantity: 2, available_quantity: 2 });
    expect(res.body.data.stock_history).toBeUndefined();
    expect((await as('officer').get(`/api/equipment/${ids.Volleyball}`)).body.data.stock_history).toHaveLength(1);
    expect((await as('aman').get('/api/equipment/99999')).status).toBe(404);
  });
});

describe('managing inventory', () => {
  test('officer adds equipment; others cannot', async () => {
    const body = { name: 'Hurdles', sport_id: (await db.query(`SELECT sport_id FROM sports WHERE name = 'Athletics'`)).rows[0].sport_id,
      category: 'Training Aid', total_quantity: 0, max_per_team: 10, replacement_cost: 750 };
    expect((await as('maint').post('/api/equipment', body)).status).toBe(403);
    expect((await as('aman').post('/api/equipment', body)).status).toBe(403);
    const res = await as('officer').post('/api/equipment', body);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Hurdles', total_quantity: 0, available_quantity: 0, max_per_student: 1 });
    ids.Hurdles = res.body.data.equipment_id;
    expect((await as('officer').post('/api/equipment', body)).status).toBe(409);
  });

  test('officer edits details but cannot set quantities directly', async () => {
    const res = await as('officer').put(`/api/equipment/${ids.Hurdles}`, { replacement_cost: 800, description: 'Adjustable' });
    expect(res.body.data.replacement_cost).toBe(800);
    expect((await as('officer').put(`/api/equipment/${ids.Hurdles}`, { available_quantity: 99 })).status).toBe(400);
    const a = await db.query(`SELECT before_data FROM audit_logs WHERE action = 'EQUIPMENT_UPDATED' AND entity_id = $1`, [ids.Hurdles]);
    expect(a.rows[0].before_data.replacement_cost).toBe(750);
  });

  test('stock adjustments: purchase adds, write-off cannot exceed what is in the store', async () => {
    const res = await as('officer').patch(`/api/equipment/${ids.Hurdles}/stock`, { change: 4, reason: 'PURCHASE' });
    expect(res.body.data).toMatchObject({ total_quantity: 4, available_quantity: 4 });
    const bad = await as('officer').patch(`/api/equipment/${ids.Hurdles}/stock`, { change: -5, reason: 'WRITE_OFF' });
    expect(bad.status).toBe(422);
    expect((await as('officer').patch(`/api/equipment/${ids.Hurdles}/stock`, { change: -1, reason: 'PURCHASE' })).status).toBe(400);
    expect((await as('maint').patch(`/api/equipment/${ids.Hurdles}/stock`, { change: 1, reason: 'PURCHASE' })).status).toBe(403);
  });
});

describe('student requests', () => {
  test('request available equipment → ACCEPTED immediately, no officer approval', async () => {
    const res = await as('aman').post('/api/equipment-requests', { equipment_id: ids.Volleyball });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'ACCEPTED', requested_quantity: 1, requester_role: 'STUDENT', can_issue_now: true });
    ids.amanVolley = res.body.data.request_id;
    // stock is not reserved by a request
    expect((await counters('Volleyball')).available).toBe(2);
  });

  test('one item per sport: a second Volleyball-sport item is refused, another sport is fine', async () => {
    const again = await as('aman').post('/api/equipment-requests', { equipment_id: ids.Volleyball });
    expect(again.status).toBe(422);
    expect(again.body.error.code).toBe('ONE_ITEM_PER_SPORT');
    expect((await as('aman').post('/api/equipment-requests', { equipment_id: ids['Cricket Bat (English Willow)'] })).status).toBe(201);
    const ball = await as('aman').post('/api/equipment-requests', { equipment_id: ids['Cricket Ball (Leather)'] });
    expect(ball.body.error.code).toBe('ONE_ITEM_PER_SPORT');
  });

  test('students may request only one unit, never for a team', async () => {
    const res = await as('sneha').post('/api/equipment-requests', { equipment_id: ids['Football (Size 5)'], quantity: 2 });
    expect(res.body.error.code).toBe('QUANTITY_LIMIT_EXCEEDED');
    expect((await as('sneha').post('/api/equipment-requests', { equipment_id: ids['Football (Size 5)'], team_id: ids.cricketXI })).status).toBe(400);
  });

  test('unknown equipment is 404', async () => {
    expect((await as('sneha').post('/api/equipment-requests', { equipment_id: 99999 })).status).toBe(404);
  });

  test('officers, maintenance and admin cannot request equipment', async () => {
    for (const who of ['officer', 'maint', 'admin']) {
      expect((await as(who).post('/api/equipment-requests', { equipment_id: ids.Stopwatch })).status).toBe(403);
    }
  });

  test('two parallel requests by the same student for the same sport: only one succeeds', async () => {
    const [a, b] = await Promise.all([
      as('kavya').post('/api/equipment-requests', { equipment_id: ids['Badminton Racket'] }),
      as('kavya').post('/api/equipment-requests', { equipment_id: ids['Badminton Racket'] }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 422]);
  });

  test('My Requests shows only the student\'s own requests', async () => {
    const res = await as('aman').get('/api/equipment-requests/my');
    expect(res.body.data.every((r) => r.user_id === ids.aman)).toBe(true);
    expect(res.body.meta.total).toBe(2);
    expect((await as('sneha').get(`/api/equipment-requests/${ids.amanVolley}`)).status).toBe(404);
    expect((await as('aman').get(`/api/equipment-requests/${ids.amanVolley}`)).status).toBe(200);
    expect((await as('aman').get('/api/equipment-requests')).status).toBe(403);
  });
});

describe('coach requests', () => {
  test('coach requests for their team within the team limit', async () => {
    const res = await as('coach').post('/api/equipment-requests', { equipment_id: ids['Cricket Ball (Leather)'], team_id: ids.cricketXI });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ requester_role: 'COACH', team_name: 'TIET Cricket XI' });
    // cricket ball: max 1 per team
    const again = await as('coach').post('/api/equipment-requests', { equipment_id: ids['Cricket Ball (Leather)'], team_id: ids.cricketXI });
    expect(again.body.error.code).toBe('TEAM_LIMIT_EXCEEDED');
  });

  test('coach must name one of their own teams', async () => {
    expect((await as('coach').post('/api/equipment-requests', { equipment_id: ids['Cricket Bat (English Willow)'] })).status).toBe(400);
    const other = await as('coach').post('/api/equipment-requests', { equipment_id: ids['Training Cones'], team_id: ids.footballClub });
    expect(other.status).toBe(403);
  });

  test('more than the team limit, or more than exists', async () => {
    const res = await as('coach2').post('/api/equipment-requests', { equipment_id: ids['Training Cones'], team_id: ids.footballClub, quantity: 25 });
    expect(res.body.error.code).toBe('TEAM_LIMIT_EXCEEDED');
    await db.query(`INSERT INTO coach_sports (coach_id, sport_id, status) SELECT $1, sport_id, 'APPROVED' FROM equipment WHERE equipment_id = $2
                    ON CONFLICT DO NOTHING`, [await userId(ACCOUNTS.COACH_2), ids.Hurdles]);
    const big = await as('coach2').post('/api/equipment-requests', { equipment_id: ids.Hurdles, team_id: ids.footballClub, quantity: 6 });
    expect(big.body.error.code).toBe('EXCEEDS_INVENTORY');
  });

  test('coach asks for 3 bats → request recorded', async () => {
    const res = await as('coach').post('/api/equipment-requests', { equipment_id: ids['Cricket Bat (English Willow)'], team_id: ids.cricketXI, quantity: 3 });
    expect(res.status).toBe(201);
    ids.coachBats = res.body.data.request_id;
  });

  test('officer queue lists coach requests first', async () => {
    const res = await as('officer').get('/api/equipment-requests?open_only=true');
    expect(res.status).toBe(200);
    const roles = res.body.data.map((r) => r.requester_role);
    expect(roles.indexOf('STUDENT')).toBeGreaterThan(roles.lastIndexOf('COACH'));
  });
});

describe('issuing equipment', () => {
  test('student request is issued in full; stock moves; due tomorrow 18:00', async () => {
    expect((await as('officer').post('/api/equipment-issues', { request_id: ids.amanVolley, quantity: 0 })).status).toBe(400);
    const res = await as('officer').post('/api/equipment-issues', { request_id: ids.amanVolley });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ issued_quantity: 1, outstanding_quantity: 1, status: 'ACTIVE', issued_by_name: 'Rajesh Sharma (Sports Officer)' });
    const due = new Date(res.body.data.due_at).toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' });
    expect(due).toBe(`${addDays(localDate(), 1)} 18:00:00`);
    ids.amanVolleyIssue = res.body.data.issue_id;
    expect(await counters('Volleyball')).toEqual({ total: 2, available: 1, issued: 1, maintenance: 0 });
    const r = await db.query('SELECT status FROM equipment_requests WHERE request_id = $1', [ids.amanVolley]);
    expect(r.rows[0].status).toBe('ISSUED');
  });

  test('cannot issue the same request twice', async () => {
    expect((await as('officer').post('/api/equipment-issues', { request_id: ids.amanVolley })).body.error.code).toBe('REQUEST_NOT_OPEN');
  });

  test('student cannot be issued partially; coach can', async () => {
    const req = await as('sneha').post('/api/equipment-requests', { equipment_id: ids.Stopwatch });
    expect((await as('officer').post('/api/equipment-issues', { request_id: req.body.data.request_id, quantity: 2 })).status).toBe(422);
    const res = await as('officer').post('/api/equipment-issues', { request_id: ids.coachBats, quantity: 2 });
    expect(res.status).toBe(201);
    expect(res.body.data.issued_quantity).toBe(2);
  });

  test('only officers/admin can issue', async () => {
    const req = await as('rohit').post('/api/equipment-requests', { equipment_id: ids['Football (Size 5)'] });
    ids.rohitFootball = req.body.data.request_id;
    for (const who of ['rohit', 'coach', 'maint']) {
      expect((await as(who).post('/api/equipment-issues', { request_id: ids.rohitFootball })).status).toBe(403);
    }
  });

  test('out of stock → request is WAITLISTED and cannot be issued until stock returns', async () => {
    const s = await as('sneha').post('/api/equipment-requests', { equipment_id: ids.Volleyball });
    await as('officer').post('/api/equipment-issues', { request_id: s.body.data.request_id });
    expect((await counters('Volleyball')).available).toBe(0);

    const k = await as('kavya').post('/api/equipment-requests', { equipment_id: ids.Volleyball });
    expect(k.body.data.status).toBe('WAITLISTED');
    ids.kavyaVolley = k.body.data.request_id;
    const res = await as('officer').post('/api/equipment-issues', { request_id: ids.kavyaVolley });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
  });

  test('an expired request cannot be issued', async () => {
    await db.query(`UPDATE equipment_requests SET expires_at = now() - interval '1 second' WHERE request_id = $1`, [ids.rohitFootball]);
    const res = await as('officer').post('/api/equipment-issues', { request_id: ids.rohitFootball });
    expect(res.body.error.code).toBe('REQUEST_EXPIRED');
    expect((await db.query('SELECT status FROM equipment_requests WHERE request_id = $1', [ids.rohitFootball])).rows[0].status).toBe('EXPIRED');
  });

  test('Issued Equipment shows the student\'s own active items with due date', async () => {
    const res = await as('aman').get('/api/equipment-issues/my?outstanding_only=true');
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ equipment_name: 'Volleyball', is_overdue: false });
    expect((await as('rohit').get(`/api/equipment-issues/${ids.amanVolleyIssue}`)).status).toBe(404);
  });

  test('two officers issuing the last unit at the same time: one fails, stock stays consistent', async () => {
    // Stopwatch: make only 1 available, two open requests.
    const sw = await counters('Stopwatch');
    await as('officer').patch(`/api/equipment/${ids.Stopwatch}/stock`, { change: -(sw.available - 1), reason: 'CORRECTION' });
    const r1 = (await db.query(`SELECT request_id FROM equipment_requests WHERE equipment_id = $1 AND status = 'ACCEPTED'`, [ids.Stopwatch])).rows[0].request_id;
    const r2 = (await as('rohit').post('/api/equipment-requests', { equipment_id: ids.Stopwatch })).body.data.request_id;
    const t2 = await tokenFor(ACCOUNTS.ADMIN);
    const [a, b] = await Promise.all([
      as('officer').post('/api/equipment-issues', { request_id: r1 }),
      api().post('/api/equipment-issues').set(bearer(t2)).send({ request_id: r2 }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 422]);
    expect(await counters('Stopwatch')).toMatchObject({ available: 0, issued: 1 });
  });
});

describe('returns', () => {
  test('returning more than is outstanding is refused', async () => {
    const res = await as('officer').post('/api/equipment-returns', { issue_id: ids.amanVolleyIssue, items: [{ quantity: 2, outcome: 'GOOD' }] });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('EXCEEDS_OUTSTANDING');
  });

  test('good return puts the item back and lets the waitlisted request be issued', async () => {
    const res = await as('officer').post('/api/equipment-returns', { issue_id: ids.amanVolleyIssue, items: [{ quantity: 1, outcome: 'GOOD' }] });
    expect(res.status).toBe(201);
    expect(res.body.data.issue).toMatchObject({ status: 'RETURNED', outstanding_quantity: 0 });
    expect(res.body.data.fines).toEqual([]);
    expect((await counters('Volleyball')).available).toBe(1);
    expect((await as('officer').post('/api/equipment-issues', { request_id: ids.kavyaVolley })).status).toBe(201);
    expect((await as('officer').post('/api/equipment-returns', { issue_id: ids.amanVolleyIssue, items: [{ quantity: 1, outcome: 'GOOD' }] })).body.error.code).toBe('ISSUE_CLOSED');
  });

  test('damaged on return → fine + maintenance request; destroyed → written off + fine', async () => {
    const coachIssue = (await db.query(`SELECT issue_id FROM equipment_issues WHERE request_id = $1`, [ids.coachBats])).rows[0].issue_id;
    const before = await counters('Cricket Bat (English Willow)');
    const res = await as('officer').post('/api/equipment-returns', {
      issue_id: coachIssue,
      items: [{ quantity: 1, outcome: 'DAMAGED', remarks: 'Cracked handle' }, { quantity: 1, outcome: 'DESTROYED', fine_amount: 3000 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.data.fines.map((f) => f.amount)).toEqual([4500, 3000]); // default = replacement cost
    expect(res.body.data.maintenance_ids).toHaveLength(1);
    expect(res.body.data.issue.status).toBe('RETURNED');
    expect(await counters('Cricket Bat (English Willow)')).toEqual({
      total: before.total - 1, available: before.available, issued: before.issued - 2, maintenance: before.maintenance + 1,
    });
    const m = await db.query('SELECT status, quantity, source FROM maintenance_requests WHERE maintenance_id = $1', [res.body.data.maintenance_ids[0]]);
    expect(m.rows[0]).toEqual({ status: 'REPORTED', quantity: 1, source: 'RETURN_INSPECTION' });
    // the coach is fined for team equipment
    const coachFines = await as('coach').get('/api/fines/my');
    expect(coachFines.body.data.unpaid_total).toBe(7500);
  });

  test('unpaid fines block new requests until the officer marks them paid', async () => {
    const blocked = await as('coach').post('/api/equipment-requests', { equipment_id: ids['Cricket Bat (English Willow)'], team_id: ids.cricketXI });
    expect(blocked.body.error.code).toBe('UNPAID_FINES');
    const fines = (await as('coach').get('/api/fines/my')).body.data.fines;
    expect((await as('coach').patch(`/api/fines/${fines[0].fine_id}`, { status: 'PAID' })).status).toBe(403);
    await as('officer').patch(`/api/fines/${fines[0].fine_id}`, { status: 'PAID' });
    const w = await as('officer').patch(`/api/fines/${fines[1].fine_id}`, { status: 'WAIVED', remarks: 'Accident' });
    expect(w.body.data.status).toBe('WAIVED');
    expect((await as('officer').patch(`/api/fines/${fines[1].fine_id}`, { status: 'PAID' })).body.error.code).toBe('FINE_SETTLED');
    expect((await as('coach').post('/api/equipment-requests', { equipment_id: ids['Cricket Bat (English Willow)'], team_id: ids.cricketXI })).status).toBe(201);
  });
});

describe('overdue and lost', () => {
  test('overdue items are flagged and block new requests', async () => {
    const issue = (await db.query(`SELECT issue_id FROM equipment_issues WHERE user_id = $1 AND status = 'ACTIVE'`, [ids.kavya])).rows[0].issue_id;
    ids.kavyaIssue = issue;
    await db.query(`UPDATE equipment_issues SET due_at = now() - interval '2 days' WHERE issue_id = $1`, [issue]);
    const list = await as('officer').get('/api/equipment-issues?status=OVERDUE');
    expect(list.body.data.map((i) => i.issue_id)).toContain(issue);
    const res = await as('kavya').post('/api/equipment-requests', { equipment_id: ids['Football (Size 5)'] });
    expect(res.body.error.code).toBe('OVERDUE_ITEMS');
  });

  test('cannot mark lost before the grace period; afterwards it is written off with a fine', async () => {
    expect((await as('officer').patch(`/api/equipment-issues/${ids.kavyaIssue}/lost`)).body.error.code).toBe('TOO_EARLY');
    await db.query(`UPDATE equipment_issues SET due_at = now() - interval '8 days' WHERE issue_id = $1`, [ids.kavyaIssue]);
    const before = await counters('Volleyball');
    const res = await as('officer').patch(`/api/equipment-issues/${ids.kavyaIssue}/lost`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ written_off: 1, fine_amount: 1300 });
    expect(res.body.data.issue.status).toBe('LOST');
    expect(await counters('Volleyball')).toEqual({ ...before, total: before.total - 1, issued: before.issued - 1 });
  });
});

describe('archiving equipment', () => {
  test('refused while units are issued or under repair', async () => {
    expect((await as('officer').del(`/api/equipment/${ids.Volleyball}`)).body.error.code).toBe('EQUIPMENT_IN_USE');
    expect((await as('officer').del(`/api/equipment/${ids['Cricket Bat (English Willow)']}`)).body.error.code).toBe('EQUIPMENT_IN_REPAIR');
  });

  test('archiving cancels open requests and hides the item from the catalogue; history stays', async () => {
    const r = await as('rohit').post('/api/equipment-requests', { equipment_id: ids.Hurdles });
    expect(r.status).toBe(201);
    const res = await as('officer').del(`/api/equipment/${ids.Hurdles}`);
    expect(res.status).toBe(200);
    expect(res.body.data.requests_cancelled).toBe(1);
    expect((await as('aman').get(`/api/equipment/${ids.Hurdles}`)).status).toBe(404);
    expect((await as('officer').get('/api/equipment?include_archived=true&search=Hurdles')).body.data).toHaveLength(1);
    expect((await as('rohit').get(`/api/equipment-requests/${r.body.data.request_id}`)).body.data.status).toBe('CANCELLED');
  });
});

describe('integrity', () => {
  test('stock counters always balance', async () => {
    const { rows } = await db.query(`SELECT count(*) AS n FROM equipment
      WHERE total_quantity <> available_quantity + issued_quantity + maintenance_quantity OR available_quantity < 0`);
    expect(rows[0].n).toBe(0);
  });

  test('issue and return actions are audited', async () => {
    const { rows } = await db.query(`SELECT DISTINCT action FROM audit_logs WHERE entity_type IN ('equipment_issue','fine')`);
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['EQUIPMENT_ISSUED', 'EQUIPMENT_RETURNED', 'EQUIPMENT_LOST', 'FINE_PAID', 'FINE_WAIVED']));
  });
});
