'use strict';

/** Returns the subset of `ids` that are existing, active sports. */
async function findActiveIds(db, ids) {
  const { rows } = await db.query(
    'SELECT sport_id FROM sports WHERE sport_id = ANY($1::int[]) AND is_active',
    [ids],
  );
  return rows.map((r) => r.sport_id);
}

module.exports = { findActiveIds };
