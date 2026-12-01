'use strict';

// SQL for teams, memberships and invitations.

const TEAM_COLUMNS = `
  t.team_id, t.name, t.sport_id, s.name AS sport_name, t.description, t.max_members, t.status,
  t.coach_id, c.name AS coach_name, c.email AS coach_email, c.phone AS coach_phone,
  (SELECT count(*) FROM team_members m WHERE m.team_id = t.team_id AND m.status = 'ACTIVE') AS member_count,
  t.created_at, t.updated_at`;

const TEAM_FROM = 'FROM teams t JOIN sports s USING (sport_id) JOIN users c ON c.user_id = t.coach_id';

async function findById(db, teamId, { lock = false } = {}) {
  if (lock) await db.query('SELECT 1 FROM teams WHERE team_id = $1 FOR UPDATE', [teamId]);
  const { rows } = await db.query(`SELECT ${TEAM_COLUMNS} ${TEAM_FROM} WHERE t.team_id = $1`, [teamId]);
  return rows[0] || null;
}

async function list(db, { coachId, sportId, status, limit, offset }) {
  const params = [coachId ?? null, sportId ?? null, status ?? null];
  const where = `WHERE ($1::bigint IS NULL OR t.coach_id = $1) AND ($2::int IS NULL OR t.sport_id = $2)
                 AND ($3::text IS NULL OR t.status = $3)`;
  const total = (await db.query(`SELECT count(*) AS n FROM teams t ${where}`, params)).rows[0].n;
  const { rows } = await db.query(
    `SELECT ${TEAM_COLUMNS} ${TEAM_FROM} ${where} ORDER BY t.name LIMIT $4 OFFSET $5`,
    [...params, limit, offset],
  );
  return { rows, total };
}

async function nameTaken(db, sportId, name, exceptTeamId = null) {
  const { rowCount } = await db.query(
    'SELECT 1 FROM teams WHERE sport_id = $1 AND lower(name) = lower($2) AND team_id IS DISTINCT FROM $3',
    [sportId, name, exceptTeamId],
  );
  return rowCount > 0;
}

async function coachHasApprovedSport(db, coachId, sportId) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM coach_sports cs JOIN sports s USING (sport_id)
     WHERE cs.coach_id = $1 AND cs.sport_id = $2 AND cs.status = 'APPROVED' AND s.is_active`,
    [coachId, sportId],
  );
  return rowCount > 0;
}

async function insert(db, { name, sportId, coachId, description, maxMembers }) {
  const { rows } = await db.query(
    `INSERT INTO teams (name, sport_id, coach_id, description, max_members) VALUES ($1,$2,$3,$4,$5) RETURNING team_id`,
    [name, sportId, coachId, description ?? null, maxMembers ?? null],
  );
  return rows[0].team_id;
}

const UPDATABLE = ['name', 'description', 'max_members', 'status', 'coach_id'];

async function update(db, teamId, fields) {
  const sets = [];
  const params = [teamId];
  for (const col of UPDATABLE) {
    const value = fields[col];
    if (value === undefined) continue;
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  }
  if (sets.length) await db.query(`UPDATE teams SET ${sets.join(', ')} WHERE team_id = $1`, params);
}

async function activeMemberCount(db, teamId) {
  const { rows } = await db.query(`SELECT count(*) AS n FROM team_members WHERE team_id = $1 AND status = 'ACTIVE'`, [teamId]);
  return rows[0].n;
}

async function members(db, teamId, { includePast = false } = {}) {
  const { rows } = await db.query(
    `SELECT m.membership_id, m.student_id, u.name, u.email, u.phone, sp.roll_number, sp.department, sp.year, sp.gender,
            m.joined_via, m.status, m.joined_at, m.ended_at
     FROM team_members m JOIN users u ON u.user_id = m.student_id
     LEFT JOIN student_profiles sp ON sp.user_id = m.student_id
     WHERE m.team_id = $1 AND ($2 OR m.status = 'ACTIVE')
     ORDER BY m.status, u.name`,
    [teamId, includePast],
  );
  return rows;
}

async function isActiveMember(db, teamId, studentId) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM team_members WHERE team_id = $1 AND student_id = $2 AND status = 'ACTIVE'`, [teamId, studentId],
  );
  return rowCount > 0;
}

async function insertMember(db, { teamId, studentId, invitationId, joinedVia }) {
  const { rows } = await db.query(
    `INSERT INTO team_members (team_id, student_id, invitation_id, joined_via) VALUES ($1,$2,$3,$4) RETURNING membership_id`,
    [teamId, studentId, invitationId, joinedVia],
  );
  return rows[0].membership_id;
}

async function endMembership(db, teamId, studentId, status, endedBy) {
  const { rowCount } = await db.query(
    `UPDATE team_members SET status = $3, ended_at = now(), ended_by = $4
     WHERE team_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
    [teamId, studentId, status, endedBy],
  );
  return rowCount > 0;
}

/** Active teams of a student, with coach details. */
async function teamsOfStudent(db, studentId) {
  const { rows } = await db.query(
    `SELECT ${TEAM_COLUMNS}, m.joined_at, m.joined_via
     ${TEAM_FROM} JOIN team_members m ON m.team_id = t.team_id
     WHERE m.student_id = $1 AND m.status = 'ACTIVE' AND t.status = 'ACTIVE'
     ORDER BY t.name`,
    [studentId],
  );
  return rows;
}

/** Student account check used before inviting. */
async function findStudent(db, userId) {
  const { rows } = await db.query(
    `SELECT u.user_id, u.name, u.account_status, sp.gender, sp.year
     FROM users u JOIN roles r USING (role_id) LEFT JOIN student_profiles sp ON sp.user_id = u.user_id
     WHERE u.user_id = $1 AND r.code = 'STUDENT'`,
    [userId],
  );
  return rows[0] || null;
}

/** An active coach with an approved, active sport. */
async function isEligibleCoach(db, userId, sportId) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM users u JOIN roles r USING (role_id)
     JOIN coach_sports cs ON cs.coach_id = u.user_id AND cs.sport_id = $2 AND cs.status = 'APPROVED'
     WHERE u.user_id = $1 AND r.code = 'COACH' AND u.account_status = 'ACTIVE'`,
    [userId, sportId],
  );
  return rowCount > 0;
}

// ---------------------------------------------------------------- invitations

const INVITATION_COLUMNS = `
  i.invitation_id, i.team_id, t.name AS team_name, s.name AS sport_name, i.student_id, u.name AS student_name,
  i.application_id, i.status, i.invited_by, inv.name AS invited_by_name, i.expires_at, i.responded_at, i.created_at`;
const INVITATION_FROM = `
  FROM team_invitations i JOIN teams t ON t.team_id = i.team_id JOIN sports s ON s.sport_id = t.sport_id
  JOIN users u ON u.user_id = i.student_id JOIN users inv ON inv.user_id = i.invited_by`;

/** Marks overdue PENDING invitations as EXPIRED; returns the expired rows. */
async function expireInvitations(db) {
  const { rows } = await db.query(
    `UPDATE team_invitations SET status = 'EXPIRED'
     WHERE status = 'PENDING' AND expires_at <= now()
     RETURNING invitation_id, team_id, student_id`,
  );
  return rows;
}

async function findInvitation(db, invitationId, { lock = false } = {}) {
  if (lock) await db.query('SELECT 1 FROM team_invitations WHERE invitation_id = $1 FOR UPDATE', [invitationId]);
  const { rows } = await db.query(`SELECT ${INVITATION_COLUMNS}, t.coach_id ${INVITATION_FROM} WHERE i.invitation_id = $1`, [invitationId]);
  return rows[0] || null;
}

async function pendingInvitation(db, teamId, studentId) {
  const { rows } = await db.query(
    `SELECT invitation_id, expires_at FROM team_invitations WHERE team_id = $1 AND student_id = $2 AND status = 'PENDING'`,
    [teamId, studentId],
  );
  return rows[0] || null;
}

async function insertInvitation(db, { teamId, studentId, applicationId, invitedBy, expiryDays }) {
  const { rows } = await db.query(
    `INSERT INTO team_invitations (team_id, student_id, application_id, invited_by, expires_at)
     VALUES ($1,$2,$3,$4, now() + make_interval(days => $5)) RETURNING invitation_id`,
    [teamId, studentId, applicationId ?? null, invitedBy, expiryDays],
  );
  return rows[0].invitation_id;
}

async function setInvitationStatus(db, invitationId, status) {
  await db.query(
    `UPDATE team_invitations SET status = $2::text,
            responded_at = CASE WHEN $2::text IN ('ACCEPTED','DECLINED') THEN now() ELSE responded_at END
     WHERE invitation_id = $1`,
    [invitationId, status],
  );
}

async function invitationsOfStudent(db, studentId, status) {
  const { rows } = await db.query(
    `SELECT ${INVITATION_COLUMNS} ${INVITATION_FROM}
     WHERE i.student_id = $1 AND ($2::text IS NULL OR i.status = $2) ORDER BY i.created_at DESC`,
    [studentId, status ?? null],
  );
  return rows;
}

async function invitationsOfTeam(db, teamId, status) {
  const { rows } = await db.query(
    `SELECT ${INVITATION_COLUMNS} ${INVITATION_FROM}
     WHERE i.team_id = $1 AND ($2::text IS NULL OR i.status = $2) ORDER BY i.created_at DESC`,
    [teamId, status ?? null],
  );
  return rows;
}

async function cancelPendingInvitationsOfTeam(db, teamId) {
  const { rows } = await db.query(
    `UPDATE team_invitations SET status = 'CANCELLED' WHERE team_id = $1 AND status = 'PENDING' RETURNING student_id`,
    [teamId],
  );
  return rows.map((r) => r.student_id);
}

module.exports = {
  findById, list, nameTaken, coachHasApprovedSport, insert, update, activeMemberCount, members, isActiveMember,
  insertMember, endMembership, teamsOfStudent, findStudent, isEligibleCoach,
  expireInvitations, findInvitation, pendingInvitation, insertInvitation, setInvitationStatus,
  invitationsOfStudent, invitationsOfTeam, cancelPendingInvitationsOfTeam,
};
