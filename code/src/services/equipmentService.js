'use strict';

// Equipment inventory (Sports Officer / Admin) and catalogue (everyone).

const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { can } = require('../middleware/auth');
const { pageParams, pageMeta } = require('../utils/pagination');
const repo = require('../repositories/equipmentRepository');
const sportRepo = require('../repositories/sportRepository');
const audit = require('./auditService');
const { notify } = require('../notifications/notificationService');

async function getOr404(client, id, opts) {
  const eq = await repo.findById(client, id, opts);
  if (!eq) throw ApiError.notFound('EQUIPMENT_NOT_FOUND', 'Equipment not found');
  return eq;
}

async function assertSport(client, sportId) {
  if (!(await sportRepo.findActiveIds(client, [sportId])).length) {
    throw ApiError.badRequest('INVALID_SPORT', 'Sport does not exist or is inactive');
  }
}

async function list(user, query) {
  const includeArchived = query.include_archived && can(user, 'equipment.manage');
  const { rows, total } = await repo.list(db, { ...query, include_archived: includeArchived, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function get(user, id) {
  const eq = await getOr404(db, id);
  if (eq.status === 'ARCHIVED' && !can(user, 'equipment.manage')) throw ApiError.notFound('EQUIPMENT_NOT_FOUND', 'Equipment not found');
  if (can(user, 'equipment.manage')) eq.stock_history = await repo.stockHistory(db, id);
  return eq;
}

async function create(user, input, meta = {}) {
  const id = await db.withTransaction(async (client) => {
    await assertSport(client, input.sport_id);
    if (await repo.nameTaken(client, input.sport_id, input.name)) {
      throw ApiError.conflict('EQUIPMENT_EXISTS', 'Equipment with this name already exists for this sport');
    }
    const eqId = await repo.insert(client, input, user.user_id);
    if (input.total_quantity > 0) {
      await repo.insertAdjustment(client, { equipmentId: eqId, change: input.total_quantity, reason: 'INITIAL', adjustedBy: user.user_id });
    }
    await audit.log(client, { actor: user, ip: meta.ip, action: 'EQUIPMENT_CREATED', entityType: 'equipment', entityId: eqId, after: input });
    return eqId;
  });
  return getOr404(db, id);
}

async function update(user, id, input, meta = {}) {
  await db.withTransaction(async (client) => {
    const before = await getOr404(client, id, { lock: true });
    if (before.status === 'ARCHIVED') throw ApiError.unprocessable('EQUIPMENT_ARCHIVED', 'Archived equipment cannot be edited');
    if (input.sport_id) await assertSport(client, input.sport_id);
    const sportId = input.sport_id ?? before.sport_id;
    const name = input.name ?? before.name;
    if ((input.name || input.sport_id) && (await repo.nameTaken(client, sportId, name, id))) {
      throw ApiError.conflict('EQUIPMENT_EXISTS', 'Equipment with this name already exists for this sport');
    }
    await repo.update(client, id, input);
    const changed = Object.fromEntries(Object.keys(input).map((k) => [k, before[k]]));
    await audit.log(client, { actor: user, ip: meta.ip, action: 'EQUIPMENT_UPDATED', entityType: 'equipment', entityId: id, before: changed, after: input });
  });
  return getOr404(db, id);
}

/** Purchases add units; corrections/write-offs remove available units only (never issued or under repair). */
async function adjustStock(user, id, { change, reason, remarks }, meta = {}) {
  await db.withTransaction(async (client) => {
    const eq = await getOr404(client, id, { lock: true });
    if (eq.status === 'ARCHIVED') throw ApiError.unprocessable('EQUIPMENT_ARCHIVED', 'Archived equipment cannot be restocked');
    if (change < 0 && -change > eq.available_quantity) {
      throw ApiError.unprocessable('INSUFFICIENT_AVAILABLE',
        `Only ${eq.available_quantity} unit(s) are in the store; issued or under-repair units cannot be removed here`);
    }
    await repo.moveStock(client, id, { total: change, available: change });
    await repo.insertAdjustment(client, { equipmentId: id, change, reason, remarks, adjustedBy: user.user_id });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'EQUIPMENT_STOCK_ADJUSTED', entityType: 'equipment', entityId: id,
      before: { total_quantity: eq.total_quantity, available_quantity: eq.available_quantity },
      after: { total_quantity: eq.total_quantity + change, available_quantity: eq.available_quantity + change },
      metadata: { change, reason, remarks },
    });
  });
  return getOr404(db, id);
}

/** Archive (soft delete). Refused while any unit is out on issue or under repair. */
async function archive(user, id, meta = {}) {
  const cancelled = await db.withTransaction(async (client) => {
    const eq = await getOr404(client, id, { lock: true });
    if (eq.status === 'ARCHIVED') throw ApiError.unprocessable('EQUIPMENT_ARCHIVED', 'Equipment is already archived');
    if (eq.issued_quantity > 0) throw ApiError.unprocessable('EQUIPMENT_IN_USE', `${eq.issued_quantity} unit(s) are currently issued`);
    if (eq.maintenance_quantity > 0) throw ApiError.unprocessable('EQUIPMENT_IN_REPAIR', `${eq.maintenance_quantity} unit(s) are under maintenance`);
    const userIds = await repo.cancelOpenRequestsForEquipment(client, id);
    await repo.update(client, id, { status: 'ARCHIVED' });
    await notify(client, {
      userIds, title: 'Equipment request cancelled', message: `${eq.name} has been withdrawn from the inventory, so your request was cancelled.`,
      type: 'EQUIPMENT_REQUEST_CANCELLED', relatedEntity: 'equipment', relatedId: id, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'EQUIPMENT_ARCHIVED', entityType: 'equipment', entityId: id,
      before: { status: 'ACTIVE' }, after: { status: 'ARCHIVED' }, metadata: { requests_cancelled: userIds.length },
    });
    return userIds.length;
  });
  return { equipment: await getOr404(db, id), requests_cancelled: cancelled };
}

module.exports = { getOr404, list, get, create, update, adjustStock, archive };
