'use strict';

// Controllers for feedback, notifications, reports and the audit log.

const feedbackService = require('../services/feedbackService');
const reportService = require('../services/reportService');
const notificationCenter = require('../notifications/notificationCenter');
const { ok, created } = require('../utils/response');

const meta = (req) => ({ ip: req.ip });
const id = (req) => req.valid.params.id;
const paged = (res, { items, meta: m }) => ok(res, items, { meta: m });

module.exports = {
  // feedback
  async submitFeedback(req, res) { created(res, await feedbackService.submit(req.user, req.valid.body, meta(req))); },
  async myFeedback(req, res) { paged(res, await feedbackService.listMine(req.user, req.valid.query)); },
  async listFeedback(req, res) { paged(res, await feedbackService.listAll(req.valid.query)); },
  async getFeedback(req, res) { ok(res, await feedbackService.get(req.user, id(req))); },
  async respondFeedback(req, res) { ok(res, await feedbackService.respond(req.user, id(req), req.valid.body, meta(req))); },

  // notifications
  async inbox(req, res) { paged(res, await notificationCenter.inbox(req.user, req.valid.query)); },
  async markRead(req, res) { ok(res, await notificationCenter.markRead(req.user, id(req))); },
  async markAllRead(req, res) { ok(res, await notificationCenter.markAllRead(req.user)); },
  async send(req, res) { created(res, await notificationCenter.send(req.user, req.valid.body, meta(req))); },

  // reports
  async dashboard(req, res) { ok(res, await reportService.dashboard(req.user)); },
  async equipmentReport(req, res) { ok(res, await reportService.equipmentReport(req.valid.query)); },
  async bookingReport(req, res) { ok(res, await reportService.bookingReport(req.valid.query)); },
  async maintenanceReport(req, res) { ok(res, await reportService.maintenanceReport(req.valid.query)); },
  async userReport(req, res) { ok(res, await reportService.userReport(req.valid.query)); },
  async fineReport(req, res) { ok(res, await reportService.fineReport(req.valid.query)); },

  // audit
  async auditLogs(req, res) { paged(res, await reportService.auditLogs(req.valid.query)); },
};
