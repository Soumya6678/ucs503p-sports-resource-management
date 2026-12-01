'use strict';

const { z, trimmed, email, collegeEmail, password, phone, id, studentYear } = require('./common');

const registerStudent = z
  .object({
    name: trimmed(2, 120),
    email: collegeEmail,
    password,
    phone,
    roll_number: trimmed(3, 30),
    department: trimmed(2, 100),
    year: studentYear,
    gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
  })
  .strict();

const registerCoach = z
  .object({
    name: trimmed(2, 120),
    email: collegeEmail,
    password,
    phone,
    sport_ids: z.array(id).min(1, 'Choose at least one sport').max(10),
  })
  .strict();

const login = z
  .object({
    email,
    password: z.string().min(1).max(200),
  })
  .strict();

const refresh = z.object({ refresh_token: z.string().min(20).max(200) }).strict();

// The session to end is taken from the access token, so no refresh token is needed here.
const logout = z
  .object({
    all_devices: z.boolean().optional().default(false),
  })
  .strict();

/** Fields a user may change on their own profile. Role, email, status etc. are not accepted. */
const updateMe = z
  .object({
    name: trimmed(2, 120).optional(),
    phone: phone.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

const changePassword = z
  .object({
    current_password: z.string().min(1).max(200),
    new_password: password,
  })
  .strict()
  .refine((v) => v.current_password !== v.new_password, {
    message: 'New password must be different from the current password',
    path: ['new_password'],
  });

module.exports = { registerStudent, registerCoach, login, refresh, logout, updateMe, changePassword };
