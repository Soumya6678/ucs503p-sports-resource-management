'use strict';

// Time-based state changes. Each function is idempotent and notifies the people affected.
// They run (a) on demand whenever the related records are read or changed, so the API is
// always consistent, and (b) from the scheduled jobs, so notifications go out even when
// nobody opens the app.

const db = require('../config/db');
const equipmentRepo = require('../repositories/equipmentRepository');
const teamRepo = require('../repositories/teamRepository');
const selectionRepo = require('../repositories/selectionRepository');
const { notify } = require('../notifications/notificationService');

/** Runs fn in the given client, or in a new transaction when none is given. */
const within = (client, fn) => (client ? fn(client) : db.withTransaction(fn));

async function expireEquipmentRequests(client) {
  return within(client, async (c) => {
    const rows = await equipmentRepo.expireRequests(c);
    for (const r of rows) {
      const { rows: [e] } = await c.query('SELECT name FROM equipment WHERE equipment_id = $1', [r.equipment_id]);
      await notify(c, {
        userIds: [r.user_id], title: 'Equipment request expired',
        message: `Your request for ${e.name} could not be issued in time and has expired. You can request it again.`,
        type: 'EQUIPMENT_REQUEST_EXPIRED', relatedEntity: 'equipment_request', relatedId: r.request_id,
      });
    }
    return rows.length;
  });
}

async function expireInvitations(client) {
  return within(client, async (c) => {
    const rows = await teamRepo.expireInvitations(c);
    for (const r of rows) {
      const team = await teamRepo.findById(c, r.team_id);
      await notify(c, {
        userIds: [r.student_id], title: 'Team invitation expired',
        message: `Your invitation to join ${team.name} expired because it was not answered in time.`,
        type: 'TEAM_INVITATION_EXPIRED', relatedEntity: 'team_invitation', relatedId: r.invitation_id,
      });
      await notify(c, {
        userIds: [team.coach_id], title: 'Team invitation expired',
        message: `An invitation to ${team.name} expired without an answer.`,
        type: 'TEAM_INVITATION_EXPIRED', relatedEntity: 'team', relatedId: r.team_id,
      });
    }
    return rows.length;
  });
}

async function closeDueAuditions(client) {
  return within(client, async (c) => {
    const rows = await selectionRepo.closeDueEvents(c);
    for (const r of rows) {
      const event = await selectionRepo.findById(c, r.event_id);
      await notify(c, {
        userIds: [event.coach_id], title: 'Audition registration closed',
        message: `Registration for ${event.title} (${event.team_name}) has closed with ${event.applicant_count} applicant(s). You can now select players.`,
        type: 'AUDITION_REGISTRATION_CLOSED', relatedEntity: 'selection_event', relatedId: r.event_id,
      });
    }
    return rows.length;
  });
}

/** Marks past-due issues OVERDUE and sends the first overdue notice. */
async function markOverdueIssues(client) {
  return within(client, async (c) => {
    const rows = await equipmentRepo.markOverdue(c);
    for (const r of rows) await sendOverdueNotice(c, r.issue_id);
    return rows.length;
  });
}

async function sendOverdueNotice(c, issueId) {
  const issue = await equipmentRepo.findIssue(c, issueId);
  await notify(c, {
    userIds: [issue.user_id], title: 'Equipment overdue',
    message: `${issue.outstanding_quantity} × ${issue.equipment_name} was due on `
      + `${new Date(issue.due_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}. `
      + 'Please return it to the sports office. You cannot request new equipment until it is returned.',
    type: 'EQUIPMENT_OVERDUE', relatedEntity: 'equipment_issue', relatedId: issueId,
  });
  await c.query('UPDATE equipment_issues SET last_overdue_notice = now() WHERE issue_id = $1', [issueId]);
}

/** Daily reminder for items that are still overdue (at most one notice per ~day per issue). */
async function sendOverdueReminders() {
  return db.withTransaction(async (c) => {
    await markOverdueIssues(c);
    const { rows } = await c.query(
      `SELECT issue_id FROM equipment_issues
       WHERE status = 'OVERDUE' AND (last_overdue_notice IS NULL OR last_overdue_notice < now() - interval '20 hours')`,
    );
    for (const r of rows) await sendOverdueNotice(c, r.issue_id);
    return rows.length;
  });
}

/** CONFIRMED bookings that ended more than a day ago become COMPLETED (no-shows can be marked until then). */
async function completePastBookings() {
  const { rowCount } = await db.query(
    `UPDATE bookings SET status = 'COMPLETED' WHERE status = 'CONFIRMED' AND ends_at < now() - interval '1 day'`,
  );
  return rowCount;
}

module.exports = {
  expireEquipmentRequests, expireInvitations, closeDueAuditions, markOverdueIssues,
  sendOverdueReminders, completePastBookings,
};
