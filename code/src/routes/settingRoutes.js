'use strict';

const { Router } = require('express');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const v = require('../validators/userValidators');
const c = require('../controllers/adminController');

const router = Router();
router.use(authenticate, authorize('settings.manage'));

router.get('/', c.listSettings);
router.put('/:key', validate({ params: v.settingKey, body: v.settingUpdate }), c.updateSetting);

module.exports = router;
