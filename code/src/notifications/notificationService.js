'use strict';

// Core of the notification module: stores an in-app notification and its recipients.
// Call `notify` inside the same transaction as the business change it describes.
// (The HTTP endpoints for reading / sending notifications are built in Phase 5.)

/**
 * @param {object} db  pool or transaction client
 * @param {object} n
 *   userIds        recipients (duplicates and empty lists are handled)
 *   title, message
 *   type           e.g. 'BOOKING_CONFIRMED'
 *   audienceType   'USER' | 'USERS' | 'ROLE' | 'ALL' | 'ALL_STUDENTS' | 'TEAM' | 'EVENT_APPLICANTS'
 *   audienceRef    optional reference (role code, team id, event id)
 *   relatedEntity, relatedId  optional link to the record the notification is about
 *   createdBy      user id, or null for system-generated
 * @returns notification_id, or null if there were no recipients
 */
async function notify(db, n) {
  const userIds = [...new Set((n.userIds || []).map(Number))];
  if (!userIds.length) return null;

  const audienceType = n.audienceType || (userIds.length === 1 ? 'USER' : 'USERS');
  const { rows } = await db.query(
    `INSERT INTO notifications (title, message, notification_type, audience_type, audience_ref,
                                related_entity, related_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING notification_id`,
    [n.title, n.message, n.type, audienceType, n.audienceRef ?? null, n.relatedEntity ?? null,
      n.relatedId ?? null, n.createdBy ?? null],
  );
  const notificationId = rows[0].notification_id;

  // Only active accounts receive notifications.
  await db.query(
    `INSERT INTO notification_recipients (notification_id, user_id)
     SELECT $1, user_id FROM users WHERE user_id = ANY($2::bigint[]) AND account_status <> 'DEACTIVATED'`,
    [notificationId, userIds],
  );
  return notificationId;
}

module.exports = { notify };
