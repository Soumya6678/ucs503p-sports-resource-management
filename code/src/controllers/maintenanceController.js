'use strict';

const service = require('../services/maintenanceService');
const { ok, created } = require('../utils/response');

const meta = (req) => ({ ip: req.ip });
const id = (req) => req.valid.params.id;
const paged = (res, { items, meta: m }) => ok(res, items, { meta: m });

module.exports = {
  async report(req, res) { created(res, await service.report(req.user, req.valid.body, meta(req))); },
  async listAll(req, res) { paged(res, await service.listAll(req.valid.query)); },
  async listAssigned(req, res) { paged(res, await service.listAssigned(req.user, req.valid.query)); },
  async myReports(req, res) { paged(res, await service.listMyReports(req.user, req.valid.query)); },
  async get(req, res) { ok(res, await service.get(req.user, id(req))); },
  async equipmentHistory(req, res) { ok(res, await service.equipmentHistory(id(req))); },
  async assign(req, res) { ok(res, await service.assign(req.user, id(req), req.valid.body, meta(req))); },
  async claim(req, res) { ok(res, await service.claim(req.user, id(req), meta(req))); },
  async updateStatus(req, res) { ok(res, await service.updateStatus(req.user, id(req), req.valid.body, meta(req))); },
  async close(req, res) { ok(res, await service.close(req.user, id(req), req.valid.body, meta(req))); },
};
