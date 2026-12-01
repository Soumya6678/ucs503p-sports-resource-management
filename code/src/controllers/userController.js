'use strict';

const userService = require('../services/userService');
const { ok, created } = require('../utils/response');

const meta = (req) => ({ ip: req.ip });
const id = (req) => req.valid.params.id;

module.exports = {
  async list(req, res) {
    const { items, meta: m } = await userService.list(req.valid.query);
    ok(res, items, { meta: m });
  },
  async get(req, res) {
    ok(res, await userService.get(id(req)));
  },
  async create(req, res) {
    created(res, await userService.create(req.user, req.valid.body, meta(req)));
  },
  async update(req, res) {
    ok(res, await userService.update(req.user, id(req), req.valid.body, meta(req)));
  },
  async setStatus(req, res) {
    ok(res, await userService.setStatus(req.user, id(req), req.valid.body, meta(req)));
  },
  async resetPassword(req, res) {
    ok(res, await userService.resetPassword(req.user, id(req), req.valid.body, meta(req)));
  },
  async changeRole(req, res) {
    ok(res, await userService.changeRole(req.user, id(req), req.valid.body, meta(req)));
  },
  async coachSports(req, res) {
    ok(res, await userService.decideCoachSports(req.user, id(req), req.valid.body, meta(req)));
  },
};
