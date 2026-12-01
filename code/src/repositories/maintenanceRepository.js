'use strict';

// SQL for maintenance requests and their status history.
const { buildWhere } = require('./equipmentRepository');

async function insertRequest(db, { equipmentId = null, facilityId = null, quantity = 1, source = 'REPORT', returnId = null, reportedBy, description }) {
  const { rows } = await db.query(
    `INSERT INTO maintenance_requests (equipment_id, facility_id, quantity, source, return_id, reported_by, issue_description)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING maintenance_id`,
    [equipmentId, facilityId, quantity, source, returnId, reportedBy, description],
  );
  return rows[0].maintenance_id;
}

async function insertHistory(db, { maintenanceId, fromStatus = null, toStatus, changedBy, remarks = null }) {
  await db.query(
    `INSERT INTO maintenance_history (maintenance_id, from_status, to_status, changed_by, remarks) VALUES ($1,$2,$3,$4,$5)`,
    [maintenanceId, fromStatus, toStatus, changedBy, remarks],
  );
}

const COLUMNS = `
  m.maintenance_id, m.equipment_id, e.name AS equipment_name, m.facility_id, f.name AS facility_name,
  m.quantity, m.source, m.return_id, m.reported_by, rb.name AS reported_by_name,
  m.assigned_to, at.name AS assigned_to_name, m.issue_description, m.status, m.repair_remarks,
  m.final_outcome, m.reported_at, m.completed_at, m.closed_by, m.closed_at, m.updated_at`;
const FROM = `
  FROM maintenance_requests m JOIN users rb ON rb.user_id = m.reported_by
  LEFT JOIN users at ON at.user_id = m.assigned_to
  LEFT JOIN equipment e ON e.equipment_id = m.equipment_id
  LEFT JOIN facilities f ON f.facility_id = m.facility_id`;

async function findById(db, id, { lock = false } = {}) {
  if (lock) await db.query('SELECT 1 FROM maintenance_requests WHERE maintenance_id = $1 FOR UPDATE', [id]);
  const { rows } = await db.query(`SELECT ${COLUMNS} ${FROM} WHERE m.maintenance_id = $1`, [id]);
  return rows[0] || null;
}

async function history(db, id) {
  const { rows } = await db.query(
    `SELECT h.history_id, h.from_status, h.to_status, h.changed_by, u.name AS changed_by_name, h.remarks, h.changed_at
     FROM maintenance_history h JOIN users u ON u.user_id = h.changed_by
     WHERE h.maintenance_id = $1 ORDER BY h.changed_at, h.history_id`,
    [id],
  );
  return rows;
}

async function list(db, f) {
  // Staff view: work assigned to me, optionally plus unassigned requests I could claim.
  const staffSql = f.include_unassigned
    ? `(m.assigned_to = ? OR (m.assigned_to IS NULL AND m.status = 'REPORTED'))`
    : 'm.assigned_to = ?';
  const { where, params } = buildWhere([
    ['m.status = ?', f.status],
    [`m.status <> 'CLOSED' AND ?::boolean`, f.open_only || undefined],
    ['m.equipment_id = ?', f.equipment_id],
    ['m.facility_id = ?', f.facility_id],
    ['m.assigned_to = ?', f.assigned_to],
    ['m.reported_by = ?', f.reported_by],
    ['m.source = ?', f.source],
    [`m.assigned_to IS NULL AND m.status = 'REPORTED' AND ?::boolean`, f.unassigned || undefined],
    [staffSql, f.staff_id],
  ]);
  const total = (await db.query(`SELECT count(*) AS n ${FROM} ${where}`, params)).rows[0].n;
  const { rows } = await db.query(
    `SELECT ${COLUMNS} ${FROM} ${where}
     ORDER BY (m.status = 'CLOSED'), m.reported_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows, total };
}

async function update(db, id, fields) {
  const allowed = ['assigned_to', 'status', 'repair_remarks', 'completed_at', 'closed_by', 'closed_at', 'final_outcome'];
  const sets = [];
  const params = [id];
  for (const col of allowed) {
    if (fields[col] === undefined) continue;
    params.push(fields[col]);
    sets.push(`${col} = $${params.length}`);
  }
  if (sets.length) await db.query(`UPDATE maintenance_requests SET ${sets.join(', ')} WHERE maintenance_id = $1`, params);
}

/** Maintenance requests (with history) for one piece of equipment. */
async function forEquipment(db, equipmentId) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS},
            COALESCE((SELECT json_agg(json_build_object('from_status', h.from_status, 'to_status', h.to_status,
                       'changed_by', h.changed_by, 'remarks', h.remarks, 'changed_at', h.changed_at) ORDER BY h.changed_at, h.history_id)
                      FROM maintenance_history h WHERE h.maintenance_id = m.maintenance_id), '[]') AS history
     ${FROM} WHERE m.equipment_id = $1 ORDER BY m.reported_at DESC`,
    [equipmentId],
  );
  return rows;
}

module.exports = { insertRequest, insertHistory, findById, history, list, update, forEquipment };
