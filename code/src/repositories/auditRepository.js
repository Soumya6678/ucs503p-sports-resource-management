'use strict';

async function insert(db, { actorId, action, entityType, entityId, before, after, metadata, ipAddress }) {
  await db.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data, metadata, ip_address)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      actorId ?? null,
      action,
      entityType,
      entityId ?? null,
      before === undefined ? null : JSON.stringify(before),
      after === undefined ? null : JSON.stringify(after),
      metadata === undefined ? null : JSON.stringify(metadata),
      ipAddress ?? null,
    ],
  );
}

module.exports = { insert };
