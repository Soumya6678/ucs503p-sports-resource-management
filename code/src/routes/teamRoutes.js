'use strict';

const { Router } = require('express');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { idParam } = require('../validators/common');
const v = require('../validators/teamValidators');
const c = require('../controllers/teamController');

// ---------------------------------------------------------------- /api/teams
const teams = Router();
teams.use(authenticate);

teams.post('/', authorize('team.manage_own'), validate({ body: v.createTeam }), c.create);
teams.get('/', authorize('team.manage_own', 'team.view_all'), validate({ query: v.listTeams }), c.list);
teams.get('/my', authorize('audition.apply'), c.myTeams);
teams.get('/:id', authorize('team.manage_own', 'team.view_all', 'audition.apply'), validate({ params: idParam }), c.get);
teams.put('/:id', authorize('team.manage_own'), validate({ params: idParam, body: v.updateTeam }), c.update);
teams.patch('/:id/coach', authorize('team.reassign'), validate({ params: idParam, body: v.reassignCoach }), c.reassign);
teams.get('/:id/members', authorize('team.manage_own', 'team.view_all', 'audition.apply'),
  validate({ params: idParam, query: v.membersQuery }), c.members);
teams.delete('/:id/members/:studentId', authorize('team.manage_own', 'team.reassign'), validate({ params: v.memberParams }), c.removeMember);
teams.post('/:id/invitations', authorize('team.manage_own'), validate({ params: idParam, body: v.invite }), c.invite);
teams.get('/:id/invitations', authorize('team.manage_own', 'team.view_all'),
  validate({ params: idParam, query: v.invitationList }), c.teamInvitations);

// ---------------------------------------------------------------- /api/invitations
const invitations = Router();
invitations.use(authenticate);

invitations.get('/my', authorize('invitation.respond'), validate({ query: v.invitationList }), c.myInvitations);
invitations.patch('/:id/respond', authorize('invitation.respond'), validate({ params: idParam, body: v.respond }), c.respond);
invitations.patch('/:id/cancel', authorize('team.manage_own'), validate({ params: idParam }), c.cancelInvitation);

// ---------------------------------------------------------------- /api/selection-events
const events = Router();
events.use(authenticate);

events.post('/', authorize('team.manage_own'), validate({ body: v.createEvent }), c.createEvent);
events.get('/', authorize('team.manage_own', 'team.view_all', 'audition.apply'), validate({ query: v.listEvents }), c.listEvents);
events.get('/:id', authorize('team.manage_own', 'team.view_all', 'audition.apply'), validate({ params: idParam }), c.getEvent);
events.put('/:id', authorize('team.manage_own'), validate({ params: idParam, body: v.updateEvent }), c.updateEvent);
events.patch('/:id/status', authorize('team.manage_own'), validate({ params: idParam, body: v.eventStatus }), c.eventStatus);
events.post('/:id/apply', authorize('audition.apply'), validate({ params: idParam }), c.apply);
events.delete('/:id/apply', authorize('audition.apply'), validate({ params: idParam }), c.withdraw);
events.get('/:id/applicants', authorize('team.manage_own', 'team.view_all'),
  validate({ params: idParam, query: v.applicantsQuery }), c.applicants);

// ---------------------------------------------------------------- /api/applications
const applications = Router();
applications.use(authenticate);

applications.get('/my', authorize('audition.apply'), c.myApplications);
applications.patch('/:id/decision', authorize('team.manage_own'), validate({ params: idParam, body: v.decision }), c.decide);

module.exports = { teams, invitations, events, applications };
