'use strict';

// SQL for equipment inventory, requests, issues, returns and fines.

/** Builds "WHERE a AND b" from [sql, value] pairs whose value is not undefined. '?' is the placeholder. */
function buildWhere(conditions, params = []) {
  const parts = [];
  for (const [sql, value] of conditions) {
    if (value === undefined || value === null) continue;
    params.push(value);
    parts.push(sql.replace(/\?/g, `$${params.length}`));
  }
  return { where: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
}

// ---------------------------------------------------------------- equipment

const EQ_COLUMNS = `
  e.equipment_id, e.name, e.sport_id, s.name AS sport_name, e.category, e.description,
  e.total_quantity, e.available_quantity, e.issued_quantity, e.maintenance_quantity,
  e.max_per_student, e.max_per_team, e.replacement_cost, e.status, e.created_at, e.updated_at`;
const EQ_FROM = 'FROM equipment e JOIN sports s ON s.sport_id = e.sport_id';

async function list(db, f) {
  const { where, params } = buildWhere([
    ['(e.name ILIKE ? OR e.category ILIKE ? OR e.description ILIKE ?)', f.search ? `%${f.search}%` : undefined],
    ['e.sport_id = ?', f.sport_id],
    ['lower(e.category) = lower(?)', f.category],
    ['e.available_quantity > 0 AND ?::boolean', f.available_only || undefined],
    [`e.status = 'ACTIVE' AND ?::boolean`, f.include_archived ? undefined : true],
  ]);
  const total = (await db.query(`SELECT count(*) AS n ${EQ_FROM} ${where}`, params)).rows[0].n;
  const { rows } = await db.query(
    `SELECT ${EQ_COLUMNS} ${EQ_FROM} ${where} ORDER BY s.name, e.name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows, total };
}

async function findById(db, id, { lock = false } = {}) {
  const { rows } = await db.query(`SELECT ${EQ_COLUMNS} ${EQ_FROM} WHERE e.equipment_id = $1 ${lock ? 'FOR UPDATE OF e' : ''}`, [id]);
  return rows[0] || null;
}

async function nameTaken(db, sportId, name, exceptId = null) {
  const { rowCount } = await db.query(
    'SELECT 1 FROM equipment WHERE sport_id = $1 AND lower(name) = lower($2) AND equipment_id IS DISTINCT FROM $3',
    [sportId, name, exceptId],
  );
  return rowCount > 0;
}

async function insert(db, e, createdBy) {
  const { rows } = await db.query(
    `INSERT INTO equipment (name, sport_id, category, description, total_quantity, available_quantity,
                            max_per_student, max_per_team, replacement_cost, created_by)
     VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9) RETURNING equipment_id`,
    [e.name, e.sport_id, e.category, e.description ?? null, e.total_quantity, e.max_per_student, e.max_per_team,
      e.replacement_cost, createdBy],
  );
  return rows[0].equipment_id;
}

const UPDATABLE = ['name', 'sport_id', 'category', 'description', 'max_per_student', 'max_per_team', 'replacement_cost', 'status'];

async function update(db, id, fields) {
  const sets = [];
  const params = [id];
  for (const col of UPDATABLE) {
    if (fields[col] === undefined) continue;
    params.push(fields[col]);
    sets.push(`${col} = $${params.length}`);
  }
  if (sets.length) await db.query(`UPDATE equipment SET ${sets.join(', ')} WHERE equipment_id = $1`, params);
}

/**
 * Moves stock between counters. The table's CHECK constraints guarantee nothing goes negative
 * and the counters always add up, even if a caller gets the arithmetic wrong.
 */
async function moveStock(db, id, { total = 0, available = 0, issued = 0, maintenance = 0 }) {
  await db.query(
    `UPDATE equipment SET total_quantity = total_quantity + $2, available_quantity = available_quantity + $3,
            issued_quantity = issued_quantity + $4, maintenance_quantity = maintenance_quantity + $5
     WHERE equipment_id = $1`,
    [id, total, available, issued, maintenance],
  );
}

async function insertAdjustment(db, { equipmentId, change, reason, remarks, adjustedBy }) {
  await db.query(
    `INSERT INTO equipment_stock_adjustments (equipment_id, change, reason, remarks, adjusted_by) VALUES ($1,$2,$3,$4,$5)`,
    [equipmentId, change, reason, remarks ?? null, adjustedBy],
  );
}

async function stockHistory(db, id) {
  const { rows } = await db.query(
    `SELECT a.adjustment_id, a.change, a.reason, a.remarks, a.adjusted_by, u.name AS adjusted_by_name, a.created_at
     FROM equipment_stock_adjustments a JOIN users u ON u.user_id = a.adjusted_by
     WHERE a.equipment_id = $1 ORDER BY a.created_at DESC LIMIT 50`,
    [id],
  );
  return rows;
}

// ---------------------------------------------------------------- requests

const OPEN = `('ACCEPTED','WAITLISTED')`;
const OUTSTANDING = `('ACTIVE','PARTIALLY_RETURNED','OVERDUE')`;

const REQ_COLUMNS = `
  r.request_id, r.user_id, u.name AS user_name, u.email AS user_email, r.requester_role,
  r.team_id, t.name AS team_name, r.equipment_id, e.name AS equipment_name, e.sport_id, s.name AS sport_name,
  r.requested_quantity, r.status, r.remarks, r.request_date, r.expires_at, r.cancelled_at,
  e.available_quantity AS currently_available,
  (r.status IN ${OPEN} AND e.available_quantity >= CASE WHEN r.requester_role = 'COACH' THEN 1 ELSE r.requested_quantity END)
    AS can_issue_now,
  i.issue_id, i.issued_quantity`;
const REQ_FROM = `
  FROM equipment_requests r JOIN users u ON u.user_id = r.user_id
  JOIN equipment e ON e.equipment_id = r.equipment_id JOIN sports s ON s.sport_id = e.sport_id
  LEFT JOIN teams t ON t.team_id = r.team_id LEFT JOIN equipment_issues i ON i.request_id = r.request_id`;

/** Open requests past their expiry become EXPIRED. Returns the expired rows (for notifications). */
async function expireRequests(db) {
  const { rows } = await db.query(
    `UPDATE equipment_requests SET status = 'EXPIRED'
     WHERE status IN ${OPEN} AND expires_at <= now()
     RETURNING request_id, user_id, equipment_id`,
  );
  return rows;
}

async function insertRequest(db, r) {
  const { rows } = await db.query(
    `INSERT INTO equipment_requests (user_id, team_id, equipment_id, requested_quantity, requester_role, status, remarks, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now() + make_interval(days => $8)) RETURNING request_id`,
    [r.userId, r.teamId ?? null, r.equipmentId, r.quantity, r.requesterRole, r.status, r.remarks ?? null, r.expiryDays],
  );
  return rows[0].request_id;
}

async function findRequest(db, id, { lock = false } = {}) {
  if (lock) await db.query('SELECT 1 FROM equipment_requests WHERE request_id = $1 FOR UPDATE', [id]);
  const { rows } = await db.query(`SELECT ${REQ_COLUMNS} ${REQ_FROM} WHERE r.request_id = $1`, [id]);
  return rows[0] || null;
}

async function listRequests(db, f) {
  const { where, params } = buildWhere([
    ['r.status = ?', f.status],
    [`r.status IN ${OPEN} AND ?::boolean`, f.open_only || undefined],
    ['r.equipment_id = ?', f.equipment_id],
    ['r.user_id = ?', f.user_id],
    ['r.team_id = ?', f.team_id],
    ['r.requester_role = ?', f.requester_role],
    ['r.request_date >= ?::date', f.from],
    [`r.request_date < (?::date + 1)`, f.to],
  ]);
  const total = (await db.query(`SELECT count(*) AS n ${REQ_FROM} ${where}`, params)).rows[0].n;
  // Officer queue order: open requests first, coaches before students, oldest first.
  const { rows } = await db.query(
    `SELECT ${REQ_COLUMNS} ${REQ_FROM} ${where}
     ORDER BY (r.status IN ${OPEN}) DESC, (r.requester_role = 'COACH') DESC, r.request_date ASC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows, total };
}

async function setRequestStatus(db, id, status) {
  await db.query(
    `UPDATE equipment_requests SET status = $2::text,
            cancelled_at = CASE WHEN $2::text = 'CANCELLED' THEN now() ELSE cancelled_at END
     WHERE request_id = $1`,
    [id, status],
  );
}

/** Open requests or unreturned items the student has in this sport (enforces one item per sport). */
async function studentActiveInSport(db, userId, sportId) {
  const { rows } = await db.query(
    `SELECT e.name FROM equipment_requests r JOIN equipment e ON e.equipment_id = r.equipment_id
     WHERE r.user_id = $1 AND e.sport_id = $2 AND r.requester_role = 'STUDENT' AND r.status IN ${OPEN}
     UNION ALL
     SELECT e.name FROM equipment_issues i JOIN equipment e ON e.equipment_id = i.equipment_id
     JOIN equipment_requests r ON r.request_id = i.request_id
     WHERE i.user_id = $1 AND e.sport_id = $2 AND r.requester_role = 'STUDENT' AND i.status IN ${OUTSTANDING}
     LIMIT 1`,
    [userId, sportId],
  );
  return rows[0] || null;
}

/** Units of this equipment the team has requested (open) or still holds. */
async function teamOutstanding(db, teamId, equipmentId) {
  const { rows } = await db.query(
    `SELECT
       COALESCE((SELECT sum(requested_quantity) FROM equipment_requests
                 WHERE team_id = $1 AND equipment_id = $2 AND status IN ${OPEN}), 0)
     + COALESCE((SELECT sum(i.issued_quantity - i.returned_quantity - i.written_off_quantity)
                 FROM equipment_issues i JOIN equipment_requests r ON r.request_id = i.request_id
                 WHERE r.team_id = $1 AND i.equipment_id = $2 AND i.status IN ${OUTSTANDING}), 0) AS n`,
    [teamId, equipmentId],
  );
  return Number(rows[0].n);
}

async function hasOverdue(db, userId) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM equipment_issues WHERE user_id = $1 AND status IN ${OUTSTANDING} AND due_at < now() LIMIT 1`, [userId],
  );
  return rowCount > 0;
}

async function unpaidFineTotal(db, userId) {
  const { rows } = await db.query(`SELECT COALESCE(sum(amount), 0) AS n FROM fines WHERE user_id = $1 AND status = 'UNPAID'`, [userId]);
  return Number(rows[0].n);
}

async function cancelOpenRequestsForEquipment(db, equipmentId) {
  const { rows } = await db.query(
    `UPDATE equipment_requests SET status = 'CANCELLED', cancelled_at = now(),
            remarks = coalesce(remarks || ' | ', '') || 'Cancelled: equipment withdrawn'
     WHERE equipment_id = $1 AND status IN ${OPEN} RETURNING user_id`,
    [equipmentId],
  );
  return rows.map((r) => r.user_id);
}

// ---------------------------------------------------------------- issues

const ISSUE_COLUMNS = `
  i.issue_id, i.request_id, i.user_id, u.name AS user_name, u.email AS user_email, r.team_id, t.name AS team_name,
  i.equipment_id, e.name AS equipment_name, s.name AS sport_name,
  i.issued_quantity, i.returned_quantity, i.written_off_quantity,
  (i.issued_quantity - i.returned_quantity - i.written_off_quantity) AS outstanding_quantity,
  i.issued_by, ib.name AS issued_by_name, i.issued_at, i.due_at, i.status, i.closed_at,
  (i.status IN ${OUTSTANDING} AND i.due_at < now()) AS is_overdue`;
const ISSUE_FROM = `
  FROM equipment_issues i JOIN users u ON u.user_id = i.user_id JOIN users ib ON ib.user_id = i.issued_by
  JOIN equipment_requests r ON r.request_id = i.request_id LEFT JOIN teams t ON t.team_id = r.team_id
  JOIN equipment e ON e.equipment_id = i.equipment_id JOIN sports s ON s.sport_id = e.sport_id`;

/** Outstanding issues past their due time become OVERDUE. Returns newly overdue rows. */
async function markOverdue(db) {
  const { rows } = await db.query(
    `UPDATE equipment_issues SET status = 'OVERDUE'
     WHERE status IN ('ACTIVE','PARTIALLY_RETURNED') AND due_at < now()
     RETURNING issue_id, user_id, equipment_id`,
  );
  return rows;
}

async function insertIssue(db, { requestId, userId, equipmentId, quantity, issuedBy, dueDays, dueTime }) {
  const { rows } = await db.query(
    `INSERT INTO equipment_issues (request_id, user_id, equipment_id, issued_quantity, issued_by, due_at)
     VALUES ($1,$2,$3,$4,$5, ((current_date + $6::int) + $7::time)::timestamptz) RETURNING issue_id`,
    [requestId, userId, equipmentId, quantity, issuedBy, dueDays, dueTime],
  );
  return rows[0].issue_id;
}

async function findIssue(db, id, { lock = false } = {}) {
  if (lock) await db.query('SELECT 1 FROM equipment_issues WHERE issue_id = $1 FOR UPDATE', [id]);
  const { rows } = await db.query(`SELECT ${ISSUE_COLUMNS} ${ISSUE_FROM} WHERE i.issue_id = $1`, [id]);
  return rows[0] || null;
}

async function listIssues(db, f) {
  const { where, params } = buildWhere([
    ['i.status = ?', f.status],
    [`i.status IN ${OUTSTANDING} AND ?::boolean`, f.outstanding_only || undefined],
    ['i.user_id = ?', f.user_id],
    ['i.equipment_id = ?', f.equipment_id],
  ]);
  const total = (await db.query(`SELECT count(*) AS n ${ISSUE_FROM} ${where}`, params)).rows[0].n;
  const { rows } = await db.query(
    `SELECT ${ISSUE_COLUMNS} ${ISSUE_FROM} ${where} ORDER BY (i.status IN ${OUTSTANDING}) DESC, i.due_at ASC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows, total };
}

async function recordIssueProgress(db, id, { returned = 0, writtenOff = 0, status }) {
  await db.query(
    `UPDATE equipment_issues SET returned_quantity = returned_quantity + $2, written_off_quantity = written_off_quantity + $3,
            status = $4::text, closed_at = CASE WHEN $4::text IN ('RETURNED','LOST') THEN now() ELSE closed_at END
     WHERE issue_id = $1`,
    [id, returned, writtenOff, status],
  );
}

async function insertReturn(db, { issueId, quantity, outcome, receivedBy, remarks }) {
  const { rows } = await db.query(
    `INSERT INTO equipment_returns (issue_id, quantity, outcome, received_by, remarks) VALUES ($1,$2,$3,$4,$5) RETURNING return_id`,
    [issueId, quantity, outcome, receivedBy, remarks ?? null],
  );
  return rows[0].return_id;
}

async function returnsOfIssue(db, issueId) {
  const { rows } = await db.query(
    `SELECT er.return_id, er.quantity, er.outcome, er.received_by, u.name AS received_by_name, er.returned_at, er.remarks
     FROM equipment_returns er JOIN users u ON u.user_id = er.received_by WHERE er.issue_id = $1 ORDER BY er.return_id`,
    [issueId],
  );
  return rows;
}

// ---------------------------------------------------------------- fines

const FINE_COLUMNS = `
  f.fine_id, f.user_id, u.name AS user_name, f.issue_id, f.return_id, f.amount, f.reason, f.status,
  f.imposed_by, ib.name AS imposed_by_name, f.settled_by, f.settled_at, f.remarks, f.created_at,
  i.equipment_id, e.name AS equipment_name`;
const FINE_FROM = `
  FROM fines f JOIN users u ON u.user_id = f.user_id JOIN users ib ON ib.user_id = f.imposed_by
  LEFT JOIN equipment_issues i ON i.issue_id = f.issue_id LEFT JOIN equipment e ON e.equipment_id = i.equipment_id`;

async function insertFine(db, { userId, issueId, returnId, amount, reason, imposedBy }) {
  const { rows } = await db.query(
    `INSERT INTO fines (user_id, issue_id, return_id, amount, reason, imposed_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING fine_id`,
    [userId, issueId, returnId ?? null, amount, reason, imposedBy],
  );
  return rows[0].fine_id;
}

async function findFine(db, id, { lock = false } = {}) {
  if (lock) await db.query('SELECT 1 FROM fines WHERE fine_id = $1 FOR UPDATE', [id]);
  const { rows } = await db.query(`SELECT ${FINE_COLUMNS} ${FINE_FROM} WHERE f.fine_id = $1`, [id]);
  return rows[0] || null;
}

async function listFines(db, f) {
  const { where, params } = buildWhere([['f.status = ?', f.status], ['f.user_id = ?', f.user_id], ['f.issue_id = ?', f.issue_id]]);
  const total = (await db.query(`SELECT count(*) AS n ${FINE_FROM} ${where}`, params)).rows[0].n;
  const { rows } = await db.query(
    `SELECT ${FINE_COLUMNS} ${FINE_FROM} ${where} ORDER BY (f.status = 'UNPAID') DESC, f.created_at DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit ?? 100, f.offset ?? 0],
  );
  return { rows, total };
}

async function settleFine(db, id, { status, settledBy, remarks }) {
  await db.query(
    `UPDATE fines SET status = $2, settled_by = $3, settled_at = now(), remarks = COALESCE($4, remarks) WHERE fine_id = $1`,
    [id, status, settledBy, remarks ?? null],
  );
}

module.exports = {
  buildWhere,
  list, findById, nameTaken, insert, update, moveStock, insertAdjustment, stockHistory,
  expireRequests, insertRequest, findRequest, listRequests, setRequestStatus, studentActiveInSport, teamOutstanding,
  hasOverdue, unpaidFineTotal, cancelOpenRequestsForEquipment,
  markOverdue, insertIssue, findIssue, listIssues, recordIssueProgress, insertReturn, returnsOfIssue,
  insertFine, findFine, listFines, settleFine,
};
