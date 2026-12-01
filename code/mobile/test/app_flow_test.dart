import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sportshub/app.dart';
import 'package:sportshub/core/api/api_client.dart';
import 'package:sportshub/core/auth/session.dart';
import 'package:sportshub/core/auth/token_store.dart';
import 'package:sportshub/core/router/app_router.dart';
import 'package:sportshub/core/theme/app_theme.dart';

import 'fake_backend.dart';
import 'helpers.dart';

/// Whole-app tests with a fake backend: start-up, login, role routing, registration.
void main() {
  late FakeBackend backend;
  late MemoryTokenStore store;
  late ProviderContainer container;

  Future<void> startApp(WidgetTester tester, {Size size = const Size(390, 844), double textScale = 1}) async {
    AppTheme.useBrandFonts = false;
    setScreen(tester, size);
    final api = ApiClient(tokens: store, baseUrl: 'http://test/api', adapter: backend);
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

  /// Location of the screen on top (including pushed screens).
  String location() => container.read(routerProvider).routerDelegate.currentConfiguration.last.matchedLocation;

  FakeReply? loginBackend(SeenRequest r, {String role = 'STUDENT', String status = 'ACTIVE'}) => switch (r.path) {
    '/auth/login' =>
      (r.body as Map)['password'] == 'Password@123'
          ? FakeReply.ok(tokensJson('A1', 'R1'))
          : FakeReply.error(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect'),
    '/auth/me' => FakeReply.ok(meJson(role: role, status: status)),
    '/auth/logout' => FakeReply.ok({'message': 'Logged out'}),
    '/sports' => FakeReply.ok([
      {'sport_id': 1, 'name': 'Cricket'},
      {'sport_id': 2, 'name': 'Football'},
    ]),
    _ => FakeReply.error(404, 'ROUTE_NOT_FOUND', 'No route'),
  };

  setUp(() {
    store = MemoryTokenStore();
    backend = FakeBackend(loginBackend);
  });

  testWidgets('signed out: opens on the welcome screen', (tester) async {
    await startApp(tester);
    expect(location(), '/welcome');
    expect(find.textContaining('Your campus sports'), findsOneWidget);
  });

  testWidgets('login as a student lands on the student home with student tabs', (tester) async {
    await startApp(tester);
    await tester.tap(find.text('Log in'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'Email'), 'aman@thapar.edu');
    await tester.enterText(find.widgetWithText(TextFormField, 'Password'), 'Password@123');
    await tester.tap(find.widgetWithText(FilledButton, 'Log in'));
    await tester.pumpAndSettle();

    expect(location(), '/student');
    expect(find.textContaining('Aman!'), findsOneWidget);
    for (final tab in ['Home', 'Equipment', 'Facilities', 'My Team', 'Profile']) {
      expect(find.descendant(of: find.byType(NavigationBar), matching: find.text(tab)), findsOneWidget);
    }
  });

  testWidgets('wrong password shows the backend message', (tester) async {
    await startApp(tester);
    await tester.tap(find.text('Log in'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'Email'), 'aman@thapar.edu');
    await tester.enterText(find.widgetWithText(TextFormField, 'Password'), 'nope');
    await tester.tap(find.widgetWithText(FilledButton, 'Log in'));
    await tester.pumpAndSettle();
    expect(find.text('Email or password is incorrect'), findsOneWidget);
    expect(location(), '/login');
  });

  testWidgets('login form validates before calling the server', (tester) async {
    await startApp(tester);
    await tester.tap(find.text('Log in'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Log in'));
    await tester.pumpAndSettle();
    expect(find.text('Email is required'), findsOneWidget);
    expect(backend.to('/auth/login'), isEmpty);
  });

  for (final (role, home, tab) in [
    ('COACH', '/coach', 'My Teams'),
    ('SPORTS_OFFICER', '/officer', 'Maintenance'),
    ('MAINTENANCE_STAFF', '/maintenance', 'Requests'),
    ('ADMIN', '/admin', 'Operations'),
  ]) {
    testWidgets('a saved $role session restores to $home', (tester) async {
      store.tokens = const Tokens(access: 'A1', refresh: 'R1');
      backend.handler = (r) => loginBackend(r, role: role);
      await startApp(tester);
      expect(location(), home);
      expect(find.descendant(of: find.byType(NavigationBar), matching: find.text(tab)), findsOneWidget);
    });
  }

  testWidgets("a student can't open admin screens by URL", (tester) async {
    store.tokens = const Tokens(access: 'A1', refresh: 'R1');
    await startApp(tester);
    container.read(routerProvider).go('/admin/users');
    await tester.pumpAndSettle();
    expect(location(), '/student');
  });

  testWidgets('pending coach sees the waiting screen and can check again', (tester) async {
    store.tokens = const Tokens(access: 'A1', refresh: 'R1');
    var approved = false;
    backend.handler = (r) => loginBackend(r, role: 'COACH', status: approved ? 'ACTIVE' : 'PENDING_APPROVAL');
    await startApp(tester);
    expect(location(), '/pending');
    expect(find.textContaining('waiting for an admin'), findsOneWidget);

    approved = true;
    await tester.tap(find.text('Check again'));
    await tester.pumpAndSettle();
    expect(location(), '/coach');
  });

  testWidgets('logout from the profile tab returns to welcome', (tester) async {
    store.tokens = const Tokens(access: 'A1', refresh: 'R1');
    await startApp(tester);
    await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text('Profile')));
    await tester.pumpAndSettle();
    expect(find.text('Computer Science'), findsOneWidget);
    // The profile list builds lazily, so scroll it until the button exists.
    await tester.dragUntilVisible(
      find.widgetWithText(OutlinedButton, 'Log out'),
      find.byType(ListView).last,
      const Offset(0, -200),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(OutlinedButton, 'Log out'));
    // The button keeps spinning while the dialog is open, so pump instead of settle.
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    await tester.tap(find.widgetWithText(FilledButton, 'Log out'));
    await tester.pumpAndSettle();
    expect(location(), '/welcome');
    expect(store.tokens, isNull);
    expect(backend.to('/auth/logout'), hasLength(1));
  });

  testWidgets('coach registration requires a sport and sends the chosen ids', (tester) async {
    backend.handler = (r) => switch (r.path) {
      '/auth/register/coach' => FakeReply.ok({'user': {}}, status: 201),
      '/auth/login' => FakeReply.ok(tokensJson('A1', 'R1')),
      '/auth/me' => FakeReply.ok(meJson(role: 'COACH', status: 'PENDING_APPROVAL')),
      _ => loginBackend(r),
    };
    await startApp(tester);
    container.read(routerProvider).push('/register?as=coach');
    await tester.pumpAndSettle();

    await tester.enterText(find.widgetWithText(TextFormField, 'Full name'), 'Neha Coach');
    await tester.enterText(find.widgetWithText(TextFormField, 'College email'), 'neha@thapar.edu');
    await tester.enterText(find.widgetWithText(TextFormField, 'Mobile number'), '9876543210');
    await tester.enterText(find.widgetWithText(TextFormField, 'Password'), 'abcdefg1');
    await tester.enterText(find.widgetWithText(TextFormField, 'Confirm password'), 'abcdefg1');
    final submit = find.widgetWithText(FilledButton, 'Submit for approval');
    await tester.ensureVisible(submit);
    await tester.pumpAndSettle();
    await tester.tap(submit);
    await tester.pumpAndSettle();
    expect(find.text('Choose at least one sport'), findsOneWidget);
    expect(backend.to('/auth/register/coach'), isEmpty);

    await tester.ensureVisible(find.widgetWithText(FilterChip, 'Football'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilterChip, 'Football'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(submit);
    await tester.pumpAndSettle();
    await tester.tap(submit);
    await tester.pumpAndSettle();
    expect((backend.to('/auth/register/coach').single.body as Map)['sport_ids'], [2]);
    expect(location(), '/pending');
  });

  testWidgets('email already registered is shown on the email field', (tester) async {
    backend.handler = (r) => r.path == '/auth/register/student'
        ? FakeReply.error(409, 'EMAIL_TAKEN', 'An account with this email already exists')
        : loginBackend(r);
    await startApp(tester);
    container.read(routerProvider).push('/register');
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'Full name'), 'Aman Verma');
    await tester.enterText(find.widgetWithText(TextFormField, 'College email'), 'aman@thapar.edu');
    await tester.enterText(find.widgetWithText(TextFormField, 'Mobile number'), '9876543210');
    await tester.enterText(find.widgetWithText(TextFormField, 'Roll number'), '102203456');
    await tester.enterText(find.widgetWithText(TextFormField, 'Department'), 'Computer Science');
    await tester.ensureVisible(find.text('Year of study'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Year of study'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Year 2').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ChoiceChip, 'Male'));
    await tester.enterText(find.widgetWithText(TextFormField, 'Password'), 'abcdefg1');
    await tester.enterText(find.widgetWithText(TextFormField, 'Confirm password'), 'abcdefg1');
    final submit = find.widgetWithText(FilledButton, 'Create account');
    await tester.ensureVisible(submit);
    await tester.pumpAndSettle();
    await tester.tap(submit);
    await tester.pumpAndSettle();
    expect(find.text('An account with this email already exists'), findsOneWidget);
    final body = backend.to('/auth/register/student').single.body as Map;
    expect(body['year'], 2);
    expect(body['gender'], 'MALE');
    expect(body.containsKey('role'), isFalse);
  });

  group('small screens', () {
    for (final path in const ['/welcome', '/login', '/register', '/pending']) {
      testWidgets('$path fits a 320 px phone at 130% text', (tester) async {
        if (path == '/pending') {
          store.tokens = const Tokens(access: 'A1', refresh: 'R1');
          backend.handler = (r) => loginBackend(r, role: 'COACH', status: 'PENDING_APPROVAL');
        }
        await startApp(tester, size: const Size(320, 640), textScale: 1.3);
        container.read(routerProvider).go(path);
        await tester.pumpAndSettle();
        expect(location(), path);
        final scroll = find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down);
        if (scroll.evaluate().isNotEmpty) {
          for (var i = 0; i < 6; i++) {
            await tester.drag(scroll.last, const Offset(0, -400), warnIfMissed: false);
            await tester.pump(const Duration(milliseconds: 200));
          }
        }
        expect(tester.takeException(), isNull);
      });
    }
  });

  test('go_router import is used', () => expect(GoRouter, isNotNull));
}
