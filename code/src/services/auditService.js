'use strict';

const auditRepo = require('../repositories/auditRepository');

/**
 * Records an important state change. Call it with the same transaction client
 * as the change itself so the audit entry and the change commit (or roll back) together.
 *
 * @param {object} db      pool or transaction client
 * @param {object} entry   { actor, action, entityType, entityId, before, after, metadata }
 *                         `actor` is req.user (or null for system jobs); `ip` optional
 */
async function log(db, { actor = null, ip = null, action, entityType, entityId, before, after, metadata }) {
  await auditRepo.insert(db, {
    actorId: actor ? actor.user_id : null,
    action,
    entityType,
    entityId,
    before,
    after,
    metadata,
    ipAddress: ip,
  });
}

module.exports = { log };
