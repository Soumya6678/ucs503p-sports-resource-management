'use strict';

// Facility bookings. A free slot is confirmed immediately (no Sports Officer approval).
// Double booking is impossible: the bookings_no_overlap exclusion constraint rejects any
// overlapping CONFIRMED booking, even from two simultaneous requests.

const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { can } = require('../middleware/auth');
const { pageParams, pageMeta } = require('../utils/pagination');
const { lockUser, NAMESPACE } = require('../utils/locks');
const { localDate, localTime, addDays, toMinutes, fromMinutes } = require('../utils/time');
const repo = require('../repositories/facilityRepository');
const teamRepo = require('../repositories/teamRepository');
const settings = require('./settingsService');
const audit = require('./auditService');
const { notify } = require('../notifications/notificationService');

function rules(s, role) {
  const coach = role === 'COACH';
  return {
    open: s['booking.open_time'],
    close: s['booking.close_time'],
    slot: s['booking.slot_minutes'],
    maxMinutes: (coach ? s['booking.max_hours_coach'] : s['booking.max_hours_student']) * 60,
    advanceDays: coach ? s['booking.advance_days_coach'] : s['booking.advance_days_student'],
  };
}

/** Validates the requested slot against operating hours, grid, length and advance window. */
function checkSlot({ date, start_time: startTime, end_time: endTime }, r) {
  const start = toMinutes(startTime);
  const end = toMinutes(endTime);
  const errors = [];
  if (start % r.slot || end % r.slot) errors.push(`Times must be on a ${r.slot}-minute boundary (e.g. 10:00, 10:${String(r.slot).padStart(2, '0')})`);
  if (end <= start) errors.push('End time must be after start time');
  if (start < toMinutes(r.open) || end > toMinutes(r.close)) errors.push(`Bookings must be between ${r.open} and ${r.close}`);
  if (end - start > r.maxMinutes) errors.push(`A booking may be at most ${r.maxMinutes / 60} hour(s)`);
  const today = localDate();
  const last = addDays(today, r.advanceDays);
  if (date < today) errors.push('The date is in the past');
  if (date > last) errors.push(`You can book at most ${r.advanceDays} day(s) ahead (until ${last})`);
  if (errors.length) throw ApiError.badRequest('INVALID_SLOT', errors[0], errors.map((m) => ({ message: m })));
}

async function create(user, input, meta = {}) {
  const bookingId = await db.withTransaction(async (client) => {
    const s = await settings.all(client);
    const r = rules(s, user.role);
    checkSlot(input, r);
    const startsAt = await repo.toInstant(client, input.date, input.start_time);
    const endsAt = await repo.toInstant(client, input.date, input.end_time);
    if (startsAt <= new Date()) throw ApiError.badRequest('INVALID_SLOT', 'This time has already started');

    // Shared lock: parallel bookings proceed; a concurrent block (FOR UPDATE) waits or is waited for.
    if (!(await repo.lock(client, input.facility_id, 'SHARE'))) throw ApiError.notFound('FACILITY_NOT_FOUND', 'Facility not found');
    const facility = await repo.findById(client, input.facility_id);
    if (facility.status !== 'ACTIVE') throw ApiError.unprocessable('FACILITY_INACTIVE', 'This facility is closed');
    const block = await repo.blockOverlapping(client, facility.facility_id, startsAt, endsAt);
    if (block) throw ApiError.unprocessable('FACILITY_BLOCKED', `This facility is blocked for that time: ${block.reason}`);

    const banned = await repo.bannedUntil(client, user.user_id);
    if (banned) throw ApiError.unprocessable('BOOKING_BANNED', `You cannot book facilities until ${banned.toISOString()} because of repeated no-shows`);

    let teamId = null;
    if (user.role === 'COACH') {
      if (!input.team_id) throw ApiError.badRequest('VALIDATION_ERROR', 'team_id is required for coach bookings', [{ field: 'team_id', message: 'Required' }]);
      const team = await teamRepo.findById(client, input.team_id);
      if (!team) throw ApiError.notFound('TEAM_NOT_FOUND', 'Team not found');
      if (team.coach_id !== user.user_id) throw ApiError.forbidden('NOT_YOUR_TEAM', 'You do not manage this team');
      if (team.status !== 'ACTIVE') throw ApiError.unprocessable('TEAM_ARCHIVED', 'This team is archived');
      teamId = team.team_id;
    } else {
      if (input.team_id) throw ApiError.badRequest('VALIDATION_ERROR', 'Only coaches can book for a team');
      await lockUser(client, NAMESPACE.BOOKING, user.user_id);
      const limit = s['booking.student_daily_per_facility'];
      if ((await repo.countUserBookingsOnDay(client, user.user_id, facility.facility_id, input.date)) >= limit) {
        throw ApiError.unprocessable('DAILY_LIMIT', `You can hold at most ${limit} booking(s) for this facility per day`);
      }
    }

    let id;
    try {
      await client.query('SAVEPOINT booking_insert');
      id = await repo.insertBooking(client, {
        userId: user.user_id, facilityId: facility.facility_id, teamId, startsAt, endsAt, purpose: input.purpose,
      });
    } catch (err) {
      if (err.code === '23P01') {
        await client.query('ROLLBACK TO SAVEPOINT booking_insert');
        const busy = (await repo.busyIntervals(client, facility.facility_id, input.date))
          .filter((b) => b.type === 'BOOKED' && b.start_min < toMinutes(input.end_time) && b.end_min > toMinutes(input.start_time))
          .map((b) => ({ start_time: fromMinutes(b.start_min), end_time: fromMinutes(b.end_min) }));
        throw ApiError.conflict('SLOT_UNAVAILABLE', 'This facility is already booked for part of that time', { conflicts: busy });
      }
      throw err;
    }
    await notify(client, {
      userIds: [user.user_id], title: 'Booking confirmed',
      message: `${facility.name} is booked for you on ${input.date}, ${input.start_time}–${input.end_time}.`,
      type: 'BOOKING_CONFIRMED', relatedEntity: 'booking', relatedId: id, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'BOOKING_CREATED', entityType: 'booking', entityId: id,
      after: { facility_id: facility.facility_id, date: input.date, start_time: input.start_time, end_time: input.end_time, team_id: teamId },
    });
    return id;
  });
  return repo.findBooking(db, bookingId);
}

/** Free and busy slots for one facility on one date. */
async function availability(user, { facility_id: facilityId, date }) {
  const facility = await repo.findById(db, facilityId);
  if (!facility || (facility.status !== 'ACTIVE' && !can(user, 'facility.manage'))) {
    throw ApiError.notFound('FACILITY_NOT_FOUND', 'Facility not found');
  }
  const s = await settings.all(db);
  const r = rules(s, user.role);
  const busy = await repo.busyIntervals(db, facilityId, date);
  const showOwners = can(user, 'booking.view_all');

  const today = localDate();
  const nowMin = toMinutes(localTime());
  const free = [];
  if (facility.status === 'ACTIVE') {
    for (let m = toMinutes(r.open); m + r.slot <= toMinutes(r.close); m += r.slot) {
      if (date < today || (date === today && m <= nowMin)) continue;
      if (busy.some((b) => b.start_min < m + r.slot && b.end_min > m)) continue;
      free.push({ start_time: fromMinutes(m), end_time: fromMinutes(m + r.slot) });
    }
  }
  return {
    facility_id: facilityId,
    facility_name: facility.name,
    date,
    open_time: r.open,
    close_time: r.close,
    slot_minutes: r.slot,
    max_booking_hours: r.maxMinutes / 60,
    bookable_until: addDays(today, r.advanceDays),
    busy: busy.map((b) => ({
      type: b.type,
      start_time: fromMinutes(b.start_min),
      end_time: b.end_min >= 1440 ? '24:00' : fromMinutes(b.end_min),
      ...(b.type === 'BOOKED' && showOwners ? { booking_id: b.ref_id, user_id: b.user_id, team_id: b.team_id } : {}),
      ...(b.type === 'BOOKED' && !showOwners && b.user_id === user.user_id ? { booking_id: b.ref_id, mine: true } : {}),
    })),
    free_slots: free,
  };
}

async function listMine(user, query) {
  const { rows, total } = await repo.listBookings(db, { ...query, user_id: user.user_id, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function listAll(query) {
  const { rows, total } = await repo.listBookings(db, { ...query, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function get(user, id) {
  const b = await repo.findBooking(db, id);
  if (!b || (b.user_id !== user.user_id && !can(user, 'booking.view_all'))) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
  return b;
}

/**
 * Owners may cancel up to the cut-off before the start. Sports Officer / Admin may cancel any
 * booking that has not ended. Cancelling frees the slot immediately.
 */
async function cancel(user, id, { reason }, meta = {}) {
  await db.withTransaction(async (client) => {
    const b = await repo.findBooking(client, id, { lock: true });
    const isOwner = b && b.user_id === user.user_id;
    const isManager = can(user, 'booking.manage');
    if (!b || (!isOwner && !isManager)) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
    if (b.status !== 'CONFIRMED') throw ApiError.unprocessable('BOOKING_NOT_ACTIVE', `This booking is ${b.status.toLowerCase().replace(/_/g, ' ')}`);
    const now = new Date();
    if (b.ends_at <= now) throw ApiError.unprocessable('BOOKING_ENDED', 'This booking has already ended');
    if (!isManager) {
      const cutoff = await settings.get(client, 'booking.cancel_cutoff_minutes');
      if (now > new Date(b.starts_at.getTime() - cutoff * 60000)) {
        throw ApiError.unprocessable('CANCELLATION_WINDOW_PASSED', `Bookings can be cancelled up to ${cutoff} minutes before they start`);
      }
    }
    await repo.setBookingStatus(client, id, { status: 'CANCELLED', cancelledBy: user.user_id, reason: reason ?? null });
    if (!isOwner) {
      await notify(client, {
        userIds: [b.user_id], title: 'Booking cancelled',
        message: `Your booking of ${b.facility_name} on ${b.date} ${b.start_time}–${b.end_time} was cancelled by the sports office${reason ? `: ${reason}` : ''}.`,
        type: 'BOOKING_CANCELLED', relatedEntity: 'booking', relatedId: id, createdBy: user.user_id,
      });
    }
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'BOOKING_CANCELLED', entityType: 'booking', entityId: id,
      before: { status: 'CONFIRMED' }, after: { status: 'CANCELLED', reason }, metadata: { by_owner: isOwner },
    });
  });
  return repo.findBooking(db, id);
}

/**
 * Sports Officer marks a booking as a no-show once the grace period has passed.
 * This frees the rest of the slot for others. Repeated no-shows ban the user from booking.
 */
async function markNoShow(user, id, { remarks }, meta = {}) {
  const result = await db.withTransaction(async (client) => {
    const b = await repo.findBooking(client, id, { lock: true });
    if (!b) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
    if (b.status !== 'CONFIRMED') throw ApiError.unprocessable('BOOKING_NOT_ACTIVE', `This booking is ${b.status.toLowerCase().replace(/_/g, ' ')}`);
    const s = await settings.all(client);
    const graceEnds = new Date(b.starts_at.getTime() + s['booking.no_show_grace_minutes'] * 60000);
    if (new Date() < graceEnds) {
      throw ApiError.unprocessable('TOO_EARLY', `A no-show can be recorded from ${s['booking.no_show_grace_minutes']} minutes after the start`);
    }
    await repo.setBookingStatus(client, id, { status: 'NO_SHOW', cancelledBy: user.user_id, reason: remarks ?? 'No-show' });

    const count = await repo.countNoShows(client, b.user_id, s['booking.no_show_window_days']);
    let bannedUntil = null;
    if (count >= s['booking.no_show_limit']) bannedUntil = await repo.banUser(client, b.user_id, s['booking.no_show_ban_days']);

    await notify(client, {
      userIds: [b.user_id], title: 'Booking marked as no-show',
      message: `Nobody came for your booking of ${b.facility_name} on ${b.date} ${b.start_time}, so it was released.`
        + (bannedUntil ? ` After ${count} no-shows you cannot book facilities until ${bannedUntil.toISOString().slice(0, 10)}.` : ''),
      type: 'BOOKING_NO_SHOW', relatedEntity: 'booking', relatedId: id, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'BOOKING_NO_SHOW', entityType: 'booking', entityId: id,
      metadata: { no_shows_in_window: count, banned_until: bannedUntil, remarks },
    });
    return { no_shows_in_window: count, booking_banned_until: bannedUntil };
  });
  return { booking: await repo.findBooking(db, id), ...result };
}

module.exports = { create, availability, listMine, listAll, get, cancel, markNoShow };
