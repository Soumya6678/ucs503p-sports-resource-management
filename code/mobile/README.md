# SportsHub – Flutter app

Mobile app for the Sports Resource Management System. Plan and decisions: [../docs/frontend-plan.md](../docs/frontend-plan.md).

Status: **Phase 10 done**: all five roles built, cross-checked and run end to end against the real backend. See ../docs/frontend-plan.md §17 for the final report.

- **Sign-in and accounts (Phase 3):** sign-in, registration and profile.
- **Student screens (Phase 4):**
  - home dashboard;
  - equipment catalogue, request form, and My equipment (requests, items held, fines);
  - facilities with a slot picker and instant booking, and My bookings;
  - My Team (invitations, teams, practice sessions, auditions, applications).
- **Shared screens:** notifications inbox, report damage, my damage reports, feedback.
- **Coach screens (Phase 5):**
  - home dashboard;
  - teams (create, edit, archive, members with remove, direct invites, invitations with cancel);
  - auditions (announce, edit, publish, close, select or reject applicants with filters, finalize, cancel);
  - equipment requests and facility bookings for a team;
  - messaging students.
- **Sports Officer screens (Phase 6):**
  - dashboard with charts and work queues;
  - equipment: inventory, issue desk, items out with return inspection and lost, add/edit/stock/archive;
  - facilities with blocks;
  - bookings monitor;
  - maintenance monitor (assign, accept or reopen);
  - fines;
  - feedback inbox.
- **Maintenance Staff screens (Phase 7):**
  - home with workload and jobs to do;
  - request queue with filters and claim;
  - job detail: start work, finish as repaired or irreparable with remarks;
  - equipment lookup by ID or name, with repair history.
- **Admin screens (Phase 8):**
  - dashboard with users by role, pending coach approvals and the operations overview;
  - users: search and filters, create, edit, change role, approve coach sports, deactivate or reactivate;
  - operations: the Sports Officer's screens, plus all teams with coach reassignment;
  - roles and permissions, system settings, sports;
  - reports (users, equipment, bookings, maintenance, fines), audit log, announcements.

The component gallery is at `/gallery` in debug builds.

The app talks to the backend at `http://localhost:3000/api` (web) or `http://10.0.2.2:3000/api` (Android emulator). For a real phone, pass the PC's network address:

```powershell
flutter run --dart-define=API_BASE_URL=http://192.168.1.10:3000/api
```

## Run

On this PC there is no Android SDK, so during development the app runs as Flutter web at phone size:

```powershell
cd mobile
flutter pub get
flutter run -d chrome
```

To run on a phone or emulator later, install Android Studio (Android SDK + an emulator), then run `flutter run`.

## Test

```powershell
flutter analyze
flutter test
```

`test/gallery_test.dart` renders every component on 320, 375 and 430 px wide screens at normal and large (130 %) text, and fails on any layout overflow.

## Structure

```
lib/
├── core/theme/      tokens (colours, spacing, radii, shadows), Material 3 theme, sport artwork
├── core/utils/      formatting (IST dates, ₹, times, status labels)
├── core/api/        ApiClient (Dio, token refresh, error mapping), ApiException, Paged
├── core/auth/       session state, user model, secure token storage
├── core/router/     routes and role guards (redirectFor)
├── shared/widgets/  design-system components – import widgets.dart
└── features/        auth, profile, shell (role tabs), gallery; more per phase
```
