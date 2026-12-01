'use strict';

// SQL for selection events (auditions) and applications.

const EVENT_COLUMNS = `
  e.event_id, e.team_id, t.name AS team_name, t.sport_id, s.name AS sport_name, t.coach_id, c.name AS coach_name,
  e.title, e.venue, e.event_date, to_char(e.start_time, 'HH24:MI') AS start_time, e.description,
  e.registration_deadline, e.eligible_genders, e.eligible_years, e.exclude_current_members, e.status,
  e.published_at, e.closed_at, e.finalized_at, e.created_at, e.updated_at,
  (SELECT count(*) FROM team_applications a WHERE a.event_id = e.event_id AND a.status <> 'WITHDRAWN') AS applicant_count`;
const EVENT_FROM = `
  FROM selection_events e JOIN teams t ON t.team_id = e.team_id JOIN sports s ON s.sport_id = t.sport_id
  JOIN users c ON c.user_id = t.coach_id`;

/** OPEN events whose registration deadline has passed become CLOSED. Returns closed rows. */
async function closeDueEvents(db) {
  const { rows } = await db.query(
    `UPDATE selection_events SET status = 'CLOSED', closed_at = now()
     WHERE status = 'OPEN' AND registration_deadline <= now()
     RETURNING event_id, team_id, title`,
  );
  return rows;
}

async function findById(db, eventId, { lock = false } = {}) {
  if (lock) await db.query('SELECT 1 FROM selection_events WHERE event_id = $1 FOR UPDATE', [eventId]);
  const { rows } = await db.query(`SELECT ${EVENT_COLUMNS} ${EVENT_FROM} WHERE e.event_id = $1`, [eventId]);
  return rows[0] || null;
}

/** Local date + time → instant, computed by PostgreSQL in the business time zone. */
async function toInstant(db, date, time) {
  const { rows } = await db.query('SELECT ($1::date + $2::time)::timestamptz AS at', [date, time]);
  return rows[0].at;
}

async function insert(db, e) {
  const { rows } = await db.query(
    `INSERT INTO selection_events (team_id, title, venue, event_date, start_time, description, registration_deadline,
                                   eligible_genders, eligible_years, exclude_current_members, status, created_by,
                                   published_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::text,$12, CASE WHEN $11::text = 'OPEN' THEN now() END)
     RETURNING event_id`,
    [e.team_id, e.title, e.venue, e.event_date, e.start_time, e.description ?? null, e.registration_deadline,
      e.eligible_genders ?? null, e.eligible_years ?? null, e.exclude_current_members, e.status, e.created_by],
  );
  return rows[0].event_id;
}

const UPDATABLE = [
  'title', 'venue', 'event_date', 'start_time', 'description', 'registration_deadline', 'eligible_genders',
  'eligible_years', 'exclude_current_members', 'status', 'published_at', 'closed_at', 'finalized_at',
];

async function update(db, eventId, fields) {
  const sets = [];
  const params = [eventId];
  for (const col of UPDATABLE) {
    const value = fields[col];
    if (value === undefined) continue;
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  }
  if (sets.length) await db.query(`UPDATE selection_events SET ${sets.join(', ')} WHERE event_id = $1`, params);
}

/**
 * Lists events. `viewer` decides scope:
 *   { coachId }    events of the coach's teams
 *   { studentId }  OPEN events the student is eligible for, plus events they applied to
 *   {}             all events (admin)
 */
async function list(db, { coachId, studentId, teamId, sportId, status, limit, offset }) {
  const params = [coachId ?? null, teamId ?? null, sportId ?? null, status ?? null, studentId ?? null];
  const where = `
    WHERE ($1::bigint IS NULL OR t.coach_id = $1)
      AND ($2::bigint IS NULL OR e.team_id = $2)
      AND ($3::int IS NULL OR t.sport_id = $3)
      AND ($4::text IS NULL OR e.status = $4)
      AND ($5::bigint IS NULL OR (
            EXISTS (SELECT 1 FROM team_applications a WHERE a.event_id = e.event_id AND a.student_id = $5)
            OR (e.status = 'OPEN' AND ${eligibleSql('$5')})))`;
  const total = (await db.query(`SELECT count(*) AS n ${EVENT_FROM} ${where}`, params)).rows[0].n;
  const { rows } = await db.query(
    `SELECT ${EVENT_COLUMNS},
            (SELECT a.status FROM team_applications a WHERE a.event_id = e.event_id AND a.student_id = $5) AS my_application_status
     ${EVENT_FROM} ${where}
     ORDER BY e.event_date DESC, e.start_time DESC, e.event_id DESC LIMIT $6 OFFSET $7`,
    [...params, limit, offset],
  );
  return { rows, total };
}

/** SQL predicate: is student (param) eligible for event alias `e`? */
function eligibleSql(studentParam) {
  return `EXISTS (
    SELECT 1 FROM users su JOIN student_profiles sp ON sp.user_id = su.user_id
    WHERE su.user_id = ${studentParam} AND su.account_status = 'ACTIVE'
      AND (e.eligible_genders IS NULL OR sp.gender = ANY(e.eligible_genders))
      AND (e.eligible_years IS NULL OR sp.year = ANY(e.eligible_years))
      AND NOT (e.exclude_current_members AND EXISTS (
            SELECT 1 FROM team_members m WHERE m.team_id = e.team_id AND m.student_id = su.user_id AND m.status = 'ACTIVE')))`;
}

async function isEligible(db, eventId, studentId) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM selection_events e WHERE e.event_id = $1 AND ${eligibleSql('$2')}`, [eventId, studentId],
  );
  return rowCount > 0;
}

/** All active students eligible for the event (for the announcement). */
async function eligibleStudentIds(db, eventId) {
  const { rows } = await db.query(
    `SELECT su.user_id FROM selection_events e
     JOIN users su ON true JOIN roles r ON r.role_id = su.role_id AND r.code = 'STUDENT'
     JOIN student_profiles sp ON sp.user_id = su.user_id
     WHERE e.event_id = $1 AND su.account_status = 'ACTIVE'
       AND (e.eligible_genders IS NULL OR sp.gender = ANY(e.eligible_genders))
       AND (e.eligible_years IS NULL OR sp.year = ANY(e.eligible_years))
       AND NOT (e.exclude_current_members AND EXISTS (
             SELECT 1 FROM team_members m WHERE m.team_id = e.team_id AND m.student_id = su.user_id AND m.status = 'ACTIVE'))`,
    [eventId],
  );
  return rows.map((r) => r.user_id);
}

// ---------------------------------------------------------------- applications

const APP_COLUMNS = `
  a.application_id, a.event_id, a.student_id, u.name AS student_name, u.email AS student_email, u.phone AS student_phone,
  sp.roll_number, sp.department, sp.year, sp.gender, a.status, a.remarks, a.decided_by, a.decided_at, a.applied_at,
  (SELECT i.status FROM team_invitations i WHERE i.application_id = a.application_id
   ORDER BY i.invitation_id DESC LIMIT 1) AS invitation_status`;
const APP_FROM = `FROM team_applications a JOIN users u ON u.user_id = a.student_id
                  LEFT JOIN student_profiles sp ON sp.user_id = a.student_id`;

async function findApplication(db, applicationId, { lock = false } = {}) {
  if (lock) await db.query('SELECT 1 FROM team_applications WHERE application_id = $1 FOR UPDATE', [applicationId]);
  const { rows } = await db.query(`SELECT ${APP_COLUMNS} ${APP_FROM} WHERE a.application_id = $1`, [applicationId]);
  return rows[0] || null;
}

async function findStudentApplication(db, eventId, studentId) {
  const { rows } = await db.query(
    'SELECT application_id, status FROM team_applications WHERE event_id = $1 AND student_id = $2 FOR UPDATE',
    [eventId, studentId],
  );
  return rows[0] || null;
}

async function insertApplication(db, eventId, studentId) {
  const { rows } = await db.query(
    'INSERT INTO team_applications (event_id, student_id) VALUES ($1,$2) RETURNING application_id', [eventId, studentId],
  );
  return rows[0].application_id;
}

async function setApplicationStatus(db, applicationId, status, { decidedBy = null, remarks } = {}) {
  await db.query(
    `UPDATE team_applications SET status = $2::text,
            decided_by = CASE WHEN $2::text IN ('SELECTED','REJECTED') THEN $3::bigint ELSE decided_by END,
            decided_at = CASE WHEN $2::text IN ('SELECTED','REJECTED') THEN now() ELSE decided_at END,
            remarks = COALESCE($4::text, remarks),
            applied_at = CASE WHEN $2::text = 'APPLIED' THEN now() ELSE applied_at END
     WHERE application_id = $1`,
    [applicationId, status, decidedBy, remarks ?? null],
  );
}

async function applicants(db, eventId, status) {
  const { rows } = await db.query(
    `SELECT ${APP_COLUMNS} ${APP_FROM} WHERE a.event_id = $1 AND ($2::text IS NULL OR a.status = $2)
     ORDER BY a.applied_at`,
    [eventId, status ?? null],
  );
  const { rows: counts } = await db.query(
    'SELECT status, count(*) AS n FROM team_applications WHERE event_id = $1 GROUP BY status', [eventId],
  );
  return { rows, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) };
}

async function applicationsOfStudent(db, studentId) {
  const { rows } = await db.query(
    `SELECT a.application_id, a.status, a.remarks, a.applied_at, a.decided_at,
            e.event_id, e.title, e.venue, e.event_date, to_char(e.start_time, 'HH24:MI') AS start_time,
            e.status AS event_status, t.team_id, t.name AS team_name, s.name AS sport_name,
            (SELECT i.status FROM team_invitations i WHERE i.application_id = a.application_id
             ORDER BY i.invitation_id DESC LIMIT 1) AS invitation_status
     FROM team_applications a JOIN selection_events e ON e.event_id = a.event_id
     JOIN teams t ON t.team_id = e.team_id JOIN sports s ON s.sport_id = t.sport_id
     WHERE a.student_id = $1 ORDER BY a.applied_at DESC`,
    [studentId],
  );
  return rows;
}

/** APPLIED → REJECTED for every undecided application; returns the student ids. */
async function rejectUndecided(db, eventId, decidedBy) {
  const { rows } = await db.query(
    `UPDATE team_applications SET status = 'REJECTED', decided_by = $2, decided_at = now(),
            remarks = COALESCE(remarks, 'Not selected')
     WHERE event_id = $1 AND status = 'APPLIED' RETURNING student_id`,
    [eventId, decidedBy],
  );
  return rows.map((r) => r.student_id);
}

async function activeApplicantIds(db, eventId) {
  const { rows } = await db.query(
    `SELECT student_id FROM team_applications WHERE event_id = $1 AND status IN ('APPLIED','SELECTED')`, [eventId],
  );
  return rows.map((r) => r.student_id);
}

async function cancelPendingInvitationsOfEvent(db, eventId) {
  const { rows } = await db.query(
    `UPDATE team_invitations i SET status = 'CANCELLED'
     FROM team_applications a
     WHERE a.application_id = i.application_id AND a.event_id = $1 AND i.status = 'PENDING'
     RETURNING i.student_id`,
    [eventId],
  );
  return rows.map((r) => r.student_id);
}

async function hasUnfinishedEvents(db, teamId) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM selection_events WHERE team_id = $1 AND status IN ('DRAFT','OPEN','CLOSED')`, [teamId],
  );
  return rowCount > 0;
}

module.exports = {
  closeDueEvents, findById, toInstant, insert, update, list, isEligible, eligibleStudentIds,
  findApplication, findStudentApplication, insertApplication, setApplicationStatus, applicants,
  applicationsOfStudent, rejectUndecided, activeApplicantIds, cancelPendingInvitationsOfEvent, hasUnfinishedEvents,
};
