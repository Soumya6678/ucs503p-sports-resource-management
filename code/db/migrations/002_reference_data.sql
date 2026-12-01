-- 002_reference_data.sql
-- Reference data the application needs in every environment:
-- roles, permissions, default role-permission matrix, and system settings.

INSERT INTO roles (code, name) VALUES
  ('STUDENT',           'Student / Player'),
  ('COACH',             'Coach'),
  ('SPORTS_OFFICER',    'Sports Officer'),
  ('MAINTENANCE_STAFF', 'Maintenance Staff'),
  ('ADMIN',             'Admin');

INSERT INTO permissions (code, description) VALUES
  ('profile.own',                  'View and update own profile'),
  ('equipment.view',               'View equipment catalogue and availability'),
  ('equipment.manage',             'Add, edit, archive equipment and adjust stock'),
  ('equipment.request',            'Create equipment requests'),
  ('equipment.requests.view_all',  'View all equipment requests'),
  ('equipment.issue',              'Record equipment issue (handover)'),
  ('equipment.return',             'Record equipment return and inspection'),
  ('fines.manage',                 'View all fines and mark them paid or waived'),
  ('facility.view',                'View facilities and availability'),
  ('facility.manage',              'Add, edit, block and unblock facilities'),
  ('booking.create',               'Book facilities and manage own bookings'),
  ('booking.view_all',             'View all bookings'),
  ('booking.manage',               'Cancel any booking and mark no-shows'),
  ('team.manage_own',              'Create and manage own teams, auditions, selections and invitations'),
  ('team.view_all',                'View all teams, auditions and memberships'),
  ('team.reassign',                'Reassign a team to another coach and remove members of any team'),
  ('audition.apply',               'Apply for and withdraw from auditions'),
  ('invitation.respond',           'Accept or decline team invitations'),
  ('maintenance.report',           'Report damaged equipment or facilities'),
  ('maintenance.view_own_reports', 'View own damage reports'),
  ('maintenance.view_all',         'View all maintenance requests'),
  ('maintenance.assign',           'Assign maintenance requests to staff'),
  ('maintenance.close',            'Close repaired or irreparable maintenance requests'),
  ('maintenance.work',             'View assigned work, claim requests and update repair status'),
  ('feedback.submit',              'Submit feedback and view own feedback'),
  ('feedback.view_all',            'View all feedback'),
  ('feedback.respond',             'Respond to feedback and change its status'),
  ('notification.send_coach',      'Send notifications to students, own teams or own audition applicants'),
  ('notification.send_any',        'Send notifications to any user, role or everyone'),
  ('reports.view',                 'View reports and statistics'),
  ('users.manage',                 'Create, edit, deactivate users and approve coaches'),
  ('roles.manage',                 'Change user roles and role permissions'),
  ('sports.manage',                'Manage the list of sports'),
  ('settings.manage',              'Change system settings'),
  ('audit.view',                   'View audit logs');

-- Helper: grant a list of permission codes to a role.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.role_id, p.permission_id
FROM (VALUES
  -- STUDENT
  ('STUDENT','profile.own'), ('STUDENT','equipment.view'), ('STUDENT','equipment.request'),
  ('STUDENT','facility.view'), ('STUDENT','booking.create'), ('STUDENT','audition.apply'),
  ('STUDENT','invitation.respond'), ('STUDENT','maintenance.report'), ('STUDENT','maintenance.view_own_reports'),
  ('STUDENT','feedback.submit'),
  -- COACH
  ('COACH','profile.own'), ('COACH','equipment.view'), ('COACH','equipment.request'),
  ('COACH','facility.view'), ('COACH','booking.create'), ('COACH','team.manage_own'),
  ('COACH','maintenance.report'), ('COACH','maintenance.view_own_reports'), ('COACH','feedback.submit'),
  ('COACH','notification.send_coach'),
  -- SPORTS OFFICER
  ('SPORTS_OFFICER','profile.own'), ('SPORTS_OFFICER','equipment.view'), ('SPORTS_OFFICER','equipment.manage'),
  ('SPORTS_OFFICER','equipment.requests.view_all'), ('SPORTS_OFFICER','equipment.issue'),
  ('SPORTS_OFFICER','equipment.return'), ('SPORTS_OFFICER','fines.manage'), ('SPORTS_OFFICER','facility.view'),
  ('SPORTS_OFFICER','facility.manage'), ('SPORTS_OFFICER','booking.view_all'), ('SPORTS_OFFICER','booking.manage'),
  ('SPORTS_OFFICER','maintenance.report'), ('SPORTS_OFFICER','maintenance.view_all'),
  ('SPORTS_OFFICER','maintenance.assign'), ('SPORTS_OFFICER','maintenance.close'),
  ('SPORTS_OFFICER','feedback.submit'), ('SPORTS_OFFICER','feedback.view_all'), ('SPORTS_OFFICER','feedback.respond'),
  ('SPORTS_OFFICER','notification.send_any'), ('SPORTS_OFFICER','reports.view'),
  -- MAINTENANCE STAFF
  ('MAINTENANCE_STAFF','profile.own'), ('MAINTENANCE_STAFF','equipment.view'), ('MAINTENANCE_STAFF','facility.view'),
  ('MAINTENANCE_STAFF','maintenance.work'), ('MAINTENANCE_STAFF','feedback.submit'),
  -- ADMIN
  ('ADMIN','profile.own'), ('ADMIN','equipment.view'), ('ADMIN','equipment.manage'),
  ('ADMIN','equipment.requests.view_all'), ('ADMIN','equipment.issue'), ('ADMIN','equipment.return'),
  ('ADMIN','fines.manage'), ('ADMIN','facility.view'), ('ADMIN','facility.manage'),
  ('ADMIN','booking.view_all'), ('ADMIN','booking.manage'), ('ADMIN','team.view_all'), ('ADMIN','team.reassign'),
  ('ADMIN','maintenance.view_all'), ('ADMIN','maintenance.assign'), ('ADMIN','maintenance.close'),
  ('ADMIN','feedback.view_all'), ('ADMIN','feedback.respond'), ('ADMIN','notification.send_any'),
  ('ADMIN','reports.view'), ('ADMIN','users.manage'), ('ADMIN','roles.manage'), ('ADMIN','sports.manage'),
  ('ADMIN','settings.manage'), ('ADMIN','audit.view')
) AS g(role_code, perm_code)
JOIN roles r       ON r.code = g.role_code
JOIN permissions p ON p.code = g.perm_code;

-- Configurable business numbers (see docs/decisions.md).
INSERT INTO system_settings (key, value, description) VALUES
  ('booking.open_time',                '"06:00"', 'Facilities open (HH:mm, local time)'),
  ('booking.close_time',               '"21:00"', 'Facilities close (HH:mm, local time)'),
  ('booking.slot_minutes',             '30',      'Booking start/end must fall on this minute grid'),
  ('booking.max_hours_student',        '2',       'Maximum length of a student booking (hours)'),
  ('booking.max_hours_coach',          '3',       'Maximum length of a coach booking (hours)'),
  ('booking.advance_days_student',     '14',      'How many days ahead a student can book'),
  ('booking.advance_days_coach',       '30',      'How many days ahead a coach can book'),
  ('booking.student_daily_per_facility','1',      'Active bookings a student may hold per facility per day'),
  ('booking.cancel_cutoff_minutes',    '60',      'Owners may cancel up to this many minutes before start'),
  ('booking.no_show_grace_minutes',    '15',      'Minutes after start before a booking can be marked no-show'),
  ('booking.no_show_limit',            '3',       'No-shows within the window that trigger a ban'),
  ('booking.no_show_window_days',      '30',      'Window for counting no-shows (days)'),
  ('booking.no_show_ban_days',         '7',       'Length of the booking ban (days)'),
  ('equipment.request_expiry_days',    '3',       'Requests not issued within this many days expire'),
  ('equipment.due_time',               '"18:00"', 'Issued equipment is due back at this time the next day'),
  ('equipment.due_days',               '1',       'Number of days until issued equipment is due'),
  ('equipment.lost_after_days',        '7',       'Days overdue after which an issue may be marked lost'),
  ('team.invitation_expiry_days',      '3',       'Days a student has to answer a team invitation');
