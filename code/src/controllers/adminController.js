'use strict';

const adminService = require('../services/adminService');
const { ok, created } = require('../utils/response');

const meta = (req) => ({ ip: req.ip });

module.exports = {
  async listRoles(req, res) {
    ok(res, await adminService.listRoles());
  },
  async setRolePermissions(req, res) {
    ok(res, await adminService.setRolePermissions(req.user, req.valid.params.id, req.valid.body, meta(req)));
  },
  async listSports(req, res) {
    ok(res, await adminService.listSports({ includeInactive: req.valid.query.include_inactive === 'true' }));
  },
  async createSport(req, res) {
    created(res, await adminService.createSport(req.user, req.valid.body, meta(req)));
  },
  async updateSport(req, res) {
    ok(res, await adminService.updateSport(req.user, req.valid.params.id, req.valid.body, meta(req)));
  },
  async listSettings(req, res) {
    ok(res, await adminService.listSettings());
  },
  async updateSetting(req, res) {
    ok(res, await adminService.updateSetting(req.user, req.valid.params.key, req.valid.body, meta(req)));
  },
};
