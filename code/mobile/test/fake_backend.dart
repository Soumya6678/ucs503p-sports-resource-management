import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

/// A canned reply from the fake backend.
class FakeReply {
  const FakeReply(this.status, this.body);

  /// Success envelope: `{ success: true, data, meta? }`.
  factory FakeReply.ok(Object? data, {Map<String, dynamic>? meta, int status = 200}) =>
      FakeReply(status, {'success': true, 'data': data, 'meta': ?meta});

  /// Error envelope: `{ success: false, error: { code, message, details? } }`.
  factory FakeReply.error(int status, String code, String message, {List<Map<String, String>>? details}) =>
      FakeReply(status, {
        'success': false,
        'error': {'code': code, 'message': message, 'details': ?details},
      });

  final int status;
  final Object? body;
}

/// One request the fake backend received.
class SeenRequest {
  SeenRequest(this.method, this.path, this.headers, this.body, this.query);

  final String method;
  final String path;
  final Map<String, dynamic> headers;
  final Object? body;
  final Map<String, dynamic> query;

  String? get bearer => (headers['Authorization'] as String?)?.replaceFirst('Bearer ', '');
}

/// Dio adapter that answers requests from a handler instead of the network.
/// `null` from the handler simulates the server being unreachable.
class FakeBackend implements HttpClientAdapter {
  FakeBackend(this.handler);

  FakeReply? Function(SeenRequest req) handler;
  final requests = <SeenRequest>[];

  /// Delay before answering (to test concurrent requests).
  Duration latency = Duration.zero;

  List<SeenRequest> to(String path) => requests.where((r) => r.path == path).toList();

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final path = options.uri.path.replaceFirst(RegExp(r'^/api'), '');
    final req = SeenRequest(
      options.method,
      path,
      Map.of(options.headers),
      options.data,
      Map.of(options.queryParameters),
    );
    requests.add(req);
    if (latency > Duration.zero) await Future<void>.delayed(latency);
    final reply = handler(req);
    if (reply == null) {
      throw DioException.connectionError(requestOptions: options, reason: 'fake offline');
    }
    return ResponseBody.fromString(
      jsonEncode(reply.body),
      reply.status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// `/auth/me` payload for a seeded-style user.
Map<String, dynamic> meJson({
  int id = 1,
  String name = 'Aman Verma',
  String role = 'STUDENT',
  String status = 'ACTIVE',
  List<String> permissions = const ['profile.own', 'equipment.view'],
  List<Map<String, dynamic>>? coachSports,
}) => {
  'user_id': id,
  'name': name,
  'email': 'aman@thapar.edu',
  'phone': '9876543210',
  'account_status': status,
  'role': role,
  'student_profile': role == 'STUDENT'
      ? {'roll_number': '102203456', 'department': 'Computer Science', 'year': 2, 'gender': 'MALE'}
      : null,
  'coach_sports': role == 'COACH' ? (coachSports ?? const []) : null,
  'permissions': permissions,
};

Map<String, dynamic> tokensJson(String access, String refresh) => {
  'token_type': 'Bearer',
  'access_token': access,
  'access_token_expires_at': '2026-11-29T12:00:00.000Z',
  'refresh_token': refresh,
  'refresh_token_expires_at': '2026-12-06T12:00:00.000Z',
};
