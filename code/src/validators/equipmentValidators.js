'use strict';

const { z, trimmed, id } = require('./common');
const { paginationFields } = require('../utils/pagination');
const { DATE } = require('./teamValidators');

const money = z.number().min(0).max(1000000).multipleOf(0.01);
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const listEquipment = z
  .object({
    search: z.string().trim().min(1).max(100).optional(),
    sport_id: id.optional(),
    category: z.string().trim().min(1).max(60).optional(),
    available_only: bool.optional(),
    include_archived: bool.optional(),
    ...paginationFields,
  })
  .strict();

const createEquipment = z
  .object({
    name: trimmed(2, 120),
    sport_id: id,
    category: trimmed(2, 60),
    description: trimmed(1, 2000).optional(),
    total_quantity: z.number().int().min(0).max(100000),
    max_per_student: z.number().int().min(1).max(100).default(1),
    max_per_team: z.number().int().min(1).max(1000).default(1),
    replacement_cost: money.default(0),
  })
  .strict();

// Quantities are changed only through /stock, issue, return and maintenance — never by a plain edit.
const updateEquipment = z
  .object({
    name: trimmed(2, 120).optional(),
    sport_id: id.optional(),
    category: trimmed(2, 60).optional(),
    description: trimmed(1, 2000).nullable().optional(),
    max_per_student: z.number().int().min(1).max(100).optional(),
    max_per_team: z.number().int().min(1).max(1000).optional(),
    replacement_cost: money.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

const adjustStock = z
  .object({
    change: z.number().int().min(-100000).max(100000).refine((v) => v !== 0, 'change cannot be 0'),
    reason: z.enum(['PURCHASE', 'CORRECTION', 'WRITE_OFF']),
    remarks: trimmed(1, 500).optional(),
  })
  .strict()
  .refine((v) => !(v.reason === 'PURCHASE' && v.change < 0), { message: 'A purchase must add stock', path: ['change'] })
  .refine((v) => !(v.reason === 'WRITE_OFF' && v.change > 0), { message: 'A write-off must remove stock', path: ['change'] });

const createRequest = z
  .object({
    equipment_id: id,
    quantity: z.number().int().min(1).max(1000).default(1),
    team_id: id.optional(),
    remarks: trimmed(1, 500).optional(),
  })
  .strict();

const REQUEST_STATUS = z.enum(['ACCEPTED', 'WAITLISTED', 'ISSUED', 'CANCELLED', 'EXPIRED']);
const listRequests = z
  .object({
    status: REQUEST_STATUS.optional(),
    open_only: bool.optional(),
    equipment_id: id.optional(),
    user_id: id.optional(),
    team_id: id.optional(),
    requester_role: z.enum(['STUDENT', 'COACH']).optional(),
    from: DATE.optional(),
    to: DATE.optional(),
    ...paginationFields,
  })
  .strict();
const myRequests = z.object({ status: REQUEST_STATUS.optional(), ...paginationFields }).strict();

const issue = z
  .object({
    request_id: id,
    quantity: z.number().int().min(1).max(1000).optional(),
    remarks: trimmed(1, 500).optional(),
  })
  .strict();

const ISSUE_STATUS = z.enum(['ACTIVE', 'PARTIALLY_RETURNED', 'OVERDUE', 'RETURNED', 'LOST']);
const listIssues = z
  .object({
    status: ISSUE_STATUS.optional(),
    outstanding_only: bool.optional(),
    user_id: id.optional(),
    equipment_id: id.optional(),
    ...paginationFields,
  })
  .strict();
const myIssues = z.object({ status: ISSUE_STATUS.optional(), outstanding_only: bool.optional(), ...paginationFields }).strict();

const markLost = z
  .object({ fine_amount: money.optional(), remarks: trimmed(1, 500).optional() })
  .strict();

const returnItems = z
  .object({
    issue_id: id,
    items: z
      .array(
        z.object({
          quantity: z.number().int().min(1).max(1000),
          outcome: z.enum(['GOOD', 'DAMAGED', 'DESTROYED']),
          fine_amount: money.optional(),
          remarks: trimmed(1, 500).optional(),
        }).strict()
          .refine((i) => !(i.outcome === 'GOOD' && i.fine_amount !== undefined), { message: 'No fine for items returned in good condition', path: ['fine_amount'] }),
      )
      .min(1)
      .max(3),
  })
  .strict();

const FINE_STATUS = z.enum(['UNPAID', 'PAID', 'WAIVED']);
const listFines = z.object({ status: FINE_STATUS.optional(), user_id: id.optional(), ...paginationFields }).strict();
const myFines = z.object({ status: FINE_STATUS.optional() }).strict();
const settleFine = z.object({ status: z.enum(['PAID', 'WAIVED']), remarks: trimmed(1, 500).optional() }).strict();

module.exports = {
  listEquipment, createEquipment, updateEquipment, adjustStock, createRequest, listRequests, myRequests,
  issue, listIssues, myIssues, markLost, returnItems, listFines, myFines, settleFine,
};
