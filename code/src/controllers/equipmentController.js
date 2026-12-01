'use strict';

const equipmentService = require('../services/equipmentService');
const requestService = require('../services/equipmentRequestService');
const issueService = require('../services/equipmentIssueService');
const { ok, created } = require('../utils/response');

const meta = (req) => ({ ip: req.ip });
const id = (req) => req.valid.params.id;
const paged = (res, { items, meta: m }) => ok(res, items, { meta: m });

module.exports = {
  // inventory
  async list(req, res) { paged(res, await equipmentService.list(req.user, req.valid.query)); },
  async get(req, res) { ok(res, await equipmentService.get(req.user, id(req))); },
  async create(req, res) { created(res, await equipmentService.create(req.user, req.valid.body, meta(req))); },
  async update(req, res) { ok(res, await equipmentService.update(req.user, id(req), req.valid.body, meta(req))); },
  async adjustStock(req, res) { ok(res, await equipmentService.adjustStock(req.user, id(req), req.valid.body, meta(req))); },
  async archive(req, res) { ok(res, await equipmentService.archive(req.user, id(req), meta(req))); },

  // requests
  async createRequest(req, res) { created(res, await requestService.create(req.user, req.valid.body, meta(req))); },
  async listRequests(req, res) { paged(res, await requestService.listAll(req.valid.query)); },
  async myRequests(req, res) { paged(res, await requestService.listMine(req.user, req.valid.query)); },
  async getRequest(req, res) { ok(res, await requestService.get(req.user, id(req))); },
  async cancelRequest(req, res) { ok(res, await requestService.cancel(req.user, id(req), meta(req))); },

  // issues / returns
  async issue(req, res) { created(res, await issueService.issue(req.user, req.valid.body, meta(req))); },
  async listIssues(req, res) { paged(res, await issueService.listAll(req.valid.query)); },
  async myIssues(req, res) { paged(res, await issueService.listMine(req.user, req.valid.query)); },
  async getIssue(req, res) { ok(res, await issueService.get(req.user, id(req))); },
  async markLost(req, res) { ok(res, await issueService.markLost(req.user, id(req), req.valid.body, meta(req))); },
  async recordReturn(req, res) { created(res, await issueService.recordReturn(req.user, req.valid.body, meta(req))); },

  // fines
  async listFines(req, res) { paged(res, await issueService.listFines(req.valid.query)); },
  async myFines(req, res) { ok(res, await issueService.myFines(req.user, req.valid.query)); },
  async settleFine(req, res) { ok(res, await issueService.settleFine(req.user, id(req), req.valid.body, meta(req))); },
};
