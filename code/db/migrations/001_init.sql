-- 001_init.sql
-- Initial schema for the Sports Resource Management System.
-- Business rules: see docs/decisions.md.

CREATE EXTENSION IF NOT EXISTS btree_gist;   -- needed for the booking overlap constraint

-- Keeps updated_at current on every UPDATE.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- =====================================================================
-- USERS AND ACCESS CONTROL
-- =====================================================================

CREATE TABLE roles (
  role_id     SMALLSERIAL PRIMARY KEY,
  code        VARCHAR(30)  NOT NULL UNIQUE
              CHECK (code IN ('STUDENT','COACH','SPORTS_OFFICER','MAINTENANCE_STAFF','ADMIN')),
  name        VARCHAR(60)  NOT NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE permissions (
  permission_id SERIAL PRIMARY KEY,
  code          VARCHAR(60) NOT NULL UNIQUE,
  description   TEXT        NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE role_permissions (
  role_id       SMALLINT NOT NULL REFERENCES roles(role_id) ON DELETE CASCADE,
  permission_id INTEGER  NOT NULL REFERENCES permissions(permission_id) ON DELETE CASCADE,
  granted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE users (
  user_id              BIGSERIAL PRIMARY KEY,
  name                 VARCHAR(120) NOT NULL,
  email                VARCHAR(254) NOT NULL,
  password_hash        TEXT         NOT NULL,
  role_id              SMALLINT     NOT NULL REFERENCES roles(role_id),
  phone                VARCHAR(20),
  account_status       VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                       CHECK (account_status IN ('ACTIVE','PENDING_APPROVAL','DEACTIVATED')),
  token_version        INTEGER      NOT NULL DEFAULT 0,
  booking_banned_until TIMESTAMPTZ,
  last_login_at        TIMESTAMPTZ,
  created_by           BIGINT       REFERENCES users(user_id),
  created_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CHECK (email = lower(email))                      -- emails always stored in lower case
);
CREATE UNIQUE INDEX users_email_uq ON users (email);
CREATE INDEX users_role_idx ON users (role_id);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE student_profiles (
  user_id     BIGINT      PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  roll_number VARCHAR(30) NOT NULL UNIQUE,
  department  VARCHAR(100) NOT NULL,
  year        SMALLINT    NOT NULL CHECK (year BETWEEN 1 AND 5),
  gender      VARCHAR(10) NOT NULL CHECK (gender IN ('MALE','FEMALE','OTHER')),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER student_profiles_updated_at BEFORE UPDATE ON student_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE refresh_tokens (
  token_id    BIGSERIAL PRIMARY KEY,
  user_id     BIGINT      NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  token_hash  CHAR(64)    NOT NULL UNIQUE,         -- SHA-256 hex of the opaque token
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  replaced_by BIGINT      REFERENCES refresh_tokens(token_id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

-- =====================================================================
-- SPORTS AND COACH SPORTS
-- =====================================================================

CREATE TABLE sports (
  sport_id    SERIAL PRIMARY KEY,
  name        VARCHAR(60) NOT NULL,
  is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX sports_name_uq ON sports (lower(name));
CREATE TRIGGER sports_updated_at BEFORE UPDATE ON sports FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE coach_sports (
  coach_id     BIGINT      NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  sport_id     INTEGER     NOT NULL REFERENCES sports(sport_id),
  status       VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  decided_by   BIGINT      REFERENCES users(user_id),
  decided_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (coach_id, sport_id)
);

-- =====================================================================
-- TEAMS, AUDITIONS, APPLICATIONS, INVITATIONS
-- =====================================================================

CREATE TABLE teams (
  team_id      BIGSERIAL PRIMARY KEY,
  name         VARCHAR(100) NOT NULL,
  sport_id     INTEGER      NOT NULL REFERENCES sports(sport_id),
  coach_id     BIGINT       NOT NULL REFERENCES users(user_id),
  description  TEXT,
  max_members  INTEGER      CHECK (max_members IS NULL OR max_members > 0),
  status       VARCHAR(10)  NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX teams_sport_name_uq ON teams (sport_id, lower(name));
CREATE INDEX teams_coach_idx ON teams (coach_id);
CREATE TRIGGER teams_updated_at BEFORE UPDATE ON teams FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE selection_events (
  event_id                BIGSERIAL PRIMARY KEY,
  team_id                 BIGINT      NOT NULL REFERENCES teams(team_id),
  title                   VARCHAR(150) NOT NULL,
  venue                   VARCHAR(150) NOT NULL,
  event_date              DATE        NOT NULL,
  start_time              TIME        NOT NULL,
  description             TEXT,
  registration_deadline   TIMESTAMPTZ NOT NULL,
  eligible_genders        VARCHAR(10)[],           -- NULL = everyone
  eligible_years          SMALLINT[],              -- NULL = every year
  exclude_current_members BOOLEAN     NOT NULL DEFAULT TRUE,
  status                  VARCHAR(10) NOT NULL DEFAULT 'DRAFT'
                          CHECK (status IN ('DRAFT','OPEN','CLOSED','FINALIZED','CANCELLED')),
  created_by              BIGINT      NOT NULL REFERENCES users(user_id),
  published_at            TIMESTAMPTZ,
  closed_at               TIMESTAMPTZ,
  finalized_at            TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (eligible_genders IS NULL OR eligible_genders <@ ARRAY['MALE','FEMALE','OTHER']::VARCHAR(10)[]),
  CHECK (eligible_years  IS NULL OR eligible_years  <@ ARRAY[1,2,3,4,5]::SMALLINT[])
);
CREATE INDEX selection_events_team_idx ON selection_events (team_id);
CREATE INDEX selection_events_status_idx ON selection_events (status, registration_deadline);
CREATE TRIGGER selection_events_updated_at BEFORE UPDATE ON selection_events FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE team_applications (
  application_id BIGSERIAL PRIMARY KEY,
  event_id       BIGINT      NOT NULL REFERENCES selection_events(event_id),
  student_id     BIGINT      NOT NULL REFERENCES users(user_id),
  status         VARCHAR(10) NOT NULL DEFAULT 'APPLIED'
                 CHECK (status IN ('APPLIED','WITHDRAWN','SELECTED','REJECTED')),
  remarks        TEXT,
  decided_by     BIGINT      REFERENCES users(user_id),
  decided_at     TIMESTAMPTZ,
  applied_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, student_id)                     -- no duplicate applications
);
CREATE INDEX team_applications_student_idx ON team_applications (student_id);
CREATE TRIGGER team_applications_updated_at BEFORE UPDATE ON team_applications FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE team_invitations (
  invitation_id  BIGSERIAL PRIMARY KEY,
  team_id        BIGINT      NOT NULL REFERENCES teams(team_id),
  student_id     BIGINT      NOT NULL REFERENCES users(user_id),
  application_id BIGINT      REFERENCES team_applications(application_id),
  status         VARCHAR(10) NOT NULL DEFAULT 'PENDING'
                 CHECK (status IN ('PENDING','ACCEPTED','DECLINED','EXPIRED','CANCELLED')),
  invited_by     BIGINT      NOT NULL REFERENCES users(user_id),
  expires_at     TIMESTAMPTZ NOT NULL,
  responded_at   TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Only one open invitation per student per team.
CREATE UNIQUE INDEX team_invitations_pending_uq ON team_invitations (team_id, student_id) WHERE status = 'PENDING';
CREATE INDEX team_invitations_student_idx ON team_invitations (student_id, status);
CREATE TRIGGER team_invitations_updated_at BEFORE UPDATE ON team_invitations FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE team_members (
  membership_id BIGSERIAL PRIMARY KEY,
  team_id       BIGINT      NOT NULL REFERENCES teams(team_id),
  student_id    BIGINT      NOT NULL REFERENCES users(user_id),
  invitation_id BIGINT      REFERENCES team_invitations(invitation_id),
  joined_via    VARCHAR(15) NOT NULL CHECK (joined_via IN ('AUDITION','DIRECT_INVITE')),
  status        VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REMOVED','LEFT')),
  joined_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at      TIMESTAMPTZ,
  ended_by      BIGINT      REFERENCES users(user_id),
  CHECK ((status = 'ACTIVE') = (ended_at IS NULL))
);
-- No duplicate active membership; past memberships are kept as history.
CREATE UNIQUE INDEX team_members_active_uq ON team_members (team_id, student_id) WHERE status = 'ACTIVE';
CREATE INDEX team_members_student_idx ON team_members (student_id, status);

-- =====================================================================
-- EQUIPMENT
-- =====================================================================

CREATE TABLE equipment (
  equipment_id         BIGSERIAL PRIMARY KEY,
  name                 VARCHAR(120) NOT NULL,
  sport_id             INTEGER      NOT NULL REFERENCES sports(sport_id),
  category             VARCHAR(60)  NOT NULL,
  description          TEXT,
  total_quantity       INTEGER      NOT NULL DEFAULT 0,
  available_quantity   INTEGER      NOT NULL DEFAULT 0,
  issued_quantity      INTEGER      NOT NULL DEFAULT 0,
  maintenance_quantity INTEGER      NOT NULL DEFAULT 0,
  max_per_student      INTEGER      NOT NULL DEFAULT 1 CHECK (max_per_student >= 1),
  max_per_team         INTEGER      NOT NULL DEFAULT 1 CHECK (max_per_team >= 1),
  replacement_cost     NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (replacement_cost >= 0),
  status               VARCHAR(10)  NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_by           BIGINT       REFERENCES users(user_id),
  created_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  -- Stock can never go negative and the counters always add up.
  CONSTRAINT equipment_qty_non_negative CHECK (
    total_quantity >= 0 AND available_quantity >= 0 AND issued_quantity >= 0 AND maintenance_quantity >= 0),
  CONSTRAINT equipment_qty_balance CHECK (
    total_quantity = available_quantity + issued_quantity + maintenance_quantity)
);
CREATE UNIQUE INDEX equipment_sport_name_uq ON equipment (sport_id, lower(name));
CREATE INDEX equipment_category_idx ON equipment (category);
CREATE TRIGGER equipment_updated_at BEFORE UPDATE ON equipment FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Manual stock adjustments by the Sports Officer (purchases, corrections, write-offs).
CREATE TABLE equipment_stock_adjustments (
  adjustment_id BIGSERIAL PRIMARY KEY,
  equipment_id  BIGINT      NOT NULL REFERENCES equipment(equipment_id),
  change        INTEGER     NOT NULL CHECK (change <> 0),
  reason        VARCHAR(20) NOT NULL CHECK (reason IN ('PURCHASE','CORRECTION','WRITE_OFF','INITIAL')),
  remarks       TEXT,
  adjusted_by   BIGINT      NOT NULL REFERENCES users(user_id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX equipment_stock_adjustments_eq_idx ON equipment_stock_adjustments (equipment_id);

CREATE TABLE equipment_requests (
  request_id         BIGSERIAL PRIMARY KEY,
  user_id            BIGINT      NOT NULL REFERENCES users(user_id),
  team_id            BIGINT      REFERENCES teams(team_id),          -- set for coach/team requests
  equipment_id       BIGINT      NOT NULL REFERENCES equipment(equipment_id),
  requested_quantity INTEGER     NOT NULL CHECK (requested_quantity > 0),
  requester_role     VARCHAR(20) NOT NULL CHECK (requester_role IN ('STUDENT','COACH')),
  status             VARCHAR(12) NOT NULL
                     CHECK (status IN ('ACCEPTED','WAITLISTED','ISSUED','CANCELLED','EXPIRED')),
  remarks            TEXT,
  expires_at         TIMESTAMPTZ NOT NULL,
  cancelled_at       TIMESTAMPTZ,
  request_date       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((requester_role = 'COACH') = (team_id IS NOT NULL))
);
CREATE INDEX equipment_requests_user_idx ON equipment_requests (user_id, status);
CREATE INDEX equipment_requests_queue_idx ON equipment_requests (status, equipment_id, request_date);
CREATE TRIGGER equipment_requests_updated_at BEFORE UPDATE ON equipment_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE equipment_issues (
  issue_id             BIGSERIAL PRIMARY KEY,
  request_id           BIGINT      NOT NULL UNIQUE REFERENCES equipment_requests(request_id),
  user_id              BIGINT      NOT NULL REFERENCES users(user_id),
  equipment_id         BIGINT      NOT NULL REFERENCES equipment(equipment_id),
  issued_quantity      INTEGER     NOT NULL CHECK (issued_quantity > 0),
  returned_quantity    INTEGER     NOT NULL DEFAULT 0 CHECK (returned_quantity >= 0),
  written_off_quantity INTEGER     NOT NULL DEFAULT 0 CHECK (written_off_quantity >= 0),
  issued_by            BIGINT      NOT NULL REFERENCES users(user_id),
  issued_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  due_at               TIMESTAMPTZ NOT NULL,
  status               VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                       CHECK (status IN ('ACTIVE','PARTIALLY_RETURNED','OVERDUE','RETURNED','LOST')),
  last_overdue_notice  TIMESTAMPTZ,
  closed_at            TIMESTAMPTZ,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Cannot return/write off more than was issued.
  CONSTRAINT equipment_issues_outstanding CHECK (returned_quantity + written_off_quantity <= issued_quantity)
);
CREATE INDEX equipment_issues_user_idx ON equipment_issues (user_id, status);
CREATE INDEX equipment_issues_status_idx ON equipment_issues (status, due_at);
CREATE TRIGGER equipment_issues_updated_at BEFORE UPDATE ON equipment_issues FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE equipment_returns (
  return_id     BIGSERIAL PRIMARY KEY,
  issue_id      BIGINT      NOT NULL REFERENCES equipment_issues(issue_id),
  quantity      INTEGER     NOT NULL CHECK (quantity > 0),
  outcome       VARCHAR(10) NOT NULL CHECK (outcome IN ('GOOD','DAMAGED','DESTROYED','LOST')),
  received_by   BIGINT      NOT NULL REFERENCES users(user_id),
  returned_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  remarks       TEXT
);
CREATE INDEX equipment_returns_issue_idx ON equipment_returns (issue_id);

CREATE TABLE fines (
  fine_id     BIGSERIAL PRIMARY KEY,
  user_id     BIGINT        NOT NULL REFERENCES users(user_id),
  issue_id    BIGINT        REFERENCES equipment_issues(issue_id),
  return_id   BIGINT        REFERENCES equipment_returns(return_id),
  amount      NUMERIC(10,2) NOT NULL CHECK (amount >= 0),
  reason      TEXT          NOT NULL,
  status      VARCHAR(10)   NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID','PAID','WAIVED')),
  imposed_by  BIGINT        NOT NULL REFERENCES users(user_id),
  settled_by  BIGINT        REFERENCES users(user_id),
  settled_at  TIMESTAMPTZ,
  remarks     TEXT,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CHECK ((status = 'UNPAID') = (settled_at IS NULL))
);
CREATE INDEX fines_user_idx ON fines (user_id, status);
CREATE TRIGGER fines_updated_at BEFORE UPDATE ON fines FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =====================================================================
-- FACILITIES AND BOOKINGS
-- =====================================================================

CREATE TABLE facilities (
  facility_id  BIGSERIAL PRIMARY KEY,
  name         VARCHAR(120) NOT NULL,
  sport_id     INTEGER      REFERENCES sports(sport_id),   -- NULL = multi-purpose
  location     VARCHAR(150) NOT NULL,
  description  TEXT,
  capacity     INTEGER      CHECK (capacity IS NULL OR capacity > 0),
  status       VARCHAR(10)  NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_by   BIGINT       REFERENCES users(user_id),
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX facilities_name_uq ON facilities (lower(name));
CREATE TRIGGER facilities_updated_at BEFORE UPDATE ON facilities FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE facility_blocks (
  block_id     BIGSERIAL PRIMARY KEY,
  facility_id  BIGINT      NOT NULL REFERENCES facilities(facility_id),
  starts_at    TIMESTAMPTZ NOT NULL,
  ends_at      TIMESTAMPTZ,                         -- NULL = until lifted
  reason       TEXT        NOT NULL,
  created_by   BIGINT      NOT NULL REFERENCES users(user_id),
  lifted_at    TIMESTAMPTZ,
  lifted_by    BIGINT      REFERENCES users(user_id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX facility_blocks_facility_idx ON facility_blocks (facility_id) WHERE lifted_at IS NULL;

CREATE TABLE bookings (
  booking_id     BIGSERIAL PRIMARY KEY,
  user_id        BIGINT      NOT NULL REFERENCES users(user_id),
  facility_id    BIGINT      NOT NULL REFERENCES facilities(facility_id),
  team_id        BIGINT      REFERENCES teams(team_id),
  starts_at      TIMESTAMPTZ NOT NULL,
  ends_at        TIMESTAMPTZ NOT NULL,
  purpose        TEXT,
  status         VARCHAR(20) NOT NULL DEFAULT 'CONFIRMED'
                 CHECK (status IN ('CONFIRMED','CANCELLED','CANCELLED_BY_BLOCK','NO_SHOW','COMPLETED')),
  cancelled_by   BIGINT      REFERENCES users(user_id),
  cancel_reason  TEXT,
  cancelled_at   TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  -- No two CONFIRMED bookings may overlap on the same facility (concurrency-safe).
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    facility_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status = 'CONFIRMED')
);
CREATE INDEX bookings_user_idx ON bookings (user_id, starts_at);
CREATE INDEX bookings_facility_idx ON bookings (facility_id, starts_at);
CREATE TRIGGER bookings_updated_at BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =====================================================================
-- MAINTENANCE
-- =====================================================================

CREATE TABLE maintenance_requests (
  maintenance_id    BIGSERIAL PRIMARY KEY,
  equipment_id      BIGINT      REFERENCES equipment(equipment_id),
  facility_id       BIGINT      REFERENCES facilities(facility_id),
  quantity          INTEGER     NOT NULL DEFAULT 1 CHECK (quantity > 0),
  source            VARCHAR(20) NOT NULL DEFAULT 'REPORT' CHECK (source IN ('REPORT','RETURN_INSPECTION')),
  return_id         BIGINT      REFERENCES equipment_returns(return_id),
  reported_by       BIGINT      NOT NULL REFERENCES users(user_id),
  assigned_to       BIGINT      REFERENCES users(user_id),
  issue_description TEXT        NOT NULL,
  status            VARCHAR(12) NOT NULL DEFAULT 'REPORTED'
                    CHECK (status IN ('REPORTED','ASSIGNED','IN_PROGRESS','REPAIRED','IRREPARABLE','CLOSED')),
  repair_remarks    TEXT,
  reported_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at      TIMESTAMPTZ,
  closed_by         BIGINT      REFERENCES users(user_id),
  closed_at         TIMESTAMPTZ,
  final_outcome     VARCHAR(12) CHECK (final_outcome IN ('REPAIRED','IRREPARABLE')),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Exactly one target: a piece of equipment or a facility.
  CONSTRAINT maintenance_one_target CHECK ((equipment_id IS NULL) <> (facility_id IS NULL)),
  CONSTRAINT maintenance_facility_qty CHECK (facility_id IS NULL OR quantity = 1)
);
CREATE INDEX maintenance_status_idx ON maintenance_requests (status);
CREATE INDEX maintenance_assigned_idx ON maintenance_requests (assigned_to, status);
CREATE INDEX maintenance_equipment_idx ON maintenance_requests (equipment_id);
CREATE INDEX maintenance_reporter_idx ON maintenance_requests (reported_by);
CREATE TRIGGER maintenance_requests_updated_at BEFORE UPDATE ON maintenance_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE maintenance_history (
  history_id     BIGSERIAL PRIMARY KEY,
  maintenance_id BIGINT      NOT NULL REFERENCES maintenance_requests(maintenance_id),
  from_status    VARCHAR(12),
  to_status      VARCHAR(12) NOT NULL,
  changed_by     BIGINT      NOT NULL REFERENCES users(user_id),
  remarks        TEXT,
  changed_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_history_req_idx ON maintenance_history (maintenance_id, changed_at);

-- =====================================================================
-- FEEDBACK
-- =====================================================================

CREATE TABLE feedback (
  feedback_id   BIGSERIAL PRIMARY KEY,
  user_id       BIGINT      NOT NULL REFERENCES users(user_id),
  feedback_type VARCHAR(12) NOT NULL CHECK (feedback_type IN ('FEEDBACK','SUGGESTION','COMPLAINT')),
  subject       VARCHAR(150) NOT NULL,
  description   TEXT        NOT NULL,
  rating        SMALLINT    CHECK (rating BETWEEN 1 AND 5),
  status        VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_REVIEW','RESOLVED')),
  response      TEXT,
  responded_by  BIGINT      REFERENCES users(user_id),
  responded_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX feedback_user_idx ON feedback (user_id);
CREATE INDEX feedback_status_idx ON feedback (status, created_at);
CREATE TRIGGER feedback_updated_at BEFORE UPDATE ON feedback FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =====================================================================
-- NOTIFICATIONS
-- =====================================================================

CREATE TABLE notifications (
  notification_id   BIGSERIAL PRIMARY KEY,
  title             VARCHAR(150) NOT NULL,
  message           TEXT        NOT NULL,
  notification_type VARCHAR(40) NOT NULL,          -- e.g. BOOKING_CONFIRMED, SYSTEM_ANNOUNCEMENT
  audience_type     VARCHAR(20) NOT NULL
                    CHECK (audience_type IN ('USER','USERS','ROLE','ALL','ALL_STUDENTS','TEAM','EVENT_APPLICANTS')),
  audience_ref      TEXT,                          -- role code / team id / event id, for reference
  related_entity    VARCHAR(40),
  related_id        BIGINT,
  created_by        BIGINT      REFERENCES users(user_id),   -- NULL = system generated
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_created_idx ON notifications (created_at);

CREATE TABLE notification_recipients (
  notification_id BIGINT      NOT NULL REFERENCES notifications(notification_id) ON DELETE CASCADE,
  user_id         BIGINT      NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  is_read         BOOLEAN     NOT NULL DEFAULT FALSE,
  read_at         TIMESTAMPTZ,
  push_status     VARCHAR(10) NOT NULL DEFAULT 'NOT_SENT' CHECK (push_status IN ('NOT_SENT','SENT','FAILED')),
  push_attempted_at TIMESTAMPTZ,
  PRIMARY KEY (notification_id, user_id)
);
CREATE INDEX notification_recipients_user_idx ON notification_recipients (user_id, is_read);

-- =====================================================================
-- AUDIT AND SETTINGS
-- =====================================================================

CREATE TABLE audit_logs (
  audit_id    BIGSERIAL PRIMARY KEY,
  actor_id    BIGINT      REFERENCES users(user_id),   -- NULL = system job
  action      VARCHAR(60) NOT NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id   BIGINT,
  before_data JSONB,
  after_data  JSONB,
  metadata    JSONB,
  ip_address  VARCHAR(64),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_type, entity_id);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_id, created_at);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at);

CREATE TABLE system_settings (
  key         VARCHAR(60) PRIMARY KEY,
  value       JSONB       NOT NULL,
  description TEXT        NOT NULL,
  updated_by  BIGINT      REFERENCES users(user_id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER system_settings_updated_at BEFORE UPDATE ON system_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
