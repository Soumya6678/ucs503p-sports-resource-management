'use strict';

// Builds a large, realistic demo dataset for presentations.
//
//   npm run db:demo            (development database – WIPES it first)
//   npm run db:demo -- --test  (test database)
//
// Accounts, sports, equipment and facilities are inserted directly (like db/seed.js).
// Everything that *happens* – requests, issues, returns, fines, bookings, blocks, repairs,
// teams, invitations, auditions, feedback, announcements – goes through the real service
// layer, with every input checked by the same validator the API uses, so business rules,
// audit logs and notifications are exactly what the app would produce.
//
// History: activity for "N days ago" is created now and then every timestamp it produced is
// moved back N days. Past bookings are first booked N days ahead (where the rules allow it)
// and then moved back by the same N, so a clash that is impossible in the future is also
// impossible in the past. Finally the real scheduled jobs run (overdue, expiry, completion).
//
// All demo accounts use the password Password@123. The account list is written to
// docs/demo-accounts.md.

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');

const PASSWORD = 'Password@123';

// ---------------------------------------------------------------- small helpers

let seedState = 20261201;
function rand() {
  // mulberry32: same data on every run
  seedState |= 0;
  seedState = (seedState + 0x6d2b79f5) | 0;
  let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const chance = (p) => rand() < p;
const int = (a, b) => a + Math.floor(rand() * (b - a + 1));
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** IST calendar date `days` from today, as YYYY-MM-DD. */
function istDate(days) {
  const d = new Date(Date.now() + 5.5 * 3600e3 + days * 86400e3);
  return d.toISOString().slice(0, 10);
}
const hhmm = (h, m = 0) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

// ---------------------------------------------------------------- reference data

const SPORTS = ['Cricket', 'Football', 'Basketball', 'Badminton', 'Table Tennis', 'Volleyball', 'Athletics', 'General'];

// name, sport, category, total, max per student, max per team, replacement cost
const EQUIPMENT = [
  ['Cricket Bat (English Willow)', 'Cricket', 'Bat', 15, 1, 5, 4500],
  ['Cricket Bat (Kashmir Willow)', 'Cricket', 'Bat', 20, 1, 6, 1800],
  ['Cricket Ball (Leather)', 'Cricket', 'Ball', 40, 1, 6, 650],
  ['Cricket Ball (Tennis, practice)', 'Cricket', 'Ball', 60, 1, 10, 80],
  ['Batting Pads (Pair)', 'Cricket', 'Protective Gear', 16, 1, 4, 1800],
  ['Batting Helmet', 'Cricket', 'Protective Gear', 12, 1, 4, 2200],
  ['Batting Gloves (Pair)', 'Cricket', 'Protective Gear', 16, 1, 4, 900],
  ['Wicket-keeping Gloves', 'Cricket', 'Protective Gear', 4, 1, 1, 1600],
  ['Stumps Set', 'Cricket', 'Field Kit', 6, 1, 2, 1200],
  ['Football (Size 5)', 'Football', 'Ball', 25, 1, 5, 1200],
  ['Training Cones', 'Football', 'Training Aid', 80, 1, 20, 80],
  ['Training Bibs (Set of 10)', 'Football', 'Training Aid', 10, 1, 2, 1500],
  ['Shin Guards (Pair)', 'Football', 'Protective Gear', 20, 1, 6, 450],
  ['Goalkeeper Gloves', 'Football', 'Protective Gear', 6, 1, 2, 1100],
  ['Basketball (Size 7)', 'Basketball', 'Ball', 18, 1, 4, 1500],
  ['Basketball (Size 6)', 'Basketball', 'Ball', 8, 1, 3, 1400],
  ['Badminton Racket', 'Badminton', 'Racket', 24, 1, 4, 1200],
  ['Shuttlecock Tube (Feather)', 'Badminton', 'Shuttle', 30, 1, 4, 900],
  ['Shuttlecock Tube (Nylon)', 'Badminton', 'Shuttle', 20, 1, 4, 450],
  ['Table Tennis Bat', 'Table Tennis', 'Bat', 16, 1, 4, 700],
  ['Table Tennis Balls (Box of 6)', 'Table Tennis', 'Ball', 20, 1, 3, 300],
  ['Volleyball', 'Volleyball', 'Ball', 3, 1, 2, 1300],
  ['Volleyball Net', 'Volleyball', 'Net', 2, 1, 1, 3500],
  ['Stopwatch', 'Athletics', 'Timing', 8, 1, 2, 500],
  ['Relay Baton', 'Athletics', 'Track', 12, 1, 4, 250],
  ['Shot Put (7.26 kg)', 'Athletics', 'Field', 6, 1, 2, 2400],
  ['Javelin', 'Athletics', 'Field', 4, 1, 2, 5200],
  ['Starting Blocks', 'Athletics', 'Track', 4, 1, 2, 6800],
  ['First Aid Kit', 'General', 'Safety', 5, 1, 1, 1500],
  ['Whistle', 'General', 'Officiating', 15, 1, 3, 150],
];

// name, sport (or null), location, capacity
const FACILITIES = [
  ['Main Cricket Ground', 'Cricket', 'North Campus', 40],
  ['Cricket Nets (Practice)', 'Cricket', 'North Campus', 12],
  ['Football Ground', 'Football', 'North Campus', 40],
  ['Basketball Court A', 'Basketball', 'Sports Complex', 20],
  ['Basketball Court B', 'Basketball', 'Sports Complex', 20],
  ['Badminton Court 1', 'Badminton', 'Indoor Hall', 4],
  ['Badminton Court 2', 'Badminton', 'Indoor Hall', 4],
  ['Badminton Court 3', 'Badminton', 'Indoor Hall', 4],
  ['Badminton Court 4', 'Badminton', 'Indoor Hall', 4],
  ['Table Tennis Room', 'Table Tennis', 'Indoor Hall', 8],
  ['Volleyball Court', 'Volleyball', 'Sports Complex', 18],
  ['Athletics Track', 'Athletics', 'South Campus', 60],
  ['Multipurpose Hall', null, 'Sports Complex', 60],
];

// role, name, email, phone, status
const STAFF = [
  ['ADMIN', 'System Admin', 'admin@thapar.edu', '9000000001', 'ACTIVE'],
  ['ADMIN', 'Dr. Anil Kapoor (Dean, Sports)', 'dean.sports@thapar.edu', '9000000010', 'ACTIVE'],
  ['SPORTS_OFFICER', 'Rajesh Sharma (Day shift)', 'officer@thapar.edu', '9000000002', 'ACTIVE'],
  ['SPORTS_OFFICER', 'Pooja Verma (Day shift)', 'officer.day2@thapar.edu', '9000000011', 'ACTIVE'],
  ['SPORTS_OFFICER', 'Amit Kumar (Night shift)', 'officer.night1@thapar.edu', '9000000012', 'ACTIVE'],
  ['SPORTS_OFFICER', 'Sunita Rani (Night shift)', 'officer.night2@thapar.edu', '9000000013', 'ACTIVE'],
  ['MAINTENANCE_STAFF', 'Mohan Lal (Equipment repair)', 'maintenance1@thapar.edu', '9000000003', 'ACTIVE'],
  ['MAINTENANCE_STAFF', 'Suresh Kumar (Equipment repair)', 'maintenance2@thapar.edu', '9000000004', 'ACTIVE'],
  ['MAINTENANCE_STAFF', 'Ramesh Yadav (Grounds)', 'maintenance3@thapar.edu', '9000000014', 'ACTIVE'],
  ['MAINTENANCE_STAFF', 'Baldev Singh (Electrical)', 'maintenance4@thapar.edu', '9000000015', 'ACTIVE'],
  ['MAINTENANCE_STAFF', 'Kamla Devi (Indoor courts)', 'maintenance5@thapar.edu', '9000000016', 'ACTIVE'],
];

// name, email, phone, status, sports [sport, status]
const COACHES = [
  ['Coach Arjun Singh', 'coach.cricket@thapar.edu', '9000000005', 'ACTIVE', [['Cricket', 'APPROVED']]],
  ['Coach Vikram Rathore', 'coach.cricket2@thapar.edu', '9000000020', 'ACTIVE', [['Cricket', 'APPROVED']]],
  ['Coach Priya Mehta', 'coach.football@thapar.edu', '9000000006', 'ACTIVE', [['Football', 'APPROVED'], ['Athletics', 'APPROVED']]],
  ['Coach Gurpreet Sandhu', 'coach.football2@thapar.edu', '9000000021', 'ACTIVE', [['Football', 'APPROVED']]],
  ['Coach Rohan Desai', 'coach.basketball@thapar.edu', '9000000022', 'ACTIVE', [['Basketball', 'APPROVED']]],
  ['Coach Anjali Rao', 'coach.basketball2@thapar.edu', '9000000023', 'ACTIVE', [['Basketball', 'APPROVED']]],
  ['Coach Meera Pillai', 'coach.badminton@thapar.edu', '9000000024', 'ACTIVE', [['Badminton', 'APPROVED']]],
  ['Coach Karan Malhotra', 'coach.badminton2@thapar.edu', '9000000025', 'ACTIVE', [['Badminton', 'APPROVED']]],
  ['Coach Sanjay Bhatia', 'coach.tt@thapar.edu', '9000000026', 'ACTIVE', [['Table Tennis', 'APPROVED']]],
  ['Coach Harpreet Kaur', 'coach.volleyball@thapar.edu', '9000000027', 'ACTIVE', [['Volleyball', 'APPROVED']]],
  ['Coach Neha Sharma', 'coach.athletics@thapar.edu', '9000000028', 'ACTIVE', [['Athletics', 'APPROVED']]],
  ['Coach Pending Verma', 'coach.pending@thapar.edu', '9000000007', 'PENDING_APPROVAL', [['Basketball', 'PENDING']]],
  ['Coach Deepak Yadav', 'coach.pending2@thapar.edu', '9000000029', 'PENDING_APPROVAL', [['Volleyball', 'PENDING'], ['Athletics', 'PENDING']]],
];

// team name, coach email, sport, description, max members, gender rule ('MALE' | 'FEMALE' | null), members wanted
const TEAMS = [
  ['TIET Cricket XI', 'coach.cricket@thapar.edu', 'Cricket', "University men's cricket squad", 20, 'MALE', 14],
  ["TIET Women's Cricket", 'coach.cricket2@thapar.edu', 'Cricket', "University women's cricket squad", 18, 'FEMALE', 10],
  ['TIET Football Club', 'coach.football@thapar.edu', 'Football', 'University football team', 25, 'MALE', 16],
  ['TIET Futsal Squad', 'coach.football2@thapar.edu', 'Football', 'Five-a-side futsal team', 12, null, 8],
  ['TIET Basketball (Men)', 'coach.basketball@thapar.edu', 'Basketball', "Men's basketball team", 15, 'MALE', 10],
  ['TIET Basketball (Women)', 'coach.basketball2@thapar.edu', 'Basketball', "Women's basketball team", 15, 'FEMALE', 8],
  ['TIET Badminton Team', 'coach.badminton@thapar.edu', 'Badminton', 'Inter-university badminton team', 12, null, 9],
  ['TIET Badminton Juniors', 'coach.badminton2@thapar.edu', 'Badminton', 'First and second year badminton players', 12, null, 7],
  ['TIET Table Tennis', 'coach.tt@thapar.edu', 'Table Tennis', 'Table tennis team', 10, null, 6],
  ['TIET Volleyball', 'coach.volleyball@thapar.edu', 'Volleyball', 'University volleyball team', 14, null, 9],
  ['TIET Athletics', 'coach.athletics@thapar.edu', 'Athletics', 'Track and field', 30, null, 12],
  ['TIET Cross Country', 'coach.football@thapar.edu', 'Athletics', 'Long-distance running group', 20, null, 6],
];

const FIRST_M = ['Aarav', 'Vivaan', 'Aditya', 'Arjun', 'Rohan', 'Kabir', 'Ishaan', 'Siddharth', 'Karan', 'Harsh', 'Manav', 'Nikhil', 'Pranav', 'Rahul', 'Sahil', 'Tushar', 'Varun', 'Yash', 'Dhruv', 'Gurnoor', 'Jaskaran', 'Lakshay', 'Mehul', 'Parth', 'Ritvik', 'Shaurya', 'Tanmay', 'Utkarsh', 'Akash', 'Navjot'];
const FIRST_F = ['Ananya', 'Diya', 'Ishita', 'Kavya', 'Meera', 'Nandini', 'Priya', 'Riya', 'Saanvi', 'Tanvi', 'Aditi', 'Bhavya', 'Gauri', 'Harleen', 'Jasleen', 'Khushi', 'Mansi', 'Navya', 'Pallavi', 'Simran', 'Sneha', 'Tanya', 'Vanshika', 'Zoya'];
const LAST = ['Sharma', 'Verma', 'Gupta', 'Singh', 'Kaur', 'Malhotra', 'Bansal', 'Garg', 'Jindal', 'Arora', 'Kapoor', 'Mehta', 'Chopra', 'Aggarwal', 'Sethi', 'Bhatia', 'Khanna', 'Goyal', 'Mittal', 'Saini', 'Thakur', 'Rana', 'Joshi', 'Nair', 'Iyer', 'Reddy', 'Das', 'Sood', 'Grewal', 'Dhillon'];
const DEPARTMENTS = ['Computer Engineering', 'Computer Science & Business Systems', 'Electronics & Communication', 'Electrical Engineering', 'Mechanical Engineering', 'Civil Engineering', 'Chemical Engineering', 'Biotechnology', 'Mathematics', 'Physics'];

// The original demo students keep their emails so earlier instructions still work.
const NAMED_STUDENTS = [
  ['Aman Gupta', 'aman@thapar.edu', 'Computer Engineering', 2, 'MALE'],
  ['Sneha Kapoor', 'sneha@thapar.edu', 'Electronics & Communication', 3, 'FEMALE'],
  ['Rohit Jain', 'rohit@thapar.edu', 'Mechanical Engineering', 1, 'MALE'],
  ['Kavya Nair', 'kavya@thapar.edu', 'Civil Engineering', 4, 'FEMALE'],
];

// ---------------------------------------------------------------- main

async function demo() {
  const env = require('../src/config/env');
  if (env.nodeEnv === 'production') throw new Error('db:demo is disabled when NODE_ENV=production');
  const db = require('../src/config/db');
  const { reset } = require('./reset');

  await reset({ seed: false, log: () => {} });
  console.log(`✔ cleared and migrated "${env.db.database}"`);

  const S = {
    equipmentRequest: require('../src/services/equipmentRequestService'),
    issue: require('../src/services/equipmentIssueService'),
    equipment: require('../src/services/equipmentService'),
    booking: require('../src/services/bookingService'),
    facility: require('../src/services/facilityService'),
    maintenance: require('../src/services/maintenanceService'),
    feedback: require('../src/services/feedbackService'),
    selection: require('../src/services/selectionService'),
    team: require('../src/services/teamService'),
    user: require('../src/services/userService'),
    notify: require('../src/notifications/notificationCenter'),
  };
  const V = {
    eq: require('../src/validators/equipmentValidators'),
    fac: require('../src/validators/facilityValidators'),
    p5: require('../src/validators/phase5Validators'),
    team: require('../src/validators/teamValidators'),
  };
  const { runJob } = require('../src/jobs');

  // Business-rule refusals are expected now and then (a slot taken, a stock limit);
  // they are counted and skipped. Anything else is a real error and stops the script.
  const refused = {};
  async function attempt(fn) {
    try {
      return await fn();
    } catch (err) {
      if (err && err.name === 'ApiError' && err.status < 500) {
        refused[err.code] = (refused[err.code] || 0) + 1;
        return null;
      }
      throw err;
    }
  }
  const q = (sql, params) => db.query(sql, params);

  // ------------------------------------------------------------ accounts and catalogue
  const hash = await bcrypt.hash(PASSWORD, env.bcryptRounds);
  const roleId = Object.fromEntries((await q('SELECT code, role_id FROM roles')).rows.map((r) => [r.code, r.role_id]));
  const sportId = {};
  for (const name of SPORTS) sportId[name] = (await q('INSERT INTO sports (name) VALUES ($1) RETURNING sport_id', [name])).rows[0].sport_id;

  const accounts = []; // for docs/demo-accounts.md
  async function addUser(role, name, email, phone, status = 'ACTIVE') {
    const { rows } = await q(
      `INSERT INTO users (name, email, password_hash, role_id, phone, account_status)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING user_id`,
      [name, email, hash, roleId[role], phone, status],
    );
    accounts.push({ role, name, email, status });
    return rows[0].user_id;
  }

  const ids = {};
  for (const [role, name, email, phone, status] of STAFF) ids[email] = await addUser(role, name, email, phone, status);
  const adminId = ids['admin@thapar.edu'];
  for (const [name, email, phone, status, sports] of COACHES) {
    ids[email] = await addUser('COACH', name, email, phone, status);
    for (const [sport, st] of sports) {
      await q(
        `INSERT INTO coach_sports (coach_id, sport_id, status, decided_by, decided_at) VALUES ($1,$2,$3,$4,$5)`,
        [ids[email], sportId[sport], st, st === 'PENDING' ? null : adminId, st === 'PENDING' ? null : new Date()],
      );
    }
  }

  // 150 students: B.Tech years 1–4 (most), M.Tech (6) and PhD (7); about 40 % women.
  const students = []; // { id, name, email, year, gender }
  const usedEmails = new Set(Object.keys(ids));
  let roll = 1;
  async function addStudent(name, email, department, year, gender, status = 'ACTIVE') {
    const id = await addUser('STUDENT', name, email, `9${String(100000000 + students.length * 7919).slice(0, 9)}`, status);
    const yearCode = year === 6 ? 'MT' : year === 7 ? 'PH' : `B${year}`;
    await q(
      `INSERT INTO student_profiles (user_id, roll_number, department, year, gender) VALUES ($1,$2,$3,$4,$5)`,
      [id, `1021${yearCode}${String(roll++).padStart(3, '0')}`, department, year, gender],
    );
    usedEmails.add(email);
    const s = { id, name, email, year, gender, status };
    if (status === 'ACTIVE') students.push(s);
    return s;
  }
  for (const [name, email, dept, year, gender] of NAMED_STUDENTS) await addStudent(name, email, dept, year, gender);
  while (students.length < 150) {
    const gender = chance(0.4) ? 'FEMALE' : 'MALE';
    const first = pick(gender === 'FEMALE' ? FIRST_F : FIRST_M);
    const last = pick(LAST);
    let email = `${first}.${last}`.toLowerCase() + '@thapar.edu';
    for (let n = 2; usedEmails.has(email); n++) email = `${first}.${last}${n}`.toLowerCase() + '@thapar.edu';
    const r = rand();
    const year = r < 0.24 ? 1 : r < 0.46 ? 2 : r < 0.66 ? 3 : r < 0.84 ? 4 : r < 0.93 ? 6 : 7;
    await addStudent(`${first} ${last}`, email, pick(DEPARTMENTS), year, gender);
  }
  await addStudent('Inactive Student', 'inactive@thapar.edu', 'Chemical Engineering', 2, 'MALE', 'DEACTIVATED');
  console.log(`✔ ${accounts.length} accounts (${students.length} active students)`);

  // Actor objects exactly like the auth middleware builds them.
  const actorCache = new Map();
  async function actor(userId) {
    if (actorCache.has(userId)) return actorCache.get(userId);
    const { rows: [u] } = await q(
      `SELECT u.user_id, u.name, u.email, r.code AS role, u.account_status
       FROM users u JOIN roles r USING (role_id) WHERE u.user_id = $1`,
      [userId],
    );
    const perms = await q(
      `SELECT p.code FROM role_permissions rp JOIN permissions p USING (permission_id)
       JOIN users u ON u.role_id = rp.role_id WHERE u.user_id = $1`,
      [userId],
    );
    const a = { ...u, permissions: new Set(perms.rows.map((p) => p.code)), session_id: null };
    actorCache.set(userId, a);
    return a;
  }
  const officers = ['officer@thapar.edu', 'officer.day2@thapar.edu', 'officer.night1@thapar.edu', 'officer.night2@thapar.edu'];
  const staffEmails = ['maintenance1@thapar.edu', 'maintenance2@thapar.edu', 'maintenance3@thapar.edu', 'maintenance4@thapar.edu', 'maintenance5@thapar.edu'];
  const anOfficer = async () => actor(ids[pick(officers)]);
  const admin = await actor(adminId);

  const equipment = []; // { id, name, sport, total }
  for (const [name, sport, category, total, maxS, maxT, cost] of EQUIPMENT) {
    const officer = ids[pick(officers)];
    const { rows: [e] } = await q(
      `INSERT INTO equipment (name, sport_id, category, total_quantity, available_quantity,
                              max_per_student, max_per_team, replacement_cost, created_by)
       VALUES ($1,$2,$3,$4,$4,$5,$6,$7,$8) RETURNING equipment_id`,
      [name, sportId[sport], category, total, maxS, maxT, cost, officer],
    );
    await q(
      `INSERT INTO equipment_stock_adjustments (equipment_id, change, reason, remarks, adjusted_by, created_at)
       VALUES ($1,$2,'INITIAL','Opening stock', $3, now() - interval '60 days')`,
      [e.equipment_id, total, officer],
    );
    equipment.push({ id: e.equipment_id, name, sport, total });
  }
  const facilities = [];
  for (const [name, sport, location, capacity] of FACILITIES) {
    const { rows: [f] } = await q(
      `INSERT INTO facilities (name, sport_id, location, capacity, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING facility_id`,
      [name, sport ? sportId[sport] : null, location, capacity, ids['officer@thapar.edu']],
    );
    facilities.push({ id: f.facility_id, name, sport });
  }
  console.log(`✔ ${equipment.length} equipment items, ${facilities.length} facilities`);

  // ------------------------------------------------------------ time shifting
  const SHIFT = [
    ['notification_recipients', null, ['read_at', 'push_attempted_at']],
    ['equipment_requests', 'request_date', ['request_date', 'expires_at', 'cancelled_at', 'updated_at']],
    ['equipment_issues', 'issued_at', ['issued_at', 'due_at', 'last_overdue_notice', 'closed_at', 'updated_at']],
    ['equipment_returns', 'returned_at', ['returned_at']],
    ['fines', 'created_at', ['created_at', 'settled_at', 'updated_at']],
    ['bookings', 'created_at', ['created_at', 'starts_at', 'ends_at', 'cancelled_at', 'updated_at']],
    ['maintenance_requests', 'reported_at', ['reported_at', 'completed_at', 'closed_at', 'updated_at']],
    ['maintenance_history', 'changed_at', ['changed_at']],
    ['team_applications', 'applied_at', ['applied_at', 'decided_at', 'updated_at']],
    ['team_invitations', 'created_at', ['created_at', 'expires_at', 'responded_at', 'updated_at']],
    ['team_members', 'joined_at', ['joined_at', 'ended_at']],
    ['selection_events', 'created_at', ['created_at', 'registration_deadline', 'published_at', 'closed_at', 'finalized_at', 'updated_at']],
    ['feedback', 'created_at', ['created_at', 'responded_at', 'updated_at']],
    ['facility_blocks', 'created_at', ['created_at', 'starts_at', 'ends_at', 'lifted_at']],
    ['equipment_stock_adjustments', 'created_at', ['created_at']],
    ['audit_logs', 'created_at', ['created_at']],
    ['notifications', 'created_at', ['created_at']],
  ];
  const now = async () => (await q('SELECT clock_timestamp() AS t')).rows[0].t;
  /** Moves everything created since `since` back by `days` days. */
  // Disabling triggers needs a superuser; hosted databases (e.g. Neon) don't grant that. There,
  // updated_at simply shows when the data was loaded, which no screen relies on.
  const { rows: [me] } = await q('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
  async function shiftBack(since, days) {
    await db.withTransaction(async (c) => {
      if (me.rolsuper) await c.query("SET LOCAL session_replication_role = 'replica'"); // keep updated_at triggers from resetting it
      const iv = `${days} days`;
      for (const [table, key, cols] of SHIFT) {
        const set = cols.map((col) => `${col} = ${col} - $2::interval`).join(', ');
        if (table === 'notification_recipients') {
          await c.query(
            `UPDATE notification_recipients SET ${set}
             WHERE notification_id IN (SELECT notification_id FROM notifications WHERE created_at >= $1)`,
            [since, iv],
          );
          continue;
        }
        const extra = table === 'selection_events' ? ', event_date = event_date - $3::int' : '';
        await c.query(`UPDATE ${table} SET ${set}${extra} WHERE ${key} >= $1`, extra ? [since, iv, days] : [since, iv]);
      }
    });
  }

  // ------------------------------------------------------------ teams (about five weeks ago)
  const teams = []; // { id, name, coach, sport, members:Set }
  const memberOf = new Map(); // studentId -> Set(teamId)
  {
    const since = await now();
    const pool = shuffle(students);
    for (const [name, coachEmail, sport, description, max, gender, wanted] of TEAMS) {
      const coach = await actor(ids[coachEmail]);
      const team = await S.team.create(coach, V.team.createTeam.parse({ name, sport_id: sportId[sport], description, max_members: max }));
      const t = { id: team.team_id, name, coach, sport, gender, max, members: new Set() };
      teams.push(t);
      const candidates = pool.filter((s) => (!gender || s.gender === gender) && !(memberOf.get(s.id)?.size >= 1) &&
        (name !== 'TIET Badminton Juniors' || s.year <= 2));
      for (const s of candidates.slice(0, wanted)) {
        const inv = await attempt(() => S.team.inviteDirect(coach, t.id, V.team.invite.parse({ student_id: s.id })));
        if (!inv) continue;
        const me = await actor(s.id);
        const ok = await attempt(() => S.team.respond(me, inv.invitation_id, V.team.respond.parse({ response: 'ACCEPT' })));
        if (ok) {
          t.members.add(s.id);
          if (!memberOf.has(s.id)) memberOf.set(s.id, new Set());
          memberOf.get(s.id).add(t.id);
        }
      }
    }
    // A few students declined an invitation.
    for (const t of teams.slice(0, 4)) {
      const s = pool.find((x) => !memberOf.has(x.id) && (!t.gender || x.gender === t.gender));
      const inv = s && (await attempt(() => S.team.inviteDirect(t.coach, t.id, { student_id: s.id })));
      if (inv) await attempt(async () => S.team.respond(await actor(s.id), inv.invitation_id, { response: 'DECLINE' }));
    }
    // An old squad from last season, archived.
    const old = await S.team.create(teams[0].coach, V.team.createTeam.parse({
      name: 'TIET Cricket B (2025)', sport_id: sportId.Cricket, description: 'Last season\'s second XI', max_members: 15,
    }));
    await attempt(() => S.team.update(teams[0].coach, old.team_id, V.team.updateTeam.parse({ status: 'ARCHIVED' })));
    await shiftBack(since, 35);
    console.log(`✔ ${teams.length + 1} teams, ${[...memberOf.keys()].length} students in teams`);
  }

  // ------------------------------------------------------------ helpers for activity
  const studentActor = (s) => actor(s.id);
  const bySport = (sport) => equipment.filter((e) => e.sport === sport);
  const blockedStudents = new Set(); // have unpaid fines or overdue items: cannot request any more

  async function equipmentCycle(s, outcome) {
    const me = await studentActor(s);
    const e = pick(equipment.filter((x) => x.total >= 4));
    const req = await attempt(() => S.equipmentRequest.create(me, V.eq.createRequest.parse({ equipment_id: e.id })));
    if (!req || req.status !== 'ACCEPTED') return null;
    const officer = await anOfficer();
    const iss = await attempt(() => S.issue.issue(officer, V.eq.issue.parse({ request_id: req.request_id })));
    if (!iss || !outcome) return iss;
    const item = { quantity: 1, outcome };
    if (outcome === 'DESTROYED') item.fine_amount = int(3, 9) * 100;
    if (outcome === 'DAMAGED' && chance(0.4)) item.fine_amount = int(1, 3) * 100;
    if (outcome !== 'GOOD') item.remarks = pick(['Handle cracked', 'Seam split', 'Grip torn', 'Strings broken', 'Dented', 'Left out in the rain']);
    await attempt(() => S.issue.recordReturn(officer, V.eq.returnItems.parse({ issue_id: iss.issue_id, items: [item] })));
    return iss;
  }

  async function settleFinesOf(studentIds, share = 1) {
    const { rows } = await q(`SELECT fine_id, user_id FROM fines WHERE status = 'UNPAID' AND user_id = ANY($1::bigint[])`, [studentIds]);
    for (const f of rows) {
      if (!chance(share)) {
        blockedStudents.add(f.user_id);
        continue;
      }
      const officer = await anOfficer();
      await attempt(() => S.issue.settleFine(officer, f.fine_id, V.eq.settleFine.parse(
        chance(0.8) ? { status: 'PAID', remarks: `Receipt ${int(10000, 99999)}` } : { status: 'WAIVED', remarks: 'First offence, waived' },
      )));
    }
  }

  async function repairCycle(maintenanceId, { finish = 'REPAIRED', close = 'ACCEPT', reopen = false } = {}) {
    const officer = await anOfficer();
    const staff = await actor(ids[pick(staffEmails)]);
    if (chance(0.5)) await attempt(() => S.maintenance.assign(officer, maintenanceId, V.p5.assign.parse({ assigned_to: staff.user_id })));
    else await attempt(() => S.maintenance.claim(staff, maintenanceId));
    if (!finish) return;
    await attempt(() => S.maintenance.updateStatus(staff, maintenanceId, V.p5.updateStatus.parse({ status: 'IN_PROGRESS' })));
    if (finish === 'IN_PROGRESS') return;
    const remarks = finish === 'REPAIRED'
      ? pick(['Re-glued and clamped overnight', 'Replaced the grip', 'Re-stitched the seam', 'Restrung and tensioned', 'Tightened and oiled the fittings'])
      : pick(['Cracked through, not safe to use', 'Bladder split beyond repair', 'Frame bent, cannot be straightened']);
    await attempt(() => S.maintenance.updateStatus(staff, maintenanceId, V.p5.updateStatus.parse({ status: finish, remarks })));
    if (!close) return;
    if (reopen) {
      // Reopening puts the job straight back to IN_PROGRESS.
      await attempt(() => S.maintenance.close(officer, maintenanceId, V.p5.close.parse({ decision: 'REOPEN', remarks: 'Still wobbles, please fix properly' })));
      await attempt(() => S.maintenance.updateStatus(staff, maintenanceId, V.p5.updateStatus.parse({ status: 'REPAIRED', remarks: 'Re-fixed with a metal bracket' })));
    }
    await attempt(() => S.maintenance.close(officer, maintenanceId, V.p5.close.parse({ decision: 'ACCEPT' })));
  }

  async function reportDamage(s, { facility = false } = {}) {
    const me = await studentActor(s);
    const body = facility
      ? { facility_id: pick(facilities).id, description: pick(['Net is torn in the middle', 'Floor is slippery near the baseline', 'Light above court flickers', 'Boundary rope is broken', 'Water leaking from the roof']) }
      : { equipment_id: pick(equipment).id, quantity: 1, description: pick(['Found it damaged after practice', 'Grip came off while playing', 'Ball is losing air', 'Cracked near the handle', 'Strap is torn']) };
    const m = await attempt(() => S.maintenance.report(me, V.p5.reportDamage.parse(body)));
    return m?.maintenance_id ?? null;
  }

  /** A booking `daysAhead` days from today, trying a few start times until one is free. */
  async function book(user, { daysAhead, team = null, hours = 1, facility = null }) {
    const forSport = team ? facilities.filter((x) => x.sport === team.sport) : [];
    const f = facility ?? pick(forSport.length ? forSport : facilities);
    for (let tries = 0; tries < 6; tries++) {
      const start = int(7, 20 - hours);
      const body = { facility_id: f.id, date: istDate(daysAhead), start_time: hhmm(start), end_time: hhmm(start + hours) };
      if (team) {
        body.team_id = team.id;
        body.purpose = pick(['Practice session', 'Fitness drills', 'Match preparation', 'Skills training']);
      } else if (chance(0.4)) body.purpose = pick(['Practice with friends', 'Evening game', 'Fitness', 'Hostel match']);
      const b = await attempt(() => S.booking.create(user, V.fac.createBooking.parse(body)));
      if (b) return b;
    }
    return null;
  }

  async function feedbackItem(s, respond) {
    const me = await studentActor(s);
    const [type, subject, description] = pick([
      ['SUGGESTION', 'More evening badminton slots', 'Courts are full after 6 PM. Could the hall stay open until 10?'],
      ['COMPLAINT', 'Football ground lights', 'Two floodlights on the east side have not worked for a week.'],
      ['FEEDBACK', 'Quick equipment issue', 'Got my bat within two minutes at the desk. Very smooth.'],
      ['COMPLAINT', 'Shuttlecocks quality', 'The feather shuttles break after a few rallies.'],
      ['SUGGESTION', 'Gym equipment', 'Please add more dumbbells in the multipurpose hall.'],
      ['FEEDBACK', 'Clean courts', 'The basketball courts are much cleaner this semester.'],
      ['COMPLAINT', 'Booking cancelled', 'My booking was cancelled because of a block; please inform earlier.'],
      ['SUGGESTION', 'Table tennis timing', 'Open the TT room on Sunday mornings as well.'],
    ]);
    const fb = await attempt(() => S.feedback.submit(me, V.p5.submitFeedback.parse({ feedback_type: type, subject, description, ...(chance(0.6) ? { rating: int(2, 5) } : {}) })));
    if (fb && respond) {
      await attempt(async () => S.feedback.respond(await anOfficer(), fb.feedback_id, V.p5.respondFeedback.parse(
        respond === 'RESOLVED'
          ? { status: 'RESOLVED', response: pick(['Thanks, this has been fixed.', 'Noted. We have updated the timings.', 'We spoke to the vendor; new stock arrives next week.']) }
          : { status: 'IN_REVIEW', response: 'We are looking into it.' },
      )));
    }
  }

  // ------------------------------------------------------------ history: 27 to 2 days ago
  const coaches = [...new Set(teams.map((t) => t.coach.user_id))];
  for (const daysAgo of [27, 22, 17, 13, 9, 6, 4, 2]) {
    const since = await now();
    const batch = shuffle(students).slice(0, 18);

    // Equipment borrowed and returned (mostly fine, some damaged or destroyed).
    for (const s of batch.slice(0, 14)) {
      const r = rand();
      await equipmentCycle(s, r < 0.72 ? 'GOOD' : r < 0.9 ? 'DAMAGED' : 'DESTROYED');
    }
    // Older fines are mostly settled; the most recent ones stay unpaid.
    await settleFinesOf(batch.map((s) => s.id), daysAgo > 4 ? 0.85 : 0.3);
    // Coaches borrow kit for their teams and bring it back.
    for (const t of shuffle(teams).slice(0, 3)) {
      const kit = pick(bySport(t.sport));
      if (!kit) continue;
      const req = await attempt(() => S.equipmentRequest.create(t.coach, V.eq.createRequest.parse({ equipment_id: kit.id, team_id: t.id, quantity: 2 })));
      if (req?.status !== 'ACCEPTED') continue;
      const iss = await attempt(async () => S.issue.issue(await anOfficer(), { request_id: req.request_id }));
      if (iss) await attempt(async () => S.issue.recordReturn(await anOfficer(), { issue_id: iss.issue_id, items: [{ quantity: iss.issued_quantity ?? 2, outcome: 'GOOD' }] }));
    }

    // Damage reports and returned-damaged items, repaired and checked.
    for (const s of batch.slice(14, 17)) await reportDamage(s, { facility: chance(0.3) });
    const { rows: jobs } = await q(`SELECT maintenance_id FROM maintenance_requests WHERE reported_at >= $1`, [since]);
    for (const [i, j] of jobs.entries()) {
      await repairCycle(j.maintenance_id, { finish: i % 5 === 4 ? 'IRREPARABLE' : 'REPAIRED', reopen: i % 7 === 3 });
    }

    // Bookings: made `ahead` days in advance, so after moving back they lie in the past.
    const ahead = Math.min(Math.max(daysAgo - 2, 1), 13);
    const placed = [];
    for (const s of batch) {
      const b = await book(await studentActor(s), { daysAhead: int(1, ahead), hours: chance(0.4) ? 2 : 1 });
      if (b) placed.push(b);
    }
    for (const coachId of shuffle(coaches).slice(0, 4)) {
      const t = teams.find((x) => x.coach.user_id === coachId);
      const b = await book(t.coach, { daysAhead: int(1, ahead), team: t, hours: 2 });
      if (b) placed.push(b);
    }
    // Some cancelled by the student before the day.
    for (const b of placed.filter(() => chance(0.12))) {
      await attempt(async () => S.booking.cancel(await actor(b.user_id), b.booking_id, V.fac.cancelBooking.parse({ reason: pick(['Exam clash', 'Not feeling well', 'Rain forecast']) })));
    }
    // Feedback from that week.
    for (const s of batch.slice(0, 2)) await feedbackItem(s, chance(0.7) ? 'RESOLVED' : 'IN_REVIEW');

    // A purchase now and then.
    if (daysAgo % 2 === 1) {
      const e = pick(equipment);
      await attempt(async () => S.equipment.adjustStock(await anOfficer(), e.id, V.eq.adjustStock.parse({ change: int(2, 6), reason: 'PURCHASE', remarks: 'New stock from vendor' })));
    }

    await shiftBack(since, daysAgo);
    // Repairs took a few hours to two days, not seconds.
    await q(
      `UPDATE maintenance_requests SET reported_at = reported_at - (interval '1 hour' * (5 + maintenance_id % 40))
       WHERE reported_at >= $1::timestamptz - $2::interval`, [since, `${daysAgo} days`],
    );

    // Officers mark a few no-shows; then the nightly job completes the rest.
    const { rows: past } = await q(
      `SELECT booking_id FROM bookings WHERE status = 'CONFIRMED' AND created_at >= $1::timestamptz - $2::interval AND starts_at < now() - interval '1 hour'`,
      [since, `${daysAgo} days`],
    );
    for (const b of past.filter(() => chance(0.08))) {
      await attempt(async () => S.booking.markNoShow(await anOfficer(), b.booking_id, V.fac.noShow.parse({ remarks: 'Court was empty at start time' })));
    }
    await runJob('complete-past-bookings');
    process.stdout.write(`  history ${daysAgo} days ago done\n`);
  }

  // A facility block in the past that was lifted early.
  {
    const since = await now();
    const f = facilities.find((x) => x.name === 'Basketball Court B');
    const r = await attempt(async () => S.facility.createBlock(await anOfficer(), f.id, V.fac.createBlock.parse({
      starts_at: `${istDate(1)}T08:00:00+05:30`, ends_at: `${istDate(3)}T20:00:00+05:30`, reason: 'Hoop replacement',
    })));
    if (r?.blockId) await attempt(async () => S.facility.liftBlock(await anOfficer(), r.blockId));
    await shiftBack(since, 12);
  }
  console.log('✔ four weeks of history');

  // ------------------------------------------------------------ today: what every screen shows now
  const free = shuffle(students.filter((s) => !blockedStudents.has(s.id)));
  let cursor = 0;
  const next = (n) => free.slice(cursor, (cursor += n));

  // Equipment: waiting to be collected, out with people, overdue, partly returned, lost, waitlisted.
  for (const s of next(10)) {
    const e = pick(equipment.filter((x) => x.total >= 6));
    await attempt(async () => S.equipmentRequest.create(await studentActor(s), { equipment_id: e.id, quantity: 1 }));
  }
  for (const s of next(22)) await equipmentCycle(s, null); // issued, out now
  const volleyball = equipment.find((e) => e.name === 'Volleyball');
  for (const s of next(5)) {
    const me = await studentActor(s);
    const req = await attempt(() => S.equipmentRequest.create(me, { equipment_id: volleyball.id, quantity: 1 }));
    if (req?.status === 'ACCEPTED') await attempt(async () => S.issue.issue(await anOfficer(), { request_id: req.request_id }));
  }
  // Overdue: out for a few days past the due time.
  {
    const since = await now();
    for (const s of next(6)) await equipmentCycle(s, null);
    await shiftBack(since, 3);
  }
  // Lost: only once an item has been overdue for equipment.lost_after_days (backend rule).
  {
    const since = await now();
    const out = [];
    for (const s of next(2)) out.push(await equipmentCycle(s, null));
    await shiftBack(since, 12);
    await runJob('mark-overdue-equipment');
    const lost = out.find(Boolean);
    if (lost) {
      await attempt(async () => S.issue.markLost(await anOfficer(), lost.issue_id, V.eq.markLost.parse({ fine_amount: 900, remarks: 'Left at the hostel ground, not found' })));
    }
  }
  // Partly returned team kit and one lost item.
  {
    const t = teams.find((x) => x.sport === 'Football');
    const cones = equipment.find((e) => e.name === 'Training Cones');
    const req = await attempt(() => S.equipmentRequest.create(t.coach, { equipment_id: cones.id, team_id: t.id, quantity: 20 }));
    if (req?.status === 'ACCEPTED') {
      const iss = await attempt(async () => S.issue.issue(await anOfficer(), { request_id: req.request_id, quantity: 16, remarks: 'Only 16 ready at the desk' }));
      if (iss) await attempt(async () => S.issue.recordReturn(await anOfficer(), { issue_id: iss.issue_id, items: [{ quantity: 10, outcome: 'GOOD' }] }));
    }
  }
  // Cancelled and expired requests.
  for (const s of next(4)) {
    const me = await studentActor(s);
    const req = await attempt(() => S.equipmentRequest.create(me, { equipment_id: pick(equipment.filter((x) => x.total >= 6)).id, quantity: 1 }));
    if (req) await attempt(() => S.equipmentRequest.cancel(me, req.request_id));
  }
  {
    const since = await now();
    for (const s of next(4)) {
      await attempt(async () => S.equipmentRequest.create(await studentActor(s), { equipment_id: pick(equipment.filter((x) => x.total >= 6)).id, quantity: 1 }));
    }
    await shiftBack(since, 4);
  }
  // Team kit out with coaches right now.
  for (const t of shuffle(teams).slice(0, 4)) {
    const kit = pick(bySport(t.sport));
    const req = kit && (await attempt(() => S.equipmentRequest.create(t.coach, { equipment_id: kit.id, team_id: t.id, quantity: 2 })));
    if (req?.status === 'ACCEPTED' && chance(0.7)) await attempt(async () => S.issue.issue(await anOfficer(), { request_id: req.request_id }));
  }

  // Maintenance at every stage.
  {
    const reporters = next(12);
    const fresh = [];
    for (const [i, s] of reporters.entries()) fresh.push(await reportDamage(s, { facility: i % 4 === 0 }));
    const plan = ['NEW', 'NEW', 'NEW', 'ASSIGNED', 'ASSIGNED', 'ASSIGNED', 'IN_PROGRESS', 'IN_PROGRESS', 'IN_PROGRESS', 'REPAIRED', 'REPAIRED', 'IRREPARABLE'];
    for (const [i, m] of fresh.entries()) {
      if (!m || plan[i] === 'NEW') continue;
      await repairCycle(m, {
        finish: plan[i] === 'ASSIGNED' ? null : plan[i],
        close: false,
      });
    }
  }

  // Bookings: today (booked yesterday for today), the next two weeks, and team practice.
  {
    const since = await now();
    for (const s of next(10)) await book(await studentActor(s), { daysAhead: 1, hours: chance(0.5) ? 2 : 1 });
    for (const t of teams.slice(0, 3)) await book(t.coach, { daysAhead: 1, team: t, hours: 2 });
    await shiftBack(since, 1);
  }
  for (const s of next(30)) await book(await studentActor(s), { daysAhead: int(1, 13), hours: chance(0.4) ? 2 : 1 });
  for (const t of teams) {
    for (let k = 0; k < 2; k++) await book(t.coach, { daysAhead: int(1, 20), team: t, hours: 2 });
  }
  // Blocks: one active now (bookings that clashed are cancelled and their owners told), one upcoming.
  {
    const court4 = facilities.find((x) => x.name === 'Badminton Court 4');
    await attempt(async () => S.facility.createBlock(await anOfficer(), court4.id, V.fac.createBlock.parse({
      reason: 'Floor resurfacing', ends_at: `${istDate(3)}T20:00:00+05:30`,
    })));
    const ground = facilities.find((x) => x.name === 'Main Cricket Ground');
    for (const s of next(3)) await book(await studentActor(s), { daysAhead: 5, facility: ground, hours: 1 });
    await attempt(async () => S.facility.createBlock(await anOfficer(), ground.id, V.fac.createBlock.parse({
      starts_at: `${istDate(5)}T06:00:00+05:30`, ends_at: `${istDate(5)}T21:00:00+05:30`, reason: 'Inter-university match',
    })));
  }

  // Auditions in every state.
  {
    const eventBody = (t, over = {}) => V.team.createEvent.parse({
      team_id: t.id,
      title: `${t.name} Trials`,
      venue: facilities.find((f) => f.sport === t.sport)?.name ?? 'Multipurpose Hall',
      event_date: istDate(10),
      start_time: '16:00',
      description: 'Bring your own kit. Warm-up starts 15 minutes before.',
      registration_deadline: `${istDate(8)}T18:00:00+05:30`,
      eligible_years: [1, 2, 3, 4, 6, 7],
      ...(t.gender ? { eligible_genders: [t.gender] } : {}),
      ...over,
    });
    const apply = async (event, t, n) => {
      const out = [];
      for (const s of shuffle(students).filter((x) => !t.members.has(x.id) && (!t.gender || x.gender === t.gender)).slice(0, n)) {
        const a = await attempt(async () => S.selection.apply(await studentActor(s), event.event_id));
        if (a) out.push(a);
      }
      return out;
    };
    const [open1, open2, closed1, final1, draft1, cancel1] = teams;
    for (const t of [open1, open2, teams[6], teams[10]]) {
      const e = await attempt(() => S.selection.create(t.coach, eventBody(t)));
      if (e) await apply(e, t, int(5, 12));
    }
    // Closed: selections being made.
    {
      const e = await attempt(() => S.selection.create(closed1.coach, eventBody(closed1, { title: `${closed1.name} Selection Round` })));
      if (e) {
        const apps = await apply(e, closed1, 10);
        await attempt(() => S.selection.changeStatus(closed1.coach, e.event_id, { action: 'CLOSE' }));
        for (const [i, a] of apps.entries()) {
          if (i < 3) await attempt(() => S.selection.decide(closed1.coach, a.application_id, V.team.decision.parse({ decision: 'SELECT' })));
          else if (i < 6) await attempt(() => S.selection.decide(closed1.coach, a.application_id, V.team.decision.parse({ decision: 'REJECT', remarks: 'Keep practising, try next season' })));
        }
      }
    }
    // Finalized two weeks ago; some accepted, some still pending.
    {
      const since = await now();
      const e = await attempt(() => S.selection.create(final1.coach, eventBody(final1, { title: `${final1.name} Open Trials` })));
      if (e) {
        const apps = await apply(e, final1, 8);
        await attempt(() => S.selection.changeStatus(final1.coach, e.event_id, { action: 'CLOSE' }));
        for (const [i, a] of apps.entries()) {
          await attempt(() => S.selection.decide(final1.coach, a.application_id, { decision: i < 4 ? 'SELECT' : 'REJECT' }));
        }
        await attempt(() => S.selection.changeStatus(final1.coach, e.event_id, { action: 'FINALIZE' }));
        const { rows: invs } = await q(`SELECT invitation_id, student_id FROM team_invitations WHERE status = 'PENDING' AND team_id = $1`, [final1.id]);
        for (const [i, inv] of invs.entries()) {
          if (i < 2) await attempt(async () => S.team.respond(await actor(inv.student_id), inv.invitation_id, { response: 'ACCEPT' }));
        }
      }
      await shiftBack(since, 2);
    }
    // A draft and a cancelled audition.
    await attempt(() => S.selection.create(draft1.coach, eventBody(draft1, { title: `${draft1.name} Spring Trials`, publish: false })));
    {
      const e = await attempt(() => S.selection.create(cancel1.coach, eventBody(cancel1, { title: `${cancel1.name} Weekend Trials` })));
      if (e) await attempt(() => S.selection.changeStatus(cancel1.coach, e.event_id, { action: 'CANCEL' }));
    }
    // A direct invitation still waiting for an answer, and one the coach withdrew.
    for (const t of teams.slice(6, 9)) {
      const s = shuffle(students).find((x) => !t.members.has(x.id) && (!t.gender || x.gender === t.gender));
      const inv = s && (await attempt(() => S.team.inviteDirect(t.coach, t.id, { student_id: s.id })));
      if (inv && t === teams[8]) await attempt(() => S.team.cancelInvitation(t.coach, inv.invitation_id));
    }
  }

  // The named demo students (aman@, sneha@, rohit@, kavya@) are the ones shown in demos:
  // make sure each has something upcoming and something requested.
  for (const s of students.filter((x) => NAMED_STUDENTS.some(([, email]) => email === x.email))) {
    const me = await studentActor(s);
    const { rows: [has] } = await q(
      `SELECT count(*)::int AS n FROM bookings WHERE user_id = $1 AND status = 'CONFIRMED' AND starts_at > now()`, [s.id]);
    if (!has.n) await book(me, { daysAhead: int(2, 6), hours: 1 });
    const { rows: [open] } = await q(
      `SELECT (SELECT count(*) FROM equipment_requests WHERE user_id = $1 AND status IN ('ACCEPTED','WAITLISTED'))
            + (SELECT count(*) FROM equipment_issues WHERE user_id = $1 AND status IN ('ACTIVE','OVERDUE','PARTIALLY_RETURNED')) AS n`, [s.id]);
    if (!Number(open.n)) {
      for (const e of shuffle(equipment.filter((x) => x.total >= 6)).slice(0, 3)) {
        if (await attempt(() => S.equipmentRequest.create(me, { equipment_id: e.id, quantity: 1 }))) break;
      }
    }
  }

  // Feedback waiting for a reply, and announcements.
  for (const s of next(5)) await feedbackItem(s, null);
  await attempt(() => S.notify.send(admin, V.p5.sendNotification.parse({
    title: 'Inter-hostel sports week', message: 'Registrations open next Monday at the sports office. All hostels welcome.', audience: { type: 'ALL_STUDENTS' },
  })));
  await attempt(async () => S.notify.send(await actor(ids['officer@thapar.edu']), V.p5.sendNotification.parse({
    title: 'Badminton Court 4 closed', message: 'Court 4 is closed for floor resurfacing until later this week. Please use Courts 1–3.', audience: { type: 'ALL_STUDENTS' },
  })));
  await attempt(() => S.notify.send(admin, V.p5.sendNotification.parse({
    title: 'Monthly stock check', message: 'Please complete the equipment count by Friday evening.', audience: { type: 'ROLE', role: 'SPORTS_OFFICER' },
  })));
  for (const t of teams.slice(0, 5)) {
    await attempt(() => S.notify.send(t.coach, V.p5.sendNotification.parse({
      title: `${t.name}: practice reminder`, message: 'Practice tomorrow at 6 AM sharp. Bring water and full kit.', audience: { type: 'TEAM', team_id: t.id },
    })));
  }

  // Two students left the college (deactivating also releases what they held).
  for (const s of free.slice(-2)) {
    await attempt(() => S.user.setStatus(admin, s.id, { status: 'DEACTIVATED', reason: 'Left the college' }));
  }

  // The scheduled jobs, exactly as the server runs them.
  for (const job of ['expire-equipment-requests', 'expire-team-invitations', 'mark-overdue-equipment', 'overdue-reminders', 'complete-past-bookings']) {
    await runJob(job);
  }
  // People have read most of their older notifications.
  await q(`UPDATE notification_recipients nr SET is_read = true, read_at = n.created_at + interval '3 hours'
           FROM notifications n WHERE n.notification_id = nr.notification_id AND n.created_at < now() - interval '2 days'
           AND (nr.user_id % 5) <> 0`);

  // ------------------------------------------------------------ summary and account list
  const count = async (sql) => (await q(sql)).rows.map((r) => `${r.k}: ${r.n}`).join(', ');
  console.log('✔ today\'s activity');
  console.log('  requests:     ' + (await count(`SELECT status k, count(*) n FROM equipment_requests GROUP BY 1 ORDER BY 1`)));
  console.log('  issues:       ' + (await count(`SELECT status k, count(*) n FROM equipment_issues GROUP BY 1 ORDER BY 1`)));
  console.log('  fines:        ' + (await count(`SELECT status k, count(*) n FROM fines GROUP BY 1 ORDER BY 1`)));
  console.log('  bookings:     ' + (await count(`SELECT status k, count(*) n FROM bookings GROUP BY 1 ORDER BY 1`)));
  console.log('  maintenance:  ' + (await count(`SELECT status k, count(*) n FROM maintenance_requests GROUP BY 1 ORDER BY 1`)));
  console.log('  auditions:    ' + (await count(`SELECT status k, count(*) n FROM selection_events GROUP BY 1 ORDER BY 1`)));
  console.log('  invitations:  ' + (await count(`SELECT status k, count(*) n FROM team_invitations GROUP BY 1 ORDER BY 1`)));
  console.log('  feedback:     ' + (await count(`SELECT status k, count(*) n FROM feedback GROUP BY 1 ORDER BY 1`)));
  console.log('  refused by business rules (skipped): ' + (Object.entries(refused).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'));

  const { rows: finalUsers } = await q(
    `SELECT r.code AS role, u.name, u.email, u.account_status AS status FROM users u JOIN roles r USING (role_id) ORDER BY u.user_id`,
  );
  writeAccounts(finalUsers);
  console.log(`✔ account list written to docs/demo-accounts.md (password for every account: ${PASSWORD})`);
}

function writeAccounts(accounts) {
  const order = ['ADMIN', 'SPORTS_OFFICER', 'MAINTENANCE_STAFF', 'COACH', 'STUDENT'];
  const title = { ADMIN: 'Admins', SPORTS_OFFICER: 'Sports Officers', MAINTENANCE_STAFF: 'Maintenance Staff', COACH: 'Coaches', STUDENT: 'Students' };
  let md = `# Demo accounts\n\nCreated by \`npm run db:demo\`. **Every account's password is \`${PASSWORD}\`.**\n\n` +
    'Run the script again the day before a demo: dates (today, overdue, upcoming) are relative to when it runs.\n';
  for (const role of order) {
    const list = accounts.filter((a) => a.role === role);
    md += `\n## ${title[role]} (${list.length})\n\n| Name | Email | Status |\n|---|---|---|\n`;
    for (const a of list) md += `| ${a.name} | \`${a.email}\` | ${a.status === 'ACTIVE' ? 'Active' : a.status === 'PENDING_APPROVAL' ? 'Waiting for approval' : 'Deactivated'} |\n`;
  }
  fs.writeFileSync(path.join(__dirname, '..', 'docs', 'demo-accounts.md'), md);
}

module.exports = { demo };

if (require.main === module) {
  const { run } = require('./cli');
  run(() => demo());
}
