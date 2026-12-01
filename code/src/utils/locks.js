'use strict';

// Transaction-scoped advisory locks. They serialise operations that check a per-user
// limit before inserting (e.g. "one item per sport", "one booking per facility per day"),
// so two parallel requests from the same user cannot both pass the check.
// Released automatically at COMMIT/ROLLBACK.

const NAMESPACE = { EQUIPMENT_REQUEST: 1, BOOKING: 2, TEAM_MEMBERSHIP: 3 };

async function lockUser(client, namespace, userId) {
  await client.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [namespace, Number(userId)]);
}

module.exports = { NAMESPACE, lockUser };
