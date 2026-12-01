# Frontend Plan – Sports RMS mobile app (Phase 1)

Status: approved plan inputs recorded in §10. Nothing is built yet.

## 1. What I found

| Item | Finding |
|---|---|
| Existing frontend | None. The repository has only the backend. |
| Flutter | 3.50.1 stable with Dart 3.14, installed at `C:\src\flutter`. |
| Run targets on this PC | **Chrome and Edge (web) and Windows desktop only.** No Android SDK and no emulator; Windows desktop builds also need Visual Studio, which isn't installed. iOS builds need a Mac. |
| Backend | 107 endpoints under `/api` (106 at the start; the admin password reset was added later, see §18). JWT access token (1 h) plus a rotating refresh token. The role comes from the server: `GET /api/auth/me` returns the role and live permissions. CORS allows all origins in development. |

## 2. Technology

| Concern | Choice | Why |
|---|---|---|
| Project location | `mobile/` folder in this repository | Backend and app stay in step and live in one git history. |
| State management | **Riverpod** (`flutter_riverpod`, no code generation) | Built-in loading, error and data states fit "every screen shows loading, empty and error states". Easy to test. |
| Navigation | **go_router** | Each role gets its own route branch. A redirect guard reads the role **from the server's `/auth/me`**, never from the client. Bottom-tab state is kept per tab. |
| HTTP | **Dio** | One interceptor adds the token. On `401 TOKEN_EXPIRED` it makes one shared refresh call, saves the new refresh token, then retries the request. |
| Token storage | `flutter_secure_storage` | Keychain on iOS, Keystore on Android. |
| Charts | `fl_chart` | |
| Dates | `intl`, set to the Asia/Kolkata time zone, matching the backend | |
| Fonts | Plus Jakarta Sans for headings, Inter for body text, bundled as assets (no network fetch at runtime) | |
| Base URL | `--dart-define=API_BASE_URL=…` | Defaults: `http://localhost:3000/api` on web and desktop, `http://10.0.2.2:3000/api` on the Android emulator. |

## 3. Code structure

```
mobile/lib/
├── main.dart, app.dart              theme + router
├── core/
│   ├── api/                         api_client (Dio), auth interceptor, ApiException (maps error.code), paginated list
│   ├── auth/                        session controller, token storage, current user + permissions
│   ├── router/                      routes per role, guards
│   ├── theme/                       colours, typography, spacing, radii, shadows (design tokens)
│   └── utils/                       formatting (dates, ₹, status labels)
├── shared/widgets/                  design-system components (§5)
└── features/
    ├── auth/        splash, welcome, login, register (student / coach)
    ├── dashboard/   one home screen per role (from /reports/dashboard)
    ├── equipment/   catalogue, details, request form, my requests, my items, fines
    ├── facilities/  facility list, details, slot picker, booking confirmation, my bookings
    ├── teams/       my team, auditions, applications, invitations, coach team management
    ├── officer/     inventory, issue desk, return inspection, facility admin, bookings monitor
    ├── maintenance/ report damage, queue, request details, equipment lookup
    ├── admin/       users, roles and permissions, sports, settings, reports, audit log
    ├── notifications/ inbox, send announcement
    ├── feedback/    submit, my feedback, respond
    └── profile/
```

Each feature folder has `data/` (repository and models that call the API), `providers/`, and `screens/` plus `widgets/`.

## 4. Design system

- **Colours:**
  - Navy `#0B1D3A` is the primary colour, used for app bars and hero headers.
  - Electric blue `#2563EB` is the secondary colour, used for actions, links and selected tabs.
  - Green `#16A34A` marks success, red `#DC2626` errors and warnings, amber `#F59E0B` waitlisted or overdue items.
  - Backgrounds are white and `#F4F6FA`.
  - Colour pairs are checked against WCAG AA contrast.
- **Shape and spacing:** 4-point spacing scale, cards with 16 px corners, soft two-layer shadows, 48 px minimum touch targets.
- **Signature look:** every role's home screen opens with a navy hero header in a gradient, with a greeting, the date and an avatar. Statistic cards overlap the header's lower edge. The sport-themed artwork (icon plus gradient for each sport) stands in for photos, which the backend doesn't store.
- **Different feel per role:**
  - Student: warm and visual, with large cards and quick-action tiles.
  - Coach: management-focused, with team cards and applicant pipelines.
  - Officer and Admin: console style, with dense statistics, charts and tables.
  - Maintenance: a practical work queue with big status buttons.
- **Motion:**
  - Hero transitions from card to details.
  - Staggered fade-in on dashboards.
  - Animated counters on statistics.
  - Shimmer skeletons while loading.

## 5. Shared components

`AppScaffold` (role-specific bottom navigation), `HeroHeader`, `StatCard`, `QuickActionTile`, `EquipmentCard`, `FacilityCard`, `BookingCard`, `RequestCard`, `StatusChip` (one colour mapping for every backend status), `StockBar` (available, issued and in-maintenance units), `SearchField`, `FilterChips`, `AppTextField`, `DatePickerField`, `TimePickerField`, `ConfirmDialog`, `AsyncView` (loading, error with retry, empty), `EmptyState`, `ShimmerList`, `PagedListView` (pull-to-refresh plus loading more pages), `NotificationBell` (unread badge), `ProfileCard`, `ChartCard`.

**Buttons:** every action button shows a spinner while working and is disabled until the request finishes, so it can't be submitted twice. It shows a success snackbar or the backend's message mapped from `error.code`, and refreshes the related data.

## 6. Navigation per role

| Role | Bottom tabs | Top bar |
|---|---|---|
| Student | Home · Equipment · Facilities · My Team · Profile | Notifications bell |
| Coach | Home · My Teams · Resources · Bookings · Profile | Notifications bell |
| Sports Officer | Dashboard · Equipment · Facilities · Bookings · Maintenance | Bell and avatar (opens Profile) |
| Maintenance | Home · Requests · Lookup · Profile | Notifications bell |
| Admin | Dashboard · Users · Operations · More | Bell and avatar |

Admin has 9 sections, which don't fit in a bottom bar:
- **Operations** groups Teams, Equipment, Facilities and Bookings, reusing the officer screens because the admin has the same permissions there.
- **More** groups Roles and Permissions, Reports, Notifications, Settings, Sports, Audit log and Feedback.

A pending coach (`PENDING_APPROVAL`) sees only a "Waiting for approval" screen.

## 7. Screens and the endpoints behind them

### Shared
| Screen | Endpoints |
|---|---|
| Splash: restores the session, then sends the user to their role's home | `POST /auth/refresh`, `GET /auth/me` |
| Welcome, then Login | `POST /auth/login` |
| Register as student (roll number, department, year, gender) or as coach (chooses sports) | `POST /auth/register/student`, `POST /auth/register/coach`, `GET /sports` |
| Notifications inbox (unread first, mark read, deep links) | `GET /notifications`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` |
| Profile (edit permitted fields, change password, logout on this device or all devices) | `GET/PATCH /auth/me`, `PATCH /auth/me/password`, `POST /auth/logout` |
| Feedback (submit, my feedback) | `POST /feedback`, `GET /feedback/my` |
| Report damage | `POST /maintenance`, `GET /maintenance/my-reports` |

### Student
| Screen | Endpoints |
|---|---|
| Home: greeting, statistics, quick actions, upcoming bookings, teams, recent notifications | `GET /reports/dashboard`, `GET /notifications?limit=5` |
| Equipment catalogue (search, sport and category filters, "available only") with details showing the stock bar and limits | `GET /equipment`, `GET /equipment/:id` |
| Request equipment (quantity up to `max_per_student`, optional remarks) | `POST /equipment-requests` |
| My requests, my items (due date, overdue), my fines | `GET /equipment-requests/my`, `PATCH …/:id/cancel`, `GET /equipment-issues/my`, `GET /fines/my` |
| Facilities, facility details, date picker, then the free-slot grid, then confirmation | `GET /facilities`, `GET /bookings/availability`, `POST /bookings` |
| My bookings (cancel) | `GET /bookings/my`, `PATCH /bookings/:id/cancel` |
| My Team (members, coach) or an empty state with open auditions | `GET /teams/my`, `GET /teams/:id/members`, `GET /selection-events` |
| Audition details, then Apply or Withdraw; my applications | `POST/DELETE /selection-events/:id/apply`, `GET /applications/my` |
| Team invitations (accept or decline): the last step of selection | `GET /invitations/my`, `PATCH /invitations/:id/respond` |

### Coach
| Screen | Endpoints |
|---|---|
| Home: teams, members, auditions with applicant counts, upcoming bookings, equipment | `GET /reports/dashboard` |
| My Teams, create or edit a team, team details (members, invitations, remove a member) | `POST/GET/PUT /teams`, `GET /teams/:id/members`, `DELETE …/members/:studentId`, `GET /teams/:id/invitations` |
| Announce audition (team, venue, calendar date, clock time, deadline, eligibility filters by gender and year), then publish, close or cancel | `POST/PUT /selection-events`, `PATCH /selection-events/:id/status` |
| Applicants (count, filters, Select or Reject with confirmation), then finalize, which sends invitations | `GET /selection-events/:id/applicants`, `PATCH /applications/:id/decision`, `PATCH /selection-events/:id/status` |
| Direct invite, cancel an invitation | `POST /teams/:id/invitations`, `PATCH /invitations/:id/cancel` |
| Resources: catalogue and a request form with a team picker; request history | `GET /equipment`, `POST /equipment-requests`, `GET /equipment-requests/my` |
| Bookings: slot picker with a team, upcoming and past bookings | `GET /bookings/availability`, `POST /bookings`, `GET /bookings/my` |
| Send a notification (one student, a team, an audition's applicants, or all students) | `POST /notifications` |

### Sports Officer
| Screen | Endpoints |
|---|---|
| Dashboard with charts: stock split, units by category, busiest hours, bookings by facility, maintenance by status | `GET /reports/dashboard`, `/reports/equipment`, `/reports/bookings` |
| Inventory (search), add or edit an item, stock adjustment (purchase, correction, write-off), archive | `GET/POST/PUT /equipment`, `PATCH /equipment/:id/stock`, `DELETE /equipment/:id` |
| Issue desk: requests ready to issue, then issue (quantity, coaches can get fewer, due date) | `GET /equipment-requests?status=…`, `POST /equipment-issues` |
| Active and overdue issues, then return inspection (good, damaged or destroyed, plus fine), or mark lost | `GET /equipment-issues`, `POST /equipment-returns`, `PATCH /equipment-issues/:id/lost` |
| Fines (mark paid or waived) | `GET /fines`, `PATCH /fines/:id` |
| Facilities (add, edit, block a time window, lift a block) | `POST/PUT /facilities`, `POST/GET /facilities/:id/blocks`, `PATCH /facility-blocks/:id/lift` |
| Bookings monitor (filters, cancel, mark no-show); no approval step | `GET /bookings`, `PATCH /bookings/:id/cancel`, `PATCH /bookings/:id/no-show` |
| Maintenance monitor (assign staff, close as repaired or written off); no repair-status controls | `GET /maintenance`, `PATCH /maintenance/:id/assign`, `PATCH /maintenance/:id/close` |
| Feedback inbox (respond) | `GET /feedback`, `PATCH /feedback/:id/respond` |

### Maintenance Staff
| Screen | Endpoints |
|---|---|
| Home: new (unassigned), assigned, in progress, completed in the last 30 days | `GET /reports/dashboard` |
| Queue (filters: Reported, Assigned, In progress, Repaired, Irreparable), claim | `GET /maintenance/assigned`, `PATCH /maintenance/:id/claim` |
| Request details: history timeline, add remarks, Start, then Mark repaired or Irreparable | `GET /maintenance/:id`, `PATCH /maintenance/:id/status` |
| Equipment lookup by ID: details, stock and maintenance history | `GET /maintenance/equipment/:id` |

Marking an item repaired does **not** put it back in stock. The officer checks it and closes the request, which is the backend rule.

### Admin
| Screen | Endpoints |
|---|---|
| Dashboard: users by role, pending coach approvals, teams, auditions, activity, plus the officer charts | `GET /reports/dashboard`, `/reports/users` |
| Users (search, filter), add or edit, change role, activate or deactivate, approve a coach's sports | `GET/POST/PUT /users`, `PATCH /users/:id/status`, `PATCH /users/:id/role`, `PATCH /users/:id/coach-sports` |
| Roles and permissions matrix (toggle, save) | `GET /roles`, `PUT /roles/:id/permissions` |
| Teams (all teams, reassign coach) | `GET /teams`, `PATCH /teams/:id/coach` |
| Reports (equipment, bookings, maintenance, fines, users, with a date range) | `GET /reports/*` |
| Notifications (compose for any audience) | `POST /notifications` |
| Settings (edit booking hours, limits, expiry), Sports, Audit log | `GET/PUT /settings`, `GET/POST/PUT /sports`, `GET /audit-logs` |

## 8. Where the brief and the backend differ

I'll follow the backend and the agreed rules in `decisions.md`. Items 1–6 are reported, not faked:

1. **Forgot password:** no endpoint. No screen; the login page says "Contact the sports office to reset your password".
2. **Images:** the backend stores no images for equipment, facilities or profiles. I'll use sport-themed icon artwork and initials avatars.
3. **Equipment "condition":** there's no condition field. Each item has unit counts (available, issued, in maintenance), shown as a stock bar. The officer's "update condition" is a stock adjustment or return inspection. "Delete" archives the item.
4. **Request statuses:** the real ones are Accepted, Waitlisted, Issued, Cancelled and Expired. There's no "Submitted", "Rejected" or "Completed".
5. **"Upcoming practice sessions" (student):** the backend has no such concept, and a student's bookings list doesn't include the coach's team bookings. See question 2.
6. **"Booking trends" chart:** the reports return busiest hours, by facility and by role, but no bookings-per-day series. See question 2.
7. **"Select student, then added to team":** the backend flow is Select, then the coach finalizes, which sends invitations, then the student accepts and becomes a member. The app shows each step.

## 9. Build and test plan

These are your phases 2–10. Each ends with a review stop and a local commit, the same as the backend.

| Phase | Content |
|---|---|
| 2 | Project setup, theme, shared components, plus a hidden "component gallery" screen for review |
| 3 | API client, token refresh, login, registration, splash, role routing, guards |
| 4 | Student |
| 5 | Coach, teams and auditions |
| 6 | Sports Officer |
| 7 | Maintenance |
| 8 | Admin |
| 9 | Cross-checks: every button against the endpoint table, error codes, empty states, small screens |
| 10 | Every role and workflow end to end against the live backend |

Screens connect to real APIs as they're built; no dummy data at any point.

**Tests:**
- Unit tests for models, the API client and token refresh.
- Widget tests for the main components and screens.
- In each phase, I drive the app myself in the browser pane at phone size (375×812) against the running backend, and check overflow at 320 px and with large text.

## 10. Decisions (answered 2026-11-29)

1. **Run target:** build mobile-first; during development, run and test as Flutter web in Chrome at phone size. The Android and iOS project folders are still generated. To run on a phone, install Android Studio later.
2. **Backend gaps:** small read-only backend additions are allowed, with tests and docs:
   - the student dashboard gets the student's upcoming team practice sessions (the coach's bookings for teams the student belongs to);
   - the bookings report gets a bookings-per-day series.
   No business rule changes.
3. **App name:** SportsHub.

## 11. Phase 4 notes (Student)

- Backend addition (approved in §10): `GET /reports/dashboard` for students now returns `team_sessions`, the upcoming confirmed bookings made for the student's teams. It has one new backend test and is documented in api.md.
- Equipment filters: by sport, "available now" and search. The backend accepts a `category` filter but has no list of categories, so the app filters by sport instead of inventing category names.
- The "Upcoming bookings" figure on the home screen is the total from `GET /bookings/my?upcoming=true`. The dashboard's own list stops at 3.
- Booking: tap a start slot, then tap later slots to extend, up to the backend's `max_booking_hours`. A clash at the moment of booking (`SLOT_UNAVAILABLE`) refreshes the grid and asks the user to pick again.
- Selection flow as in the backend: apply, then the coach selects, then the invitation appears on My Team, then the student accepts and joins.
- Deep links and browser refreshes now survive session restore: the splash keeps the target in `?from=` and opens it if the role may see it.

## 12. Phase 5 notes (Coach)

- **A team is required:** the backend requires a team for coach equipment requests and coach bookings, so the app asks for one. The brief called it optional. Coach requests allow up to the item's per-team limit.
- **Selection flow, as the backend enforces it:**
  1. Publish, and eligible students are notified.
  2. Close registration.
  3. Select or reject each applicant. Selecting sends an invitation, and the student joins when they accept.
  4. Finalize: undecided applicants are rejected and decisions lock.

  The app only offers Select and Reject while registration is closed.
- **Applicant filters:** status, gender and year, on data the backend already returns. (A "hide current team members" filter was removed later at the user's request; the audition's own "Exclude current team members" rule covers that case.)
- **Direct invites:** the backend has no student search for coaches, so a coach can only invite former members and people who applied to the team's auditions. Inviting any student would need a small read-only search endpoint; that is listed in the open questions.
- **Messaging:** the coach can send to one of their teams, an audition's applicants, chosen students (their members and applicants), or all students. The backend's audience rules apply.
- **Audition times:** sent in India time with an explicit `+05:30` offset, and checked against the backend's schedule rules (deadline in the future and before the start) before sending.

## 13. Phase 6 notes (Sports Officer)

- **Backend addition (approved in §10):** `GET /reports/bookings` adds `by_day`, one row per local day, capped at 366 days. It has 2 new backend tests. It feeds the "Booking trend" chart (the last 14 days and the next 7).
- **Assigning staff:** officers can't list users, so the maintenance staff to assign come from the maintenance report's `by_staff` list. That list also shows each person's open workload.
- **No approvals:** bookings and ordinary equipment requests need none. The officer issues collected items (coaches may receive fewer units than requested), inspects returns (good, damaged to maintenance, or destroyed and written off, with an optional fine), marks items lost, and settles fines (paid at the office, or waived).
- **Repairs:** the officer never changes a repair's status. Staff mark a job repaired or irreparable; the officer only assigns staff and then accepts or reopens (reopening needs a reason).
- **Stock:** quantities change only through logged adjustments (purchase, correction, write-off). The details form never edits quantities directly.
- **Blocking a facility** cancels confirmed bookings in the window; the backend notifies the people affected and the app shows how many bookings were cancelled.

## 14. Phase 7 notes (Maintenance Staff)

- **Workflow, as the backend enforces it:**
  1. Claim a newly reported, unassigned job (or have the officer assign it).
  2. Start work: Assigned → In progress.
  3. Mark the job Repaired or Irreparable. Remarks are required.

  Marking a job repaired never puts the item back in stock; the Sports Officer checks and closes it (Phase 6).
- **Equipment lookup:** by ID, or by name for when the label is unreadable. It shows the stock breakdown, any open repair, and every past repair with its history.
- **Filters:** the request list adds client-side filters on top of `GET /maintenance/assigned` ("new" = unassigned only, "my open jobs" = assigned to me and not closed), because the endpoint mixes the two when unclaimed jobs are included.

## 15. Phase 8 notes (Admin)

- **Operations reuse the officer screens.** The Admin's Operations tab mounts the Sports Officer screens under `/admin/ops/...`. `OfficerRoutes` is role-aware (`useFor(role)`), so links inside those screens stay under `/admin/ops` and never point at `/officer`, which the router does not let an admin open.
- **Lockout protection:**
  - An admin cannot deactivate themselves or change their own role. The app hides those actions and the backend refuses them as well.
  - The role editor locks `roles.manage`, `users.manage` and `profile.own` on the Admin role.
- **Coach approval:** a pending coach's sports are approved or rejected one by one from the user page. The dashboard banner links to the filtered list.
- **Settings** are edited one at a time: numbers and text in a dialog, true/false with a switch. Changes apply immediately.
- **Fix found in this phase:** id-based pages (for example the role editor) kept state when only the id in the address changed, so the editor could have saved one role's permissions onto another. Every id route is now keyed by its address, and the role editor also resets when its role changes.

## 16. Phase 9 notes (cross-checks)

**What was checked:**

- **Endpoints:** the app makes 100 distinct API calls, and every one matches a route the backend registers (106 routes, read from the Express routers). Five routes are unused: `/health`, and the single-item lookups for a booking, an equipment request, an equipment issue and a feedback item, whose data the lists already return.
- **Error codes:** every code the app checks for by name is one the backend sends. `ACCOUNT_PENDING` is not handled by name because a pending coach only ever sees the waiting screen, which calls only `/auth/me`.
- **Notification links:** the backend writes 12 kinds of `related_entity`. For every role and every kind, the link opens a real screen that the role is allowed to see (`test/cross_check_test.dart`). Every screen path written in the app is also checked against the router.
- **Buttons:** no empty handlers outside the debug-only gallery. Every action that changes data either goes through `AsyncButton` (busy state, no double send) or sits behind a confirm dialog with error handling.
- **Small screens:** all 79 routes were compared with the 320 px, 130% text tests. The missing ones were added (coach edit and booking screens, profile, my reports, the sign-in screens, the waiting screen). Each of those tests now also fails if it gets redirected.
- **Design:** no plain app bars or hard-coded font sizes. Two accent colours that were typed out by hand in 12 files are now tokens (`AppColors.orange`, `AppColors.cyan`).

**Fixed:**

- **"Log out of all devices"** said it had succeeded even when the server was never reached, while the other devices stayed signed in. It now keeps you signed in and shows the error. Logging out on this device still works offline.
- **My Team** quietly left out invitations, applications or practice sessions when they failed to load, so a student could miss an invitation. It now shows an error card with Try again.
- **Registration** overflowed by 19 px on a 320 px phone with large text. The sign-in layout's sheet now takes its natural height.
- **Account notifications** (role changed, account reactivated, coach sports decided) now open the profile instead of only showing the message.
- **Small-screen tests** for `/student/profile`, `/coach/profile` and `/maintenance/profile` were testing a redirect, because the profile is the shared `/profile`.
- **Forgot password:** the dialog said the sports office would set a new password, but the backend has no way to do that (§8, item 1). It now says the feature isn't available yet. Adding it would need a new backend endpoint that changes data, which is the user's decision.

## 17. Phase 10 report (end-to-end run)

**Setup:** a second backend on port 3100 (`api-e2e-3100` in `.claude/launch.json`, `NODE_ENV=test`) used the test database, freshly reset with the demo seed (`npm run db:reset -- --test`). The app ran at phone size (375×812) against it. The development database on port 3000 was not touched.

**One connected story, driven through the app's screens:**

| Role | What was done | Result |
|---|---|---|
| Student (Aman) | Requested a cricket bat; booked Badminton Court 1 for 30 Nov, 4–5 PM; reported a punctured basketball; sent feedback | Request accepted straight away; booking confirmed; report #1 created; home counters updated (1 open request, 1 upcoming booking) |
| Sports Officer | Saw all of it on the dashboard; issued the bat; recorded its return as damaged with a ₹200 fine; assigned report #1 to Mohan; replied to and resolved the feedback; checked bookings and fines | Damaged bat became maintenance job #2; fine #1 created; job history recorded every step |
| Maintenance (Mohan) | Claimed job #2; started both jobs; finished #2 as repaired and #1 as irreparable, with remarks | Both jobs waited for the officer's check |
| Coach (Arjun) | Announced and published "E2E Fast Bowlers Trial"; after Rohit applied, closed registration, selected him and finalized; requested training cones for the team | Invitation sent on selection; decisions locked; team request accepted |
| Student (Rohit) | Saw the audition, applied; opened the "Selected" notification, which led to My Team; joined the team | Team went to 2 of 20 members |
| Admin | Approved the pending coach's sport; through Operations accepted the repair and the write-off (reopen without remarks was refused); marked the fine paid; sent an announcement to all students; read the audit log and reports | Coach activated; jobs closed; "Sent to 4 people" (one student is deactivated); the audit log lists every action above in order |

**Found and fixed in this phase:**

- Confirm dialogs broke long button labels mid-word ("Irreparabl/e", "Close registratio/n"). They now stack the buttons when either label would not fit on one line.
- "Accept write-off" was cut to "Accept …" on a 375 px phone. The check-the-work buttons are now stacked, with the main action on top.
- Sport, category and role tags were read by screen readers as "Status: Cricket". Only real statuses get the "Status:" prefix now.
- The coach's team card was announced as a progress bar. It now reads as one tappable card ("TIET Cricket XI, Cricket, 2 of 20 members").
- A coach with a single active team now gets it preselected on the announce form.

**Not app bugs (noted):**

- In the browser pane, quick repeated taps sometimes don't register; the app always showed what the backend actually stored.
- The backend lets a cricket coach request football equipment for a cricket team. That is a backend rule; the app follows it.

**Still open (needs a decision or backend work):**

1. ~~Forgot password~~: resolved after Phase 10, see §18.
2. **Coach direct invites:** no student search for coaches, so they can only invite past members and applicants (§13).

**Tests:** 222 Flutter tests pass and `flutter analyze` is clean.

## 18. Admin password reset (added after Phase 10)

- **Backend:** `PATCH /users/:id/password` (users.manage) with `new_password`. It sets the hash, bumps `token_version`, revokes every refresh session, notifies the user (`PASSWORD_RESET`) and writes an audit entry without the password. Resetting your own password is refused (`CANNOT_CHANGE_SELF`). 2 backend tests; the route is in the Postman collection. 553 backend tests pass.
- **App:** the Admin user page has "Reset password", which opens a sheet with a temporary password, typed twice and checked against the registration rules. On your own account the option goes to your profile instead. The login page's "Forgot password?" now tells people to ask the sports office for a temporary password.
- **Not done (would need a schema change):** forcing the user to change the temporary password at their next login.

## 19. Changes after review (2026-12-01)

- **Repeated buttons removed:** the home screens no longer repeat the bottom tabs. Removed: the Student's "Request equipment / Book facility / My team" tiles (Report damage stays, it has no tab), "View all", "My bookings" and "Book a facility" links; all six Coach quick actions and the "All teams" / "All" links; the Maintenance quick actions and "All requests". Officer and Admin cards show live numbers and stay.
- **Year of study:** Year 5 removed; M.Tech and PhD added (stored as 6 and 7; migration 004 changes both database checks). One list (`Fmt.studentYears`) feeds registration, the admin user forms, audition eligibility and the applicant filter; `Fmt.studentYear` shows the label everywhere.
- **Maintenance:** the equipment Lookup tab, its screen and the "Equipment #N history" button are removed. The "My open jobs" filter is removed (it repeated Assigned, In progress and Awaiting check); the request list opens on Assigned.
- **Coach:** the "Hide team members" applicant filter is removed.
- **Bookings:** booking cards hold their own buttons (No-show, Cancel) instead of showing them under the card.
- **Demo data:** `npm run db:demo` (db/demo.js) rebuilds the development database with 150 students (Year 1–4, M.Tech, PhD), 11 approved and 2 pending coaches across the sports, 4 sports officers (2 day shift, 2 night shift), 5 maintenance staff and 2 admins, plus 30 equipment items, 13 facilities, 13 teams and four weeks of activity. All activity goes through the real services with the API's validators; past events are made by moving each batch's timestamps back. Accounts are listed in `docs/demo-accounts.md`.
