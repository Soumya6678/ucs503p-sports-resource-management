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
import 'package:sportshub/features/teams/audition_form_screen.dart';
import 'package:sportshub/features/teams/coach_audition_screen.dart';
import 'package:sportshub/features/teams/data/team_models.dart';

import 'coach_backend.dart';
import 'fake_backend.dart';
import 'helpers.dart';

void main() {
  late CoachWorld world;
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

  /// Scrolls the page (lazily built lists) until [f] exists, then into view.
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
    await tester.pumpAndSettle();
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  /// Taps a button that opens a confirm dialog while it keeps spinning, then confirms.
  Future<void> confirmVia(WidgetTester tester, Finder button, String confirmLabel) async {
    await reveal(tester, button);
    await tester.tap(button);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.widgetWithText(FilledButton, confirmLabel).last);
    await tester.pumpAndSettle();
  }

  setUp(() => world = CoachWorld());

  testWidgets('home shows teams, applicants and the running audition', (tester) async {
    await start(tester);
    expect(location(), '/coach');
    expect(find.text('Welcome back, Coach!'), findsOneWidget);
    expect(find.text('Cricket XI Trials'), findsOneWidget);
    expect(find.text('2 applicants'), findsOneWidget);
    expect(find.text('TIET Cricket XI'), findsWidgets);
  });

  testWidgets('create a team for an approved sport only', (tester) async {
    await start(tester);
    await go(tester, '/coach/teams/new');
    await tester.tap(find.text('Sport'));
    await tester.pumpAndSettle();
    expect(find.text('Football'), findsNothing); // pending approval → not offered
    await tester.tap(find.text('Cricket').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'Team name'), 'Cricket Women XI');
    await tester.enterText(find.widgetWithText(TextFormField, 'Maximum members (optional)'), '18');
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Create team'));
    final sent = backend.to('/teams').where((r) => r.method == 'POST').single.body as Map;
    expect(sent, {'name': 'Cricket Women XI', 'sport_id': 1, 'max_members': 18});
    expect(location(), startsWith('/coach/teams/5'));
  });

  group('audition', () {
    testWidgets('announce form checks the schedule before sending', (tester) async {
      await start(tester);
      await go(tester, '/coach/teams/auditions/new?team=1');
      await tester.enterText(find.widgetWithText(TextFormField, 'Title'), 'Spring trials');
      await tester.enterText(find.widgetWithText(TextFormField, 'Venue'), 'Main Ground');
      await tapVisible(tester, find.widgetWithText(FilledButton, 'Announce audition'));
      expect(find.text('Choose the audition date and time'), findsOneWidget);
      expect(backend.to('/selection-events').where((r) => r.method == 'POST'), isEmpty);
    });

    testWidgets('with a single active team, the announce form preselects it', (tester) async {
      world.teams.removeWhere((t) => t['team_id'] != 1);
      await start(tester);
      await go(tester, '/coach/teams/auditions/new');
      expect(find.text('TIET Cricket XI (Cricket)'), findsOneWidget);
    });

    testWidgets('edit sends the changed schedule in India time', (tester) async {
      await start(tester);
      await go(tester, '/coach/teams/auditions/1/edit');
      await tester.enterText(find.widgetWithText(TextFormField, 'Venue'), 'Nets Area');
      await tapVisible(tester, find.widgetWithText(FilledButton, 'Save changes'));
      final put = backend.to('/selection-events/1').where((r) => r.method == 'PUT').single.body as Map;
      expect(put['venue'], 'Nets Area');
      expect(put['event_date'], CoachWorld.eventDay);
      expect(put['start_time'], '16:00');
      expect(put['registration_deadline'], endsWith('+05:30'));
      expect(put['eligible_years'], [1, 2, 3, 4]);
    });

    testWidgets('a finalized audition cannot be edited', (tester) async {
      world.auditionStatus = 'FINALIZED';
      await start(tester);
      await go(tester, '/coach/teams/auditions/1/edit');
      expect(find.text('This audition can no longer be edited'), findsOneWidget);
      expect(find.text('Save changes'), findsNothing);
    });

    testWidgets('decisions are hidden while registration is open', (tester) async {
      await start(tester);
      await go(tester, '/coach/teams/auditions/1');
      expect(find.text('Rohit Jain'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Select'), findsNothing);
      expect(find.textContaining('Close registration to start selecting'), findsOneWidget);
    });

    testWidgets('close registration, select one applicant, reject another, finalize', (tester) async {
      await start(tester);
      await go(tester, '/coach/teams/auditions/1');
      await confirmVia(tester, find.widgetWithText(FilledButton, 'Close registration'), 'Close registration');
      expect(world.statusActions, ['CLOSE']);

      await confirmVia(tester, find.widgetWithText(FilledButton, 'Select').first, 'Select');
      expect(world.applicants.first['status'], 'SELECTED');
      expect(find.textContaining('Invitation pending'), findsOneWidget);

      await confirmVia(tester, find.widgetWithText(OutlinedButton, 'Reject').last, 'Reject');
      expect(world.applicants.last['status'], 'REJECTED');

      await confirmVia(tester, find.widgetWithText(FilledButton, 'Finalize selections'), 'Finalize');
      expect(world.statusActions, ['CLOSE', 'FINALIZE']);
      expect(find.widgetWithText(FilledButton, 'Select'), findsNothing);
    });

    testWidgets('applicant filters narrow the list', (tester) async {
      await start(tester);
      await go(tester, '/coach/teams/auditions/1');
      await tester.tap(find.text('Gender'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Female').last);
      await tester.pumpAndSettle();
      expect(find.text('Kavya Rao'), findsOneWidget);
      expect(find.text('Rohit Jain'), findsNothing);
    });
  });

  group('team', () {
    testWidgets('remove a member after confirming', (tester) async {
      await start(tester);
      await go(tester, '/coach/teams/1');
      expect(find.text('Aman Gupta'), findsOneWidget);
      await tester.tap(find.byTooltip('Remove Aman Gupta'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Remove'));
      await tester.pumpAndSettle();
      expect(world.members.first['status'], 'REMOVED');
    });

    testWidgets('invite a past applicant directly, then cancel the invitation', (tester) async {
      await start(tester);
      await go(tester, '/coach/teams/1');
      await tester.tap(find.text('Invite a student'));
      await tester.pumpAndSettle();
      final sheet = find.byType(BottomSheet);
      expect(find.descendant(of: sheet, matching: find.text('Aman Gupta')), findsNothing); // already a member
      final row = find.ancestor(of: find.text('Rohit Jain'), matching: find.byType(Row)).first;
      await tester.tap(find.descendant(of: row, matching: find.text('Invite')));
      await tester.pumpAndSettle();
      expect((backend.to('/teams/1/invitations').firstWhere((r) => r.method == 'POST').body as Map)['student_id'], 10);

      await tester.tapAt(const Offset(20, 20)); // close the sheet
      await tester.pumpAndSettle();
      await tester.tap(find.text('Invitations'));
      await tester.pumpAndSettle();
      await confirmVia(tester, find.widgetWithText(OutlinedButton, 'Cancel invitation'), 'Cancel invitation');
      expect(world.invitations.single['status'], 'CANCELLED');
    });
  });

  testWidgets('equipment requests need a team and allow up to the team limit', (tester) async {
    await start(tester);
    await go(tester, '/coach/resources/3');
    await reveal(tester, find.text('Up to 3'));
    expect(find.text('Up to 3'), findsOneWidget);
    await tester.tap(find.text('Request this item'));
    await tester.pumpAndSettle();
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Send request'));
    expect(find.text('Choose the team this equipment is for.'), findsOneWidget);
    expect(backend.to('/equipment-requests'), isEmpty);

    await tester.tap(find.text('For team'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('TIET Cricket XI').last);
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Increase'));
    await tester.pump();
    await tester.tap(find.byTooltip('Increase'));
    await tester.pump();
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Send request'));
    expect(backend.to('/equipment-requests').single.body, {'equipment_id': 3, 'quantity': 3, 'team_id': 1});
    expect(find.text('Request accepted'), findsOneWidget);
  });

  testWidgets('message a team', (tester) async {
    await start(tester);
    await go(tester, '/coach/notify?team=1');
    await tester.enterText(find.widgetWithText(TextFormField, 'Title'), 'Practice moved');
    await tester.enterText(find.widgetWithText(TextFormField, 'Message'), 'Nets at 5 PM today.');
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Send'));
    expect(world.sentNotifications.single, {
      'title': 'Practice moved',
      'message': 'Nets at 5 PM today.',
      'audience': {'type': 'TEAM', 'team_id': 1},
    });
    expect(find.text('Sent to 3 students'), findsOneWidget);
  });

  testWidgets('messaging all students asks for confirmation', (tester) async {
    await start(tester);
    await go(tester, '/coach/notify');
    await tester.tap(find.text('All students'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'Title'), 'Open nets');
    await tester.enterText(find.widgetWithText(TextFormField, 'Message'), 'Anyone welcome.');
    await confirmVia(tester, find.widgetWithText(FilledButton, 'Send'), 'Send to all');
    expect(world.sentNotifications.single['audience'], {'type': 'ALL_STUDENTS'});
  });

  group('small screens', () {
    for (final path in const [
      '/coach',
      '/coach/teams',
      '/coach/teams/new',
      '/coach/teams/1',
      '/coach/teams/auditions/new?team=1',
      '/coach/teams/auditions/1',
      '/coach/resources',
      '/coach/resources/3',
      '/coach/bookings',
      '/coach/notify',
      '/coach/teams/1/edit',
      '/coach/teams/auditions/1/edit',
      '/coach/resources/mine',
      '/coach/bookings/facilities',
      '/profile',
    ]) {
      testWidgets('$path fits a 320 px phone at 130% text', (tester) async {
        world.auditionStatus = 'CLOSED';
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

  test('applicant filters', () {
    Applicant a(int id, String g, int y, String s) =>
        Applicant(applicationId: id, studentId: id, name: '$id', status: s, gender: g, year: y);
    final all = [a(1, 'MALE', 1, 'APPLIED'), a(2, 'FEMALE', 3, 'APPLIED'), a(3, 'FEMALE', 1, 'SELECTED')];
    expect(filterApplicants(all, gender: 'FEMALE').map((x) => x.studentId), [2, 3]);
    expect(filterApplicants(all, year: 1, status: 'APPLIED').map((x) => x.studentId), [1]);
  });

  test('India-time timestamps for the backend', () {
    expect(istDateTime(DateTime(2026, 12, 3), const TimeOfDay(hour: 8, minute: 5)), '2026-12-03T08:05:00+05:30');
  });

  test('coach notification links', () {
    AppNotification n(String e, [int? id]) =>
        AppNotification(id: 1, title: '', message: '', type: 'X', isRead: false, relatedEntity: e, relatedId: id);
    expect(notificationTarget(n('selection_event', 4), Role.coach), '/coach/teams/auditions/4');
    expect(notificationTarget(n('team', 2), Role.coach), '/coach/teams/2');
    expect(notificationTarget(n('team_invitation', 2), Role.coach), '/coach/teams');
    expect(notificationTarget(n('equipment_issue', 2), Role.coach), '/coach/resources/mine');
  });
}
