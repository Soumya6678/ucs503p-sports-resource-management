'use strict';

async function insert(db, { userId, tokenHash, sessionId, expiresAt, userAgent, ipAddress }) {
  const { rows } = await db.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, session_id, expires_at, user_agent, ip_address)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING token_id`,
    [userId, tokenHash, sessionId, expiresAt, userAgent, ipAddress],
  );
  return rows[0].token_id;
}

/** Locks the row so two parallel refreshes with the same token cannot both succeed. */
async function findByHashForUpdate(db, tokenHash) {
  const { rows } = await db.query(
    `SELECT token_id, user_id, session_id, expires_at, revoked_at, replaced_by
     FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
    [tokenHash],
  );
  return rows[0] || null;
}

async function markRotated(db, tokenId, replacedBy) {
  await db.query('UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE token_id = $1', [tokenId, replacedBy]);
}

async function revokeSession(db, sessionId) {
  await db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE session_id = $1 AND revoked_at IS NULL', [sessionId]);
}

async function revokeAllForUser(db, userId) {
  await db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
}

/** A session is live while it holds at least one unrevoked, unexpired refresh token. */
async function isSessionActive(db, sessionId, userId) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM refresh_tokens
     WHERE session_id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now() LIMIT 1`,
    [sessionId, userId],
  );
  return rowCount > 0;
}

module.exports = { insert, findByHashForUpdate, markRotated, revokeSession, revokeAllForUser, isSessionActive };
