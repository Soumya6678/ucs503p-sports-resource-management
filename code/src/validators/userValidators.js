'use strict';

const { z, trimmed, email, password, phone, id, studentYear } = require('./common');
const { paginationFields } = require('../utils/pagination');

const ROLE = z.enum(['STUDENT', 'COACH', 'SPORTS_OFFICER', 'MAINTENANCE_STAFF', 'ADMIN']);
const GENDER = z.enum(['MALE', 'FEMALE', 'OTHER']);

const listQuery = z
  .object({
    role: ROLE.optional(),
    status: z.enum(['ACTIVE', 'PENDING_APPROVAL', 'DEACTIVATED']).optional(),
    search: z.string().trim().min(1).max(100).optional(),
    ...paginationFields,
  })
  .strict();

const studentProfile = {
  roll_number: trimmed(3, 30),
  department: trimmed(2, 100),
  year: studentYear,
  gender: GENDER,
};

/** Admin creates any kind of account. Student/coach-specific fields are checked in the service. */
const createUser = z
  .object({
    name: trimmed(2, 120),
    email,
    password,
    phone: phone.optional(),
    role: ROLE,
    roll_number: studentProfile.roll_number.optional(),
    department: studentProfile.department.optional(),
    year: studentProfile.year.optional(),
    gender: studentProfile.gender.optional(),
    sport_ids: z.array(id).min(1).max(10).optional(),
  })
  .strict();

const updateUser = z
  .object({
    name: trimmed(2, 120).optional(),
    email: email.optional(),
    phone: phone.optional(),
    roll_number: studentProfile.roll_number.optional(),
    department: studentProfile.department.optional(),
    year: studentProfile.year.optional(),
    gender: studentProfile.gender.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

/** Admin sets a new (temporary) password for someone who forgot theirs. */
const resetPassword = z.object({ new_password: password }).strict();

const setStatus = z
  .object({
    status: z.enum(['ACTIVE', 'DEACTIVATED']),
    reason: trimmed(3, 500).optional(),
  })
  .strict();

const changeRole = z.object({ role: ROLE }).strict();

const coachSports = z
  .object({
    decisions: z
      .array(z.object({ sport_id: id, status: z.enum(['APPROVED', 'REJECTED']) }).strict())
      .min(1)
      .max(20),
  })
  .strict();

const rolePermissions = z
  .object({ permissions: z.array(z.string().trim().min(3).max(60)).max(100) })
  .strict();

const sportCreate = z.object({ name: trimmed(2, 60) }).strict();
const sportUpdate = z
  .object({ name: trimmed(2, 60).optional(), is_active: z.boolean().optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');
const sportList = z.object({ include_inactive: z.enum(['true', 'false']).optional() }).strict();

const settingKey = z.object({ key: z.string().trim().min(3).max(60) }).strict();
const settingUpdate = z.object({ value: z.union([z.number(), z.string(), z.boolean()]) }).strict();

module.exports = {
  ROLE, listQuery, createUser, updateUser, setStatus, resetPassword, changeRole, coachSports, rolePermissions,
  sportCreate, sportUpdate, sportList, settingKey, settingUpdate,
};
