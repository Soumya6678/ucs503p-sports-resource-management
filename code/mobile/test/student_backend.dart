import 'fake_backend.dart';

/// A small stateful imitation of the backend for a student, using the same
/// response shapes as the real API (captured from it in Phase 4).
class StudentWorld {
  StudentWorld({this.inStock = 3, this.inTeam = true, this.pendingInvite = false, this.slotTaken = false});

  int inStock;
  bool inTeam;
  bool pendingInvite;

  /// When true, the next booking attempt fails with SLOT_UNAVAILABLE.
  bool slotTaken;

  final requests = <Map<String, dynamic>>[];
  final bookings = <Map<String, dynamic>>[];
  final applications = <int>{};
  final notificationsRead = <int>{};
  int _nextId = 100;

  static const day = '2026-12-02';

  Map<String, dynamic> get equipment => {
    'equipment_id': 3,
    'name': 'Cricket Ball (Leather)',
    'sport_id': 1,
    'sport_name': 'Cricket',
    'category': 'Ball',
    'description': 'Match-grade leather ball',
    'total_quantity': 30,
    'available_quantity': inStock,
    'issued_quantity': 30 - inStock - 1,
    'maintenance_quantity': 1,
    'max_per_student': 1,
    'max_per_team': 1,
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

  Map<String, dynamic> get team => {
    'team_id': 1,
    'name': 'TIET Cricket XI',
    'sport_id': 1,
    'sport_name': 'Cricket',
    'description': 'University squad',
    'max_members': 20,
    'status': 'ACTIVE',
    'coach_id': 5,
    'coach_name': 'Coach Arjun Singh',
    'coach_email': 'coach.cricket@thapar.edu',
    'coach_phone': '9000000005',
    'member_count': 1,
    'joined_at': '2026-11-28T17:14:45.546Z',
  };

  static const audition = {
    'event_id': 7,
    'team_id': 2,
    'team_name': 'TIET Football Club',
    'sport_id': 2,
    'sport_name': 'Football',
    'coach_id': 6,
    'coach_name': 'Coach Meera',
    'title': 'Football trials 2026',
    'venue': 'Football Ground',
    'event_date': '2026-12-05',
    'start_time': '16:00',
    'description': 'Bring boots',
    'registration_deadline': '2026-12-04T12:30:00.000Z',
    'eligible_genders': ['MALE', 'FEMALE'],
    'eligible_years': [1, 2, 3],
    'status': 'OPEN',
  };

  FakeReply? handle(SeenRequest r) {
    final p = r.path;
    final body = r.body is Map ? (r.body as Map) : const {};
    switch ((r.method, p)) {
      case ('GET', '/auth/me'):
        return FakeReply.ok(meJson(permissions: ['profile.own', 'maintenance.report', 'feedback.submit']));
      case ('GET', '/reports/dashboard'):
        return FakeReply.ok({
          'role': 'STUDENT',
          'unread_notifications': 1,
          'equipment': {
            'open_requests': requests.where((x) => x['status'] == 'ACCEPTED' || x['status'] == 'WAITLISTED').length,
            'items_held': 0,
            'overdue_items': 0,
            'unpaid_fines': 0,
          },
          'upcoming_bookings': [
            for (final b in bookings.where((b) => b['status'] == 'CONFIRMED'))
              {
                'booking_id': b['booking_id'],
                'facility_name': b['facility_name'],
                'date': b['date'],
                'start_time': b['start_time'],
                'end_time': b['end_time'],
              },
          ],
          'team_sessions': inTeam
              ? [
                  {
                    'booking_id': 55,
                    'team_id': 1,
                    'team_name': 'TIET Cricket XI',
                    'facility_name': 'Main Cricket Ground',
                    'date': day,
                    'start_time': '07:00',
                    'end_time': '09:00',
                    'purpose': 'Nets',
                  },
                ]
              : [],
          'teams': inTeam
              ? [
                  {'team_id': 1, 'name': 'TIET Cricket XI', 'sport_name': 'Cricket'},
                ]
              : [],
          'pending_invitations': pendingInvite ? 1 : 0,
          'active_applications': applications.length,
        });
      case ('GET', '/notifications'):
        return FakeReply.ok(
          [
            {
              'notification_id': 1,
              'title': 'Welcome',
              'message': 'The Sports Resource Management System is live.',
              'notification_type': 'SYSTEM_ANNOUNCEMENT',
              'related_entity': null,
              'related_id': null,
              'created_at': '2026-11-28T17:14:45.546Z',
              'is_read': notificationsRead.contains(1),
            },
          ],
          meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1, 'unread_count': notificationsRead.contains(1) ? 0 : 1},
        );
      case ('PATCH', '/notifications/1/read'):
        notificationsRead.add(1);
        return FakeReply.ok({'ok': true});
      case ('GET', '/sports'):
        return FakeReply.ok([
          {'sport_id': 1, 'name': 'Cricket'},
          {'sport_id': 2, 'name': 'Football'},
        ]);
      case ('GET', '/equipment'):
        return FakeReply.ok([equipment], meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1});
      case ('GET', '/equipment/3'):
        return FakeReply.ok(equipment);
      case ('POST', '/equipment-requests'):
        if (requests.any((x) => x['status'] == 'ACCEPTED' || x['status'] == 'WAITLISTED')) {
          return FakeReply.error(
            409,
            'ONE_ITEM_PER_SPORT',
            'You already have Cricket Ball (Leather) requested or issued for Cricket; return it before requesting another Cricket item',
          );
        }
        final status = inStock > 0 ? 'ACCEPTED' : 'WAITLISTED';
        final req = {
          'request_id': _nextId++,
          'equipment_id': 3,
          'equipment_name': 'Cricket Ball (Leather)',
          'sport_name': 'Cricket',
          'requested_quantity': body['quantity'] ?? 1,
          'status': status,
          'remarks': body['remarks'],
          'request_date': '2026-11-29T05:00:00.000Z',
          'expires_at': '2026-12-02T05:00:00.000Z',
        };
        requests.add(req);
        return FakeReply.ok(req, status: 201);
      case ('GET', '/equipment-requests/my'):
        final list = requests.reversed.where((x) => r.query['status'] == null || x['status'] == r.query['status']);
        return FakeReply.ok(list.toList(), meta: {'page': 1, 'limit': 20, 'total': list.length, 'pages': 1});
      case ('GET', '/equipment-issues/my'):
        return FakeReply.ok([], meta: {'page': 1, 'limit': 20, 'total': 0, 'pages': 0});
      case ('GET', '/fines/my'):
        return FakeReply.ok({'unpaid_total': 0, 'fines': []});
      case ('GET', '/facilities'):
        return FakeReply.ok([facility], meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1});
      case ('GET', '/facilities/1'):
        return FakeReply.ok({...facility, 'blocks': []});
      case ('GET', '/bookings/availability'):
        final mine = bookings.where((b) => b['status'] == 'CONFIRMED' && b['date'] == r.query['date']);
        final busy = [
          {'type': 'BOOKED', 'start_time': '06:00', 'end_time': '07:00'},
          for (final b in mine)
            {'type': 'BOOKED', 'start_time': b['start_time'], 'end_time': b['end_time'], 'mine': true},
        ];
        bool isBusy(String s) => busy.any(
          (b) => (b['start_time'] as String).compareTo(s) <= 0 && (b['end_time'] as String).compareTo(s) > 0,
        );
        final free = [
          for (final s in const ['07:00', '07:30', '08:00', '08:30', '09:00', '09:30'])
            if (!isBusy(s)) {'start_time': s, 'end_time': _plus30(s)},
        ];
        return FakeReply.ok({
          'facility_id': 1,
          'facility_name': 'Main Cricket Ground',
          'date': r.query['date'],
          'open_time': '06:00',
          'close_time': '10:00',
          'slot_minutes': 30,
          'max_booking_hours': 2,
          'bookable_until': '2026-12-12',
          'busy': busy,
          'free_slots': free,
        });
      case ('POST', '/bookings'):
        if (slotTaken) {
          slotTaken = false;
          return FakeReply.error(409, 'SLOT_UNAVAILABLE', 'This facility is already booked for part of that time');
        }
        final b = {
          'booking_id': _nextId++,
          'facility_id': 1,
          'facility_name': 'Main Cricket Ground',
          'facility_location': 'North Campus',
          'date': body['date'],
          'start_time': body['start_time'],
          'end_time': body['end_time'],
          'starts_at': '2099-01-01T00:00:00.000Z',
          'status': 'CONFIRMED',
          'purpose': body['purpose'],
        };
        bookings.add(b);
        return FakeReply.ok(b, status: 201);
      case ('GET', '/bookings/my'):
        final list = bookings.reversed.where((b) => r.query['upcoming'] != 'true' || b['status'] == 'CONFIRMED');
        return FakeReply.ok(list.toList(), meta: {'page': 1, 'limit': 20, 'total': list.length, 'pages': 1});
      case ('GET', '/teams/my'):
        return FakeReply.ok(inTeam ? [team] : []);
      case ('GET', '/teams/1/members'):
        return FakeReply.ok([
          {'student_id': 8, 'name': 'Aman Verma', 'department': 'Computer Science', 'year': 2, 'status': 'ACTIVE'},
        ]);
      case ('GET', '/invitations/my'):
        return FakeReply.ok(
          pendingInvite
              ? [
                  {
                    'invitation_id': 9,
                    'team_id': 1,
                    'team_name': 'TIET Cricket XI',
                    'sport_name': 'Cricket',
                    'status': 'PENDING',
                    'invited_by_name': 'Coach Arjun Singh',
                    'expires_at': '2026-12-01T17:14:45.546Z',
                  },
                ]
              : [],
        );
      case ('PATCH', '/invitations/9/respond'):
        pendingInvite = false;
        if (body['response'] == 'ACCEPT') inTeam = true;
        return FakeReply.ok({'status': body['response'] == 'ACCEPT' ? 'ACCEPTED' : 'DECLINED'});
      case ('GET', '/selection-events'):
        return FakeReply.ok([audition], meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1});
      case ('GET', '/selection-events/7'):
        return FakeReply.ok({
          ...audition,
          'my_application': applications.contains(7) ? {'application_id': 1, 'status': 'APPLIED'} : null,
          'eligible': true,
        });
      case ('POST', '/selection-events/7/apply'):
        applications.add(7);
        return FakeReply.ok({'application_id': 1, 'status': 'APPLIED'}, status: 201);
      case ('DELETE', '/selection-events/7/apply'):
        applications.remove(7);
        return FakeReply.ok({'status': 'WITHDRAWN'});
      case ('GET', '/applications/my'):
        return FakeReply.ok([
          if (applications.contains(7))
            {
              'application_id': 1,
              'status': 'APPLIED',
              'event_id': 7,
              'title': 'Football trials 2026',
              'venue': 'Football Ground',
              'event_date': '2026-12-05',
              'start_time': '16:00',
              'event_status': 'OPEN',
              'team_id': 2,
              'team_name': 'TIET Football Club',
              'sport_name': 'Football',
            },
        ]);
      default:
        if (r.method == 'PATCH' && p.startsWith('/equipment-requests/') && p.endsWith('/cancel')) {
          final id = int.parse(p.split('/')[2]);
          requests.firstWhere((x) => x['request_id'] == id)['status'] = 'CANCELLED';
          return FakeReply.ok({'status': 'CANCELLED'});
        }
        if (r.method == 'PATCH' && p.startsWith('/bookings/') && p.endsWith('/cancel')) {
          final id = int.parse(p.split('/')[2]);
          bookings.firstWhere((x) => x['booking_id'] == id)['status'] = 'CANCELLED';
          return FakeReply.ok({'status': 'CANCELLED'});
        }
        return FakeReply.error(404, 'ROUTE_NOT_FOUND', 'No route for ${r.method} $p');
    }
  }

  static String _plus30(String s) {
    final p = s.split(':');
    final m = int.parse(p[0]) * 60 + int.parse(p[1]) + 30;
    return '${(m ~/ 60).toString().padLeft(2, '0')}:${(m % 60).toString().padLeft(2, '0')}';
  }
}
