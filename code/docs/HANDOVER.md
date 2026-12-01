# Handover – Sports Resource Management System Backend

Status at handover (2026-11-28): **all seven phases complete; 547 automated tests passing**.

| Document | What it is |
|---|---|
| [README.md](../README.md) | Quick start |
| [docs/decisions.md](decisions.md) | Every business rule agreed or settled during the build (sections 1–12) |
| [docs/api.md](api.md) | Reference for all 107 endpoints: permissions, inputs, behaviour, error codes, jobs |
| [docs/diagrams.md](diagrams.md) | Actors, permission matrix, architecture, request flow, workflows, state machines |
| [docs/er-diagram.md](er-diagram.md) | ER diagrams generated from the live schema (overview + 5 modules) |
| [postman/sports-rms.postman_collection.json](../postman/sports-rms.postman_collection.json) | 129 requests in 10 folders |
| [docs/phase1-plan.md](phase1-plan.md) | The original plan (kept for history) |

---

## 1. Technology

Node.js 20+ (built on 24) · Express 5 · PostgreSQL 14+ (built on 18) with `pg`, no ORM · JWT (`jsonwebtoken`) · `bcrypt` · `zod` validation · `node-cron` jobs · `helmet`, `cors` · Jest + Supertest.

## 2. Folder structure

```
try_claude/
├── .env.example                 all settings, documented (copy to .env)
├── package.json                 scripts listed in §4
├── db/
│   ├── migrations/              001 schema · 002 roles, permissions, settings · 003 login sessions
│   ├── create-db.js             creates sports_rms and sports_rms_test
│   ├── migrate.js               applies pending migrations (tracked in schema_migrations)
│   ├── seed.js                  demo users, sports, equipment, facilities, teams, an open audition
│   ├── reset.js                 wipe + migrate + seed (refuses in production and on foreign databases)
│   └── er-diagram.js            regenerates docs/er-diagram.md from the database
├── docs/                        see table above
├── postman/
│   ├── build-collection.js      source of the Postman collection
│   └── sports-rms.postman_collection.json
├── src/
│   ├── server.js                starts HTTP server and background jobs
│   ├── app.js                   Express app: security headers, CORS, JSON, routes, errors
│   ├── config/                  env.js (settings), db.js (pool, transactions)
│   ├── middleware/              auth (JWT + live permissions), validate (zod), rateLimit, errorHandler
│   ├── routes/                  URL → middleware → controller, one file per module
│   ├── controllers/             HTTP in/out only
│   ├── services/                business rules, transactions, locking, audit, notifications
│   ├── repositories/            parameterised SQL only
│   ├── validators/              zod schemas per module
│   ├── notifications/           in-app notifications, sending rules, push provider interface
│   ├── jobs/                    scheduled jobs and a manual runner
│   └── utils/                   errors, responses, pagination, time zone, locks, crypto
└── tests/                       14 test files + helpers (route listing, consistency rules)
```

Request path: `route → authenticate → authorize(permission) → validate → controller → service → repository → PostgreSQL`, shown as a diagram in [diagrams.md §3–4](diagrams.md#3-system-architecture).

## 3. First-time setup

```powershell
npm install
```
```powershell
Copy-Item .env.example .env
```
Edit `.env` and set at least `DB_PASSWORD` and `JWT_ACCESS_SECRET`. To make a secret:
```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```
Then create the databases and load the demo data:
```powershell
npm run db:create
```
```powershell
npm run db:reset
```

## 4. Everyday commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the API with auto-restart (http://localhost:3000/api) |
| `npm start` | Start the API |
| `npm test` | Run all 547 tests (uses `sports_rms_test`, rebuilt automatically) |
| `npm run db:migrate` | Apply new migrations (safe to repeat) |
| `npm run db:reset` | **Wipe** the development database and reload demo data |
| `npm run db:demo` | **Wipe** the development database and fill it with the large presentation dataset (175 accounts, four weeks of activity). Accounts: [demo-accounts.md](demo-accounts.md), password `Password@123`. Re-run it the day before a demo, because dates are relative to when it runs |
| `npm run db:seed` | Load demo data into an empty database |
| `npm run docs:er` | Regenerate the ER diagram after a schema change |
| `npm run jobs:run -- <job>` | Run one background job now (names in api.md) |
| `node postman/build-collection.js` | Regenerate the Postman collection |

Demo accounts (password `Password@123`): `admin@`, `officer@`, `maintenance1@`, `maintenance2@`, `coach.cricket@`, `coach.football@`, `coach.pending@` (awaiting approval), and students `aman@`, `sneha@`, `rohit@`, `kavya@`. All are `@thapar.edu`; `inactive@thapar.edu` is deactivated.

## 5. Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | API port |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` | localhost, 5432, postgres, – | PostgreSQL connection |
| `DB_NAME` / `DB_NAME_TEST` | sports_rms / sports_rms_test | Development / test database |
| `JWT_ACCESS_SECRET` | – (required) | Signs access tokens. Must be ≥ 32 random characters in production |
| `JWT_ACCESS_EXPIRES_IN` / `REFRESH_TOKEN_DAYS` | 1h / 7 | Token lifetimes |
| `BCRYPT_ROUNDS` | 10 | Password hashing cost |
| `APP_TIMEZONE` | Asia/Kolkata | Business time zone for dates, slots, due times and jobs |
| `ALLOWED_EMAIL_DOMAIN` | thapar.edu | Required domain for students and coaches |
| `JOBS_ENABLED` | true | Background jobs on/off |
| `CORS_ORIGINS` | * | Allowed browser origins (Flutter web) |
| `LOGIN_MAX_FAILURES`, `LOGIN_WINDOW_MINUTES`, `REGISTER_MAX_PER_HOUR` | 10, 15, 20 | Brute-force protection |
| `SEED_DEFAULT_PASSWORD` | Password@123 | Demo-data password (development only) |

Business numbers (booking hours, slot size, limits, expiry and due times) live in the `system_settings` table, and the Admin changes them through `PUT /api/settings/:key`. Nothing needs a redeploy.

## 6. Testing

| File | Tests | Covers |
|---|---:|---|
| database.test.js | 34 | Migrations, reference data, every database constraint, concurrent double booking |
| auth.test.js | 45 | Registration, login, tokens (expired, forged, revoked), refresh rotation and reuse, logout, profile, password change |
| authorization.test.js | 122 | All 5 roles × 21 permissions, pending coach, live role and permission changes |
| users.test.js | 30 | Admin user management, coach approval, roles, permissions, sports, settings |
| teams.test.js | 41 | Teams, auditions, applications, selection, invitations, concurrent last-place acceptance |
| equipment.test.js | 35 | Inventory, request limits, waitlist, issue, return inspection, fines, overdue, lost, concurrent issue |
| bookings.test.js | 36 | Availability, slot rules, conflicts, 5-way race, coach rules, cancellation, blocks, no-shows and bans |
| maintenance.test.js | 21 | Damage reports, claim and assign, transitions, reopen, close, write-off, history |
| feedback.test.js | 8 | Submit, privacy, responses |
| notifications.test.js | 13 | Inbox, read status, sending rules per role, push provider results |
| reports.test.js | 18 | Five dashboards, reports, audit log, every scheduled job |
| endpoints.test.js | 115 | Every route needs a login; Postman covers every route; no route crashes for any role; consistency afterwards |
| e2e.test.js | 17 | A full season across all actors, ending with the consistency checks |
| security.test.js | 12 | Rate limits, privacy, injection, body size, ID validation, headers, CORS, production secret |

The cross-table consistency rules are in `tests/helpers/invariants.js`. They cover 16 rules, such as stock counts matching open issues and repairs, no overlapping bookings, and accepted invitations always producing a membership.

## 7. Notes for the Flutter app

- **Login:** `POST /api/auth/login` returns `access_token` (1 hour) and `refresh_token` (7 days). Send `Authorization: Bearer <access_token>` on every request.
- **Token renewal:** on a 401 with `TOKEN_EXPIRED`, call `POST /api/auth/refresh` once and retry the request. Store the **new** refresh token each time, because an old one is rejected and ends the session.
- **Account status:** after login, check `user.account_status`. A `PENDING_APPROVAL` coach should see a waiting screen; every other call returns 403 `ACCOUNT_PENDING`.
- **Building the UI:** use `user.role` and `GET /api/auth/me` → `permissions` to decide which screens to show. The server enforces the permissions anyway.
- **Errors:** branch on `error.code` (stable, listed in api.md), not on `message`. Validation errors carry `error.details[{field, message}]` that map onto form fields.
- **Dates and times:** send dates as `YYYY-MM-DD` and times as `HH:mm` (from the calendar and clock pickers). Booking times must sit on the 30-minute grid (`slot_minutes` from the availability endpoint). Timestamps come back in UTC ISO-8601, so convert them to local time for display.
- **Screens:** `GET /api/reports/dashboard` returns the right home-screen data for each role. `GET /api/bookings/availability` returns ready-made free slots for a booking picker.
- **Notifications:** poll `GET /api/notifications?unread_only=true` (it includes `meta.unread_count`) until push is added. Each item carries `related_entity` and `related_id` for deep links.

## 8. Feature status

### Complete

Everything in the original specification, plus the rules agreed during the Q&A:

- **Authentication:** student and coach registration (`@thapar.edu`, coach approval), login, rotating refresh tokens, per-device and all-device logout, password change, permissions read live from the database.
- **Admin:** users (create, edit, deactivate), roles, editable permission matrix, coach sport approval, sports, system settings, audit log, reports.
- **Teams:** teams, auditions with eligibility filters, applications and withdrawal, applicant counts, select and reject, invitations, finalizing, direct invites, member removal, reassignment.
- **Equipment:** inventory with stock history, automatic acceptance or waitlist, one item per sport per student, per-team limits, partial issue to coaches, due tomorrow 18:00, inspected returns (good, damaged, destroyed), fines, overdue and lost handling, archiving.
- **Facilities:** facilities, time-window blocks, availability slots, instant booking without double booking, student and coach limits, cancellation rules, no-shows with bans.
- **Maintenance:** damage reports (equipment or facility), claim and assign, repair workflow with history, officer check, return to service or write-off.
- **Other:** feedback with responses; notifications (automatic and manual, per-role audiences, push-ready); role dashboards and reports; 7 scheduled jobs.
- **Quality and security:** transactions and locking on every stock, booking and capacity change; database constraints as a second line of defence; rate limiting; audit trail for all important changes.

### Not included, or left as a later step

| Item | Status / what to do |
|---|---|
| Push notifications to phones | The interface is ready (`src/notifications/pushProvider.js`); notifications are stored in the app now. Firebase needs a project and service-account key, and the app has to register device tokens (a small `device_tokens` table and endpoint). |
| Email (password reset, confirmations) | Not built; no email was requested. Forgotten passwords are handled by an Admin setting a temporary password (`PATCH /users/:id/password`). A self-service "forgot password" email flow would need an email provider. |
| Fine payment | Fines are marked PAID or WAIVED by the officer, because payment happens at the sports office. No online payment. |
| File uploads (photos of damage, profile pictures) | Not requested; would need storage (disk or cloud) and an upload endpoint. |
| Several API processes | Rate-limit counters are in memory. Running more than one process needs a shared store (Redis). Database locking already works across processes. |
| Deployment | Runs locally. For a server: HTTPS (reverse proxy), `NODE_ENV=production`, a strong `JWT_ACCESS_SECRET`, `CORS_ORIGINS`, database backups. |
| Dev-only `npm audit` advisories | 18 moderate advisories in Jest's own dependencies (test tooling only); production dependencies have none. |

## 9. Changing things safely

- **Schema:** add a new numbered file in `db/migrations/` (never edit an applied one), then run `npm run db:migrate` and `npm run docs:er`.
- **Business numbers:** use `PUT /api/settings/:key`; no code change is needed.
- **Permissions:** use `PUT /api/roles/:id/permissions`, or a migration for a lasting default.
- **New endpoints:** add a validator, route, controller and service, then add a Postman request in `postman/build-collection.js`. `tests/endpoints.test.js` fails if a route has no Postman request or crashes for any role.
- **Before every commit:** run `npm test`.
