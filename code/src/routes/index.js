'use strict';

const { Router } = require('express');
const db = require('../config/db');
const { ok } = require('../utils/response');

const router = Router();

// Liveness + database connectivity check (public).
router.get('/health', async (req, res) => {
  await db.query('SELECT 1');
  ok(res, { status: 'ok', time: new Date().toISOString() });
});

router.use('/auth', require('./authRoutes'));
router.use('/roles', require('./roleRoutes'));
router.use('/users', require('./userRoutes'));
router.use('/sports', require('./sportRoutes'));
router.use('/settings', require('./settingRoutes'));

const teamRoutes = require('./teamRoutes');
router.use('/teams', teamRoutes.teams);
router.use('/invitations', teamRoutes.invitations);
router.use('/selection-events', teamRoutes.events);
router.use('/applications', teamRoutes.applications);

const equipmentRoutes = require('./equipmentRoutes');
router.use('/equipment', equipmentRoutes.equipment);
router.use('/equipment-requests', equipmentRoutes.requests);
router.use('/equipment-issues', equipmentRoutes.issues);
router.use('/equipment-returns', equipmentRoutes.returns);
router.use('/fines', equipmentRoutes.fines);

const facilityRoutes = require('./facilityRoutes');
router.use('/facilities', facilityRoutes.facilities);
router.use('/facility-blocks', facilityRoutes.blocks);
router.use('/bookings', facilityRoutes.bookings);

router.use('/maintenance', require('./maintenanceRoutes'));

const phase5 = require('./phase5Routes');
router.use('/feedback', phase5.feedback);
router.use('/notifications', phase5.notifications);
router.use('/reports', phase5.reports);
router.use('/audit-logs', phase5.auditLogs);

module.exports = router;
