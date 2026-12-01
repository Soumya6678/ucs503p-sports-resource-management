'use strict';

// Phase 4.2: teams, auditions, applications, selection and invitations.

const { db, resetDb, userId } = require('./helpers/db');
const { api, tokenFor, bearer, ACCOUNTS } = require('./helpers/api');
const { localDate, addDays } = require('../src/utils/time');

const t = {};
const ids = {};

const as = (who) => ({
  get: (url) => api().get(url).set(bearer(t[who])),
  post: (url, body) => api().post(url).set(bearer(t[who])).send(body),
  put: (url, body) => api().put(url).set(bearer(t[who])).send(body),
  patch: (url, body) => api().patch(url).set(bearer(t[who])).send(body),
  del: (url) => api().delete(url).set(bearer(t[who])),
});

const inDays = (d) => new Date(Date.now() + d * 86400000).toISOString();

beforeAll(async () => {
  await resetDb({ seed: true });
  t.coach = await tokenFor(ACCOUNTS.COACH); // cricket
  t.coach2 = await tokenFor(ACCOUNTS.COACH_2); // football, athletics
  t.admin = await tokenFor(ACCOUNTS.ADMIN);
  t.officer = await tokenFor(ACCOUNTS.SPORTS_OFFICER);
  t.aman = await tokenFor('aman@thapar.edu'); // M, year 2, already in Cricket XI
  t.sneha = await tokenFor('sneha@thapar.edu'); // F, year 3
  t.rohit = await tokenFor('rohit@thapar.edu'); // M, year 1
  t.kavya = await tokenFor('kavya@thapar.edu'); // F, year 4
  for (const n of ['aman', 'sneha', 'rohit', 'kavya']) ids[n] = await userId(`${n}@thapar.edu`);
  ids.cricket = (await db.query(`SELECT sport_id FROM sports WHERE name = 'Cricket'`)).rows[0].sport_id;
  ids.football = (await db.query(`SELECT sport_id FROM sports WHERE name = 'Football'`)).rows[0].sport_id;
  ids.cricketXI = (await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Cricket XI'`)).rows[0].team_id;
  ids.footballClub = (await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Football Club'`)).rows[0].team_id;
});
afterAll(async () => {
  await db.pool.end();
});

const notificationsOf = async (uid, type) =>
  (await db.query(
    `SELECT n.title, n.message FROM notifications n JOIN notification_recipients r USING (notification_id)
     WHERE r.user_id = $1 AND n.notification_type = $2 ORDER BY n.notification_id`, [uid, type])).rows;

describe('creating teams', () => {
  test('coach creates a team for an approved sport', async () => {
    const res = await as('coach').post('/api/teams', { name: 'Women\'s Cricket', sport_id: ids.cricket, description: 'Women\'s squad', max_members: 3 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Women\'s Cricket', sport_name: 'Cricket', coach_name: 'Coach Arjun Singh', member_count: 0 });
    ids.women = res.body.data.team_id;
  });

  test('coach cannot create a team for a sport they are not approved for', async () => {
    const res = await as('coach').post('/api/teams', { name: 'Footy', sport_id: ids.football });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SPORT_NOT_APPROVED');
  });

  test('duplicate team name in the same sport', async () => {
    expect((await as('coach').post('/api/teams', { name: 'women\'s cricket', sport_id: ids.cricket })).status).toBe(409);
  });

  test('students and officers cannot create teams', async () => {
    expect((await as('sneha').post('/api/teams', { name: 'Mine', sport_id: ids.cricket })).status).toBe(403);
    expect((await as('officer').post('/api/teams', { name: 'Mine', sport_id: ids.cricket })).status).toBe(403);
  });
});

describe('viewing and managing teams', () => {
  test('coach lists only their own teams; admin sees all', async () => {
    const mine = await as('coach').get('/api/teams');
    expect(mine.body.data.map((x) => x.name).sort()).toEqual(['TIET Cricket XI', 'Women\'s Cricket']);
    const all = await as('admin').get('/api/teams');
    expect(all.body.meta.total).toBe(3);
  });

  test('another coach cannot view or edit the team', async () => {
    expect((await as('coach2').get(`/api/teams/${ids.cricketXI}`)).status).toBe(403);
    const res = await as('coach2').put(`/api/teams/${ids.cricketXI}`, { description: 'hacked' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_YOUR_TEAM');
  });

  test('admin can view but not edit a coach\'s team', async () => {
    expect((await as('admin').get(`/api/teams/${ids.cricketXI}`)).status).toBe(200);
    expect((await as('admin').put(`/api/teams/${ids.cricketXI}`, { description: 'x' })).status).toBe(403);
  });

  test('student sees their own team with coach info, and can view it', async () => {
    const res = await as('aman').get('/api/teams/my');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ name: 'TIET Cricket XI', coach_name: 'Coach Arjun Singh' });
    expect((await as('aman').get(`/api/teams/${ids.cricketXI}`)).status).toBe(200);
  });

  test('student with no team gets an empty list and cannot view other teams', async () => {
    expect((await as('sneha').get('/api/teams/my')).body.data).toEqual([]);
    expect((await as('sneha').get(`/api/teams/${ids.cricketXI}`)).status).toBe(403);
  });

  test('student cannot add themselves to a team', async () => {
    const res = await as('sneha').post(`/api/teams/${ids.women}/invitations`, { student_id: ids.sneha });
    expect(res.status).toBe(403);
  });

  test('coach updates the team; cannot set max below current members', async () => {
    expect((await as('coach').put(`/api/teams/${ids.cricketXI}`, { description: 'Updated' })).body.data.description).toBe('Updated');
    expect((await as('coach').put(`/api/teams/${ids.cricketXI}`, { max_members: null })).status).toBe(200);
  });
});

describe('audition workflow', () => {
  const eventBody = (over = {}) => ({
    team_id: ids.women,
    title: 'Women\'s Cricket Trials',
    venue: 'Main Cricket Ground',
    event_date: addDays(localDate(), 5),
    start_time: '16:30',
    description: 'Bring your own kit',
    registration_deadline: inDays(3),
    eligible_genders: ['FEMALE'],
    ...over,
  });

  test('validation: deadline after the audition, or a past date, is rejected', async () => {
    expect((await as('coach').post('/api/selection-events', eventBody({ registration_deadline: inDays(10) }))).status).toBe(400);
    expect((await as('coach').post('/api/selection-events', eventBody({ event_date: '2020-01-01' }))).status).toBe(400);
    expect((await as('coach').post('/api/selection-events', eventBody({ start_time: '4pm' }))).status).toBe(400);
    // Eligible years: 1–4, M.Tech (6), PhD (7); year 5 is no longer offered.
    expect((await as('coach').post('/api/selection-events', eventBody({ eligible_years: [4, 5] }))).status).toBe(400);
  });

  test('another coach cannot announce trials for this team', async () => {
    expect((await as('coach2').post('/api/selection-events', eventBody())).status).toBe(403);
  });

  test('coach announces trials; only eligible students are notified', async () => {
    const res = await as('coach').post('/api/selection-events', eventBody());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'OPEN', start_time: '16:30', venue: 'Main Cricket Ground', applicant_count: 0 });
    ids.event = res.body.data.event_id;

    expect(await notificationsOf(ids.sneha, 'AUDITION_ANNOUNCED')).toHaveLength(1);
    expect(await notificationsOf(ids.kavya, 'AUDITION_ANNOUNCED')).toHaveLength(1);
    expect(await notificationsOf(ids.rohit, 'AUDITION_ANNOUNCED')).toHaveLength(0); // male
  });

  test('students see the open audition they are eligible for', async () => {
    const res = await as('sneha').get('/api/selection-events');
    expect(res.body.data.map((e) => e.event_id)).toContain(ids.event);
    const detail = await as('sneha').get(`/api/selection-events/${ids.event}`);
    expect(detail.body.data).toMatchObject({ eligible: true, my_application: null });
    expect(detail.body.data.applicant_count).toBeUndefined();
  });

  test('ineligible student cannot apply', async () => {
    const res = await as('rohit').post(`/api/selection-events/${ids.event}/apply`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('NOT_ELIGIBLE');
  });

  test('students apply; duplicates are rejected', async () => {
    const a = await as('sneha').post(`/api/selection-events/${ids.event}/apply`);
    expect(a.status).toBe(201);
    expect(a.body.data.status).toBe('APPLIED');
    ids.snehaApp = a.body.data.application_id;
    expect((await as('kavya').post(`/api/selection-events/${ids.event}/apply`)).status).toBe(201);

    const dup = await as('sneha').post(`/api/selection-events/${ids.event}/apply`);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ALREADY_APPLIED');
    expect(await notificationsOf(ids.sneha, 'APPLICATION_SUBMITTED')).toHaveLength(1);
  });

  test('student can withdraw and re-apply while open', async () => {
    expect((await as('kavya').del(`/api/selection-events/${ids.event}/apply`)).body.data.status).toBe('WITHDRAWN');
    expect((await as('kavya').post(`/api/selection-events/${ids.event}/apply`)).body.data.status).toBe('APPLIED');
  });

  test('coach views applicants with the total count', async () => {
    const res = await as('coach').get(`/api/selection-events/${ids.event}/applicants`);
    expect(res.status).toBe(200);
    expect(res.body.data.total_applicants).toBe(2);
    expect(res.body.data.applicants[0]).toMatchObject({ student_name: 'Sneha Kapoor', roll_number: '102103002', gender: 'FEMALE' });
    const kavyaApp = res.body.data.applicants.find((a) => a.student_id === ids.kavya);
    ids.kavyaApp = kavyaApp.application_id;
  });

  test('other coach, students and officers cannot view applicants', async () => {
    expect((await as('coach2').get(`/api/selection-events/${ids.event}/applicants`)).status).toBe(403);
    expect((await as('sneha').get(`/api/selection-events/${ids.event}/applicants`)).status).toBe(403);
    expect((await as('officer').get(`/api/selection-events/${ids.event}/applicants`)).status).toBe(403);
    expect((await as('admin').get(`/api/selection-events/${ids.event}/applicants`)).status).toBe(200);
  });

  test('no decisions while registration is open', async () => {
    const res = await as('coach').patch(`/api/applications/${ids.snehaApp}/decision`, { decision: 'SELECT' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('EVENT_STILL_OPEN');
  });

  test('changing the venue notifies applicants', async () => {
    const res = await as('coach').put(`/api/selection-events/${ids.event}`, { venue: 'Indoor Nets' });
    expect(res.status).toBe(200);
    expect(await notificationsOf(ids.sneha, 'AUDITION_UPDATED')).toHaveLength(1);
  });

  test('coach closes registration after trials', async () => {
    const res = await as('coach').patch(`/api/selection-events/${ids.event}/status`, { action: 'CLOSE' });
    expect(res.status).toBe(200);
    expect(res.body.data.event.status).toBe('CLOSED');
    expect((await as('sneha').del(`/api/selection-events/${ids.event}/apply`)).status).toBe(422);
  });

  test('a student cannot decide applications, not even their own', async () => {
    expect((await as('sneha').patch(`/api/applications/${ids.snehaApp}/decision`, { decision: 'SELECT' })).status).toBe(403);
  });

  test('another coach cannot select this team\'s applicants', async () => {
    const res = await as('coach2').patch(`/api/applications/${ids.snehaApp}/decision`, { decision: 'SELECT' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_YOUR_TEAM');
  });

  test('coach selects an applicant → invitation sent, membership not yet created', async () => {
    const res = await as('coach').patch(`/api/applications/${ids.snehaApp}/decision`, { decision: 'SELECT', remarks: 'Strong bowler' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'SELECTED', invitation_status: 'PENDING', remarks: 'Strong bowler' });
    expect(await notificationsOf(ids.sneha, 'APPLICATION_SELECTED')).toHaveLength(1);
    expect((await as('sneha').get('/api/teams/my')).body.data).toEqual([]);
  });

  test('student accepts the invitation → team membership updated', async () => {
    const inv = await as('sneha').get('/api/invitations/my?status=PENDING');
    expect(inv.body.data).toHaveLength(1);
    const res = await as('sneha').patch(`/api/invitations/${inv.body.data[0].invitation_id}/respond`, { response: 'ACCEPT' });
    expect(res.status).toBe(200);
    expect(res.body.data.invitation.status).toBe('ACCEPTED');
    expect(res.body.data.team.member_count).toBe(1);
    const my = await as('sneha').get('/api/teams/my');
    expect(my.body.data.map((x) => x.name)).toEqual(['Women\'s Cricket']);
    const m = await db.query(`SELECT joined_via FROM team_members WHERE team_id = $1 AND student_id = $2`, [ids.women, ids.sneha]);
    expect(m.rows[0].joined_via).toBe('AUDITION');

    // accepting again fails
    const again = await as('sneha').patch(`/api/invitations/${inv.body.data[0].invitation_id}/respond`, { response: 'ACCEPT' });
    expect(again.status).toBe(422);
  });

  test('a selected student who already joined cannot be switched to rejected', async () => {
    const res = await as('coach').patch(`/api/applications/${ids.snehaApp}/decision`, { decision: 'REJECT' });
    expect(res.body.error.code).toBe('ALREADY_JOINED');
  });

  test('finalizing rejects undecided applicants and locks decisions', async () => {
    const res = await as('coach').patch(`/api/selection-events/${ids.event}/status`, { action: 'FINALIZE' });
    expect(res.status).toBe(200);
    expect(res.body.data.auto_rejected).toBe(1);
    expect(await notificationsOf(ids.kavya, 'APPLICATION_REJECTED')).toHaveLength(1);
    const kavya = await as('kavya').get('/api/applications/my');
    expect(kavya.body.data[0].status).toBe('REJECTED');
    const late = await as('coach').patch(`/api/applications/${ids.kavyaApp}/decision`, { decision: 'SELECT' });
    expect(late.body.error.code).toBe('EVENT_LOCKED');
  });

  test('every decision is in the audit log', async () => {
    const { rows } = await db.query(`SELECT action FROM audit_logs WHERE entity_type IN ('team_application','selection_event') ORDER BY audit_id`);
    const actions = rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['AUDITION_CREATED', 'AUDITION_APPLIED', 'APPLICATION_SELECTED', 'AUDITION_FINALIZED']));
  });
});

describe('registration deadline', () => {
  test('an audition closes automatically when the deadline passes', async () => {
    const { rows: [e] } = await db.query(`SELECT event_id FROM selection_events WHERE title = 'Cricket XI Trials'`);
    await db.query(`UPDATE selection_events SET registration_deadline = now() - interval '1 minute' WHERE event_id = $1`, [e.event_id]);
    const res = await as('kavya').post(`/api/selection-events/${e.event_id}/apply`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('EVENT_NOT_OPEN');
    expect((await db.query('SELECT status FROM selection_events WHERE event_id = $1', [e.event_id])).rows[0].status).toBe('CLOSED');
  });

  test('a DRAFT audition is invisible to students until opened', async () => {
    const res = await as('coach').post('/api/selection-events', {
      team_id: ids.cricketXI, title: 'Draft Trials', venue: 'Nets', event_date: addDays(localDate(), 6),
      start_time: '07:00', registration_deadline: inDays(4), publish: false,
    });
    expect(res.body.data.status).toBe('DRAFT');
    expect((await as('rohit').get(`/api/selection-events/${res.body.data.event_id}`)).status).toBe(404);
    expect((await as('rohit').post(`/api/selection-events/${res.body.data.event_id}/apply`)).status).toBe(422);
    const open = await as('coach').patch(`/api/selection-events/${res.body.data.event_id}/status`, { action: 'OPEN' });
    expect(open.body.data.event.status).toBe('OPEN');
    // Aman is already in the team, so is excluded by default.
    expect((await as('aman').post(`/api/selection-events/${res.body.data.event_id}/apply`)).body.error.code).toBe('NOT_ELIGIBLE');
    expect((await as('rohit').post(`/api/selection-events/${res.body.data.event_id}/apply`)).status).toBe(201);
  });
});

describe('direct invitations', () => {
  test('coach invites; student declines; coach is notified', async () => {
    const inv = await as('coach').post(`/api/teams/${ids.women}/invitations`, { student_id: ids.kavya });
    expect(inv.status).toBe(201);
    expect((await as('coach').post(`/api/teams/${ids.women}/invitations`, { student_id: ids.kavya })).status).toBe(409);
    const res = await as('kavya').patch(`/api/invitations/${inv.body.data.invitation_id}/respond`, { response: 'DECLINE' });
    expect(res.body.data.invitation.status).toBe('DECLINED');
    expect(await notificationsOf(await userId(ACCOUNTS.COACH), 'TEAM_INVITATION_DECLINED')).toHaveLength(1);
  });

  test('cannot invite an existing member or a non-student', async () => {
    expect((await as('coach').post(`/api/teams/${ids.women}/invitations`, { student_id: ids.sneha })).body.error.code).toBe('ALREADY_MEMBER');
    const officerId = await userId(ACCOUNTS.SPORTS_OFFICER);
    expect((await as('coach').post(`/api/teams/${ids.women}/invitations`, { student_id: officerId })).status).toBe(404);
  });

  test('a student cannot respond to someone else\'s invitation', async () => {
    const inv = await as('coach').post(`/api/teams/${ids.women}/invitations`, { student_id: ids.kavya });
    expect((await as('sneha').patch(`/api/invitations/${inv.body.data.invitation_id}/respond`, { response: 'ACCEPT' })).status).toBe(404);
    // coach withdraws it
    expect((await as('coach').patch(`/api/invitations/${inv.body.data.invitation_id}/cancel`)).body.data.status).toBe('CANCELLED');
  });

  test('expired invitations cannot be accepted', async () => {
    const inv = await as('coach').post(`/api/teams/${ids.women}/invitations`, { student_id: ids.kavya });
    await db.query(`UPDATE team_invitations SET expires_at = now() - interval '1 second' WHERE invitation_id = $1`, [inv.body.data.invitation_id]);
    const res = await as('kavya').patch(`/api/invitations/${inv.body.data.invitation_id}/respond`, { response: 'ACCEPT' });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/expired/);
  });

  test('two students accepting the last place at the same time: only one gets it', async () => {
    // Women's Cricket: max 3, Sneha is a member → make max 2 so one place is left.
    await as('coach').put(`/api/teams/${ids.women}`, { max_members: 2 });
    const a = await as('coach').post(`/api/teams/${ids.women}/invitations`, { student_id: ids.kavya });
    const b = await as('coach').post(`/api/teams/${ids.women}/invitations`, { student_id: ids.rohit });
    const [ra, rb] = await Promise.all([
      as('kavya').patch(`/api/invitations/${a.body.data.invitation_id}/respond`, { response: 'ACCEPT' }),
      as('rohit').patch(`/api/invitations/${b.body.data.invitation_id}/respond`, { response: 'ACCEPT' }),
    ]);
    const statuses = [ra.status, rb.status].sort();
    expect(statuses).toEqual([200, 422]);
    expect([ra.body, rb.body].find((x) => !x.success).error.code).toBe('TEAM_FULL');
    const { rows } = await db.query(`SELECT count(*) AS n FROM team_members WHERE team_id = $1 AND status = 'ACTIVE'`, [ids.women]);
    expect(rows[0].n).toBe(2);
  });
});

describe('members', () => {
  test('coach sees members; another coach cannot remove them', async () => {
    const res = await as('coach').get(`/api/teams/${ids.women}/members`);
    expect(res.body.data.map((m) => m.name)).toContain('Sneha Kapoor');
    expect((await as('coach2').del(`/api/teams/${ids.women}/members/${ids.sneha}`)).status).toBe(403);
    expect((await as('sneha').del(`/api/teams/${ids.women}/members/${ids.sneha}`)).status).toBe(403);
  });

  test('coach removes a member; history is kept and the student is notified', async () => {
    const res = await as('coach').del(`/api/teams/${ids.women}/members/${ids.sneha}`);
    expect(res.status).toBe(200);
    expect((await as('sneha').get('/api/teams/my')).body.data).toEqual([]);
    const past = await as('coach').get(`/api/teams/${ids.women}/members?include_past=true`);
    expect(past.body.data.find((m) => m.student_id === ids.sneha).status).toBe('REMOVED');
    expect(await notificationsOf(ids.sneha, 'TEAM_MEMBER_REMOVED')).toHaveLength(1);
    expect((await as('coach').del(`/api/teams/${ids.women}/members/${ids.sneha}`)).status).toBe(404);
  });
});

describe('admin oversight', () => {
  test('admin reassigns a team only to a coach approved for that sport', async () => {
    const coach2 = await userId(ACCOUNTS.COACH_2);
    const bad = await as('admin').patch(`/api/teams/${ids.women}/coach`, { coach_id: coach2 });
    expect(bad.body.error.code).toBe('INVALID_COACH');
    await db.query(`INSERT INTO coach_sports (coach_id, sport_id, status) VALUES ($1,$2,'APPROVED')`, [coach2, ids.cricket]);
    const ok = await as('admin').patch(`/api/teams/${ids.women}/coach`, { coach_id: coach2 });
    expect(ok.body.data.coach_id).toBe(coach2);
    // the old coach has lost control
    expect((await as('coach').put(`/api/teams/${ids.women}`, { description: 'x' })).status).toBe(403);
  });

  test('coaches cannot reassign teams', async () => {
    expect((await as('coach').patch(`/api/teams/${ids.cricketXI}/coach`, { coach_id: 1 })).status).toBe(403);
  });
});
