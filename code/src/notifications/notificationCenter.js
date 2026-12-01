'use strict';

// HTTP-facing notification features: inbox, read status, sending announcements,
// and dispatching push deliveries through the configured provider.

const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { can } = require('../middleware/auth');
const { pageParams, pageMeta } = require('../utils/pagination');
const audit = require('../services/auditService');
const { notify } = require('./notificationService');
const { getPushProvider } = require('./pushProvider');

// ---------------------------------------------------------------- inbox

async function inbox(user, query) {
  const { limit, offset } = pageParams(query);
  const filter = query.unread_only ? 'AND NOT nr.is_read' : '';
  const { rows: [counts] } = await db.query(
    `SELECT count(*) AS total, count(*) FILTER (WHERE NOT is_read) AS unread FROM notification_recipients WHERE user_id = $1`,
    [user.user_id],
  );
  const { rows } = await db.query(
    `SELECT n.notification_id, n.title, n.message, n.notification_type, n.related_entity, n.related_id,
            n.created_by, u.name AS created_by_name, n.created_at, nr.is_read, nr.read_at
     FROM notification_recipients nr JOIN notifications n USING (notification_id)
     LEFT JOIN users u ON u.user_id = n.created_by
     WHERE nr.user_id = $1 ${filter}
     ORDER BY n.created_at DESC, n.notification_id DESC LIMIT $2 OFFSET $3`,
    [user.user_id, limit, offset],
  );
  const total = query.unread_only ? counts.unread : counts.total;
  return { items: rows, meta: { ...pageMeta(query, total), unread_count: counts.unread } };
}

async function markRead(user, notificationId) {
  const { rows } = await db.query(
    `UPDATE notification_recipients SET is_read = true, read_at = COALESCE(read_at, now())
     WHERE notification_id = $1 AND user_id = $2 RETURNING is_read, read_at`,
    [notificationId, user.user_id],
  );
  // Someone else's notification looks exactly like a missing one.
  if (!rows.length) throw ApiError.notFound('NOTIFICATION_NOT_FOUND', 'Notification not found');
  return { notification_id: notificationId, ...rows[0] };
}

async function markAllRead(user) {
  const { rowCount } = await db.query(
    'UPDATE notification_recipients SET is_read = true, read_at = now() WHERE user_id = $1 AND NOT is_read', [user.user_id],
  );
  return { marked_read: rowCount };
}

// ---------------------------------------------------------------- sending

const ACTIVE_STUDENTS = `SELECT u.user_id FROM users u JOIN roles r USING (role_id) WHERE r.code = 'STUDENT' AND u.account_status = 'ACTIVE'`;

/**
 * Resolves an audience to user ids, enforcing who may address whom:
 *   Coach (notification.send_coach): all students, their own team, applicants of their own
 *     auditions, or specific students.
 *   Sports Officer / Admin (notification.send_any): anyone, any role, everyone, any team or audition.
 */
async function resolveAudience(client, user, audience) {
  const any = can(user, 'notification.send_any');
  switch (audience.type) {
    case 'ALL': {
      if (!any) throw ApiError.forbidden('AUDIENCE_NOT_ALLOWED', 'Coaches can only message students');
      const { rows } = await client.query(`SELECT user_id FROM users WHERE account_status = 'ACTIVE'`);
      return { ids: rows.map((r) => r.user_id), ref: null };
    }
    case 'ROLE': {
      if (!any) throw ApiError.forbidden('AUDIENCE_NOT_ALLOWED', 'Coaches can only message students');
      const { rows } = await client.query(
        `SELECT u.user_id FROM users u JOIN roles r USING (role_id) WHERE r.code = $1 AND u.account_status = 'ACTIVE'`, [audience.role],
      );
      return { ids: rows.map((r) => r.user_id), ref: audience.role };
    }
    case 'ALL_STUDENTS': {
      const { rows } = await client.query(ACTIVE_STUDENTS);
      return { ids: rows.map((r) => r.user_id), ref: null };
    }
    case 'TEAM': {
      const { rows: [team] } = await client.query('SELECT team_id, coach_id FROM teams WHERE team_id = $1', [audience.team_id]);
      if (!team) throw ApiError.notFound('TEAM_NOT_FOUND', 'Team not found');
      if (!any && team.coach_id !== user.user_id) throw ApiError.forbidden('NOT_YOUR_TEAM', 'You do not manage this team');
      const { rows } = await client.query(`SELECT student_id AS user_id FROM team_members WHERE team_id = $1 AND status = 'ACTIVE'`, [team.team_id]);
      return { ids: rows.map((r) => r.user_id), ref: String(team.team_id) };
    }
    case 'EVENT_APPLICANTS': {
      const { rows: [ev] } = await client.query(
        'SELECT e.event_id, t.coach_id FROM selection_events e JOIN teams t USING (team_id) WHERE e.event_id = $1', [audience.event_id],
      );
      if (!ev) throw ApiError.notFound('EVENT_NOT_FOUND', 'Audition not found');
      if (!any && ev.coach_id !== user.user_id) throw ApiError.forbidden('NOT_YOUR_TEAM', 'You do not manage this team');
      const { rows } = await client.query(
        `SELECT student_id AS user_id FROM team_applications WHERE event_id = $1 AND status <> 'WITHDRAWN'`, [ev.event_id],
      );
      return { ids: rows.map((r) => r.user_id), ref: String(ev.event_id) };
    }
    case 'USERS': {
      const sql = any
        ? `SELECT user_id FROM users WHERE user_id = ANY($1::bigint[]) AND account_status = 'ACTIVE'`
        : `${ACTIVE_STUDENTS} AND u.user_id = ANY($1::bigint[])`;
      const { rows } = await client.query(sql, [audience.user_ids]);
      const found = rows.map((r) => r.user_id);
      const missing = audience.user_ids.filter((x) => !found.includes(x));
      if (missing.length) {
        throw ApiError.badRequest('INVALID_RECIPIENTS', any ? 'Some recipients are not active users' : 'Coaches can only message active students', { user_ids: missing });
      }
      return { ids: found, ref: null };
    }
    default:
      throw ApiError.badRequest('VALIDATION_ERROR', 'Unknown audience');
  }
}

async function send(user, { title, message, audience }, meta = {}) {
  const result = await db.withTransaction(async (client) => {
    const { ids, ref } = await resolveAudience(client, user, audience);
    const recipients = ids.filter((x) => x !== user.user_id);
    if (!recipients.length) throw ApiError.unprocessable('NO_RECIPIENTS', 'This audience has no active recipients');
    const notificationId = await notify(client, {
      userIds: recipients, title, message,
      type: user.role === 'COACH' ? 'COACH_ANNOUNCEMENT' : 'SYSTEM_ANNOUNCEMENT',
      audienceType: audience.type, audienceRef: ref, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'NOTIFICATION_SENT', entityType: 'notification', entityId: notificationId,
      metadata: { audience, recipients: recipients.length },
    });
    return { notificationId, recipients: recipients.length };
  });
  const push = await dispatchPush({ notificationId: result.notificationId });
  return { notification_id: result.notificationId, recipients: result.recipients, push };
}

// ---------------------------------------------------------------- push

/**
 * Sends push messages for recipients not yet attempted, through the configured provider.
 * Rows are marked SENT or FAILED only as the provider reports; anything the provider did not
 * report stays NOT_SENT (it is never claimed as delivered). push_attempted_at prevents retries.
 */
async function dispatchPush({ notificationId = null, batch = 500 } = {}) {
  const { rows } = await db.query(
    `SELECT nr.notification_id, nr.user_id, n.title, n.message, n.notification_type, n.related_entity, n.related_id
     FROM notification_recipients nr JOIN notifications n USING (notification_id)
     WHERE nr.push_attempted_at IS NULL AND ($1::bigint IS NULL OR nr.notification_id = $1)
     ORDER BY nr.notification_id LIMIT $2`,
    [notificationId, batch],
  );
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.notification_id)) groups.set(r.notification_id, { ...r, userIds: [] });
    groups.get(r.notification_id).userIds.push(r.user_id);
  }
  const totals = { attempted: rows.length, sent: 0, failed: 0, not_sent: 0 };
  for (const g of groups.values()) {
    let outcome = { sent: [], failed: [] };
    try {
      outcome = await getPushProvider().send({
        userIds: g.userIds, title: g.title, message: g.message,
        data: { notification_id: g.notification_id, type: g.notification_type, related_entity: g.related_entity, related_id: g.related_id },
      });
    } catch (err) {
      outcome = { sent: [], failed: g.userIds };
    }
    await db.query(
      `UPDATE notification_recipients SET push_attempted_at = now(),
              push_status = CASE WHEN user_id = ANY($2::bigint[]) THEN 'SENT'
                                 WHEN user_id = ANY($3::bigint[]) THEN 'FAILED' ELSE push_status END
       WHERE notification_id = $1 AND user_id = ANY($4::bigint[])`,
      [g.notification_id, outcome.sent, outcome.failed, g.userIds],
    );
    totals.sent += outcome.sent.length;
    totals.failed += outcome.failed.length;
  }
  totals.not_sent = totals.attempted - totals.sent - totals.failed;
  return totals;
}

module.exports = { inbox, markRead, markAllRead, send, dispatchPush, resolveAudience };
