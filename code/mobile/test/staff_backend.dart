import 'fake_backend.dart';

/// Stateful imitation of the backend for maintenance staff member #3 (Mohan Lal),
/// enforcing the same transitions as the real API.
class StaffWorld {
  static const me = 3;

  final patches = <String, List<Map<String, dynamic>>>{};
  final jobs = <int, Map<String, dynamic>>{
    1: {
      'maintenance_id': 1,
      'equipment_id': 4,
      'equipment_name': 'Football (Size 5)',
      'quantity': 1,
      'source': 'REPORT',
      'reported_by_name': 'Aman Gupta',
      'assigned_to': me,
      'assigned_to_name': 'Mohan Lal (Maintenance)',
      'issue_description': 'Ball punctured',
      'status': 'ASSIGNED',
      'reported_at': '2026-11-28T17:14:47.099Z',
    },
    2: {
      'maintenance_id': 2,
      'equipment_id': null,
      'facility_id': 3,
      'facility_name': 'Basketball Court A',
      'quantity': 1,
      'source': 'REPORT',
      'reported_by_name': 'Sneha Kaur',
      'assigned_to': null,
      'assigned_to_name': null,
      'issue_description': 'Hoop net torn',
      'status': 'REPORTED',
      'reported_at': '2026-11-29T05:00:00.000Z',
    },
  };

  Map<String, dynamic> _withHistory(Map<String, dynamic> m) => {
    ...m,
    'history': [
      {'to_status': 'REPORTED', 'changed_by_name': m['reported_by_name'], 'changed_at': m['reported_at']},
      if (m['status'] != 'REPORTED')
        {'to_status': m['status'], 'changed_by_name': 'Mohan Lal', 'remarks': m['repair_remarks']},
    ],
  };

  FakeReply? handle(SeenRequest r) {
    final p = r.path;
    final body = r.body is Map ? (r.body as Map) : const {};
    if (r.method == 'PATCH') (patches[p] ??= []).add(Map<String, dynamic>.from(body));
    switch ((r.method, p)) {
      case ('GET', '/auth/me'):
        return FakeReply.ok(
          meJson(
            id: me,
            name: 'Mohan Lal (Maintenance)',
            role: 'MAINTENANCE_STAFF',
            permissions: ['profile.own', 'maintenance.work', 'equipment.view', 'feedback.submit'],
          ),
        );
      case ('GET', '/reports/dashboard'):
        final mine = jobs.values.where((j) => j['assigned_to'] == me && j['status'] != 'CLOSED');
        final byStatus = <String, int>{};
        for (final j in mine) {
          byStatus[j['status'] as String] = (byStatus[j['status']] ?? 0) + 1;
        }
        return FakeReply.ok({
          'role': 'MAINTENANCE_STAFF',
          'unread_notifications': 0,
          'my_work': byStatus,
          'unassigned': jobs.values.where((j) => j['assigned_to'] == null && j['status'] == 'REPORTED').length,
          'completed_last_30_days': 4,
        });
      case ('GET', '/notifications'):
        return FakeReply.ok([], meta: {'page': 1, 'limit': 5, 'total': 0, 'pages': 0, 'unread_count': 0});
      case ('GET', '/maintenance/assigned'):
        final list = jobs.values
            .where(
              (j) => j['assigned_to'] == me || (r.query['include_unassigned'] == 'true' && j['assigned_to'] == null),
            )
            .where((j) => r.query['status'] == null || j['status'] == r.query['status'])
            .toList();
        return FakeReply.ok(list, meta: {'page': 1, 'limit': 20, 'total': list.length, 'pages': 1});
      case ('GET', '/maintenance/equipment/4'):
        return FakeReply.ok({
          'equipment': {
            'equipment_id': 4,
            'name': 'Football (Size 5)',
            'sport_id': 2,
            'sport_name': 'Football',
            'category': 'Ball',
            'total_quantity': 20,
            'available_quantity': 19,
            'issued_quantity': 0,
            'maintenance_quantity': 1,
            'status': 'ACTIVE',
          },
          'maintenance': [_withHistory(jobs[1]!)],
        });
      case ('GET', '/maintenance/equipment/999'):
        return FakeReply.error(404, 'EQUIPMENT_NOT_FOUND', 'Equipment not found');
      case ('GET', '/equipment'):
        return FakeReply.ok(
          [
            {
              'equipment_id': 4,
              'name': 'Football (Size 5)',
              'sport_id': 2,
              'sport_name': 'Football',
              'category': 'Ball',
            },
          ],
          meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1},
        );
      default:
        if (r.method == 'GET' && p.startsWith('/maintenance/')) {
          return FakeReply.ok(_withHistory(jobs[int.parse(p.split('/')[2])]!));
        }
        if (r.method == 'PATCH' && p.endsWith('/claim')) {
          final j = jobs[int.parse(p.split('/')[2])]!;
          if (j['assigned_to'] != null || j['status'] != 'REPORTED') {
            return FakeReply.error(422, 'NOT_CLAIMABLE', 'Only unassigned, newly reported requests can be claimed');
          }
          j['assigned_to'] = me;
          j['assigned_to_name'] = 'Mohan Lal (Maintenance)';
          j['status'] = 'ASSIGNED';
          return FakeReply.ok(j);
        }
        if (r.method == 'PATCH' && p.endsWith('/status')) {
          final j = jobs[int.parse(p.split('/')[2])]!;
          final to = body['status'] as String;
          const allowed = {
            'IN_PROGRESS': ['ASSIGNED'],
            'REPAIRED': ['IN_PROGRESS'],
            'IRREPARABLE': ['IN_PROGRESS'],
          };
          if (!allowed[to]!.contains(j['status'])) {
            return FakeReply.error(422, 'INVALID_TRANSITION', 'Cannot move from ${j['status']} to $to');
          }
          j['status'] = to;
          if (body['remarks'] != null) j['repair_remarks'] = body['remarks'];
          return FakeReply.ok(j);
        }
        return FakeReply.error(404, 'ROUTE_NOT_FOUND', 'No route for ${r.method} $p');
    }
  }
}
