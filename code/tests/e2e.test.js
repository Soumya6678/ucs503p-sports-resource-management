'use strict';

// Phase 6: one realistic season, start to finish, through the public API only
// (except moving the clock past a deadline). All five actors take part, and the
// database consistency rules are checked at the end.

const { db, resetDb } = require('./helpers/db');
const { api, login, bearer, ACCOUNTS } = require('./helpers/api');
const { brokenInvariants } = require('./helpers/invariants');
const { runJob } = require('../src/jobs');
const { localDate, addDays } = require('../src/utils/time');

const t = {};
const s = {}; // ids and state carried between steps

const call = (who, method, url, body) => {
  const r = api()[method](url);
  if (t[who]) r.set(bearer(t[who]));
  return r.send(body ?? {});
};
const ok = async (promise, status = 200) => {
  const res = await promise;
  if (res.status !== status) throw new Error(`Expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const inboxTypes = async (who) => (await ok(call(who, 'get', '/api/notifications?limit=100'))).map((n) => n.notification_type);

beforeAll(async () => {
  await resetDb({ seed: true });
  for (const [k, email] of Object.entries({
    admin: ACCOUNTS.ADMIN, officer: ACCOUNTS.SPORTS_OFFICER, maint: ACCOUNTS.MAINTENANCE_STAFF, sneha: 'sneha@thapar.edu', kavya: 'kavya@thapar.edu',
  })) t[k] = (await login(email)).access_token;
});
afterAll(async () => {
  await db.pool.end();
});

describe('a full season', () => {
  test('1. a new coach registers and the admin approves them', async () => {
    const sports = await ok(call(null, 'get', '/api/sports'));
    s.volleyball = sports.find((x) => x.name === 'Volleyball').sport_id;
    const reg = await ok(call(null, 'post', '/api/auth/register/coach', {
      name: 'Coach Neha Rao', email: 'neha.coach@thapar.edu', password: 'Volley2026', phone: '9811122233', sport_ids: [s.volleyball],
    }), 201);
    t.coach = (await login('neha.coach@thapar.edu', 'Volley2026')).access_token;
    expect((await call('coach', 'post', '/api/teams', { name: 'Spikers', sport_id: s.volleyball })).status).toBe(403);
    await ok(call('admin', 'patch', `/api/users/${reg.user.user_id}/coach-sports`, { decisions: [{ sport_id: s.volleyball, status: 'APPROVED' }] }));
    expect(await inboxTypes('coach')).toContain('COACH_APPROVAL_DECIDED');
  });

  test('2. a new student registers', async () => {
    await ok(call(null, 'post', '/api/auth/register/student', {
      name: 'Ishita Bansal', email: 'ishita@thapar.edu', password: 'Spike2026', phone: '9822233344',
      roll_number: '102205010', department: 'Biotechnology', year: 2, gender: 'FEMALE',
    }), 201);
    t.ishita = (await login('ishita@thapar.edu', 'Spike2026')).access_token;
    expect(await ok(call('ishita', 'get', '/api/teams/my'))).toEqual([]);
  });

  test('3. the coach creates a team and announces trials', async () => {
    s.team = (await ok(call('coach', 'post', '/api/teams', { name: 'TIET Spikers', sport_id: s.volleyball, max_members: 6 }), 201)).team_id;
    s.event = (await ok(call('coach', 'post', '/api/selection-events', {
      team_id: s.team, title: 'Volleyball Trials', venue: 'Multipurpose Hall', event_date: addDays(localDate(), 4),
      start_time: '17:00', registration_deadline: new Date(Date.now() + 2 * 86400000).toISOString(), eligible_genders: ['FEMALE'],
    }), 201)).event_id;
    expect(await inboxTypes('ishita')).toContain('AUDITION_ANNOUNCED');
  });

  test('4. students apply', async () => {
    for (const who of ['ishita', 'sneha', 'kavya']) await ok(call(who, 'post', `/api/selection-events/${s.event}/apply`), 201);
    expect((await call('sneha', 'post', `/api/selection-events/${s.event}/apply`)).status).toBe(409);
  });

  test('5. the deadline passes and the coach sees the applicants', async () => {
    await db.query(`UPDATE selection_events SET registration_deadline = now() - interval '1 minute' WHERE event_id = $1`, [s.event]);
    expect(await runJob('close-due-auditions')).toBe(1);
    expect(await inboxTypes('coach')).toContain('AUDITION_REGISTRATION_CLOSED');
    const applicants = await ok(call('coach', 'get', `/api/selection-events/${s.event}/applicants`));
    expect(applicants.total_applicants).toBe(3);
    s.apps = Object.fromEntries(applicants.applicants.map((a) => [a.student_name.split(' ')[0].toLowerCase(), a.application_id]));
  });

  test('6. the coach selects two, rejects one, and finalizes', async () => {
    await ok(call('coach', 'patch', `/api/applications/${s.apps.ishita}/decision`, { decision: 'SELECT' }));
    await ok(call('coach', 'patch', `/api/applications/${s.apps.sneha}/decision`, { decision: 'SELECT' }));
    await ok(call('coach', 'patch', `/api/applications/${s.apps.kavya}/decision`, { decision: 'REJECT' }));
    await ok(call('coach', 'patch', `/api/selection-events/${s.event}/status`, { action: 'FINALIZE' }));
    expect(await inboxTypes('kavya')).toContain('APPLICATION_REJECTED');
  });

  test('7. one selected student joins, the other declines', async () => {
    const [inv] = await ok(call('ishita', 'get', '/api/invitations/my?status=PENDING'));
    await ok(call('ishita', 'patch', `/api/invitations/${inv.invitation_id}/respond`, { response: 'ACCEPT' }));
    const [inv2] = await ok(call('sneha', 'get', '/api/invitations/my?status=PENDING'));
    await ok(call('sneha', 'patch', `/api/invitations/${inv2.invitation_id}/respond`, { response: 'DECLINE' }));
    const my = await ok(call('ishita', 'get', '/api/teams/my'));
    expect(my.map((x) => [x.name, x.coach_name])).toEqual([['TIET Spikers', 'Coach Neha Rao']]);
    expect((await ok(call('coach', 'get', `/api/teams/${s.team}/members`))).map((m) => m.name)).toEqual(['Ishita Bansal']);
  });

  test('8. equipment: the team and a student request volleyballs, the officer hands them out', async () => {
    const eq = await ok(call('ishita', 'get', '/api/equipment?search=Volleyball'));
    s.ball = eq[0].equipment_id; // 2 in stock
    const teamReq = await ok(call('coach', 'post', '/api/equipment-requests', { equipment_id: s.ball, team_id: s.team, quantity: 2 }), 201);
    const queue = await ok(call('officer', 'get', '/api/equipment-requests?open_only=true'));
    expect(queue[0].request_id).toBe(teamReq.request_id); // coach first
    s.teamIssue = (await ok(call('officer', 'post', '/api/equipment-issues', { request_id: teamReq.request_id, quantity: 1 }), 201)).issue_id;
    const studentReq = await ok(call('ishita', 'post', '/api/equipment-requests', { equipment_id: s.ball }), 201);
    s.ishitaIssue = (await ok(call('officer', 'post', '/api/equipment-issues', { request_id: studentReq.request_id }), 201)).issue_id;
    expect((await ok(call('ishita', 'get', `/api/equipment/${s.ball}`))).available_quantity).toBe(0);
  });

  test('9. bookings: the coach books the hall, the student cannot double-book it', async () => {
    const hall = (await ok(call('coach', 'get', '/api/facilities?search=Multipurpose')))[0].facility_id;
    s.hall = hall;
    s.date = addDays(localDate(), 3);
    s.coachBooking = (await ok(call('coach', 'post', '/api/bookings', {
      facility_id: hall, date: s.date, start_time: '16:00', end_time: '18:00', team_id: s.team,
    }), 201)).booking_id;
    const clash = await call('ishita', 'post', '/api/bookings', { facility_id: hall, date: s.date, start_time: '17:00', end_time: '18:00' });
    expect(clash.status).toBe(409);
    await ok(call('ishita', 'post', '/api/bookings', { facility_id: hall, date: s.date, start_time: '18:00', end_time: '19:00' }), 201);
  });

  test('10. the officer blocks the hall for repairs; affected bookings are cancelled', async () => {
    const res = await ok(call('officer', 'post', `/api/facilities/${s.hall}/blocks`, {
      starts_at: `${s.date}T15:00:00+05:30`, ends_at: `${s.date}T18:00:00+05:30`, reason: 'Floor repair',
    }), 201);
    expect(res.bookings_cancelled).toBe(1);
    expect((await ok(call('coach', 'get', `/api/bookings/${s.coachBooking}`))).status).toBe('CANCELLED_BY_BLOCK');
    expect(await inboxTypes('coach')).toContain('BOOKING_CANCELLED');
  });

  test('11. the student returns a damaged ball: fined, and blocked from new requests until paid', async () => {
    const r = await ok(call('officer', 'post', '/api/equipment-returns', {
      issue_id: s.ishitaIssue, items: [{ quantity: 1, outcome: 'DAMAGED', remarks: 'Seam split' }],
    }), 201);
    s.maintenance = r.maintenance_ids[0];
    const fines = await ok(call('ishita', 'get', '/api/fines/my'));
    expect(fines.unpaid_total).toBe(1300);
    expect((await call('ishita', 'post', '/api/equipment-requests', { equipment_id: s.ball })).body.error.code).toBe('UNPAID_FINES');
    await ok(call('officer', 'patch', `/api/fines/${fines.fines[0].fine_id}`, { status: 'PAID' }));
  });

  test('12. maintenance repairs the ball and the officer returns it to service', async () => {
    await ok(call('maint', 'patch', `/api/maintenance/${s.maintenance}/claim`));
    await ok(call('maint', 'patch', `/api/maintenance/${s.maintenance}/status`, { status: 'IN_PROGRESS' }));
    await ok(call('maint', 'patch', `/api/maintenance/${s.maintenance}/status`, { status: 'REPAIRED', remarks: 'Seam re-stitched' }));
    expect((await ok(call('officer', 'get', `/api/equipment/${s.ball}`))).available_quantity).toBe(0); // not yet
    await ok(call('officer', 'patch', `/api/maintenance/${s.maintenance}/close`, { decision: 'ACCEPT' }));
    expect((await ok(call('officer', 'get', `/api/equipment/${s.ball}`))).available_quantity).toBe(1);
  });

  test('13. the team returns its ball in good condition', async () => {
    await ok(call('officer', 'post', '/api/equipment-returns', { issue_id: s.teamIssue, items: [{ quantity: 1, outcome: 'GOOD' }] }), 201);
    const ball = await ok(call('officer', 'get', `/api/equipment/${s.ball}`));
    expect(ball).toMatchObject({ total_quantity: 2, available_quantity: 2, issued_quantity: 0, maintenance_quantity: 0 });
  });

  test('14. feedback and announcements', async () => {
    const fb = await ok(call('ishita', 'post', '/api/feedback', { feedback_type: 'COMPLAINT', subject: 'Hall floor', description: 'The hall floor is slippery.' }), 201);
    await ok(call('officer', 'patch', `/api/feedback/${fb.feedback_id}/respond`, { status: 'RESOLVED', response: 'Floor repaired and re-coated.' }));
    await ok(call('coach', 'post', '/api/notifications', { title: 'First practice', message: 'Monday 5 pm, Multipurpose Hall.', audience: { type: 'TEAM', team_id: s.team } }), 201);
    const types = await inboxTypes('ishita');
    expect(types).toEqual(expect.arrayContaining(['FEEDBACK_RESPONDED', 'COACH_ANNOUNCEMENT', 'EQUIPMENT_RETURNED', 'EQUIPMENT_ISSUED', 'BOOKING_CONFIRMED']));
  });

  test('15. dashboards and the audit trail tell the same story', async () => {
    const coachDash = await ok(call('coach', 'get', '/api/reports/dashboard'));
    expect(coachDash.teams[0]).toMatchObject({ name: 'TIET Spikers', member_count: 1 });
    const maintDash = await ok(call('maint', 'get', '/api/reports/dashboard'));
    expect(maintDash.completed_last_30_days).toBe(1);
    const trail = await ok(call('admin', 'get', `/api/audit-logs?entity_type=equipment_issue&entity_id=${s.ishitaIssue}`));
    expect(trail.map((a) => a.action).sort()).toEqual(['EQUIPMENT_ISSUED', 'EQUIPMENT_RETURNED']);
  });

  test('16. every cross-table consistency rule holds', async () => {
    expect(await brokenInvariants(db)).toEqual({});
  });

  test('17. (self-check) the consistency checker does detect a corrupted record', async () => {
    await db.query(`UPDATE maintenance_requests SET status = 'IN_PROGRESS' WHERE maintenance_id = $1`, [s.maintenance]);
    const broken = await brokenInvariants(db);
    expect(Object.keys(broken)).toEqual(expect.arrayContaining([
      'maintenance history ends at the current status',
      'maintenance_quantity equals units in open equipment maintenance requests',
    ]));
    await db.query(`UPDATE maintenance_requests SET status = 'CLOSED' WHERE maintenance_id = $1`, [s.maintenance]);
    expect(await brokenInvariants(db)).toEqual({});
  });
});
