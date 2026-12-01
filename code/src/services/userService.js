'use strict';

// Admin user management: accounts, roles, status, coach approval.

const bcrypt = require('bcrypt');
const env = require('../config/env');
const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { pageParams, pageMeta } = require('../utils/pagination');
const userRepo = require('../repositories/userRepository');
const refreshRepo = require('../repositories/refreshTokenRepository');
const sportRepo = require('../repositories/sportRepository');
const audit = require('./auditService');
const { notify } = require('../notifications/notificationService');

const SELF_SERVICE_ROLES = ['STUDENT', 'COACH']; // must use the college email domain

function assertCollegeEmail(role, email) {
  if (SELF_SERVICE_ROLES.includes(role) && !email.endsWith(`@${env.allowedEmailDomain}`)) {
    throw ApiError.badRequest('VALIDATION_ERROR', `Students and coaches must use a @${env.allowedEmailDomain} email`,
      [{ field: 'email', message: `Must be a @${env.allowedEmailDomain} address` }]);
  }
}

async function getOr404(client, userId) {
  const profile = await userRepo.findProfile(client, userId);
  if (!profile) throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
  return profile;
}

async function list(query) {
  const { rows, total } = await userRepo.list(db, { ...query, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function get(userId) {
  return getOr404(db, userId);
}

async function create(actor, input, meta = {}) {
  assertCollegeEmail(input.role, input.email);
  const studentFields = ['roll_number', 'department', 'year', 'gender'];
  if (input.role === 'STUDENT') {
    const missing = studentFields.filter((f) => input[f] === undefined);
    if (missing.length) {
      throw ApiError.badRequest('VALIDATION_ERROR', 'Student accounts need a student profile',
        missing.map((f) => ({ field: f, message: 'Required for students' })));
    }
  } else if (studentFields.some((f) => input[f] !== undefined)) {
    throw ApiError.badRequest('VALIDATION_ERROR', 'Student profile fields are only allowed for students');
  }
  if (input.role === 'COACH' && !input.sport_ids) {
    throw ApiError.badRequest('VALIDATION_ERROR', 'Coach accounts need at least one sport',
      [{ field: 'sport_ids', message: 'Required for coaches' }]);
  }
  if (input.role !== 'COACH' && input.sport_ids) {
    throw ApiError.badRequest('VALIDATION_ERROR', 'sport_ids is only allowed for coaches');
  }

  const passwordHash = await bcrypt.hash(input.password, env.bcryptRounds);
  const userId = await db.withTransaction(async (client) => {
    if (await userRepo.emailExists(client, input.email)) {
      throw ApiError.conflict('EMAIL_TAKEN', 'An account with this email already exists');
    }
    if (input.role === 'STUDENT' && (await userRepo.rollNumberExists(client, input.roll_number))) {
      throw ApiError.conflict('ROLL_NUMBER_TAKEN', 'An account with this roll number already exists');
    }
    let sportIds = [];
    if (input.role === 'COACH') {
      sportIds = [...new Set(input.sport_ids)];
      const valid = await sportRepo.findActiveIds(client, sportIds);
      const invalid = sportIds.filter((s) => !valid.includes(s));
      if (invalid.length) throw ApiError.badRequest('INVALID_SPORT', 'One or more sports do not exist or are inactive', { sport_ids: invalid });
    }

    const id = await userRepo.insertUser(client, {
      name: input.name,
      email: input.email,
      passwordHash,
      roleId: await userRepo.roleIdByCode(client, input.role),
      phone: input.phone ?? null,
      accountStatus: 'ACTIVE', // admin-created accounts (including coaches) are approved
      createdBy: actor.user_id,
    });
    if (input.role === 'STUDENT') {
      await userRepo.insertStudentProfile(client, id, {
        rollNumber: input.roll_number, department: input.department, year: input.year, gender: input.gender,
      });
    }
    for (const sportId of sportIds) await userRepo.upsertCoachSport(client, id, sportId, 'APPROVED', actor.user_id);

    await audit.log(client, {
      actor, ip: meta.ip, action: 'USER_CREATED', entityType: 'user', entityId: id,
      after: { email: input.email, role: input.role, sport_ids: sportIds.length ? sportIds : undefined },
    });
    return id;
  });
  return getOr404(db, userId);
}

async function update(actor, userId, input, meta = {}) {
  await db.withTransaction(async (client) => {
    const target = await userRepo.findForUpdate(client, userId);
    if (!target) throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
    const before = await userRepo.findProfile(client, userId);

    if (input.email && input.email !== target.email) {
      assertCollegeEmail(target.role, input.email);
      if (await userRepo.emailExists(client, input.email)) {
        throw ApiError.conflict('EMAIL_TAKEN', 'An account with this email already exists');
      }
    }
    const profileFields = ['roll_number', 'department', 'year', 'gender'].filter((f) => input[f] !== undefined);
    if (profileFields.length) {
      if (!(await userRepo.hasStudentProfile(client, userId))) {
        throw ApiError.unprocessable('NOT_A_STUDENT', 'Student profile fields can only be changed for students');
      }
      if (input.roll_number && (await userRepo.rollNumberExists(client, input.roll_number, userId))) {
        throw ApiError.conflict('ROLL_NUMBER_TAKEN', 'An account with this roll number already exists');
      }
      await userRepo.updateStudentProfile(client, userId, input);
    }
    await userRepo.updateFields(client, userId, input);
    // A changed email is a changed login identity: end existing sessions.
    if (input.email && input.email !== target.email) {
      await userRepo.bumpTokenVersion(client, userId);
      await refreshRepo.revokeAllForUser(client, userId);
    }
    await audit.log(client, {
      actor, ip: meta.ip, action: 'USER_UPDATED', entityType: 'user', entityId: userId,
      before: { name: before.name, email: before.email, phone: before.phone, student_profile: before.student_profile },
      after: input,
    });
  });
  return getOr404(db, userId);
}

async function setStatus(actor, userId, { status, reason }, meta = {}) {
  if (userId === actor.user_id) throw ApiError.unprocessable('CANNOT_CHANGE_SELF', 'You cannot change your own account status');

  const released = await db.withTransaction(async (client) => {
    const target = await userRepo.findForUpdate(client, userId);
    if (!target) throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
    if (target.account_status === status) {
      throw ApiError.unprocessable('NO_CHANGE', `Account is already ${status}`);
    }
    if (status === 'ACTIVE' && target.account_status === 'PENDING_APPROVAL') {
      throw ApiError.unprocessable('USE_COACH_APPROVAL', 'Approve a pending coach through PATCH /users/:id/coach-sports');
    }
    if (status === 'ACTIVE' && target.role === 'COACH') {
      const sports = await userRepo.coachSportStatuses(client, userId);
      if (!sports.some((s) => s.status === 'APPROVED')) {
        throw ApiError.unprocessable('USE_COACH_APPROVAL', 'This coach has no approved sport; approve one through PATCH /users/:id/coach-sports');
      }
    }
    if (status === 'DEACTIVATED' && target.role === 'ADMIN' && (await userRepo.countActiveAdmins(client)) <= 1) {
      throw ApiError.unprocessable('LAST_ADMIN', 'Cannot deactivate the last active admin');
    }

    await userRepo.setStatus(client, userId, status);
    let releasedCounts;
    if (status === 'DEACTIVATED') {
      await userRepo.bumpTokenVersion(client, userId);
      await refreshRepo.revokeAllForUser(client, userId);
      releasedCounts = await userRepo.releaseOpenActivity(client, userId, actor.user_id);
    } else {
      await notify(client, {
        userIds: [userId], title: 'Account reactivated', message: 'Your account has been reactivated.',
        type: 'ACCOUNT_STATUS_CHANGED', relatedEntity: 'user', relatedId: userId, createdBy: actor.user_id,
      });
    }
    await audit.log(client, {
      actor, ip: meta.ip, action: status === 'DEACTIVATED' ? 'USER_DEACTIVATED' : 'USER_REACTIVATED',
      entityType: 'user', entityId: userId,
      before: { account_status: target.account_status }, after: { account_status: status },
      metadata: { reason, ...releasedCounts },
    });
    return releasedCounts;
  });
  const user = await getOr404(db, userId);
  return released ? { user, released } : { user };
}

/**
 * Sets a new password for a user who forgot theirs (there is no email reset flow).
 * Ends all their sessions so only the new password works, and tells them it was reset.
 */
async function resetPassword(actor, userId, { new_password: newPassword }, meta = {}) {
  if (userId === actor.user_id) {
    throw ApiError.unprocessable('CANNOT_CHANGE_SELF', 'Change your own password through PATCH /auth/me/password');
  }
  const hash = await bcrypt.hash(newPassword, env.bcryptRounds);
  await db.withTransaction(async (client) => {
    const target = await userRepo.findForUpdate(client, userId);
    if (!target) throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
    await userRepo.updatePassword(client, userId, hash);
    await userRepo.bumpTokenVersion(client, userId);
    await refreshRepo.revokeAllForUser(client, userId);
    await notify(client, {
      userIds: [userId], title: 'Password reset',
      message: 'Your password was reset by the sports office. If you did not ask for this, contact them.',
      type: 'PASSWORD_RESET', relatedEntity: 'user', relatedId: userId, createdBy: actor.user_id,
    });
    // The password itself is never logged.
    await audit.log(client, { actor, ip: meta.ip, action: 'PASSWORD_RESET', entityType: 'user', entityId: userId });
  });
  return { reset: true };
}

async function changeRole(actor, userId, { role }, meta = {}) {
  if (userId === actor.user_id) throw ApiError.unprocessable('CANNOT_CHANGE_SELF', 'You cannot change your own role');

  await db.withTransaction(async (client) => {
    const target = await userRepo.findForUpdate(client, userId);
    if (!target) throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
    if (target.role === role) throw ApiError.unprocessable('NO_CHANGE', `User already has role ${role}`);
    if (target.role === 'ADMIN' && target.account_status === 'ACTIVE' && (await userRepo.countActiveAdmins(client)) <= 1) {
      throw ApiError.unprocessable('LAST_ADMIN', 'Cannot change the role of the last active admin');
    }
    if (target.role === 'COACH' && (await userRepo.activeTeamCount(client, userId)) > 0) {
      throw ApiError.unprocessable('COACH_HAS_TEAMS', 'Reassign or archive this coach\'s teams before changing their role');
    }
    if (role === 'STUDENT' && !(await userRepo.hasStudentProfile(client, userId))) {
      throw ApiError.unprocessable('PROFILE_REQUIRED', 'This user has no student profile (roll number, year, gender), so cannot become a student');
    }
    if (role === 'COACH') {
      const sports = await userRepo.coachSportStatuses(client, userId);
      if (!sports.some((s) => s.status === 'APPROVED')) {
        throw ApiError.unprocessable('COACH_SPORT_REQUIRED', 'Approve at least one sport for this user (PATCH /users/:id/coach-sports) before making them a coach');
      }
    }
    if (['STUDENT', 'COACH'].includes(role)) assertCollegeEmail(role, target.email);

    await userRepo.setRole(client, userId, await userRepo.roleIdByCode(client, role));
    // New role = new permissions: force a fresh login.
    await userRepo.bumpTokenVersion(client, userId);
    await refreshRepo.revokeAllForUser(client, userId);
    await notify(client, {
      userIds: [userId], title: 'Your role has changed', message: `Your role is now ${role}. Please log in again.`,
      type: 'ROLE_CHANGED', relatedEntity: 'user', relatedId: userId, createdBy: actor.user_id,
    });
    await audit.log(client, {
      actor, ip: meta.ip, action: 'ROLE_CHANGED', entityType: 'user', entityId: userId,
      before: { role: target.role }, after: { role },
    });
  });
  return getOr404(db, userId);
}

/**
 * Approve / reject a coach's sports. Approving at least one sport activates a pending coach.
 * Rejecting every sport of a pending coach deactivates the registration.
 */
async function decideCoachSports(actor, userId, { decisions }, meta = {}) {
  await db.withTransaction(async (client) => {
    const target = await userRepo.findForUpdate(client, userId);
    if (!target) throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
    if (target.role !== 'COACH') throw ApiError.unprocessable('NOT_A_COACH', 'This user is not a coach');
    if (target.account_status === 'DEACTIVATED') throw ApiError.unprocessable('ACCOUNT_DEACTIVATED', 'Reactivate the account first');

    const sportIds = [...new Set(decisions.map((d) => d.sport_id))];
    if (sportIds.length !== decisions.length) throw ApiError.badRequest('VALIDATION_ERROR', 'Each sport may appear only once');
    const valid = await sportRepo.findActiveIds(client, sportIds);
    const invalid = sportIds.filter((s) => !valid.includes(s));
    if (invalid.length) throw ApiError.badRequest('INVALID_SPORT', 'One or more sports do not exist or are inactive', { sport_ids: invalid });

    for (const d of decisions) {
      if (d.status === 'REJECTED' && (await userRepo.activeTeamCount(client, userId, d.sport_id)) > 0) {
        throw ApiError.unprocessable('COACH_HAS_TEAMS', `The coach has active teams in sport ${d.sport_id}; reassign them first`, { sport_id: d.sport_id });
      }
    }
    const before = await userRepo.coachSportStatuses(client, userId);
    for (const d of decisions) await userRepo.upsertCoachSport(client, userId, d.sport_id, d.status, actor.user_id);
    const after = await userRepo.coachSportStatuses(client, userId);

    let newStatus = target.account_status;
    if (target.account_status === 'PENDING_APPROVAL') {
      if (after.some((s) => s.status === 'APPROVED')) newStatus = 'ACTIVE';
      else if (after.every((s) => s.status === 'REJECTED')) newStatus = 'DEACTIVATED';
    }
    if (newStatus !== target.account_status) {
      await userRepo.setStatus(client, userId, newStatus);
      // The coach's existing tokens keep working; permissions are read live, so the
      // status change applies on their next request.
    }

    const approved = after.filter((s) => s.status === 'APPROVED').length;
    await notify(client, {
      userIds: [userId],
      title: newStatus === 'DEACTIVATED' ? 'Coach registration rejected' : 'Coach sports updated',
      message: newStatus === 'DEACTIVATED'
        ? 'Your coach registration was not approved.'
        : `Your coach account is ${newStatus === 'ACTIVE' ? 'active' : newStatus.toLowerCase()} with ${approved} approved sport(s).`,
      type: 'COACH_APPROVAL_DECIDED', relatedEntity: 'user', relatedId: userId, createdBy: actor.user_id,
    });
    await audit.log(client, {
      actor, ip: meta.ip, action: 'COACH_SPORTS_DECIDED', entityType: 'user', entityId: userId,
      before: { account_status: target.account_status, sports: before },
      after: { account_status: newStatus, sports: after },
    });
  });
  return getOr404(db, userId);
}

module.exports = { list, get, create, update, setStatus, resetPassword, changeRole, decideCoachSports };
