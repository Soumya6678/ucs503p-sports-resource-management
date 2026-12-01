'use strict';

// Cross-table consistency rules that must hold after ANY sequence of API calls.
// Each query returns the rows that break the rule; an empty result means the rule holds.

const RULES = {
  'equipment counters add up and are never negative': `
    SELECT equipment_id FROM equipment
    WHERE total_quantity <> available_quantity + issued_quantity + maintenance_quantity
       OR LEAST(total_quantity, available_quantity, issued_quantity, maintenance_quantity) < 0`,

  'issued_quantity equals units still out on open issues': `
    SELECT e.equipment_id, e.issued_quantity, COALESCE(x.out, 0) AS out FROM equipment e
    LEFT JOIN (SELECT equipment_id, sum(issued_quantity - returned_quantity - written_off_quantity) AS out
               FROM equipment_issues WHERE status IN ('ACTIVE','PARTIALLY_RETURNED','OVERDUE') GROUP BY equipment_id) x
      USING (equipment_id)
    WHERE e.issued_quantity <> COALESCE(x.out, 0)`,

  'maintenance_quantity equals units in open equipment maintenance requests': `
    SELECT e.equipment_id, e.maintenance_quantity, COALESCE(x.q, 0) AS q FROM equipment e
    LEFT JOIN (SELECT equipment_id, sum(quantity) AS q FROM maintenance_requests
               WHERE equipment_id IS NOT NULL AND status <> 'CLOSED' GROUP BY equipment_id) x USING (equipment_id)
    WHERE e.maintenance_quantity <> COALESCE(x.q, 0)`,

  'every ISSUED request has an issue record and vice versa': `
    SELECT r.request_id FROM equipment_requests r LEFT JOIN equipment_issues i USING (request_id)
    WHERE (r.status = 'ISSUED') <> (i.issue_id IS NOT NULL)`,

  'issue status matches what is still outstanding': `
    SELECT issue_id FROM equipment_issues
    WHERE (status IN ('RETURNED','LOST')) <> (issued_quantity = returned_quantity + written_off_quantity)`,

  'no overlapping confirmed bookings': `
    SELECT a.booking_id FROM bookings a JOIN bookings b ON a.facility_id = b.facility_id AND a.booking_id < b.booking_id
    WHERE a.status = 'CONFIRMED' AND b.status = 'CONFIRMED'
      AND tstzrange(a.starts_at, a.ends_at) && tstzrange(b.starts_at, b.ends_at)`,

  'no confirmed upcoming booking inside an active block': `
    SELECT bk.booking_id FROM bookings bk JOIN facility_blocks fb ON fb.facility_id = bk.facility_id AND fb.lifted_at IS NULL
    WHERE bk.status = 'CONFIRMED' AND bk.ends_at > now()
      AND tstzrange(bk.starts_at, bk.ends_at) && tstzrange(fb.starts_at, fb.ends_at)`,

  'teams never exceed their maximum size': `
    SELECT t.team_id FROM teams t
    WHERE t.max_members IS NOT NULL
      AND (SELECT count(*) FROM team_members m WHERE m.team_id = t.team_id AND m.status = 'ACTIVE') > t.max_members`,

  'only students are team members': `
    SELECT m.membership_id FROM team_members m JOIN users u ON u.user_id = m.student_id JOIN roles r USING (role_id)
    WHERE m.status = 'ACTIVE' AND r.code <> 'STUDENT'`,

  'every selected applicant received an invitation': `
    SELECT a.application_id FROM team_applications a
    WHERE a.status = 'SELECTED' AND NOT EXISTS (SELECT 1 FROM team_invitations i WHERE i.application_id = a.application_id)`,

  'accepted invitations always produced a membership': `
    SELECT i.invitation_id FROM team_invitations i
    WHERE i.status = 'ACCEPTED' AND NOT EXISTS (SELECT 1 FROM team_members m WHERE m.invitation_id = i.invitation_id)`,

  'finished maintenance has a completion time; closed has an outcome': `
    SELECT maintenance_id FROM maintenance_requests
    WHERE (status IN ('REPAIRED','IRREPARABLE') AND completed_at IS NULL)
       OR (status = 'CLOSED' AND (closed_at IS NULL OR final_outcome IS NULL))`,

  'maintenance history ends at the current status': `
    SELECT m.maintenance_id FROM maintenance_requests m
    WHERE m.status <> (SELECT h.to_status FROM maintenance_history h WHERE h.maintenance_id = m.maintenance_id
                       ORDER BY h.changed_at DESC, h.history_id DESC LIMIT 1)`,

  'active coaches have at least one approved sport': `
    SELECT u.user_id FROM users u JOIN roles r USING (role_id)
    WHERE r.code = 'COACH' AND u.account_status = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM coach_sports cs WHERE cs.coach_id = u.user_id AND cs.status = 'APPROVED')`,

  'active teams are managed by a coach approved for the sport': `
    SELECT t.team_id FROM teams t
    WHERE t.status = 'ACTIVE' AND NOT EXISTS (
      SELECT 1 FROM coach_sports cs WHERE cs.coach_id = t.coach_id AND cs.sport_id = t.sport_id AND cs.status = 'APPROVED')`,

  'deactivated users hold no open requests or future bookings': `
    SELECT u.user_id FROM users u WHERE u.account_status = 'DEACTIVATED' AND (
      EXISTS (SELECT 1 FROM equipment_requests r WHERE r.user_id = u.user_id AND r.status IN ('ACCEPTED','WAITLISTED'))
      OR EXISTS (SELECT 1 FROM bookings b WHERE b.user_id = u.user_id AND b.status = 'CONFIRMED' AND b.ends_at > now()))`,
};

/** Returns { ruleName: offendingRows } for every rule that is broken. */
async function brokenInvariants(db) {
  const broken = {};
  for (const [name, sql] of Object.entries(RULES)) {
    const { rows } = await db.query(sql);
    if (rows.length) broken[name] = rows;
  }
  return broken;
}

module.exports = { RULES, brokenInvariants };
