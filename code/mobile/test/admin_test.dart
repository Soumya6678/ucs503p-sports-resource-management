import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sportshub/app.dart';
import 'package:sportshub/core/api/api_client.dart';
import 'package:sportshub/core/auth/app_user.dart';
import 'package:sportshub/core/auth/session.dart';
import 'package:sportshub/core/auth/token_store.dart';
import 'package:sportshub/core/router/app_router.dart';
import 'package:sportshub/core/theme/app_theme.dart';
import 'package:sportshub/features/notifications/data/notification_repository.dart';
import 'package:sportshub/features/notifications/notification_links.dart';
import 'package:sportshub/features/officer/officer_routes.dart';

import 'admin_backend.dart';
import 'fake_backend.dart';
import 'helpers.dart';

void main() {
  late AdminWorld world;
  late ProviderContainer container;

  Future<void> start(WidgetTester tester, {Size size = const Size(390, 844), double textScale = 1}) async {
    AppTheme.useBrandFonts = false;
    setScreen(tester, size);
    final api = ApiClient(
      tokens: MemoryTokenStore(const Tokens(access: 'A', refresh: 'R')),
      baseUrl: 'http://test/api',
      adapter: FakeBackend(world.handle),
    );
    container = ProviderContainer(overrides: [apiClientProvider.overrideWithValue(api)]);
    addTearDown(container.dispose);
    addTearDown(() => OfficerRoutes.useFor(null));
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MediaQuery.withClampedTextScaling(
          minScaleFactor: textScale,
          maxScaleFactor: textScale,
          child: const SportsHubApp(),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> go(WidgetTester tester, String path) async {
    container.read(routerProvider).go(path);
    await tester.pumpAndSettle();
  }

  String location() => container.read(routerProvider).routerDelegate.currentConfiguration.last.matchedLocation;

  Future<void> reveal(WidgetTester tester, Finder f) async {
    final page = find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down);
    for (final dy in const [-300.0, 300.0]) {
      for (var i = 0; i < 15 && f.evaluate().isEmpty && page.evaluate().isNotEmpty; i++) {
        await tester.drag(page.last, Offset(0, dy), warnIfMissed: false);
        await tester.pumpAndSettle();
      }
    }
    await tester.ensureVisible(f);
    await tester.pumpAndSettle();
  }

  Future<void> tapVisible(WidgetTester tester, Finder f) async {
    await reveal(tester, f);
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  setUp(() => world = AdminWorld());

  testWidgets('dashboard shows people, the pending approval and operations', (tester) async {
    await start(tester);
    expect(find.text('Admin console'), findsOneWidget);
    expect(find.textContaining('waiting for sport approval'), findsOneWidget);
    expect(find.text('Total users'), findsOneWidget);
    await reveal(tester, find.text('Users by role'));
    await reveal(tester, find.text('Total equipment units'));
    expect(tester.takeException(), isNull);
  });

  testWidgets('approve a pending coach from the user page', (tester) async {
    await start(tester);
    await tester.tap(find.textContaining('waiting for sport approval'));
    await tester.pumpAndSettle();
    expect(location(), '/admin/users');
    expect(find.text('Coach Pending'), findsOneWidget);
    expect(find.text('Aman Gupta'), findsNothing); // filtered to pending coaches
    await tester.tap(find.text('Coach Pending'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Approve Basketball'));
    await tester.pumpAndSettle();
    expect(world.calls['PATCH /users/7/coach-sports']!.single, {
      'decisions': [
        {'sport_id': 3, 'status': 'APPROVED'},
      ],
    });
  });

  testWidgets('deactivate a student with a reason', (tester) async {
    await start(tester);
    await go(tester, '/admin/users/8');
    await reveal(tester, find.text('Deactivate account'));
    await tester.tap(find.text('Deactivate account'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.enterText(find.widgetWithText(TextFormField, 'Reason (optional)'), 'Left the college');
    await tester.tap(find.widgetWithText(FilledButton, 'Deactivate'));
    await tester.pumpAndSettle();
    expect(world.calls['PATCH /users/8/status']!.single, {'status': 'DEACTIVATED', 'reason': 'Left the college'});
  });

  testWidgets('reset a forgotten password with a temporary one', (tester) async {
    await start(tester);
    await go(tester, '/admin/users/8');
    await tapVisible(tester, find.text('Reset password'));
    await tester.enterText(find.widgetWithText(TextFormField, 'Temporary password'), 'Temp1234x');
    await tester.enterText(find.widgetWithText(TextFormField, 'Repeat password'), 'Temp1234y');
    await tester.tap(find.widgetWithText(FilledButton, 'Reset password'));
    await tester.pumpAndSettle();
    expect(find.text('The passwords do not match'), findsOneWidget);
    expect(world.calls['PATCH /users/8/password'], isNull);

    await tester.enterText(find.widgetWithText(TextFormField, 'Repeat password'), 'Temp1234x');
    await tester.tap(find.widgetWithText(FilledButton, 'Reset password'));
    await tester.pumpAndSettle();
    expect(world.calls['PATCH /users/8/password']!.single, {'new_password': 'Temp1234x'});
    expect(find.text('Repeat password'), findsNothing); // sheet closed
  });

  testWidgets('an admin cannot deactivate or re-role themselves', (tester) async {
    await start(tester);
    await go(tester, '/admin/users/1');
    expect(find.text('You cannot change your own role'), findsOneWidget);
    expect(find.text('Deactivate account'), findsNothing);
  });

  testWidgets('create a student account with the profile fields', (tester) async {
    await start(tester);
    await go(tester, '/admin/users/new');
    await tester.enterText(find.widgetWithText(TextFormField, 'Full name'), 'Riya Shah');
    await tester.enterText(find.widgetWithText(TextFormField, 'Email'), 'riya@thapar.edu');
    await tester.enterText(find.widgetWithText(TextFormField, 'Temporary password'), 'Welcome123');
    await reveal(tester, find.widgetWithText(TextFormField, 'Roll number'));
    await tester.enterText(find.widgetWithText(TextFormField, 'Roll number'), '102203111');
    await tester.enterText(find.widgetWithText(TextFormField, 'Department'), 'Biotech');
    await tapVisible(tester, find.text('Year'));
    await tester.tap(find.text('Year 1').last);
    await tester.pumpAndSettle();
    await tapVisible(tester, find.text('Gender'));
    await tester.tap(find.text('Female').last);
    await tester.pumpAndSettle();
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Create account'));
    expect(world.calls['POST /users']!.single, {
      'name': 'Riya Shah',
      'email': 'riya@thapar.edu',
      'password': 'Welcome123',
      'role': 'STUDENT',
      'roll_number': '102203111',
      'department': 'Biotech',
      'year': 1,
      'gender': 'FEMALE',
    });
    expect(location(), '/admin/users/99');
  });

  testWidgets('edit a role: admin core permissions are locked', (tester) async {
    await start(tester);
    await go(tester, '/admin/more/roles/5');
    await reveal(tester, find.widgetWithText(CheckboxListTile, 'Manage users'));
    final locked = tester.widget<CheckboxListTile>(find.widgetWithText(CheckboxListTile, 'Manage users'));
    expect(locked.onChanged, isNull);
    await go(tester, '/admin/more/roles/1');
    await reveal(tester, find.widgetWithText(CheckboxListTile, 'Submit feedback'));
    await tester.tap(find.widgetWithText(CheckboxListTile, 'Submit feedback'));
    await tester.pump();
    await reveal(tester, find.widgetWithText(FilledButton, 'Save permissions'));
    await tester.tap(find.widgetWithText(FilledButton, 'Save permissions'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.widgetWithText(FilledButton, 'Save').last);
    await tester.pumpAndSettle();
    expect(world.permissions[1], {'profile.own', 'booking.create', 'equipment.view', 'feedback.submit'});
  });

  testWidgets('change a numeric setting', (tester) async {
    await start(tester);
    await go(tester, '/admin/more/settings');
    await tester.tap(find.text('Setting booking.max_hours_student'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'Value'), '3');
    await tester.tap(find.widgetWithText(FilledButton, 'Save'));
    await tester.pumpAndSettle();
    expect(world.calls['PUT /settings/booking.max_hours_student']!.single, {'value': 3});
  });

  testWidgets('send an announcement to a role', (tester) async {
    await start(tester);
    await go(tester, '/admin/more/notify');
    await tester.tap(find.text('A role'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'Title'), 'Inventory audit');
    await tester.enterText(find.widgetWithText(TextFormField, 'Message'), 'Count stock on Friday.');
    await reveal(tester, find.widgetWithText(FilledButton, 'Send announcement'));
    await tester.tap(find.widgetWithText(FilledButton, 'Send announcement'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.widgetWithText(FilledButton, 'Send').last);
    await tester.pumpAndSettle();
    expect(world.calls['POST /notifications']!.single['audience'], {'type': 'ROLE', 'role': 'STUDENT'});
  });

  testWidgets('operations reuse the officer screens under /admin/ops', (tester) async {
    await start(tester);
    await go(tester, '/admin/ops');
    await tester.tap(find.text('Equipment'));
    await tester.pumpAndSettle();
    expect(location(), '/admin/ops/equipment');
    await tester.tap(find.text('Cricket Ball (Leather)'));
    await tester.pumpAndSettle();
    expect(location(), '/admin/ops/equipment/2'); // not /officer/..., which admins can't open
    expect(find.text('Manage equipment'), findsOneWidget);
  });

  testWidgets('reports load every section', (tester) async {
    await start(tester);
    await go(tester, '/admin/more/reports');
    expect(find.text('User distribution'), findsOneWidget);
    await reveal(tester, find.text('Most requested'));
    await reveal(tester, find.textContaining('5.5 hours'));
    await reveal(tester, find.text('Unpaid by person'));
    expect(tester.takeException(), isNull);
  });

  group('small screens', () {
    for (final path in const [
      '/admin',
      '/admin/users',
      '/admin/users/7',
      '/admin/users/8',
      '/admin/users/new',
      '/admin/ops',
      '/admin/ops/teams',
      '/admin/ops/equipment/2',
      '/admin/ops/maintenance/2',
      '/admin/ops/fines',
      '/admin/more',
      '/admin/more/roles',
      '/admin/more/roles/1',
      '/admin/more/settings',
      '/admin/more/sports',
      '/admin/more/reports',
      '/admin/more/audit',
      '/admin/more/notify',
    ]) {
      testWidgets('$path fits a 320 px phone at 130% text', (tester) async {
        await start(tester, size: const Size(320, 640), textScale: 1.3);
        await go(tester, path);
        // A wrong path would redirect and quietly test some other screen.
        expect(
          container.read(routerProvider).routerDelegate.currentConfiguration.uri.path,
          Uri.parse(path).path,
          reason: '$path redirected',
        );
        final scroll = find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down);
        if (scroll.evaluate().isNotEmpty) {
          for (var i = 0; i < 8; i++) {
            await tester.drag(scroll.last, const Offset(0, -400), warnIfMissed: false);
            await tester.pump(const Duration(milliseconds: 200));
          }
        }
        expect(tester.takeException(), isNull);
        await tester.pump(const Duration(seconds: 1));
      });
    }
  });

  test('admin notification links', () {
    OfficerRoutes.useFor(Role.admin);
    addTearDown(() => OfficerRoutes.useFor(null));
    AppNotification n(String e, [int? id]) =>
        AppNotification(id: 1, title: '', message: '', type: 'X', isRead: false, relatedEntity: e, relatedId: id);
    expect(notificationTarget(n('user', 7), Role.admin), '/admin/users/7');
    expect(notificationTarget(n('booking', 1), Role.admin), '/admin/ops/bookings');
    expect(notificationTarget(n('maintenance_request', 2), Role.admin), '/admin/ops/maintenance/2');
    expect(notificationTarget(n('team', 2), Role.admin), '/admin/ops/teams');
  });
}
