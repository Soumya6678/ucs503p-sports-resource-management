'use strict';

const { Router } = require('express');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { idParam } = require('../validators/common');
const v = require('../validators/userValidators');
const c = require('../controllers/adminController');

const router = Router();

// Public: the registration screen needs the list of active sports.
// ?include_inactive=true additionally requires an Admin token.
router.get('/', validate({ query: v.sportList }), (req, res, next) => {
  if (req.valid.query.include_inactive !== 'true') return next();
  return authenticate(req, res, (err) => (err ? next(err) : authorize('sports.manage')(req, res, next)));
}, c.listSports);

router.post('/', authenticate, authorize('sports.manage'), validate({ body: v.sportCreate }), c.createSport);
router.put('/:id', authenticate, authorize('sports.manage'), validate({ params: idParam, body: v.sportUpdate }), c.updateSport);

module.exports = router;
