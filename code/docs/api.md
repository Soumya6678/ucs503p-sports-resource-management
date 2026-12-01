# API Reference

Base URL: `http://localhost:3000/api`. All bodies are JSON.
This file grows as each module is built.

## Conventions

**Success**

```json
{ "success": true, "data": { }, "meta": { "page": 1, "limit": 20, "total": 57 } }
```

**Error**

```json
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "…", "details": [ { "field": "email", "message": "…" } ] } }
```

| Status | When |
|---|---|
| 400 | Validation failed (`VALIDATION_ERROR`, `INVALID_JSON`), or a bad value such as a wrong current password |
| 401 | Not authenticated: `TOKEN_MISSING`, `TOKEN_INVALID`, `TOKEN_EXPIRED`, `TOKEN_REVOKED`, `ACCOUNT_DEACTIVATED`, `INVALID_CREDENTIALS`, `REFRESH_TOKEN_INVALID` |
| 403 | Authenticated but not allowed: `FORBIDDEN`, `ACCOUNT_PENDING` (coach awaiting approval), `ACCOUNT_DEACTIVATED` at login |
| 404 | `NOT_FOUND`, `ROUTE_NOT_FOUND` |
| 409 | Duplicate or overlapping record (`EMAIL_TAKEN`, `ROLL_NUMBER_TAKEN`, `DUPLICATE`, …) |
| 413 | `PAYLOAD_TOO_LARGE` (bodies are limited to 100 KB) |
| 422 | Valid request that breaks a business rule |
| 429 | `TOO_MANY_LOGIN_ATTEMPTS` (10 failed logins per IP + email in 15 min; a success resets it), `TOO_MANY_REGISTRATIONS` (20 per IP per hour). A `Retry-After` header gives the seconds to wait |
| 500 | `INTERNAL_ERROR` (no internal details are exposed) |

**IDs in URLs and bodies** must be positive whole numbers. Values such as `1e3`, `1.0` or `-1` are rejected with 400.

**Authentication.** Send `Authorization: Bearer <access_token>`.
The access token lasts 1 hour. Use `POST /auth/refresh` to get a new pair.
The token only identifies the user and session. Role, account status and permissions are re-read from the database on every request, so a change by an Admin applies immediately.

**Unknown fields.** Request bodies reject unknown fields with 400. For example, sending `role` at registration or in `PATCH /auth/me` is refused.

**IDs** are numbers. **Timestamps** are ISO-8601 in UTC (`2026-11-28T16:31:59.971Z`).
The business time zone is Asia/Kolkata.

---

## Auth

### POST /auth/register/student
| | |
|---|---|
| Auth | Public |
| Body | `name` (2–120), `email` (must end `@thapar.edu`, stored lower-case), `password` (8–72, at least one letter and one digit), `phone` (10-digit Indian mobile, `+91`/spaces allowed), `roll_number` (3–30), `department` (2–100), `year` (1–4 for B.Tech, 6 = M.Tech, 7 = PhD; 5 is not accepted), `gender` (`MALE`\|`FEMALE`\|`OTHER`) |
| Tables | `users`, `student_profiles`, `audit_logs` (insert) |
| Logic | Checks email and roll number are unused, hashes the password with bcrypt, creates an `ACTIVE` student and their profile in one transaction, and writes `USER_REGISTERED` to the audit log |
| 201 | `{ user: {user_id, name, email, phone, role, account_status, student_profile{…}, …}, message }` |
| Errors | 400 `VALIDATION_ERROR`; 409 `EMAIL_TAKEN`, `ROLL_NUMBER_TAKEN` |

### POST /auth/register/coach
| | |
|---|---|
| Auth | Public |
| Body | `name`, `email` (`@thapar.edu`), `password`, `phone`, `sport_ids` (1–10 existing active sport ids) |
| Tables | `users`, `coach_sports`, `audit_logs`, `notifications`, `notification_recipients` |
| Logic | Creates the coach as `PENDING_APPROVAL` with each sport `PENDING`, and notifies every active Admin (`COACH_APPROVAL_REQUIRED`). The coach can log in and call `GET /auth/me`; every other endpoint returns 403 `ACCOUNT_PENDING` until an Admin approves the account |
| 201 | `{ user: {…, account_status: "PENDING_APPROVAL", coach_sports: [{sport_id, name, status}]}, message }` |
| Errors | 400 `VALIDATION_ERROR`, `INVALID_SPORT` (with `details.sport_ids`); 409 `EMAIL_TAKEN` |

### POST /auth/login
| | |
|---|---|
| Auth | Public |
| Body | `email`, `password` |
| Tables | `users` (read, `last_login_at`), `refresh_tokens` (insert) |
| Logic | Unknown email and wrong password give the same error, and take the same time, so the response doesn't reveal whether an account exists. Account status is checked only after the password matches. Each login starts a new session |
| 200 | `{ token_type: "Bearer", access_token, access_token_expires_at, refresh_token, refresh_token_expires_at, user: {…profile} }` |
| Errors | 400 `VALIDATION_ERROR`; 401 `INVALID_CREDENTIALS`; 403 `ACCOUNT_DEACTIVATED` |

### POST /auth/refresh
| | |
|---|---|
| Auth | Public (refresh token in body) |
| Body | `refresh_token` |
| Tables | `refresh_tokens` (row locked, rotated), `users` |
| Logic | Issues a new access token and a new refresh token, and revokes the old refresh token. **If an already-used refresh token is presented again, the whole session is revoked**, because it may have been stolen |
| 200 | Same token fields as login (no `user`) |
| Errors | 401 `REFRESH_TOKEN_INVALID` (unknown, expired, reused), `ACCOUNT_DEACTIVATED` |

### POST /auth/logout
| | |
|---|---|
| Auth | Any authenticated user |
| Body | `all_devices` (boolean, optional, default `false`) |
| Tables | `refresh_tokens`, `users.token_version` (when `all_devices`), `audit_logs` |
| Logic | Ends the current session, and its access token stops working immediately. With `all_devices: true`, every session of the user is ended |
| 200 | `{ message }` |
| Errors | 401 |

### GET /auth/me
| | |
|---|---|
| Auth | Any authenticated user, including a coach awaiting approval |
| 200 | Profile plus `student_profile` (students), `coach_sports` (coaches) and `permissions` (the live permission codes) |

### PATCH /auth/me
| | |
|---|---|
| Auth | Permission `profile.own`, account must be `ACTIVE` |
| Body | at least one of `name`, `phone`. Nothing else is accepted (role, email, status, year and similar fields are Admin-managed) |
| Tables | `users`, `audit_logs` (`PROFILE_UPDATED`, with before and after values) |
| 200 | Updated profile (same shape as `GET /auth/me`) |
| Errors | 400 `VALIDATION_ERROR`; 403 `ACCOUNT_PENDING` |

### PATCH /auth/me/password
| | |
|---|---|
| Auth | Permission `profile.own` |
| Body | `current_password`, `new_password` (same rules as registration, must differ from the current one) |
| Tables | `users` (hash, `token_version`), `refresh_tokens` (all revoked), `audit_logs` |
| Logic | Verifies the current password, stores the new hash and ends every session. The user must log in again |
| 200 | `{ message }` |
| Errors | 400 `WRONG_PASSWORD`, `VALIDATION_ERROR` |

---

## Roles

### GET /roles
| | |
|---|---|
| Auth | Permission `roles.manage` (Admin) |
| Tables | `roles`, `role_permissions`, `permissions` |
| 200 | `{ roles: [{role_id, code, name, permissions: [code]}], permissions: [{permission_id, code, description}] }` |

---

## Health

### GET /health
Public. Returns `{ status: "ok", time }` once the database answers.

---

# Phase 4 endpoints

Shared notes for this section:
- **Lists** accept `page` (default 1) and `limit` (default 20, max 100), and return `meta: {page, limit, total, pages}`.
- **Dates** are `YYYY-MM-DD` and **times** `HH:mm` (24-hour), both in local time (Asia/Kolkata). Date-times are ISO-8601 with an offset, e.g. `2026-12-05T18:00:00+05:30`.
- **"Perm"** is the permission required. All endpoints below need a valid access token unless they are marked Public.

## Users (Admin)

| Method & URL | Perm | Body / query | What it does | Main errors |
|---|---|---|---|---|
| `GET /users` | users.manage | `role`, `status`, `search` (name/email/roll no.), page | Paginated user list with student fields | 400 |
| `POST /users` | users.manage | `name, email, password, role, phone?`; students: `roll_number, department, year, gender`; coaches: `sport_ids` | Creates an ACTIVE account of any role. Students and coaches must use `@thapar.edu`; coach sports are approved straight away. Audited | 400, 409 `EMAIL_TAKEN`/`ROLL_NUMBER_TAKEN` |
| `GET /users/:id` | users.manage | – | Full profile | 404 `USER_NOT_FOUND` |
| `PUT /users/:id` | users.manage | `name, email, phone, roll_number, department, year, gender` (any) | Edits a user. A new email ends their sessions. Audited with before/after values | 409, 422 `NOT_A_STUDENT` |
| `PATCH /users/:id/status` | users.manage | `status: ACTIVE\|DEACTIVATED`, `reason?` | Deactivating ends sessions and cancels future bookings, open requests and pending invitations (counts returned in `released`) | 422 `CANNOT_CHANGE_SELF`, `LAST_ADMIN`, `USE_COACH_APPROVAL`, `NO_CHANGE` |
| `PATCH /users/:id/password` | users.manage | `new_password` (registration rules) | Sets a temporary password for someone who forgot theirs. Ends all their sessions and notifies them; audited as `PASSWORD_RESET` without the password | 422 `CANNOT_CHANGE_SELF` (use `PATCH /auth/me/password`); 404 `USER_NOT_FOUND` |
| `PATCH /users/:id/role` | roles.manage | `role` | Changes the role, ends sessions, notifies the user. Audited | 422 `CANNOT_CHANGE_SELF`, `LAST_ADMIN`, `COACH_HAS_TEAMS`, `PROFILE_REQUIRED`, `COACH_SPORT_REQUIRED` |
| `PATCH /users/:id/coach-sports` | users.manage | `decisions: [{sport_id, status: APPROVED\|REJECTED}]` | Approves or rejects a coach's sports. One approval activates a pending coach; rejecting all of them deactivates the registration. The coach is notified | 422 `NOT_A_COACH`, `COACH_HAS_TEAMS`; 400 `INVALID_SPORT` |
| `GET /roles` | roles.manage | – | Roles with their live permissions, and all permission codes | – |
| `PUT /roles/:id/permissions` | roles.manage | `permissions: [code]` | Replaces a role's permissions; takes effect on the next request. Audited | 400 `UNKNOWN_PERMISSION`; 422 `ADMIN_LOCKOUT` |

## Sports and settings

| Method & URL | Perm | Body / query | What it does |
|---|---|---|---|
| `GET /sports` | **Public** | `include_inactive=true` (needs sports.manage) | Active sports, for the registration screen |
| `POST /sports` | sports.manage | `name` | Adds a sport (409 `SPORT_EXISTS`) |
| `PUT /sports/:id` | sports.manage | `name?`, `is_active?` | Renames or (de)activates a sport |
| `GET /settings` | settings.manage | – | All configurable business numbers |
| `PUT /settings/:key` | settings.manage | `value` | Same type as the current value; numbers must be positive whole numbers; times `HH:mm`; opening time must stay before closing time. Audited |

## Teams

| Method & URL | Perm | Body / query | What it does | Main errors |
|---|---|---|---|---|
| `POST /teams` | team.manage_own | `name, sport_id, description?, max_members?` | Creates a team managed by the calling coach. The sport must be one of their approved sports | 403 `SPORT_NOT_APPROVED`; 409 `TEAM_NAME_TAKEN` |
| `GET /teams` | team.manage_own / team.view_all | `sport_id, status, coach_id` (admin), page | Coach: own teams. Admin: all teams | – |
| `GET /teams/my` | audition.apply | – | Student's active teams, with coach name, email and phone (empty list if none) | – |
| `GET /teams/:id` | coach (own), admin, member student | – | Team detail with `member_count` | 403 `NOT_YOUR_TEAM`; 404 |
| `PUT /teams/:id` | team.manage_own (own team) | `name, description, max_members, status` | Edits or archives a team | 422 `MAX_BELOW_MEMBERS`, `TEAM_HAS_OPEN_EVENTS` |
| `PATCH /teams/:id/coach` | team.reassign | `coach_id` | Reassigns the team to another coach approved for the sport; both coaches are notified | 422 `INVALID_COACH` |
| `GET /teams/:id/members` | coach (own), admin, member | `include_past=true` (coach/admin) | Members with student details; past members show status REMOVED/LEFT. Students see teammates' name, department and year only, without email, phone, roll number or gender | – |
| `DELETE /teams/:id/members/:studentId` | own coach or team.reassign | – | Marks the membership `REMOVED` (kept as history) and notifies the student | 404 `MEMBER_NOT_FOUND` |
| `POST /teams/:id/invitations` | team.manage_own (own team) | `student_id` | Invites a student directly, without an audition. Expires after `team.invitation_expiry_days` | 409 `INVITATION_PENDING`; 422 `ALREADY_MEMBER`, `STUDENT_INACTIVE` |
| `GET /teams/:id/invitations` | coach (own) / admin | `status` | The team's invitations | – |

## Invitations

| Method & URL | Perm | Body | What it does | Main errors |
|---|---|---|---|---|
| `GET /invitations/my` | invitation.respond | `status?` | Student's invitations (overdue ones shown as EXPIRED) | – |
| `PATCH /invitations/:id/respond` | invitation.respond (own) | `response: ACCEPT\|DECLINE` | **Accepting is the only way a membership is created.** Team capacity is checked with the team row locked. The coach is notified | 422 `INVITATION_NOT_PENDING`, `TEAM_FULL`, `ALREADY_MEMBER`, `TEAM_ARCHIVED` |
| `PATCH /invitations/:id/cancel` | team.manage_own (own team) | – | Coach withdraws a pending invitation | 422 |

## Auditions (selection events) and applications

Lifecycle: `DRAFT → OPEN → CLOSED → FINALIZED`, or `CANCELLED`. An OPEN audition becomes CLOSED automatically once its `registration_deadline` passes.

| Method & URL | Perm | Body / query | What it does | Main errors |
|---|---|---|---|---|
| `POST /selection-events` | team.manage_own (own team) | `team_id, title, venue, event_date, start_time, registration_deadline, description?, eligible_genders?, eligible_years?, exclude_current_members? (true), publish? (true)` | Creates the audition. When published, every eligible active student is notified (`AUDITION_ANNOUNCED`) | 400 `INVALID_SCHEDULE` (past date, or deadline after the start); 403 `NOT_YOUR_TEAM` |
| `GET /selection-events` | coach / admin / student | `team_id, sport_id, status`, page | Coach: own teams' auditions. Admin: all. Student: OPEN auditions they are eligible for, plus ones they applied to, with `my_application_status` | – |
| `GET /selection-events/:id` | same | – | Coach/admin also see `applicant_count`. Students also see `eligible` and `my_application` | 404 |
| `PUT /selection-events/:id` | own coach | any event field | Only while DRAFT/OPEN. Changing date/time/venue notifies applicants | 422 `EVENT_LOCKED` |
| `PATCH /selection-events/:id/status` | own coach | `action: OPEN\|CLOSE\|FINALIZE\|CANCEL` | OPEN publishes and notifies students. FINALIZE rejects every undecided applicant and notifies them. CANCEL notifies applicants and withdraws pending invitations | 422 `INVALID_TRANSITION` |
| `POST /selection-events/:id/apply` | audition.apply | – | Applies (or re-applies after withdrawing). Checks the event is OPEN and the student matches the gender/year/membership rules | 409 `ALREADY_APPLIED`; 422 `EVENT_NOT_OPEN`, `NOT_ELIGIBLE` |
| `DELETE /selection-events/:id/apply` | audition.apply | – | Withdraws while the event is OPEN | 422 `CANNOT_WITHDRAW` |
| `GET /selection-events/:id/applicants` | own coach / admin | `status?` | `{ total_applicants, counts{APPLIED, SELECTED, …}, applicants[] }` with student details | 403 |
| `GET /applications/my` | audition.apply | – | Student's applications with the event, team and invitation status | – |
| `PATCH /applications/:id/decision` | own coach only | `decision: SELECT\|REJECT`, `remarks?` | Only once the event is CLOSED. SELECT sends a team invitation (`APPLICATION_SELECTED`). REJECT notifies the student and withdraws any pending invitation | 422 `EVENT_STILL_OPEN`, `EVENT_LOCKED`, `ALREADY_JOINED`, `APPLICATION_WITHDRAWN`, `NO_CHANGE` |

## Equipment

| Method & URL | Perm | Body / query | What it does | Main errors |
|---|---|---|---|---|
| `GET /equipment` | equipment.view | `search, sport_id, category, available_only, include_archived` (managers), page | Catalogue with `total/available/issued/maintenance_quantity` | – |
| `GET /equipment/:id` | equipment.view | – | Detail; managers also get `stock_history` | 404 |
| `POST /equipment` | equipment.manage | `name, sport_id, category, total_quantity, description?, max_per_student (1), max_per_team (1), replacement_cost (0)` | Adds equipment; an initial stock adjustment is recorded | 409 `EQUIPMENT_EXISTS` |
| `PUT /equipment/:id` | equipment.manage | details and limits only, **no quantities** | Edits equipment. Audited with before/after values | 422 `EQUIPMENT_ARCHIVED` |
| `PATCH /equipment/:id/stock` | equipment.manage | `change` (±), `reason: PURCHASE\|CORRECTION\|WRITE_OFF`, `remarks?` | Adds or removes **store** units. Units that are issued or under repair cannot be removed | 422 `INSUFFICIENT_AVAILABLE` |
| `DELETE /equipment/:id` | equipment.manage | – | Archives it and cancels open requests (requesters notified). History is kept | 422 `EQUIPMENT_IN_USE`, `EQUIPMENT_IN_REPAIR` |

## Equipment requests

| Method & URL | Perm | Body / query | What it does | Main errors |
|---|---|---|---|---|
| `POST /equipment-requests` | equipment.request | `equipment_id, quantity (1), team_id (coaches: required), remarks?` | **No approval step.** Status is `ACCEPTED` if units are in the store now, otherwise `WAITLISTED`. Expires if not issued within `equipment.request_expiry_days`. The requester is notified | 422 `OVERDUE_ITEMS`, `UNPAID_FINES`, `ONE_ITEM_PER_SPORT`, `QUANTITY_LIMIT_EXCEEDED`, `TEAM_LIMIT_EXCEEDED`, `EXCEEDS_INVENTORY`; 403 `NOT_YOUR_TEAM`; 404 |
| `GET /equipment-requests` | equipment.requests.view_all | `status, open_only, equipment_id, user_id, team_id, requester_role, from, to`, page | Officer queue: open requests first, **coach requests before students**, oldest first. `can_issue_now` shows whether stock allows the handover | – |
| `GET /equipment-requests/my` | equipment.request | `status`, page | Only the caller's own requests | – |
| `GET /equipment-requests/:id` | owner or view_all | – | Another user's request returns 404 | 404 |
| `PATCH /equipment-requests/:id/cancel` | owner | – | Cancels an ACCEPTED/WAITLISTED request | 422 `REQUEST_NOT_OPEN` |

## Issue, return, lost, fines

| Method & URL | Perm | Body / query | What it does | Main errors |
|---|---|---|---|---|
| `POST /equipment-issues` | equipment.issue | `request_id, quantity?, remarks?` | Records the physical handover. Locks the request and equipment rows, checks stock, moves units available → issued, sets due = tomorrow 18:00, marks the request ISSUED and notifies the requester. Students get the full quantity; coaches may get fewer | 422 `INSUFFICIENT_STOCK`, `REQUEST_EXPIRED`, `REQUEST_NOT_OPEN`, `PARTIAL_NOT_ALLOWED`, `EXCEEDS_REQUEST` |
| `GET /equipment-issues` | equipment.issue | `status, outstanding_only, user_id, equipment_id`, page | All issue records; past-due ones show as `OVERDUE` | – |
| `GET /equipment-issues/my` | equipment.request | `status, outstanding_only` | The caller's issued equipment, with `due_at`, `is_overdue` and `outstanding_quantity` | – |
| `GET /equipment-issues/:id` | owner or equipment.issue | – | Detail with `returns[]` and `fines[]` | 404 |
| `POST /equipment-returns` | equipment.return | `issue_id, items: [{quantity, outcome: GOOD\|DAMAGED\|DESTROYED, fine_amount?, remarks?}]` (1–3 batches) | After inspection: GOOD → back to the store. DAMAGED → to maintenance, a maintenance request is created and maintenance staff notified, plus a fine. DESTROYED → written off (total reduced), plus a fine. The fine defaults to replacement cost × quantity and is charged to the borrower (the coach for team items) | 422 `EXCEEDS_OUTSTANDING`, `ISSUE_CLOSED` |
| `PATCH /equipment-issues/:id/lost` | equipment.return | `fine_amount?, remarks?` | Only once overdue by `equipment.lost_after_days`: writes off the outstanding units and fines the borrower | 422 `NOT_OVERDUE`, `TOO_EARLY` |
| `GET /fines` | fines.manage | `status, user_id`, page | All fines, unpaid first | – |
| `GET /fines/my` | equipment.request | `status?` | `{ unpaid_total, fines[] }` | – |
| `PATCH /fines/:id` | fines.manage | `status: PAID\|WAIVED`, `remarks?` | Settles a fine (payment happens at the sports office) and notifies the user | 422 `FINE_SETTLED` |

## Facilities

| Method & URL | Perm | Body / query | What it does | Main errors |
|---|---|---|---|---|
| `GET /facilities` | facility.view | `sport_id, status` (managers), `search`, page | Facilities with `is_blocked_now`; non-managers only see ACTIVE ones | – |
| `GET /facilities/:id` | facility.view | – | Detail with current and upcoming `blocks` | 404 |
| `POST /facilities` | facility.manage | `name, location, sport_id?, description?, capacity?` | Adds a facility | 409 `FACILITY_EXISTS` |
| `PUT /facilities/:id` | facility.manage | same fields + `status: ACTIVE\|INACTIVE` | Setting INACTIVE cancels future bookings and notifies the owners (`bookings_cancelled`) | 409 |
| `POST /facilities/:id/blocks` | facility.manage | `reason, starts_at? (now), ends_at? (null = until lifted)` | Blocks the facility. New bookings in the window are refused; overlapping CONFIRMED bookings become `CANCELLED_BY_BLOCK` and their owners are notified | 400 `INVALID_WINDOW` |
| `GET /facilities/:id/blocks` | facility.view | `include_lifted` | Active (or all) blocks | – |
| `PATCH /facility-blocks/:id/lift` | facility.manage | – | Unblocks. Cancelled bookings stay cancelled | 422 `BLOCK_LIFTED` |

## Bookings

| Method & URL | Perm | Body / query | What it does | Main errors |
|---|---|---|---|---|
| `GET /bookings/availability` | facility.view | `facility_id, date` | `{open_time, close_time, slot_minutes, max_booking_hours, bookable_until, busy[{type: BOOKED\|BLOCKED, start_time, end_time}], free_slots[{start_time, end_time}]}`. Past slots are excluded. Owners are visible to officers only (the caller's own bookings carry `mine: true`) | 404 |
| `POST /bookings` | booking.create | `facility_id, date, start_time, end_time, team_id (coaches: required), purpose?` | **Confirmed immediately, no approval.** Checks: 30-minute grid, 06:00–21:00, max 2h (student) / 3h (coach), within 14 / 30 days, not already started, facility active and not blocked, user not banned, student max 1 per facility per day, coach owns the team. Overlaps are rejected by the database, so it is safe under concurrent requests. The user is notified | 400 `INVALID_SLOT`; 409 `SLOT_UNAVAILABLE` (`details.conflicts`); 422 `FACILITY_BLOCKED`, `FACILITY_INACTIVE`, `DAILY_LIMIT`, `BOOKING_BANNED`; 403 `NOT_YOUR_TEAM` |
| `GET /bookings/my` | booking.create | `status, upcoming`, page | The caller's bookings | – |
| `GET /bookings` | booking.view_all | `facility_id, user_id, team_id, status, date_from, date_to`, page | All bookings | – |
| `GET /bookings/:id` | owner or view_all | – | Booking detail | 404 |
| `PATCH /bookings/:id/cancel` | owner, or booking.manage | `reason?` | The owner can cancel up to 60 minutes before the start; the officer/admin any time before the end (the owner is notified). Frees the slot | 422 `CANCELLATION_WINDOW_PASSED`, `BOOKING_NOT_ACTIVE`, `BOOKING_ENDED`; 404 |
| `PATCH /bookings/:id/no-show` | booking.manage | `remarks?` | From 15 minutes after the start: marks `NO_SHOW` and frees the slot for others. Three no-shows within 30 days ban the user from booking for 7 days | 422 `TOO_EARLY`, `BOOKING_NOT_ACTIVE` |

---

# Phase 5 endpoints

## Maintenance

Workflow: `REPORTED → ASSIGNED → IN_PROGRESS → REPAIRED | IRREPARABLE → CLOSED`.
Reporting equipment moves the units out of the store straight away. They come back only when the Sports Officer closes a REPAIRED request; closing an IRREPARABLE request writes them off.

| Method & URL | Perm | Body / query | What it does | Main errors |
|---|---|---|---|---|
| `POST /maintenance` | maintenance.report (student, coach, officer) | `equipment_id` + `quantity?` (default 1) **or** `facility_id`; `description` | Damage report. Equipment: units move store → maintenance. Maintenance staff and officers are notified. Damage to borrowed items is recorded at return inspection instead | 400; 404; 422 `NOT_IN_STORE` |
| `GET /maintenance` | maintenance.view_all | `status, open_only, equipment_id, facility_id, assigned_to, unassigned, source`, page | All requests | – |
| `GET /maintenance/assigned` | maintenance.work | `status, include_unassigned`, page | My assigned work, optionally including unassigned requests I can claim | – |
| `GET /maintenance/my-reports` | maintenance.view_own_reports | `status`, page | Requests I reported | – |
| `GET /maintenance/:id` | officer/admin, reporter, assignee, staff (if unassigned) | – | Detail with full `history[]` | 404 |
| `GET /maintenance/equipment/:id` | maintenance.work / view_all | – | Search by equipment ID: equipment detail plus every maintenance request with its history | 404 |
| `PATCH /maintenance/:id/assign` | maintenance.assign | `assigned_to` | Assign or reassign to an active maintenance staff member; they are notified | 422 `INVALID_ASSIGNEE`, `INVALID_TRANSITION` |
| `PATCH /maintenance/:id/claim` | maintenance.work | – | A staff member takes an unassigned REPORTED request | 422 `NOT_CLAIMABLE` |
| `PATCH /maintenance/:id/status` | maintenance.work, **assigned staff only** | `status: IN_PROGRESS\|REPAIRED\|IRREPARABLE`, `remarks` (required when finishing) | Moves the repair forward and adds the remarks. Finishing notifies the Sports Officer and the reporter. **Does not make units available** | 403 `NOT_ASSIGNED`; 422 `INVALID_TRANSITION` |
| `PATCH /maintenance/:id/close` | maintenance.close | `decision: ACCEPT\|REOPEN`, `remarks` (required to reopen) | ACCEPT: REPAIRED → units back to the store; IRREPARABLE → units written off. REOPEN → back to IN_PROGRESS | 422 `NOT_READY` |

## Feedback

| Method & URL | Perm | Body / query | What it does |
|---|---|---|---|
| `POST /feedback` | feedback.submit (not Admin) | `feedback_type: FEEDBACK\|SUGGESTION\|COMPLAINT, subject, description, rating? (1–5)` | Stores the feedback and returns its id. Complaints notify the Sports Officer |
| `GET /feedback/my` | feedback.submit | `status`, page | Own feedback only |
| `GET /feedback/:id` | owner or feedback.view_all | – | 404 for anyone else |
| `GET /feedback` | feedback.view_all (Officer, Admin) | `feedback_type, status, user_id`, page | All feedback, unresolved first |
| `PATCH /feedback/:id/respond` | feedback.respond | `status: OPEN\|IN_REVIEW\|RESOLVED`, `response` (required to resolve) | Updates the status or reply and notifies the author |

## Notifications

| Method & URL | Perm | Body / query | What it does | Main errors |
|---|---|---|---|---|
| `GET /notifications` | any active user | `unread_only`, page | Own inbox, newest first; `meta.unread_count` | – |
| `PATCH /notifications/:id/read` | any active user | – | Marks one of **your own** notifications as read | 404 (also for someone else's) |
| `PATCH /notifications/read-all` | any active user | – | `{ marked_read }` | – |
| `POST /notifications` | notification.send_coach / send_any | `title, message, audience` | Stores the notification for every recipient (except the sender), then attempts push delivery | 403 `AUDIENCE_NOT_ALLOWED`, `NOT_YOUR_TEAM`; 400 `INVALID_RECIPIENTS`; 422 `NO_RECIPIENTS` |

`audience` is one of:
`{type: "TEAM", team_id}`, `{type: "EVENT_APPLICANTS", event_id}`, `{type: "ALL_STUDENTS"}`, `{type: "USERS", user_ids: []}`, `{type: "ROLE", role}`, `{type: "ALL"}`.

- **Coaches:** their own teams, their own auditions' applicants, all students, or specific students.
- **Sports Officer / Admin:** any audience.

Response: `{ notification_id, recipients, push: { attempted, sent, failed, not_sent } }`.

**Push delivery.** In-app notifications in PostgreSQL are the source of truth. Push goes through a provider interface (`src/notifications/pushProvider.js`). The default provider sends nothing, so `push_status` stays `NOT_SENT`; nothing is reported as delivered unless a real provider (e.g. Firebase) confirms it. The `dispatch-push` job also pushes automatic notifications every minute.

## Reports

All reports are calculated from live data. `from` / `to` (`YYYY-MM-DD`) default to the last 30 days.

| Method & URL | Perm | Returns |
|---|---|---|
| `GET /reports/dashboard` | any active user | Role-specific dashboard. **Student:** requests, items held, overdue items, fines, next bookings, teams, `team_sessions` (upcoming practice sessions: confirmed bookings made for the student's teams), invitations. **Coach:** teams with member counts, auditions with applicant counts, bookings, equipment. **Officer:** issue queue, overdue items, stock totals, today's bookings, blocked facilities, maintenance by status, unpaid fines, open feedback. **Maintenance:** my work by status, unassigned, completed. **Admin:** users by role and status, pending coach approvals, activity, plus the officer view |
| `GET /reports/equipment` | reports.view | Inventory, requests by status, most requested, returns by outcome, currently overdue |
| `GET /reports/bookings` | reports.view | Per facility: bookings, used, cancelled, no-shows, hours booked; bookings by role; busiest hours; `by_day`: one row per local day in the range (at most 366) with bookings, used, cancelled, no-shows |
| `GET /reports/maintenance` | reports.view | Open by status, reported and closed in range, average repair hours, per-staff workload, most damaged equipment |
| `GET /reports/fines` | reports.view | Totals by status, largest outstanding balances |
| `GET /reports/users` | users.manage | Users by role and status, registrations, active users, students by year and gender |

## Audit log

| Method & URL | Perm | Query | Returns |
|---|---|---|---|
| `GET /audit-logs` | audit.view (Admin) | `actor_id, action, entity_type, entity_id, from, to`, page | Who did what and when, with before/after values and the IP address |

## Scheduled jobs

These run inside the API process (`JOBS_ENABLED=true`, Asia/Kolkata time). Each one is safe to run again. The same logic also runs whenever the related records are read, so the API is always up to date.

| Job | When | What it does |
|---|---|---|
| `expire-equipment-requests` | every 10 min | Requests not issued within 3 days → EXPIRED; requester notified |
| `expire-team-invitations` | every 10 min | Unanswered invitations → EXPIRED; student and coach notified |
| `close-due-auditions` | every 5 min | Auditions past their deadline → CLOSED; coach told the applicant count |
| `mark-overdue-equipment` | every 15 min | Past-due issues → OVERDUE; holder notified |
| `overdue-reminders` | daily 09:00 | Reminder for each item still overdue (at most once a day) |
| `complete-past-bookings` | hourly | CONFIRMED bookings that ended over a day ago → COMPLETED |
| `dispatch-push` | every minute | Push delivery attempt for new notifications |

Run one by hand: `npm run jobs:run -- <job-name>`.
