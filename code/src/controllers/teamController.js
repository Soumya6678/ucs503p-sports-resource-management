'use strict';

const teamService = require('../services/teamService');
const selectionService = require('../services/selectionService');
const { ok, created } = require('../utils/response');

const meta = (req) => ({ ip: req.ip });
const p = (req) => req.valid.params;

module.exports = {
  // teams
  async create(req, res) { created(res, await teamService.create(req.user, req.valid.body, meta(req))); },
  async list(req, res) {
    const { items, meta: m } = await teamService.list(req.user, req.valid.query);
    ok(res, items, { meta: m });
  },
  async myTeams(req, res) { ok(res, await teamService.myTeams(req.user)); },
  async get(req, res) { ok(res, await teamService.get(req.user, p(req).id)); },
  async update(req, res) { ok(res, await teamService.update(req.user, p(req).id, req.valid.body, meta(req))); },
  async reassign(req, res) { ok(res, await teamService.reassignCoach(req.user, p(req).id, req.valid.body, meta(req))); },
  async members(req, res) {
    ok(res, await teamService.members(req.user, p(req).id, { includePast: req.valid.query.include_past }));
  },
  async removeMember(req, res) {
    await teamService.removeMember(req.user, p(req).id, p(req).studentId, meta(req));
    ok(res, { message: 'Member removed' });
  },

  // invitations
  async invite(req, res) { created(res, await teamService.inviteDirect(req.user, p(req).id, req.valid.body, meta(req))); },
  async teamInvitations(req, res) { ok(res, await teamService.teamInvitations(req.user, p(req).id, req.valid.query)); },
  async myInvitations(req, res) { ok(res, await teamService.myInvitations(req.user, req.valid.query)); },
  async respond(req, res) { ok(res, await teamService.respond(req.user, p(req).id, req.valid.body, meta(req))); },
  async cancelInvitation(req, res) { ok(res, await teamService.cancelInvitation(req.user, p(req).id, meta(req))); },

  // selection events
  async createEvent(req, res) { created(res, await selectionService.create(req.user, req.valid.body, meta(req))); },
  async listEvents(req, res) {
    const { items, meta: m } = await selectionService.list(req.user, req.valid.query);
    ok(res, items, { meta: m });
  },
  async getEvent(req, res) { ok(res, await selectionService.get(req.user, p(req).id)); },
  async updateEvent(req, res) { ok(res, await selectionService.update(req.user, p(req).id, req.valid.body, meta(req))); },
  async eventStatus(req, res) { ok(res, await selectionService.changeStatus(req.user, p(req).id, req.valid.body, meta(req))); },
  async apply(req, res) { created(res, await selectionService.apply(req.user, p(req).id, meta(req))); },
  async withdraw(req, res) { ok(res, await selectionService.withdraw(req.user, p(req).id, meta(req))); },
  async applicants(req, res) { ok(res, await selectionService.applicants(req.user, p(req).id, req.valid.query)); },
  async myApplications(req, res) { ok(res, await selectionService.myApplications(req.user)); },
  async decide(req, res) { ok(res, await selectionService.decide(req.user, p(req).id, req.valid.body, meta(req))); },
};
