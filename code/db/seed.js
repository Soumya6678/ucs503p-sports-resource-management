'use strict';

// Inserts demo data for development and manual Postman testing.
// Every demo user's password is SEED_DEFAULT_PASSWORD (default: Password@123).
// Usage: npm run db:seed    (only on a database with no users – use db:reset to start over)

const bcrypt = require('bcrypt');

const USERS = [
  // role, name, email, phone, status, student profile
  ['ADMIN', 'System Admin', 'admin@thapar.edu', '9000000001', 'ACTIVE'],
  ['SPORTS_OFFICER', 'Rajesh Sharma (Sports Officer)', 'officer@thapar.edu', '9000000002', 'ACTIVE'],
  ['MAINTENANCE_STAFF', 'Mohan Lal (Maintenance)', 'maintenance1@thapar.edu', '9000000003', 'ACTIVE'],
  ['MAINTENANCE_STAFF', 'Suresh Kumar (Maintenance)', 'maintenance2@thapar.edu', '9000000004', 'ACTIVE'],
  ['COACH', 'Coach Arjun Singh', 'coach.cricket@thapar.edu', '9000000005', 'ACTIVE'],
  ['COACH', 'Coach Priya Mehta', 'coach.football@thapar.edu', '9000000006', 'ACTIVE'],
  ['COACH', 'Coach Pending Verma', 'coach.pending@thapar.edu', '9000000007', 'PENDING_APPROVAL'],
  ['STUDENT', 'Aman Gupta', 'aman@thapar.edu', '9100000001', 'ACTIVE', ['102103001', 'Computer Engineering', 2, 'MALE']],
  ['STUDENT', 'Sneha Kapoor', 'sneha@thapar.edu', '9100000002', 'ACTIVE', ['102103002', 'Electronics', 3, 'FEMALE']],
  ['STUDENT', 'Rohit Jain', 'rohit@thapar.edu', '9100000003', 'ACTIVE', ['102103003', 'Mechanical', 1, 'MALE']],
  ['STUDENT', 'Kavya Nair', 'kavya@thapar.edu', '9100000004', 'ACTIVE', ['102103004', 'Civil', 4, 'FEMALE']],
  ['STUDENT', 'Inactive Student', 'inactive@thapar.edu', '9100000005', 'DEACTIVATED', ['102103005', 'Chemical', 2, 'OTHER']],
];

const SPORTS = ['Cricket', 'Football', 'Basketball', 'Badminton', 'Table Tennis', 'Volleyball', 'Athletics', 'General'];

// name, sport, category, total, max_per_student, max_per_team, replacement_cost
const EQUIPMENT = [
  ['Cricket Bat (English Willow)', 'Cricket', 'Bat', 15, 1, 5, 4500],
  ['Cricket Ball (Leather)', 'Cricket', 'Ball', 30, 1, 1, 650],
  ['Batting Pads (Pair)', 'Cricket', 'Protective Gear', 10, 1, 4, 1800],
  ['Football (Size 5)', 'Football', 'Ball', 20, 1, 3, 1200],
  ['Training Cones', 'Football', 'Training Aid', 60, 1, 20, 80],
  ['Basketball (Size 7)', 'Basketball', 'Ball', 12, 1, 3, 1500],
  ['Badminton Racket', 'Badminton', 'Racket', 16, 1, 4, 1200],
  ['Shuttlecock Tube (Feather)', 'Badminton', 'Shuttle', 25, 1, 3, 900],
  ['Table Tennis Bat', 'Table Tennis', 'Bat', 12, 1, 4, 700],
  ['Volleyball', 'Volleyball', 'Ball', 2, 1, 2, 1300],
  ['Stopwatch', 'General', 'Timing', 6, 1, 2, 500],
];

// name, sport (or null), location, capacity
const FACILITIES = [
  ['Main Cricket Ground', 'Cricket', 'North Campus', 40],
  ['Football Ground', 'Football', 'North Campus', 40],
  ['Basketball Court A', 'Basketball', 'Sports Complex', 20],
  ['Badminton Court 1', 'Badminton', 'Indoor Hall', 4],
  ['Badminton Court 2', 'Badminton', 'Indoor Hall', 4],
  ['Table Tennis Room', 'Table Tennis', 'Indoor Hall', 8],
  ['Multipurpose Hall', null, 'Sports Complex', 60],
];

async function seed({ log = console.log } = {}) {
  const env = require('../src/config/env');
  const { withTransaction } = require('../src/config/db');

  await withTransaction(async (c) => {
    const existing = await c.query('SELECT count(*)::int AS n FROM users');
    if (existing.rows[0].n > 0) {
      throw new Error('Database already has users. Use `npm run db:reset` to rebuild it with demo data.');
    }

    const roles = Object.fromEntries(
      (await c.query('SELECT code, role_id FROM roles')).rows.map((r) => [r.code, r.role_id]),
    );
    const passwordHash = await bcrypt.hash(env.seedDefaultPassword, env.bcryptRounds);

    // --- users ---
    const userIds = {};
    for (const [role, name, email, phone, status, profile] of USERS) {
      const { rows } = await c.query(
        `INSERT INTO users (name, email, password_hash, role_id, phone, account_status)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING user_id`,
        [name, email, passwordHash, roles[role], phone, status],
      );
      userIds[email] = rows[0].user_id;
      if (profile) {
        await c.query(
          `INSERT INTO student_profiles (user_id, roll_number, department, year, gender) VALUES ($1,$2,$3,$4,$5)`,
          [rows[0].user_id, ...profile],
        );
      }
    }
    const admin = userIds['admin@thapar.edu'];
    const officer = userIds['officer@thapar.edu'];

    // --- sports ---
    const sportIds = {};
    for (const name of SPORTS) {
      const { rows } = await c.query('INSERT INTO sports (name) VALUES ($1) RETURNING sport_id', [name]);
      sportIds[name] = rows[0].sport_id;
    }

    // --- coach sports ---
    const coachSports = [
      ['coach.cricket@thapar.edu', 'Cricket', 'APPROVED'],
      ['coach.football@thapar.edu', 'Football', 'APPROVED'],
      ['coach.football@thapar.edu', 'Athletics', 'APPROVED'],
      ['coach.pending@thapar.edu', 'Basketball', 'PENDING'],
    ];
    for (const [email, sport, status] of coachSports) {
      await c.query(
        `INSERT INTO coach_sports (coach_id, sport_id, status, decided_by, decided_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [userIds[email], sportIds[sport], status, status === 'PENDING' ? null : admin, status === 'PENDING' ? null : new Date()],
      );
    }

    // --- equipment (with an INITIAL stock adjustment for history) ---
    for (const [name, sport, category, total, maxStudent, maxTeam, cost] of EQUIPMENT) {
      const { rows } = await c.query(
        `INSERT INTO equipment (name, sport_id, category, total_quantity, available_quantity,
                                max_per_student, max_per_team, replacement_cost, created_by)
         VALUES ($1,$2,$3,$4,$4,$5,$6,$7,$8) RETURNING equipment_id`,
        [name, sportIds[sport], category, total, maxStudent, maxTeam, cost, officer],
      );
      await c.query(
        `INSERT INTO equipment_stock_adjustments (equipment_id, change, reason, remarks, adjusted_by)
         VALUES ($1,$2,'INITIAL','Seed data',$3)`,
        [rows[0].equipment_id, total, officer],
      );
    }

    // --- facilities ---
    for (const [name, sport, location, capacity] of FACILITIES) {
      await c.query(
        `INSERT INTO facilities (name, sport_id, location, capacity, created_by) VALUES ($1,$2,$3,$4,$5)`,
        [name, sport ? sportIds[sport] : null, location, capacity, officer],
      );
    }

    // --- teams ---
    const cricketCoach = userIds['coach.cricket@thapar.edu'];
    const footballCoach = userIds['coach.football@thapar.edu'];
    const { rows: [cricketTeam] } = await c.query(
      `INSERT INTO teams (name, sport_id, coach_id, description, max_members)
       VALUES ('TIET Cricket XI', $1, $2, 'University men''s and women''s cricket squad', 20) RETURNING team_id`,
      [sportIds.Cricket, cricketCoach],
    );
    await c.query(
      `INSERT INTO teams (name, sport_id, coach_id, description, max_members)
       VALUES ('TIET Football Club', $1, $2, 'University football team', 25)`,
      [sportIds.Football, footballCoach],
    );

    // Aman is already a member of the cricket team (via an accepted direct invite).
    const { rows: [inv] } = await c.query(
      `INSERT INTO team_invitations (team_id, student_id, status, invited_by, expires_at, responded_at)
       VALUES ($1,$2,'ACCEPTED',$3, now() + interval '3 days', now()) RETURNING invitation_id`,
      [cricketTeam.team_id, userIds['aman@thapar.edu'], cricketCoach],
    );
    await c.query(
      `INSERT INTO team_members (team_id, student_id, invitation_id, joined_via) VALUES ($1,$2,$3,'DIRECT_INVITE')`,
      [cricketTeam.team_id, userIds['aman@thapar.edu'], inv.invitation_id],
    );

    // An open cricket audition 7 days from now; registration closes 5 days from now.
    const { rows: [evt] } = await c.query(
      `INSERT INTO selection_events (team_id, title, venue, event_date, start_time, description,
                                     registration_deadline, eligible_years, status, created_by, published_at)
       VALUES ($1, 'Cricket XI Trials', 'Main Cricket Ground', (now() + interval '7 days')::date, '16:00',
               'Bring your own whites. Batting and bowling trials.', now() + interval '5 days',
               ARRAY[1,2,3,4]::smallint[], 'OPEN', $2, now())
       RETURNING event_id`,
      [cricketTeam.team_id, cricketCoach],
    );
    await c.query(
      `INSERT INTO team_applications (event_id, student_id) VALUES ($1,$2)`,
      [evt.event_id, userIds['rohit@thapar.edu']],
    );

    // A welcome notification to everyone active.
    const { rows: [n] } = await c.query(
      `INSERT INTO notifications (title, message, notification_type, audience_type, created_by)
       VALUES ('Welcome', 'The Sports Resource Management System is live.', 'SYSTEM_ANNOUNCEMENT', 'ALL', $1)
       RETURNING notification_id`,
      [admin],
    );
    await c.query(
      `INSERT INTO notification_recipients (notification_id, user_id)
       SELECT $1, user_id FROM users WHERE account_status = 'ACTIVE'`,
      [n.notification_id],
    );
  });

  log(`✔ seeded demo data (all demo passwords: ${env.seedDefaultPassword})`);
}

module.exports = { seed };

if (require.main === module) {
  const { run } = require('./cli');
  run(() => seed());
}
