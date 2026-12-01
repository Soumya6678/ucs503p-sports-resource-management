'use strict';

const jwt = require('jsonwebtoken');
const env = require('../config/env');
const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const userRepo = require('../repositories/userRepository');
const refreshRepo = require('../repositories/refreshTokenRepository');

/**
 * Verifies the Bearer access token and loads the CURRENT user from the database.
 *
 * The token only proves *who* the caller is (user id + session + token version).
 * Role, status and permissions always come from the database, never from the
 * token payload or the request body, so role changes take effect immediately.
 *
 * Sets req.user = { user_id, name, email, role, account_status, permissions: Set, session_id }.
 */
async function authenticate(req, res, next) {
  const header = req.get('authorization') || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw ApiError.unauthorized('TOKEN_MISSING', 'Authorization header with a Bearer token is required');
  }

  let payload;
  try {
    payload = jwt.verify(token, env.jwt.accessSecret, { algorithms: ['HS256'] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw ApiError.unauthorized('TOKEN_EXPIRED', 'Access token has expired; use the refresh token');
    }
    throw ApiError.unauthorized('TOKEN_INVALID', 'Access token is invalid');
  }

  const userId = Number(payload.sub);
  if (!Number.isSafeInteger(userId) || typeof payload.sid !== 'string') {
    throw ApiError.unauthorized('TOKEN_INVALID', 'Access token is invalid');
  }

  const user = await userRepo.findAuthContext(db, userId);
  if (!user || user.token_version !== payload.tv) {
    throw ApiError.unauthorized('TOKEN_REVOKED', 'Session is no longer valid; please log in again');
  }
  if (user.account_status === 'DEACTIVATED') {
    throw ApiError.unauthorized('ACCOUNT_DEACTIVATED', 'This account has been deactivated');
  }
  if (!(await refreshRepo.isSessionActive(db, payload.sid, userId))) {
    throw ApiError.unauthorized('TOKEN_REVOKED', 'Session is no longer valid; please log in again');
  }

  req.user = {
    user_id: user.user_id,
    name: user.name,
    email: user.email,
    role: user.role,
    account_status: user.account_status,
    permissions: new Set(user.permissions),
    session_id: payload.sid,
  };
  next();
}

/**
 * Allows the request if the user has ANY of the listed permissions and an ACTIVE account.
 * A coach awaiting approval can authenticate (to see GET /auth/me) but nothing else.
 */
function authorize(...permissionCodes) {
  return (req, res, next) => {
    if (!req.user) throw ApiError.unauthorized();
    if (req.user.account_status !== 'ACTIVE') {
      throw ApiError.forbidden('ACCOUNT_PENDING', 'Your account is awaiting admin approval');
    }
    if (!permissionCodes.some((p) => req.user.permissions.has(p))) {
      throw ApiError.forbidden();
    }
    next();
  };
}

/** True if the authenticated user currently holds the permission (for checks inside services). */
function can(user, permissionCode) {
  return Boolean(user && user.permissions && user.permissions.has(permissionCode));
}

module.exports = { authenticate, authorize, can };
