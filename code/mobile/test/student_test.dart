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
import 'package:sportshub/features/facilities/data/facility_models.dart';
import 'package:sportshub/features/facilities/facility_booking_screen.dart';
import 'package:sportshub/features/notifications/data/notification_repository.dart';
import 'package:sportshub/features/notifications/notification_links.dart';
import 'package:sportshub/features/teams/data/team_repository.dart';

import 'fake_backend.dart';
import 'helpers.dart';
import 'student_backend.dart';

void main() {
  late StudentWorld world;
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

  String location() => container.read(routerProvider).routerDelegate.currentConfiguration.last.matchedLocation;

  /// Taps something that may be below the fold.
  Future<void> tapVisible(WidgetTester tester, Finder f) async {
    await tester.ensureVisible(f);
    await tester.pumpAndSettle();
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  setUp(() => world = StudentWorld());

  group('home', () {
    testWidgets('shows backend numbers, practice sessions and unread count', (tester) async {
      await start(tester);
      expect(location(), '/student');
      // The stat strip scrolls sideways; the fourth card is built once scrolled to.
      await tester.drag(find.text('Open requests'), const Offset(-400, 0));
      await tester.pumpAndSettle();
      expect(find.text('Practice sessions'), findsOneWidget);
      expect(find.textContaining('Practice · TIET Cricket XI'), findsOneWidget);
      expect(find.byTooltip('Notifications, 1 unread'), findsOneWidget);
      expect(find.text('Welcome'), findsOneWidget);
    });

    testWidgets('pending invitation shows a call to action', (tester) async {
      world.pendingInvite = true;
      await start(tester);
      expect(find.textContaining("You've been invited"), findsOneWidget);
    });
  });

  group('equipment', () {
    testWidgets('request an in-stock item: accepted, then listed under My requests', (tester) async {
      await start(tester);
      await go(tester, '/student/equipment');
      expect(find.text('Cricket Ball (Leather)'), findsOneWidget);
      await tester.tap(find.text('Cricket Ball (Leather)'));
      await tester.pumpAndSettle();
      expect(location(), '/student/equipment/3');
      await tester.tap(find.text('Request this item'));
      await tester.pumpAndSettle();
      await tester.enterText(find.widgetWithText(TextFormField, 'Remarks (optional)'), 'For nets');
      await tapVisible(tester, find.widgetWithText(FilledButton, 'Send request'));

      expect(find.text('Request accepted'), findsOneWidget);
      final sent = backend.to('/equipment-requests').single.body as Map;
      expect(sent, {'equipment_id': 3, 'quantity': 1, 'remarks': 'For nets'});

      await tester.tap(find.text('My requests'));
      await tester.pumpAndSettle();
      expect(location(), '/student/equipment/mine');
      expect(find.text('Accepted'), findsWidgets);
      expect(find.textContaining('collect it at the sports office'), findsOneWidget);
    });

    testWidgets('out of stock joins the waitlist', (tester) async {
      world.inStock = 0;
      await start(tester);
      await go(tester, '/student/equipment/3');
      expect(find.textContaining('none free right now'), findsOneWidget);
      await tester.tap(find.text('Join the waitlist'));
      await tester.pumpAndSettle();
      await tapVisible(tester, find.widgetWithText(FilledButton, 'Join waitlist'));
      expect(find.text("You're on the waitlist"), findsOneWidget);
    });

    testWidgets('a second item of the same sport shows the backend rule', (tester) async {
      world.requests.add({'request_id': 1, 'status': 'ACCEPTED'});
      await start(tester);
      await go(tester, '/student/equipment/3');
      await tester.tap(find.text('Request this item'));
      await tester.pumpAndSettle();
      await tapVisible(tester, find.widgetWithText(FilledButton, 'Send request'));
      expect(find.textContaining('return it before requesting another'), findsOneWidget);
    });

    testWidgets('cancel an open request after confirming', (tester) async {
      world.requests.add({
        'request_id': 41,
        'equipment_id': 3,
        'equipment_name': 'Cricket Ball (Leather)',
        'sport_name': 'Cricket',
        'requested_quantity': 1,
        'status': 'WAITLISTED',
        'request_date': '2026-11-29T05:00:00.000Z',
      });
      await start(tester);
      await go(tester, '/student/equipment/mine');
      await tester.tap(find.widgetWithText(OutlinedButton, 'Cancel request'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      await tester.tap(find.widgetWithText(FilledButton, 'Cancel request'));
      await tester.pumpAndSettle();
      expect(world.requests.single['status'], 'CANCELLED');
      expect(find.text('Cancelled'), findsWidgets);
    });
  });

  group('facilities', () {
    testWidgets('pick a range of slots and book instantly', (tester) async {
      await start(tester);
      await go(tester, '/student/facilities');
      await tester.tap(find.text('Main Cricket Ground'));
      await tester.pumpAndSettle();
      expect(location(), '/student/facilities/1');

      await tapVisible(tester, find.text('7:00 AM'));
      await tapVisible(tester, find.text('8:00 AM'));
      expect(find.text('7:00 AM – 8:30 AM'), findsOneWidget);
      await tester.tap(find.text('Book now'));
      await tester.pumpAndSettle();
      await tapVisible(tester, find.widgetWithText(FilledButton, 'Confirm booking'));

      expect(find.text("You're booked!"), findsOneWidget);
      final sent = backend.to('/bookings').single.body as Map;
      expect(sent['facility_id'], 1);
      expect(sent['start_time'], '07:00');
      expect(sent['end_time'], '08:30');
      expect(sent.containsKey('team_id'), isFalse);
    });

    testWidgets('a slot taken meanwhile is reported and the grid refreshes', (tester) async {
      world.slotTaken = true;
      await start(tester);
      await go(tester, '/student/facilities/1');
      await tapVisible(tester, find.text('9:00 AM'));
      await tester.tap(find.text('Book now'));
      await tester.pumpAndSettle();
      await tapVisible(tester, find.widgetWithText(FilledButton, 'Confirm booking'));
      expect(find.textContaining('Someone just booked'), findsOneWidget);
      expect(find.text('Book now'), findsNothing);
      expect(backend.to('/bookings/availability').length, greaterThanOrEqualTo(2));
    });

    testWidgets('cancel an upcoming booking', (tester) async {
      world.bookings.add({
        'booking_id': 77,
        'facility_id': 1,
        'facility_name': 'Main Cricket Ground',
        'date': StudentWorld.day,
        'start_time': '08:00',
        'end_time': '09:00',
        'starts_at': '2099-01-01T00:00:00.000Z',
        'status': 'CONFIRMED',
      });
      await start(tester);
      await go(tester, '/student/facilities/bookings');
      await tester.tap(find.text('Cancel booking'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      await tester.tap(find.widgetWithText(FilledButton, 'Cancel booking'));
      await tester.pumpAndSettle();
      expect(world.bookings.single['status'], 'CANCELLED');
    });
  });

  group('team', () {
    testWidgets('accepting an invitation joins the team', (tester) async {
      world
        ..inTeam = false
        ..pendingInvite = true;
      await start(tester);
      await go(tester, '/student/team');
      expect(find.text("You're invited to TIET Cricket XI!"), findsOneWidget);
      await tester.tap(find.text('Join team'));
      await tester.pumpAndSettle();
      expect((backend.to('/invitations/9/respond').single.body as Map)['response'], 'ACCEPT');
      expect(find.text('Your teams'), findsOneWidget);
    });

    testWidgets('invitations that fail to load say so, with a retry', (tester) async {
      world.pendingInvite = true;
      await start(tester);
      backend.handler = (r) => r.path == '/invitations/my'
          ? FakeReply.error(500, 'INTERNAL_ERROR', 'Something went wrong')
          : world.handle(r);
      container.invalidate(pendingInvitationsProvider); // the home screen already loaded them
      await go(tester, '/student/team');
      expect(find.text("Couldn't load this"), findsOneWidget);
      expect(find.text("You're invited to TIET Cricket XI!"), findsNothing);
      backend.handler = world.handle;
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();
      expect(find.text("Couldn't load this"), findsNothing);
      expect(find.text("You're invited to TIET Cricket XI!"), findsOneWidget);
    });

    testWidgets('team members open in a sheet with coach contact', (tester) async {
      await start(tester);
      await go(tester, '/student/team');
      await tester.tap(find.text('TIET Cricket XI').first);
      await tester.pumpAndSettle();
      expect(find.text('coach.cricket@thapar.edu'), findsOneWidget);
      expect(find.text('Aman Verma'), findsOneWidget);
    });

    testWidgets('apply for an audition, then withdraw', (tester) async {
      world.inTeam = false;
      await start(tester);
      await go(tester, '/student/team');
      expect(find.text("You're not in a team yet"), findsOneWidget);
      await tapVisible(tester, find.text('Football trials 2026'));
      expect(location(), '/student/team/auditions/7');
      await tester.tap(find.text('Apply for audition'));
      await tester.pumpAndSettle();
      expect(world.applications, {7});
      expect(find.text('Withdraw application'), findsOneWidget);
      await tester.dragUntilVisible(
        find.textContaining('You are registered'),
        find.byType(ListView).last,
        const Offset(0, -300),
      );
      expect(find.textContaining('You are registered'), findsOneWidget);

      // Let the success message clear before tapping the button beneath it.
      await tester.pump(const Duration(seconds: 5));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Withdraw application'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      await tester.tap(find.widgetWithText(FilledButton, 'Withdraw'));
      await tester.pumpAndSettle();
      expect(world.applications, isEmpty);
    });
  });

  testWidgets('tapping a notification marks it read', (tester) async {
    await start(tester);
    await tester.tap(find.byTooltip('Notifications, 1 unread'));
    await tester.pumpAndSettle();
    expect(location(), '/notifications');
    await tester.tap(find.text('Welcome'));
    await tester.pumpAndSettle();
    expect(world.notificationsRead, {1});
  });

  group('small screens', () {
    for (final path in const [
      '/student',
      '/student/equipment',
      '/student/equipment/3',
      '/student/equipment/mine',
      '/student/facilities',
      '/student/facilities/1',
      '/student/facilities/bookings',
      '/student/team',
      '/student/team/auditions/7',
      '/profile',
      '/my-reports',
      '/notifications',
      '/report-damage',
      '/feedback',
    ]) {
      testWidgets('$path fits a 320 px phone at 130% text', (tester) async {
        world.pendingInvite = true;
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

  group('slot grid', () {
    Availability avail({List<Map<String, dynamic>> busy = const [], List<String> free = const []}) =>
        Availability.fromJson({
          'facility_id': 1,
          'date': '2026-12-02',
          'open_time': '06:00',
          'close_time': '08:00',
          'slot_minutes': 30,
          'max_booking_hours': 2,
          'bookable_until': '2026-12-12',
          'busy': busy,
          'free_slots': [
            for (final s in free) {'start_time': s, 'end_time': 'x'},
          ],
        });

    test('marks free, mine, booked, blocked and past slots', () {
      final g = buildSlotGrid(
        avail(
          busy: [
            {'type': 'BOOKED', 'start_time': '06:30', 'end_time': '07:00', 'mine': true},
            {'type': 'BOOKED', 'start_time': '07:00', 'end_time': '07:30'},
            {'type': 'BLOCKED', 'start_time': '07:30', 'end_time': '08:00'},
          ],
        ),
      );
      expect(g.map((e) => e.$2), [SlotState.past, SlotState.mine, SlotState.booked, SlotState.blocked]);
    });

    test('selection overrides free', () {
      final g = buildSlotGrid(avail(free: ['06:00', '06:30', '07:00', '07:30']), selStart: 1, selEnd: 2);
      expect(g.map((e) => e.$2), [SlotState.free, SlotState.selected, SlotState.selected, SlotState.free]);
      expect(avail().maxSlots, 4);
    });
  });

  test('notification links go to the right student screens', () {
    AppNotification n(String? e, [int? id]) =>
        AppNotification(id: 1, title: '', message: '', type: 'X', isRead: false, relatedEntity: e, relatedId: id);
    expect(notificationTarget(n('booking', 5), Role.student), '/student/facilities/bookings');
    expect(notificationTarget(n('selection_event', 7), Role.student), '/student/team/auditions/7');
    expect(notificationTarget(n('team_invitation', 9), Role.student), '/student/team');
    expect(notificationTarget(n('fine', 2), Role.student), '/student/equipment/mine');
    expect(notificationTarget(n(null), Role.student), isNull);
    expect(notificationTarget(n('booking', 5), Role.maintenance), isNull);
  });
}
