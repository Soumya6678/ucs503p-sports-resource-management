'use strict';

const { z } = require('zod');
const env = require('../config/env');

const trimmed = (min, max) => z.string().trim().min(min).max(max);

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'Must be a valid email address' }))
  .refine((v) => v.length <= 254, 'Email is too long');

/** Email restricted to the college domain (students and coaches). */
const collegeEmail = email.refine(
  (v) => v.endsWith(`@${env.allowedEmailDomain}`),
  `Email must be a @${env.allowedEmailDomain} address`,
);

/** 8–72 chars (bcrypt limit), at least one letter and one digit. */
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a digit');

/** 10-digit Indian mobile number, optional +91 prefix (stored without it). */
const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^\+91/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Phone must be a valid 10-digit mobile number'));

/** A positive whole-number id. Strings (URL params, query) must be plain digits: '1e3', '1.0', '-1' are rejected. */
const id = z.preprocess(
  (v) => (typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : v),
  z.number({ message: 'Must be a positive whole number' }).int().positive().max(Number.MAX_SAFE_INTEGER),
);
const idParam = z.object({ id }).strict();

/** Year of study: B.Tech years 1–4, M.Tech = 6, PhD = 7 (5 is not used; see migration 004). */
const STUDENT_YEARS = [1, 2, 3, 4, 6, 7];
const studentYear = z.coerce
  .number()
  .int()
  .refine((v) => STUDENT_YEARS.includes(v), 'Year must be 1–4, 6 (M.Tech) or 7 (PhD)');

module.exports = { z, trimmed, email, collegeEmail, password, phone, id, idParam, STUDENT_YEARS, studentYear };
