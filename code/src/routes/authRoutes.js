'use strict';

const { Router } = require('express');
const env = require('../config/env');
const { rateLimit } = require('../middleware/rateLimit');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const v = require('../validators/authValidators');
const c = require('../controllers/authController');

const router = Router();

// Brute-force protection: failed logins are counted per IP + email (a success clears the count);
// registrations are counted per IP.
const { loginMaxFailures, loginWindowMinutes, registerMaxPerHour } = env.rateLimit;
const loginLimiter = rateLimit({
  windowMs: loginWindowMinutes * 60000,
  max: loginMaxFailures,
  key: (req) => `${req.ip}|${String(req.body && req.body.email).trim().toLowerCase()}`,
  countIf: (res) => res.statusCode === 401,
  resetIf: (res) => res.statusCode === 200,
  code: 'TOO_MANY_LOGIN_ATTEMPTS',
});
const registerLimiter = rateLimit({
  windowMs: 60 * 60000, max: registerMaxPerHour, key: (req) => req.ip, code: 'TOO_MANY_REGISTRATIONS',
});

// Public
router.post('/register/student', registerLimiter, validate({ body: v.registerStudent }), c.registerStudent);
router.post('/register/coach', registerLimiter, validate({ body: v.registerCoach }), c.registerCoach);
router.post('/login', loginLimiter, validate({ body: v.login }), c.login);
router.post('/refresh', validate({ body: v.refresh }), c.refresh);

// Authenticated. GET /me is open to a coach awaiting approval so the app can show their status.
router.post('/logout', authenticate, validate({ body: v.logout }), c.logout);
router.get('/me', authenticate, c.me);
router.patch('/me', authenticate, authorize('profile.own'), validate({ body: v.updateMe }), c.updateMe);
router.patch('/me/password', authenticate, authorize('profile.own'), validate({ body: v.changePassword }), c.changePassword);

module.exports = router;
