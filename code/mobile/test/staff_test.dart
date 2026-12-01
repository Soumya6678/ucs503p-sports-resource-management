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

import 'fake_backend.dart';
import 'helpers.dart';
import 'staff_backend.dart';

void main() {
  late StaffWorld world;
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

  setUp(() => world = StaffWorld());

  testWidgets('home shows workload and the jobs to do', (tester) async {
    await start(tester);
    expect(find.text('New requests'), findsWidgets);
    expect(find.text('Assigned to me'), findsOneWidget);
    await reveal(tester, find.text('Hoop net torn'));
    expect(find.text('Ball punctured'), findsOneWidget);
  });

  testWidgets('claim a new job from the queue', (tester) async {
    await start(tester);
    await go(tester, '/maintenance/requests?filter=new');
    expect(find.text('Hoop net torn'), findsOneWidget);
    expect(find.text('Ball punctured'), findsNothing); // already mine, not "new"
    await tester.tap(find.widgetWithText(FilledButton, 'Claim'));
    await tester.pumpAndSettle();
    expect(world.jobs[2]!['assigned_to'], StaffWorld.me);
    expect(find.text('No new requests'), findsOneWidget);
  });

  testWidgets('start work, then finishing needs remarks, then mark repaired', (tester) async {
    await start(tester);
    await go(tester, '/maintenance/requests/1');
    await reveal(tester, find.widgetWithText(FilledButton, 'Start work'));
    await tester.tap(find.widgetWithText(FilledButton, 'Start work'));
    await tester.pumpAndSettle();
    expect(world.jobs[1]!['status'], 'IN_PROGRESS');

    await reveal(tester, find.widgetWithText(FilledButton, 'Repaired'));
    await tester.tap(find.widgetWithText(FilledButton, 'Repaired'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Describe what you did'), findsOneWidget);
    expect(world.jobs[1]!['status'], 'IN_PROGRESS');

    await tester.enterText(find.widgetWithText(TextFormField, 'Repair remarks'), 'Patched the bladder');
    await tester.tap(find.widgetWithText(FilledButton, 'Repaired'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.widgetWithText(FilledButton, 'Repaired').last);
    await tester.pumpAndSettle();
    expect(world.patches['/maintenance/1/status']!.last, {'status': 'REPAIRED', 'remarks': 'Patched the bladder'});
    await reveal(tester, find.textContaining('Waiting for the Sports Officer'));
    expect(find.textContaining('Waiting for the Sports Officer'), findsOneWidget);
  });

  group('small screens', () {
    for (final path in const [
      '/maintenance',
      '/maintenance/requests',
      '/maintenance/requests?filter=new',
      '/maintenance/requests/1',
      '/maintenance/requests/2',
      '/profile',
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
          for (var i = 0; i < 6; i++) {
            await tester.drag(scroll.last, const Offset(0, -400), warnIfMissed: false);
            await tester.pump(const Duration(milliseconds: 200));
          }
        }
        expect(tester.takeException(), isNull);
        await tester.pump(const Duration(seconds: 1));
      });
    }
  });

  test('maintenance notification links', () {
    AppNotification n(String e, [int? id]) =>
        AppNotification(id: 1, title: '', message: '', type: 'X', isRead: false, relatedEntity: e, relatedId: id);
    expect(notificationTarget(n('maintenance_request', 7), Role.maintenance), '/maintenance/requests/7');
    expect(notificationTarget(n('equipment', 4), Role.maintenance), isNull); // no equipment screen for staff
    expect(notificationTarget(n('booking', 4), Role.maintenance), isNull);
  });
}
