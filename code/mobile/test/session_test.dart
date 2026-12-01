import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sportshub/core/api/api_client.dart';
import 'package:sportshub/core/api/api_exception.dart';
import 'package:sportshub/core/auth/app_user.dart';
import 'package:sportshub/core/auth/session.dart';
import 'package:sportshub/core/auth/token_store.dart';

import 'fake_backend.dart';

void main() {
  late FakeBackend backend;
  late MemoryTokenStore store;

  ProviderContainer container() {
    final api = ApiClient(tokens: store, baseUrl: 'http://test/api', adapter: backend);
    final c = ProviderContainer(overrides: [apiClientProvider.overrideWithValue(api)]);
    addTearDown(c.dispose);
    return c;
  }

  /// Reads the session and lets the start-up restore run.
  Future<SessionState> settle(ProviderContainer c) async {
    c.read(sessionProvider);
    for (var i = 0; i < 20 && c.read(sessionProvider) is SessionRestoring; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    return c.read(sessionProvider);
  }

  setUp(() {
    store = MemoryTokenStore();
    backend = FakeBackend((r) => FakeReply.ok(meJson()));
  });

  test('no saved tokens: signed out without calling the server', () async {
    final s = await settle(container());
    expect(s, isA<SignedOut>());
    expect(backend.requests, isEmpty);
  });

  test('saved tokens: restores the user and role from /auth/me', () async {
    store.tokens = const Tokens(access: 'A', refresh: 'R');
    backend.handler = (r) => FakeReply.ok(meJson(role: 'SPORTS_OFFICER'));
    final s = await settle(container());
    expect((s as SignedIn).user.role, Role.officer);
  });

  test('saved tokens but server unreachable: offline, tokens kept', () async {
    store.tokens = const Tokens(access: 'A', refresh: 'R');
    backend.handler = (r) => null;
    final s = await settle(container());
    expect(s, isA<SessionOffline>());
    expect(store.tokens, isNotNull);
  });

  test('login stores tokens and loads permissions', () async {
    backend.handler = (r) => switch (r.path) {
      '/auth/login' => FakeReply.ok({...tokensJson('A1', 'R1'), 'user': meJson()}),
      '/auth/me' => FakeReply.ok(meJson(permissions: ['profile.own', 'booking.create'])),
      _ => FakeReply.error(404, 'ROUTE_NOT_FOUND', ''),
    };
    final c = container();
    await settle(c);
    await c.read(sessionProvider.notifier).login(' aman@thapar.edu ', 'Password@123');
    final s = c.read(sessionProvider) as SignedIn;
    expect(s.user.can('booking.create'), isTrue);
    expect(store.tokens!.refresh, 'R1');
    expect((backend.to('/auth/login').single.body as Map)['email'], 'aman@thapar.edu');
    expect(backend.to('/auth/me').single.bearer, 'A1');
  });

  test('wrong password surfaces the backend code and stays signed out', () async {
    backend.handler = (r) => FakeReply.error(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    final c = container();
    await settle(c);
    await expectLater(
      c.read(sessionProvider.notifier).login('a@thapar.edu', 'x'),
      throwsA(isA<ApiException>().having((e) => e.code, 'code', 'INVALID_CREDENTIALS')),
    );
    expect(c.read(sessionProvider), isA<SignedOut>());
    expect(store.tokens, isNull);
  });

  test('coach registration signs in as a pending coach', () async {
    backend.handler = (r) => switch (r.path) {
      '/auth/register/coach' => FakeReply.ok({'user': {}}, status: 201),
      '/auth/login' => FakeReply.ok(tokensJson('A1', 'R1')),
      '/auth/me' => FakeReply.ok(
        meJson(
          role: 'COACH',
          status: 'PENDING_APPROVAL',
          coachSports: [
            {'sport_id': 1, 'name': 'Cricket', 'status': 'PENDING'},
          ],
        ),
      ),
      _ => null,
    };
    final c = container();
    await settle(c);
    await c
        .read(sessionProvider.notifier)
        .registerCoach(
          name: 'New Coach',
          email: 'n@thapar.edu',
          password: 'abcdefg1',
          phone: '9876543210',
          sportIds: [1],
        );
    final u = (c.read(sessionProvider) as SignedIn).user;
    expect(u.isPending, isTrue);
    expect(u.coachSports.single.name, 'Cricket');
    expect((backend.to('/auth/register/coach').single.body as Map)['sport_ids'], [1]);
  });

  test('logout clears tokens even when the server is unreachable', () async {
    store.tokens = const Tokens(access: 'A', refresh: 'R');
    final c = container();
    await settle(c);
    backend.handler = (r) => null;
    await c.read(sessionProvider.notifier).logout();
    expect(c.read(sessionProvider), isA<SignedOut>());
    expect(store.tokens, isNull);
  });

  test('"log out all devices" never claims success when the server was not reached', () async {
    store.tokens = const Tokens(access: 'A', refresh: 'R');
    final c = container();
    await settle(c);
    backend.handler = (r) => null;
    await expectLater(c.read(sessionProvider.notifier).logout(allDevices: true), throwsA(isA<ApiException>()));
    expect(c.read(sessionProvider), isA<SignedIn>());
    expect(store.tokens, isNotNull);
  });

  test('password change signs out with a message', () async {
    store.tokens = const Tokens(access: 'A', refresh: 'R');
    final c = container();
    await settle(c);
    backend.handler = (r) => FakeReply.ok({'message': 'Password changed.'});
    await c.read(sessionProvider.notifier).changePassword('old12345', 'new12345');
    expect((c.read(sessionProvider) as SignedOut).message, contains('Password changed'));
    expect(store.tokens, isNull);
  });

  test('a session revoked elsewhere signs the app out', () async {
    store.tokens = const Tokens(access: 'A', refresh: 'R');
    final c = container();
    await settle(c);
    backend.handler = (r) => FakeReply.error(401, 'TOKEN_REVOKED', 'Session is no longer valid');
    await expectLater(c.read(apiClientProvider).get('/teams/my'), throwsA(isA<ApiException>()));
    expect((c.read(sessionProvider) as SignedOut).message, contains('session has ended'));
  });
}
