# Business Decisions – Sports Resource Management System

This file records every business rule agreed with the project owner before implementation.
Where the original specification was ambiguous, the decision taken is written here.
All configurable numbers live in the `system_settings` table so they can be changed without code.

---

## 1. Tooling and environment

| Item | Decision |
|---|---|
| Runtime / framework | Node.js (v24) + Express.js, JavaScript (CommonJS) |
| Database | PostgreSQL 18, accessed with `pg` (no ORM) |
| Database name | `sports_rms` (development), `sports_rms_test` (automated tests) |
| Migrations | Numbered plain `.sql` files + a small Node runner (`npm run migrate`) |
| Validation | `zod` schemas in a separate `validators/` folder |
| Tests | Jest + Supertest against `sports_rms_test` |
| Scheduled jobs | `node-cron` inside the API process (expiry, overdue, deadlines) |
| Time zone | `Asia/Kolkata`; all timestamps stored as `timestamptz` |
| Version control | Local git repo, one commit per phase, nothing pushed |
| Diagrams | Produced at the end of the project (owner will be asked first) |

## 2. Roles and accounts

Exactly five roles: `STUDENT`, `COACH`, `SPORTS_OFFICER`, `MAINTENANCE_STAFF`, `ADMIN`.

| Rule | Decision |
|---|---|
| Student registration | Self-registration. Email **must end with `@thapar.edu`**. Account is `ACTIVE` immediately. |
| Student profile fields | name, email, password, phone, roll number, department, year (B.Tech 1–4, M.Tech = 6, PhD = 7; changed from 1–5 on 2026-12-01, migration 004), gender (`MALE`/`FEMALE`/`OTHER`) |
| Coach registration | Self-registration with `@thapar.edu` email. Coach chooses one or more sports. Account is `PENDING_APPROVAL` until an Admin approves it. A pending coach can log in only to see their status. |
| Coach sports | A coach may only create teams and auditions for sports approved for them. |
| Sports list | Managed by Admin (`sports` table). |
| Other staff | Sports Officer, Maintenance Staff and Admin accounts are created by an Admin. No email-domain restriction. |
| Deleting users | Never hard-deleted. Accounts are `DEACTIVATED` so history is kept. |
| Permissions | `permissions` + `role_permissions` tables, seeded from the authorization matrix, editable by Admin. |
| Tokens | Access JWT (1 hour) + refresh token (7 days, stored hashed, rotated on every use, revoked on logout). |
| Token invalidation | Each user has a `token_version`. It is bumped on logout-all, role change, deactivation, password change and admin password reset, which invalidates existing tokens. Every request re-loads the user from the database; the role in the request body is never trusted. |
| Forgotten passwords | No email flow. The user contacts the sports office and an Admin sets a temporary password (`PATCH /users/:id/password`). This ends all of that user's sessions and notifies them; the audit log records who reset it, never the password. An admin changes their own password from their profile instead. Added 2026-11-29 at the user's request. |
| Admin requests / bookings | Admin can **not** request equipment or book facilities. |

## 3. Equipment

### Inventory model
- Equipment is tracked **by quantity** (e.g. "Cricket ball – 20"), not by individual serial number.
- Every equipment record belongs to a **sport** (Admin can create a "General" sport for shared items).
- Stock is split into counters with a database CHECK that they always add up:
  `total_quantity = available_quantity + issued_quantity + maintenance_quantity`, all `>= 0`.
- Each equipment record has:
  - `max_per_student` (default **1**)
  - `max_per_team` (set by the Sports Officer, e.g. cricket ball = 1 per team, cones = 20 per team)
  - `replacement_cost` (used to pre-fill fines)
- "Deleting" equipment **archives** it. It is refused while any unit is issued or under maintenance.

### Requests
| Rule | Decision |
|---|---|
| Student quantity | At most `max_per_student` (default 1) per request. |
| Student limit per sport | A student may hold **one equipment item per sport at a time** (a cricket bat and a football together is fine; a cricket bat and a cricket ball together is not). Counts open requests and items still issued. |
| Coach requests | Made on behalf of a team the coach manages; quantity `<= max_per_team`. |
| No Sports Officer approval | Requests are accepted automatically. |
| Out of stock | The request is still recorded as `WAITLISTED` instead of `ACCEPTED`. |
| Stock reservation | Stock is **not** reserved at request time; it only moves when the officer issues. |
| Priority | The officer's pending-issue queue is ordered **coach requests first**, then oldest first. |
| Expiry | Any `ACCEPTED`/`WAITLISTED` request not issued within **3 days** becomes `EXPIRED`. |
| Blocks on new requests | A user with an **overdue item** or an **unpaid fine** cannot create new equipment requests. |
| Cancellation | The requester can cancel their own request before it is issued. |

### Issue (physical handover)
- Only Sports Officer (or Admin with the permission) issues equipment.
- Student requests are issued **in full**.
- Coach requests may be issued **partially** (asked for 3, given 2 if only 2 are free). The request is then closed as issued; the shortfall is not kept open (the coach may raise a new request).
- Due time: **18:00 the next day** (Asia/Kolkata).
- Issuing moves units `available → issued` inside a transaction with row locking.

### Return and inspection
The Sports Officer inspects every returned item and records one outcome per returned batch:

| Outcome | Stock effect | Other effects |
|---|---|---|
| `GOOD` | `issued → available` | – |
| `DAMAGED` (repairable) | `issued → maintenance` | Fine raised; maintenance request created automatically |
| `DESTROYED` (not usable) | `issued` removed, `total` reduced (written off) | Fine raised |

- Partial returns are allowed; returning more than the outstanding quantity is rejected.
- **Overdue:** after the due time the issue is flagged `OVERDUE` and the holder is notified daily.
- **Lost:** after **7 days overdue** the officer may mark the issue `LOST` → fine + write-off.

### Fines
- The amount is entered by the officer, pre-filled from `replacement_cost × quantity`.
- Fines are paid outside the app. The officer marks them `PAID` or `WAIVED`.
- For a coach/team request, the **coach** is fined.
- Unpaid fines block new equipment requests, not facility bookings.

## 4. Facilities and bookings

| Rule | Decision |
|---|---|
| Operating hours | 06:00 – 21:00 |
| Slot granularity | Any start/end on a :00 or :30 boundary |
| Maximum length | Student 2 hours, Coach 3 hours |
| Advance window | Student 14 days, Coach 30 days |
| Student limit | 1 active booking per facility per day |
| Coach bookings | Must be linked to a team the coach manages |
| Coach priority | Coaches get a longer booking window and longer slots. A coach booking does **not** cancel an existing booking. |
| Approval | None. A free slot is confirmed immediately. |
| Double booking | Prevented by a PostgreSQL **exclusion constraint** on the time range of `CONFIRMED` bookings per facility. |
| Capacity | One active booking per facility per time slot. |
| Cancellation | Owner may cancel up to **1 hour before** start. Sports Officer / Admin may cancel at any time. |
| No-show | If nobody arrives within **15 minutes** of the start, the officer marks the booking `NO_SHOW`. This frees the slot and the waiting group books it themselves through the normal booking API. |
| No-show penalty | 3 no-shows within 30 days → booking ban for 7 days. |
| Blocking | The officer creates a block (time window, or open-ended). New bookings in that window are refused. Existing future `CONFIRMED` bookings overlapping it are set to `CANCELLED_BY_BLOCK` and the owners are notified. |

## 5. Teams, auditions and selection

| Rule | Decision |
|---|---|
| Team ownership | One responsible coach per team. Admin can reassign a team to another coach. |
| Team sport | Must be one of the coach's approved sports. |
| Team size | Optional `max_members`; invitations cannot be accepted once the team is full. |
| Multiple teams | A student may belong to several teams, but has at most one active membership per team. |
| Audition fields | team, venue, date, start time, description, registration deadline, eligibility filters. |
| Eligibility filters | Allowed genders, allowed years, and "exclude current team members". |
| Event lifecycle | `DRAFT → OPEN → CLOSED → FINALIZED` (or `CANCELLED`). Students apply while `OPEN`. The event closes automatically at the registration deadline, or the coach closes it manually. |
| Applications | Unique per (student, event). A student can **withdraw** while the event is `OPEN`. |
| Applicant count | Visible to the coach at any time. |
| Decisions | Made after the trials, i.e. when the event is `CLOSED`. Only the responsible coach decides. |
| Selected | Application → `SELECTED`, and a **team invitation** is sent to the student. |
| Invitation | The student accepts or declines within **3 days**, otherwise it becomes `EXPIRED`. Membership is created **only on acceptance**. |
| Not selected | Application → `REJECTED`; the student is notified. |
| Finalize | The coach finalizes the event; any application still `APPLIED` is rejected automatically and decisions are locked. |
| Direct invite | A coach may invite any eligible student to their team without an audition. The same accept/decline flow applies. |
| Removing members | The responsible coach (or Admin) can remove a member. The membership is marked `REMOVED`, not deleted. |
| Student restrictions | Students can never create memberships, decide applications, or change a team. |

## 6. Maintenance

| Rule | Decision |
|---|---|
| Who reports | Student, Coach, Sports Officer (and automatically on a `DAMAGED` return). |
| What is reported | Equipment (with quantity, default 1) **or** a facility. |
| Review | No review. Reported equipment units move `available → maintenance` immediately. |
| Facility reports | Do **not** block the facility automatically; the Sports Officer decides. |
| Assignment | Sports Officer / Admin assigns. Maintenance Staff can also claim an unassigned request. |
| Status flow | `REPORTED → ASSIGNED → IN_PROGRESS → REPAIRED → CLOSED`, or `IN_PROGRESS → IRREPARABLE → CLOSED`. |
| Who updates | Only the assigned Maintenance Staff moves the status up to `REPAIRED` / `IRREPARABLE`. |
| Closing | Only the **Sports Officer** closes a request. Closing `REPAIRED` moves units `maintenance → available`; closing `IRREPARABLE` writes them off. The officer can send a `REPAIRED` request back to `IN_PROGRESS`. |
| Availability | Equipment never becomes available while it is still under repair. |
| History | Every status change is stored in `maintenance_history`. |

## 7. Notifications

- Notifications are stored in the app (PostgreSQL), with read status per recipient.
- Push delivery sits behind a provider interface. A no-op provider is used now; Firebase can be added later. A notification is never reported as "delivered" by push unless a provider confirms it.
- No email for now.
- **Coach audiences:** all students, one of their own teams, applicants of one of their own audition events, or specific students.
- **Sports Officer / Admin audiences:** any user, any role, or everyone.
- Automatic notifications are sent for: audition announced, application received, selected / not selected, invitation sent / accepted / declined, booking confirmed / cancelled / cancelled by block, equipment request created, issued, overdue, returned, fine raised, damage reported, maintenance status changes, coach approved, and system announcements.

## 8. Feedback

- Students, Coaches, Sports Officers and Maintenance Staff can submit feedback. Admin cannot.
- Types: `FEEDBACK`, `SUGGESTION`, `COMPLAINT`. Optional rating 1–5.
- Status: `OPEN → IN_REVIEW → RESOLVED`, with a reply from the Sports Officer / Admin.
- Users see only their own feedback; Sports Officer and Admin see everything.

## 9. Audit

Recorded in `audit_logs` (actor, action, entity, entity id, before/after JSON, IP, time):
user creation, approval, role/status/permission changes, inventory changes, issue/return/fines,
booking create/cancel/no-show, facility blocks, team selection decisions and membership changes,
maintenance status changes, settings changes.

---

## 10. Rules settled during Phase 4 implementation

These follow from the agreed decisions but were not spelled out before. Change any of them if you disagree.

**Accounts**
- Coach accounts created by an Admin are active immediately, with their sports approved.
- Rejecting *every* sport of a pending coach deactivates the registration.
- Deactivating an account cancels its future bookings, open equipment requests and pending team invitations, and ends all its sessions.
- Changing a user's role or email ends all their sessions (they log in again).
- The last active Admin cannot be deactivated or demoted, and nobody can change their own role or status.
- A coach who still manages active teams cannot change role, and cannot have that sport rejected, until the teams are reassigned.
- A user can only become a STUDENT if they have a student profile (roll number, year, gender).
- The ADMIN role always keeps `roles.manage`, `users.manage` and `profile.own`.

**Teams and auditions**
- Coaches make decisions only after registration closes (status `CLOSED`), and until they finalize.
- Before finalizing, a coach may change a decision. Switching SELECTED → REJECTED withdraws a pending invitation. Once the student has accepted, the coach must remove them from the team instead.
- Editing the date, time or venue of an open audition notifies its applicants.
- A team can only be archived once all its auditions are finalized or cancelled; archiving withdraws pending invitations.
- Team capacity (`max_members`) is checked when a student accepts, with the team row locked, so two students can't both take the last place.
- An Admin can view any team and remove members, but cannot edit a coach's team or run its auditions.

**Equipment**
- A request is refused when it asks for more units than exist in total (`EXCEEDS_INVENTORY`). Otherwise it is `ACCEPTED` if enough units are in the store right now, or `WAITLISTED` if not.
- The per-team limit counts units the team has requested *and* units it still holds.
- Students cannot request equipment for a team.
- A return can record up to three batches at once (e.g. 2 GOOD + 1 DAMAGED). The fine defaults to `replacement_cost × quantity`; the officer may change it, and entering 0 creates no fine.
- Expiry of requests and invitations, and overdue status, are applied whenever the relevant records are read or changed. Phase 5 adds scheduled jobs that also send the reminder notifications.

**Facilities**
- Setting a facility `INACTIVE` cancels its future bookings, the same as an open-ended block.
- Bookings cancelled by a block stay cancelled after the block is lifted; the owners can book again.
- A booking cannot start in the past, even later on the same day.
- Students see when a slot is booked, but not by whom (except their own bookings). The Sports Officer sees the owner.

## 11. Rules settled during Phase 5 implementation

**Maintenance**
- A damage report can only cover units that are in the store. Damage to an item someone has borrowed is recorded by the officer at return inspection, which is the agreed return workflow.
- Maintenance staff can claim unassigned REPORTED requests; officers can assign or reassign at any point before the repair is finished.
- Remarks are required when finishing a repair (REPAIRED / IRREPARABLE) and when an officer reopens one.
- Closing an IRREPARABLE request writes the units off and records a `WRITE_OFF` stock adjustment.
- Facility damage reports never block the facility automatically; the officer decides.

**Feedback**
- Complaints notify the Sports Officer as soon as they arrive.
- A response is required to mark feedback RESOLVED; the author is notified of every response or status change.

**Notifications**
- The sender is never included in their own announcement.
- When a coach sends to specific users, every recipient must be an active student, otherwise the whole message is refused and the invalid ids are listed.
- Push delivery is attempted once per recipient. With no provider configured, recipients stay `NOT_SENT`.

**Background work**
- Expired requests and invitations, auditions closing at their deadline, and overdue items all notify the people affected, whether a scheduled job or a normal request triggers the change.
- Overdue reminders go out at most once a day per item.
- Bookings are marked COMPLETED one day after they end, which leaves the officer time to record a no-show.
- Dashboards are visible to every active user (each sees their own role's view); the detailed reports need `reports.view`, and the user report needs `users.manage`.

## 12. Security decisions (Phase 6)

- **Login brute force:** 10 failed logins per IP + email within 15 minutes locks that combination for the rest of the window, even with the right password. A successful login clears the count.
- **Registrations:** at most 20 per IP per hour.
- The limits are kept in memory, which is right for a single API process. If the API ever runs as several processes, move the counters to a shared store such as Redis.
- **Privacy:** students see teammates' names, departments and years, but not their email, phone, roll number or gender. Coaches and Admin see full details.
- **Production start-up:** the server refuses to start in production unless `JWT_ACCESS_SECRET` is at least 32 characters and not the example value.
- **CORS:** `CORS_ORIGINS` (default `*`) controls which browser origins may call the API. Mobile apps are not affected by CORS; set it to the Flutter web URL if a web build is published.
- **Repositories:** columns that can be updated come from a fixed allow-list in each repository, never from input keys.
- **Known, accepted:** registration reveals whether an email is already registered (`EMAIL_TAKEN`). This is normal for sign-up forms; the registration rate limit keeps it from being used for bulk lookups.
- **Dependencies:** `npm audit` reports 0 vulnerabilities in production dependencies. The moderate advisories reported are in Jest's own sub-dependencies, used only when running tests.
