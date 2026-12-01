# Diagrams

All diagrams are [Mermaid](https://mermaid.js.org/), which GitHub and VS Code render automatically
(VS Code: install "Markdown Preview Mermaid Support"). The database ER diagram is generated from
the live schema and lives in [er-diagram.md](er-diagram.md).

1. [Actors and relationships](#1-actors-and-relationships)
2. [Permission matrix](#2-permission-matrix)
3. [System architecture](#3-system-architecture)
4. [Request flow: booking a facility](#4-request-flow-booking-a-facility)
5. [Team formation](#5-team-formation)
6. [Equipment lifecycle](#6-equipment-lifecycle)
7. [Facility booking](#7-facility-booking)
8. [Maintenance](#8-maintenance)
9. [Background jobs](#9-background-jobs)

---

## 1. Actors and relationships

```mermaid
flowchart LR
  ADMIN([Admin])
  OFFICER([Sports Officer])
  COACH([Coach])
  STUDENT([Student])
  MAINT([Maintenance Staff])

  ADMIN -- "approves coaches, manages users, roles, sports, settings" --> COACH
  ADMIN -- "manages accounts and roles" --> STUDENT
  ADMIN -- "creates accounts" --> OFFICER
  ADMIN -- "creates accounts" --> MAINT

  COACH -- "creates team, announces trials" --> TEAM[(Team)]
  STUDENT -- "applies to trials, accepts invitation" --> TEAM
  COACH -- "selects players, sends invitations" --> STUDENT

  STUDENT -- "requests equipment, books facilities" --> RES[(Equipment and facilities)]
  COACH -- "requests team equipment, books for team" --> RES
  OFFICER -- "manages inventory, issues and receives items, blocks facilities, fines" --> RES

  STUDENT -- "reports damage" --> MREQ[(Maintenance request)]
  COACH -- "reports damage" --> MREQ
  OFFICER -- "assigns, closes, inspects returns" --> MREQ
  MAINT -- "claims and repairs" --> MREQ

  STUDENT -- "feedback" --> OFFICER
  COACH -- "feedback" --> OFFICER
  OFFICER -- "responds to feedback" --> STUDENT
```

## 2. Permission matrix

The live matrix is stored in `role_permissions` and can be edited by the Admin (`PUT /api/roles/:id/permissions`).
These are the default permissions from `db/migrations/002_reference_data.sql`.

| Module | Student | Coach | Sports Officer | Maintenance | Admin |
|---|:-:|:-:|:-:|:-:|:-:|
| Log in, own profile, inbox, dashboard | ✔ | ✔ | ✔ | ✔ | ✔ |
| View equipment and facilities | ✔ | ✔ | ✔ | ✔ | ✔ |
| Request equipment | ✔ | ✔ (for own team) | | | |
| Manage inventory, issue and return, fines | | | ✔ | | ✔ |
| Book facilities, cancel own | ✔ | ✔ (for own team) | | | |
| Manage facilities, blocks, all bookings, no-shows | | | ✔ | | ✔ |
| Create teams, run trials, select players | | ✔ (own teams) | | | |
| Apply to trials, answer invitations | ✔ | | | | |
| View all teams, reassign teams | | | | | ✔ |
| Report damage | ✔ | ✔ | ✔ | | |
| Repair work (claim, update status) | | | | ✔ (assigned) | |
| Assign and close maintenance | | | ✔ | | ✔ |
| Submit feedback | ✔ | ✔ | ✔ | ✔ | |
| View all feedback, respond | | | ✔ | | ✔ |
| Send notifications | | Students, own team, own applicants | Anyone | | Anyone |
| Reports | | | ✔ | | ✔ |
| Users, roles, sports, settings, audit log | | | | | ✔ |

## 3. System architecture

```mermaid
flowchart TB
  APP["Flutter app (future)"] -- "HTTPS, JSON, Bearer JWT" --> EXP

  subgraph API["Node.js / Express API process"]
    direction TB
    EXP["app.js: helmet, CORS, JSON body limit, request log"]
    RL["rateLimit: login and registration"]
    AUTH["authenticate: verify JWT, load user, role and permissions from DB, check session"]
    PERM["authorize: permission check"]
    VAL["validate: zod schemas, unknown fields rejected"]
    CTRL["controllers: HTTP in and out only"]
    SVC["services: business rules, transactions, locking"]
    REPO["repositories: parameterised SQL"]
    NOTIF["notification service"]
    AUD["audit service"]
    HK["housekeeping: expiry, deadlines, overdue"]
    JOBS["node-cron jobs"]
    PUSH["push provider interface (no-op now; FCM later)"]
    ERR["errorHandler: uniform JSON errors"]

    EXP --> RL --> AUTH --> PERM --> VAL --> CTRL --> SVC --> REPO
    SVC --> NOTIF
    SVC --> AUD
    SVC --> HK
    JOBS --> HK
    JOBS --> PUSH
    NOTIF -.-> PUSH
    CTRL -.-> ERR
  end

  REPO --> PG[("PostgreSQL: constraints, exclusion constraint, row locks, advisory locks")]
  NOTIF --> PG
  AUD --> PG
  HK --> PG
```

## 4. Request flow: booking a facility

```mermaid
sequenceDiagram
  autonumber
  actor S as Student (Flutter)
  participant R as POST /api/bookings
  participant A as authenticate + authorize
  participant V as validate
  participant B as bookingService
  participant DB as PostgreSQL

  S->>R: {facility_id, date, start_time, end_time}
  R->>A: Bearer token
  A->>DB: load user, status, permissions, session
  A-->>R: req.user (needs booking.create)
  R->>V: zod schema
  V-->>B: validated input
  B->>DB: BEGIN
  B->>B: grid, opening hours, max length, advance window
  B->>DB: SELECT facility FOR SHARE
  B->>DB: active block in that window? booking ban?
  B->>DB: advisory lock on user, check one booking per facility per day
  B->>DB: INSERT booking (status CONFIRMED)
  alt slot already taken
    DB-->>B: exclusion constraint violation
    B-->>S: 409 SLOT_UNAVAILABLE with the conflicting times
  else slot free
    B->>DB: INSERT notification, INSERT audit_log
    B->>DB: COMMIT
    B-->>S: 201 booking confirmed
  end
```

## 5. Team formation

```mermaid
flowchart TD
  A["Coach creates team<br/>(sport must be approved for coach)"] --> B["Coach announces trials<br/>venue, date, time, deadline, eligibility"]
  B -->|publish| C["Event OPEN<br/>eligible students notified"]
  C --> D{"Student eligible?<br/>gender, year, not already member"}
  D -- no --> D1["422 NOT_ELIGIBLE"]
  D -- yes --> E["Application APPLIED<br/>(one per student per event)"]
  E -->|"withdraw while OPEN"| E2["WITHDRAWN (may re-apply)"]
  C -->|"deadline passes or coach closes"| F["Event CLOSED<br/>coach notified of applicant count"]
  F --> G{"Coach decision"}
  G -- SELECT --> H["Application SELECTED<br/>team invitation sent (3 days)"]
  G -- REJECT --> I["Application REJECTED<br/>student notified"]
  H --> J{"Student response"}
  J -- ACCEPT --> K["Team membership ACTIVE<br/>(capacity checked under lock)"]
  J -- DECLINE --> L["Invitation DECLINED, coach notified"]
  J -- "no answer" --> M["Invitation EXPIRED"]
  F -->|"coach finalizes"| N["Event FINALIZED<br/>undecided applicants rejected"]
```

```mermaid
stateDiagram-v2
  direction LR
  [*] --> DRAFT
  [*] --> OPEN : publish on create
  DRAFT --> OPEN : OPEN
  OPEN --> CLOSED : CLOSE or deadline
  CLOSED --> FINALIZED : FINALIZE
  DRAFT --> CANCELLED
  OPEN --> CANCELLED
  CLOSED --> CANCELLED
  FINALIZED --> [*]
  CANCELLED --> [*]
```

## 6. Equipment lifecycle

```mermaid
stateDiagram-v2
  direction LR
  state "Request" as R {
    [*] --> ACCEPTED : units in store
    [*] --> WAITLISTED : out of stock
    WAITLISTED --> ACCEPTED : (issuable once stock returns)
    ACCEPTED --> ISSUED : officer issues
    WAITLISTED --> ISSUED : officer issues when stock back
    ACCEPTED --> CANCELLED : requester cancels
    ACCEPTED --> EXPIRED : not issued in 3 days
    WAITLISTED --> EXPIRED : not issued in 3 days
  }
  state "Issue" as I {
    [*] --> ACTIVE : due next day 18:00
    ACTIVE --> PARTIALLY_RETURNED
    ACTIVE --> OVERDUE : past due
    PARTIALLY_RETURNED --> OVERDUE : past due
    ACTIVE --> RETURNED
    PARTIALLY_RETURNED --> RETURNED
    OVERDUE --> RETURNED
    OVERDUE --> LOST : 7 days overdue
  }
  R --> I : ISSUED
```

```mermaid
flowchart LR
  STORE["available<br/>(in store)"] -- "issue" --> OUT["issued"]
  OUT -- "return GOOD" --> STORE
  OUT -- "return DAMAGED + fine" --> MAINT["maintenance"]
  OUT -- "return DESTROYED + fine<br/>or LOST + fine" --> GONE["written off<br/>(total reduced)"]
  STORE -- "damage report" --> MAINT
  MAINT -- "officer accepts REPAIRED" --> STORE
  MAINT -- "officer accepts IRREPARABLE" --> GONE
  NEW["purchase"] -- "stock adjustment" --> STORE
  STORE -- "write-off / correction" --> GONE
```

The counters always satisfy `total = available + issued + maintenance` (enforced by a CHECK constraint).

## 7. Facility booking

```mermaid
flowchart TD
  A["POST /bookings"] --> B{"Slot valid?<br/>30-min grid, 06:00–21:00,<br/>max 2h student / 3h coach,<br/>within 14 / 30 days, in the future"}
  B -- no --> B1["400 INVALID_SLOT"]
  B -- yes --> C{"Facility active<br/>and not blocked?"}
  C -- no --> C1["422 FACILITY_INACTIVE / FACILITY_BLOCKED"]
  C -- yes --> D{"User banned for no-shows?"}
  D -- yes --> D1["422 BOOKING_BANNED"]
  D -- no --> E{"Student: already booked this facility today?<br/>Coach: owns the team?"}
  E -- fails --> E1["422 DAILY_LIMIT / 403 NOT_YOUR_TEAM"]
  E -- ok --> F{"Insert CONFIRMED<br/>(exclusion constraint)"}
  F -- overlap --> F1["409 SLOT_UNAVAILABLE"]
  F -- ok --> G["201 Confirmed + notification"]
```

```mermaid
stateDiagram-v2
  direction LR
  [*] --> CONFIRMED
  CONFIRMED --> CANCELLED : owner (≥ 1h before) or officer
  CONFIRMED --> CANCELLED_BY_BLOCK : officer blocks facility / closes it
  CONFIRMED --> NO_SHOW : officer, ≥ 15 min after start
  CONFIRMED --> COMPLETED : 1 day after end (job)
  NO_SHOW --> [*] : 3 in 30 days, 7-day ban
```

## 8. Maintenance

```mermaid
stateDiagram-v2
  direction LR
  [*] --> REPORTED : damage report or damaged return
  REPORTED --> ASSIGNED : officer assigns / staff claims
  ASSIGNED --> IN_PROGRESS : assigned staff
  IN_PROGRESS --> REPAIRED : assigned staff (remarks)
  IN_PROGRESS --> IRREPARABLE : assigned staff (remarks)
  REPAIRED --> IN_PROGRESS : officer reopens
  IRREPARABLE --> IN_PROGRESS : officer reopens
  REPAIRED --> CLOSED : officer accepts, units back in store
  IRREPARABLE --> CLOSED : officer accepts, units written off
  CLOSED --> [*]
```

Every transition is stored in `maintenance_history`.

## 9. Background jobs

```mermaid
flowchart LR
  CRON["node-cron (Asia/Kolkata)"] --> J1["every 10 min: expire equipment requests"]
  CRON --> J2["every 10 min: expire team invitations"]
  CRON --> J3["every 5 min: close auditions past deadline"]
  CRON --> J4["every 15 min: mark overdue equipment"]
  CRON --> J5["daily 09:00: overdue reminders"]
  CRON --> J6["hourly: complete past bookings"]
  CRON --> J7["every minute: dispatch push"]
  J1 & J2 & J3 & J4 & J5 --> N["in-app notifications"]
  API["API reads and writes"] -->|"same housekeeping functions"| J1 & J2 & J3 & J4
```
