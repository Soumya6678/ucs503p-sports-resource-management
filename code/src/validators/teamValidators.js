'use strict';

const { z, trimmed, id, STUDENT_YEARS } = require('./common');
const { paginationFields } = require('../utils/pagination');

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date');
const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm (24-hour)');
const DATETIME = z.iso.datetime({ offset: true, message: 'Use an ISO-8601 date-time, e.g. 2026-12-05T18:00:00+05:30' });
const GENDERS = z.array(z.enum(['MALE', 'FEMALE', 'OTHER'])).min(1).max(3);
const YEARS = z
  .array(z.number().int().refine((v) => STUDENT_YEARS.includes(v), 'Year must be 1–4, 6 (M.Tech) or 7 (PhD)'))
  .min(1)
  .max(STUDENT_YEARS.length);

const teamIdParam = z.object({ id }).strict();
const memberParams = z.object({ id, studentId: id }).strict();

const createTeam = z
  .object({
    name: trimmed(2, 100),
    sport_id: id,
    description: trimmed(1, 2000).optional(),
    max_members: z.number().int().min(1).max(500).optional(),
  })
  .strict();

const updateTeam = z
  .object({
    name: trimmed(2, 100).optional(),
    description: trimmed(1, 2000).nullable().optional(),
    max_members: z.number().int().min(1).max(500).nullable().optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

const listTeams = z
  .object({
    sport_id: id.optional(),
    coach_id: id.optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
    ...paginationFields,
  })
  .strict();

const reassignCoach = z.object({ coach_id: id }).strict();
const membersQuery = z.object({ include_past: z.enum(['true', 'false']).transform((x) => x === 'true').optional() }).strict();
const invite = z.object({ student_id: id }).strict();
const respond = z.object({ response: z.enum(['ACCEPT', 'DECLINE']) }).strict();
const invitationList = z.object({ status: z.enum(['PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED']).optional() }).strict();

const eventFields = {
  title: trimmed(3, 150),
  venue: trimmed(2, 150),
  event_date: DATE,
  start_time: TIME,
  description: trimmed(1, 2000),
  registration_deadline: DATETIME,
  eligible_genders: GENDERS.nullable(),
  eligible_years: YEARS.nullable(),
  exclude_current_members: z.boolean(),
};

const createEvent = z
  .object({
    team_id: id,
    title: eventFields.title,
    venue: eventFields.venue,
    event_date: eventFields.event_date,
    start_time: eventFields.start_time,
    description: eventFields.description.optional(),
    registration_deadline: eventFields.registration_deadline,
    eligible_genders: eventFields.eligible_genders.optional(),
    eligible_years: eventFields.eligible_years.optional(),
    exclude_current_members: eventFields.exclude_current_members.default(true),
    publish: z.boolean().default(true),
  })
  .strict();

const updateEvent = z
  .object(Object.fromEntries(Object.entries(eventFields).map(([k, s]) => [k, s.optional()])))
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

const eventStatus = z.object({ action: z.enum(['OPEN', 'CLOSE', 'FINALIZE', 'CANCEL']) }).strict();

const listEvents = z
  .object({
    team_id: id.optional(),
    sport_id: id.optional(),
    status: z.enum(['DRAFT', 'OPEN', 'CLOSED', 'FINALIZED', 'CANCELLED']).optional(),
    ...paginationFields,
  })
  .strict();

const applicantsQuery = z.object({ status: z.enum(['APPLIED', 'WITHDRAWN', 'SELECTED', 'REJECTED']).optional() }).strict();

const decision = z
  .object({
    decision: z.enum(['SELECT', 'REJECT']),
    remarks: trimmed(1, 1000).optional(),
  })
  .strict();

module.exports = {
  DATE, TIME, DATETIME,
  teamIdParam, memberParams, createTeam, updateTeam, listTeams, reassignCoach, membersQuery, invite, respond, invitationList,
  createEvent, updateEvent, eventStatus, listEvents, applicantsQuery, decision,
};
