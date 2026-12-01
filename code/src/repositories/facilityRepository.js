'use strict';

// SQL for facilities, facility blocks and bookings.
const { buildWhere } = require('./equipmentRepository');

// ---------------------------------------------------------------- facilities

const FAC_COLUMNS = `
  f.facility_id, f.name, f.sport_id, s.name AS sport_name, f.location, f.description, f.capacity, f.status,
  f.created_at, f.updated_at,
  EXISTS (SELECT 1 FROM facility_blocks b WHERE b.facility_id = f.facility_id AND b.lifted_at IS NULL
          AND b.starts_at <= now() AND (b.ends_at IS NULL OR b.ends_at > now())) AS is_blocked_now`;
const FAC_FROM = 'FROM facilities f LEFT JOIN sports s ON s.sport_id = f.sport_id';

async function list(db, f) {
  const { where, params } = buildWhere([
    ['f.sport_id = ?', f.sport_id],
    ['f.status = ?', f.status],
    ['(f.name ILIKE ? OR f.location ILIKE ?)', f.search ? `%${f.search}%` : undefined],
  ]);
  const total = (await db.query(`SELECT count(*) AS n ${FAC_FROM} ${where}`, params)).rows[0].n;
  const { rows } = await db.query(
    `SELECT ${FAC_COLUMNS} ${FAC_FROM} ${where} ORDER BY f.name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows, total };
}

async function findById(db, id) {
  const { rows } = await db.query(`SELECT ${FAC_COLUMNS} ${FAC_FROM} WHERE f.facility_id = $1`, [id]);
  return rows[0] || null;
}

/** FOR SHARE when booking (bookings may proceed in parallel), FOR UPDATE when blocking (waits for them). */
async function lock(db, id, mode) {
  const { rowCount } = await db.query(`SELECT 1 FROM facilities WHERE facility_id = $1 FOR ${mode}`, [id]);
  return rowCount > 0;
}

async function nameTaken(db, name, exceptId = null) {
  const { rowCount } = await db.query(
    'SELECT 1 FROM facilities WHERE lower(name) = lower($1) AND facility_id IS DISTINCT FROM $2', [name, exceptId],
  );
  return rowCount > 0;
}

async function insert(db, f, createdBy) {
  const { rows } = await db.query(
    `INSERT INTO facilities (name, sport_id, location, description, capacity, created_by)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING facility_id`,
    [f.name, f.sport_id ?? null, f.location, f.description ?? null, f.capacity ?? null, createdBy],
  );
  return rows[0].facility_id;
}

const UPDATABLE = ['name', 'sport_id', 'location', 'description', 'capacity', 'status'];
async function update(db, id, fields) {
  const sets = [];
  const params = [id];
  for (const col of UPDATABLE) {
    if (fields[col] === undefined) continue;
    params.push(fields[col]);
    sets.push(`${col} = $${params.length}`);
  }
  if (sets.length) await db.query(`UPDATE facilities SET ${sets.join(', ')} WHERE facility_id = $1`, params);
}

// ---------------------------------------------------------------- blocks

const BLOCK_COLUMNS = `
  b.block_id, b.facility_id, b.starts_at, b.ends_at, b.reason, b.created_by, u.name AS created_by_name,
  b.lifted_at, b.lifted_by, b.created_at,
  (b.lifted_at IS NULL AND (b.ends_at IS NULL OR b.ends_at > now())) AS is_active`;

async function insertBlock(db, { facilityId, startsAt, endsAt, reason, createdBy }) {
  const { rows } = await db.query(
    `INSERT INTO facility_blocks (facility_id, starts_at, ends_at, reason, created_by)
     VALUES ($1, COALESCE($2::timestamptz, now()), $3, $4, $5) RETURNING block_id, starts_at, ends_at`,
    [facilityId, startsAt ?? null, endsAt ?? null, reason, createdBy],
  );
  return rows[0];
}

async function findBlock(db, blockId, { lock: doLock = false } = {}) {
  const { rows } = await db.query(
    `SELECT ${BLOCK_COLUMNS} FROM facility_blocks b JOIN users u ON u.user_id = b.created_by
     WHERE b.block_id = $1 ${doLock ? 'FOR UPDATE OF b' : ''}`,
    [blockId],
  );
  return rows[0] || null;
}

async function listBlocks(db, facilityId, { includeLifted }) {
  const { rows } = await db.query(
    `SELECT ${BLOCK_COLUMNS} FROM facility_blocks b JOIN users u ON u.user_id = b.created_by
     WHERE b.facility_id = $1 AND ($2 OR (b.lifted_at IS NULL AND (b.ends_at IS NULL OR b.ends_at > now())))
     ORDER BY b.starts_at DESC`,
    [facilityId, includeLifted],
  );
  return rows;
}

async function liftBlock(db, blockId, userId) {
  await db.query('UPDATE facility_blocks SET lifted_at = now(), lifted_by = $2 WHERE block_id = $1', [blockId, userId]);
}

/** An unlifted block overlapping [start, end)? */
async function blockOverlapping(db, facilityId, start, end) {
  const { rows } = await db.query(
    `SELECT block_id, reason, starts_at, ends_at FROM facility_blocks
     WHERE facility_id = $1 AND lifted_at IS NULL
       AND tstzrange(starts_at, ends_at, '[)') && tstzrange($2::timestamptz, $3::timestamptz, '[)')
     LIMIT 1`,
    [facilityId, start, end],
  );
  return rows[0] || null;
}

// ---------------------------------------------------------------- bookings

const BOOKING_COLUMNS = `
  bk.booking_id, bk.user_id, u.name AS user_name, r.code AS user_role, bk.facility_id, f.name AS facility_name,
  f.location AS facility_location, bk.team_id, t.name AS team_name,
  to_char(bk.starts_at, 'YYYY-MM-DD') AS date, to_char(bk.starts_at, 'HH24:MI') AS start_time,
  to_char(bk.ends_at, 'HH24:MI') AS end_time, bk.starts_at, bk.ends_at, bk.purpose, bk.status,
  bk.cancelled_by, bk.cancel_reason, bk.cancelled_at, bk.created_at`;
const BOOKING_FROM = `
  FROM bookings bk JOIN users u ON u.user_id = bk.user_id JOIN roles r ON r.role_id = u.role_id
  JOIN facilities f ON f.facility_id = bk.facility_id LEFT JOIN teams t ON t.team_id = bk.team_id`;

/** Converts a local date + time to an instant (business time zone is the session time zone). */
async function toInstant(db, date, time) {
  const { rows } = await db.query('SELECT ($1::date + $2::time)::timestamptz AS at', [date, time]);
  return rows[0].at;
}

async function insertBooking(db, b) {
  const { rows } = await db.query(
    `INSERT INTO bookings (user_id, facility_id, team_id, starts_at, ends_at, purpose)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING booking_id`,
    [b.userId, b.facilityId, b.teamId ?? null, b.startsAt, b.endsAt, b.purpose ?? null],
  );
  return rows[0].booking_id;
}

async function findBooking(db, id, { lock: doLock = false } = {}) {
  if (doLock) await db.query('SELECT 1 FROM bookings WHERE booking_id = $1 FOR UPDATE', [id]);
  const { rows } = await db.query(`SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} WHERE bk.booking_id = $1`, [id]);
  return rows[0] || null;
}

async function listBookings(db, f) {
  const { where, params } = buildWhere([
    ['bk.facility_id = ?', f.facility_id],
    ['bk.user_id = ?', f.user_id],
    ['bk.team_id = ?', f.team_id],
    ['bk.status = ?', f.status],
    ['bk.starts_at >= ?::date::timestamptz', f.date_from],
    ['bk.starts_at < (?::date + 1)::timestamptz', f.date_to],
    [`bk.ends_at > now() AND ?::boolean`, f.upcoming || undefined],
  ]);
  const total = (await db.query(`SELECT count(*) AS n ${BOOKING_FROM} ${where}`, params)).rows[0].n;
  const order = f.upcoming ? 'bk.starts_at ASC' : 'bk.starts_at DESC';
  const { rows } = await db.query(
    `SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} ${where} ORDER BY ${order}, bk.booking_id
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows, total };
}

/** Busy intervals on a local date, as minutes since local midnight (clamped to the day). */
async function busyIntervals(db, facilityId, date) {
  const { rows } = await db.query(
    `WITH day AS (SELECT $2::date::timestamptz AS s, ($2::date + 1)::timestamptz AS e)
     SELECT 'BOOKED' AS type, bk.booking_id AS ref_id, bk.user_id, bk.team_id,
            (EXTRACT(EPOCH FROM (GREATEST(bk.starts_at, day.s) - day.s)) / 60)::int AS start_min,
            (EXTRACT(EPOCH FROM (LEAST(bk.ends_at, day.e) - day.s)) / 60)::int AS end_min
     FROM bookings bk, day
     WHERE bk.facility_id = $1 AND bk.status = 'CONFIRMED' AND bk.starts_at < day.e AND bk.ends_at > day.s
     UNION ALL
     SELECT 'BLOCKED', b.block_id, NULL, NULL,
            (EXTRACT(EPOCH FROM (GREATEST(b.starts_at, day.s) - day.s)) / 60)::int,
            (EXTRACT(EPOCH FROM (LEAST(COALESCE(b.ends_at, 'infinity'), day.e) - day.s)) / 60)::int
     FROM facility_blocks b, day
     WHERE b.facility_id = $1 AND b.lifted_at IS NULL AND b.starts_at < day.e AND (b.ends_at IS NULL OR b.ends_at > day.s)
     ORDER BY start_min`,
    [facilityId, date],
  );
  return rows;
}

async function countUserBookingsOnDay(db, userId, facilityId, date) {
  const { rows } = await db.query(
    `SELECT count(*) AS n FROM bookings
     WHERE user_id = $1 AND facility_id = $2 AND status = 'CONFIRMED'
       AND starts_at >= $3::date::timestamptz AND starts_at < ($3::date + 1)::timestamptz`,
    [userId, facilityId, date],
  );
  return rows[0].n;
}

async function setBookingStatus(db, id, { status, cancelledBy = null, reason = null }) {
  await db.query(
    `UPDATE bookings SET status = $2::text, cancelled_by = $3, cancel_reason = $4,
            cancelled_at = CASE WHEN $2::text LIKE 'CANCELLED%' THEN now() ELSE cancelled_at END
     WHERE booking_id = $1`,
    [id, status, cancelledBy, reason],
  );
}

/** Cancels CONFIRMED bookings overlapping a window that have not ended yet. Returns them. */
async function cancelOverlapping(db, facilityId, start, end, { cancelledBy, reason }) {
  const { rows } = await db.query(
    `UPDATE bookings SET status = 'CANCELLED_BY_BLOCK', cancelled_by = $4, cancel_reason = $5, cancelled_at = now()
     WHERE facility_id = $1 AND status = 'CONFIRMED' AND ends_at > now()
       AND tstzrange(starts_at, ends_at, '[)') && tstzrange($2::timestamptz, $3::timestamptz, '[)')
     RETURNING booking_id, user_id, to_char(starts_at, 'YYYY-MM-DD HH24:MI') AS starts_local`,
    [facilityId, start, end, cancelledBy, reason],
  );
  return rows;
}

async function countNoShows(db, userId, windowDays) {
  const { rows } = await db.query(
    `SELECT count(*) AS n FROM bookings WHERE user_id = $1 AND status = 'NO_SHOW'
     AND starts_at > now() - make_interval(days => $2)`,
    [userId, windowDays],
  );
  return rows[0].n;
}

async function banUser(db, userId, days) {
  const { rows } = await db.query(
    `UPDATE users SET booking_banned_until = GREATEST(COALESCE(booking_banned_until, now()), now() + make_interval(days => $2))
     WHERE user_id = $1 RETURNING booking_banned_until`,
    [userId, days],
  );
  return rows[0].booking_banned_until;
}

async function bannedUntil(db, userId) {
  const { rows } = await db.query('SELECT booking_banned_until FROM users WHERE user_id = $1 AND booking_banned_until > now()', [userId]);
  return rows[0] ? rows[0].booking_banned_until : null;
}

module.exports = {
  list, findById, lock, nameTaken, insert, update,
  insertBlock, findBlock, listBlocks, liftBlock, blockOverlapping,
  toInstant, insertBooking, findBooking, listBookings, busyIntervals, countUserBookingsOnDay, setBookingStatus,
  cancelOverlapping, countNoShows, banUser, bannedUntil,
};
