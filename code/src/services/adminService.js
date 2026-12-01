'use strict';

// Admin configuration: role permissions, sports list and system settings.

const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const roleRepo = require('../repositories/roleRepository');
const audit = require('./auditService');

// Permissions the ADMIN role must always keep, so admins cannot lock themselves out.
const ADMIN_LOCKED = ['roles.manage', 'users.manage', 'profile.own'];

// ------------------------------------------------------------------ roles

async function listRoles() {
  const [roles, permissions] = await Promise.all([roleRepo.listWithPermissions(db), roleRepo.listPermissions(db)]);
  return { roles, permissions };
}

async function setRolePermissions(actor, roleId, { permissions }, meta = {}) {
  const codes = [...new Set(permissions)];
  await db.withTransaction(async (client) => {
    const { rows: [role] } = await client.query('SELECT role_id, code FROM roles WHERE role_id = $1 FOR UPDATE', [roleId]);
    if (!role) throw ApiError.notFound('ROLE_NOT_FOUND', 'Role not found');

    const { rows: known } = await client.query('SELECT permission_id, code FROM permissions WHERE code = ANY($1)', [codes]);
    const unknown = codes.filter((c) => !known.some((k) => k.code === c));
    if (unknown.length) throw ApiError.badRequest('UNKNOWN_PERMISSION', 'Unknown permission codes', { permissions: unknown });
    if (role.code === 'ADMIN') {
      const missing = ADMIN_LOCKED.filter((c) => !codes.includes(c));
      if (missing.length) {
        throw ApiError.unprocessable('ADMIN_LOCKOUT', 'The ADMIN role must keep these permissions', { permissions: missing });
      }
    }

    const before = (await roleRepo.listWithPermissions(client)).find((r) => r.role_id === role.role_id).permissions;
    await client.query('DELETE FROM role_permissions WHERE role_id = $1', [role.role_id]);
    await client.query(
      'INSERT INTO role_permissions (role_id, permission_id) SELECT $1, unnest($2::int[])',
      [role.role_id, known.map((k) => k.permission_id)],
    );
    await audit.log(client, {
      actor, ip: meta.ip, action: 'ROLE_PERMISSIONS_CHANGED', entityType: 'role', entityId: role.role_id,
      before: { permissions: before }, after: { permissions: codes.sort() },
    });
  });
  return (await roleRepo.listWithPermissions(db)).find((r) => r.role_id === roleId);
}

// ------------------------------------------------------------------ sports

async function listSports({ includeInactive }) {
  const { rows } = await db.query(
    `SELECT sport_id, name, is_active FROM sports WHERE $1 OR is_active ORDER BY name`, [includeInactive],
  );
  return rows;
}

async function createSport(actor, { name }, meta = {}) {
  return db.withTransaction(async (client) => {
    const exists = await client.query('SELECT 1 FROM sports WHERE lower(name) = lower($1)', [name]);
    if (exists.rowCount) throw ApiError.conflict('SPORT_EXISTS', 'A sport with this name already exists');
    const { rows: [sport] } = await client.query(
      'INSERT INTO sports (name) VALUES ($1) RETURNING sport_id, name, is_active', [name],
    );
    await audit.log(client, { actor, ip: meta.ip, action: 'SPORT_CREATED', entityType: 'sport', entityId: sport.sport_id, after: sport });
    return sport;
  });
}

async function updateSport(actor, sportId, changes, meta = {}) {
  return db.withTransaction(async (client) => {
    const { rows: [before] } = await client.query('SELECT sport_id, name, is_active FROM sports WHERE sport_id = $1 FOR UPDATE', [sportId]);
    if (!before) throw ApiError.notFound('SPORT_NOT_FOUND', 'Sport not found');
    if (changes.name) {
      const exists = await client.query('SELECT 1 FROM sports WHERE lower(name) = lower($1) AND sport_id <> $2', [changes.name, sportId]);
      if (exists.rowCount) throw ApiError.conflict('SPORT_EXISTS', 'A sport with this name already exists');
    }
    const { rows: [sport] } = await client.query(
      `UPDATE sports SET name = COALESCE($2, name), is_active = COALESCE($3, is_active)
       WHERE sport_id = $1 RETURNING sport_id, name, is_active`,
      [sportId, changes.name ?? null, changes.is_active ?? null],
    );
    await audit.log(client, { actor, ip: meta.ip, action: 'SPORT_UPDATED', entityType: 'sport', entityId: sportId, before, after: sport });
    return sport;
  });
}

// ------------------------------------------------------------------ settings

async function listSettings() {
  const { rows } = await db.query('SELECT key, value, description, updated_by, updated_at FROM system_settings ORDER BY key');
  return rows;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The new value must have the same type as the current one; numbers must be positive integers; times HH:mm. */
async function updateSetting(actor, key, { value }, meta = {}) {
  return db.withTransaction(async (client) => {
    const { rows: [current] } = await client.query('SELECT key, value FROM system_settings WHERE key = $1 FOR UPDATE', [key]);
    if (!current) throw ApiError.notFound('SETTING_NOT_FOUND', 'Setting not found');
    if (typeof value !== typeof current.value) {
      throw ApiError.badRequest('INVALID_SETTING_VALUE', `Value must be a ${typeof current.value}`);
    }
    if (typeof value === 'number' && !(Number.isInteger(value) && value > 0)) {
      throw ApiError.badRequest('INVALID_SETTING_VALUE', 'Value must be a positive whole number');
    }
    if (typeof value === 'string' && HHMM.test(current.value) && !HHMM.test(value)) {
      throw ApiError.badRequest('INVALID_SETTING_VALUE', 'Value must be a time in HH:mm format');
    }
    // Keep opening/closing hours consistent.
    if (key === 'booking.open_time' || key === 'booking.close_time') {
      const other = key === 'booking.open_time' ? 'booking.close_time' : 'booking.open_time';
      const { rows: [o] } = await client.query('SELECT value FROM system_settings WHERE key = $1', [other]);
      const open = key === 'booking.open_time' ? value : o.value;
      const close = key === 'booking.close_time' ? value : o.value;
      if (open >= close) throw ApiError.badRequest('INVALID_SETTING_VALUE', 'Opening time must be before closing time');
    }
    const { rows: [updated] } = await client.query(
      `UPDATE system_settings SET value = $2, updated_by = $3 WHERE key = $1
       RETURNING key, value, description, updated_by, updated_at`,
      [key, JSON.stringify(value), actor.user_id],
    );
    await audit.log(client, {
      actor, ip: meta.ip, action: 'SETTING_CHANGED', entityType: 'setting', metadata: { key },
      before: { value: current.value }, after: { value },
    });
    return updated;
  });
}

module.exports = { listRoles, setRolePermissions, listSports, createSport, updateSport, listSettings, updateSetting };
