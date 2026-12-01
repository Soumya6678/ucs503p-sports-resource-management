'use strict';

const { Router } = require('express');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { idParam } = require('../validators/common');
const v = require('../validators/phase5Validators');
const c = require('../controllers/phase5Controller');

// ---------------------------------------------------------------- /api/feedback
const feedback = Router();
feedback.use(authenticate);
feedback.post('/', authorize('feedback.submit'), validate({ body: v.submitFeedback }), c.submitFeedback);
feedback.get('/my', authorize('feedback.submit'), validate({ query: v.myFeedback }), c.myFeedback);
feedback.get('/', authorize('feedback.view_all'), validate({ query: v.listFeedback }), c.listFeedback);
feedback.get('/:id', authorize('feedback.submit', 'feedback.view_all'), validate({ params: idParam }), c.getFeedback);
feedback.patch('/:id/respond', authorize('feedback.respond'), validate({ params: idParam, body: v.respondFeedback }), c.respondFeedback);

// ---------------------------------------------------------------- /api/notifications
// Every active user has an inbox; sending needs one of the notification permissions.
const notifications = Router();
notifications.use(authenticate);
notifications.get('/', authorize('profile.own'), validate({ query: v.listNotifications }), c.inbox);
notifications.patch('/read-all', authorize('profile.own'), c.markAllRead);
notifications.patch('/:id/read', authorize('profile.own'), validate({ params: idParam }), c.markRead);
notifications.post('/', authorize('notification.send_coach', 'notification.send_any'), validate({ body: v.sendNotification }), c.send);

// ---------------------------------------------------------------- /api/reports
const reports = Router();
reports.use(authenticate);
reports.get('/dashboard', authorize('profile.own'), c.dashboard);
reports.get('/equipment', authorize('reports.view'), validate({ query: v.reportRange }), c.equipmentReport);
reports.get('/bookings', authorize('reports.view'), validate({ query: v.reportRange }), c.bookingReport);
reports.get('/maintenance', authorize('reports.view'), validate({ query: v.reportRange }), c.maintenanceReport);
reports.get('/fines', authorize('reports.view'), validate({ query: v.reportRange }), c.fineReport);
reports.get('/users', authorize('users.manage'), validate({ query: v.reportRange }), c.userReport);

// ---------------------------------------------------------------- /api/audit-logs
const auditLogs = Router();
auditLogs.use(authenticate);
auditLogs.get('/', authorize('audit.view'), validate({ query: v.auditQuery }), c.auditLogs);

module.exports = { feedback, notifications, reports, auditLogs };
