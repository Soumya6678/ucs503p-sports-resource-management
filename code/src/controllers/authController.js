'use strict';

const authService = require('../services/authService');
const { ok, created } = require('../utils/response');

const meta = (req) => ({ ip: req.ip, userAgent: req.get('user-agent') });

async function registerStudent(req, res) {
  const user = await authService.registerStudent(req.valid.body, meta(req));
  created(res, { user, message: 'Registration successful. You can now log in.' });
}

async function registerCoach(req, res) {
  const user = await authService.registerCoach(req.valid.body, meta(req));
  created(res, { user, message: 'Registration received. An admin must approve your account before you can use coach features.' });
}

async function login(req, res) {
  ok(res, await authService.login(req.valid.body, meta(req)));
}

async function refresh(req, res) {
  ok(res, await authService.refresh(req.valid.body, meta(req)));
}

async function logout(req, res) {
  await authService.logout(req.user, req.valid.body, meta(req));
  ok(res, { message: req.valid.body.all_devices ? 'Logged out from all devices' : 'Logged out' });
}

async function me(req, res) {
  ok(res, await authService.getMe(req.user));
}

async function updateMe(req, res) {
  ok(res, await authService.updateMe(req.user, req.valid.body, meta(req)));
}

async function changePassword(req, res) {
  await authService.changePassword(req.user, req.valid.body, meta(req));
  ok(res, { message: 'Password changed. Please log in again on all devices.' });
}

module.exports = { registerStudent, registerCoach, login, refresh, logout, me, updateMe, changePassword };
