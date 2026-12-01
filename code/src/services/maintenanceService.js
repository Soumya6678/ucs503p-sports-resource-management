'use strict';

// Damage reports and the repair workflow.
//   REPORTED → ASSIGNED → IN_PROGRESS → REPAIRED | IRREPARABLE → CLOSED
// Reporting equipment immediately moves the units from the store into maintenance, so they
// cannot be issued. Only the assigned Maintenance Staff member moves the repair forward; only the
// Sports Officer (maintenance.close) closes it. Closing a REPAIRED request is the only way units
// return to the store, and closing an IRREPARABLE one writes them off.

const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { can } = require('../middleware/auth');
const { pageParams, pageMeta } = require('../utils/pagination');
const repo = require('../repositories/maintenanceRepository');
const equipmentRepo = require('../repositories/equipmentRepository');
const facilityRepo = require('../repositories/facilityRepository');
const userRepo = require('../repositories/userRepository');
const audit = require('./auditService');
const { notify } = require('../notifications/notificationService');

const OPEN_STATUSES = ['REPORTED', 'ASSIGNED', 'IN_PROGRESS', 'REPAIRED', 'IRREPARABLE'];

async function getOr404(client, id, opts) {
  const m = await repo.findById(client, id, opts);
  if (!m) throw ApiError.notFound('MAINTENANCE_NOT_FOUND', 'Maintenance request not found');
  return m;
}

const label = (m) => (m.equipment_id ? `${m.quantity} × ${m.equipment_name}` : m.facility_name);

async function changeStatus(client, m, toStatus, user, remarks, extra = {}) {
  await repo.update(client, m.maintenance_id, { status: toStatus, ...extra });
  await repo.insertHistory(client, { maintenanceId: m.maintenance_id, fromStatus: m.status, toStatus, changedBy: user.user_id, remarks });
}

// ---------------------------------------------------------------- report

async function report(user, input, meta = {}) {
  const id = await db.withTransaction(async (client) => {
    let target;
    if (input.equipment_id) {
      const quantity = input.quantity ?? 1;
      const eq = await equipmentRepo.findById(client, input.equipment_id, { lock: true });
      if (!eq || eq.status !== 'ACTIVE') throw ApiError.notFound('EQUIPMENT_NOT_FOUND', 'Equipment not found');
      if (quantity > eq.available_quantity) {
        throw ApiError.unprocessable('NOT_IN_STORE',
          `Only ${eq.available_quantity} × ${eq.name} are in the store. Damage to items you have borrowed is recorded when you return them to the sports office.`);
      }
      // Take the damaged units out of circulation straight away.
      await equipmentRepo.moveStock(client, eq.equipment_id, { available: -quantity, maintenance: quantity });
      target = { equipmentId: eq.equipment_id, quantity, name: `${quantity} × ${eq.name}` };
    } else {
      const facility = await facilityRepo.findById(client, input.facility_id);
      if (!facility) throw ApiError.notFound('FACILITY_NOT_FOUND', 'Facility not found');
      target = { facilityId: facility.facility_id, name: facility.name };
    }
    const mId = await repo.insertRequest(client, { ...target, reportedBy: user.user_id, description: input.description });
    await repo.insertHistory(client, { maintenanceId: mId, toStatus: 'REPORTED', changedBy: user.user_id, remarks: 'Damage reported' });

    const staff = [
      ...(await userRepo.activeUserIdsByRole(client, 'MAINTENANCE_STAFF')),
      ...(await userRepo.activeUserIdsByRole(client, 'SPORTS_OFFICER')),
    ].filter((uid) => uid !== user.user_id);
    await notify(client, {
      userIds: staff, title: 'Damage reported', message: `${user.name} reported damage to ${target.name}: ${input.description}`,
      type: 'DAMAGE_REPORTED', audienceType: 'USERS', relatedEntity: 'maintenance_request', relatedId: mId, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'DAMAGE_REPORTED', entityType: 'maintenance_request', entityId: mId,
      after: { equipment_id: input.equipment_id, facility_id: input.facility_id, quantity: target.quantity, description: input.description },
    });
    return mId;
  });
  return getOr404(db, id);
}

// ---------------------------------------------------------------- read

async function listAll(query) {
  const { rows, total } = await repo.list(db, { ...query, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function listAssigned(user, query) {
  const { rows, total } = await repo.list(db, {
    status: query.status, staff_id: user.user_id, include_unassigned: query.include_unassigned, ...pageParams(query),
  });
  return { items: rows, meta: pageMeta(query, total) };
}

async function listMyReports(user, query) {
  const { rows, total } = await repo.list(db, { status: query.status, reported_by: user.user_id, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

/** Visible to managers, the reporter, the assignee, and any maintenance staff while it is unassigned. */
async function get(user, id) {
  const m = await getOr404(db, id);
  const allowed = can(user, 'maintenance.view_all')
    || m.reported_by === user.user_id
    || m.assigned_to === user.user_id
    || (can(user, 'maintenance.work') && m.assigned_to === null);
  if (!allowed) throw ApiError.notFound('MAINTENANCE_NOT_FOUND', 'Maintenance request not found');
  return { ...m, history: await repo.history(db, id) };
}

async function equipmentHistory(equipmentId) {
  const eq = await equipmentRepo.findById(db, equipmentId);
  if (!eq) throw ApiError.notFound('EQUIPMENT_NOT_FOUND', 'Equipment not found');
  return { equipment: eq, maintenance: await repo.forEquipment(db, equipmentId) };
}

// ---------------------------------------------------------------- workflow

async function assign(user, id, { assigned_to: staffId }, meta = {}) {
  await db.withTransaction(async (client) => {
    const m = await getOr404(client, id, { lock: true });
    if (!['REPORTED', 'ASSIGNED', 'IN_PROGRESS'].includes(m.status)) {
      throw ApiError.unprocessable('INVALID_TRANSITION', `A ${m.status.toLowerCase()} request cannot be reassigned`);
    }
    const staff = await userRepo.findAuthContext(client, staffId);
    if (!staff || staff.role !== 'MAINTENANCE_STAFF' || staff.account_status !== 'ACTIVE') {
      throw ApiError.unprocessable('INVALID_ASSIGNEE', 'Assign the request to an active maintenance staff member');
    }
    if (m.assigned_to === staffId) throw ApiError.unprocessable('NO_CHANGE', 'Already assigned to this staff member');
    if (m.status === 'REPORTED') {
      await changeStatus(client, m, 'ASSIGNED', user, `Assigned to ${staff.name}`, { assigned_to: staffId });
    } else {
      await repo.update(client, id, { assigned_to: staffId });
      await repo.insertHistory(client, { maintenanceId: id, fromStatus: m.status, toStatus: m.status, changedBy: user.user_id, remarks: `Reassigned to ${staff.name}` });
    }
    await notify(client, {
      userIds: [staffId], title: 'Repair assigned to you', message: `${label(m)}: ${m.issue_description}`,
      type: 'MAINTENANCE_ASSIGNED', relatedEntity: 'maintenance_request', relatedId: id, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'MAINTENANCE_ASSIGNED', entityType: 'maintenance_request', entityId: id,
      before: { assigned_to: m.assigned_to, status: m.status }, after: { assigned_to: staffId },
    });
  });
  return get(user, id);
}

async function claim(user, id, meta = {}) {
  await db.withTransaction(async (client) => {
    const m = await getOr404(client, id, { lock: true });
    if (m.status !== 'REPORTED' || m.assigned_to !== null) {
      throw ApiError.unprocessable('NOT_CLAIMABLE', 'Only unassigned, newly reported requests can be claimed');
    }
    await changeStatus(client, m, 'ASSIGNED', user, `Claimed by ${user.name}`, { assigned_to: user.user_id });
    await audit.log(client, { actor: user, ip: meta.ip, action: 'MAINTENANCE_CLAIMED', entityType: 'maintenance_request', entityId: id });
  });
  return get(user, id);
}

const STAFF_TRANSITIONS = {
  IN_PROGRESS: ['ASSIGNED'],
  REPAIRED: ['IN_PROGRESS'],
  IRREPARABLE: ['IN_PROGRESS'],
};

/** Assigned staff: ASSIGNED → IN_PROGRESS → REPAIRED | IRREPARABLE. Does not touch stock. */
async function updateStatus(user, id, { status, remarks }, meta = {}) {
  await db.withTransaction(async (client) => {
    const m = await getOr404(client, id, { lock: true });
    if (m.assigned_to !== user.user_id) {
      throw ApiError.forbidden('NOT_ASSIGNED', 'Only the staff member assigned to this request can update it');
    }
    if (!STAFF_TRANSITIONS[status].includes(m.status)) {
      throw ApiError.unprocessable('INVALID_TRANSITION', `Cannot move from ${m.status} to ${status}`);
    }
    const repairRemarks = remarks ? [m.repair_remarks, remarks].filter(Boolean).join('\n') : undefined;
    const done = status === 'REPAIRED' || status === 'IRREPARABLE';
    await changeStatus(client, m, status, user, remarks, {
      repair_remarks: repairRemarks, completed_at: done ? new Date() : undefined,
    });
    if (done) {
      await notify(client, {
        userIds: [...(await userRepo.activeUserIdsByRole(client, 'SPORTS_OFFICER')), m.reported_by].filter((u) => u !== user.user_id),
        title: status === 'REPAIRED' ? 'Repair completed' : 'Item cannot be repaired',
        message: `${label(m)}: ${remarks}.${status === 'REPAIRED' ? ' Awaiting Sports Officer check before it is available again.' : ''}`,
        type: 'MAINTENANCE_STATUS_UPDATED', relatedEntity: 'maintenance_request', relatedId: id, createdBy: user.user_id,
      });
    }
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'MAINTENANCE_STATUS_CHANGED', entityType: 'maintenance_request', entityId: id,
      before: { status: m.status }, after: { status, remarks },
    });
  });
  return get(user, id);
}

/**
 * Sports Officer checks the finished repair.
 *   ACCEPT a REPAIRED request    → units move maintenance → store (available again)
 *   ACCEPT an IRREPARABLE request → units are written off (total reduced)
 *   REOPEN                        → back to IN_PROGRESS for the same staff member
 */
async function close(user, id, { decision, remarks }, meta = {}) {
  await db.withTransaction(async (client) => {
    const m = await getOr404(client, id, { lock: true });
    if (!['REPAIRED', 'IRREPARABLE'].includes(m.status)) {
      throw ApiError.unprocessable('NOT_READY', 'Only repaired or irreparable requests can be closed or reopened');
    }
    if (decision === 'REOPEN') {
      await changeStatus(client, m, 'IN_PROGRESS', user, remarks, { completed_at: null });
      await notify(client, {
        userIds: [m.assigned_to], title: 'Repair reopened', message: `${label(m)}: ${remarks}`,
        type: 'MAINTENANCE_STATUS_UPDATED', relatedEntity: 'maintenance_request', relatedId: id, createdBy: user.user_id,
      });
    } else {
      if (m.equipment_id) {
        await equipmentRepo.findById(client, m.equipment_id, { lock: true });
        if (m.status === 'REPAIRED') {
          await equipmentRepo.moveStock(client, m.equipment_id, { maintenance: -m.quantity, available: m.quantity });
        } else {
          await equipmentRepo.moveStock(client, m.equipment_id, { maintenance: -m.quantity, total: -m.quantity });
          await equipmentRepo.insertAdjustment(client, {
            equipmentId: m.equipment_id, change: -m.quantity, reason: 'WRITE_OFF',
            remarks: `Irreparable (maintenance #${id})`, adjustedBy: user.user_id,
          });
        }
      }
      await changeStatus(client, m, 'CLOSED', user, remarks || 'Closed', {
        final_outcome: m.status, closed_by: user.user_id, closed_at: new Date(),
      });
      await notify(client, {
        userIds: [m.reported_by, m.assigned_to].filter((u) => u && u !== user.user_id),
        title: 'Maintenance closed',
        message: m.status === 'REPAIRED' ? `${label(m)} has been repaired and is back in service.` : `${label(m)} could not be repaired and has been written off.`,
        type: 'MAINTENANCE_STATUS_UPDATED', relatedEntity: 'maintenance_request', relatedId: id, createdBy: user.user_id,
      });
    }
    await audit.log(client, {
      actor: user, ip: meta.ip, action: decision === 'ACCEPT' ? 'MAINTENANCE_CLOSED' : 'MAINTENANCE_REOPENED',
      entityType: 'maintenance_request', entityId: id, before: { status: m.status },
      after: { status: decision === 'ACCEPT' ? 'CLOSED' : 'IN_PROGRESS', remarks },
      metadata: m.equipment_id ? { equipment_id: m.equipment_id, quantity: m.quantity } : undefined,
    });
  });
  return get(user, id);
}

module.exports = {
  OPEN_STATUSES, report, listAll, listAssigned, listMyReports, get, equipmentHistory, assign, claim, updateStatus, close,
};
