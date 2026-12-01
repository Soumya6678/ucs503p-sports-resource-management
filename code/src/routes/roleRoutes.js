'use strict';

const { Router } = require('express');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { idParam } = require('../validators/common');
const v = require('../validators/userValidators');
const c = require('../controllers/adminController');

// Roles and the live permission matrix (Admin).
const router = Router();

router.get('/', authenticate, authorize('roles.manage'), c.listRoles);
router.put('/:id/permissions', authenticate, authorize('roles.manage'),
  validate({ params: idParam, body: v.rolePermissions }), c.setRolePermissions);

module.exports = router;
