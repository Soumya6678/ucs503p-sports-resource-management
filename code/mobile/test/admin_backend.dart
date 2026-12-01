import 'fake_backend.dart';
import 'officer_backend.dart';

/// Stateful imitation of the backend for the Admin (shapes captured from the real API).
/// Operations endpoints are answered by [OfficerWorld].
class AdminWorld {
  final officer = OfficerWorld();
  final calls = <String, List<Map<String, dynamic>>>{};

  final users = <int, Map<String, dynamic>>{
    1: {'user_id': 1, 'name': 'System Admin', 'email': 'admin@thapar.edu', 'role': 'ADMIN', 'account_status': 'ACTIVE'},
    7: {
      'user_id': 7,
      'name': 'Coach Pending',
      'email': 'coach.pending@thapar.edu',
      'role': 'COACH',
      'account_status': 'PENDING_APPROVAL',
      'coach_sports': [
        {'sport_id': 3, 'name': 'Basketball', 'status': 'PENDING'},
      ],
    },
    8: {
      'user_id': 8,
      'name': 'Aman Gupta',
      'email': 'aman@thapar.edu',
      'phone': '9100000001',
      'role': 'STUDENT',
      'account_status': 'ACTIVE',
      'roll_number': '102103001',
      'department': 'Computer Engineering',
      'year': 2,
      'gender': 'MALE',
    },
  };

  final permissions = <int, Set<String>>{
    1: {'profile.own', 'booking.create', 'equipment.view'},
    5: {'profile.own', 'roles.manage', 'users.manage', 'audit.view'},
  };

  final settings = <String, Object>{'booking.max_hours_student': 2, 'booking.open_time': '06:00'};

  void _log(String key, Object? body) => (calls[key] ??= []).add(body is Map ? Map<String, dynamic>.from(body) : {});

  FakeReply? handle(SeenRequest r) {
    final p = r.path;
    final body = r.body is Map ? (r.body as Map) : const {};
    if (r.method != 'GET') _log('${r.method} $p', body);
    switch ((r.method, p)) {
      case ('GET', '/auth/me'):
        return FakeReply.ok(
          meJson(id: 1, name: 'System Admin', role: 'ADMIN', permissions: ['profile.own', 'users.manage']),
        );
      case ('GET', '/reports/dashboard'):
        final ops = officer.handle(r)!.body as Map;
        return FakeReply.ok({
          'role': 'ADMIN',
          'users': [
            {'role': 'STUDENT', 'total': 5, 'active': 4, 'pending': 0, 'deactivated': 1},
            {'role': 'COACH', 'total': 3, 'active': 2, 'pending': 1, 'deactivated': 0},
            {'role': 'SPORTS_OFFICER', 'total': 1, 'active': 1, 'pending': 0, 'deactivated': 0},
            {'role': 'MAINTENANCE_STAFF', 'total': 2, 'active': 2, 'pending': 0, 'deactivated': 0},
            {'role': 'ADMIN', 'total': 1, 'active': 1, 'pending': 0, 'deactivated': 0},
          ],
          'pending_coach_approvals': 1,
          'teams': 2,
          'open_auditions': 1,
          'activity_last_24h': 20,
          'operations': ops['data'],
        });
      case ('GET', '/users'):
        final list = users.values
            .where((u) => r.query['role'] == null || u['role'] == r.query['role'])
            .where((u) => r.query['status'] == null || u['account_status'] == r.query['status'])
            .toList();
        return FakeReply.ok(list, meta: {'page': 1, 'limit': 20, 'total': list.length, 'pages': 1});
      case ('POST', '/users'):
        final u = <String, dynamic>{'user_id': 99, 'account_status': 'ACTIVE', ...body.cast<String, dynamic>()};
        users[99] = u;
        return FakeReply.ok(u, status: 201);
      case ('GET', '/roles'):
        return FakeReply.ok({
          'roles': [
            {'role_id': 1, 'code': 'STUDENT', 'name': 'Student / Player', 'permissions': permissions[1]!.toList()},
            {'role_id': 5, 'code': 'ADMIN', 'name': 'Admin', 'permissions': permissions[5]!.toList()},
          ],
          'permissions': [
            {'code': 'audit.view', 'description': 'View audit logs'},
            {'code': 'booking.create', 'description': 'Book facilities and manage own bookings'},
            {'code': 'equipment.view', 'description': 'View equipment'},
            {'code': 'feedback.submit', 'description': 'Submit feedback'},
            {'code': 'profile.own', 'description': 'View and update own profile'},
            {'code': 'roles.manage', 'description': 'Manage roles'},
            {'code': 'users.manage', 'description': 'Manage users'},
          ],
        });
      case ('GET', '/settings'):
        return FakeReply.ok([
          for (final e in settings.entries) {'key': e.key, 'value': e.value, 'description': 'Setting ${e.key}'},
        ]);
      case ('GET', '/sports'):
        return FakeReply.ok([
          {'sport_id': 1, 'name': 'Cricket', 'is_active': true},
          {'sport_id': 9, 'name': 'Chess', 'is_active': false},
        ]);
      case ('POST', '/sports'):
        return FakeReply.ok({'sport_id': 10, 'name': body['name'], 'is_active': true}, status: 201);
      case ('GET', '/teams'):
        return FakeReply.ok(
          [
            {
              'team_id': 1,
              'name': 'TIET Cricket XI',
              'sport_id': 1,
              'sport_name': 'Cricket',
              'max_members': 20,
              'status': 'ACTIVE',
              'coach_id': 5,
              'coach_name': 'Coach Arjun Singh',
              'member_count': 1,
            },
          ],
          meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1},
        );
      case ('GET', '/audit-logs'):
        return FakeReply.ok(
          [
            {
              'audit_id': 20,
              'actor_name': 'Rajesh Sharma',
              'action': 'FACILITY_UNBLOCKED',
              'entity_type': 'facility',
              'entity_id': 7,
              'metadata': {'block_id': 1},
              'created_at': '2026-11-29T03:39:57.594Z',
            },
          ],
          meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1},
        );
      case ('POST', '/notifications'):
        return FakeReply.ok({'notification_id': 3, 'recipients': 12}, status: 201);
      case ('GET', '/notifications'):
        return FakeReply.ok([], meta: {'page': 1, 'limit': 5, 'total': 0, 'pages': 0, 'unread_count': 0});
      default:
        if (r.method == 'GET' && p.startsWith('/users/')) {
          return FakeReply.ok(users[int.parse(p.split('/')[2])]);
        }
        if (r.method == 'PATCH' && p.endsWith('/coach-sports')) {
          final u = users[int.parse(p.split('/')[2])]!;
          u['account_status'] = 'ACTIVE';
          u['coach_sports'] = [
            {'sport_id': 3, 'name': 'Basketball', 'status': 'APPROVED'},
          ];
          return FakeReply.ok(u);
        }
        if (r.method == 'PATCH' && p.endsWith('/password')) {
          final id = int.parse(p.split('/')[2]);
          if (id == 1) return FakeReply.error(422, 'CANNOT_CHANGE_SELF', 'Change your own password');
          return FakeReply.ok({'reset': true});
        }
        if (r.method == 'PATCH' && p.endsWith('/status')) {
          final id = int.parse(p.split('/')[2]);
          if (id == 1) return FakeReply.error(422, 'CANNOT_CHANGE_SELF', 'You cannot change your own account status');
          users[id]!['account_status'] = body['status'];
          return FakeReply.ok(users[id]);
        }
        if (r.method == 'PUT' && p.startsWith('/roles/')) {
          final id = int.parse(p.split('/')[2]);
          permissions[id] = {...(body['permissions'] as List).cast<String>()};
          return FakeReply.ok({'ok': true});
        }
        if (r.method == 'PUT' && p.startsWith('/settings/')) {
          settings[p.split('/')[2]] = body['value'] as Object;
          return FakeReply.ok({'ok': true});
        }
        if (p.startsWith('/reports/')) {
          return FakeReply.ok(switch (p) {
            '/reports/users' => {
              'by_role': [
                {'role': 'STUDENT', 'total': 5},
                {'role': 'COACH', 'total': 3},
              ],
              'registrations_in_range': {'STUDENT': 2},
              'active_in_range': 6,
            },
            '/reports/equipment' => {
              'inventory': [],
              'requests_by_status': {'ACCEPTED': 2, 'CANCELLED': 1},
              'most_requested': [
                {'name': 'Cricket Ball', 'requests': 3},
              ],
              'returns_by_outcome': {'GOOD': 4},
              'overdue_now': [],
            },
            '/reports/maintenance' => {
              'reported_in_range': 3,
              'closed_in_range': {'total': 2, 'repaired': 1, 'irreparable': 1, 'avg_repair_hours': 5.5},
              'by_staff': [
                {'user_id': 3, 'name': 'Mohan Lal', 'open': 1, 'completed_in_range': 2},
              ],
            },
            '/reports/fines' => {
              'totals': [
                {'status': 'UNPAID', 'count': 1, 'amount': 650},
              ],
              'outstanding_by_user': [
                {'name': 'Aman Gupta', 'amount': 650},
              ],
            },
            _ => (officer.handle(r)!.body as Map)['data'],
          });
        }
        return officer.handle(r);
    }
  }
}
