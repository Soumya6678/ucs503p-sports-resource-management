import 'package:flutter_test/flutter_test.dart';
import 'package:sportshub/core/api/api_exception.dart';
import 'package:sportshub/core/auth/app_user.dart';
import 'package:sportshub/core/auth/session.dart';
import 'package:sportshub/core/router/app_router.dart';

import 'fake_backend.dart';

SignedIn signedIn(String role, {String status = 'ACTIVE'}) =>
    SignedIn(AppUser.fromJson(meJson(role: role, status: status)));

void main() {
  String? go(SessionState s, String loc) => redirectFor(s, loc, allowGallery: false);

  test('while restoring or offline everything goes to the splash, remembering the target', () {
    expect(go(const SessionRestoring(), '/student'), '/splash?from=%2Fstudent');
    expect(go(const SessionRestoring(), '/welcome'), '/splash');
    expect(go(const SessionRestoring(), '/splash'), isNull);
    expect(go(const SessionOffline(ApiException(code: 'NETWORK_ERROR', message: '')), '/login'), '/splash');
  });

  test('after restoring, a remembered deep link opens if the role may see it', () {
    String? resume(String role, String from) => redirectFor(
      signedIn(role),
      '/splash',
      uri: Uri(path: '/splash', queryParameters: {'from': from}),
      allowGallery: false,
    );
    expect(resume('STUDENT', '/student/equipment/8'), '/student/equipment/8');
    expect(resume('STUDENT', '/notifications'), '/notifications');
    expect(resume('STUDENT', '/admin/users'), '/student');
    expect(resume('COACH', '/student/team'), '/coach');
    expect(resume('STUDENT', '/splash'), '/student');
  });

  test('signed out: only welcome, login and register', () {
    const out = SignedOut();
    expect(go(out, '/splash'), '/welcome');
    expect(go(out, '/student'), '/welcome');
    expect(go(out, '/admin/users'), '/welcome');
    expect(go(out, '/profile'), '/welcome');
    expect(go(out, '/login'), isNull);
    expect(go(out, '/register'), isNull);
  });

  test('each role lands on its own home', () {
    expect(go(signedIn('STUDENT'), '/splash'), '/student');
    expect(go(signedIn('COACH'), '/login'), '/coach');
    expect(go(signedIn('SPORTS_OFFICER'), '/welcome'), '/officer');
    expect(go(signedIn('MAINTENANCE_STAFF'), '/'), '/maintenance');
    expect(go(signedIn('ADMIN'), '/register'), '/admin');
  });

  test("a typed URL for another role's screens is refused", () {
    expect(go(signedIn('STUDENT'), '/admin'), '/student');
    expect(go(signedIn('STUDENT'), '/admin/users'), '/student');
    expect(go(signedIn('STUDENT'), '/officer/equipment'), '/student');
    expect(go(signedIn('COACH'), '/student/team'), '/coach');
    expect(go(signedIn('MAINTENANCE_STAFF'), '/officer/maintenance'), '/maintenance');
    expect(go(signedIn('ADMIN'), '/maintenance/requests'), '/admin');
  });

  test('own screens and shared screens are allowed', () {
    expect(go(signedIn('STUDENT'), '/student/equipment'), isNull);
    expect(go(signedIn('ADMIN'), '/admin/more'), isNull);
    expect(go(signedIn('SPORTS_OFFICER'), '/profile'), isNull);
    expect(go(signedIn('COACH'), '/notifications'), isNull);
  });

  test('a pending coach sees only the waiting screen', () {
    final pending = signedIn('COACH', status: 'PENDING_APPROVAL');
    expect(go(pending, '/coach'), '/pending');
    expect(go(pending, '/profile'), '/pending');
    expect(go(pending, '/pending'), isNull);
    // Once approved, the waiting screen sends them home.
    expect(go(signedIn('COACH'), '/pending'), '/coach');
  });

  test('an unknown role from the server gets no screens', () {
    final weird = SignedIn(AppUser.fromJson(meJson(role: 'SUPERUSER')));
    expect(go(weird, '/admin'), '/welcome');
    expect(go(weird, '/welcome'), isNull);
  });

  test('gallery only when allowed (debug builds)', () {
    expect(redirectFor(const SignedOut(), '/gallery', allowGallery: true), isNull);
    expect(redirectFor(const SignedOut(), '/gallery', allowGallery: false), '/welcome');
  });
}
