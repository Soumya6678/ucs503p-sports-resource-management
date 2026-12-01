'use strict';

// Phase 4.4: facilities, blocks, availability and bookings.

const { db, resetDb, userId } = require('./helpers/db');
const { api, tokenFor, bearer, ACCOUNTS } = require('./helpers/api');
const { localDate, addDays } = require('../src/utils/time');

const t = {};
const ids = {};
const D = addDays(localDate(), 2);

const as = (who) => ({
  get: (url) => api().get(url).set(bearer(t[who])),
  post: (url, body) => api().post(url).set(bearer(t[who])).send(body),
  put: (url, body) => api().put(url).set(bearer(t[who])).send(body),
  patch: (url, body) => api().patch(url).set(bearer(t[who])).send(body || {}),
});

const book = (who, facility, start, end, extra = {}) =>
  as(who).post('/api/bookings', { facility_id: ids[facility], date: D, start_time: start, end_time: end, ...extra });

/** Insert a CONFIRMED booking directly (e.g. one that already started). */
const rawBooking = async (user, facility, startOffsetMin, durationMin) => (await db.query(
  `INSERT INTO bookings (user_id, facility_id, starts_at, ends_at)
   VALUES ($1,$2, now() + make_interval(mins => $3), now() + make_interval(mins => $3 + $4)) RETURNING booking_id`,
  [ids[user], ids[facility], startOffsetMin, durationMin])).rows[0].booking_id;

const notificationsOf = async (uid, type) => (await db.query(
  `SELECT 1 FROM notifications n JOIN notification_recipients r USING (notification_id)
   WHERE r.user_id = $1 AND n.notification_type = $2`, [uid, type])).rowCount;

beforeAll(async () => {
  await resetDb({ seed: true });
  t.officer = await tokenFor(ACCOUNTS.SPORTS_OFFICER);
  t.admin = await tokenFor(ACCOUNTS.ADMIN);
  t.maint = await tokenFor(ACCOUNTS.MAINTENANCE_STAFF);
  t.coach = await tokenFor(ACCOUNTS.COACH);
  t.coach2 = await tokenFor(ACCOUNTS.COACH_2);
  for (const n of ['aman', 'sneha', 'rohit', 'kavya']) {
    t[n] = await tokenFor(`${n}@thapar.edu`);
    ids[n] = await userId(`${n}@thapar.edu`);
  }
  const { rows } = await db.query('SELECT facility_id, name FROM facilities');
  for (const r of rows) ids[r.name] = r.facility_id;
  ids.cricketXI = (await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Cricket XI'`)).rows[0].team_id;
  ids.footballClub = (await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Football Club'`)).rows[0].team_id;
});
afterAll(async () => {
  await db.pool.end();
});

describe('facilities', () => {
  test('everyone can view facilities', async () => {
    for (const who of ['aman', 'coach', 'officer', 'maint', 'admin']) {
      const res = await as(who).get('/api/facilities');
      expect(res.status).toBe(200);
    }
    const res = await as('aman').get('/api/facilities?search=badminton');
    expect(res.body.data.map((f) => f.name)).toEqual(['Badminton Court 1', 'Badminton Court 2']);
    expect(res.body.data[0].is_blocked_now).toBe(false);
  });

  test('officer adds and edits facilities; students and maintenance cannot', async () => {
    const body = { name: 'Squash Court', location: 'Sports Complex', capacity: 2 };
    expect((await as('aman').post('/api/facilities', body)).status).toBe(403);
    expect((await as('maint').post('/api/facilities', body)).status).toBe(403);
    const res = await as('officer').post('/api/facilities', body);
    expect(res.status).toBe(201);
    ids['Squash Court'] = res.body.data.facility_id;
    expect((await as('officer').post('/api/facilities', { ...body, name: 'squash court' })).status).toBe(409);
    expect((await as('officer').put(`/api/facilities/${ids['Squash Court']}`, { capacity: 4 })).body.data.capacity).toBe(4);
  });
});

describe('availability', () => {
  test('an empty day shows every 30-minute slot between 06:00 and 21:00', async () => {
    const res = await as('aman').get(`/api/bookings/availability?facility_id=${ids['Badminton Court 1']}&date=${D}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ open_time: '06:00', close_time: '21:00', slot_minutes: 30, busy: [] });
    expect(res.body.data.free_slots).toHaveLength(30);
    expect(res.body.data.free_slots[0]).toEqual({ start_time: '06:00', end_time: '06:30' });
  });

  test('requires a facility and a valid date', async () => {
    expect((await as('aman').get('/api/bookings/availability?date=' + D)).status).toBe(400);
    expect((await as('aman').get(`/api/bookings/availability?facility_id=${ids['Badminton Court 1']}&date=31-12-2026`)).status).toBe(400);
  });
});

describe('booking a facility', () => {
  test('a free slot is confirmed immediately', async () => {
    const res = await book('aman', 'Badminton Court 1', '10:00', '11:00', { purpose: 'Practice' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'CONFIRMED', date: D, start_time: '10:00', end_time: '11:00', user_role: 'STUDENT' });
    ids.amanBooking = res.body.data.booking_id;
    expect(await notificationsOf(ids.aman, 'BOOKING_CONFIRMED')).toBe(1);
  });

  test('availability now shows the slot as booked (owner hidden from others)', async () => {
    const other = await as('sneha').get(`/api/bookings/availability?facility_id=${ids['Badminton Court 1']}&date=${D}`);
    expect(other.body.data.busy).toEqual([{ type: 'BOOKED', start_time: '10:00', end_time: '11:00' }]);
    expect(other.body.data.free_slots).toHaveLength(28);
    const mine = await as('aman').get(`/api/bookings/availability?facility_id=${ids['Badminton Court 1']}&date=${D}`);
    expect(mine.body.data.busy[0].mine).toBe(true);
    const officer = await as('officer').get(`/api/bookings/availability?facility_id=${ids['Badminton Court 1']}&date=${D}`);
    expect(officer.body.data.busy[0].user_id).toBe(ids.aman);
  });

  test('an overlapping booking is rejected with the conflicting times', async () => {
    const res = await book('sneha', 'Badminton Court 1', '10:30', '11:30');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
    expect(res.body.error.details.conflicts).toEqual([{ start_time: '10:00', end_time: '11:00' }]);
  });

  test('a back-to-back booking is fine', async () => {
    const res = await book('sneha', 'Badminton Court 1', '11:00', '12:00');
    expect(res.status).toBe(201);
    ids.snehaBooking = res.body.data.booking_id;
  });

  test.each([
    ['not on the 30-minute grid', '10:15', '11:00'],
    ['end before start', '15:00', '14:00'],
    ['before opening', '05:00', '06:00'],
    ['after closing', '20:30', '21:30'],
    ['longer than 2 hours for a student', '13:00', '15:30'],
  ])('invalid slot: %s', async (_label, start, end) => {
    const res = await book('rohit', 'Badminton Court 2', start, end);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_SLOT');
  });

  test('dates in the past or beyond the advance window are refused', async () => {
    const past = await as('rohit').post('/api/bookings', { facility_id: ids['Badminton Court 2'], date: addDays(localDate(), -1), start_time: '10:00', end_time: '11:00' });
    expect(past.status).toBe(400);
    const far = await as('rohit').post('/api/bookings', { facility_id: ids['Badminton Court 2'], date: addDays(localDate(), 15), start_time: '10:00', end_time: '11:00' });
    expect(far.status).toBe(400);
  });

  test('a student can hold one booking per facility per day', async () => {
    const res = await book('aman', 'Badminton Court 1', '15:00', '16:00');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('DAILY_LIMIT');
    expect((await book('aman', 'Badminton Court 2', '15:00', '16:00')).status).toBe(201);
  });

  test('officers, maintenance and admin cannot book', async () => {
    for (const who of ['officer', 'maint', 'admin']) {
      expect((await book(who, 'Table Tennis Room', '07:00', '08:00')).status).toBe(403);
    }
  });

  test('five students racing for the same slot: exactly one wins', async () => {
    await db.query(`INSERT INTO users (name, email, password_hash, role_id)
                    SELECT 'Racer ' || g, 'racer' || g || '@thapar.edu', password_hash, role_id
                    FROM users, generate_series(1,5) g WHERE email = 'aman@thapar.edu'`);
    const tokens = [];
    for (let i = 1; i <= 5; i += 1) tokens.push(await tokenFor(`racer${i}@thapar.edu`));
    const results = await Promise.all(tokens.map((tk) => api().post('/api/bookings').set(bearer(tk))
      .send({ facility_id: ids['Table Tennis Room'], date: D, start_time: '17:00', end_time: '18:00' })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
  });
});

describe('coach bookings', () => {
  test('coach books for their team, up to 3 hours and 30 days ahead', async () => {
    const res = await as('coach').post('/api/bookings', {
      facility_id: ids['Main Cricket Ground'], date: addDays(localDate(), 25), start_time: '07:00', end_time: '10:00', team_id: ids.cricketXI,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.team_name).toBe('TIET Cricket XI');
  });

  test('coach must name their own team', async () => {
    expect((await book('coach', 'Main Cricket Ground', '07:00', '09:00')).status).toBe(400);
    const other = await book('coach', 'Main Cricket Ground', '07:00', '09:00', { team_id: ids.footballClub });
    expect(other.status).toBe(403);
  });

  test('coach limits still apply', async () => {
    const res = await book('coach', 'Main Cricket Ground', '07:00', '10:30', { team_id: ids.cricketXI });
    expect(res.status).toBe(400);
  });

  test('a coach booking does not override an existing student booking', async () => {
    const res = await book('coach', 'Badminton Court 1', '10:00', '11:00', { team_id: ids.cricketXI });
    expect(res.status).toBe(409);
  });
});

describe('my bookings and access', () => {
  test('students see only their own bookings', async () => {
    const res = await as('aman').get('/api/bookings/my?upcoming=true');
    expect(res.body.data.every((b) => b.user_id === ids.aman)).toBe(true);
    expect(res.body.meta.total).toBe(2);
    expect((await as('sneha').get(`/api/bookings/${ids.amanBooking}`)).status).toBe(404);
    expect((await as('aman').get('/api/bookings')).status).toBe(403);
  });

  test('officer views and filters all bookings', async () => {
    const res = await as('officer').get(`/api/bookings?facility_id=${ids['Badminton Court 1']}&date_from=${D}&date_to=${D}`);
    expect(res.body.meta.total).toBe(2);
    expect((await as('officer').get(`/api/bookings?user_id=${ids.aman}`)).body.meta.total).toBe(2);
  });
});

describe('cancelling', () => {
  test('another user cannot cancel my booking', async () => {
    expect((await as('sneha').patch(`/api/bookings/${ids.amanBooking}/cancel`)).status).toBe(404);
  });

  test('owner cancels; the slot is free again', async () => {
    const res = await as('aman').patch(`/api/bookings/${ids.amanBooking}/cancel`, { reason: 'Exam' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('CANCELLED');
    expect((await as('aman').patch(`/api/bookings/${ids.amanBooking}/cancel`)).body.error.code).toBe('BOOKING_NOT_ACTIVE');
    expect((await book('kavya', 'Badminton Court 1', '10:00', '11:00')).status).toBe(201);
  });

  test('owner cannot cancel within an hour of the start; the officer can', async () => {
    const soon = await rawBooking('rohit', 'Squash Court', 30, 60);
    const res = await as('rohit').patch(`/api/bookings/${soon}/cancel`);
    expect(res.body.error.code).toBe('CANCELLATION_WINDOW_PASSED');
    const off = await as('officer').patch(`/api/bookings/${soon}/cancel`, { reason: 'Court flooding' });
    expect(off.body.data.status).toBe('CANCELLED');
    expect(await notificationsOf(ids.rohit, 'BOOKING_CANCELLED')).toBe(1);
  });
});

describe('blocking facilities', () => {
  test('blocking cancels overlapping bookings, notifies owners and keeps the records', async () => {
    const res = await as('officer').post(`/api/facilities/${ids['Badminton Court 1']}/blocks`, {
      starts_at: `${D}T09:00:00+05:30`, ends_at: `${D}T12:00:00+05:30`, reason: 'Floor polishing',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.bookings_cancelled).toBe(2); // Kavya 10-11, Sneha 11-12
    ids.block = res.body.data.block.block_id;
    const sneha = await as('sneha').get(`/api/bookings/${ids.snehaBooking}`);
    expect(sneha.body.data.status).toBe('CANCELLED_BY_BLOCK');
    expect(await notificationsOf(ids.sneha, 'BOOKING_CANCELLED')).toBe(1);
  });

  test('no new bookings while blocked; outside the window is fine', async () => {
    const res = await book('rohit', 'Badminton Court 1', '09:30', '10:30');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('FACILITY_BLOCKED');
    expect((await book('rohit', 'Badminton Court 1', '12:00', '13:00')).status).toBe(201);
    const av = await as('rohit').get(`/api/bookings/availability?facility_id=${ids['Badminton Court 1']}&date=${D}`);
    expect(av.body.data.busy.find((b) => b.type === 'BLOCKED')).toEqual({ type: 'BLOCKED', start_time: '09:00', end_time: '12:00' });
  });

  test('only the officer/admin can block or unblock', async () => {
    expect((await as('aman').post(`/api/facilities/${ids['Badminton Court 1']}/blocks`, { reason: 'mine now' })).status).toBe(403);
    expect((await as('maint').patch(`/api/facility-blocks/${ids.block}/lift`)).status).toBe(403);
  });

  test('unblocking allows bookings again', async () => {
    const res = await as('officer').patch(`/api/facility-blocks/${ids.block}/lift`);
    expect(res.body.data.is_active).toBe(false);
    expect((await book('sneha', 'Badminton Court 1', '09:30', '10:30')).status).toBe(201);
    const history = await as('officer').get(`/api/facilities/${ids['Badminton Court 1']}/blocks?include_lifted=true`);
    expect(history.body.data).toHaveLength(1);
  });

  test('closing a facility cancels its future bookings and hides it from students', async () => {
    const res = await as('officer').put(`/api/facilities/${ids['Badminton Court 2']}`, { status: 'INACTIVE' });
    expect(res.body.data.bookings_cancelled).toBe(1); // Aman 15-16
    expect((await as('aman').get(`/api/facilities/${ids['Badminton Court 2']}`)).status).toBe(404);
    expect((await book('rohit', 'Badminton Court 2', '15:00', '16:00')).body.error.code).toBe('FACILITY_INACTIVE');
  });
});

describe('no-shows', () => {
  test('cannot be marked before the grace period', async () => {
    const future = await rawBooking('kavya', 'Multipurpose Hall', 5, 60);
    expect((await as('officer').patch(`/api/bookings/${future}/no-show`)).body.error.code).toBe('TOO_EARLY');
  });

  test('a no-show releases the slot for others', async () => {
    const started = await rawBooking('kavya', 'Football Ground', -20, 60);
    const res = await as('officer').patch(`/api/bookings/${started}/no-show`);
    expect(res.status).toBe(200);
    expect(res.body.data.booking.status).toBe('NO_SHOW');
    // the same time can now be taken by someone else
    await db.query(`INSERT INTO bookings (user_id, facility_id, starts_at, ends_at)
                    SELECT $1, facility_id, now(), ends_at FROM bookings WHERE booking_id = $2`, [ids.sneha, started]);
    expect((await as('kavya').patch(`/api/bookings/${started}/no-show`)).status).toBe(403);
  });

  test('three no-shows ban the student from booking', async () => {
    let res;
    for (let i = 0; i < 3; i += 1) {
      const b = await rawBooking('rohit', 'Multipurpose Hall', -(200 + i * 70), 60);
      res = await as('officer').patch(`/api/bookings/${b}/no-show`);
    }
    expect(res.body.data.no_shows_in_window).toBe(3);
    expect(res.body.data.booking_banned_until).toBeTruthy();
    const blocked = await book('rohit', 'Table Tennis Room', '07:00', '08:00');
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe('BOOKING_BANNED');
  });
});

describe('integrity', () => {
  test('no two confirmed bookings overlap anywhere', async () => {
    const { rows } = await db.query(`SELECT count(*) AS n FROM bookings a JOIN bookings b
      ON a.facility_id = b.facility_id AND a.booking_id < b.booking_id
      AND a.status = 'CONFIRMED' AND b.status = 'CONFIRMED'
      AND tstzrange(a.starts_at, a.ends_at) && tstzrange(b.starts_at, b.ends_at)`);
    expect(rows[0].n).toBe(0);
  });

  test('booking actions are audited', async () => {
    const { rows } = await db.query(`SELECT DISTINCT action FROM audit_logs WHERE entity_type IN ('booking','facility')`);
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(
      ['BOOKING_CREATED', 'BOOKING_CANCELLED', 'BOOKING_NO_SHOW', 'FACILITY_BLOCKED', 'FACILITY_UNBLOCKED', 'FACILITY_CREATED']));
  });
});
