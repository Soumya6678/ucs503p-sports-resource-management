'use strict';

const { Router } = require('express');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { idParam } = require('../validators/common');
const v = require('../validators/phase5Validators');
const c = require('../controllers/maintenanceController');

const router = Router();
router.use(authenticate);

router.post('/', authorize('maintenance.report'), validate({ body: v.reportDamage }), c.report);
router.get('/', authorize('maintenance.view_all'), validate({ query: v.listMaintenance }), c.listAll);
router.get('/assigned', authorize('maintenance.work'), validate({ query: v.assignedQuery }), c.listAssigned);
router.get('/my-reports', authorize('maintenance.view_own_reports'), validate({ query: v.myReports }), c.myReports);
router.get('/equipment/:id', authorize('maintenance.work', 'maintenance.view_all'), validate({ params: idParam }), c.equipmentHistory);
router.get('/:id', authorize('maintenance.view_all', 'maintenance.work', 'maintenance.view_own_reports'), validate({ params: idParam }), c.get);
router.patch('/:id/assign', authorize('maintenance.assign'), validate({ params: idParam, body: v.assign }), c.assign);
router.patch('/:id/claim', authorize('maintenance.work'), validate({ params: idParam }), c.claim);
router.patch('/:id/status', authorize('maintenance.work'), validate({ params: idParam, body: v.updateStatus }), c.updateStatus);
router.patch('/:id/close', authorize('maintenance.close'), validate({ params: idParam, body: v.close }), c.close);

module.exports = router;
