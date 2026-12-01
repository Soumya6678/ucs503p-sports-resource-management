'use strict';

const { z, trimmed, id } = require('./common');
const { paginationFields } = require('../utils/pagination');
const { DATE, TIME, DATETIME } = require('./teamValidators');

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const listFacilities = z
  .object({
    sport_id: id.optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    search: z.string().trim().min(1).max(100).optional(),
    ...paginationFields,
  })
  .strict();

const createFacility = z
  .object({
    name: trimmed(2, 120),
    sport_id: id.nullable().optional(),
    location: trimmed(2, 150),
    description: trimmed(1, 2000).optional(),
    capacity: z.number().int().min(1).max(100000).optional(),
  })
  .strict();

const updateFacility = z
  .object({
    name: trimmed(2, 120).optional(),
    sport_id: id.nullable().optional(),
    location: trimmed(2, 150).optional(),
    description: trimmed(1, 2000).nullable().optional(),
    capacity: z.number().int().min(1).max(100000).nullable().optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

const createBlock = z
  .object({
    starts_at: DATETIME.optional(),
    ends_at: DATETIME.nullable().optional(),
    reason: trimmed(3, 500),
  })
  .strict();

const blocksQuery = z.object({ include_lifted: bool.optional() }).strict();

const availability = z.object({ facility_id: id, date: DATE }).strict();

const createBooking = z
  .object({
    facility_id: id,
    date: DATE,
    start_time: TIME,
    end_time: TIME,
    team_id: id.optional(),
    purpose: trimmed(1, 500).optional(),
  })
  .strict();

const BOOKING_STATUS = z.enum(['CONFIRMED', 'CANCELLED', 'CANCELLED_BY_BLOCK', 'NO_SHOW', 'COMPLETED']);

const listBookings = z
  .object({
    facility_id: id.optional(),
    user_id: id.optional(),
    team_id: id.optional(),
    status: BOOKING_STATUS.optional(),
    date_from: DATE.optional(),
    date_to: DATE.optional(),
    ...paginationFields,
  })
  .strict();

const myBookings = z
  .object({ status: BOOKING_STATUS.optional(), upcoming: bool.optional(), ...paginationFields })
  .strict();

const cancelBooking = z.object({ reason: trimmed(1, 500).optional() }).strict();
const noShow = z.object({ remarks: trimmed(1, 500).optional() }).strict();

module.exports = {
  listFacilities, createFacility, updateFacility, createBlock, blocksQuery, availability,
  createBooking, listBookings, myBookings, cancelBooking, noShow,
};
