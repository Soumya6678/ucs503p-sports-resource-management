# Phase 1 – Plan

Status: **for review**. No application code is written until this plan is approved.
The business rules behind this plan are in [decisions.md](decisions.md).
As agreed, diagrams (ER, actor and flow diagrams) are produced at the end of the project.
This document describes the same content in tables and text.

---

## 1. Existing project inspection

- The project folder was empty, so the backend is built from scratch.
- Node.js v24.20.0, npm 11.19.0 and PostgreSQL 18.6 are installed.

## 2. Folder structure

```
try_claude/
├── package.json
├── .env.example                  # documented environment variables (no secrets)
├── .gitignore
├── jest.config.js
├── docs/
│   ├── decisions.md              # agreed business rules
│   ├── phase1-plan.md            # this file
│   └── api.md                    # full endpoint documentation (grows each phase)
├── db/
│   ├── migrations/               # 001_init.sql, 002_..., applied in order
│   ├── seeds/                    # roles, permissions, demo users, sample data
│   ├── migrate.js                # applies pending migrations (tracks schema_migrations)
│   ├── seed.js
│   └── reset.js                  # drop + migrate + seed (dev/test only)
├── postman/
│   └── sports-rms.postman_collection.json
├── src/
│   ├── server.js                 # starts HTTP server + scheduled jobs
│   ├── app.js                    # builds the Express app (used by tests too)
│   ├── config/                   # env loading, db pool, constants
│   ├── db/                       # transaction helper (withTransaction)
│   ├── middleware/               # authenticate, authorize(permission), validate, errorHandler, notFound
│   ├── validators/               # zod schemas per module
│   ├── routes/                   # one router per module, mounted under /api
│   ├── controllers/              # HTTP in/out only: read request, call service, send response
│   ├── services/                 # business rules and transactions
│   ├── repositories/             # SQL queries only (pg), one file per table group
│   ├── notifications/            # notification service + push provider interface (noop / FCM later)
│   ├── jobs/                     # cron jobs: request expiry, overdue, invitation expiry, event close
│   └── utils/                    # ApiError, response helpers, time helpers, pagination
└── tests/
    ├── helpers/                  # test DB reset, login helpers, factories
    ├── auth.test.js
    ├── authorization.test.js
    ├── teams.test.js
    ├── equipment.test.js
    ├── bookings.test.js
    ├── maintenance.test.js
    ├── notifications.test.js
    └── feedback.test.js
```

**Request flow:** route → `authenticate` (verifies the JWT and loads the user from the database) → `authorize('permission.code')` → `validate(schema)` → controller → service (business rules, transaction) → repository (SQL) → PostgreSQL → JSON response.

### Response format

```json
{ "success": true,  "data": { ... }, "meta": { "page": 1, "limit": 20, "total": 57 } }
{ "success": false, "error": { "code": "SLOT_UNAVAILABLE", "message": "...", "details": [ ... ] } }
```

HTTP status codes: 200/201 on success; 400 validation; 401 not authenticated; 403 forbidden; 404 not found; 409 conflict (duplicate or overlap); 422 business-rule violation; 500 unexpected.

## 3. Role–permission matrix (seed data)

| Permission code | STU | COACH | OFFICER | MAINT | ADMIN |
|---|:-:|:-:|:-:|:-:|:-:|
| `profile.own` | ✔ | ✔ | ✔ | ✔ | ✔ |
| `equipment.view` | ✔ | ✔ | ✔ | ✔ | ✔ |
| `equipment.manage` (add/edit/archive) | | | ✔ | | ✔ |
| `equipment.request` | ✔ | ✔ | | | |
| `equipment.requests.view_all` | | | ✔ | | ✔ |
| `equipment.issue` / `equipment.return` | | | ✔ | | ✔* |
| `fines.manage` | | | ✔ | | ✔ |
| `facility.view` | ✔ | ✔ | ✔ | ✔ (read-only) | ✔ |
| `facility.manage` (add/edit/block) | | | ✔ | | ✔ |
| `booking.create` / `booking.own` | ✔ | ✔ | | | |
| `booking.view_all` / `booking.manage` (cancel, no-show) | | | ✔ | | ✔ |
| `team.manage_own` (create teams, auditions, decisions, invites) | | ✔ | | | |
| `team.view_all` / `team.reassign` | | | | | ✔ |
| `audition.apply` / `invitation.respond` | ✔ | | | | |
| `maintenance.report` | ✔ | ✔ | ✔ | | |
| `maintenance.view_own_reports` | ✔ | ✔ | | | |
| `maintenance.view_all` / `maintenance.assign` / `maintenance.close` | | | ✔ | | ✔ |
| `maintenance.work` (view assigned, claim, update status) | | | | ✔ | |
| `feedback.submit` | ✔ | ✔ | ✔ | ✔ | |
| `feedback.view_all` / `feedback.respond` | | | ✔ | | ✔ |
| `notification.send_coach` (limited audiences) | | ✔ | | | |
| `notification.send_any` | | | ✔ | | ✔ |
| `reports.view` | | | ✔ | | ✔ |
| `users.manage` / `roles.manage` / `settings.manage` / `sports.manage` | | | | | ✔ |
| `audit.view` | | | | | ✔ |

\* Admin gets issue/return by default; it can be removed through `role_permissions`.
Ownership checks (e.g. "this coach owns this team", "this booking is mine") are done in the services on top of these permissions.

## 4. Database tables

All tables have `created_at` and, where rows change, `updated_at` (`timestamptz`, default `now()`).
Status columns use CHECK constraints listing the allowed values.

### Users and access
| Table | Key columns | Constraints / notes |
|---|---|---|
| `roles` | `role_id`, `code` (STUDENT…ADMIN), `name` | `code` unique |
| `permissions` | `permission_id`, `code`, `description` | `code` unique |
| `role_permissions` | `role_id`, `permission_id` | PK (role_id, permission_id) |
| `users` | `user_id`, `name`, `email`, `password_hash`, `role_id`, `phone`, `account_status` (ACTIVE / PENDING_APPROVAL / DEACTIVATED), `token_version`, `booking_banned_until` | unique index on `lower(email)` |
| `student_profiles` | `user_id` (PK, FK), `roll_number`, `department`, `year` (1–5), `gender` | `roll_number` unique |
| `sports` | `sport_id`, `name`, `is_active` | `name` unique |
| `coach_sports` | `coach_id`, `sport_id`, `status` (PENDING / APPROVED / REJECTED), `approved_by` | PK (coach_id, sport_id) |
| `refresh_tokens` | `token_id`, `user_id`, `token_hash`, `expires_at`, `revoked_at`, `replaced_by` | index on `user_id` |

### Teams and selection
| Table | Key columns | Constraints / notes |
|---|---|---|
| `teams` | `team_id`, `name`, `sport_id`, `coach_id`, `description`, `max_members`, `status` | unique (sport_id, lower(name)) |
| `team_members` | `membership_id`, `team_id`, `student_id`, `status` (ACTIVE / REMOVED / LEFT), `joined_via` (AUDITION / DIRECT_INVITE), `joined_at`, `ended_at` | partial unique (team_id, student_id) WHERE status = 'ACTIVE' |
| `selection_events` | `event_id`, `team_id`, `venue`, `event_date`, `start_time`, `description`, `registration_deadline`, `eligible_genders[]`, `eligible_years[]`, `exclude_current_members`, `status` (DRAFT / OPEN / CLOSED / FINALIZED / CANCELLED), `created_by` | deadline ≤ event start |
| `team_applications` | `application_id`, `event_id`, `student_id`, `status` (APPLIED / WITHDRAWN / SELECTED / REJECTED), `decided_by`, `decided_at`, `remarks` | unique (event_id, student_id) |
| `team_invitations` | `invitation_id`, `team_id`, `student_id`, `application_id` (nullable), `status` (PENDING / ACCEPTED / DECLINED / EXPIRED / CANCELLED), `expires_at`, `invited_by`, `responded_at` | partial unique (team_id, student_id) WHERE status = 'PENDING' |

### Equipment
| Table | Key columns | Constraints / notes |
|---|---|---|
| `equipment` | `equipment_id`, `name`, `sport_id`, `category`, `description`, `total_quantity`, `available_quantity`, `issued_quantity`, `maintenance_quantity`, `max_per_student`, `max_per_team`, `replacement_cost`, `status` (ACTIVE / ARCHIVED) | CHECK all quantities ≥ 0 and `total = available + issued + maintenance` |
| `equipment_requests` | `request_id`, `user_id`, `team_id` (coach requests), `equipment_id`, `requested_quantity`, `status` (ACCEPTED / WAITLISTED / ISSUED / CANCELLED / EXPIRED), `requester_role`, `expires_at`, `remarks` | quantity > 0; index (status, equipment_id) |
| `equipment_issues` | `issue_id`, `request_id` (unique), `user_id`, `equipment_id`, `issued_quantity`, `returned_quantity`, `written_off_quantity`, `issued_by`, `issued_at`, `due_at`, `status` (ACTIVE / PARTIALLY_RETURNED / RETURNED / OVERDUE / LOST) | `returned + written_off ≤ issued` |
| `equipment_returns` | `return_id`, `issue_id`, `quantity`, `outcome` (GOOD / DAMAGED / DESTROYED), `received_by`, `returned_at`, `remarks` | quantity > 0 |
| `fines` | `fine_id`, `user_id`, `issue_id`, `return_id`, `amount`, `reason`, `status` (UNPAID / PAID / WAIVED), `imposed_by`, `settled_by`, `settled_at` | amount ≥ 0 |

### Facilities
| Table | Key columns | Constraints / notes |
|---|---|---|
| `facilities` | `facility_id`, `name`, `sport_id` (nullable), `location`, `description`, `capacity`, `status` (ACTIVE / INACTIVE) | `name` unique |
| `facility_blocks` | `block_id`, `facility_id`, `starts_at`, `ends_at` (null = open-ended), `reason`, `created_by`, `lifted_at`, `lifted_by` | – |
| `bookings` | `booking_id`, `user_id`, `facility_id`, `team_id`, `starts_at`, `ends_at`, `status` (CONFIRMED / CANCELLED / CANCELLED_BY_BLOCK / NO_SHOW / COMPLETED), `cancelled_by`, `cancel_reason` | **EXCLUDE USING gist (facility_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE status = 'CONFIRMED'** (needs `btree_gist`) |

`booking_date / start_time / end_time` from the spec are stored as two `timestamptz` values, which makes the overlap constraint possible. The API still accepts and returns `date`, `start_time` and `end_time`.

### Maintenance, feedback, notifications, audit, settings
| Table | Key columns | Constraints / notes |
|---|---|---|
| `maintenance_requests` | `maintenance_id`, `equipment_id` / `facility_id` (exactly one), `quantity`, `source` (REPORT / RETURN_INSPECTION), `return_id`, `reported_by`, `assigned_to`, `issue_description`, `status`, `repair_remarks`, `reported_at`, `completed_at`, `closed_by`, `closed_at` | CHECK exactly one target set |
| `maintenance_history` | `history_id`, `maintenance_id`, `from_status`, `to_status`, `changed_by`, `remarks`, `changed_at` | append-only |
| `feedback` | `feedback_id`, `user_id`, `feedback_type`, `subject`, `description`, `rating` (1–5), `status`, `response`, `responded_by`, `responded_at` | – |
| `notifications` | `notification_id`, `title`, `message`, `notification_type`, `audience_type`, `audience_ref`, `created_by`, `related_entity`, `related_id` | – |
| `notification_recipients` | `notification_id`, `user_id`, `is_read`, `read_at`, `push_status` (NOT_SENT / SENT / FAILED) | PK (notification_id, user_id) |
| `audit_logs` | `audit_id`, `actor_id`, `action`, `entity_type`, `entity_id`, `before_data` jsonb, `after_data` jsonb, `ip_address`, `created_at` | append-only; index (entity_type, entity_id) |
| `system_settings` | `key`, `value` jsonb, `description`, `updated_by` | e.g. `booking.open_time`, `request.expiry_days` |
| `schema_migrations` | `version`, `applied_at` | used by the migration runner |

**Changes compared with the original table list, and why:**
- Added `student_profiles`, `sports` and `coach_sports` for the Thapar-only registration, gender/year filters and coach sport approval.
- Added `team_invitations`, because a membership is only created after the student accepts.
- Added `fines` and `facility_blocks`, for the agreed fine and time-window blocking rules.
- Added `refresh_tokens` and `system_settings`.
- The equipment `condition` column was replaced by `issued_quantity` and `maintenance_quantity` counters. A single "condition" value on a pool of 20 balls has no clear meaning.
- `user_notifications` is named `notification_recipients`.

### Concurrency
- Stock changes run in one transaction with `SELECT … FOR UPDATE` on the equipment row. The CHECK constraints are a second line of defence.
- Bookings rely on the exclusion constraint. Two simultaneous requests for the same slot cannot both succeed; the loser gets `409 SLOT_UNAVAILABLE`.
- Per-student limits (one item per sport, one booking per facility per day) take a transaction-level advisory lock on the user, so parallel requests from the same user can't both pass.

## 5. API endpoints

The full documentation for each endpoint (body, validation, tables, logic, responses, errors) is written in `docs/api.md` as each module is implemented. Summary:

**Auth** — `POST /api/auth/register/student`, `POST /api/auth/register/coach`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `GET /api/auth/me`, `PATCH /api/auth/me` (allowed profile fields), `PATCH /api/auth/me/password`

**Users (Admin)** — `GET /api/users`, `POST /api/users`, `GET /api/users/:id`, `PUT /api/users/:id`, `PATCH /api/users/:id/status`, `PATCH /api/users/:id/role`, `PATCH /api/users/:id/coach-sports` (approve/reject), `GET /api/roles`, `PUT /api/roles/:id/permissions`

**Sports** — `GET /api/sports` (all), `POST /api/sports`, `PUT /api/sports/:id` (Admin)

**Teams** — `POST /api/teams`, `GET /api/teams` (coach: own, admin: all), `GET /api/teams/my` (student), `GET /api/teams/:id`, `PUT /api/teams/:id`, `PATCH /api/teams/:id/coach` (Admin reassign), `GET /api/teams/:id/members`, `DELETE /api/teams/:id/members/:studentId`

**Invitations** — `POST /api/teams/:id/invitations` (direct invite), `GET /api/invitations/my`, `PATCH /api/invitations/:id/respond` (accept/decline), `PATCH /api/invitations/:id/cancel` (coach)

**Selection events** — `POST /api/selection-events`, `GET /api/selection-events` (students see open + eligible), `GET /api/selection-events/:id`, `PUT /api/selection-events/:id`, `PATCH /api/selection-events/:id/status` (open/close/finalize/cancel), `POST /api/selection-events/:id/apply`, `DELETE /api/selection-events/:id/apply` (withdraw), `GET /api/selection-events/:id/applicants` (with count), `GET /api/applications/my`, `PATCH /api/applications/:id/decision`

**Equipment** — `GET /api/equipment` (search, sport, category, available-only, pagination), `GET /api/equipment/:id`, `POST /api/equipment`, `PUT /api/equipment/:id`, `PATCH /api/equipment/:id/stock` (add or remove units, with a reason), `DELETE /api/equipment/:id` (archive)

**Equipment requests** — `POST /api/equipment-requests`, `GET /api/equipment-requests` (officer queue: filters, coach-first order), `GET /api/equipment-requests/my`, `GET /api/equipment-requests/:id`, `PATCH /api/equipment-requests/:id/cancel`

**Issues / returns / fines** — `POST /api/equipment-issues`, `GET /api/equipment-issues` (filters incl. overdue), `GET /api/equipment-issues/my`, `PATCH /api/equipment-issues/:id/lost`, `POST /api/equipment-returns`, `GET /api/fines`, `GET /api/fines/my`, `PATCH /api/fines/:id` (paid/waived)

**Facilities** — `GET /api/facilities`, `GET /api/facilities/:id`, `POST /api/facilities`, `PUT /api/facilities/:id`, `POST /api/facilities/:id/blocks`, `GET /api/facilities/:id/blocks`, `PATCH /api/facility-blocks/:id/lift`

**Bookings** — `GET /api/bookings/availability?facility_id&date`, `POST /api/bookings`, `GET /api/bookings/my`, `GET /api/bookings` (officer/admin filters), `GET /api/bookings/:id`, `PATCH /api/bookings/:id/cancel`, `PATCH /api/bookings/:id/no-show`

**Maintenance** — `POST /api/maintenance` (damage report), `GET /api/maintenance` (officer/admin), `GET /api/maintenance/my-reports`, `GET /api/maintenance/assigned`, `GET /api/maintenance/:id` (with history), `PATCH /api/maintenance/:id/assign`, `PATCH /api/maintenance/:id/claim`, `PATCH /api/maintenance/:id/status`, `PATCH /api/maintenance/:id/close`, `GET /api/equipment/:id/maintenance-history`

**Feedback** — `POST /api/feedback`, `GET /api/feedback/my`, `GET /api/feedback`, `PATCH /api/feedback/:id/respond`

**Notifications** — `GET /api/notifications` (own, with unread count), `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`, `POST /api/notifications` (audience checked per role)

**Reports** — `GET /api/reports/dashboard` (role-specific numbers), `/equipment`, `/bookings`, `/maintenance`, `/users`, `/fines`

**Admin** — `GET /api/settings`, `PUT /api/settings/:key`, `GET /api/audit-logs`

## 6. Main workflows (text form; diagrams later)

1. **Student equipment request:** authenticate → check per-sport limit, overdue items and unpaid fines (with a lock on the user) → check the equipment is active and quantity ≤ max → status `ACCEPTED` if stock is available now, otherwise `WAITLISTED` → `expires_at = now + 3 days` → notify → return the request.
2. **Issue:** lock the request and the equipment row → request is ACCEPTED/WAITLISTED and not expired → quantity: full for students, 1..requested for coaches → available stock is enough → create the issue (due 18:00 next day) → move units available → issued → request `ISSUED` → audit and notify.
3. **Return:** lock the issue and the equipment row → quantity ≤ outstanding → GOOD / DAMAGED / DESTROYED → stock counters → fine (if damaged or destroyed) → maintenance request (if damaged) → issue status → audit and notify.
4. **Booking:** validate the times against operating hours, the 30-minute grid, maximum length and advance window by role → facility is active and not blocked in that window → user isn't banned → per-day limit (students) / team ownership (coaches) → insert `CONFIRMED`. An exclusion-constraint violation becomes `409 SLOT_UNAVAILABLE` → notify.
5. **Audition to team:** coach creates event (DRAFT) → opens it (students notified) → students apply or withdraw → deadline closes it → coach selects or rejects → selection creates an invitation → student accepts (membership created if the team isn't full) or declines; unanswered invitations expire → coach finalizes.
6. **Maintenance:** report → units available → maintenance → officer assigns or staff claims → IN_PROGRESS → REPAIRED / IRREPARABLE (staff) → officer closes → units go back to available, or are written off.

## 7. Phase plan and how each phase is checked

| Phase | Output | Check |
|---|---|---|
| 2 Database | migrations, seeds, `npm run db:reset` | migrate twice (no errors, idempotent); constraint tests |
| 3 Auth | register/login/refresh/logout/me, middleware | `npm test -- auth authorization` |
| 4 Core | users, sports, teams, selection, equipment, issue/return, facilities, bookings | module test files |
| 5 Remaining | maintenance, feedback, notifications, reports, audit, jobs | module test files |
| 6 Integration | full test suite + Postman collection | `npm test` all green |
| 7 Handover | diagrams (asked first), api.md, setup guide, feature summary | – |
