'use strict';

// Validators for maintenance, feedback, notifications, reports and audit logs.

const { z, trimmed, id } = require('./common');
const { paginationFields } = require('../utils/pagination');
const { DATE } = require('./teamValidators');

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const M_STATUS = z.enum(['REPORTED', 'ASSIGNED', 'IN_PROGRESS', 'REPAIRED', 'IRREPARABLE', 'CLOSED']);

// ---------------------------------------------------------------- maintenance

const reportDamage = z
  .object({
    equipment_id: id.optional(),
    facility_id: id.optional(),
    quantity: z.number().int().min(1).max(1000).optional(),
    description: trimmed(5, 2000),
  })
  .strict()
  .refine((v) => Boolean(v.equipment_id) !== Boolean(v.facility_id), 'Give exactly one of equipment_id or facility_id')
  .refine((v) => !(v.facility_id && v.quantity), { message: 'quantity only applies to equipment', path: ['quantity'] });

const listMaintenance = z
  .object({
    status: M_STATUS.optional(),
    open_only: bool.optional(),
    equipment_id: id.optional(),
    facility_id: id.optional(),
    assigned_to: id.optional(),
    unassigned: bool.optional(),
    source: z.enum(['REPORT', 'RETURN_INSPECTION']).optional(),
    ...paginationFields,
  })
  .strict();

const assignedQuery = z
  .object({ status: M_STATUS.optional(), include_unassigned: bool.optional(), ...paginationFields })
  .strict();
const myReports = z.object({ status: M_STATUS.optional(), ...paginationFields }).strict();

const assign = z.object({ assigned_to: id }).strict();
const updateStatus = z
  .object({
    status: z.enum(['IN_PROGRESS', 'REPAIRED', 'IRREPARABLE']),
    remarks: trimmed(2, 2000).optional(),
  })
  .strict()
  .refine((v) => v.status === 'IN_PROGRESS' || v.remarks, { message: 'Add repair remarks when finishing a repair', path: ['remarks'] });
const close = z
  .object({ decision: z.enum(['ACCEPT', 'REOPEN']), remarks: trimmed(2, 2000).optional() })
  .strict()
  .refine((v) => v.decision === 'ACCEPT' || v.remarks, { message: 'Say why the repair is reopened', path: ['remarks'] });

// ---------------------------------------------------------------- feedback

const FB_TYPE = z.enum(['FEEDBACK', 'SUGGESTION', 'COMPLAINT']);
const FB_STATUS = z.enum(['OPEN', 'IN_REVIEW', 'RESOLVED']);
const submitFeedback = z
  .object({
    feedback_type: FB_TYPE,
    subject: trimmed(3, 150),
    description: trimmed(5, 5000),
    rating: z.number().int().min(1).max(5).optional(),
  })
  .strict();
const listFeedback = z.object({ feedback_type: FB_TYPE.optional(), status: FB_STATUS.optional(), user_id: id.optional(), ...paginationFields }).strict();
const myFeedback = z.object({ status: FB_STATUS.optional(), ...paginationFields }).strict();
const respondFeedback = z
  .object({ status: FB_STATUS, response: trimmed(2, 5000).optional() })
  .strict()
  .refine((v) => v.status !== 'RESOLVED' || v.response, { message: 'Add a response when resolving', path: ['response'] });

// ---------------------------------------------------------------- notifications

const listNotifications = z.object({ unread_only: bool.optional(), ...paginationFields }).strict();
const sendNotification = z
  .object({
    title: trimmed(2, 150),
    message: trimmed(2, 2000),
    audience: z.discriminatedUnion('type', [
      z.object({ type: z.literal('USERS'), user_ids: z.array(id).min(1).max(500) }).strict(),
      z.object({ type: z.literal('ROLE'), role: z.enum(['STUDENT', 'COACH', 'SPORTS_OFFICER', 'MAINTENANCE_STAFF', 'ADMIN']) }).strict(),
      z.object({ type: z.literal('ALL') }).strict(),
      z.object({ type: z.literal('ALL_STUDENTS') }).strict(),
      z.object({ type: z.literal('TEAM'), team_id: id }).strict(),
      z.object({ type: z.literal('EVENT_APPLICANTS'), event_id: id }).strict(),
    ]),
  })
  .strict();

// ---------------------------------------------------------------- reports & audit

const reportRange = z
  .object({ from: DATE.optional(), to: DATE.optional() })
  .strict()
  .refine((v) => !(v.from && v.to) || v.from <= v.to, { message: '"from" must not be after "to"', path: ['from'] });

const auditQuery = z
  .object({
    actor_id: id.optional(),
    action: z.string().trim().min(2).max(60).optional(),
    entity_type: z.string().trim().min(2).max(40).optional(),
    entity_id: id.optional(),
    from: DATE.optional(),
    to: DATE.optional(),
    ...paginationFields,
  })
  .strict();

module.exports = {
  reportDamage, listMaintenance, assignedQuery, myReports, assign, updateStatus, close,
  submitFeedback, listFeedback, myFeedback, respondFeedback,
  listNotifications, sendNotification, reportRange, auditQuery,
};
