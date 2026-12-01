'use strict';

const { Router } = require('express');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { idParam } = require('../validators/common');
const v = require('../validators/equipmentValidators');
const c = require('../controllers/equipmentController');

// ---------------------------------------------------------------- /api/equipment
const equipment = Router();
equipment.use(authenticate);
equipment.get('/', authorize('equipment.view'), validate({ query: v.listEquipment }), c.list);
equipment.get('/:id', authorize('equipment.view'), validate({ params: idParam }), c.get);
equipment.post('/', authorize('equipment.manage'), validate({ body: v.createEquipment }), c.create);
equipment.put('/:id', authorize('equipment.manage'), validate({ params: idParam, body: v.updateEquipment }), c.update);
equipment.patch('/:id/stock', authorize('equipment.manage'), validate({ params: idParam, body: v.adjustStock }), c.adjustStock);
equipment.delete('/:id', authorize('equipment.manage'), validate({ params: idParam }), c.archive);

// ---------------------------------------------------------------- /api/equipment-requests
const requests = Router();
requests.use(authenticate);
requests.post('/', authorize('equipment.request'), validate({ body: v.createRequest }), c.createRequest);
requests.get('/', authorize('equipment.requests.view_all'), validate({ query: v.listRequests }), c.listRequests);
requests.get('/my', authorize('equipment.request'), validate({ query: v.myRequests }), c.myRequests);
requests.get('/:id', authorize('equipment.request', 'equipment.requests.view_all'), validate({ params: idParam }), c.getRequest);
requests.patch('/:id/cancel', authorize('equipment.request'), validate({ params: idParam }), c.cancelRequest);

// ---------------------------------------------------------------- /api/equipment-issues
const issues = Router();
issues.use(authenticate);
issues.post('/', authorize('equipment.issue'), validate({ body: v.issue }), c.issue);
issues.get('/', authorize('equipment.issue', 'equipment.requests.view_all'), validate({ query: v.listIssues }), c.listIssues);
issues.get('/my', authorize('equipment.request'), validate({ query: v.myIssues }), c.myIssues);
issues.get('/:id', authorize('equipment.request', 'equipment.issue'), validate({ params: idParam }), c.getIssue);
issues.patch('/:id/lost', authorize('equipment.return'), validate({ params: idParam, body: v.markLost }), c.markLost);

// ---------------------------------------------------------------- /api/equipment-returns
const returns = Router();
returns.use(authenticate);
returns.post('/', authorize('equipment.return'), validate({ body: v.returnItems }), c.recordReturn);

// ---------------------------------------------------------------- /api/fines
const fines = Router();
fines.use(authenticate);
fines.get('/', authorize('fines.manage'), validate({ query: v.listFines }), c.listFines);
fines.get('/my', authorize('equipment.request'), validate({ query: v.myFines }), c.myFines);
fines.patch('/:id', authorize('fines.manage'), validate({ params: idParam, body: v.settleFine }), c.settleFine);

module.exports = { equipment, requests, issues, returns, fines };
