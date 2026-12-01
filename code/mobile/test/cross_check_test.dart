import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:sportshub/core/api/api_client.dart';
import 'package:sportshub/core/auth/app_user.dart';
import 'package:sportshub/core/auth/session.dart';
import 'package:sportshub/core/auth/token_store.dart';
import 'package:sportshub/core/router/app_router.dart';
import 'package:sportshub/features/notifications/data/notification_repository.dart';
import 'package:sportshub/features/notifications/notification_links.dart';
import 'package:sportshub/features/officer/officer_routes.dart';

import 'fake_backend.dart';

/// Phase 9 cross-checks: links and paths written in the app must lead to a real
/// screen that the signed-in role is allowed to open.
void main() {
  const roleCodes = {
    Role.student: 'STUDENT',
    Role.coach: 'COACH',
    Role.officer: 'SPORTS_OFFICER',
    Role.maintenance: 'MAINTENANCE_STAFF',
    Role.admin: 'ADMIN',
  };

  // Every related_entity the backend writes on a notification (grep of src/services).
  const backendEntities = [
    'booking',
    'equipment',
    'equipment_issue',
    'equipment_request',
    'feedback',
    'fine',
    'maintenance_request',
    'selection_event',
    'team',
    'team_application',
    'team_invitation',
    'user',
  ];

  late GoRouter router;
  setUp(() {
    final api = ApiClient(
      tokens: MemoryTokenStore(),
      baseUrl: 'http://test/api',
      adapter: FakeBackend((r) => FakeReply.error(401, 'TOKEN_INVALID', '')),
    );
    final container = ProviderContainer(overrides: [apiClientProvider.overrideWithValue(api)]);
    addTearDown(container.dispose);
    router = container.read(routerProvider);
  });
  tearDown(() => OfficerRoutes.useFor(null));

  bool exists(String location) => !router.configuration.findMatch(Uri.parse(location)).isError;
  String? redirect(Role role, String location) => redirectFor(
    SignedIn(AppUser.fromJson(meJson(role: roleCodes[role]!))),
    Uri.parse(location).path,
    uri: Uri.parse(location),
    allowGallery: false,
  );

  for (final role in Role.values) {
    test('${role.name}: every notification link opens a real, permitted screen', () {
      OfficerRoutes.useFor(role);
      final broken = <String>[];
      for (final entity in backendEntities) {
        for (final id in const [3, null]) {
          final n = AppNotification(
            id: 1,
            title: '',
            message: '',
            type: 'X',
            isRead: false,
            relatedEntity: entity,
            relatedId: id,
          );
          final target = notificationTarget(n, role);
          if (target == null) continue; // shown in a sheet instead
          if (!exists(target)) broken.add('$entity#$id -> $target (no such route)');
          final r = redirect(role, target);
          if (r != null) broken.add('$entity#$id -> $target (redirected to $r)');
        }
      }
      expect(broken, isEmpty);
    });
  }

  test('every screen path written in the app exists', () {
    // Any string literal for an app screen (route constants, go/push calls, links).
    final pattern = RegExp(
      r"""'(/(?:student|coach|officer|admin|maintenance|notifications|profile|report-damage|my-reports|feedback|pending|welcome|login|register|splash)(?:[/?][^']*)?)'""",
    );
    final bad = <String>[];
    var checked = 0;
    for (final f in Directory('lib').listSync(recursive: true).whereType<File>()) {
      // Repositories in data/ hold backend API paths, which share prefixes with screens.
      if (!f.path.endsWith('.dart') || f.uri.pathSegments.contains('data')) continue;
      for (final m in pattern.allMatches(f.readAsStringSync())) {
        final raw = m.group(1)!;
        if (raw.contains(r'$_')) continue; // OfficerRoutes builds on its role root, checked below
        final path = raw.replaceAll(RegExp(r'\$\{[^}]+\}|\$\w+'), '1');
        checked++;
        if (!exists(path)) bad.add('${f.path}: $raw');
      }
    }
    expect(bad, isEmpty);
    expect(checked, greaterThan(50));
  });

  test('every role route helper points at a route that exists', () {
    for (final role in [Role.officer, Role.admin]) {
      OfficerRoutes.useFor(role);
      for (final p in [
        OfficerRoutes.equipment,
        OfficerRoutes.equipmentTab(1),
        OfficerRoutes.equipmentItem(3),
        OfficerRoutes.facilities,
        OfficerRoutes.bookings,
        OfficerRoutes.maintenance,
        OfficerRoutes.maintenanceItem(3),
        OfficerRoutes.fines,
        OfficerRoutes.feedback,
      ]) {
        expect(exists(p), isTrue, reason: '${role.name}: $p');
        expect(redirect(role, p), isNull, reason: '${role.name}: $p');
      }
    }
  });
}
