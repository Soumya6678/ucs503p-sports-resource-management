'use strict';

const { Router } = require('express');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { idParam } = require('../validators/common');
const v = require('../validators/userValidators');
const c = require('../controllers/userController');

// Admin user management. Every route needs users.manage (role changes need roles.manage).
const router = Router();
router.use(authenticate);

router.get('/', authorize('users.manage'), validate({ query: v.listQuery }), c.list);
router.post('/', authorize('users.manage'), validate({ body: v.createUser }), c.create);
router.get('/:id', authorize('users.manage'), validate({ params: idParam }), c.get);
router.put('/:id', authorize('users.manage'), validate({ params: idParam, body: v.updateUser }), c.update);
router.patch('/:id/status', authorize('users.manage'), validate({ params: idParam, body: v.setStatus }), c.setStatus);
router.patch('/:id/password', authorize('users.manage'), validate({ params: idParam, body: v.resetPassword }), c.resetPassword);
router.patch('/:id/role', authorize('roles.manage'), validate({ params: idParam, body: v.changeRole }), c.changeRole);
router.patch('/:id/coach-sports', authorize('users.manage'), validate({ params: idParam, body: v.coachSports }), c.coachSports);

module.exports = router;
