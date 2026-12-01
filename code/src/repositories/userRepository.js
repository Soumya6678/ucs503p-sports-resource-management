'use strict';

// SQL for users, student profiles and coach sports. Every function takes a `db`
// argument (the pool or a transaction client) so services control transactions.

const PUBLIC_USER_COLUMNS = `
  u.user_id, u.name, u.email, u.phone, u.account_status, r.code AS role,
  u.last_login_at, u.created_at, u.updated_at`;

/** Used by the auth middleware on every request: identity, status and live permissions. */
async function findAuthContext(db, userId) {
  const { rows } = await db.query(
    `SELECT u.user_id, u.name, u.email, u.account_status, u.token_version, u.role_id, r.code AS role,
            COALESCE(ARRAY(
              SELECT p.code FROM role_permissions rp JOIN permissions p USING (permission_id)
              WHERE rp.role_id = u.role_id ORDER BY p.code), '{}') AS permissions
     FROM users u JOIN roles r USING (role_id)
     WHERE u.user_id = $1`,
    [userId],
  );
  return rows[0] || null;
}

async function findByEmailWithHash(db, email) {
  const { rows } = await db.query(
    `SELECT u.user_id, u.email, u.password_hash, u.account_status, u.token_version, r.code AS role
     FROM users u JOIN roles r USING (role_id) WHERE u.email = $1`,
    [email],
  );
  return rows[0] || null;
}

async function findPasswordHash(db, userId) {
  const { rows } = await db.query('SELECT password_hash FROM users WHERE user_id = $1', [userId]);
  return rows[0] ? rows[0].password_hash : null;
}

async function emailExists(db, email) {
  const { rowCount } = await db.query('SELECT 1 FROM users WHERE email = $1', [email]);
  return rowCount > 0;
}

async function rollNumberExists(db, rollNumber, exceptUserId = null) {
  const { rowCount } = await db.query(
    'SELECT 1 FROM student_profiles WHERE lower(roll_number) = lower($1) AND user_id IS DISTINCT FROM $2',
    [rollNumber, exceptUserId],
  );
  return rowCount > 0;
}

async function roleIdByCode(db, code) {
  const { rows } = await db.query('SELECT role_id FROM roles WHERE code = $1', [code]);
  return rows[0] ? rows[0].role_id : null;
}

async function insertUser(db, { name, email, passwordHash, roleId, phone, accountStatus, createdBy = null }) {
  const { rows } = await db.query(
    `INSERT INTO users (name, email, password_hash, role_id, phone, account_status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING user_id`,
    [name, email, passwordHash, roleId, phone, accountStatus, createdBy],
  );
  return rows[0].user_id;
}

async function insertStudentProfile(db, userId, { rollNumber, department, year, gender }) {
  await db.query(
    `INSERT INTO student_profiles (user_id, roll_number, department, year, gender) VALUES ($1,$2,$3,$4,$5)`,
    [userId, rollNumber, department, year, gender],
  );
}

async function insertCoachSports(db, coachId, sportIds) {
  await db.query(
    `INSERT INTO coach_sports (coach_id, sport_id) SELECT $1, unnest($2::int[])`,
    [coachId, sportIds],
  );
}

/** Full profile for GET /auth/me and admin views. */
async function findProfile(db, userId) {
  const { rows } = await db.query(
    `SELECT ${PUBLIC_USER_COLUMNS},
            CASE WHEN sp.user_id IS NULL THEN NULL ELSE json_build_object(
              'roll_number', sp.roll_number, 'department', sp.department,
              'year', sp.year, 'gender', sp.gender) END AS student_profile,
            CASE WHEN r.code = 'COACH' THEN COALESCE((
              SELECT json_agg(json_build_object('sport_id', s.sport_id, 'name', s.name, 'status', cs.status)
                              ORDER BY s.name)
              FROM coach_sports cs JOIN sports s USING (sport_id) WHERE cs.coach_id = u.user_id), '[]'::json)
            END AS coach_sports
     FROM users u
     JOIN roles r USING (role_id)
     LEFT JOIN student_profiles sp ON sp.user_id = u.user_id
     WHERE u.user_id = $1`,
    [userId],
  );
  return rows[0] || null;
}

async function updateBasic(db, userId, { name, phone }) {
  await db.query(
    `UPDATE users SET name = COALESCE($2, name), phone = COALESCE($3, phone) WHERE user_id = $1`,
    [userId, name ?? null, phone ?? null],
  );
}

async function updatePassword(db, userId, passwordHash) {
  await db.query('UPDATE users SET password_hash = $2 WHERE user_id = $1', [userId, passwordHash]);
}

async function bumpTokenVersion(db, userId) {
  await db.query('UPDATE users SET token_version = token_version + 1 WHERE user_id = $1', [userId]);
}

async function touchLastLogin(db, userId) {
  await db.query('UPDATE users SET last_login_at = now() WHERE user_id = $1', [userId]);
}

async function activeUserIdsByRole(db, roleCode) {
  const { rows } = await db.query(
    `SELECT u.user_id FROM users u JOIN roles r USING (role_id)
     WHERE r.code = $1 AND u.account_status = 'ACTIVE'`,
    [roleCode],
  );
  return rows.map((r) => r.user_id);
}

// ------------------------------------------------------------ admin operations

async function list(db, { role, status, search, limit, offset }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (role) add('r.code = ?', role);
  if (status) add('u.account_status = ?', status);
  if (search) add(`(u.name ILIKE ? OR u.email ILIKE $${params.length + 1} OR sp.roll_number ILIKE $${params.length + 1})`, `%${search}%`);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = `FROM users u JOIN roles r USING (role_id) LEFT JOIN student_profiles sp ON sp.user_id = u.user_id ${whereSql}`;

  const total = (await db.query(`SELECT count(*) AS n ${from}`, params)).rows[0].n;
  const { rows } = await db.query(
    `SELECT ${PUBLIC_USER_COLUMNS}, sp.roll_number, sp.department, sp.year, sp.gender
     ${from} ORDER BY u.created_at DESC, u.user_id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset],
  );
  return { rows, total };
}

/** Locks the user row for the rest of the transaction and returns role/status. */
async function findForUpdate(db, userId) {
  const { rows } = await db.query(
    `SELECT u.user_id, u.name, u.email, u.phone, u.account_status, u.role_id, r.code AS role
     FROM users u JOIN roles r USING (role_id) WHERE u.user_id = $1 FOR UPDATE OF u`,
    [userId],
  );
  return rows[0] || null;
}

async function countActiveAdmins(db) {
  const { rows } = await db.query(
    `SELECT count(*) AS n FROM users u JOIN roles r USING (role_id)
     WHERE r.code = 'ADMIN' AND u.account_status = 'ACTIVE'`,
  );
  return rows[0].n;
}

async function hasStudentProfile(db, userId) {
  const { rowCount } = await db.query('SELECT 1 FROM student_profiles WHERE user_id = $1', [userId]);
  return rowCount > 0;
}

async function updateFields(db, userId, { name, email, phone }) {
  await db.query(
    `UPDATE users SET name = COALESCE($2, name), email = COALESCE($3, email), phone = COALESCE($4, phone)
     WHERE user_id = $1`,
    [userId, name ?? null, email ?? null, phone ?? null],
  );
}

async function updateStudentProfile(db, userId, { roll_number: roll, department, year, gender }) {
  await db.query(
    `UPDATE student_profiles SET roll_number = COALESCE($2, roll_number), department = COALESCE($3, department),
            year = COALESCE($4, year), gender = COALESCE($5, gender)
     WHERE user_id = $1`,
    [userId, roll ?? null, department ?? null, year ?? null, gender ?? null],
  );
}

async function setStatus(db, userId, status) {
  await db.query('UPDATE users SET account_status = $2 WHERE user_id = $1', [userId, status]);
}

async function setRole(db, userId, roleId) {
  await db.query('UPDATE users SET role_id = $2 WHERE user_id = $1', [userId, roleId]);
}

async function coachSportStatuses(db, coachId) {
  const { rows } = await db.query('SELECT sport_id, status FROM coach_sports WHERE coach_id = $1', [coachId]);
  return rows;
}

async function upsertCoachSport(db, coachId, sportId, status, decidedBy) {
  await db.query(
    `INSERT INTO coach_sports (coach_id, sport_id, status, decided_by, decided_at) VALUES ($1,$2,$3,$4, now())
     ON CONFLICT (coach_id, sport_id) DO UPDATE SET status = EXCLUDED.status, decided_by = EXCLUDED.decided_by,
                                                    decided_at = EXCLUDED.decided_at`,
    [coachId, sportId, status, decidedBy],
  );
}

async function activeTeamCount(db, coachId, sportId = null) {
  const { rows } = await db.query(
    `SELECT count(*) AS n FROM teams WHERE coach_id = $1 AND status = 'ACTIVE' AND ($2::int IS NULL OR sport_id = $2)`,
    [coachId, sportId],
  );
  return rows[0].n;
}

/**
 * When an account is deactivated: cancel its future bookings and open equipment requests
 * so the slots / stock are released. Returns the counts.
 */
async function releaseOpenActivity(db, userId, actorId) {
  const b = await db.query(
    `UPDATE bookings SET status = 'CANCELLED', cancelled_by = $2, cancelled_at = now(),
            cancel_reason = 'Account deactivated'
     WHERE user_id = $1 AND status = 'CONFIRMED' AND ends_at > now()`,
    [userId, actorId],
  );
  const r = await db.query(
    `UPDATE equipment_requests SET status = 'CANCELLED', cancelled_at = now(),
            remarks = coalesce(remarks || ' | ', '') || 'Cancelled: account deactivated'
     WHERE user_id = $1 AND status IN ('ACCEPTED','WAITLISTED')`,
    [userId],
  );
  const i = await db.query(
    `UPDATE team_invitations SET status = 'CANCELLED' WHERE student_id = $1 AND status = 'PENDING'`,
    [userId],
  );
  return { bookings_cancelled: b.rowCount, requests_cancelled: r.rowCount, invitations_cancelled: i.rowCount };
}

module.exports = {
  list,
  findForUpdate,
  countActiveAdmins,
  hasStudentProfile,
  updateFields,
  updateStudentProfile,
  setStatus,
  setRole,
  coachSportStatuses,
  upsertCoachSport,
  activeTeamCount,
  releaseOpenActivity,
  findAuthContext,
  findByEmailWithHash,
  findPasswordHash,
  emailExists,
  rollNumberExists,
  roleIdByCode,
  insertUser,
  insertStudentProfile,
  insertCoachSports,
  findProfile,
  updateBasic,
  updatePassword,
  bumpTokenVersion,
  touchLastLogin,
  activeUserIdsByRole,
};
