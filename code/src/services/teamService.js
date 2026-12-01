'use strict';

// Teams, memberships and invitations.
// Only the responsible coach manages a team; Admin (team.view_all / team.reassign) has oversight.
// Students never create memberships: they only accept or decline invitations.

const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { can } = require('../middleware/auth');
const { pageParams, pageMeta } = require('../utils/pagination');
const { lockUser, NAMESPACE } = require('../utils/locks');
const teamRepo = require('../repositories/teamRepository');
const selectionRepo = require('../repositories/selectionRepository');
const settings = require('./settingsService');
const audit = require('./auditService');
const housekeeping = require('./housekeepingService');
const { notify } = require('../notifications/notificationService');

const NOT_YOUR_TEAM = () => ApiError.forbidden('NOT_YOUR_TEAM', 'You do not manage this team');

/**
 * Loads a team and checks the caller may act on it.
 *   mode 'manage'  → the responsible coach only
 *   mode 'oversee' → responsible coach, or a user with `oversightPermission`
 *   mode 'view'    → as 'oversee', plus active members of the team
 */
async function loadTeam(client, teamId, user, mode, { lock = false, oversightPermission = 'team.view_all' } = {}) {
  const team = await teamRepo.findById(client, teamId, { lock });
  if (!team) throw ApiError.notFound('TEAM_NOT_FOUND', 'Team not found');
  if (team.coach_id === user.user_id) return team;
  if (mode !== 'manage' && can(user, oversightPermission)) return team;
  if (mode === 'view' && user.role === 'STUDENT' && (await teamRepo.isActiveMember(client, teamId, user.user_id))) return team;
  throw NOT_YOUR_TEAM();
}

// ---------------------------------------------------------------- teams

async function create(user, input, meta = {}) {
  const teamId = await db.withTransaction(async (client) => {
    if (!(await teamRepo.coachHasApprovedSport(client, user.user_id, input.sport_id))) {
      throw ApiError.forbidden('SPORT_NOT_APPROVED', 'You can only create teams for your approved sports');
    }
    if (await teamRepo.nameTaken(client, input.sport_id, input.name)) {
      throw ApiError.conflict('TEAM_NAME_TAKEN', 'A team with this name already exists for this sport');
    }
    const id = await teamRepo.insert(client, {
      name: input.name, sportId: input.sport_id, coachId: user.user_id, description: input.description, maxMembers: input.max_members,
    });
    await audit.log(client, { actor: user, ip: meta.ip, action: 'TEAM_CREATED', entityType: 'team', entityId: id, after: input });
    return id;
  });
  return teamRepo.findById(db, teamId);
}

async function list(user, query) {
  // Coaches see only their own teams; admins see all (optionally filtered by coach).
  const coachId = can(user, 'team.view_all') ? query.coach_id : user.user_id;
  const { rows, total } = await teamRepo.list(db, { coachId, sportId: query.sport_id, status: query.status, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function myTeams(user) {
  return teamRepo.teamsOfStudent(db, user.user_id);
}

async function get(user, teamId) {
  return loadTeam(db, teamId, user, 'view');
}

async function update(user, teamId, input, meta = {}) {
  await db.withTransaction(async (client) => {
    const team = await loadTeam(client, teamId, user, 'manage', { lock: true });
    if (input.name && input.name.toLowerCase() !== team.name.toLowerCase()
        && (await teamRepo.nameTaken(client, team.sport_id, input.name, teamId))) {
      throw ApiError.conflict('TEAM_NAME_TAKEN', 'A team with this name already exists for this sport');
    }
    if (input.max_members != null && input.max_members < team.member_count) {
      throw ApiError.unprocessable('MAX_BELOW_MEMBERS', `The team already has ${team.member_count} members`);
    }
    if (input.status === 'ARCHIVED' && team.status !== 'ARCHIVED') {
      if (await selectionRepo.hasUnfinishedEvents(client, teamId)) {
        throw ApiError.unprocessable('TEAM_HAS_OPEN_EVENTS', 'Finalize or cancel this team\'s auditions before archiving it');
      }
      await teamRepo.cancelPendingInvitationsOfTeam(client, teamId);
    }
    await teamRepo.update(client, teamId, input);
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'TEAM_UPDATED', entityType: 'team', entityId: teamId,
      before: { name: team.name, description: team.description, max_members: team.max_members, status: team.status },
      after: input,
    });
  });
  return teamRepo.findById(db, teamId);
}

async function reassignCoach(user, teamId, { coach_id: coachId }, meta = {}) {
  await db.withTransaction(async (client) => {
    const team = await teamRepo.findById(client, teamId, { lock: true });
    if (!team) throw ApiError.notFound('TEAM_NOT_FOUND', 'Team not found');
    if (team.coach_id === coachId) throw ApiError.unprocessable('NO_CHANGE', 'This coach already manages the team');
    if (!(await teamRepo.isEligibleCoach(client, coachId, team.sport_id))) {
      throw ApiError.unprocessable('INVALID_COACH', 'The new coach must be an active coach approved for this sport');
    }
    await teamRepo.update(client, teamId, { coach_id: coachId });
    await notify(client, {
      userIds: [team.coach_id, coachId], title: 'Team coach changed',
      message: `${team.name} has been reassigned to a new coach.`, type: 'TEAM_REASSIGNED',
      relatedEntity: 'team', relatedId: teamId, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'TEAM_REASSIGNED', entityType: 'team', entityId: teamId,
      before: { coach_id: team.coach_id }, after: { coach_id: coachId },
    });
  });
  return teamRepo.findById(db, teamId);
}

async function members(user, teamId, { includePast }) {
  const team = await loadTeam(db, teamId, user, 'view');
  const isManager = team.coach_id === user.user_id || can(user, 'team.view_all');
  // Only the coach/admin sees past members and teammates' contact details.
  const rows = await teamRepo.members(db, teamId, { includePast: Boolean(includePast) && isManager });
  if (isManager) return rows;
  return rows.map(({ email: _e, phone: _p, roll_number: _r, gender: _g, ...publicFields }) => publicFields);
}

async function removeMember(user, teamId, studentId, meta = {}) {
  await db.withTransaction(async (client) => {
    const team = await loadTeam(client, teamId, user, 'oversee', { lock: true, oversightPermission: 'team.reassign' });
    const removed = await teamRepo.endMembership(client, teamId, studentId, 'REMOVED', user.user_id);
    if (!removed) throw ApiError.notFound('MEMBER_NOT_FOUND', 'This student is not an active member of the team');
    await notify(client, {
      userIds: [studentId], title: 'Removed from team', message: `You have been removed from ${team.name}.`,
      type: 'TEAM_MEMBER_REMOVED', relatedEntity: 'team', relatedId: teamId, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'TEAM_MEMBER_REMOVED', entityType: 'team', entityId: teamId,
      metadata: { student_id: studentId },
    });
  });
}

// ---------------------------------------------------------------- invitations

/**
 * Creates an invitation for a student to join a team (used by direct invite and by audition selection).
 * Caller must hold the transaction and have checked the coach's rights.
 */
async function createInvitation(client, { team, studentId, applicationId = null, invitedBy, source }) {
  const student = await teamRepo.findStudent(client, studentId);
  if (!student) throw ApiError.notFound('STUDENT_NOT_FOUND', 'Student not found');
  if (student.account_status !== 'ACTIVE') throw ApiError.unprocessable('STUDENT_INACTIVE', 'This student account is not active');
  if (team.status !== 'ACTIVE') throw ApiError.unprocessable('TEAM_ARCHIVED', 'This team is archived');
  if (await teamRepo.isActiveMember(client, team.team_id, studentId)) {
    throw ApiError.unprocessable('ALREADY_MEMBER', 'This student is already a member of the team');
  }
  const pending = await teamRepo.pendingInvitation(client, team.team_id, studentId);
  if (pending) throw ApiError.conflict('INVITATION_PENDING', 'This student already has a pending invitation to the team');

  const expiryDays = await settings.get(client, 'team.invitation_expiry_days');
  const invitationId = await teamRepo.insertInvitation(client, {
    teamId: team.team_id, studentId, applicationId, invitedBy, expiryDays,
  });
  await notify(client, {
    userIds: [studentId],
    title: source === 'AUDITION' ? `Selected for ${team.name}` : `Invitation to join ${team.name}`,
    message: source === 'AUDITION'
      ? `Congratulations! You were selected in the trials for ${team.name}. Accept the invitation within ${expiryDays} day(s) to join.`
      : `${team.coach_name} has invited you to join ${team.name}. Respond within ${expiryDays} day(s).`,
    type: source === 'AUDITION' ? 'APPLICATION_SELECTED' : 'TEAM_INVITATION',
    relatedEntity: 'team_invitation', relatedId: invitationId, createdBy: invitedBy,
  });
  return invitationId;
}

async function inviteDirect(user, teamId, { student_id: studentId }, meta = {}) {
  const invitationId = await db.withTransaction(async (client) => {
    const team = await loadTeam(client, teamId, user, 'manage', { lock: true });
    const id = await createInvitation(client, { team, studentId, invitedBy: user.user_id, source: 'DIRECT' });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'TEAM_INVITATION_SENT', entityType: 'team_invitation', entityId: id,
      metadata: { team_id: teamId, student_id: studentId },
    });
    return id;
  });
  return teamRepo.findInvitation(db, invitationId);
}

async function teamInvitations(user, teamId, { status }) {
  await housekeeping.expireInvitations();
  await loadTeam(db, teamId, user, 'oversee');
  return teamRepo.invitationsOfTeam(db, teamId, status);
}

async function myInvitations(user, { status }) {
  await housekeeping.expireInvitations();
  return teamRepo.invitationsOfStudent(db, user.user_id, status);
}

async function respond(user, invitationId, { response }, meta = {}) {
  await housekeeping.expireInvitations();
  const result = await db.withTransaction(async (client) => {
    const inv = await teamRepo.findInvitation(client, invitationId, { lock: true });
    if (!inv || inv.student_id !== user.user_id) throw ApiError.notFound('INVITATION_NOT_FOUND', 'Invitation not found');
    if (inv.status !== 'PENDING') {
      throw ApiError.unprocessable('INVITATION_NOT_PENDING', `This invitation is ${inv.status.toLowerCase()}`);
    }

    if (response === 'DECLINE') {
      await teamRepo.setInvitationStatus(client, invitationId, 'DECLINED');
    } else {
      // Lock the team so capacity is checked safely against concurrent acceptances.
      const team = await teamRepo.findById(client, inv.team_id, { lock: true });
      await lockUser(client, NAMESPACE.TEAM_MEMBERSHIP, user.user_id);
      if (team.status !== 'ACTIVE') throw ApiError.unprocessable('TEAM_ARCHIVED', 'This team is archived');
      if (await teamRepo.isActiveMember(client, team.team_id, user.user_id)) {
        throw ApiError.unprocessable('ALREADY_MEMBER', 'You are already a member of this team');
      }
      if (team.max_members != null && (await teamRepo.activeMemberCount(client, team.team_id)) >= team.max_members) {
        throw ApiError.unprocessable('TEAM_FULL', 'This team is already full');
      }
      await teamRepo.setInvitationStatus(client, invitationId, 'ACCEPTED');
      await teamRepo.insertMember(client, {
        teamId: team.team_id, studentId: user.user_id, invitationId,
        joinedVia: inv.application_id ? 'AUDITION' : 'DIRECT_INVITE',
      });
    }
    await notify(client, {
      userIds: [inv.coach_id],
      title: response === 'ACCEPT' ? 'Invitation accepted' : 'Invitation declined',
      message: `${user.name} ${response === 'ACCEPT' ? 'joined' : 'declined to join'} ${inv.team_name}.`,
      type: response === 'ACCEPT' ? 'TEAM_INVITATION_ACCEPTED' : 'TEAM_INVITATION_DECLINED',
      relatedEntity: 'team', relatedId: inv.team_id, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: response === 'ACCEPT' ? 'TEAM_INVITATION_ACCEPTED' : 'TEAM_INVITATION_DECLINED',
      entityType: 'team_invitation', entityId: invitationId, metadata: { team_id: inv.team_id },
    });
    return inv.team_id;
  });
  return { invitation: await teamRepo.findInvitation(db, invitationId), team: await teamRepo.findById(db, result) };
}

async function cancelInvitation(user, invitationId, meta = {}) {
  await db.withTransaction(async (client) => {
    const inv = await teamRepo.findInvitation(client, invitationId, { lock: true });
    if (!inv) throw ApiError.notFound('INVITATION_NOT_FOUND', 'Invitation not found');
    if (inv.coach_id !== user.user_id) throw NOT_YOUR_TEAM();
    if (inv.status !== 'PENDING') throw ApiError.unprocessable('INVITATION_NOT_PENDING', `This invitation is ${inv.status.toLowerCase()}`);
    await teamRepo.setInvitationStatus(client, invitationId, 'CANCELLED');
    await notify(client, {
      userIds: [inv.student_id], title: 'Invitation withdrawn', message: `Your invitation to ${inv.team_name} was withdrawn.`,
      type: 'TEAM_INVITATION_CANCELLED', relatedEntity: 'team', relatedId: inv.team_id, createdBy: user.user_id,
    });
    await audit.log(client, { actor: user, ip: meta.ip, action: 'TEAM_INVITATION_CANCELLED', entityType: 'team_invitation', entityId: invitationId });
  });
  return teamRepo.findInvitation(db, invitationId);
}

module.exports = {
  loadTeam, createInvitation,
  create, list, myTeams, get, update, reassignCoach, members, removeMember,
  inviteDirect, teamInvitations, myInvitations, respond, cancelInvitation,
};
