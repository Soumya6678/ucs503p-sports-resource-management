'use strict';

// Generates postman/sports-rms.postman_collection.json.
// Run:  node postman/build-collection.js
//
// How to use the collection: run a "Login as …" request first (it stores the token).
// Requests that create something store its id in a collection variable
// (teamId, eventId, requestId, issueId, bookingId, …) for the following requests.

const fs = require('fs');
const path = require('path');

const json = (o) => ({ mode: 'raw', raw: JSON.stringify(o, null, 2), options: { raw: { language: 'json' } } });
const url = (p) => {
  const [pathPart, query] = p.split('?');
  const u = { raw: `{{baseUrl}}${p}`, host: ['{{baseUrl}}'], path: pathPart.split('/').filter(Boolean) };
  if (query) u.query = query.split('&').map((kv) => { const [key, value] = kv.split('='); return { key, value }; });
  return u;
};

const testScript = (lines) => ({ listen: 'test', script: { type: 'text/javascript', exec: lines } });
const saveTokens = testScript([
  "const d = pm.response.json().data || {};",
  "if (d.access_token) pm.collectionVariables.set('accessToken', d.access_token);",
  "if (d.refresh_token) pm.collectionVariables.set('refreshToken', d.refresh_token);",
  "pm.test('2xx', () => pm.response.to.be.success);",
]);
/** Saves data[field] (or data.<nested>.<field>) into a collection variable. */
const saveId = (variable, field) => testScript([
  "const body = pm.response.json();",
  `const v = (${JSON.stringify(field)}).split('.').reduce((o, k) => (o == null ? o : o[k]), body.data);`,
  `if (v !== undefined && v !== null) pm.collectionVariables.set('${variable}', v);`,
  "pm.test('2xx', () => pm.response.to.be.success);",
]);

function req(name, method, p, body, { events, noAuth, description } = {}) {
  const r = { name, request: { method, header: [], url: url(p) } };
  if (body !== undefined) {
    r.request.header.push({ key: 'Content-Type', value: 'application/json' });
    r.request.body = json(body);
  }
  if (noAuth) r.request.auth = { type: 'noauth' };
  if (description) r.request.description = description;
  if (events) r.event = events;
  return r;
}
const login = (label, email) => req(`Login as ${label}`, 'POST', '/auth/login', { email, password: '{{password}}' }, { events: [saveTokens], noAuth: true });
const folder = (name, item, description) => ({ name, item, ...(description ? { description } : {}) });

const collection = {
  info: {
    name: 'Sports RMS API',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    description: 'Run a "Login as …" request first; it stores accessToken/refreshToken. Create requests store ids (teamId, eventId, …) for later requests. Reset demo data with `npm run db:reset`.',
  },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] },
  variable: [
    ['baseUrl', 'http://localhost:3000/api'], ['password', 'Password@123'], ['accessToken', ''], ['refreshToken', ''],
    ['bookingDate', '2026-12-01'], ['teamId', '1'], ['eventId', '1'], ['applicationId', '1'], ['invitationId', '1'],
    ['equipmentId', '4'], ['requestId', '1'], ['issueId', '1'], ['fineId', '1'], ['facilityId', '4'], ['blockId', '1'],
    ['bookingId', '1'], ['userId', '9'], ['studentId', '10'],
  ].map(([key, value]) => ({ key, value })),
  item: [
    folder('0. Health', [req('Health check', 'GET', '/health', undefined, { noAuth: true })]),

    folder('1. Auth', [
      login('Admin', 'admin@thapar.edu'),
      login('Sports Officer', 'officer@thapar.edu'),
      login('Maintenance Staff', 'maintenance1@thapar.edu'),
      login('Coach (Cricket)', 'coach.cricket@thapar.edu'),
      login('Coach (Football)', 'coach.football@thapar.edu'),
      login('Coach (Pending)', 'coach.pending@thapar.edu'),
      login('Student Aman', 'aman@thapar.edu'),
      login('Student Sneha', 'sneha@thapar.edu'),
      req('Register student', 'POST', '/auth/register/student', { name: 'New Student', email: 'new.student@thapar.edu', password: 'Secret123', phone: '9876543210', roll_number: '102199999', department: 'Computer Engineering', year: 2, gender: 'FEMALE' }, { noAuth: true }),
      req('Register coach', 'POST', '/auth/register/coach', { name: 'New Coach', email: 'new.coach@thapar.edu', password: 'Coach1234', phone: '9876543211', sport_ids: [3] }, { noAuth: true }),
      req('Refresh tokens', 'POST', '/auth/refresh', { refresh_token: '{{refreshToken}}' }, { events: [saveTokens], noAuth: true }),
      req('Me', 'GET', '/auth/me'),
      req('Update me', 'PATCH', '/auth/me', { phone: '9123456789' }),
      req('Change password', 'PATCH', '/auth/me/password', { current_password: '{{password}}', new_password: 'NewPass123' }),
      req('Logout (this device)', 'POST', '/auth/logout', {}),
      req('Logout (all devices)', 'POST', '/auth/logout', { all_devices: true }),
    ]),

    folder('2. Admin – users, roles, sports, settings', [
      req('List users', 'GET', '/users?role=STUDENT&page=1&limit=20'),
      req('Search users', 'GET', '/users?search=aman'),
      req('Create officer', 'POST', '/users', { name: 'Second Officer', email: 'officer2@thapar.edu', password: 'Officer123', role: 'SPORTS_OFFICER' }, { events: [saveId('userId', 'user_id')] }),
      req('Get user', 'GET', '/users/{{userId}}'),
      req('Edit user', 'PUT', '/users/{{userId}}', { phone: '9000011111' }),
      req('Deactivate user', 'PATCH', '/users/{{userId}}/status', { status: 'DEACTIVATED', reason: 'Left college' }),
      req('Reactivate user', 'PATCH', '/users/{{userId}}/status', { status: 'ACTIVE' }),
      req('Change role', 'PATCH', '/users/{{userId}}/role', { role: 'MAINTENANCE_STAFF' }),
      req('Approve pending coach (user 7, Basketball)', 'PATCH', '/users/7/coach-sports', { decisions: [{ sport_id: 3, status: 'APPROVED' }] }),
      req('Roles and permissions', 'GET', '/roles'),
      req('Set role permissions (Maintenance = id 4)', 'PUT', '/roles/4/permissions', { permissions: ['profile.own', 'equipment.view', 'facility.view', 'maintenance.work', 'feedback.submit'] }),
      req('List sports (public)', 'GET', '/sports', undefined, { noAuth: true }),
      req('Add sport', 'POST', '/sports', { name: 'Kabaddi' }, { events: [saveId('sportId', 'sport_id')] }),
      req('Rename / deactivate sport', 'PUT', '/sports/{{sportId}}', { is_active: false }),
      req('List settings', 'GET', '/settings'),
      req('Change a setting', 'PUT', '/settings/booking.max_hours_student', { value: 2 }),
    ], 'Log in as Admin first.'),

    folder('3. Teams & auditions', [
      req('Coach: create team', 'POST', '/teams', { name: 'Women\'s Cricket', sport_id: 1, description: 'Women\'s squad', max_members: 15 }, { events: [saveId('teamId', 'team_id')] }),
      req('Coach/Admin: list teams', 'GET', '/teams'),
      req('Get team', 'GET', '/teams/{{teamId}}'),
      req('Coach: update team', 'PUT', '/teams/{{teamId}}', { description: 'Updated description' }),
      req('Team members', 'GET', '/teams/{{teamId}}/members?include_past=true'),
      req('Coach: announce trials', 'POST', '/selection-events', { team_id: '{{teamId}}', title: 'Women\'s Cricket Trials', venue: 'Main Cricket Ground', event_date: '{{bookingDate}}', start_time: '16:30', registration_deadline: '2026-11-30T18:00:00+05:30', description: 'Bring your own kit', eligible_genders: ['FEMALE'] }, { events: [saveId('eventId', 'event_id')] }),
      req('List auditions (role-aware)', 'GET', '/selection-events'),
      req('Get audition', 'GET', '/selection-events/{{eventId}}'),
      req('Coach: edit audition', 'PUT', '/selection-events/{{eventId}}', { venue: 'Indoor Nets' }),
      req('Student: apply', 'POST', '/selection-events/{{eventId}}/apply', undefined, { events: [saveId('applicationId', 'application_id')] }),
      req('Student: withdraw', 'DELETE', '/selection-events/{{eventId}}/apply'),
      req('Student: my applications', 'GET', '/applications/my'),
      req('Coach: view applicants', 'GET', '/selection-events/{{eventId}}/applicants'),
      req('Coach: close registration', 'PATCH', '/selection-events/{{eventId}}/status', { action: 'CLOSE' }),
      req('Coach: select applicant', 'PATCH', '/applications/{{applicationId}}/decision', { decision: 'SELECT', remarks: 'Strong bowler' }),
      req('Coach: reject applicant', 'PATCH', '/applications/{{applicationId}}/decision', { decision: 'REJECT' }),
      req('Coach: finalize', 'PATCH', '/selection-events/{{eventId}}/status', { action: 'FINALIZE' }),
      req('Coach: direct invite', 'POST', '/teams/{{teamId}}/invitations', { student_id: '{{studentId}}' }, { events: [saveId('invitationId', 'invitation_id')] }),
      req('Coach: team invitations', 'GET', '/teams/{{teamId}}/invitations?status=PENDING'),
      req('Coach: withdraw invitation', 'PATCH', '/invitations/{{invitationId}}/cancel'),
      req('Student: my invitations', 'GET', '/invitations/my?status=PENDING', undefined, { events: [saveId('invitationId', '0.invitation_id')] }),
      req('Student: accept invitation', 'PATCH', '/invitations/{{invitationId}}/respond', { response: 'ACCEPT' }),
      req('Student: my team', 'GET', '/teams/my'),
      req('Coach: remove member', 'DELETE', '/teams/{{teamId}}/members/{{studentId}}'),
      req('Admin: reassign team', 'PATCH', '/teams/{{teamId}}/coach', { coach_id: 6 }),
    ], 'Coach requests: log in as Coach (Cricket). Student requests: log in as Student Sneha (female, eligible).'),

    folder('4. Equipment', [
      req('List equipment', 'GET', '/equipment?search=ball&available_only=true'),
      req('Get equipment', 'GET', '/equipment/{{equipmentId}}'),
      req('Officer: add equipment', 'POST', '/equipment', { name: 'Hurdles', sport_id: 7, category: 'Training Aid', total_quantity: 10, max_per_team: 10, replacement_cost: 750 }, { events: [saveId('equipmentId', 'equipment_id')] }),
      req('Officer: edit equipment', 'PUT', '/equipment/{{equipmentId}}', { replacement_cost: 800 }),
      req('Officer: purchase stock', 'PATCH', '/equipment/{{equipmentId}}/stock', { change: 5, reason: 'PURCHASE', remarks: 'Invoice 42' }),
      req('Officer: archive equipment', 'DELETE', '/equipment/{{equipmentId}}'),
      req('Student: request equipment', 'POST', '/equipment-requests', { equipment_id: 4 }, { events: [saveId('requestId', 'request_id')] }),
      req('Coach: request for team', 'POST', '/equipment-requests', { equipment_id: 1, quantity: 3, team_id: 1 }, { events: [saveId('requestId', 'request_id')] }),
      req('My requests', 'GET', '/equipment-requests/my'),
      req('Cancel my request', 'PATCH', '/equipment-requests/{{requestId}}/cancel'),
      req('Officer: request queue', 'GET', '/equipment-requests?open_only=true'),
      req('Officer: issue equipment', 'POST', '/equipment-issues', { request_id: '{{requestId}}' }, { events: [saveId('issueId', 'issue_id')] }),
      req('Officer: issue fewer to coach', 'POST', '/equipment-issues', { request_id: '{{requestId}}', quantity: 2 }, { events: [saveId('issueId', 'issue_id')] }),
      req('My issued equipment', 'GET', '/equipment-issues/my?outstanding_only=true'),
      req('Officer: all issues', 'GET', '/equipment-issues?outstanding_only=true'),
      req('Issue detail', 'GET', '/equipment-issues/{{issueId}}'),
      req('Officer: record good return', 'POST', '/equipment-returns', { issue_id: '{{issueId}}', items: [{ quantity: 1, outcome: 'GOOD' }] }),
      req('Officer: record damaged return', 'POST', '/equipment-returns', { issue_id: '{{issueId}}', items: [{ quantity: 1, outcome: 'DAMAGED', remarks: 'Cracked handle' }] }, { events: [saveId('fineId', 'fines.0.fine_id')] }),
      req('Officer: mark lost', 'PATCH', '/equipment-issues/{{issueId}}/lost', {}),
      req('My fines', 'GET', '/fines/my'),
      req('Officer: all fines', 'GET', '/fines?status=UNPAID'),
      req('Officer: mark fine paid', 'PATCH', '/fines/{{fineId}}', { status: 'PAID' }),
    ]),

    folder('5. Facilities & bookings', [
      req('List facilities', 'GET', '/facilities'),
      req('Get facility', 'GET', '/facilities/{{facilityId}}'),
      req('Officer: add facility', 'POST', '/facilities', { name: 'Squash Court', location: 'Sports Complex', capacity: 2 }, { events: [saveId('facilityId', 'facility_id')] }),
      req('Officer: edit facility', 'PUT', '/facilities/{{facilityId}}', { capacity: 4 }),
      req('Check availability', 'GET', '/bookings/availability?facility_id={{facilityId}}&date={{bookingDate}}'),
      req('Student: book facility', 'POST', '/bookings', { facility_id: '{{facilityId}}', date: '{{bookingDate}}', start_time: '10:00', end_time: '11:00', purpose: 'Practice' }, { events: [saveId('bookingId', 'booking_id')] }),
      req('Coach: book for team', 'POST', '/bookings', { facility_id: 1, date: '{{bookingDate}}', start_time: '07:00', end_time: '10:00', team_id: 1 }, { events: [saveId('bookingId', 'booking_id')] }),
      req('My bookings', 'GET', '/bookings/my?upcoming=true'),
      req('Booking detail', 'GET', '/bookings/{{bookingId}}'),
      req('Cancel booking', 'PATCH', '/bookings/{{bookingId}}/cancel', { reason: 'Exam' }),
      req('Officer: all bookings', 'GET', '/bookings?date_from={{bookingDate}}&date_to={{bookingDate}}'),
      req('Officer: mark no-show', 'PATCH', '/bookings/{{bookingId}}/no-show', {}),
      req('Officer: block facility', 'POST', '/facilities/{{facilityId}}/blocks', { starts_at: '{{bookingDate}}T09:00:00+05:30', ends_at: '{{bookingDate}}T12:00:00+05:30', reason: 'Floor polishing' }, { events: [saveId('blockId', 'block.block_id')] }),
      req('Facility blocks', 'GET', '/facilities/{{facilityId}}/blocks?include_lifted=true'),
      req('Officer: lift block', 'PATCH', '/facility-blocks/{{blockId}}/lift'),
    ], 'Set the bookingDate variable to a date within the next 14 days.'),

    folder('6. Maintenance', [
      req('Report damaged equipment', 'POST', '/maintenance', { equipment_id: 4, quantity: 1, description: 'Ball punctured' }, { events: [saveId('maintenanceId', 'maintenance_id')] }),
      req('Report damaged facility', 'POST', '/maintenance', { facility_id: 3, description: 'Broken hoop on the east side' }, { events: [saveId('maintenanceId', 'maintenance_id')] }),
      req('My damage reports', 'GET', '/maintenance/my-reports'),
      req('Staff: my work (+ claimable)', 'GET', '/maintenance/assigned?include_unassigned=true'),
      req('Staff: claim request', 'PATCH', '/maintenance/{{maintenanceId}}/claim'),
      req('Officer: assign request', 'PATCH', '/maintenance/{{maintenanceId}}/assign', { assigned_to: 3 }),
      req('Staff: start repair', 'PATCH', '/maintenance/{{maintenanceId}}/status', { status: 'IN_PROGRESS' }),
      req('Staff: mark repaired', 'PATCH', '/maintenance/{{maintenanceId}}/status', { status: 'REPAIRED', remarks: 'Replaced bladder' }),
      req('Staff: mark irreparable', 'PATCH', '/maintenance/{{maintenanceId}}/status', { status: 'IRREPARABLE', remarks: 'Leather torn beyond repair' }),
      req('Officer: accept and close', 'PATCH', '/maintenance/{{maintenanceId}}/close', { decision: 'ACCEPT' }),
      req('Officer: reopen', 'PATCH', '/maintenance/{{maintenanceId}}/close', { decision: 'REOPEN', remarks: 'Still leaking' }),
      req('Request detail with history', 'GET', '/maintenance/{{maintenanceId}}'),
      req('Search equipment repair history', 'GET', '/maintenance/equipment/{{equipmentId}}'),
      req('Officer: all requests', 'GET', '/maintenance?open_only=true'),
    ]),

    folder('7. Feedback', [
      req('Submit feedback', 'POST', '/feedback', { feedback_type: 'SUGGESTION', subject: 'More shuttlecocks', description: 'Evening slots run out of shuttles.', rating: 4 }, { events: [saveId('feedbackId', 'feedback_id')] }),
      req('Submit complaint', 'POST', '/feedback', { feedback_type: 'COMPLAINT', subject: 'Ground not marked', description: 'Pitch lines missing before practice.' }, { events: [saveId('feedbackId', 'feedback_id')] }),
      req('My feedback', 'GET', '/feedback/my'),
      req('Officer: all feedback', 'GET', '/feedback?status=OPEN'),
      req('Officer: respond', 'PATCH', '/feedback/{{feedbackId}}/respond', { status: 'RESOLVED', response: 'Ordered 20 more tubes.' }),
    ]),

    folder('8. Notifications', [
      req('My inbox', 'GET', '/notifications?unread_only=false'),
      req('Mark one read', 'PATCH', '/notifications/{{notificationId}}/read'),
      req('Mark all read', 'PATCH', '/notifications/read-all'),
      req('Coach: message my team', 'POST', '/notifications', { title: 'Practice moved', message: 'Practice moves to 6 pm today.', audience: { type: 'TEAM', team_id: 1 } }, { events: [saveId('notificationId', 'notification_id')] }),
      req('Coach: message trial applicants', 'POST', '/notifications', { title: 'Trials reminder', message: 'Bring your kit tomorrow.', audience: { type: 'EVENT_APPLICANTS', event_id: '{{eventId}}' } }),
      req('Coach: message all students', 'POST', '/notifications', { title: 'Open trials', message: 'Cricket trials next week.', audience: { type: 'ALL_STUDENTS' } }),
      req('Officer/Admin: announce to everyone', 'POST', '/notifications', { title: 'Holiday', message: 'Sports complex closed on Friday.', audience: { type: 'ALL' } }),
      req('Officer/Admin: message a role', 'POST', '/notifications', { title: 'Coaches meeting', message: 'Monday 10 am.', audience: { type: 'ROLE', role: 'COACH' } }),
    ]),

    folder('9. Reports & audit', [
      req('My dashboard (role-aware)', 'GET', '/reports/dashboard'),
      req('Equipment report', 'GET', '/reports/equipment'),
      req('Booking report', 'GET', '/reports/bookings?from=2026-11-01&to=2026-11-30'),
      req('Maintenance report', 'GET', '/reports/maintenance'),
      req('Fine report', 'GET', '/reports/fines'),
      req('User report (Admin)', 'GET', '/reports/users'),
      req('Audit log (Admin)', 'GET', '/audit-logs?entity_type=booking'),
    ]),
  ],
};
for (const k of ['maintenanceId', 'feedbackId', 'notificationId', 'sportId']) collection.variable.push({ key: k, value: '1' });

const out = path.join(__dirname, 'sports-rms.postman_collection.json');
fs.writeFileSync(out, `${JSON.stringify(collection, null, 2)}\n`);
const count = collection.item.reduce((n, f) => n + f.item.length, 0);
console.log(`✔ wrote ${path.relative(process.cwd(), out)} (${count} requests)`);
