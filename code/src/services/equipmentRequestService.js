'use strict';

// Equipment requests by students and coaches. Requests are accepted automatically
// (no Sports Officer approval). Stock only moves when the officer issues the items.

const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { can } = require('../middleware/auth');
const { pageParams, pageMeta } = require('../utils/pagination');
const { lockUser, NAMESPACE } = require('../utils/locks');
const repo = require('../repositories/equipmentRepository');
const teamRepo = require('../repositories/teamRepository');
const settings = require('./settingsService');
const audit = require('./auditService');
const housekeeping = require('./housekeepingService');
const { notify } = require('../notifications/notificationService');

async function create(user, input, meta = {}) {
  await housekeeping.expireEquipmentRequests();
  const requestId = await db.withTransaction(async (client) => {
    // Serialise this user's requests so the per-sport / per-team limits cannot be raced.
    await lockUser(client, NAMESPACE.EQUIPMENT_REQUEST, user.user_id);

    const eq = await repo.findById(client, input.equipment_id);
    if (!eq || eq.status !== 'ACTIVE') throw ApiError.notFound('EQUIPMENT_NOT_FOUND', 'Equipment not found');

    if (await repo.hasOverdue(client, user.user_id)) {
      throw ApiError.unprocessable('OVERDUE_ITEMS', 'Return your overdue equipment before making a new request');
    }
    const unpaid = await repo.unpaidFineTotal(client, user.user_id);
    if (unpaid > 0) {
      throw ApiError.unprocessable('UNPAID_FINES', `You have unpaid fines of ₹${unpaid.toFixed(2)}; clear them at the sports office first`);
    }

    const isCoach = user.role === 'COACH';
    if (isCoach) {
      if (!input.team_id) throw ApiError.badRequest('VALIDATION_ERROR', 'team_id is required for coach requests', [{ field: 'team_id', message: 'Required' }]);
      const team = await teamRepo.findById(client, input.team_id);
      if (!team) throw ApiError.notFound('TEAM_NOT_FOUND', 'Team not found');
      if (team.coach_id !== user.user_id) throw ApiError.forbidden('NOT_YOUR_TEAM', 'You do not manage this team');
      if (team.status !== 'ACTIVE') throw ApiError.unprocessable('TEAM_ARCHIVED', 'This team is archived');
      const held = await repo.teamOutstanding(client, team.team_id, eq.equipment_id);
      if (held + input.quantity > eq.max_per_team) {
        throw ApiError.unprocessable('TEAM_LIMIT_EXCEEDED',
          `A team may hold at most ${eq.max_per_team} × ${eq.name}; this team already has ${held} requested or issued`);
      }
    } else {
      if (input.team_id) throw ApiError.badRequest('VALIDATION_ERROR', 'Students cannot request equipment for a team');
      if (input.quantity > eq.max_per_student) {
        throw ApiError.unprocessable('QUANTITY_LIMIT_EXCEEDED', `Students may request at most ${eq.max_per_student} × ${eq.name}`);
      }
      const existing = await repo.studentActiveInSport(client, user.user_id, eq.sport_id);
      if (existing) {
        throw ApiError.unprocessable('ONE_ITEM_PER_SPORT',
          `You already have ${existing.name} requested or issued for ${eq.sport_name}; return it before requesting another ${eq.sport_name} item`);
      }
    }
    if (input.quantity > eq.total_quantity) {
      throw ApiError.unprocessable('EXCEEDS_INVENTORY', `Only ${eq.total_quantity} × ${eq.name} exist in the inventory`);
    }

    // In stock now → ACCEPTED (ready for handover). Otherwise WAITLISTED until stock returns.
    const minNeeded = isCoach ? 1 : input.quantity;
    const status = eq.available_quantity >= minNeeded ? 'ACCEPTED' : 'WAITLISTED';
    const expiryDays = await settings.get(client, 'equipment.request_expiry_days');
    const id = await repo.insertRequest(client, {
      userId: user.user_id, teamId: isCoach ? input.team_id : null, equipmentId: eq.equipment_id,
      quantity: input.quantity, requesterRole: isCoach ? 'COACH' : 'STUDENT', status, remarks: input.remarks, expiryDays,
    });
    await notify(client, {
      userIds: [user.user_id],
      title: status === 'ACCEPTED' ? 'Equipment request accepted' : 'Equipment request waitlisted',
      message: status === 'ACCEPTED'
        ? `Your request for ${input.quantity} × ${eq.name} is accepted. Collect it from the sports office within ${expiryDays} day(s).`
        : `${eq.name} is out of stock right now. Your request is on the waitlist and expires in ${expiryDays} day(s) if it cannot be issued.`,
      type: 'EQUIPMENT_REQUEST_CREATED', relatedEntity: 'equipment_request', relatedId: id, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'EQUIPMENT_REQUESTED', entityType: 'equipment_request', entityId: id,
      after: { equipment_id: eq.equipment_id, quantity: input.quantity, team_id: input.team_id, status },
    });
    return id;
  });
  return repo.findRequest(db, requestId);
}

async function listAll(query) {
  await housekeeping.expireEquipmentRequests();
  const { rows, total } = await repo.listRequests(db, { ...query, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function listMine(user, query) {
  await housekeeping.expireEquipmentRequests();
  const { rows, total } = await repo.listRequests(db, { status: query.status, user_id: user.user_id, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function get(user, id) {
  await housekeeping.expireEquipmentRequests();
  const r = await repo.findRequest(db, id);
  if (!r || (r.user_id !== user.user_id && !can(user, 'equipment.requests.view_all'))) {
    throw ApiError.notFound('REQUEST_NOT_FOUND', 'Equipment request not found');
  }
  return r;
}

async function cancel(user, id, meta = {}) {
  await housekeeping.expireEquipmentRequests();
  await db.withTransaction(async (client) => {
    const r = await repo.findRequest(client, id, { lock: true });
    if (!r || r.user_id !== user.user_id) throw ApiError.notFound('REQUEST_NOT_FOUND', 'Equipment request not found');
    if (!['ACCEPTED', 'WAITLISTED'].includes(r.status)) {
      throw ApiError.unprocessable('REQUEST_NOT_OPEN', `This request is already ${r.status.toLowerCase()}`);
    }
    await repo.setRequestStatus(client, id, 'CANCELLED');
    await audit.log(client, { actor: user, ip: meta.ip, action: 'EQUIPMENT_REQUEST_CANCELLED', entityType: 'equipment_request', entityId: id });
  });
  return repo.findRequest(db, id);
}

module.exports = { create, listAll, listMine, get, cancel };
