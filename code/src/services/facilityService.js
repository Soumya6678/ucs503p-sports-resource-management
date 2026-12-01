'use strict';

// Facilities and blocks (Sports Officer / Admin). Everyone with facility.view can browse.
// Blocking policy: new bookings in the blocked window are refused, and existing CONFIRMED
// bookings that overlap it (and have not ended) become CANCELLED_BY_BLOCK; owners are notified.

const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { can } = require('../middleware/auth');
const { pageParams, pageMeta } = require('../utils/pagination');
const repo = require('../repositories/facilityRepository');
const sportRepo = require('../repositories/sportRepository');
const audit = require('./auditService');
const { notify } = require('../notifications/notificationService');

async function getOr404(client, id) {
  const f = await repo.findById(client, id);
  if (!f) throw ApiError.notFound('FACILITY_NOT_FOUND', 'Facility not found');
  return f;
}

async function assertSport(client, sportId) {
  if (sportId != null && !(await sportRepo.findActiveIds(client, [sportId])).length) {
    throw ApiError.badRequest('INVALID_SPORT', 'Sport does not exist or is inactive');
  }
}

async function notifyCancelled(client, cancelled, facilityName, reason, actorId) {
  for (const b of cancelled) {
    await notify(client, {
      userIds: [b.user_id], title: 'Booking cancelled',
      message: `Your booking of ${facilityName} on ${b.starts_local} was cancelled: ${reason}.`,
      type: 'BOOKING_CANCELLED', relatedEntity: 'booking', relatedId: b.booking_id, createdBy: actorId,
    });
  }
}

async function list(user, query) {
  const status = can(user, 'facility.manage') ? query.status : 'ACTIVE';
  const { rows, total } = await repo.list(db, { ...query, status, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function get(user, id) {
  const f = await getOr404(db, id);
  if (f.status !== 'ACTIVE' && !can(user, 'facility.manage')) throw ApiError.notFound('FACILITY_NOT_FOUND', 'Facility not found');
  return { ...f, blocks: await repo.listBlocks(db, id, { includeLifted: false }) };
}

async function create(user, input, meta = {}) {
  const id = await db.withTransaction(async (client) => {
    await assertSport(client, input.sport_id);
    if (await repo.nameTaken(client, input.name)) throw ApiError.conflict('FACILITY_EXISTS', 'A facility with this name already exists');
    const fId = await repo.insert(client, input, user.user_id);
    await audit.log(client, { actor: user, ip: meta.ip, action: 'FACILITY_CREATED', entityType: 'facility', entityId: fId, after: input });
    return fId;
  });
  return getOr404(db, id);
}

/** Setting a facility INACTIVE cancels its future bookings, like an open-ended block. */
async function update(user, id, input, meta = {}) {
  const cancelledCount = await db.withTransaction(async (client) => {
    if (!(await repo.lock(client, id, 'UPDATE'))) throw ApiError.notFound('FACILITY_NOT_FOUND', 'Facility not found');
    const before = await repo.findById(client, id);
    if (input.sport_id !== undefined) await assertSport(client, input.sport_id);
    if (input.name && (await repo.nameTaken(client, input.name, id))) {
      throw ApiError.conflict('FACILITY_EXISTS', 'A facility with this name already exists');
    }
    await repo.update(client, id, input);
    let cancelled = [];
    if (input.status === 'INACTIVE' && before.status === 'ACTIVE') {
      const reason = 'Facility closed';
      cancelled = await repo.cancelOverlapping(client, id, new Date(), null, { cancelledBy: user.user_id, reason });
      await notifyCancelled(client, cancelled, before.name, reason, user.user_id);
    }
    const changed = Object.fromEntries(Object.keys(input).map((k) => [k, before[k]]));
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'FACILITY_UPDATED', entityType: 'facility', entityId: id,
      before: changed, after: input, metadata: cancelled.length ? { bookings_cancelled: cancelled.length } : undefined,
    });
    return cancelled.length;
  });
  const facility = await getOr404(db, id);
  return input.status === 'INACTIVE' ? { ...facility, bookings_cancelled: cancelledCount } : facility;
}

async function createBlock(user, facilityId, { starts_at: startsAt, ends_at: endsAt, reason }, meta = {}) {
  const result = await db.withTransaction(async (client) => {
    // FOR UPDATE waits for in-flight bookings (which hold FOR SHARE) so none can slip into the window.
    if (!(await repo.lock(client, facilityId, 'UPDATE'))) throw ApiError.notFound('FACILITY_NOT_FOUND', 'Facility not found');
    const facility = await repo.findById(client, facilityId);
    const start = startsAt ? new Date(startsAt) : new Date();
    if (endsAt && new Date(endsAt) <= start) throw ApiError.badRequest('INVALID_WINDOW', 'ends_at must be after starts_at');
    if (endsAt && new Date(endsAt) <= new Date()) throw ApiError.badRequest('INVALID_WINDOW', 'The block must end in the future');

    const block = await repo.insertBlock(client, { facilityId, startsAt: start, endsAt: endsAt ?? null, reason, createdBy: user.user_id });
    const cancelled = await repo.cancelOverlapping(client, facilityId, block.starts_at, block.ends_at, {
      cancelledBy: user.user_id, reason: `Facility blocked: ${reason}`,
    });
    await notifyCancelled(client, cancelled, facility.name, `facility blocked (${reason})`, user.user_id);
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'FACILITY_BLOCKED', entityType: 'facility', entityId: facilityId,
      after: { block_id: block.block_id, starts_at: block.starts_at, ends_at: block.ends_at, reason },
      metadata: { bookings_cancelled: cancelled.map((b) => b.booking_id) },
    });
    return { blockId: block.block_id, cancelled };
  });
  return {
    block: await repo.findBlock(db, result.blockId),
    bookings_cancelled: result.cancelled.length,
    cancelled_booking_ids: result.cancelled.map((b) => b.booking_id),
  };
}

async function listBlocks(facilityId, { include_lifted: includeLifted }) {
  await getOr404(db, facilityId);
  return repo.listBlocks(db, facilityId, { includeLifted: Boolean(includeLifted) });
}

/** Unblock. Bookings cancelled by the block stay cancelled (history); users can book again. */
async function liftBlock(user, blockId, meta = {}) {
  await db.withTransaction(async (client) => {
    const block = await repo.findBlock(client, blockId, { lock: true });
    if (!block) throw ApiError.notFound('BLOCK_NOT_FOUND', 'Block not found');
    if (block.lifted_at) throw ApiError.unprocessable('BLOCK_LIFTED', 'This block has already been lifted');
    await repo.liftBlock(client, blockId, user.user_id);
    await audit.log(client, { actor: user, ip: meta.ip, action: 'FACILITY_UNBLOCKED', entityType: 'facility', entityId: block.facility_id, metadata: { block_id: blockId } });
  });
  return repo.findBlock(db, blockId);
}

module.exports = { getOr404, list, get, create, update, createBlock, listBlocks, liftBlock };
