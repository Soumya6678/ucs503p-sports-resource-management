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
import 'package:sportshub/features/dashboard/officer_dashboard_screen.dart';
import 'package:sportshub/features/notifications/data/notification_repository.dart';
import 'package:sportshub/features/notifications/notification_links.dart';
import 'package:sportshub/features/officer/bookings_monitor_screen.dart';
import 'package:sportshub/features/officer/data/officer_repository.dart';

import 'fake_backend.dart';
import 'helpers.dart';
import 'officer_backend.dart';

void main() {
  late OfficerWorld world;
  late FakeBackend backend;
  late ProviderContainer container;

  Future<void> start(WidgetTester tester, {Size size = const Size(390, 844), double textScale = 1}) async {
    AppTheme.useBrandFonts = false;
    setScreen(tester, size);
    backend = FakeBackend(world.handle);
    final api = ApiClient(
      tokens: MemoryTokenStore(const Tokens(access: 'A', refresh: 'R')),
      baseUrl: 'http://test/api',
      adapter: backend,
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

  Future<void> tapVisible(WidgetTester tester, Finder f) async {
    await reveal(tester, f);
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  /// Taps a button whose action opens a dialog (it keeps spinning meanwhile).
  Future<void> tapThenDialog(WidgetTester tester, Finder f) async {
    await reveal(tester, f);
    await tester.tap(f);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
  }

  setUp(() => world = OfficerWorld());

  testWidgets('dashboard shows stats, work queues and charts', (tester) async {
    await start(tester);
    expect(find.text('Sports office'), findsOneWidget);
    expect(find.text('Total equipment units'), findsOneWidget);
    await reveal(tester, find.text('Ready to issue'));
    expect(find.text('Unpaid fines'), findsOneWidget);
    await reveal(tester, find.text('Booking trend'));
    expect(tester.takeException(), isNull);
  });

  testWidgets('issue fewer units to a coach when stock is short', (tester) async {
    await start(tester);
    await go(tester, '/officer/equipment?tab=1');
    expect(find.text('Cricket Ball (Leather) × 3'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Issue'));
    await tester.pumpAndSettle();
    expect(find.text('Max 2'), findsOneWidget); // limited by stock
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Record issue'));
    expect(world.posts['/equipment-issues']!.single, {'request_id': 31, 'quantity': 2});
  });

  testWidgets('return inspection splits good and damaged units with a fine', (tester) async {
    await start(tester);
    await go(tester, '/officer/equipment?tab=2');
    await tester.tap(find.widgetWithText(FilledButton, 'Return'));
    await tester.pumpAndSettle();
    // 2 outstanding: one good, one damaged.
    await tester.tap(find.byTooltip('Decrease').first);
    await tester.pump();
    await tester.tap(find.byTooltip('Increase').at(1));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'Fine in rupees (optional)'), '300');
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Record return'));
    expect(world.posts['/equipment-returns']!.single, {
      'issue_id': 41,
      'items': [
        {'quantity': 1, 'outcome': 'GOOD'},
        {'quantity': 1, 'outcome': 'DAMAGED', 'fine_amount': 300.0},
      ],
    });
  });

  testWidgets('record a stock purchase', (tester) async {
    await start(tester);
    await go(tester, '/officer/equipment/2');
    expect(find.text('30 units in total'), findsOneWidget);
    await tester.tap(find.byTooltip('Increase').first);
    await tester.pump();
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Add 2'));
    expect(world.patches['PATCH /equipment/2/stock']!.single, {'change': 2, 'reason': 'PURCHASE'});
  });

  testWidgets('add a new equipment type', (tester) async {
    await start(tester);
    await go(tester, '/officer/equipment/new');
    await tester.enterText(find.widgetWithText(TextFormField, 'Name'), 'Hockey Stick');
    await tester.tap(find.text('Sport'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cricket').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'Category'), 'Stick');
    await reveal(tester, find.widgetWithText(TextFormField, 'Starting quantity'));
    await tester.enterText(find.widgetWithText(TextFormField, 'Starting quantity'), '12');
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Add equipment'));
    final sent = world.posts['/equipment']!.single;
    expect(sent['name'], 'Hockey Stick');
    expect(sent['sport_id'], 1);
    expect(sent['total_quantity'], 12);
    expect(sent['max_per_student'], 1);
  });

  testWidgets('mark a fine as paid', (tester) async {
    await start(tester);
    await go(tester, '/officer/fines');
    await tapThenDialog(tester, find.widgetWithText(FilledButton, 'Mark paid'));
    await tester.tap(find.widgetWithText(FilledButton, 'Mark paid').last);
    await tester.pumpAndSettle();
    expect(world.patches['PATCH /fines/4']!.single['status'], 'PAID');
  });

  testWidgets('block a facility from now until lifted', (tester) async {
    await start(tester);
    await go(tester, '/officer/facilities/1');
    await tester.tap(find.text('Block'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'Reason'), 'Pitch resurfacing');
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Block facility'));
    expect(world.posts['/facilities/1/blocks']!.single, {'reason': 'Pitch resurfacing'});
    expect(find.textContaining('2 bookings cancelled'), findsOneWidget);
  });

  testWidgets('cancel a booking with a reason; no-show only once it has started', (tester) async {
    await start(tester);
    await go(tester, '/officer/bookings');
    // Only the started booking (22) offers No-show.
    expect(find.text('No-show'), findsOneWidget);
    await tapThenDialog(tester, find.text('Cancel').first);
    await tester.enterText(find.byType(TextField).last, 'Ground closed for an event');
    await tester.tap(find.widgetWithText(FilledButton, 'Cancel booking'));
    await tester.pumpAndSettle();
    expect(world.patches['PATCH /bookings/21/cancel']!.single, {'reason': 'Ground closed for an event'});
  });

  testWidgets('assign an unassigned job to a staff member', (tester) async {
    await start(tester);
    await go(tester, '/officer/maintenance/1');
    expect(find.text('Assign'), findsWidgets);
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Assign').last);
    expect(world.patches['PATCH /maintenance/1/assign']!.single, {'assigned_to': 4});
  });

  testWidgets('reopening a repair needs a reason; accepting closes it', (tester) async {
    await start(tester);
    await go(tester, '/officer/maintenance/2');
    await tapVisible(tester, find.widgetWithText(OutlinedButton, 'Reopen'));
    expect(find.text('Say why the repair is reopened.'), findsOneWidget);
    expect(world.patches['PATCH /maintenance/2/close'], isNull);
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Accept repair'));
    expect(world.patches['PATCH /maintenance/2/close']!.single, {'decision': 'ACCEPT'});
  });

  testWidgets('reply to feedback', (tester) async {
    await start(tester);
    await go(tester, '/officer/feedback');
    await tester.tap(find.text('Nets torn'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'Reply (sent to the user)'), 'New nets ordered.');
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Save reply'));
    expect(world.patches['PATCH /feedback/6/respond']!.single, {'status': 'RESOLVED', 'response': 'New nets ordered.'});
  });

  group('small screens', () {
    for (final path in const [
      '/officer',
      '/officer/equipment',
      '/officer/equipment?tab=1',
      '/officer/equipment?tab=2',
      '/officer/equipment/2',
      '/officer/equipment/new',
      '/officer/facilities',
      '/officer/facilities/1',
      '/officer/facilities/new',
      '/officer/bookings',
      '/officer/maintenance',
      '/officer/maintenance/2',
      '/officer/fines',
      '/officer/feedback',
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

  test('units by category groups and sorts', () {
    const rows = [
      InventoryRow(name: 'a', sport: 'x', category: 'Ball', total: 30, available: 1),
      InventoryRow(name: 'b', sport: 'x', category: 'Bat', total: 50, available: 1),
      InventoryRow(name: 'c', sport: 'y', category: 'Ball', total: 25, available: 1),
    ];
    expect(unitsByCategory(rows).map((p) => '${p.label}:${p.value}'), ['Ball:55', 'Bat:50']);
  });

  test('booking windows', () {
    final today = DateTime(2026, 11, 29);
    expect(bookingWindowRange(BookingWindow.today, today), ('2026-11-29', '2026-11-29'));
    expect(bookingWindowRange(BookingWindow.next7, today), ('2026-11-29', '2026-12-05'));
    expect(bookingWindowRange(BookingWindow.past7, today), ('2026-11-22', '2026-11-29'));
    expect(bookingWindowRange(BookingWindow.all, today), (null, null));
  });

  test('officer notification links', () {
    AppNotification n(String e, [int? id]) =>
        AppNotification(id: 1, title: '', message: '', type: 'X', isRead: false, relatedEntity: e, relatedId: id);
    expect(notificationTarget(n('equipment_request', 3), Role.officer), '/officer/equipment?tab=1');
    expect(notificationTarget(n('maintenance_request', 5), Role.officer), '/officer/maintenance/5');
    expect(notificationTarget(n('fine', 1), Role.officer), '/officer/fines');
    expect(notificationTarget(n('feedback', 1), Role.officer), '/officer/feedback');
  });
}
