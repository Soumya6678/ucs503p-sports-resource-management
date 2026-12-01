'use strict';

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { randomToken, sha256 } = require('../utils/crypto');
const userRepo = require('../repositories/userRepository');
const refreshRepo = require('../repositories/refreshTokenRepository');
const sportRepo = require('../repositories/sportRepository');
const audit = require('./auditService');
const { notify } = require('../notifications/notificationService');

// Compared against when the email is unknown, so "unknown user" and "wrong password"
// take the same time and return the same error (no account enumeration).
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', env.bcryptRounds);

const INVALID_CREDENTIALS = () => ApiError.unauthorized('INVALID_CREDENTIALS', 'Email or password is incorrect');

// ---------------------------------------------------------------- tokens

function signAccessToken(user, sessionId) {
  return jwt.sign({ tv: user.token_version, sid: sessionId }, env.jwt.accessSecret, {
    algorithm: 'HS256',
    subject: String(user.user_id),
    expiresIn: env.jwt.accessExpiresIn,
  });
}

async function issueRefreshToken(client, userId, sessionId, meta) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + env.jwt.refreshTokenDays * 24 * 60 * 60 * 1000);
  const tokenId = await refreshRepo.insert(client, {
    userId,
    tokenHash: sha256(token),
    sessionId,
    expiresAt,
    userAgent: meta.userAgent ?? null,
    ipAddress: meta.ip ?? null,
  });
  return { token, tokenId, expiresAt };
}

function tokenResponse(accessToken, refresh) {
  const decoded = jwt.decode(accessToken);
  return {
    token_type: 'Bearer',
    access_token: accessToken,
    access_token_expires_at: new Date(decoded.exp * 1000).toISOString(),
    refresh_token: refresh.token,
    refresh_token_expires_at: refresh.expiresAt.toISOString(),
  };
}

// ---------------------------------------------------------------- registration

async function assertEmailFree(client, email) {
  if (await userRepo.emailExists(client, email)) {
    throw ApiError.conflict('EMAIL_TAKEN', 'An account with this email already exists');
  }
}

async function registerStudent(input, meta = {}) {
  const passwordHash = await bcrypt.hash(input.password, env.bcryptRounds);
  const userId = await db.withTransaction(async (client) => {
    await assertEmailFree(client, input.email);
    if (await userRepo.rollNumberExists(client, input.roll_number)) {
      throw ApiError.conflict('ROLL_NUMBER_TAKEN', 'An account with this roll number already exists');
    }
    const id = await userRepo.insertUser(client, {
      name: input.name,
      email: input.email,
      passwordHash,
      roleId: await userRepo.roleIdByCode(client, 'STUDENT'),
      phone: input.phone,
      accountStatus: 'ACTIVE',
    });
    await userRepo.insertStudentProfile(client, id, {
      rollNumber: input.roll_number,
      department: input.department,
      year: input.year,
      gender: input.gender,
    });
    await audit.log(client, {
      actor: { user_id: id }, ip: meta.ip, action: 'USER_REGISTERED', entityType: 'user', entityId: id,
      after: { role: 'STUDENT', email: input.email },
    });
    return id;
  });
  return userRepo.findProfile(db, userId);
}

async function registerCoach(input, meta = {}) {
  const sportIds = [...new Set(input.sport_ids)];
  const passwordHash = await bcrypt.hash(input.password, env.bcryptRounds);
  const userId = await db.withTransaction(async (client) => {
    await assertEmailFree(client, input.email);
    const valid = await sportRepo.findActiveIds(client, sportIds);
    const invalid = sportIds.filter((s) => !valid.includes(s));
    if (invalid.length) {
      throw ApiError.badRequest('INVALID_SPORT', 'One or more sports do not exist or are inactive', { sport_ids: invalid });
    }
    const id = await userRepo.insertUser(client, {
      name: input.name,
      email: input.email,
      passwordHash,
      roleId: await userRepo.roleIdByCode(client, 'COACH'),
      phone: input.phone,
      accountStatus: 'PENDING_APPROVAL',
    });
    await userRepo.insertCoachSports(client, id, sportIds);
    await audit.log(client, {
      actor: { user_id: id }, ip: meta.ip, action: 'USER_REGISTERED', entityType: 'user', entityId: id,
      after: { role: 'COACH', email: input.email, sport_ids: sportIds, account_status: 'PENDING_APPROVAL' },
    });
    await notify(client, {
      userIds: await userRepo.activeUserIdsByRole(client, 'ADMIN'),
      title: 'Coach awaiting approval',
      message: `${input.name} (${input.email}) registered as a coach and is waiting for approval.`,
      type: 'COACH_APPROVAL_REQUIRED',
      audienceType: 'ROLE',
      audienceRef: 'ADMIN',
      relatedEntity: 'user',
      relatedId: id,
    });
    return id;
  });
  return userRepo.findProfile(db, userId);
}

// ---------------------------------------------------------------- login / tokens

async function login({ email, password }, meta = {}) {
  const user = await userRepo.findByEmailWithHash(db, email);
  const passwordOk = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !passwordOk) throw INVALID_CREDENTIALS();

  // Status is checked only after the password, so it is not revealed to someone guessing.
  if (user.account_status === 'DEACTIVATED') {
    throw ApiError.forbidden('ACCOUNT_DEACTIVATED', 'This account has been deactivated');
  }

  const sessionId = crypto.randomUUID();
  const refresh = await db.withTransaction(async (client) => {
    const r = await issueRefreshToken(client, user.user_id, sessionId, meta);
    await userRepo.touchLastLogin(client, user.user_id);
    return r;
  });
  const accessToken = signAccessToken(user, sessionId);
  return {
    ...tokenResponse(accessToken, refresh),
    user: await userRepo.findProfile(db, user.user_id),
  };
}

/**
 * Exchanges a refresh token for a new access + refresh token (rotation).
 * Presenting a token that was already rotated or revoked means it may have been stolen:
 * the whole session is revoked.
 */
async function refresh({ refresh_token: token }, meta = {}) {
  const result = await db.withTransaction(async (client) => {
    const row = await refreshRepo.findByHashForUpdate(client, sha256(token));
    if (!row) return { error: 'invalid' };
    if (row.revoked_at) {
      await refreshRepo.revokeSession(client, row.session_id);
      return { error: 'reused' };
    }
    if (row.expires_at <= new Date()) return { error: 'expired' };

    const user = await userRepo.findAuthContext(client, row.user_id);
    if (!user || user.account_status === 'DEACTIVATED') {
      await refreshRepo.revokeSession(client, row.session_id);
      return { error: 'deactivated' };
    }
    const next = await issueRefreshToken(client, user.user_id, row.session_id, meta);
    await refreshRepo.markRotated(client, row.token_id, next.tokenId);
    return { user, sessionId: row.session_id, next };
  });

  // Errors are thrown after the transaction so revocations above are committed.
  if (result.error === 'deactivated') throw ApiError.unauthorized('ACCOUNT_DEACTIVATED', 'This account has been deactivated');
  if (result.error) throw ApiError.unauthorized('REFRESH_TOKEN_INVALID', 'Refresh token is invalid or expired; please log in again');

  return tokenResponse(signAccessToken(result.user, result.sessionId), result.next);
}

/**
 * Ends the current session (this device). With all_devices=true, ends every session
 * of the user and bumps token_version so all outstanding access tokens stop working.
 */
async function logout(user, { all_devices: allDevices } = {}, meta = {}) {
  await db.withTransaction(async (client) => {
    if (allDevices) {
      await refreshRepo.revokeAllForUser(client, user.user_id);
      await userRepo.bumpTokenVersion(client, user.user_id);
    } else {
      await refreshRepo.revokeSession(client, user.session_id);
    }
    await audit.log(client, {
      actor: user, ip: meta.ip, action: allDevices ? 'LOGOUT_ALL' : 'LOGOUT', entityType: 'user', entityId: user.user_id,
    });
  });
}

// ---------------------------------------------------------------- own profile

async function getMe(user) {
  const profile = await userRepo.findProfile(db, user.user_id);
  return { ...profile, permissions: [...user.permissions].sort() };
}

async function updateMe(user, changes, meta = {}) {
  await db.withTransaction(async (client) => {
    const before = await userRepo.findProfile(client, user.user_id);
    await userRepo.updateBasic(client, user.user_id, changes);
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'PROFILE_UPDATED', entityType: 'user', entityId: user.user_id,
      before: { name: before.name, phone: before.phone }, after: changes,
    });
  });
  return getMe(user);
}

/** Changes the password and signs the user out everywhere (they must log in again). */
async function changePassword(user, { current_password: current, new_password: next }, meta = {}) {
  const hash = await userRepo.findPasswordHash(db, user.user_id);
  if (!(await bcrypt.compare(current, hash))) {
    throw ApiError.badRequest('WRONG_PASSWORD', 'Current password is incorrect');
  }
  const newHash = await bcrypt.hash(next, env.bcryptRounds);
  await db.withTransaction(async (client) => {
    await userRepo.updatePassword(client, user.user_id, newHash);
    await userRepo.bumpTokenVersion(client, user.user_id);
    await refreshRepo.revokeAllForUser(client, user.user_id);
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'PASSWORD_CHANGED', entityType: 'user', entityId: user.user_id,
    });
  });
}

module.exports = { registerStudent, registerCoach, login, refresh, logout, getMe, updateMe, changePassword };
