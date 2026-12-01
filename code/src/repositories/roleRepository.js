'use strict';

async function listWithPermissions(db) {
  const { rows } = await db.query(
    `SELECT r.role_id, r.code, r.name,
            COALESCE(ARRAY(SELECT p.code FROM role_permissions rp JOIN permissions p USING (permission_id)
                           WHERE rp.role_id = r.role_id ORDER BY p.code), '{}') AS permissions
     FROM roles r ORDER BY r.role_id`,
  );
  return rows;
}

async function listPermissions(db) {
  const { rows } = await db.query('SELECT permission_id, code, description FROM permissions ORDER BY code');
  return rows;
}

module.exports = { listWithPermissions, listPermissions };
