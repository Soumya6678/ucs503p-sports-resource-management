'use strict';

// Phase 2: verifies the schema, reference data and database-level integrity rules
// (constraints that protect data even if application code has a bug).

const { Pool } = require('pg');
const env = require('../src/config/env');
const { migrate } = require('../db/migrate');
const { db, resetDb, userId, expectPgError, silent } = require('./helpers/db');

const CHECK = '23514';
const UNIQUE = '23505';
const EXCLUSION = '23P01';

beforeAll(async () => {
  await resetDb({ seed: true });
});

afterAll(async () => {
  await db.pool.end();
});

describe('migrations', () => {
  test('running migrate again is a no-op', async () => {
    const before = await db.query('SELECT count(*)::int AS n FROM schema_migrations');
    await migrate({ log: silent });
    const after = await db.query('SELECT count(*)::int AS n FROM schema_migrations');
    expect(after.rows[0].n).toBe(before.rows[0].n);
    expect(before.rows[0].n).toBeGreaterThanOrEqual(2);
  });
});

describe('reference data', () => {
  test('exactly the five roles exist', async () => {
    const { rows } = await db.query('SELECT code FROM roles ORDER BY role_id');
    expect(rows.map((r) => r.code)).toEqual(['STUDENT', 'COACH', 'SPORTS_OFFICER', 'MAINTENANCE_STAFF', 'ADMIN']);
  });

  const has = async (role, perm) => {
    const { rowCount } = await db.query(
      `SELECT 1 FROM role_permissions rp JOIN roles r USING (role_id) JOIN permissions p USING (permission_id)
       WHERE r.code = $1 AND p.code = $2`,
      [role, perm],
    );
    return rowCount === 1;
  };

  test.each([
    ['STUDENT', 'equipment.request', true],
    ['STUDENT', 'equipment.issue', false],
    ['STUDENT', 'team.manage_own', false],
    ['STUDENT', 'users.manage', false],
    ['COACH', 'team.manage_own', true],
    ['COACH', 'audition.apply', false],
    ['SPORTS_OFFICER', 'equipment.issue', true],
    ['SPORTS_OFFICER', 'team.manage_own', false],
    ['SPORTS_OFFICER', 'booking.create', false],
    ['MAINTENANCE_STAFF', 'maintenance.work', true],
    ['MAINTENANCE_STAFF', 'equipment.manage', false],
    ['ADMIN', 'users.manage', true],
    ['ADMIN', 'equipment.request', false],
    ['ADMIN', 'booking.create', false],
    ['ADMIN', 'feedback.submit', false],
  ])('%s has %s = %s', async (role, perm, expected) => {
    expect(await has(role, perm)).toBe(expected);
  });

  test('system settings are present', async () => {
    const { rows } = await db.query(`SELECT value FROM system_settings WHERE key = 'equipment.request_expiry_days'`);
    expect(rows[0].value).toBe(3);
  });
});

describe('users', () => {
  test('duplicate email is rejected', async () => {
    const { rows } = await db.query(`SELECT role_id FROM roles WHERE code = 'STUDENT'`);
    await expectPgError(
      db.query(`INSERT INTO users (name, email, password_hash, role_id) VALUES ('X','aman@thapar.edu','h',$1)`, [rows[0].role_id]),
      { code: UNIQUE, constraint: 'users_email_uq' },
    );
  });

  test('emails must be stored in lower case', async () => {
    const { rows } = await db.query(`SELECT role_id FROM roles WHERE code = 'STUDENT'`);
    await expectPgError(
      db.query(`INSERT INTO users (name, email, password_hash, role_id) VALUES ('X','Upper@thapar.edu','h',$1)`, [rows[0].role_id]),
      { code: CHECK },
    );
  });
});

describe('equipment stock', () => {
  let eqId;
  beforeAll(async () => {
    const { rows } = await db.query(`SELECT equipment_id FROM equipment WHERE name = 'Volleyball'`); // total 2
    eqId = rows[0].equipment_id;
  });

  test('available quantity cannot go negative', async () => {
    await expectPgError(
      db.query(`UPDATE equipment SET available_quantity = available_quantity - 3,
                                     issued_quantity = issued_quantity + 3 WHERE equipment_id = $1`, [eqId]),
      { code: CHECK, constraint: 'equipment_qty_non_negative' },
    );
  });

  test('counters must always add up to the total', async () => {
    await expectPgError(
      db.query(`UPDATE equipment SET available_quantity = available_quantity - 1 WHERE equipment_id = $1`, [eqId]),
      { code: CHECK, constraint: 'equipment_qty_balance' },
    );
  });

  test('a balanced move between counters is allowed', async () => {
    await db.query(`UPDATE equipment SET available_quantity = available_quantity - 1,
                                         maintenance_quantity = maintenance_quantity + 1 WHERE equipment_id = $1`, [eqId]);
    const { rows } = await db.query('SELECT available_quantity, maintenance_quantity FROM equipment WHERE equipment_id = $1', [eqId]);
    expect(rows[0]).toEqual({ available_quantity: 1, maintenance_quantity: 1 });
  });

  test('cannot return more than was issued', async () => {
    const student = await userId('sneha@thapar.edu');
    const officer = await userId('officer@thapar.edu');
    const { rows: [req] } = await db.query(
      `INSERT INTO equipment_requests (user_id, equipment_id, requested_quantity, requester_role, status, expires_at)
       VALUES ($1,$2,1,'STUDENT','ISSUED', now() + interval '3 days') RETURNING request_id`, [student, eqId]);
    const { rows: [issue] } = await db.query(
      `INSERT INTO equipment_issues (request_id, user_id, equipment_id, issued_quantity, issued_by, due_at)
       VALUES ($1,$2,$3,1,$4, now() + interval '1 day') RETURNING issue_id`, [req.request_id, student, eqId, officer]);
    await expectPgError(
      db.query('UPDATE equipment_issues SET returned_quantity = 2 WHERE issue_id = $1', [issue.issue_id]),
      { code: CHECK, constraint: 'equipment_issues_outstanding' },
    );
  });

  test('coach requests must name a team and student requests must not', async () => {
    const student = await userId('sneha@thapar.edu');
    await expectPgError(
      db.query(`INSERT INTO equipment_requests (user_id, equipment_id, requested_quantity, requester_role, status, expires_at)
                VALUES ($1,$2,1,'COACH','ACCEPTED', now()) `, [student, eqId]),
      { code: CHECK },
    );
  });
});

describe('bookings', () => {
  let facilityId;
  let student;
  const day = "date_trunc('day', now()) + interval '3 days'";

  beforeAll(async () => {
    const { rows } = await db.query(`SELECT facility_id FROM facilities WHERE name = 'Badminton Court 1'`);
    facilityId = rows[0].facility_id;
    student = await userId('kavya@thapar.edu');
    await db.query(
      `INSERT INTO bookings (user_id, facility_id, starts_at, ends_at)
       VALUES ($1,$2, ${day} + interval '10 hours', ${day} + interval '11 hours')`, [student, facilityId]);
  });

  const insert = (startH, endH, status = 'CONFIRMED') =>
    db.query(
      `INSERT INTO bookings (user_id, facility_id, starts_at, ends_at, status)
       VALUES ($1,$2, ${day} + make_interval(mins => $3), ${day} + make_interval(mins => $4), $5)`,
      [student, facilityId, startH * 60, endH * 60, status]);

  test('overlapping confirmed booking is rejected', async () => {
    await expectPgError(insert(10.5, 11.5), { code: EXCLUSION, constraint: 'bookings_no_overlap' });
  });

  test('back-to-back booking is allowed', async () => {
    await insert(11, 12);
  });

  test('a cancelled booking does not block the slot', async () => {
    await insert(13, 14, 'CANCELLED');
    await insert(13, 14);
  });

  test('end must be after start', async () => {
    await expectPgError(insert(15, 15), { code: CHECK });
  });

  test('two simultaneous bookings for the same slot: exactly one succeeds', async () => {
    // Two separate connections race for the same slot.
    const p1 = new Pool({ ...env.db, max: 1 });
    const p2 = new Pool({ ...env.db, max: 1 });
    const sql = `INSERT INTO bookings (user_id, facility_id, starts_at, ends_at)
                 VALUES ($1,$2, ${day} + interval '17 hours', ${day} + interval '18 hours')`;
    try {
      const results = await Promise.allSettled([
        p1.query(sql, [student, facilityId]),
        p2.query(sql, [student, facilityId]),
      ]);
      const ok = results.filter((r) => r.status === 'fulfilled');
      const failed = results.filter((r) => r.status === 'rejected');
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect(failed[0].reason.code).toBe(EXCLUSION);
    } finally {
      await p1.end();
      await p2.end();
    }
  });
});

describe('teams', () => {
  test('a student cannot apply twice to the same audition', async () => {
    const rohit = await userId('rohit@thapar.edu'); // seeded as applicant
    const { rows } = await db.query('SELECT event_id FROM selection_events LIMIT 1');
    await expectPgError(
      db.query('INSERT INTO team_applications (event_id, student_id) VALUES ($1,$2)', [rows[0].event_id, rohit]),
      { code: UNIQUE },
    );
  });

  test('no duplicate active membership, but re-joining after removal is allowed', async () => {
    const aman = await userId('aman@thapar.edu'); // seeded active member
    const coach = await userId('coach.cricket@thapar.edu');
    const { rows: [team] } = await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Cricket XI'`);
    await expectPgError(
      db.query(`INSERT INTO team_members (team_id, student_id, joined_via) VALUES ($1,$2,'DIRECT_INVITE')`, [team.team_id, aman]),
      { code: UNIQUE, constraint: 'team_members_active_uq' },
    );
    await db.query(
      `UPDATE team_members SET status = 'REMOVED', ended_at = now(), ended_by = $3
       WHERE team_id = $1 AND student_id = $2 AND status = 'ACTIVE'`, [team.team_id, aman, coach]);
    await db.query(`INSERT INTO team_members (team_id, student_id, joined_via) VALUES ($1,$2,'DIRECT_INVITE')`, [team.team_id, aman]);
    const { rows } = await db.query('SELECT status FROM team_members WHERE team_id = $1 AND student_id = $2 ORDER BY membership_id', [team.team_id, aman]);
    expect(rows.map((r) => r.status)).toEqual(['REMOVED', 'ACTIVE']); // history kept
  });

  test('audition eligibility only accepts valid genders and years', async () => {
    const coach = await userId('coach.cricket@thapar.edu');
    const { rows: [team] } = await db.query(`SELECT team_id FROM teams WHERE name = 'TIET Cricket XI'`);
    await expectPgError(
      db.query(`INSERT INTO selection_events (team_id, title, venue, event_date, start_time, registration_deadline,
                                              eligible_years, created_by)
                VALUES ($1,'T','V', current_date + 5, '10:00', now() + interval '1 day', ARRAY[5]::smallint[], $2)`,
      [team.team_id, coach]),
      { code: CHECK },
    );
  });
});

describe('maintenance', () => {
  test('a request must target exactly one of equipment or facility', async () => {
    const officer = await userId('officer@thapar.edu');
    await expectPgError(
      db.query(`INSERT INTO maintenance_requests (reported_by, issue_description) VALUES ($1, 'broken')`, [officer]),
      { code: CHECK, constraint: 'maintenance_one_target' },
    );
  });
});
