'use strict';

// Dashboards and reports, all computed from live PostgreSQL data.

const db = require('../config/db');
const { localDate, addDays } = require('../utils/time');
const { pageParams, pageMeta } = require('../utils/pagination');
const { buildWhere } = require('../repositories/equipmentRepository');
const housekeeping = require('./housekeepingService');

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const many = async (sql, params) => (await db.query(sql, params)).rows;

/** Default range: the last 30 days, inclusive. Returns [fromDate, toDate] as local dates. */
function range({ from, to }) {
  const end = to || localDate();
  return [from || addDays(end, -29), end];
}
const RANGE_SQL = (col) => `${col} >= $1::date::timestamptz AND ${col} < ($2::date + 1)::timestamptz`;

// ---------------------------------------------------------------- dashboards

async function studentDashboard(uid) {
  return {
    unread_notifications: (await one(`SELECT count(*) AS n FROM notification_recipients WHERE user_id = $1 AND NOT is_read`, [uid])).n,
    equipment: await one(
      `SELECT (SELECT count(*) FROM equipment_requests WHERE user_id = $1 AND status IN ('ACCEPTED','WAITLISTED')) AS open_requests,
              (SELECT count(*) FROM equipment_issues WHERE user_id = $1 AND status IN ('ACTIVE','PARTIALLY_RETURNED','OVERDUE')) AS items_held,
              (SELECT count(*) FROM equipment_issues WHERE user_id = $1 AND status = 'OVERDUE') AS overdue_items,
              (SELECT COALESCE(sum(amount),0) FROM fines WHERE user_id = $1 AND status = 'UNPAID') AS unpaid_fines`, [uid]),
    upcoming_bookings: await many(
      `SELECT bk.booking_id, f.name AS facility_name, to_char(bk.starts_at,'YYYY-MM-DD') AS date,
              to_char(bk.starts_at,'HH24:MI') AS start_time, to_char(bk.ends_at,'HH24:MI') AS end_time
       FROM bookings bk JOIN facilities f USING (facility_id)
       WHERE bk.user_id = $1 AND bk.status = 'CONFIRMED' AND bk.ends_at > now() ORDER BY bk.starts_at LIMIT 3`, [uid]),
    teams: await many(
      `SELECT t.team_id, t.name, s.name AS sport_name FROM team_members m JOIN teams t USING (team_id) JOIN sports s USING (sport_id)
       WHERE m.student_id = $1 AND m.status = 'ACTIVE' AND t.status = 'ACTIVE' ORDER BY t.name`, [uid]),
    // Practice sessions: confirmed bookings made for any team the student is an active member of.
    team_sessions: await many(
      `SELECT bk.booking_id, t.team_id, t.name AS team_name, f.name AS facility_name, f.location AS facility_location,
              to_char(bk.starts_at,'YYYY-MM-DD') AS date, to_char(bk.starts_at,'HH24:MI') AS start_time,
              to_char(bk.ends_at,'HH24:MI') AS end_time, bk.purpose
       FROM bookings bk JOIN facilities f USING (facility_id) JOIN teams t ON t.team_id = bk.team_id
       JOIN team_members m ON m.team_id = bk.team_id AND m.student_id = $1 AND m.status = 'ACTIVE'
       WHERE bk.status = 'CONFIRMED' AND bk.ends_at > now() AND t.status = 'ACTIVE'
       ORDER BY bk.starts_at LIMIT 5`, [uid]),
    pending_invitations: (await one(`SELECT count(*) AS n FROM team_invitations WHERE student_id = $1 AND status = 'PENDING'`, [uid])).n,
    active_applications: (await one(
      `SELECT count(*) AS n FROM team_applications a JOIN selection_events e USING (event_id)
       WHERE a.student_id = $1 AND a.status = 'APPLIED' AND e.status IN ('OPEN','CLOSED')`, [uid])).n,
  };
}

async function coachDashboard(uid) {
  return {
    unread_notifications: (await one(`SELECT count(*) AS n FROM notification_recipients WHERE user_id = $1 AND NOT is_read`, [uid])).n,
    teams: await many(
      `SELECT t.team_id, t.name, s.name AS sport_name, t.max_members,
              (SELECT count(*) FROM team_members m WHERE m.team_id = t.team_id AND m.status = 'ACTIVE') AS member_count,
              (SELECT count(*) FROM team_invitations i WHERE i.team_id = t.team_id AND i.status = 'PENDING') AS pending_invitations
       FROM teams t JOIN sports s USING (sport_id) WHERE t.coach_id = $1 AND t.status = 'ACTIVE' ORDER BY t.name`, [uid]),
    auditions: await many(
      `SELECT e.event_id, e.title, t.name AS team_name, e.status, e.event_date, to_char(e.start_time,'HH24:MI') AS start_time,
              (SELECT count(*) FROM team_applications a WHERE a.event_id = e.event_id AND a.status <> 'WITHDRAWN') AS applicants
       FROM selection_events e JOIN teams t USING (team_id)
       WHERE t.coach_id = $1 AND e.status IN ('DRAFT','OPEN','CLOSED') ORDER BY e.event_date`, [uid]),
    upcoming_bookings: await many(
      `SELECT bk.booking_id, f.name AS facility_name, t.name AS team_name, to_char(bk.starts_at,'YYYY-MM-DD') AS date,
              to_char(bk.starts_at,'HH24:MI') AS start_time, to_char(bk.ends_at,'HH24:MI') AS end_time
       FROM bookings bk JOIN facilities f USING (facility_id) LEFT JOIN teams t ON t.team_id = bk.team_id
       WHERE bk.user_id = $1 AND bk.status = 'CONFIRMED' AND bk.ends_at > now() ORDER BY bk.starts_at LIMIT 5`, [uid]),
    equipment: await one(
      `SELECT (SELECT count(*) FROM equipment_requests WHERE user_id = $1 AND status IN ('ACCEPTED','WAITLISTED')) AS open_requests,
              (SELECT COALESCE(sum(issued_quantity - returned_quantity - written_off_quantity),0) FROM equipment_issues
               WHERE user_id = $1 AND status IN ('ACTIVE','PARTIALLY_RETURNED','OVERDUE')) AS units_held,
              (SELECT COALESCE(sum(amount),0) FROM fines WHERE user_id = $1 AND status = 'UNPAID') AS unpaid_fines`, [uid]),
  };
}

async function officerDashboard(uid) {
  return {
    unread_notifications: (await one(`SELECT count(*) AS n FROM notification_recipients WHERE user_id = $1 AND NOT is_read`, [uid])).n,
    equipment: await one(
      `SELECT (SELECT count(*) FROM equipment_requests WHERE status IN ('ACCEPTED','WAITLISTED')) AS open_requests,
              (SELECT count(*) FROM equipment_requests r JOIN equipment e USING (equipment_id)
               WHERE r.status IN ('ACCEPTED','WAITLISTED')
                 AND e.available_quantity >= CASE WHEN r.requester_role = 'COACH' THEN 1 ELSE r.requested_quantity END) AS ready_to_issue,
              (SELECT count(*) FROM equipment_issues WHERE status IN ('ACTIVE','PARTIALLY_RETURNED','OVERDUE')) AS active_issues,
              (SELECT count(*) FROM equipment_issues WHERE status = 'OVERDUE') AS overdue_issues,
              (SELECT COALESCE(sum(total_quantity),0) FROM equipment WHERE status = 'ACTIVE') AS total_units,
              (SELECT COALESCE(sum(available_quantity),0) FROM equipment WHERE status = 'ACTIVE') AS available_units,
              (SELECT COALESCE(sum(issued_quantity),0) FROM equipment WHERE status = 'ACTIVE') AS issued_units,
              (SELECT COALESCE(sum(maintenance_quantity),0) FROM equipment WHERE status = 'ACTIVE') AS units_in_maintenance,
              (SELECT count(*) FROM equipment WHERE status = 'ACTIVE' AND available_quantity = 0) AS out_of_stock_items`),
    bookings: await one(
      `SELECT (SELECT count(*) FROM bookings WHERE status = 'CONFIRMED' AND starts_at::date = current_date) AS today,
              (SELECT count(*) FROM bookings WHERE status = 'CONFIRMED' AND starts_at > now() AND starts_at < now() + interval '7 days') AS next_7_days,
              (SELECT count(*) FROM facilities f WHERE EXISTS (SELECT 1 FROM facility_blocks b WHERE b.facility_id = f.facility_id
                 AND b.lifted_at IS NULL AND b.starts_at <= now() AND (b.ends_at IS NULL OR b.ends_at > now()))) AS facilities_blocked_now`),
    maintenance: Object.fromEntries((await many(
      `SELECT status, count(*) AS n FROM maintenance_requests WHERE status <> 'CLOSED' GROUP BY status`)).map((r) => [r.status, r.n])),
    unpaid_fines: await one(`SELECT count(*) AS count, COALESCE(sum(amount),0) AS amount FROM fines WHERE status = 'UNPAID'`),
    open_feedback: (await one(`SELECT count(*) AS n FROM feedback WHERE status <> 'RESOLVED'`)).n,
  };
}

async function maintenanceDashboard(uid) {
  return {
    unread_notifications: (await one(`SELECT count(*) AS n FROM notification_recipients WHERE user_id = $1 AND NOT is_read`, [uid])).n,
    my_work: Object.fromEntries((await many(
      `SELECT status, count(*) AS n FROM maintenance_requests WHERE assigned_to = $1 AND status <> 'CLOSED' GROUP BY status`, [uid]))
      .map((r) => [r.status, r.n])),
    unassigned: (await one(`SELECT count(*) AS n FROM maintenance_requests WHERE assigned_to IS NULL AND status = 'REPORTED'`)).n,
    completed_last_30_days: (await one(
      `SELECT count(*) AS n FROM maintenance_requests WHERE assigned_to = $1 AND completed_at > now() - interval '30 days'`, [uid])).n,
  };
}

async function adminDashboard(uid) {
  return {
    users: await many(
      `SELECT r.code AS role, count(u.user_id) AS total,
              count(u.user_id) FILTER (WHERE u.account_status = 'ACTIVE') AS active,
              count(u.user_id) FILTER (WHERE u.account_status = 'PENDING_APPROVAL') AS pending,
              count(u.user_id) FILTER (WHERE u.account_status = 'DEACTIVATED') AS deactivated
       FROM roles r LEFT JOIN users u USING (role_id) GROUP BY r.role_id, r.code ORDER BY r.role_id`),
    pending_coach_approvals: (await one(`SELECT count(DISTINCT coach_id) AS n FROM coach_sports WHERE status = 'PENDING'`)).n,
    teams: (await one(`SELECT count(*) AS n FROM teams WHERE status = 'ACTIVE'`)).n,
    open_auditions: (await one(`SELECT count(*) AS n FROM selection_events WHERE status = 'OPEN'`)).n,
    activity_last_24h: (await one(`SELECT count(*) AS n FROM audit_logs WHERE created_at > now() - interval '24 hours'`)).n,
    operations: await officerDashboard(uid),
  };
}

async function dashboard(user) {
  // Bring time-based statuses up to date first, so the numbers are current.
  await housekeeping.markOverdueIssues();
  await housekeeping.expireEquipmentRequests();
  const builders = {
    STUDENT: studentDashboard, COACH: coachDashboard, SPORTS_OFFICER: officerDashboard,
    MAINTENANCE_STAFF: maintenanceDashboard, ADMIN: adminDashboard,
  };
  return { role: user.role, generated_at: new Date().toISOString(), ...(await builders[user.role](user.user_id)) };
}

// ---------------------------------------------------------------- reports

async function equipmentReport(query) {
  const [from, to] = range(query);
  const p = [from, to];
  return {
    from, to,
    inventory: await many(
      `SELECT e.equipment_id, e.name, s.name AS sport_name, e.category, e.total_quantity, e.available_quantity,
              e.issued_quantity, e.maintenance_quantity, e.replacement_cost
       FROM equipment e JOIN sports s USING (sport_id) WHERE e.status = 'ACTIVE' ORDER BY s.name, e.name`),
    requests_by_status: Object.fromEntries((await many(
      `SELECT status, count(*) AS n FROM equipment_requests WHERE ${RANGE_SQL('request_date')} GROUP BY status`, p))
      .map((r) => [r.status, r.n])),
    most_requested: await many(
      `SELECT e.equipment_id, e.name, count(*) AS requests, COALESCE(sum(i.issued_quantity),0) AS units_issued
       FROM equipment_requests r JOIN equipment e USING (equipment_id) LEFT JOIN equipment_issues i USING (request_id)
       WHERE ${RANGE_SQL('r.request_date')} GROUP BY e.equipment_id, e.name ORDER BY requests DESC, e.name LIMIT 10`, p),
    returns_by_outcome: Object.fromEntries((await many(
      `SELECT outcome, sum(quantity) AS n FROM equipment_returns WHERE ${RANGE_SQL('returned_at')} GROUP BY outcome`, p))
      .map((r) => [r.outcome, Number(r.n)])),
    overdue_now: await many(
      `SELECT i.issue_id, u.name AS user_name, e.name AS equipment_name,
              (i.issued_quantity - i.returned_quantity - i.written_off_quantity) AS outstanding, i.due_at
       FROM equipment_issues i JOIN users u USING (user_id) JOIN equipment e ON e.equipment_id = i.equipment_id
       WHERE i.status IN ('ACTIVE','PARTIALLY_RETURNED','OVERDUE') AND i.due_at < now() ORDER BY i.due_at`),
  };
}

async function bookingReport(query) {
  const [from, to] = range(query);
  const p = [from, to];
  return {
    from, to,
    by_facility: await many(
      `SELECT f.facility_id, f.name,
              count(bk.booking_id) AS bookings,
              count(bk.booking_id) FILTER (WHERE bk.status IN ('CONFIRMED','COMPLETED')) AS used,
              count(bk.booking_id) FILTER (WHERE bk.status = 'CANCELLED') AS cancelled,
              count(bk.booking_id) FILTER (WHERE bk.status = 'CANCELLED_BY_BLOCK') AS cancelled_by_block,
              count(bk.booking_id) FILTER (WHERE bk.status = 'NO_SHOW') AS no_shows,
              round(COALESCE(sum(EXTRACT(EPOCH FROM bk.ends_at - bk.starts_at) / 3600)
                    FILTER (WHERE bk.status IN ('CONFIRMED','COMPLETED')), 0)::numeric, 1) AS hours_booked
       FROM facilities f LEFT JOIN bookings bk ON bk.facility_id = f.facility_id AND ${RANGE_SQL('bk.starts_at')}
       GROUP BY f.facility_id, f.name ORDER BY hours_booked DESC, f.name`, p),
    by_role: Object.fromEntries((await many(
      `SELECT r.code, count(*) AS n FROM bookings bk JOIN users u USING (user_id) JOIN roles r USING (role_id)
       WHERE ${RANGE_SQL('bk.starts_at')} GROUP BY r.code`, p)).map((r) => [r.code, r.n])),
    busiest_hours: await many(
      `SELECT to_char(starts_at, 'HH24:00') AS hour, count(*) AS bookings FROM bookings
       WHERE status IN ('CONFIRMED','COMPLETED') AND ${RANGE_SQL('starts_at')} GROUP BY 1 ORDER BY bookings DESC, hour LIMIT 5`, p),
    // One row per local day in the range (at most 366), for trend charts. Days without bookings are 0.
    by_day: await many(
      `SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
              count(bk.booking_id) AS bookings,
              count(bk.booking_id) FILTER (WHERE bk.status IN ('CONFIRMED','COMPLETED')) AS used,
              count(bk.booking_id) FILTER (WHERE bk.status IN ('CANCELLED','CANCELLED_BY_BLOCK')) AS cancelled,
              count(bk.booking_id) FILTER (WHERE bk.status = 'NO_SHOW') AS no_shows
       FROM (SELECT generate_series($1::date, LEAST($2::date, $1::date + 365), interval '1 day')::date AS day) d
       LEFT JOIN bookings bk ON bk.starts_at >= d.day::timestamptz AND bk.starts_at < (d.day + 1)::timestamptz
       GROUP BY d.day ORDER BY d.day`, p),
  };
}

async function maintenanceReport(query) {
  const [from, to] = range(query);
  const p = [from, to];
  return {
    from, to,
    open_by_status: Object.fromEntries((await many(
      `SELECT status, count(*) AS n FROM maintenance_requests WHERE status <> 'CLOSED' GROUP BY status`)).map((r) => [r.status, r.n])),
    reported_in_range: (await one(`SELECT count(*) AS n FROM maintenance_requests WHERE ${RANGE_SQL('reported_at')}`, p)).n,
    closed_in_range: await one(
      `SELECT count(*) AS total, count(*) FILTER (WHERE final_outcome = 'REPAIRED') AS repaired,
              count(*) FILTER (WHERE final_outcome = 'IRREPARABLE') AS irreparable,
              round(avg(EXTRACT(EPOCH FROM completed_at - reported_at) / 3600)::numeric, 1) AS avg_repair_hours
       FROM maintenance_requests WHERE status = 'CLOSED' AND ${RANGE_SQL('closed_at')}`, p),
    by_staff: await many(
      `SELECT u.user_id, u.name, count(m.*) FILTER (WHERE m.status <> 'CLOSED') AS open,
              count(m.*) FILTER (WHERE m.completed_at IS NOT NULL AND ${RANGE_SQL('m.completed_at')}) AS completed_in_range
       FROM users u JOIN roles r USING (role_id) LEFT JOIN maintenance_requests m ON m.assigned_to = u.user_id
       WHERE r.code = 'MAINTENANCE_STAFF' GROUP BY u.user_id, u.name ORDER BY u.name`, p),
    most_damaged_equipment: await many(
      `SELECT e.equipment_id, e.name, count(*) AS reports, sum(m.quantity) AS units
       FROM maintenance_requests m JOIN equipment e USING (equipment_id)
       WHERE ${RANGE_SQL('m.reported_at')} GROUP BY e.equipment_id, e.name ORDER BY units DESC LIMIT 10`, p),
  };
}

async function userReport(query) {
  const [from, to] = range(query);
  return {
    from, to,
    by_role: (await adminDashboard(null)).users,
    registrations_in_range: Object.fromEntries((await many(
      `SELECT r.code, count(*) AS n FROM users u JOIN roles r USING (role_id) WHERE ${RANGE_SQL('u.created_at')} GROUP BY r.code`, [from, to]))
      .map((r) => [r.code, r.n])),
    active_in_range: (await one(`SELECT count(*) AS n FROM users WHERE ${RANGE_SQL('last_login_at')}`, [from, to])).n,
    students_by_year: await many(
      `SELECT sp.year, sp.gender, count(*) AS n FROM student_profiles sp JOIN users u USING (user_id)
       WHERE u.account_status = 'ACTIVE' GROUP BY sp.year, sp.gender ORDER BY sp.year, sp.gender`),
  };
}

async function fineReport(query) {
  const [from, to] = range(query);
  return {
    from, to,
    totals: await many(
      `SELECT status, count(*) AS count, COALESCE(sum(amount),0) AS amount FROM fines WHERE ${RANGE_SQL('created_at')} GROUP BY status`, [from, to]),
    outstanding_by_user: await many(
      `SELECT u.user_id, u.name, count(*) AS fines, sum(f.amount) AS amount FROM fines f JOIN users u USING (user_id)
       WHERE f.status = 'UNPAID' GROUP BY u.user_id, u.name ORDER BY amount DESC LIMIT 20`),
  };
}

// ---------------------------------------------------------------- audit log

async function auditLogs(query) {
  const { where, params } = buildWhere([
    ['a.actor_id = ?', query.actor_id],
    ['a.action = ?', query.action ? query.action.toUpperCase() : undefined],
    ['a.entity_type = ?', query.entity_type],
    ['a.entity_id = ?', query.entity_id],
    ['a.created_at >= ?::date::timestamptz', query.from],
    ['a.created_at < (?::date + 1)::timestamptz', query.to],
  ]);
  const { limit, offset } = pageParams(query);
  const total = (await one(`SELECT count(*) AS n FROM audit_logs a ${where}`, params)).n;
  const rows = await many(
    `SELECT a.audit_id, a.actor_id, u.name AS actor_name, a.action, a.entity_type, a.entity_id,
            a.before_data, a.after_data, a.metadata, a.ip_address, a.created_at
     FROM audit_logs a LEFT JOIN users u ON u.user_id = a.actor_id ${where}
     ORDER BY a.created_at DESC, a.audit_id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset],
  );
  return { items: rows, meta: pageMeta(query, total) };
}

module.exports = { dashboard, equipmentReport, bookingReport, maintenanceReport, userReport, fineReport, auditLogs };
