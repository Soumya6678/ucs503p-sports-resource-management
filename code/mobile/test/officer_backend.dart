import 'fake_backend.dart';

/// Stateful imitation of the backend for the Sports Officer (shapes captured from the real API).
class OfficerWorld {
  final posts = <String, List<Map<String, dynamic>>>{};
  final patches = <String, List<Map<String, dynamic>>>{};
  int _next = 100;

  final fines = <Map<String, dynamic>>[
    {
      'fine_id': 4,
      'user_id': 8,
      'user_name': 'Aman Gupta',
      'amount': 650,
      'reason': '1 × Cricket Ball (Leather) returned damaged',
      'status': 'UNPAID',
      'created_at': '2026-11-28T10:00:00.000Z',
    },
  ];

  final bookings = <Map<String, dynamic>>[
    {
      'booking_id': 21,
      'user_id': 8,
      'user_name': 'Aman Gupta',
      'user_role': 'STUDENT',
      'facility_id': 1,
      'facility_name': 'Main Cricket Ground',
      'date': '2026-12-02',
      'start_time': '07:00',
      'end_time': '08:00',
      'starts_at': '2099-12-02T01:30:00.000Z',
      'ends_at': '2099-12-02T02:30:00.000Z',
      'status': 'CONFIRMED',
    },
    {
      'booking_id': 22,
      'user_id': 9,
      'user_name': 'Sneha Kaur',
      'user_role': 'STUDENT',
      'facility_id': 1,
      'facility_name': 'Main Cricket Ground',
      'date': '2026-11-28',
      'start_time': '06:00',
      'end_time': '07:00',
      'starts_at': '2020-11-28T00:30:00.000Z',
      'ends_at': '2099-11-28T01:30:00.000Z',
      'status': 'CONFIRMED',
    },
  ];

  final maintenance = <int, Map<String, dynamic>>{
    1: {
      'maintenance_id': 1,
      'equipment_id': 4,
      'equipment_name': 'Football (Size 5)',
      'quantity': 1,
      'source': 'REPORT',
      'reported_by_name': 'Aman Gupta',
      'assigned_to': null,
      'assigned_to_name': null,
      'issue_description': 'Ball punctured',
      'status': 'REPORTED',
      'reported_at': '2026-11-28T17:14:47.099Z',
    },
    2: {
      'maintenance_id': 2,
      'equipment_id': 3,
      'equipment_name': 'Batting Pads (Pair)',
      'quantity': 1,
      'source': 'RETURN_INSPECTION',
      'reported_by_name': 'Rajesh Sharma',
      'assigned_to': 3,
      'assigned_to_name': 'Mohan Lal (Maintenance)',
      'issue_description': 'Strap torn',
      'status': 'REPAIRED',
      'repair_remarks': 'Strap replaced',
      'reported_at': '2026-11-27T10:00:00.000Z',
    },
  };

  void _log(Map<String, List<Map<String, dynamic>>> into, String path, Object? body) =>
      (into[path] ??= []).add(body is Map ? Map<String, dynamic>.from(body) : {});

  Map<String, dynamic> get equipment => {
    'equipment_id': 2,
    'name': 'Cricket Ball (Leather)',
    'sport_id': 1,
    'sport_name': 'Cricket',
    'category': 'Ball',
    'description': null,
    'total_quantity': 30,
    'available_quantity': 25,
    'issued_quantity': 4,
    'maintenance_quantity': 1,
    'max_per_student': 1,
    'max_per_team': 3,
    'replacement_cost': 650,
    'status': 'ACTIVE',
  };

  static const facility = {
    'facility_id': 1,
    'name': 'Main Cricket Ground',
    'sport_id': 1,
    'sport_name': 'Cricket',
    'location': 'North Campus',
    'description': null,
    'capacity': 40,
    'status': 'ACTIVE',
    'is_blocked_now': false,
  };

  FakeReply? handle(SeenRequest r) {
    final p = r.path;
    final body = r.body is Map ? (r.body as Map) : const {};
    if (r.method == 'POST') _log(posts, p, body);
    if (r.method == 'PATCH' || r.method == 'PUT' || r.method == 'DELETE') _log(patches, '${r.method} $p', body);
    switch ((r.method, p)) {
      case ('GET', '/auth/me'):
        return FakeReply.ok(
          meJson(
            id: 2,
            name: 'Rajesh Sharma',
            role: 'SPORTS_OFFICER',
            permissions: ['profile.own', 'equipment.manage', 'booking.manage', 'maintenance.assign', 'feedback.submit'],
          ),
        );
      case ('GET', '/reports/dashboard'):
        return FakeReply.ok({
          'role': 'SPORTS_OFFICER',
          'unread_notifications': 1,
          'equipment': {
            'open_requests': 2,
            'ready_to_issue': 1,
            'active_issues': 1,
            'overdue_issues': 1,
            'total_units': 208,
            'available_units': 200,
            'issued_units': 6,
            'units_in_maintenance': 2,
            'out_of_stock_items': 0,
          },
          'bookings': {'today': 3, 'next_7_days': 12, 'facilities_blocked_now': 0},
          'maintenance': {'REPORTED': 1, 'REPAIRED': 1},
          'unpaid_fines': {'count': 1, 'amount': 650},
          'open_feedback': 1,
        });
      case ('GET', '/reports/equipment'):
        return FakeReply.ok({
          'inventory': [
            {
              'name': 'Cricket Ball',
              'sport_name': 'Cricket',
              'category': 'Ball',
              'total_quantity': 30,
              'available_quantity': 25,
            },
            {
              'name': 'Football',
              'sport_name': 'Football',
              'category': 'Ball',
              'total_quantity': 20,
              'available_quantity': 20,
            },
            {'name': 'Bat', 'sport_name': 'Cricket', 'category': 'Bat', 'total_quantity': 15, 'available_quantity': 15},
          ],
        });
      case ('GET', '/reports/bookings'):
        return FakeReply.ok({
          'by_facility': [
            {'facility_id': 1, 'name': 'Main Cricket Ground', 'bookings': 5, 'hours_booked': 9.5},
          ],
          'busiest_hours': [
            {'hour': '07:00', 'bookings': 3},
          ],
          'by_day': [
            for (var i = 1; i <= 21; i++)
              {
                'date': '2026-11-${i.toString().padLeft(2, '0')}',
                'bookings': i % 4,
                'used': i % 4,
                'cancelled': 0,
                'no_shows': 0,
              },
          ],
        });
      case ('GET', '/reports/maintenance'):
        return FakeReply.ok({
          'by_staff': [
            {'user_id': 3, 'name': 'Mohan Lal (Maintenance)', 'open': 1},
            {'user_id': 4, 'name': 'Suresh Kumar (Maintenance)', 'open': 0},
          ],
        });
      case ('GET', '/notifications'):
        return FakeReply.ok([], meta: {'page': 1, 'limit': 5, 'total': 0, 'pages': 0, 'unread_count': 1});
      case ('GET', '/sports'):
        return FakeReply.ok([
          {'sport_id': 1, 'name': 'Cricket'},
          {'sport_id': 2, 'name': 'Football'},
        ]);
      case ('GET', '/equipment'):
        return FakeReply.ok([equipment], meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1});
      case ('GET', '/equipment/2'):
        return FakeReply.ok(equipment);
      case ('POST', '/equipment'):
        return FakeReply.ok({...equipment, 'equipment_id': 77, 'name': body['name']}, status: 201);
      case ('GET', '/equipment/77'):
        return FakeReply.ok({...equipment, 'equipment_id': 77, 'name': 'Hockey Stick'});
      case ('PATCH', '/equipment/2/stock'):
        return FakeReply.ok(equipment);
      case ('GET', '/equipment-requests'):
        return FakeReply.ok(
          [
            {
              'request_id': 31,
              'user_id': 5,
              'user_name': 'Coach Arjun Singh',
              'requester_role': 'COACH',
              'team_name': 'TIET Cricket XI',
              'equipment_id': 2,
              'equipment_name': 'Cricket Ball (Leather)',
              'sport_name': 'Cricket',
              'requested_quantity': 3,
              'status': 'ACCEPTED',
              'request_date': '2026-11-29T04:00:00.000Z',
              'currently_available': 2,
              'can_issue_now': true,
            },
          ],
          meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1},
        );
      case ('POST', '/equipment-issues'):
        return FakeReply.ok({'issue_id': _next++}, status: 201);
      case ('GET', '/equipment-issues'):
        return FakeReply.ok(
          [
            {
              'issue_id': 41,
              'user_name': 'Aman Gupta',
              'equipment_id': 2,
              'equipment_name': 'Cricket Ball (Leather)',
              'sport_name': 'Cricket',
              'issued_quantity': 2,
              'returned_quantity': 0,
              'written_off_quantity': 0,
              'outstanding_quantity': 2,
              'issued_at': '2026-11-27T05:00:00.000Z',
              'due_at': '2026-11-28T12:30:00.000Z',
              'status': 'OVERDUE',
              'is_overdue': true,
            },
          ],
          meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1},
        );
      case ('POST', '/equipment-returns'):
        return FakeReply.ok({'return_id': _next++}, status: 201);
      case ('GET', '/fines'):
        final list = fines.where((f) => r.query['status'] == null || f['status'] == r.query['status']).toList();
        return FakeReply.ok(list, meta: {'page': 1, 'limit': 20, 'total': list.length, 'pages': 1});
      case ('PATCH', '/fines/4'):
        fines.first['status'] = body['status'];
        return FakeReply.ok(fines.first);
      case ('GET', '/facilities'):
        return FakeReply.ok([facility], meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1});
      case ('GET', '/facilities/1'):
        return FakeReply.ok({...facility, 'blocks': []});
      case ('GET', '/facilities/1/blocks'):
        return FakeReply.ok([]);
      case ('POST', '/facilities/1/blocks'):
        return FakeReply.ok({
          'block': {},
          'bookings_cancelled': 2,
          'cancelled_booking_ids': [21, 22],
        }, status: 201);
      case ('GET', '/bookings'):
        final list = bookings.where((b) => r.query['status'] == null || b['status'] == r.query['status']).toList();
        return FakeReply.ok(list, meta: {'page': 1, 'limit': 20, 'total': list.length, 'pages': 1});
      case ('GET', '/maintenance'):
        final list = maintenance.values
            .where((m) => r.query['status'] == null || m['status'] == r.query['status'])
            .where((m) => r.query['open_only'] != 'true' || m['status'] != 'CLOSED')
            .where((m) => r.query['unassigned'] != 'true' || m['assigned_to'] == null)
            .toList();
        return FakeReply.ok(list, meta: {'page': 1, 'limit': 20, 'total': list.length, 'pages': 1});
      case ('GET', '/feedback'):
        return FakeReply.ok(
          [
            {
              'feedback_id': 6,
              'user_name': 'Sneha Kaur',
              'user_role': 'STUDENT',
              'feedback_type': 'COMPLAINT',
              'subject': 'Nets torn',
              'description': 'The practice nets have a big hole.',
              'status': 'OPEN',
              'created_at': '2026-11-28T09:00:00.000Z',
            },
          ],
          meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1},
        );
      case ('PATCH', '/feedback/6/respond'):
        return FakeReply.ok({'status': body['status']});
      default:
        if (r.method == 'GET' && p.startsWith('/maintenance/')) {
          final m = maintenance[int.parse(p.split('/')[2])]!;
          return FakeReply.ok({
            ...m,
            'history': [
              {'to_status': 'REPORTED', 'changed_by_name': m['reported_by_name'], 'changed_at': m['reported_at']},
            ],
          });
        }
        if (r.method == 'PATCH' && p.endsWith('/assign')) {
          final m = maintenance[int.parse(p.split('/')[2])]!;
          m['assigned_to'] = body['assigned_to'];
          m['assigned_to_name'] = body['assigned_to'] == 4 ? 'Suresh Kumar (Maintenance)' : 'Mohan Lal (Maintenance)';
          if (m['status'] == 'REPORTED') m['status'] = 'ASSIGNED';
          return FakeReply.ok(m);
        }
        if (r.method == 'PATCH' && p.endsWith('/close')) {
          final m = maintenance[int.parse(p.split('/')[2])]!;
          m['status'] = body['decision'] == 'ACCEPT' ? 'CLOSED' : 'IN_PROGRESS';
          return FakeReply.ok(m);
        }
        if (r.method == 'PATCH' && p.startsWith('/bookings/')) {
          final id = int.parse(p.split('/')[2]);
          bookings.firstWhere((b) => b['booking_id'] == id)['status'] = p.endsWith('/no-show')
              ? 'NO_SHOW'
              : 'CANCELLED';
          return FakeReply.ok({'ok': true});
        }
        return FakeReply.error(404, 'ROUTE_NOT_FOUND', 'No route for ${r.method} $p');
    }
  }
}
