'use strict';

const { buildWhere } = require('./equipmentRepository');

const COLUMNS = `
  fb.feedback_id, fb.user_id, u.name AS user_name, r.code AS user_role, fb.feedback_type, fb.subject, fb.description,
  fb.rating, fb.status, fb.response, fb.responded_by, rb.name AS responded_by_name, fb.responded_at,
  fb.created_at, fb.updated_at`;
const FROM = `
  FROM feedback fb JOIN users u ON u.user_id = fb.user_id JOIN roles r ON r.role_id = u.role_id
  LEFT JOIN users rb ON rb.user_id = fb.responded_by`;

async function insert(db, { userId, feedbackType, subject, description, rating }) {
  const { rows } = await db.query(
    `INSERT INTO feedback (user_id, feedback_type, subject, description, rating) VALUES ($1,$2,$3,$4,$5) RETURNING feedback_id`,
    [userId, feedbackType, subject, description, rating ?? null],
  );
  return rows[0].feedback_id;
}

async function findById(db, id, { lock = false } = {}) {
  if (lock) await db.query('SELECT 1 FROM feedback WHERE feedback_id = $1 FOR UPDATE', [id]);
  const { rows } = await db.query(`SELECT ${COLUMNS} ${FROM} WHERE fb.feedback_id = $1`, [id]);
  return rows[0] || null;
}

async function list(db, f) {
  const { where, params } = buildWhere([
    ['fb.feedback_type = ?', f.feedback_type],
    ['fb.status = ?', f.status],
    ['fb.user_id = ?', f.user_id],
  ]);
  const total = (await db.query(`SELECT count(*) AS n ${FROM} ${where}`, params)).rows[0].n;
  const { rows } = await db.query(
    `SELECT ${COLUMNS} ${FROM} ${where} ORDER BY (fb.status = 'RESOLVED'), fb.created_at DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows, total };
}

async function respond(db, id, { status, response, respondedBy }) {
  await db.query(
    `UPDATE feedback SET status = $2, response = COALESCE($3, response),
            responded_by = CASE WHEN $3::text IS NULL THEN responded_by ELSE $4 END,
            responded_at = CASE WHEN $3::text IS NULL THEN responded_at ELSE now() END
     WHERE feedback_id = $1`,
    [id, status, response ?? null, respondedBy],
  );
}

module.exports = { insert, findById, list, respond };
