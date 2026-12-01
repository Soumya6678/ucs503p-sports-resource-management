# ER Diagram

Generated from the live PostgreSQL schema by `npm run docs:er` (29 tables). Do not edit by hand.

Notation: `PK` primary key, `FK` foreign key, `UK` unique. `||--o{` means one-to-many (required parent);
`|o--o{` means the parent is optional (nullable foreign key). Relationship labels name the foreign-key column.
In each module diagram, tables owned by another module are shown with their key only.

## Overview (keys and relationships)

```mermaid
erDiagram
  AUDIT_LOGS {
    bigint audit_id PK
  }
  BOOKINGS {
    bigint booking_id PK
  }
  COACH_SPORTS {
    bigint coach_id PK
    integer sport_id PK
  }
  EQUIPMENT {
    bigint equipment_id PK
  }
  EQUIPMENT_ISSUES {
    bigint issue_id PK
  }
  EQUIPMENT_REQUESTS {
    bigint request_id PK
  }
  EQUIPMENT_RETURNS {
    bigint return_id PK
  }
  EQUIPMENT_STOCK_ADJUSTMENTS {
    bigint adjustment_id PK
  }
  FACILITIES {
    bigint facility_id PK
  }
  FACILITY_BLOCKS {
    bigint block_id PK
  }
  FEEDBACK {
    bigint feedback_id PK
  }
  FINES {
    bigint fine_id PK
  }
  MAINTENANCE_HISTORY {
    bigint history_id PK
  }
  MAINTENANCE_REQUESTS {
    bigint maintenance_id PK
  }
  NOTIFICATION_RECIPIENTS {
    bigint notification_id PK
    bigint user_id PK
  }
  NOTIFICATIONS {
    bigint notification_id PK
  }
  PERMISSIONS {
    integer permission_id PK
  }
  REFRESH_TOKENS {
    bigint token_id PK
  }
  ROLE_PERMISSIONS {
    smallint role_id PK
    integer permission_id PK
  }
  ROLES {
    smallint role_id PK
  }
  SELECTION_EVENTS {
    bigint event_id PK
  }
  SPORTS {
    integer sport_id PK
  }
  STUDENT_PROFILES {
    bigint user_id PK
  }
  SYSTEM_SETTINGS {
    varchar key PK
  }
  TEAM_APPLICATIONS {
    bigint application_id PK
  }
  TEAM_INVITATIONS {
    bigint invitation_id PK
  }
  TEAM_MEMBERS {
    bigint membership_id PK
  }
  TEAMS {
    bigint team_id PK
  }
  USERS {
    bigint user_id PK
  }
  USERS |o--o{ AUDIT_LOGS : "actor_id"
  USERS ||--o{ BOOKINGS : "user_id"
  FACILITIES ||--o{ BOOKINGS : "facility_id"
  TEAMS |o--o{ BOOKINGS : "team_id"
  USERS |o--o{ BOOKINGS : "cancelled_by"
  USERS ||--o{ COACH_SPORTS : "coach_id"
  SPORTS ||--o{ COACH_SPORTS : "sport_id"
  USERS |o--o{ COACH_SPORTS : "decided_by"
  SPORTS ||--o{ EQUIPMENT : "sport_id"
  USERS |o--o{ EQUIPMENT : "created_by"
  EQUIPMENT_REQUESTS ||--o{ EQUIPMENT_ISSUES : "request_id"
  USERS ||--o{ EQUIPMENT_ISSUES : "user_id"
  EQUIPMENT ||--o{ EQUIPMENT_ISSUES : "equipment_id"
  USERS ||--o{ EQUIPMENT_ISSUES : "issued_by"
  USERS ||--o{ EQUIPMENT_REQUESTS : "user_id"
  TEAMS |o--o{ EQUIPMENT_REQUESTS : "team_id"
  EQUIPMENT ||--o{ EQUIPMENT_REQUESTS : "equipment_id"
  EQUIPMENT_ISSUES ||--o{ EQUIPMENT_RETURNS : "issue_id"
  USERS ||--o{ EQUIPMENT_RETURNS : "received_by"
  EQUIPMENT ||--o{ EQUIPMENT_STOCK_ADJUSTMENTS : "equipment_id"
  USERS ||--o{ EQUIPMENT_STOCK_ADJUSTMENTS : "adjusted_by"
  SPORTS |o--o{ FACILITIES : "sport_id"
  USERS |o--o{ FACILITIES : "created_by"
  FACILITIES ||--o{ FACILITY_BLOCKS : "facility_id"
  USERS ||--o{ FACILITY_BLOCKS : "created_by"
  USERS |o--o{ FACILITY_BLOCKS : "lifted_by"
  USERS ||--o{ FEEDBACK : "user_id"
  USERS |o--o{ FEEDBACK : "responded_by"
  USERS ||--o{ FINES : "user_id"
  EQUIPMENT_ISSUES |o--o{ FINES : "issue_id"
  EQUIPMENT_RETURNS |o--o{ FINES : "return_id"
  USERS ||--o{ FINES : "imposed_by"
  USERS |o--o{ FINES : "settled_by"
  MAINTENANCE_REQUESTS ||--o{ MAINTENANCE_HISTORY : "maintenance_id"
  USERS ||--o{ MAINTENANCE_HISTORY : "changed_by"
  EQUIPMENT |o--o{ MAINTENANCE_REQUESTS : "equipment_id"
  FACILITIES |o--o{ MAINTENANCE_REQUESTS : "facility_id"
  EQUIPMENT_RETURNS |o--o{ MAINTENANCE_REQUESTS : "return_id"
  USERS ||--o{ MAINTENANCE_REQUESTS : "reported_by"
  USERS |o--o{ MAINTENANCE_REQUESTS : "assigned_to"
  USERS |o--o{ MAINTENANCE_REQUESTS : "closed_by"
  NOTIFICATIONS ||--o{ NOTIFICATION_RECIPIENTS : "notification_id"
  USERS ||--o{ NOTIFICATION_RECIPIENTS : "user_id"
  USERS |o--o{ NOTIFICATIONS : "created_by"
  USERS ||--o{ REFRESH_TOKENS : "user_id"
  REFRESH_TOKENS |o--o{ REFRESH_TOKENS : "replaced_by"
  ROLES ||--o{ ROLE_PERMISSIONS : "role_id"
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : "permission_id"
  TEAMS ||--o{ SELECTION_EVENTS : "team_id"
  USERS ||--o{ SELECTION_EVENTS : "created_by"
  USERS ||--o{ STUDENT_PROFILES : "user_id"
  USERS |o--o{ SYSTEM_SETTINGS : "updated_by"
  SELECTION_EVENTS ||--o{ TEAM_APPLICATIONS : "event_id"
  USERS ||--o{ TEAM_APPLICATIONS : "student_id"
  USERS |o--o{ TEAM_APPLICATIONS : "decided_by"
  TEAMS ||--o{ TEAM_INVITATIONS : "team_id"
  USERS ||--o{ TEAM_INVITATIONS : "student_id"
  TEAM_APPLICATIONS |o--o{ TEAM_INVITATIONS : "application_id"
  USERS ||--o{ TEAM_INVITATIONS : "invited_by"
  TEAMS ||--o{ TEAM_MEMBERS : "team_id"
  USERS ||--o{ TEAM_MEMBERS : "student_id"
  TEAM_INVITATIONS |o--o{ TEAM_MEMBERS : "invitation_id"
  USERS |o--o{ TEAM_MEMBERS : "ended_by"
  SPORTS ||--o{ TEAMS : "sport_id"
  USERS ||--o{ TEAMS : "coach_id"
  ROLES ||--o{ USERS : "role_id"
  USERS |o--o{ USERS : "created_by"
```

## Users and access control

```mermaid
erDiagram
  ROLES {
    smallint role_id PK
    varchar code UK
    varchar name
    timestamptz created_at
  }
  PERMISSIONS {
    integer permission_id PK
    varchar code UK
    text description
    timestamptz created_at
  }
  ROLE_PERMISSIONS {
    smallint role_id PK, FK
    integer permission_id PK, FK
    timestamptz granted_at
  }
  USERS {
    bigint user_id PK
    varchar name
    varchar email UK
    text password_hash
    smallint role_id FK
    varchar phone "nullable"
    varchar account_status
    integer token_version
    timestamptz booking_banned_until "nullable"
    timestamptz last_login_at "nullable"
    bigint created_by FK "nullable"
    timestamptz created_at
    timestamptz updated_at
  }
  STUDENT_PROFILES {
    bigint user_id PK, FK
    varchar roll_number UK
    varchar department
    smallint year
    varchar gender
    timestamptz updated_at
  }
  REFRESH_TOKENS {
    bigint token_id PK
    bigint user_id FK
    char token_hash UK
    timestamptz expires_at
    timestamptz revoked_at "nullable"
    bigint replaced_by FK "nullable"
    timestamptz created_at
    uuid session_id
    text user_agent "nullable"
    varchar ip_address "nullable"
  }
  SPORTS {
    integer sport_id PK
    varchar name
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }
  COACH_SPORTS {
    bigint coach_id PK, FK
    integer sport_id PK, FK
    varchar status
    bigint decided_by FK "nullable"
    timestamptz decided_at "nullable"
    timestamptz created_at
  }
  ROLES ||--o{ ROLE_PERMISSIONS : "role_id"
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : "permission_id"
  ROLES ||--o{ USERS : "role_id"
  USERS |o--o{ USERS : "created_by"
  USERS ||--o{ STUDENT_PROFILES : "user_id"
  USERS ||--o{ REFRESH_TOKENS : "user_id"
  REFRESH_TOKENS |o--o{ REFRESH_TOKENS : "replaced_by"
  USERS ||--o{ COACH_SPORTS : "coach_id"
  SPORTS ||--o{ COACH_SPORTS : "sport_id"
  USERS |o--o{ COACH_SPORTS : "decided_by"
```

## Teams and selection

```mermaid
erDiagram
  USERS {
    bigint user_id PK
  }
  SPORTS {
    integer sport_id PK
  }
  TEAMS {
    bigint team_id PK
    varchar name
    integer sport_id FK
    bigint coach_id FK
    text description "nullable"
    integer max_members "nullable"
    varchar status
    timestamptz created_at
    timestamptz updated_at
  }
  TEAM_MEMBERS {
    bigint membership_id PK
    bigint team_id FK
    bigint student_id FK
    bigint invitation_id FK "nullable"
    varchar joined_via
    varchar status
    timestamptz joined_at
    timestamptz ended_at "nullable"
    bigint ended_by FK "nullable"
  }
  SELECTION_EVENTS {
    bigint event_id PK
    bigint team_id FK
    varchar title
    varchar venue
    date event_date
    time start_time
    text description "nullable"
    timestamptz registration_deadline
    varchar_array eligible_genders "nullable"
    int2_array eligible_years "nullable"
    boolean exclude_current_members
    varchar status
    bigint created_by FK
    timestamptz published_at "nullable"
    timestamptz closed_at "nullable"
    timestamptz finalized_at "nullable"
    timestamptz created_at
    timestamptz updated_at
  }
  TEAM_APPLICATIONS {
    bigint application_id PK
    bigint event_id FK, UK
    bigint student_id FK, UK
    varchar status
    text remarks "nullable"
    bigint decided_by FK "nullable"
    timestamptz decided_at "nullable"
    timestamptz applied_at
    timestamptz updated_at
  }
  TEAM_INVITATIONS {
    bigint invitation_id PK
    bigint team_id FK
    bigint student_id FK
    bigint application_id FK "nullable"
    varchar status
    bigint invited_by FK
    timestamptz expires_at
    timestamptz responded_at "nullable"
    timestamptz created_at
    timestamptz updated_at
  }
  USERS |o--o{ USERS : "created_by"
  SPORTS ||--o{ TEAMS : "sport_id"
  USERS ||--o{ TEAMS : "coach_id"
  TEAMS ||--o{ TEAM_MEMBERS : "team_id"
  USERS ||--o{ TEAM_MEMBERS : "student_id"
  TEAM_INVITATIONS |o--o{ TEAM_MEMBERS : "invitation_id"
  USERS |o--o{ TEAM_MEMBERS : "ended_by"
  TEAMS ||--o{ SELECTION_EVENTS : "team_id"
  USERS ||--o{ SELECTION_EVENTS : "created_by"
  SELECTION_EVENTS ||--o{ TEAM_APPLICATIONS : "event_id"
  USERS ||--o{ TEAM_APPLICATIONS : "student_id"
  USERS |o--o{ TEAM_APPLICATIONS : "decided_by"
  TEAMS ||--o{ TEAM_INVITATIONS : "team_id"
  USERS ||--o{ TEAM_INVITATIONS : "student_id"
  TEAM_APPLICATIONS |o--o{ TEAM_INVITATIONS : "application_id"
  USERS ||--o{ TEAM_INVITATIONS : "invited_by"
```

## Equipment

```mermaid
erDiagram
  USERS {
    bigint user_id PK
  }
  SPORTS {
    integer sport_id PK
  }
  TEAMS {
    bigint team_id PK
  }
  EQUIPMENT {
    bigint equipment_id PK
    varchar name
    integer sport_id FK
    varchar category
    text description "nullable"
    integer total_quantity
    integer available_quantity
    integer issued_quantity
    integer maintenance_quantity
    integer max_per_student
    integer max_per_team
    numeric replacement_cost
    varchar status
    bigint created_by FK "nullable"
    timestamptz created_at
    timestamptz updated_at
  }
  EQUIPMENT_STOCK_ADJUSTMENTS {
    bigint adjustment_id PK
    bigint equipment_id FK
    integer change
    varchar reason
    text remarks "nullable"
    bigint adjusted_by FK
    timestamptz created_at
  }
  EQUIPMENT_REQUESTS {
    bigint request_id PK
    bigint user_id FK
    bigint team_id FK "nullable"
    bigint equipment_id FK
    integer requested_quantity
    varchar requester_role
    varchar status
    text remarks "nullable"
    timestamptz expires_at
    timestamptz cancelled_at "nullable"
    timestamptz request_date
    timestamptz updated_at
  }
  EQUIPMENT_ISSUES {
    bigint issue_id PK
    bigint request_id FK, UK
    bigint user_id FK
    bigint equipment_id FK
    integer issued_quantity
    integer returned_quantity
    integer written_off_quantity
    bigint issued_by FK
    timestamptz issued_at
    timestamptz due_at
    varchar status
    timestamptz last_overdue_notice "nullable"
    timestamptz closed_at "nullable"
    timestamptz updated_at
  }
  EQUIPMENT_RETURNS {
    bigint return_id PK
    bigint issue_id FK
    integer quantity
    varchar outcome
    bigint received_by FK
    timestamptz returned_at
    text remarks "nullable"
  }
  FINES {
    bigint fine_id PK
    bigint user_id FK
    bigint issue_id FK "nullable"
    bigint return_id FK "nullable"
    numeric amount
    text reason
    varchar status
    bigint imposed_by FK
    bigint settled_by FK "nullable"
    timestamptz settled_at "nullable"
    text remarks "nullable"
    timestamptz created_at
    timestamptz updated_at
  }
  USERS |o--o{ USERS : "created_by"
  SPORTS ||--o{ TEAMS : "sport_id"
  USERS ||--o{ TEAMS : "coach_id"
  SPORTS ||--o{ EQUIPMENT : "sport_id"
  USERS |o--o{ EQUIPMENT : "created_by"
  EQUIPMENT ||--o{ EQUIPMENT_STOCK_ADJUSTMENTS : "equipment_id"
  USERS ||--o{ EQUIPMENT_STOCK_ADJUSTMENTS : "adjusted_by"
  USERS ||--o{ EQUIPMENT_REQUESTS : "user_id"
  TEAMS |o--o{ EQUIPMENT_REQUESTS : "team_id"
  EQUIPMENT ||--o{ EQUIPMENT_REQUESTS : "equipment_id"
  EQUIPMENT_REQUESTS ||--o{ EQUIPMENT_ISSUES : "request_id"
  USERS ||--o{ EQUIPMENT_ISSUES : "user_id"
  EQUIPMENT ||--o{ EQUIPMENT_ISSUES : "equipment_id"
  USERS ||--o{ EQUIPMENT_ISSUES : "issued_by"
  EQUIPMENT_ISSUES ||--o{ EQUIPMENT_RETURNS : "issue_id"
  USERS ||--o{ EQUIPMENT_RETURNS : "received_by"
  USERS ||--o{ FINES : "user_id"
  EQUIPMENT_ISSUES |o--o{ FINES : "issue_id"
  EQUIPMENT_RETURNS |o--o{ FINES : "return_id"
  USERS ||--o{ FINES : "imposed_by"
  USERS |o--o{ FINES : "settled_by"
```

## Facilities and bookings

```mermaid
erDiagram
  USERS {
    bigint user_id PK
  }
  SPORTS {
    integer sport_id PK
  }
  TEAMS {
    bigint team_id PK
  }
  FACILITIES {
    bigint facility_id PK
    varchar name
    integer sport_id FK "nullable"
    varchar location
    text description "nullable"
    integer capacity "nullable"
    varchar status
    bigint created_by FK "nullable"
    timestamptz created_at
    timestamptz updated_at
  }
  FACILITY_BLOCKS {
    bigint block_id PK
    bigint facility_id FK
    timestamptz starts_at
    timestamptz ends_at "nullable"
    text reason
    bigint created_by FK
    timestamptz lifted_at "nullable"
    bigint lifted_by FK "nullable"
    timestamptz created_at
  }
  BOOKINGS {
    bigint booking_id PK
    bigint user_id FK
    bigint facility_id FK
    bigint team_id FK "nullable"
    timestamptz starts_at
    timestamptz ends_at
    text purpose "nullable"
    varchar status
    bigint cancelled_by FK "nullable"
    text cancel_reason "nullable"
    timestamptz cancelled_at "nullable"
    timestamptz created_at
    timestamptz updated_at
  }
  USERS |o--o{ USERS : "created_by"
  SPORTS ||--o{ TEAMS : "sport_id"
  USERS ||--o{ TEAMS : "coach_id"
  SPORTS |o--o{ FACILITIES : "sport_id"
  USERS |o--o{ FACILITIES : "created_by"
  FACILITIES ||--o{ FACILITY_BLOCKS : "facility_id"
  USERS ||--o{ FACILITY_BLOCKS : "created_by"
  USERS |o--o{ FACILITY_BLOCKS : "lifted_by"
  USERS ||--o{ BOOKINGS : "user_id"
  FACILITIES ||--o{ BOOKINGS : "facility_id"
  TEAMS |o--o{ BOOKINGS : "team_id"
  USERS |o--o{ BOOKINGS : "cancelled_by"
```

## Maintenance, feedback, notifications, audit

```mermaid
erDiagram
  USERS {
    bigint user_id PK
  }
  EQUIPMENT {
    bigint equipment_id PK
  }
  FACILITIES {
    bigint facility_id PK
  }
  EQUIPMENT_RETURNS {
    bigint return_id PK
  }
  MAINTENANCE_REQUESTS {
    bigint maintenance_id PK
    bigint equipment_id FK "nullable"
    bigint facility_id FK "nullable"
    integer quantity
    varchar source
    bigint return_id FK "nullable"
    bigint reported_by FK
    bigint assigned_to FK "nullable"
    text issue_description
    varchar status
    text repair_remarks "nullable"
    timestamptz reported_at
    timestamptz completed_at "nullable"
    bigint closed_by FK "nullable"
    timestamptz closed_at "nullable"
    varchar final_outcome "nullable"
    timestamptz updated_at
  }
  MAINTENANCE_HISTORY {
    bigint history_id PK
    bigint maintenance_id FK
    varchar from_status "nullable"
    varchar to_status
    bigint changed_by FK
    text remarks "nullable"
    timestamptz changed_at
  }
  FEEDBACK {
    bigint feedback_id PK
    bigint user_id FK
    varchar feedback_type
    varchar subject
    text description
    smallint rating "nullable"
    varchar status
    text response "nullable"
    bigint responded_by FK "nullable"
    timestamptz responded_at "nullable"
    timestamptz created_at
    timestamptz updated_at
  }
  NOTIFICATIONS {
    bigint notification_id PK
    varchar title
    text message
    varchar notification_type
    varchar audience_type
    text audience_ref "nullable"
    varchar related_entity "nullable"
    bigint related_id "nullable"
    bigint created_by FK "nullable"
    timestamptz created_at
  }
  NOTIFICATION_RECIPIENTS {
    bigint notification_id PK, FK
    bigint user_id PK, FK
    boolean is_read
    timestamptz read_at "nullable"
    varchar push_status
    timestamptz push_attempted_at "nullable"
  }
  AUDIT_LOGS {
    bigint audit_id PK
    bigint actor_id FK "nullable"
    varchar action
    varchar entity_type
    bigint entity_id "nullable"
    jsonb before_data "nullable"
    jsonb after_data "nullable"
    jsonb metadata "nullable"
    varchar ip_address "nullable"
    timestamptz created_at
  }
  SYSTEM_SETTINGS {
    varchar key PK
    jsonb value
    text description
    bigint updated_by FK "nullable"
    timestamptz updated_at
  }
  USERS |o--o{ USERS : "created_by"
  USERS |o--o{ EQUIPMENT : "created_by"
  USERS |o--o{ FACILITIES : "created_by"
  USERS ||--o{ EQUIPMENT_RETURNS : "received_by"
  EQUIPMENT |o--o{ MAINTENANCE_REQUESTS : "equipment_id"
  FACILITIES |o--o{ MAINTENANCE_REQUESTS : "facility_id"
  EQUIPMENT_RETURNS |o--o{ MAINTENANCE_REQUESTS : "return_id"
  USERS ||--o{ MAINTENANCE_REQUESTS : "reported_by"
  USERS |o--o{ MAINTENANCE_REQUESTS : "assigned_to"
  USERS |o--o{ MAINTENANCE_REQUESTS : "closed_by"
  MAINTENANCE_REQUESTS ||--o{ MAINTENANCE_HISTORY : "maintenance_id"
  USERS ||--o{ MAINTENANCE_HISTORY : "changed_by"
  USERS ||--o{ FEEDBACK : "user_id"
  USERS |o--o{ FEEDBACK : "responded_by"
  USERS |o--o{ NOTIFICATIONS : "created_by"
  NOTIFICATIONS ||--o{ NOTIFICATION_RECIPIENTS : "notification_id"
  USERS ||--o{ NOTIFICATION_RECIPIENTS : "user_id"
  USERS |o--o{ AUDIT_LOGS : "actor_id"
  USERS |o--o{ SYSTEM_SETTINGS : "updated_by"
```
