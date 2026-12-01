'use strict';

// Auditions (selection events) and applications.
// Lifecycle: DRAFT → OPEN (students apply/withdraw) → CLOSED (at deadline; coach decides)
//            → FINALIZED (undecided applicants rejected, decisions locked). CANCELLED from any open state.

const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { can } = require('../middleware/auth');
const { pageParams, pageMeta } = require('../utils/pagination');
const selectionRepo = require('../repositories/selectionRepository');
const teamRepo = require('../repositories/teamRepository');
const teamService = require('./teamService');
const audit = require('./auditService');
const housekeeping = require('./housekeepingService');
const { notify } = require('../notifications/notificationService');

const fmt = (e) => `${e.event_date} at ${e.start_time}, ${e.venue}`;

async function loadEvent(client, eventId, { lock = false } = {}) {
  const event = await selectionRepo.findById(client, eventId, { lock });
  if (!event) throw ApiError.notFound('EVENT_NOT_FOUND', 'Audition not found');
  return event;
}

/** Coach who owns the event's team, or (for reads) an admin. */
function assertCoachOf(event, user, { allowOversight = false } = {}) {
  if (event.coach_id === user.user_id) return;
  if (allowOversight && can(user, 'team.view_all')) return;
  throw ApiError.forbidden('NOT_YOUR_TEAM', 'You do not manage this team');
}

/** Validates dates: event in the future, deadline in the future and not after the event start. */
async function checkSchedule(client, { event_date: date, start_time: time, registration_deadline: deadline }) {
  const start = await selectionRepo.toInstant(client, date, time);
  const now = new Date();
  if (start <= now) throw ApiError.badRequest('INVALID_SCHEDULE', 'The audition must be in the future');
  if (new Date(deadline) <= now) throw ApiError.badRequest('INVALID_SCHEDULE', 'The registration deadline must be in the future');
  if (new Date(deadline) > start) throw ApiError.badRequest('INVALID_SCHEDULE', 'The registration deadline must be before the audition starts');
}

async function announce(client, event, createdBy) {
  const ids = await selectionRepo.eligibleStudentIds(client, event.event_id);
  await notify(client, {
    userIds: ids, title: `Trials: ${event.team_name}`,
    message: `${event.title} — ${fmt(event)}. Register before ${new Date(event.registration_deadline).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}.`,
    type: 'AUDITION_ANNOUNCED', audienceType: 'ALL_STUDENTS', audienceRef: String(event.event_id),
    relatedEntity: 'selection_event', relatedId: event.event_id, createdBy,
  });
  return ids.length;
}

// ---------------------------------------------------------------- events

async function create(user, input, meta = {}) {
  const eventId = await db.withTransaction(async (client) => {
    const team = await teamService.loadTeam(client, input.team_id, user, 'manage', { lock: true });
    if (team.status !== 'ACTIVE') throw ApiError.unprocessable('TEAM_ARCHIVED', 'This team is archived');
    await checkSchedule(client, input);
    const id = await selectionRepo.insert(client, {
      ...input, status: input.publish ? 'OPEN' : 'DRAFT', created_by: user.user_id,
    });
    const event = await selectionRepo.findById(client, id);
    const notified = input.publish ? await announce(client, event, user.user_id) : 0;
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'AUDITION_CREATED', entityType: 'selection_event', entityId: id,
      after: { ...input }, metadata: { students_notified: notified },
    });
    return id;
  });
  return selectionRepo.findById(db, eventId);
}

async function list(user, query) {
  await housekeeping.closeDueAuditions();
  const scope = {};
  if (user.role === 'STUDENT') scope.studentId = user.user_id;
  else if (!can(user, 'team.view_all')) scope.coachId = user.user_id;
  const { rows, total } = await selectionRepo.list(db, {
    ...scope, teamId: query.team_id, sportId: query.sport_id, status: query.status, ...pageParams(query),
  });
  return { items: rows, meta: pageMeta(query, total) };
}

async function get(user, eventId) {
  await housekeeping.closeDueAuditions();
  const event = await loadEvent(db, eventId);
  if (user.role === 'STUDENT') {
    const application = await db.query(
      'SELECT application_id, status FROM team_applications WHERE event_id = $1 AND student_id = $2', [eventId, user.user_id],
    );
    if (event.status !== 'OPEN' && !application.rowCount) throw ApiError.notFound('EVENT_NOT_FOUND', 'Audition not found');
    const { applicant_count: _hidden, ...publicEvent } = event;
    return {
      ...publicEvent,
      my_application: application.rows[0] || null,
      eligible: await selectionRepo.isEligible(db, eventId, user.user_id),
    };
  }
  assertCoachOf(event, user, { allowOversight: true });
  return event;
}

async function update(user, eventId, input, meta = {}) {
  await db.withTransaction(async (client) => {
    await housekeeping.closeDueAuditions(client);
    const event = await loadEvent(client, eventId, { lock: true });
    assertCoachOf(event, user);
    if (!['DRAFT', 'OPEN'].includes(event.status)) {
      throw ApiError.unprocessable('EVENT_LOCKED', `An audition that is ${event.status.toLowerCase()} cannot be edited`);
    }
    const merged = {
      event_date: input.event_date ?? event.event_date,
      start_time: input.start_time ?? event.start_time,
      registration_deadline: input.registration_deadline ?? event.registration_deadline,
    };
    if (input.event_date || input.start_time || input.registration_deadline) await checkSchedule(client, merged);

    await selectionRepo.update(client, eventId, input);
    const scheduleChanged = ['event_date', 'start_time', 'venue'].some((k) => input[k] !== undefined && String(input[k]) !== String(event[k]));
    if (event.status === 'OPEN' && scheduleChanged) {
      const updated = await selectionRepo.findById(client, eventId);
      await notify(client, {
        userIds: await selectionRepo.activeApplicantIds(client, eventId),
        title: `Trials updated: ${event.team_name}`, message: `${updated.title} is now on ${fmt(updated)}.`,
        type: 'AUDITION_UPDATED', relatedEntity: 'selection_event', relatedId: eventId, createdBy: user.user_id,
      });
    }
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'AUDITION_UPDATED', entityType: 'selection_event', entityId: eventId,
      before: { venue: event.venue, event_date: event.event_date, start_time: event.start_time, registration_deadline: event.registration_deadline },
      after: input,
    });
  });
  return selectionRepo.findById(db, eventId);
}

const TRANSITIONS = {
  OPEN: { from: ['DRAFT'], to: 'OPEN' },
  CLOSE: { from: ['OPEN'], to: 'CLOSED' },
  FINALIZE: { from: ['CLOSED'], to: 'FINALIZED' },
  CANCEL: { from: ['DRAFT', 'OPEN', 'CLOSED'], to: 'CANCELLED' },
};

async function changeStatus(user, eventId, { action }, meta = {}) {
  const result = await db.withTransaction(async (client) => {
    await housekeeping.closeDueAuditions(client);
    const event = await loadEvent(client, eventId, { lock: true });
    assertCoachOf(event, user);
    const t = TRANSITIONS[action];
    if (!t.from.includes(event.status)) {
      throw ApiError.unprocessable('INVALID_TRANSITION', `Cannot ${action.toLowerCase()} an audition that is ${event.status.toLowerCase()}`);
    }
    const info = {};
    if (action === 'OPEN') {
      await checkSchedule(client, event);
      await selectionRepo.update(client, eventId, { status: 'OPEN', published_at: new Date() });
      info.students_notified = await announce(client, { ...event, status: 'OPEN' }, user.user_id);
    } else if (action === 'CLOSE') {
      await selectionRepo.update(client, eventId, { status: 'CLOSED', closed_at: new Date() });
    } else if (action === 'FINALIZE') {
      const rejected = await selectionRepo.rejectUndecided(client, eventId, user.user_id);
      await selectionRepo.update(client, eventId, { status: 'FINALIZED', finalized_at: new Date() });
      await notify(client, {
        userIds: rejected, title: `Trials result: ${event.team_name}`,
        message: `Thank you for trying out for ${event.team_name}. You were not selected this time.`,
        type: 'APPLICATION_REJECTED', relatedEntity: 'selection_event', relatedId: eventId, createdBy: user.user_id,
      });
      info.auto_rejected = rejected.length;
    } else {
      const applicants = await selectionRepo.activeApplicantIds(client, eventId);
      info.invitations_cancelled = (await selectionRepo.cancelPendingInvitationsOfEvent(client, eventId)).length;
      await selectionRepo.update(client, eventId, { status: 'CANCELLED' });
      await notify(client, {
        userIds: applicants, title: `Trials cancelled: ${event.team_name}`, message: `${event.title} (${fmt(event)}) has been cancelled.`,
        type: 'AUDITION_CANCELLED', relatedEntity: 'selection_event', relatedId: eventId, createdBy: user.user_id,
      });
    }
    await audit.log(client, {
      actor: user, ip: meta.ip, action: `AUDITION_${t.to}`, entityType: 'selection_event', entityId: eventId,
      before: { status: event.status }, after: { status: t.to }, metadata: info,
    });
    return info;
  });
  return { event: await selectionRepo.findById(db, eventId), ...result };
}

// ---------------------------------------------------------------- applications

async function apply(user, eventId, meta = {}) {
  await housekeeping.closeDueAuditions();
  const applicationId = await db.withTransaction(async (client) => {
    const event = await loadEvent(client, eventId, { lock: true });
    if (event.status !== 'OPEN') throw ApiError.unprocessable('EVENT_NOT_OPEN', 'Registration for this audition is closed');
    if (!(await selectionRepo.isEligible(client, eventId, user.user_id))) {
      throw ApiError.unprocessable('NOT_ELIGIBLE', 'You are not eligible for this audition (gender, year or existing membership)');
    }
    const existing = await selectionRepo.findStudentApplication(client, eventId, user.user_id);
    let id;
    if (existing && existing.status !== 'WITHDRAWN') {
      throw ApiError.conflict('ALREADY_APPLIED', 'You have already applied for this audition');
    } else if (existing) {
      id = existing.application_id; // re-applying after withdrawing
      await selectionRepo.setApplicationStatus(client, id, 'APPLIED');
    } else {
      id = await selectionRepo.insertApplication(client, eventId, user.user_id);
    }
    await notify(client, {
      userIds: [user.user_id], title: 'Application submitted',
      message: `You are registered for ${event.title} (${event.team_name}) on ${fmt(event)}.`,
      type: 'APPLICATION_SUBMITTED', relatedEntity: 'team_application', relatedId: id, createdBy: user.user_id,
    });
    await audit.log(client, { actor: user, ip: meta.ip, action: 'AUDITION_APPLIED', entityType: 'team_application', entityId: id, metadata: { event_id: eventId } });
    return id;
  });
  return selectionRepo.findApplication(db, applicationId);
}

async function withdraw(user, eventId, meta = {}) {
  await housekeeping.closeDueAuditions();
  const applicationId = await db.withTransaction(async (client) => {
    const event = await loadEvent(client, eventId, { lock: true });
    const existing = await selectionRepo.findStudentApplication(client, eventId, user.user_id);
    if (!existing || existing.status === 'WITHDRAWN') throw ApiError.notFound('APPLICATION_NOT_FOUND', 'You have not applied for this audition');
    if (event.status !== 'OPEN' || existing.status !== 'APPLIED') {
      throw ApiError.unprocessable('CANNOT_WITHDRAW', 'You can only withdraw while registration is open');
    }
    await selectionRepo.setApplicationStatus(client, existing.application_id, 'WITHDRAWN');
    await audit.log(client, { actor: user, ip: meta.ip, action: 'AUDITION_WITHDRAWN', entityType: 'team_application', entityId: existing.application_id });
    return existing.application_id;
  });
  return selectionRepo.findApplication(db, applicationId);
}

async function applicants(user, eventId, { status }) {
  await housekeeping.closeDueAuditions();
  const event = await loadEvent(db, eventId);
  assertCoachOf(event, user, { allowOversight: true });
  const { rows, counts } = await selectionRepo.applicants(db, eventId, status);
  const total = Object.entries(counts).filter(([s]) => s !== 'WITHDRAWN').reduce((n, [, c]) => n + c, 0);
  return { event_id: eventId, event_status: event.status, total_applicants: total, counts, applicants: rows };
}

async function myApplications(user) {
  await housekeeping.closeDueAuditions();
  return selectionRepo.applicationsOfStudent(db, user.user_id);
}

/**
 * Coach selects or rejects an applicant. Allowed once registration has closed and until finalized.
 * Selecting sends a team invitation; membership is created when the student accepts.
 */
async function decide(user, applicationId, { decision, remarks }, meta = {}) {
  await housekeeping.closeDueAuditions();
  await db.withTransaction(async (client) => {
    const app = await selectionRepo.findApplication(client, applicationId, { lock: true });
    if (!app) throw ApiError.notFound('APPLICATION_NOT_FOUND', 'Application not found');
    const event = await loadEvent(client, app.event_id, { lock: true });
    assertCoachOf(event, user);
    if (event.status === 'OPEN' || event.status === 'DRAFT') {
      throw ApiError.unprocessable('EVENT_STILL_OPEN', 'Close registration before making selection decisions');
    }
    if (event.status !== 'CLOSED') {
      throw ApiError.unprocessable('EVENT_LOCKED', `Decisions are locked: the audition is ${event.status.toLowerCase()}`);
    }
    if (app.status === 'WITHDRAWN') throw ApiError.unprocessable('APPLICATION_WITHDRAWN', 'The student withdrew this application');

    const target = decision === 'SELECT' ? 'SELECTED' : 'REJECTED';
    if (app.status === target) throw ApiError.unprocessable('NO_CHANGE', `Application is already ${target.toLowerCase()}`);

    const team = await teamRepo.findById(client, event.team_id, { lock: true });
    if (decision === 'SELECT') {
      await teamService.createInvitation(client, {
        team, studentId: app.student_id, applicationId, invitedBy: user.user_id, source: 'AUDITION',
      });
    } else {
      // Changing a selection to a rejection withdraws the invitation (if not yet accepted).
      if (app.invitation_status === 'ACCEPTED') {
        throw ApiError.unprocessable('ALREADY_JOINED', 'The student already joined the team; remove them from the team instead');
      }
      await client.query(
        `UPDATE team_invitations SET status = 'CANCELLED' WHERE application_id = $1 AND status = 'PENDING'`, [applicationId],
      );
      await notify(client, {
        userIds: [app.student_id], title: `Trials result: ${team.name}`,
        message: `Thank you for trying out for ${team.name}. You were not selected this time.`,
        type: 'APPLICATION_REJECTED', relatedEntity: 'team_application', relatedId: applicationId, createdBy: user.user_id,
      });
    }
    await selectionRepo.setApplicationStatus(client, applicationId, target, { decidedBy: user.user_id, remarks });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: `APPLICATION_${target}`, entityType: 'team_application', entityId: applicationId,
      before: { status: app.status }, after: { status: target, remarks }, metadata: { event_id: app.event_id, student_id: app.student_id },
    });
  });
  return selectionRepo.findApplication(db, applicationId);
}

module.exports = { create, list, get, update, changeStatus, apply, withdraw, applicants, myApplications, decide };
