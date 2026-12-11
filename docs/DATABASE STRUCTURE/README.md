# Database structure

> **Snapshot:** [`coe-nnect-database-structure.sql`](coe-nnect-database-structure.sql) — generated 13 November 2026 from the hosted Supabase PostgreSQL database. It contains the public schema only: tables, enum types, functions, triggers, indexes, RLS policies, and grants. It contains no row data.

**Snapshot at a glance:** 37 tables · 73 foreign keys · 9 enum types · 73 explicit indexes · 51 RLS policies · 14 functions · 13 triggers. Row-level security is enabled on all 37 tables in the snapshot.

The tracked migration set defines **41 tables** and **9 enum types**. The three IDP integration tables (`idp_processed_event`, `idp_outbox`, `idp_change_request`) are documented in [section 8](#8-idp-integration-state) and are created by their migrations; they were not yet present in the hosted database when this snapshot was generated. The snapshot does include `public.user_recovery` and the elective category/year/semester columns.

CoE-NNECT uses PostgreSQL (Supabase) as its system of record. The NestJS API accesses it through TypeORM; the frontend uses Supabase Auth and Realtime. This page is the visual reference for the schema. The SQL snapshot remains the authoritative DDL.

![Database domain overview](database-overview.svg)

> The diagrams below are split by domain. Shared entities appear as key-only stubs after the first diagram; their full columns are in the core diagram.

## Domain map

```mermaid
flowchart LR
    subgraph identity["Identity and organization"]
        direction TB
        users[users]
        department[department]
        faculty[faculty]
        designation[designation]
    end

    subgraph catalog["Academic catalog"]
        direction TB
        program[program]
        subject[subject]
        prospectus[prospectus]
        section[section]
        term[term]
    end

    subgraph requests["Faculty constraints and requests"]
        direction TB
        faculty_preference[faculty_preference]
        faculty_unavailability[faculty_unavailability]
        faculty_commitment[faculty_commitment]
        faculty_qualification[faculty_qualification]
        subject_restriction[subject_restriction]
        faculty_request[faculty_request]
        cross_department_request[cross_department_request]
    end

    subgraph scheduling["Scheduling and rooms"]
        direction TB
        schedule[schedule]
        schedule_unscheduled[schedule_unscheduled]
        schedule_version[schedule_version]
        time_slot[time_slot]
        scheduling_setting[scheduling_setting]
        auto_generate_lock[auto_generate_lock]
        room[room]
        room_preference[room_preference]
        minor_subject_schedule[minor_subject_schedule]
    end

    subgraph collaboration["Collaboration, notifications, and audit"]
        direction TB
        conversation[conversation]
        conversation_member[conversation_member]
        message[message]
        notification[notification]
        user_notification_setting[user_notification_setting]
        audit_trail[audit_trail]
        user_presence[user_presence]
    end

    subgraph pdf["Prospectus import"]
        direction TB
        prospectus_pdf[prospectus_pdf]
        prospectus_pdf_table[prospectus_pdf_table]
    end

    subgraph platform["Platform status and auth state"]
        direction TB
        system_status[system_status]
        cap_nonce[cap_nonce]
        cap_token[cap_token]
    end

    subgraph integration["IDP integration state"]
        direction TB
        idp_processed_event[idp_processed_event]
        idp_outbox[idp_outbox]
        idp_change_request[idp_change_request]
    end

    identity --> catalog
    identity --> requests
    catalog --> scheduling
    requests --> scheduling
    catalog --> pdf
    scheduling --> collaboration
    identity --> platform
    identity --> integration
```

## 1. Identity, organization, and academic catalog

`users` maps Supabase Auth identities to application profiles. Departments own programs, subjects, and faculty. Programs and subjects meet in `prospectus`; sections belong to programs; terms provide the time axis used later by scheduling.

```mermaid
erDiagram
    DEPARTMENT |o--o{ FACULTY : "employs"
    DEPARTMENT ||--o{ PROGRAM : "offers"
    DEPARTMENT ||--o{ SUBJECT : "owns"
    DEPARTMENT |o--o{ USERS : "scopes"
    DESIGNATION |o--o{ FACULTY : "classifies"
    FACULTY |o--o| USERS : "has account"
    PROGRAM ||--o{ PROSPECTUS : "curriculum"
    SUBJECT ||--o{ PROSPECTUS : "included in"
    PROGRAM |o--o{ SECTION : "has"

    DEPARTMENT {
        bigint dept_id PK
        text dept_code UK
        text dept_name
        text description
        boolean is_active
    }
    DESIGNATION {
        bigint designation_id PK
        text designation_name UK
        numeric release_hours
    }
    FACULTY {
        bigint faculty_id PK
        text wmsu_id UK
        text employee_id UK
        text first_name
        text last_name
        text email UK
        text contact
        bigint dept_id FK
        bigint designation_id FK
        faculty_class classification
        numeric required_hours
        sync_status sync_status
        timestamptz last_synced_at
        boolean is_active
    }
    PROGRAM {
        bigint program_id PK
        text program_code UK
        text program_name
        bigint dept_id FK
        boolean is_active
    }
    SUBJECT {
        bigint subject_id PK
        text subject_code UK
        text title
        numeric total_units
        numeric lecture_units
        numeric lab_units
        room_type required_room_type
        bigint dept_id FK
        boolean is_active
        text source_dept
        boolean is_minor
        boolean is_placeholder
        boolean is_elective
        text units_mode
    }
    PROSPECTUS {
        bigint prospectus_id PK
        bigint program_id FK
        bigint subject_id FK
        smallint year_level
        semester_type semester
        boolean is_active
        smallint lecture_sessions_per_week
        smallint lecture_minutes_per_session
        smallint lab_sessions_per_week
        smallint lab_minutes_per_session
        text slot_label
        boolean deactivated_by_subject
    }
    SECTION {
        bigint section_id PK
        text section_code UK
        bigint program_id FK
        smallint year_level
        integer student_count
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    TERM {
        bigint term_id PK
        text term_name
        text school_year
        date start_date
        date end_date
        boolean is_active
        semester_type semester
    }
    USERS {
        uuid user_id PK
        text username UK
        text email UK
        text employee_id
        text wmsu_id
        user_role role
        bigint dept_id FK
        boolean is_active
        bigint faculty_id FK
        timestamptz created_at
        timestamptz updated_at
    }
```

Key constraints:

- `prospectus` is unique on `(program_id, subject_id, year_level, semester)`.
- `users.user_id` mirrors `auth.users.id`; the `on_auth_user_created` trigger creates the profile row.
- `users.faculty_id` is unique, so one faculty record can be linked to at most one application account.
- `faculty.email`, `faculty.employee_id`, `faculty.wmsu_id`, `program.program_code`, `subject.subject_code`, `section.section_code`, and `department.dept_code` are unique where present.
- `subject.is_placeholder` marks deterministic placeholder codes created by the elective importer. `subject.is_elective` marks elective catalog entries, and `subject.units_mode` is `lec_lab` or `total_only`. Total-only mode is allowed only for electives and requires lecture and lab units to be zero.
- `prospectus.slot_label` preserves the human-readable slot from the PDF. `prospectus.deactivated_by_subject` distinguishes rows deactivated by the subject cascade from rows a user deactivated by hand.

## 2. Faculty constraints, qualifications, and requests

These tables describe what faculty can teach, when they are unavailable, and how departments request faculty or subjects across department boundaries. `faculty_request` is the typed request/approval workflow; `cross_department_request` is a second request shape that adds a specific `timeslot_id` and uses a free-text status.

```mermaid
erDiagram
    FACULTY ||--o{ FACULTY_PREFERENCE : "prefers"
    FACULTY ||--o{ FACULTY_UNAVAILABILITY : "unavailable"
    TERM |o--o{ FACULTY_UNAVAILABILITY : "applies to"
    FACULTY ||--o{ FACULTY_COMMITMENT : "committed"
    TERM |o--o{ FACULTY_COMMITMENT : "applies to"
    FACULTY ||--o{ FACULTY_QUALIFICATION : "qualified for"
    SUBJECT ||--o{ FACULTY_QUALIFICATION : "requires"
    SUBJECT ||--o{ SUBJECT_RESTRICTION : "subject A"
    SUBJECT ||--o{ SUBJECT_RESTRICTION : "subject B"
    TERM |o--o{ SUBJECT_RESTRICTION : "applies to"
    DEPARTMENT ||--o{ FACULTY_REQUEST : "requesting dept"
    DEPARTMENT ||--o{ FACULTY_REQUEST : "target dept"
    FACULTY |o--o{ FACULTY_REQUEST : "requested faculty"
    SUBJECT ||--o{ FACULTY_REQUEST : "requested subject"
    TERM ||--o{ FACULTY_REQUEST : "term"
    USERS |o--o{ FACULTY_REQUEST : "created by"
    USERS |o--o{ FACULTY_REQUEST : "responded by"
    DEPARTMENT ||--o{ CROSS_DEPARTMENT_REQUEST : "requesting dept"
    DEPARTMENT ||--o{ CROSS_DEPARTMENT_REQUEST : "target dept"
    FACULTY |o--o{ CROSS_DEPARTMENT_REQUEST : "faculty"
    SUBJECT |o--o{ CROSS_DEPARTMENT_REQUEST : "subject"
    TERM |o--o{ CROSS_DEPARTMENT_REQUEST : "term"
    TIME_SLOT |o--o{ CROSS_DEPARTMENT_REQUEST : "timeslot"
    USERS |o--o{ CROSS_DEPARTMENT_REQUEST : "requested by"
    USERS |o--o{ CROSS_DEPARTMENT_REQUEST : "approved by"

    FACULTY {
        bigint faculty_id PK
    }
    SUBJECT {
        bigint subject_id PK
    }
    TERM {
        bigint term_id PK
    }
    DEPARTMENT {
        bigint dept_id PK
    }
    USERS {
        uuid user_id PK
    }
    TIME_SLOT {
        bigint timeslot_id PK
    }
    FACULTY_PREFERENCE {
        bigint preference_id PK
        bigint faculty_id FK
        day_of_week preferred_day
        time preferred_start_time
        time preferred_end_time
    }
    FACULTY_UNAVAILABILITY {
        bigint unavailability_id PK
        bigint faculty_id FK
        bigint term_id FK
        text day_of_week
        time start_time
        time end_time
        text reason
        text source
        text external_id
        timestamptz synced_at
        timestamptz created_at
    }
    FACULTY_COMMITMENT {
        bigint commitment_id PK
        bigint faculty_id FK
        bigint term_id FK
        day_of_week day_of_week
        time start_time
        time end_time
        text title
        text source_system
        text external_id
        timestamptz last_synced_at
    }
    FACULTY_QUALIFICATION {
        bigint qual_id PK
        bigint faculty_id FK
        bigint subject_id FK
        text source_system
    }
    SUBJECT_RESTRICTION {
        bigint restriction_id PK
        bigint subject_id_1 FK
        bigint subject_id_2 FK
        bigint term_id FK
        text warning_message
        boolean is_active
        uuid created_by FK
        timestamptz created_at
    }
    FACULTY_REQUEST {
        bigint request_id PK
        bigint requesting_dept_id FK
        bigint target_dept_id FK
        bigint faculty_id FK
        bigint subject_id FK
        bigint term_id FK
        text reason
        faculty_request_status status
        uuid created_by FK
        timestamptz created_at
        uuid responded_by FK
        timestamptz responded_at
        text response_remarks
        timestamptz updated_at
    }
    CROSS_DEPARTMENT_REQUEST {
        uuid request_id PK
        bigint requesting_dept_id FK
        bigint target_dept_id FK
        bigint faculty_id FK
        bigint subject_id FK
        bigint term_id FK
        bigint timeslot_id FK
        text reason
        varchar status
        uuid requested_by FK
        uuid approved_by FK
        timestamptz resolved_at
        text remarks
        timestamptz created_at
    }
```

Key constraints and behavior:

- `faculty_qualification` is unique on `(faculty_id, subject_id)`.
- `faculty_commitment` is unique on `(source_system, external_id)`.
- `faculty_unavailability` has a partial unique index on `(faculty_id, external_id)` when `external_id` is present.
- `faculty_request` enforces `requesting_dept_id <> target_dept_id` and uses `faculty_request_status`: `pending`, `approved`, `rejected`, `cancelled`.
- `subject_restriction` enforces `subject_id_1 <> subject_id_2`.
- `faculty_unavailability.source` is `local` or `idp`; `faculty_commitment` is the fixed external commitment feed.
- `faculty.sync_status` is `pending`, `synced`, or `failed`; `last_synced_at` records the last successful IDP apply. Local edits to IDP-owned identity fields set `pending`. See the [IDP integration guide](../integrations/idp.md).
- `faculty_qualification.source_system` is `IDP` for rows received from IDP and `NULL` for local rows.
- `faculty_unavailability.external_id` is the IDP idempotency key for `source='idp'` rows.
- `cross_department_request.status` is free text with a default of `pending`, not the `faculty_request_status` enum.

## 3. Scheduling core

`schedule` is the operational timetable row. It keeps normalized foreign keys for term, subject, faculty, room, timeslot, and section, but also stores snapshot fields (`section`, `day_of_week`, `start_time`, `end_time`, external faculty/room names) so imported or historical rows remain readable if referenced data changes. `schedule_version` stores JSON snapshots of generated timetable versions. `schedule_unscheduled` records sessions that the solver could not place. `auto_generate_lock` serializes generator runs per term.

```mermaid
erDiagram
    TERM ||--o{ SCHEDULE : "term"
    SUBJECT ||--o{ SCHEDULE : "subject"
    FACULTY |o--o{ SCHEDULE : "faculty"
    ROOM |o--o{ SCHEDULE : "room"
    TIME_SLOT |o--o{ SCHEDULE : "timeslot"
    SECTION |o--o{ SCHEDULE : "section"
    DEPARTMENT |o--o{ SCHEDULE : "owner dept"
    FACULTY_REQUEST |o--o{ SCHEDULE : "pending request"
    USERS |o--o{ SCHEDULE : "flagged by"
    TERM ||--o{ SCHEDULE_UNSCHEDULED : "term"
    SUBJECT ||--o{ SCHEDULE_UNSCHEDULED : "subject"
    SECTION |o--o{ SCHEDULE_UNSCHEDULED : "section"
    TERM ||--o{ SCHEDULE_VERSION : "term"
    FACULTY |o--o{ SCHEDULE_VERSION : "faculty"
    USERS |o--o{ SCHEDULE_VERSION : "finalized by"
    TERM ||--o| AUTO_GENERATE_LOCK : "one lock per term"
    USERS |o--o{ AUTO_GENERATE_LOCK : "acquired by"

    TERM {
        bigint term_id PK
    }
    SUBJECT {
        bigint subject_id PK
    }
    FACULTY {
        bigint faculty_id PK
    }
    ROOM {
        bigint room_id PK
    }
    SECTION {
        bigint section_id PK
    }
    DEPARTMENT {
        bigint dept_id PK
    }
    FACULTY_REQUEST {
        bigint request_id PK
    }
    USERS {
        uuid user_id PK
    }
    TIME_SLOT {
        bigint timeslot_id PK
        day_of_week day_of_week
        time start_time
        time end_time
        interval duration
    }
    SCHEDULE {
        bigint schedule_id PK
        bigint term_id FK
        bigint subject_id FK
        bigint faculty_id FK
        bigint room_id FK
        bigint timeslot_id FK
        text section
        load_type load_type
        schedule_status status
        boolean is_finalized
        timestamptz created_at
        timestamptz updated_at
        day_of_week day_of_week
        time start_time
        time end_time
        text remarks
        bigint section_id FK
        bigint twin_group_id
        bigint dept_id FK
        boolean flagged
        uuid flagged_by FK
        timestamptz flagged_at
        text flag_reason
        text external_faculty_name
        bigint pending_faculty_request_id FK
        bigint pending_faculty_dept_id FK
        text external_room_name
    }
    SCHEDULE_UNSCHEDULED {
        bigint unscheduled_id PK
        bigint term_id FK
        bigint section_id FK
        bigint subject_id FK
        varchar kind
        integer session_index
        text reason
        timestamptz created_at
    }
    SCHEDULE_VERSION {
        bigint version_id PK
        bigint term_id FK
        bigint faculty_id FK
        integer version_number
        jsonb snapshot
        timestamptz last_modified_at
        uuid finalized_by FK
    }
    SCHEDULING_SETTING {
        text setting_key PK
        jsonb value
        text description
        timestamptz updated_at
    }
    AUTO_GENERATE_LOCK {
        bigint term_id PK
        timestamptz acquired_at
        uuid acquired_by FK
        timestamptz expires_at
        text state
    }
```

Key constraints and behavior:

- `schedule.status` follows `draft`, `review`, `finalized`, `published`; the `trg_schedule_status_flow` trigger rejects transitions outside the allowed flow.
- The `trg_schedule_active_dept` trigger (`BEFORE INSERT OR UPDATE OF dept_id`) rejects writes whose `dept_id` points at a missing or deactivated department, so deactivated departments cannot accumulate timetable rows.
- `schedule.is_finalized` is a generated column: true for `finalized` and `published`.
- Partial unique indexes prevent the same faculty member or room from being booked twice in the same term/timeslot:
  - `(term_id, faculty_id, timeslot_id)` where both keys are present
  - `(term_id, room_id, timeslot_id)` where both keys are present
- `schedule_version` is unique on `(term_id, faculty_id, version_number)` and has a term-wide uniqueness rule when `faculty_id` is null.
- `auto_generate_lock.term_id` is both the primary key and a foreign key to `term`, so there is at most one lock row per term. `state` is `running` or `pending_confirm`.
- `scheduling_setting` is a key/value store for global scheduling configuration.
- `schedule` uses `section` (text) and `section_id` (FK) together; the text value is the historical/imported snapshot.

## 4. Rooms, preferences, and minor subjects

Rooms belong to a department and can be ranked by other departments through `room_preference`. A trigger prevents a department from creating a preference for a room it already owns. `minor_subject_schedule` is an auxiliary timetable for minor subjects; it stores `subject_code` as text rather than linking to `subject`.

```mermaid
erDiagram
    DEPARTMENT |o--o{ ROOM : "owns"
    ROOM ||--o{ ROOM_PREFERENCE : "preferred by"
    DEPARTMENT ||--o{ ROOM_PREFERENCE : "ranks"
    USERS |o--o{ ROOM_PREFERENCE : "created by"
    TERM ||--o{ MINOR_SUBJECT_SCHEDULE : "term"

    DEPARTMENT {
        bigint dept_id PK
    }
    USERS {
        uuid user_id PK
    }
    TERM {
        bigint term_id PK
    }
    ROOM {
        bigint room_id PK
        text room_number
        text building
        room_type room_type
        integer capacity
        bigint dept_id FK
        boolean is_active
    }
    ROOM_PREFERENCE {
        bigint preference_id PK
        bigint room_id FK
        bigint dept_id FK
        smallint priority
        uuid created_by FK
        timestamptz created_at
        timestamptz updated_at
    }
    MINOR_SUBJECT_SCHEDULE {
        bigint minor_id PK
        bigint term_id FK
        text subject_code
        text description
        text source_dept
        day_of_week day_of_week
        time start_time
        time end_time
    }
```

Key constraints:

- `room` is unique on `(building, room_number)`.
- `room_preference` is unique on `(room_id, dept_id)` and `priority` is constrained to 1–3.
- `room_preference` has a trigger that rejects preferences for rooms with an owning department; those rooms are exclusive to their department.
- `minor_subject_schedule` has no FK to `subject`; it is intentionally a separate imported/auxiliary record.

## 5. Collaboration, notifications, and audit

Chat is modelled as conversations with explicit membership. Notifications are per-user records with a polymorphic `entity_type`/`entity_id` reference and a JSON payload. Notification preferences are stored per user and trigger. `audit_trail` is an append-oriented event log keyed by the acting user.

```mermaid
erDiagram
    CONVERSATION ||--o{ CONVERSATION_MEMBER : "has"
    USERS ||--o{ CONVERSATION_MEMBER : "joins"
    CONVERSATION ||--o{ MESSAGE : "contains"
    USERS ||--o{ MESSAGE : "sends"
    USERS ||--o{ NOTIFICATION : "receives"
    USERS ||--o{ USER_NOTIFICATION_SETTING : "configures"
    USERS ||--o| USER_PRESENCE : "last seen"
    USERS |o--o{ AUDIT_TRAIL : "acts"

    USERS {
        uuid user_id PK
    }
    CONVERSATION {
        bigint conversation_id PK
        timestamptz created_at
    }
    CONVERSATION_MEMBER {
        bigint conversation_id PK
        uuid user_id PK
        timestamptz last_read_at
        timestamptz joined_at
    }
    MESSAGE {
        bigint message_id PK
        bigint conversation_id FK
        uuid sender_id FK
        text body
        timestamptz created_at
    }
    NOTIFICATION {
        bigint notification_id PK
        uuid recipient_id FK
        text trigger_key
        text category
        text title
        text body
        text entity_type
        text entity_id
        jsonb payload
        boolean is_read
        timestamptz read_at
        timestamptz created_at
    }
    USER_NOTIFICATION_SETTING {
        uuid user_id PK
        text trigger_key PK
        boolean enabled
        timestamptz updated_at
    }
    USER_PRESENCE {
        uuid user_id PK
        timestamptz last_seen_at
    }
    AUDIT_TRAIL {
        bigint audit_id PK
        uuid user_id FK
        timestamptz timestamp
        text action
        jsonb affected_data
        text source_system
    }
```

Key constraints and behavior:

- `conversation_member` uses the composite primary key `(conversation_id, user_id)`.
- `user_notification_setting` uses the composite primary key `(user_id, trigger_key)`.
- `message.body` is constrained to 1–2000 characters.
- `conversation` has no name or type column; a conversation is defined by its membership and messages.
- `notification` and `audit_trail` use polymorphic/JSON data rather than foreign keys to every possible target entity.
- `user_presence` is one row per user with `last_seen_at`. It is separate from `users` so a minute-level heartbeat never touches `users.updated_at` or user audit triggers. RLS is enabled with no client policies, and `anon`/`authenticated` have no grants; only the API's database connection reads or writes it.

## 6. Prospectus PDF import

Uploaded prospectus PDFs are stored in Supabase Storage; the database keeps the object path and page geometry. `prospectus_pdf_table` stores user-defined table regions and extracted JSON rows/columns.

```mermaid
erDiagram
    DEPARTMENT ||--o{ PROSPECTUS_PDF : "owns"
    USERS |o--o{ PROSPECTUS_PDF : "uploaded by"
    PROSPECTUS_PDF ||--o{ PROSPECTUS_PDF_TABLE : "contains"

    DEPARTMENT {
        bigint dept_id PK
    }
    USERS {
        uuid user_id PK
    }
    PROSPECTUS_PDF {
        bigint pdf_id PK
        bigint department_id FK
        text original_filename
        text storage_path
        text storage_bucket
        bigint file_size_bytes
        integer page_count
        numeric page_width_pt
        numeric page_height_pt
        text notes
        uuid uploaded_by FK
        timestamptz uploaded_at
        timestamptz updated_at
        timestamptz deleted_at
    }
    PROSPECTUS_PDF_TABLE {
        bigint table_id PK
        bigint pdf_id FK
        smallint year_level
        text semester
        text label
        integer region_page_index
        numeric region_x_start_pt
        numeric region_x_end_pt
        numeric region_y_start_pt
        numeric region_y_end_pt
        jsonb columns
        jsonb rows
        integer subject_count
        integer total_lec_units
        integer total_lab_units
        integer total_units
        timestamptz created_at
        timestamptz updated_at
        text table_kind
    }
```

Key constraints and behavior:

- `prospectus_pdf.storage_bucket` defaults to `prospectus-pdfs`; the bucket itself is created in Supabase Storage, not by the SQL snapshot.
- `prospectus_pdf.deleted_at` provides soft deletion. The repository uses `deleted_at IS NULL` for active PDF queries.
- `prospectus_pdf_table` has a partial unique index on `(pdf_id, year_level, semester)` where `table_kind = 'regular'`, so a PDF has one regular curriculum table per year/semester but may contain many elective tables. `table_kind` is `regular` or `elective`.
- `prospectus_pdf_table.columns` and `.rows` hold the parsed table structure as JSONB; the remaining numeric fields are copied totals for quick display.

## 7. Platform status

`system_status` holds the single system-wide banner (outage notices, maintenance
windows) rendered on the login page and in the app shell. It is a singleton:
the `status_id` check constraint pins the table to a single row.

```mermaid
erDiagram
    USERS |o--o| SYSTEM_STATUS : "updated by"

    USERS {
        uuid user_id PK
    }
    SYSTEM_STATUS {
        smallint status_id PK
        boolean enabled
        text severity
        text title
        text message
        timestamptz suppress_until
        uuid updated_by FK
        timestamptz updated_at
        boolean maintenance_mode
    }
```

Key constraints and behavior:

- `system_status.status_id` is constrained to `1`, so the table holds at most one banner row.
- `severity` is checked against `info`, `warning`, `critical`, `maintenance`.
- `chk_system_status_title_required` requires a non-empty `title` whenever `enabled` is true; `message` is optional.
- `updated_by` references `users(user_id)` with `ON DELETE SET NULL`, so the banner survives a deleted user.
- `trg_system_status_touch` refreshes `updated_at` on every update.
- `suppress_until` mutes the banner without deleting it; the API reports the banner as disabled while `suppress_until` is in the future.
- `maintenance_mode` is a separate access gate. When true, only the hidden administrator may sign in or call the API; everyone else sees the maintenance page and receives `503`. A banner can be shown without locking the app, and the lock can be enabled without displaying the banner.
- RLS exposes the row as read-only to `anon` and `authenticated`. Writes are administrator-only and go through the NestJS `PATCH /v1/system-status` endpoint, which also writes an `audit_trail` entry.

## 8. IDP integration state

Three narrow tables back the CoE-NNECT ↔ IDP connection. They hold integration
plumbing only, never credentials. All are written by the NestJS API through
`DATABASE_URL`; direct Supabase clients have no access.

```mermaid
erDiagram
    FACULTY |o--o{ IDP_PROCESSED_EVENT : "referenced by"
    FACULTY |o--o{ IDP_CHANGE_REQUEST : "referenced by"
    USERS |o--o{ IDP_CHANGE_REQUEST : "acknowledged by"
    IDP_OUTBOX {
        bigint outbox_id PK
        text kind
        text idempotency_key
        jsonb payload
        timestamptz created_at
    }
    IDP_PROCESSED_EVENT {
        text event_id PK
        text body_hash
        text event_type
        bigint faculty_id FK
        timestamptz processed_at
    }
    IDP_CHANGE_REQUEST {
        text idp_request_id PK
        text body_hash
        text type
        bigint faculty_id FK
        text severity
        boolean requires_ack
        text status
        jsonb payload
        jsonb affected_dates
        timestamptz requested_at
        timestamptz received_at
        text ack_action
        text ack_notes
        uuid acknowledged_by FK
        timestamptz acknowledged_at
    }
```

Key constraints and behavior:

- `idp_processed_event.event_id` is the contract idempotency key. `body_hash`
  is the SHA-256 of the canonical JSON body, so the same key with a different
  body is rejected as `409 duplicate_key`.
- `idp_processed_event.faculty_id` references `faculty(faculty_id)` with
  `ON DELETE SET NULL`; the event record survives faculty deletion.
- `processed_at` has a supporting index for the 30-day nightly retention sweep.
- `idp_outbox` uses a unique `(kind, idempotency_key)` pair. Schedule items
  (`kind='schedule.published'`) are keyed by `coe_nnect_version_id` and
  refreshed in place on each approved publication; faculty-request items
  (`kind='faculty_request.status'`) are refreshed in place; change-request
  acks (`kind='change_request.ack'`) are written once.
- `(kind, created_at)` has a supporting index for the inclusive `since` poll.
- `idp_change_request.idp_request_id` is the contract idempotency key and the
  primary key. `body_hash` distinguishes a retry from a conflicting reuse of
  the same id. `faculty_id` and `acknowledged_by` reference `faculty` and
  `users` with `ON DELETE SET NULL`, so a review record survives either row's
  deletion.
- `idp_change_request.status` is checked against `pending`, `acknowledged`,
  and `rejected`; `ack_action` is `accepted`, `rejected`, or `modified` when
  present. The first decision wins, and a retry with the same decision is
  idempotent.

## 9. Cap authentication state

Cap challenges are signed JWTs, but redemption still needs server-side state so a solved challenge cannot be replayed. Two narrow tables hold that state. The NestJS API reads and writes them through `DATABASE_URL`; direct Supabase clients have no access.

```mermaid
erDiagram
    CAP_NONCE {
        text signature PK
        timestamptz expires_at
    }
    CAP_TOKEN {
        text token_key PK
        timestamptz expires_at
        timestamptz created_at
    }
```

Key constraints and behavior:

- `cap_nonce.signature` is the challenge signature and primary key. Inserting it makes redemption single-use; a duplicate signature is rejected.
- `cap_token.token_key` is the redeem lookup key. The login flow reads and deletes the row, so each solved challenge yields one login token.
- Both tables expire rows after 10 minutes, and `CapService` sweeps expired rows hourly. Both `expires_at` columns have supporting indexes.
- RLS is enabled with no client policies and no `anon`/`authenticated` grants.

## Table inventory

| Table                       | Primary key                  | Purpose                                                                        |
| --------------------------- | ---------------------------- | ------------------------------------------------------------------------------ |
| `audit_trail`               | `audit_id`                   | Append-oriented audit events with actor, action, JSON data, and source system. |
| `auto_generate_lock`        | `term_id`                    | One row per term used to serialize auto-generation runs.                       |
| `cap_nonce`                 | `signature`                  | Single-use Cap challenge redemption state.                                     |
| `cap_token`                 | `token_key`                  | Single-use Cap login token lookup and expiry.                                  |
| `conversation`              | `conversation_id`            | Chat thread header.                                                            |
| `conversation_member`       | `(conversation_id, user_id)` | Conversation membership and last-read marker.                                  |
| `cross_department_request`  | `request_id` (UUID)          | Cross-department request with a specific timeslot and free-text status.        |
| `department`                | `dept_id`                    | Academic department.                                                           |
| `designation`               | `designation_id`             | Faculty designation and release hours.                                         |
| `faculty`                   | `faculty_id`                 | Faculty profile, department, designation, and sync state.                      |
| `faculty_commitment`        | `commitment_id`              | Fixed external commitments that block availability.                            |
| `faculty_preference`        | `preference_id`              | Preferred teaching day and time window.                                        |
| `faculty_qualification`     | `qual_id`                    | Faculty-to-subject qualification mapping.                                      |
| `faculty_request`           | `request_id`                 | Typed cross-department faculty request and approval workflow.                  |
| `faculty_unavailability`    | `unavailability_id`          | Local or IDP-sourced unavailable time blocks.                                  |
| `idp_change_request`        | `idp_request_id`             | Inbound IDP change requests and their one reviewer acknowledgement.            |
| `idp_outbox`                | `outbox_id`                  | Outbound schedule, faculty-request, and ack payloads polled by IDP.            |
| `idp_processed_event`       | `event_id`                   | Durable inbound webhook idempotency with 30-day retention.                     |
| `message`                   | `message_id`                 | Chat message body and sender.                                                  |
| `minor_subject_schedule`    | `minor_id`                   | Auxiliary timetable for minor subjects.                                        |
| `notification`              | `notification_id`            | Per-user notification with read state and JSON payload.                        |
| `program`                   | `program_id`                 | Degree program offered by a department.                                        |
| `prospectus`                | `prospectus_id`              | Program/subject curriculum mapping with year, semester, and session durations. |
| `prospectus_pdf`            | `pdf_id`                     | Uploaded prospectus PDF metadata and storage pointer.                          |
| `prospectus_pdf_table`      | `table_id`                   | User-defined table region and parsed rows inside a PDF.                        |
| `room`                      | `room_id`                    | Room inventory and owning department.                                          |
| `room_preference`           | `preference_id`              | Department priority for a shared room.                                         |
| `schedule`                  | `schedule_id`                | Scheduled class/session row.                                                   |
| `schedule_unscheduled`      | `unscheduled_id`             | Sessions the generator could not place.                                        |
| `schedule_version`          | `version_id`                 | JSON snapshot of a generated schedule version.                                 |
| `scheduling_setting`        | `setting_key`                | Global scheduling configuration key/value.                                     |
| `section`                   | `section_id`                 | Student section/cohort within a program.                                       |
| `subject`                   | `subject_id`                 | Course catalog entry.                                                          |
| `subject_restriction`       | `restriction_id`             | Pairwise subject restriction with an optional term.                            |
| `system_status`             | `status_id`                  | Singleton row holding the system-wide status banner.                           |
| `term`                      | `term_id`                    | Academic term with school year, dates, and semester.                           |
| `term_draft_snapshot`       | `term_draft_snapshot_id`     | Named JSONB draft of draft/review timetable rows, scoped to term and department; backend-only access. |
| `time_slot`                 | `timeslot_id`                | Reusable day/start/end slot with generated duration.                           |
| `user_notification_setting` | `(user_id, trigger_key)`     | Per-user notification opt-in.                                                  |
| `user_presence`             | `user_id`                    | Persisted last-seen heartbeat for presence labels.                             |
| `users`                     | `user_id`                    | Application profile linked to a Supabase Auth user.                            |

## Enum types

| Enum                     | Values                                                                        |
| ------------------------ | ----------------------------------------------------------------------------- |
| `day_of_week`            | `Monday`, `Tuesday`, `Wednesday`, `Thursday`, `Friday`, `Saturday`, `Sunday`  |
| `faculty_class`          | `regular`, `part_time`, `visiting_lecturer`, `other`                          |
| `faculty_request_status` | `pending`, `approved`, `rejected`, `cancelled`                                |
| `load_type`              | `lecture`, `laboratory`, `other`                                              |
| `room_type`              | `lecture_room`, `laboratory`, `computer_lab`, `drafting_room`, `other`, `any` |
| `schedule_status`        | `draft`, `review`, `finalized`, `published`                                   |
| `semester_type`          | `1st`, `2nd`, `summer`                                                        |
| `sync_status`            | `pending`, `synced`, `failed`                                                 |
| `user_role`              | `administrator`, `college_dean`, `college_secretary`, `department_head`, `viewer` |

## Important database behavior

### Identity and auth

- `users.user_id` is the Supabase Auth user ID (UUID). The `on_auth_user_created` trigger inserts a matching `public.users` row from the auth metadata, defaulting unknown roles to `viewer`.
- Login requires a solved Cap challenge. `cap_nonce` makes redemption single-use, `cap_token` stores the redeem lookup key until it is consumed, and both rows expire after 10 minutes.
- The API verifies Supabase access tokens, then loads the application profile for role checks. The frontend also reads its own profile and uses Supabase Realtime for presence/chat; those direct anon-key requests are subject to RLS. Privileged writes go through the NestJS API.

### Row-level security

- RLS is enabled on every public table.
- There are 51 policies. They use `auth.uid()`, `public.current_user_role()`, and `public.current_user_dept()` for ownership and role checks.
- `system_status` is the one table with intentionally public read access: `system_status_public_read` (anon) and `system_status_authenticated_read` (authenticated) both allow `SELECT` for everyone, because the banner is shown before sign-in. No write policy exists, so direct writes are impossible even for authenticated users.
- `REVOKE USAGE ON SCHEMA public FROM PUBLIC` keeps the schema reachable only through the `anon`, `authenticated`, and `service_role` roles.
- `cap_nonce`, `cap_token`, `user_presence`, `idp_processed_event`, `idp_outbox`, and `idp_change_request` enable RLS with no client policies and no `anon`/`authenticated` grants. They are API-internal tables.
- The backend connects through the trusted PostgreSQL role and applies application-level guards. RLS is the boundary for direct Supabase client access.

### Generated and derived values

- `schedule.is_finalized` is generated from `schedule.status`.
- `time_slot.duration` is generated from `end_time - start_time`.
- `updated_at` columns are maintained by `set_updated_at()`, `touch_updated_at()`, or `tg_system_status_touch()` triggers where present.

### Schedule integrity

- The schedule status trigger allows:
  - `draft → review`
  - `review → draft`
  - `review → finalized`
  - `finalized → review`
  - `finalized → published`
  - `published → finalized`
  - `draft → finalized`
  - `finalized → draft`
- Other status transitions are rejected.
- Partial unique indexes enforce one faculty booking and one room booking per term/timeslot.
- `schedule` retains both normalized IDs and snapshot values for imported/historical rows.
- `trg_schedule_active_dept` rejects inserts and `dept_id` updates when the referenced department is deactivated or missing, mirroring the API-side department-active guards.

### JSONB fields

| Table                  | Columns                     |
| ---------------------- | --------------------------- |
| `audit_trail`          | `affected_data`             |
| `idp_change_request`   | `payload`, `affected_dates` |
| `idp_outbox`           | `payload`                   |
| `notification`         | `payload`                   |
| `prospectus_pdf_table` | `columns`, `rows`           |
| `schedule_version`     | `snapshot`                  |
| `scheduling_setting`   | `value`                     |

### Schema workflow

- TypeORM synchronization is disabled (`synchronize: false`).
- Schema changes are applied through the Supabase SQL workflow and captured in `coe-nnect-database-structure.sql`.
- The SQL file contains the public schema only; the `on_auth_user_created` trigger on `auth.users` is appended separately because a public-only `pg_dump` does not include it.
- The snapshot is regenerated from the live database with `scripts/dump-database-schema.ps1`, which reads `DATABASE_URL` from `apps/backend/.env` and writes this folder's SQL file. Schema-only dumps are used, so no row data is ever committed.
- The snapshot reflects the hosted database on its generation date. The tracked migrations remain authoritative for schema that has not yet been applied to that database; the IDP integration tables are the current example.
- When the schema changes, regenerate the snapshot and update the diagrams/counts on this page.
- Tracked migrations in `supabase/migrations/` mirror the same schema; every change to the live database also needs a migration file so `supabase db reset` reproduces it.
