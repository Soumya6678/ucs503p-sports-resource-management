import 'package:flutter_test/flutter_test.dart';
import 'package:sportshub/core/api/api_client.dart';
import 'package:sportshub/core/api/api_exception.dart';
import 'package:sportshub/core/auth/token_store.dart';

import 'fake_backend.dart';

void main() {
  late FakeBackend backend;
  late MemoryTokenStore store;
  late ApiClient api;
  ApiException? ended;

  // A tiny backend: access token "A<n>" is valid only for the latest n.
  var generation = 1;
  final usedRefresh = <String>{};

  FakeReply? defaultHandler(SeenRequest r) {
    if (r.path == '/auth/refresh') {
      final token = (r.body as Map)['refresh_token'] as String;
      if (token != 'R$generation' || usedRefresh.contains(token)) {
        return FakeReply.error(
          401,
          'REFRESH_TOKEN_INVALID',
          'Refresh token is invalid or expired; please log in again',
        );
      }
      usedRefresh.add(token);
      generation++;
      return FakeReply.ok(tokensJson('A$generation', 'R$generation'));
    }
    if (r.bearer == null) return FakeReply.error(401, 'TOKEN_MISSING', 'Authorization header is required');
    if (r.bearer != 'A$generation') return FakeReply.error(401, 'TOKEN_EXPIRED', 'Access token has expired');
    return FakeReply.ok({'path': r.path});
  }

  setUp(() {
    generation = 1;
    usedRefresh.clear();
    ended = null;
    backend = FakeBackend(defaultHandler);
    store = MemoryTokenStore(const Tokens(access: 'A1', refresh: 'R1'));
    api = ApiClient(tokens: store, baseUrl: 'http://test/api', adapter: backend)..onSessionEnded = (e) => ended = e;
  });

  test('sends the bearer token and unwraps data', () async {
    expect(await api.get('/teams/my'), {'path': '/teams/my'});
    expect(backend.requests.single.bearer, 'A1');
  });

  test('public calls send no token', () async {
    backend.handler = (r) => FakeReply.ok(r.bearer);
    expect(await api.get('/sports', auth: false), isNull);
  });

  test('expired access token: refreshes once, stores the new pair, retries', () async {
    generation = 2; // server has moved on; A1 is expired but R... must match
    store.tokens = const Tokens(access: 'A1', refresh: 'R2');
    expect(await api.get('/bookings/my'), {'path': '/bookings/my'});
    expect(backend.to('/auth/refresh'), hasLength(1));
    expect(store.tokens!.access, 'A3');
    expect(store.tokens!.refresh, 'R3');
    expect(backend.to('/bookings/my').last.bearer, 'A3');
  });

  test('concurrent requests share a single refresh', () async {
    generation = 2;
    store.tokens = const Tokens(access: 'A1', refresh: 'R2');
    backend.latency = const Duration(milliseconds: 20);
    final results = await Future.wait([api.get('/a'), api.get('/b'), api.get('/c'), api.get('/d')]);
    expect(results.map((r) => (r as Map)['path']), ['/a', '/b', '/c', '/d']);
    // A second refresh with the already-rotated token would be treated as theft.
    expect(backend.to('/auth/refresh'), hasLength(1));
    expect(ended, isNull);
  });

  test('refresh rejected: tokens cleared and session ended', () async {
    generation = 5;
    store.tokens = const Tokens(access: 'A1', refresh: 'R-old');
    await expectLater(api.get('/x'), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'TOKEN_EXPIRED')));
    expect(store.tokens, isNull);
    expect(ended?.code, 'REFRESH_TOKEN_INVALID');
  });

  test('revoked session (logout everywhere / password change) ends the session', () async {
    backend.handler = (r) => FakeReply.error(401, 'TOKEN_REVOKED', 'Session is no longer valid');
    await expectLater(api.get('/x'), throwsA(isA<ApiException>()));
    expect(store.tokens, isNull);
    expect(ended?.code, 'TOKEN_REVOKED');
  });

  test('network failure during refresh keeps the tokens', () async {
    generation = 2;
    store.tokens = const Tokens(access: 'A1', refresh: 'R2');
    backend.handler = (r) => r.path == '/auth/refresh' ? null : defaultHandler(r);
    await expectLater(api.get('/x'), throwsA(isA<ApiException>()));
    expect(store.tokens, isNotNull);
    expect(ended, isNull);
  });

  test('maps backend errors with field details', () async {
    backend.handler = (r) => FakeReply.error(
      400,
      'VALIDATION_ERROR',
      'Some fields are missing or invalid',
      details: [
        {'field': 'email', 'message': 'Use your college email'},
      ],
    );
    try {
      await api.post('/auth/register/student', body: {}, auth: false);
      fail('should throw');
    } on ApiException catch (e) {
      expect(e.code, 'VALIDATION_ERROR');
      expect(e.status, 400);
      expect(e.fieldMessage('email'), 'Use your college email');
    }
  });

  test('error details that are not a list (e.g. constraint info) are ignored safely', () async {
    backend.handler = (r) => FakeReply(409, {
      'success': false,
      'error': {
        'code': 'DUPLICATE',
        'message': 'Already exists',
        'details': {'constraint': 'x'},
      },
    });
    await expectLater(api.post('/x'), throwsA(isA<ApiException>().having((e) => e.details, 'details', isEmpty)));
  });

  test('unreachable server becomes a network error', () async {
    backend.handler = (r) => null;
    await expectLater(api.get('/x'), throwsA(isA<ApiException>().having((e) => e.isNetwork, 'isNetwork', true)));
  });

  test('getPaged sends page/limit, drops empty filters, parses meta', () async {
    backend.handler = (r) => FakeReply.ok(
      [
        {'id': 1},
      ],
      meta: {'page': 2, 'limit': 1, 'total': 3, 'pages': 3},
    );
    final page = await api.getPaged(
      '/equipment',
      (m) => m['id'] as int,
      page: 2,
      limit: 1,
      query: {'search': '', 'sport_id': null, 'status': 'ACTIVE'},
    );
    expect(page.items, [1]);
    expect(page.hasMore, isTrue);
    expect(backend.requests.single.query, {'status': 'ACTIVE', 'page': 2, 'limit': 1});
  });
}
