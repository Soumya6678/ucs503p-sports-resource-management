import 'fake_backend.dart';

String _ymd(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// Stateful imitation of the backend for the demo cricket coach, using the
/// response shapes captured from the real API.
class CoachWorld {
  CoachWorld({this.auditionStatus = 'OPEN'});

  String auditionStatus;
  final teams = <Map<String, dynamic>>[
    {
      'team_id': 1,
      'name': 'TIET Cricket XI',
      'sport_id': 1,
      'sport_name': 'Cricket',
      'description': 'University squad',
      'max_members': 20,
      'status': 'ACTIVE',
      'coach_id': 5,
      'coach_name': 'Coach Arjun Singh',
      'member_count': 1,
    },
  ];
  final members = <Map<String, dynamic>>[
    {
      'membership_id': 1,
      'student_id': 8,
      'name': 'Aman Gupta',
      'email': 'aman@thapar.edu',
      'phone': '9100000001',
      'roll_number': '102103001',
      'department': 'Computer Engineering',
      'year': 2,
      'gender': 'MALE',
      'joined_via': 'DIRECT_INVITE',
      'status': 'ACTIVE',
      'joined_at': '2026-11-28T17:14:45.546Z',
    },
  ];
  final invitations = <Map<String, dynamic>>[];
  final applicants = <Map<String, dynamic>>[
    {
      'application_id': 1,
      'event_id': 1,
      'student_id': 10,
      'student_name': 'Rohit Jain',
      'student_phone': '9100000003',
      'roll_number': '102103003',
      'department': 'Mechanical',
      'year': 1,
      'gender': 'MALE',
      'status': 'APPLIED',
      'applied_at': '2026-11-28T17:14:45.546Z',
      'invitation_status': null,
    },
    {
      'application_id': 2,
      'event_id': 1,
      'student_id': 11,
      'student_name': 'Kavya Rao',
      'roll_number': '102103004',
      'department': 'Civil',
      'year': 3,
      'gender': 'FEMALE',
      'status': 'APPLIED',
      'applied_at': '2026-11-28T18:14:45.546Z',
      'invitation_status': null,
    },
  ];
  final sentNotifications = <Map<String, dynamic>>[];
  final statusActions = <String>[];
  int _nextId = 50;

  static final eventDay = _ymd(DateTime.now().add(const Duration(days: 7)));
  static final deadline = DateTime.now().add(const Duration(days: 5)).toUtc().toIso8601String();

  Map<String, dynamic> get audition => {
    'event_id': 1,
    'team_id': 1,
    'team_name': 'TIET Cricket XI',
    'sport_id': 1,
    'sport_name': 'Cricket',
    'coach_id': 5,
    'coach_name': 'Coach Arjun Singh',
    'title': 'Cricket XI Trials',
    'venue': 'Main Cricket Ground',
    'event_date': eventDay,
    'start_time': '16:00',
    'description': 'Bring your whites.',
    'registration_deadline': deadline,
    'eligible_genders': null,
    'eligible_years': [1, 2, 3, 4],
    'exclude_current_members': true,
    'status': auditionStatus,
    'applicant_count': applicants.where((a) => a['status'] != 'WITHDRAWN').length,
  };

  Map<String, dynamic> get equipment => {
    'equipment_id': 3,
    'name': 'Cricket Ball (Leather)',
    'sport_id': 1,
    'sport_name': 'Cricket',
    'category': 'Ball',
    'total_quantity': 30,
    'available_quantity': 10,
    'issued_quantity': 20,
    'maintenance_quantity': 0,
    'max_per_student': 1,
    'max_per_team': 3,
    'replacement_cost': 650,
    'status': 'ACTIVE',
  };

  FakeReply? handle(SeenRequest r) {
    final p = r.path;
    final body = r.body is Map ? (r.body as Map) : const {};
    switch ((r.method, p)) {
      case ('GET', '/auth/me'):
        return FakeReply.ok(
          meJson(
            id: 5,
            name: 'Coach Arjun Singh',
            role: 'COACH',
            permissions: ['profile.own', 'team.manage_own', 'notification.send_coach', 'booking.create'],
            coachSports: [
              {'sport_id': 1, 'name': 'Cricket', 'status': 'APPROVED'},
              {'sport_id': 2, 'name': 'Football', 'status': 'PENDING'},
            ],
          ),
        );
      case ('GET', '/reports/dashboard'):
        return FakeReply.ok({
          'role': 'COACH',
          'unread_notifications': 2,
          'teams': [
            for (final t in teams)
              {
                'team_id': t['team_id'],
                'name': t['name'],
                'sport_name': t['sport_name'],
                'max_members': t['max_members'],
                'member_count': members.where((m) => m['status'] == 'ACTIVE').length,
                'pending_invitations': invitations.where((i) => i['status'] == 'PENDING').length,
              },
          ],
          'auditions': [
            {
              'event_id': 1,
              'title': 'Cricket XI Trials',
              'team_name': 'TIET Cricket XI',
              'status': auditionStatus,
              'event_date': eventDay,
              'start_time': '16:00',
              'applicants': applicants.length,
            },
          ],
          'upcoming_bookings': [],
          'equipment': {'open_requests': 0, 'units_held': 0, 'unpaid_fines': 0},
        });
      case ('GET', '/notifications'):
        return FakeReply.ok([], meta: {'page': 1, 'limit': 5, 'total': 0, 'pages': 0, 'unread_count': 2});
      case ('POST', '/notifications'):
        sentNotifications.add(Map<String, dynamic>.from(body));
        return FakeReply.ok({'notification_id': 9, 'recipients': 3}, status: 201);
      case ('GET', '/teams'):
        return FakeReply.ok(teams, meta: {'page': 1, 'limit': 50, 'total': teams.length, 'pages': 1});
      case ('POST', '/teams'):
        final t = {
          'team_id': _nextId++,
          'name': body['name'],
          'sport_id': body['sport_id'],
          'sport_name': 'Cricket',
          'description': body['description'],
          'max_members': body['max_members'] ?? 25,
          'status': 'ACTIVE',
          'coach_id': 5,
          'member_count': 0,
        };
        teams.add(t);
        return FakeReply.ok(t, status: 201);
      case ('GET', '/teams/1'):
        return FakeReply.ok({...teams.first, 'member_count': members.where((m) => m['status'] == 'ACTIVE').length});
      case ('GET', '/teams/1/members'):
        return FakeReply.ok(
          members.where((m) => r.query['include_past'] == 'true' || m['status'] == 'ACTIVE').toList(),
        );
      case ('DELETE', '/teams/1/members/8'):
        members.first['status'] = 'REMOVED';
        return FakeReply.ok({'status': 'REMOVED'});
      case ('GET', '/teams/1/invitations'):
        return FakeReply.ok(invitations);
      case ('POST', '/teams/1/invitations'):
        invitations.add({
          'invitation_id': _nextId++,
          'team_id': 1,
          'team_name': 'TIET Cricket XI',
          'sport_name': 'Cricket',
          'student_id': body['student_id'],
          'student_name': 'Invited',
          'application_id': null,
          'status': 'PENDING',
          'created_at': '2026-11-29T05:00:00.000Z',
          'expires_at': '2026-12-02T05:00:00.000Z',
        });
        return FakeReply.ok({'status': 'PENDING'}, status: 201);
      case ('GET', '/selection-events'):
        return FakeReply.ok([audition], meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1});
      case ('GET', '/selection-events/1'):
        return FakeReply.ok(audition);
      case ('PUT', '/selection-events/1'):
        return FakeReply.ok({...audition, ...body});
      case ('PATCH', '/selection-events/1/status'):
        final action = body['action'] as String;
        statusActions.add(action);
        auditionStatus = switch (action) {
          'OPEN' => 'OPEN',
          'CLOSE' => 'CLOSED',
          'FINALIZE' => 'FINALIZED',
          _ => 'CANCELLED',
        };
        return FakeReply.ok({'status': auditionStatus});
      case ('GET', '/selection-events/1/applicants'):
        final counts = <String, int>{};
        for (final a in applicants) {
          counts[a['status'] as String] = (counts[a['status']] ?? 0) + 1;
        }
        return FakeReply.ok({
          'event_id': 1,
          'event_status': auditionStatus,
          'total_applicants': applicants.length,
          'counts': counts,
          'applicants': applicants,
        });
      case ('GET', '/sports'):
        return FakeReply.ok([
          {'sport_id': 1, 'name': 'Cricket'},
        ]);
      case ('GET', '/equipment'):
        return FakeReply.ok([equipment], meta: {'page': 1, 'limit': 20, 'total': 1, 'pages': 1});
      case ('GET', '/equipment/3'):
        return FakeReply.ok(equipment);
      case ('POST', '/equipment-requests'):
        if (body['team_id'] == null) {
          return FakeReply.error(400, 'VALIDATION_ERROR', 'team_id is required for coach requests');
        }
        return FakeReply.ok({
          'request_id': _nextId++,
          'equipment_id': 3,
          'equipment_name': 'Cricket Ball (Leather)',
          'sport_name': 'Cricket',
          'requested_quantity': body['quantity'],
          'status': 'ACCEPTED',
          'team_name': 'TIET Cricket XI',
        }, status: 201);
      case ('GET', '/bookings/my'):
        return FakeReply.ok([], meta: {'page': 1, 'limit': 20, 'total': 0, 'pages': 0});
      default:
        if (r.method == 'PATCH' && p.startsWith('/applications/') && p.endsWith('/decision')) {
          final id = int.parse(p.split('/')[2]);
          final a = applicants.firstWhere((x) => x['application_id'] == id);
          final select = body['decision'] == 'SELECT';
          a['status'] = select ? 'SELECTED' : 'REJECTED';
          a['invitation_status'] = select ? 'PENDING' : null;
          if (select) {
            invitations.add({
              'invitation_id': _nextId++,
              'team_id': 1,
              'team_name': 'TIET Cricket XI',
              'sport_name': 'Cricket',
              'student_id': a['student_id'],
              'student_name': a['student_name'],
              'application_id': id,
              'status': 'PENDING',
              'created_at': '2026-11-29T05:00:00.000Z',
            });
          }
          return FakeReply.ok(a);
        }
        if (r.method == 'PATCH' && p.startsWith('/invitations/') && p.endsWith('/cancel')) {
          final id = int.parse(p.split('/')[2]);
          invitations.firstWhere((x) => x['invitation_id'] == id)['status'] = 'CANCELLED';
          return FakeReply.ok({'status': 'CANCELLED'});
        }
        return FakeReply.error(404, 'ROUTE_NOT_FOUND', 'No route for ${r.method} $p');
    }
  }
}
