-- =============================================================================================
-- 00000022_tables_scheduling.sql — scheduling schema tables (Category 0).
-- Sources: 20260724100000 (schedules, availability_rules, blackout_dates), 102000 (events),
--          103000 (call_settings, discovery_calls, call_attendance, call_audit),
--          coordination (event_attendees, event_reschedules, reschedule_proposals, proposal_votes,
--          event_history, event_attachments) — the tables Decision #71 recorded as deliberately
--          absent while the surface ran on per-process overlay Maps.
-- Ordered after finance/integrations/comms/projects (scheduling.events → integrations.user_connections,
-- projects.session_events, comms.project_channels; scheduling.discovery_calls → finance.escrows).
-- =============================================================================================

CREATE TABLE scheduling.schedules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    owner_type scheduling.owner_type NOT NULL,
    owner_id uuid NOT NULL,
    timezone text NOT NULL DEFAULT 'Europe/London',
    is_published boolean NOT NULL DEFAULT false,
    mask_external_events boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_schedule_owner UNIQUE (owner_type, owner_id)
);

CREATE TABLE scheduling.availability_rules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    schedule_id uuid NOT NULL REFERENCES scheduling.schedules (id) ON DELETE CASCADE,
    -- Availability is one layer (Decision #408): every band is working hours, and a call is booked
    -- inside them. 'call_window' rows predate the ruling; nothing reads them and no door writes one.
    kind scheduling.availability_kind NOT NULL DEFAULT 'working_hours',
    -- 0 = Sunday … 6 = Saturday (matches the Zod contract and JS `Date#getDay`).
    weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    start_minute integer NOT NULL CHECK (start_minute BETWEEN 0 AND 1440),
    end_minute integer NOT NULL CHECK (end_minute BETWEEN 0 AND 1440),
    label text,
    is_active boolean NOT NULL DEFAULT true,
    -- A paid call's price for a call that STARTS inside this band (Decision #408), mirrored from the
    -- default template's rule; NULL charges call_settings' fee. Bands that differ only in price touch
    -- rather than merge, so the gate reads touching bands as one span (fn_band_covers) and
    -- scheduling.fn_resolved_slot_fee reads the price of the band a call starts in.
    fee_amount_minor bigint CHECK (fee_amount_minor > 0),
    fee_currency char(3) CHECK (fee_currency ~ '^[A-Z]{3}$'),
    -- The colour of the template rule this band mirrors (a stored --swatch-* name, or a colour the
    -- owner picked as lower-case '#rrggbb', Decision #701; like recurrence_rules.color_token), so the
    -- owner's /calendar draws the band in the rule's colour; NULL is the default fill. Bands that
    -- differ only in colour touch rather than merge, as price does.
    color_token text CHECK (color_token ~ '^--[a-z][a-z0-9-]{0,58}$' OR color_token ~ '^#[0-9a-f]{6}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_availability_rule_span CHECK (end_minute > start_minute),
    CONSTRAINT ck_availability_rule_fee CHECK ((fee_amount_minor IS NULL) = (fee_currency IS NULL))
);

CREATE TABLE scheduling.blackout_dates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    schedule_id uuid NOT NULL REFERENCES scheduling.schedules (id) ON DELETE CASCADE,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    label text NOT NULL DEFAULT 'Unavailable',
    label_is_public boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_blackout_span CHECK (ends_at > starts_at)
);

-- A routine: a named group of a person's recurring entries (the gym, focused work, language study), so
-- a cadence reads as one thing on their agenda rather than as forty disconnected rows (Decision #389).
-- A private organising layer and nothing else. Its members are ordinary rows of scheduling.events, so
-- every reader of concrete rows stays correct with nothing expanded here, and nothing about a routine
-- leaves Projective: a member goes out to a provider, or into a file, as the plain event it is.
CREATE TABLE scheduling.routines (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    schedule_id uuid NOT NULL REFERENCES scheduling.schedules (id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
    -- The opaque, prefixed, permanent address (`rtn-…`, Decision #88), never derived from `name`, which
    -- the owner renames. Filled by security.fn_slug_guard('rtn') on insert and frozen on update
    -- (00001890). UNIQUE (slug) also makes it unique within a schedule.
    slug text NOT NULL,
    -- A CSS custom-property NAME (e.g. '--primary'), never a literal colour (root CLAUDE.md §3).
    color_token text DEFAULT '--primary' CHECK (color_token ~ '^--[a-z][a-z0-9-]{0,58}$'),
    -- False is archived: a routine is never deleted (root CLAUDE.md §5). Its entries stay on the
    -- calendar exactly as they are and simply stop being grouped.
    is_active boolean NOT NULL DEFAULT true,
    -- What an entry takes on joining, and follows while it agrees (scheduling.trg_routine_behavior).
    -- scheduling.events.availability_behavior is the fact every busy reader reads, never this. The same
    -- four values as that column (Decision #701).
    behavior text NOT NULL DEFAULT 'passive' CHECK (behavior IN ('disruptive', 'passive', 'tentative', 'out_of_office')),
    -- The cadence a new entry in this routine repeats on, as RFC 5545 with no `RRULE:` prefix. Only the
    -- shape is checked, as for events.recurrence_rule, and the database never expands it (Decision #217
    -- (d)): an entry's occurrences are laid down when it is created, as any series' are.
    recurrence_rule text DEFAULT NULL CHECK (char_length(recurrence_rule) <= 400 AND recurrence_rule ~ '^FREQ='),
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_routines_slug_shape CHECK (slug ~ '^rtn-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'),
    CONSTRAINT routines_slug_key UNIQUE (slug),
    -- What the events' composite FK lands on, so an entry can join a routine on its own schedule only.
    CONSTRAINT uq_routine_in_schedule UNIQUE (id, schedule_id)
);

CREATE TABLE scheduling.events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    -- Owner anchor: the schedule this entry belongs to (availability, busy, bookings).
    schedule_id uuid REFERENCES scheduling.schedules (id) ON DELETE CASCADE,
    -- Project anchor: the engagement this entry belongs to (deadlines, milestones, syncs).
    project_id uuid REFERENCES projects.projects (id) ON DELETE CASCADE,
    channel_id uuid REFERENCES comms.project_channels (id) ON DELETE SET NULL,
    kind scheduling.event_kind NOT NULL DEFAULT 'general',
    status scheduling.event_status,
    title text NOT NULL DEFAULT '',
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    all_day boolean NOT NULL DEFAULT false,
    is_masked boolean NOT NULL DEFAULT false,
    -- A CSS custom-property NAME (e.g. '--primary', or a swatch the host picked, '--swatch-teal'), or a
    -- colour of the host's own as lower-case '#rrggbb' (Decision #701, amending #408). The calendar
    -- paints a name through a probe and a hex as itself, so both shapes are checked here as well as in
    -- Zod (ck_event_accent). NULL takes the kind's colour.
    accent text,
    location text,
    -- The agenda: rich-text HTML its host writes for attendees to read, so it is stored only after
    -- `sanitizeRichText` (@projective/types/richtext) reduces it to the editor's own vocabulary, and
    -- rendered only through it again (Decision #72 (a)).
    description text,
    -- The online room (packages/types/scheduling/meeting.ts). Held on the occurrence rather than in
    -- a child table because an event has exactly one, and the adjacent homes cover only adjacent
    -- cases: projects.session_events carries a COHORT session's join URLs and
    -- scheduling.discovery_calls a CALL's, neither of which is a project stage sync or a standalone
    -- booking.
    --
    -- Deliberately NOT an FK to integrations.providers (slug), unlike discovery_calls.provider_slug.
    -- Five of the six members ARE provider slugs, but `custom` — the host supplying their own link,
    -- a room number, a dial-in bridge — has no catalogue row and never will, so an FK would make the
    -- one arrangement that needs no integration the one arrangement that cannot be recorded.
    meeting_provider text,
    -- Carried, not derived from the provider: for `custom` the host names the room themselves
    -- ("Studio, 2nd floor"), so there is nothing to look the label up from.
    meeting_provider_label text,
    meeting_url text,
    -- Free text on purpose: every provider words a passcode / PIN / meeting id differently, and
    -- normalising them would lose the wording the joiner is actually told to type.
    meeting_passcode text,
    meeting_details text,
    -- The room is still to be minted. A separate fact from a NULL url, which the privacy projection
    -- also produces when withholding the link from a non-party — "not arranged yet" and "you may not
    -- see it" read very differently to somebody trying to join.
    meeting_pending boolean NOT NULL DEFAULT false,
    meta text,
    attendee_count integer CHECK (attendee_count >= 0),
    capacity integer CHECK (capacity >= 0),
    href text,
    source_connection_id uuid REFERENCES integrations.user_connections (id) ON DELETE SET NULL,
    external_event_id text,
    -- The host's per-event opt-out from the outbound flow (Decision #383, ruling R3): false keeps this
    -- entry off every person's Projective calendar at their provider, and takes it off if it is there.
    external_sync boolean NOT NULL DEFAULT true,
    source_session_event_id uuid REFERENCES projects.session_events (id) ON DELETE CASCADE,
    -- RFC 5545 recurrence. A series is a MASTER row carrying `recurrence_rule` (its own starts_at is
    -- DTSTART, so it is the first occurrence) plus one ordinary row per later occurrence pointing back
    -- through `recurrence_parent_id`. Every reader of concrete rows (the conflict gate, free/busy,
    -- coordination) stays correct with no expansion here: the database never expands an RRULE
    -- (Decision #217 (d)), the scheduling service materialises occurrences. Only the shape is checked,
    -- as for recurrence_rules.rrule; ics-recurrence.ts (over rrule.ts) owns the meaning, COUNT
    -- included. fn_guard_event_recurrence (00001510) keeps a series on one anchor, one level deep.
    -- An edit to a series is written whole by scheduling.write_series (Decision #712).
    recurrence_rule text CHECK (char_length(recurrence_rule) <= 400 AND recurrence_rule ~ '^FREQ='),
    recurrence_parent_id uuid REFERENCES scheduling.events (id) ON DELETE CASCADE,
    -- A master's gaps (RFC 5545 EXDATE, Decision #712): the civil dates, in the schedule's zone, on
    -- which the series lays nothing because the occurrence there was detached to stand alone. A DATE
    -- rather than an instant, so a gap survives the series' time changing, and the planner
    -- (@projective/types series-edit.ts) moves it when the series' days move. A series never repeats
    -- twice in a day, so a date names one occurrence. An occurrence taken off on its own stays linked
    -- and archived, and is folded in here at the series' next edit. Only a master carries any.
    recurrence_exdates date[] NOT NULL DEFAULT '{}',
    -- The routine this entry is organised under (fk_event_routine below). A whole series moves together
    -- (scheduling.organise_event), and an entry read from a connected calendar can join one: nothing
    -- here reaches its provider, because trg_event_mirrors never watches a row with a connection.
    routine_id uuid DEFAULT NULL,
    -- Whether this entry holds its time against bookings (Decision #701: Busy · Available · Tentative ·
    -- Not working). `passive` (Available) gives it away: every busy reader (fn_has_conflicting_event,
    -- get_free_busy, fn_detect_event_clashes) skips the row, and its copy at a provider is written
    -- transparent. `disruptive` (Busy) and `out_of_office` (Not working, time off) hold it against
    -- everything. `tentative` is a hold against paid discovery calls and service bookings (the booking
    -- readers) but not against free meetings among people who already work together, so the owner's
    -- own clash check (fn_detect_event_clashes) skips it. A commitment somebody else relies on is
    -- `disruptive` for good (fn_guard_event_behavior). NOT NULL because a reader that met a NULL here
    -- could only guess.
    availability_behavior text NOT NULL DEFAULT 'disruptive' CHECK (availability_behavior IN ('disruptive', 'passive', 'tentative', 'out_of_office')),
    created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    -- Taken off the calendar by its host (Decision #328 (a)) — the row is never deleted (root
    -- CLAUDE.md §5). The same write sets `status = 'cancelled'`, which is what releases the time from
    -- free/busy and the booking gate; this column is what takes the entry off the agenda.
    archived_at timestamptz,
    -- `>=`, not `>`: a DEADLINE is a point in time and has no duration to record. The UI engine has
    -- always drawn `end === start` as a pin rather than as a box, precisely so a due date is not
    -- asserted to be a plausible half-hour meeting, and a `>` check here would refuse to persist the
    -- one shape that view exists to render. A milestone — a review that genuinely takes time — keeps
    -- its span; the two are different objects, not one object recorded two ways.
    CONSTRAINT ck_event_span CHECK (ends_at >= starts_at),
    CONSTRAINT ck_event_accent CHECK (accent ~ '^--[a-z][a-z0-9-]{0,58}$' OR accent ~ '^#[0-9a-f]{6}$'),
    CONSTRAINT ck_event_anchor CHECK (
        schedule_id IS NOT NULL
        OR project_id IS NOT NULL
    ),
    CONSTRAINT ck_event_meeting_provider CHECK (
        meeting_provider IS NULL
        OR meeting_provider IN (
            'google',
            'outlook',
            'zoom',
            'microsoft_teams',
            'discord',
            'custom'
        )
    ),
    -- A room cannot be both awaiting creation and already reachable. Without this the two columns
    -- can assert opposite things and every reader has to pick which one to believe.
    CONSTRAINT ck_event_meeting_pending CHECK (
        NOT meeting_pending
        OR meeting_url IS NULL
    ),
    -- The room is rendered as a join link to every party, and a schedule's manager writes this row
    -- directly: anything but an https address (a `javascript:` URL above all) is refused.
    CONSTRAINT ck_event_meeting_url_https CHECK (meeting_url ~ '^https://[^[:space:]]+$'),
    -- An occurrence belongs to a series and never heads one, and never names itself.
    CONSTRAINT ck_event_recurrence_shape CHECK (recurrence_parent_id IS NULL OR recurrence_rule IS NULL),
    CONSTRAINT ck_event_recurrence_not_self CHECK (recurrence_parent_id <> id),
    CONSTRAINT ck_event_recurrence_exdates CHECK (
        cardinality(recurrence_exdates) <= 500
        AND (recurrence_rule IS NOT NULL OR cardinality(recurrence_exdates) = 0)
    ),
    -- Composite so a routine on somebody else's schedule cannot be named, and the column list on SET NULL
    -- keeps schedule_id, which the row still needs. MATCH SIMPLE skips a NULL schedule_id, which is
    -- half of why ck_event_routine_anchor exists.
    CONSTRAINT fk_event_routine FOREIGN KEY (routine_id, schedule_id)
        REFERENCES scheduling.routines (id, schedule_id) ON DELETE SET NULL (routine_id),
    -- A routine is its owner's own organising, so an engagement's meeting never joins one.
    CONSTRAINT ck_event_routine_anchor CHECK (
        routine_id IS NULL
        OR (schedule_id IS NOT NULL AND project_id IS NULL)
    ),
    CONSTRAINT uq_event_external UNIQUE (source_connection_id, external_event_id)
);

-- ---------------------------------------------------------------------------------------------
-- Event coordination (packages/types/scheduling/coordination.ts).
--
-- scheduling.events positions an occurrence on a grid; the six tables below record the negotiation
-- around it — who is coming, how a time gets moved, what has happened to it, and what was attached.
--
-- Two vocabularies are enums and four are named CHECKs, on purpose. `role` and `response` describe a
-- person's STANDING on the roster and are filtered on from OUTSIDE this file — a policy asking "is
-- this user the host", a notifier asking "who accepted" — so they get a shared named type those
-- readers can switch on exhaustively. `mode`, `status`, `proposed_by_role` and the history `kind`
-- are read only by these tables and evolve with them, so a CHECK keeps a new member an in-place edit
-- of this file rather than a cross-file change to the enum catalogue.
--
-- Free text carries an explicit length CHECK wherever the Zod bound is tight and the value is
-- user-authored. The two layers agreeing is not cosmetic: a row written past the Zod bound stores
-- fine and then fails validation on the way back out, so an unbounded column turns one bad write
-- into a read that 500s for everyone who can see the event.
-- ---------------------------------------------------------------------------------------------

CREATE TABLE scheduling.event_attendees (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    event_id uuid NOT NULL REFERENCES scheduling.events (id) ON DELETE CASCADE,
    -- Nullable so an invitee with no platform account is still a seat, and ON DELETE SET NULL rather
    -- than CASCADE so tearing down a profile does not erase the fact that somebody was invited and
    -- answered (root CLAUDE.md §5 — nothing is hard-deleted).
    user_id uuid REFERENCES org.users_public (user_id) ON DELETE SET NULL,
    role scheduling.attendee_role NOT NULL DEFAULT 'participant',
    -- `pending` is a real answer, not the absence of one: to a host deciding whether a session is
    -- viable, "has not replied yet" and "said no" are different facts. Hence NOT NULL with a default
    -- rather than a nullable column standing in for the unanswered case.
    response scheduling.rsvp_response NOT NULL DEFAULT 'pending',
    responded_at timestamptz,
    note text CHECK (char_length(note) <= 280),
    -- The address of a seat held by somebody with no account, always lower case. "Required when user_id
    -- is null" is not a CHECK, because ON DELETE SET NULL above empties user_id on a profile teardown
    -- and a CHECK would refuse the teardown; `scheduling.invite_to_event` is where it holds. Withheld
    -- from client roles (00002520): every party reads this table, and only a host may read this column,
    -- through `scheduling.get_guest_addresses`. Cleared when the seat is claimed, and 30 days after the
    -- entry ends (`scheduling.fn_forget_guest_addresses`).
    email text CHECK (char_length(email) <= 320),
    -- The host withdrew this invitation (root CLAUDE.md §5: nothing is hard-deleted). An archived seat
    -- is no seat: it sees nothing and holds nothing, and inviting the person again restores the row.
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    -- SQL's UNIQUE ignores NULLs, which is exactly the behaviour wanted here: several external
    -- invitees may share one roster, while a registered user cannot hold two seats on the same event
    -- and therefore cannot vote twice through the back door.
    CONSTRAINT uq_event_attendee UNIQUE (event_id, user_id),
    -- Clearing an answer is itself a move, so returning to `pending` must clear the instant too —
    -- otherwise the roster reports the moment at which somebody did not answer. Only this direction
    -- is enforced: a host seated as `accepted` when the event was created never "responded".
    CONSTRAINT ck_attendee_pending_unanswered CHECK (
        response <> 'pending'::scheduling.rsvp_response
        OR responded_at IS NULL
    )
);

-- EventAttendeeSchema.isViewer is deliberately not a column. It is a fact about who is ASKING,
-- resolved per request at the service boundary; stored on the shared row it could only ever be true
-- for whoever wrote last.

-- ---------------------------------------------------------------------------------------------
-- Guests: a seat held by an address rather than an account (Decision #391).
--
-- A guest has no session, so they hear by mail and act through a link. Definer-only: RLS on, no
-- policy, no client grant. A host who could read or write these could answer for their own guests.
-- ---------------------------------------------------------------------------------------------

-- Every link mailed to a guest, one per email, so a link in use says which message it came from. Only
-- the SHA-256 is kept, like org.email_verification_tokens: the raw value lives in that email alone.
-- The code is this link's proof of the inbox for joining a call. It sits here, not on the seat, so
-- two emails do not share a counter.
CREATE TABLE scheduling.guest_links (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    attendee_id uuid NOT NULL REFERENCES scheduling.event_attendees (id) ON DELETE CASCADE,
    token_hash text NOT NULL,
    -- The host withdrew the seat or its person claimed it. Asked again, a guest gets a new link.
    revoked_at timestamptz,
    code_hash text,
    code_expires_at timestamptz,
    code_sent_at timestamptz,
    -- The two brakes on whoever holds a link: one on mailing a guest, one on guessing their code.
    code_sends smallint NOT NULL DEFAULT 0 CHECK (code_sends >= 0),
    code_misses smallint NOT NULL DEFAULT 0 CHECK (code_misses >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_guest_link_token UNIQUE (token_hash)
);

-- What still has to reach a guest's inbox. Written in the transaction of the move it announces, so
-- a seat cannot exist that nobody was told about. It names a seat rather than copying an address.
CREATE TABLE scheduling.guest_mail (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    attendee_id uuid NOT NULL REFERENCES scheduling.event_attendees (id) ON DELETE CASCADE,
    kind text NOT NULL,
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    -- Not before this. A new time over its address's limit waits, and says the latest time when it goes.
    due_at timestamptz NOT NULL DEFAULT now(),
    claimed_at timestamptz,
    sent_at timestamptz,
    -- The provider refused it every time, the address is suppressed, or it bounced hard. The host is
    -- told (scheduling.get_guest_addresses).
    failed_at timestamptz,
    -- Resend's message id for the send, which its webhook quotes, so a bounce finds this row and its
    -- address (comms.fn_record_delivery_event).
    provider_ref text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_guest_mail_kind CHECK (kind IN ('invite', 'moved', 'withdrawn'))
);

-- What each host and each address has used today. `subject` is a host's id or an address's hash. A
-- row of its own rather than a count of the queue, because a count cannot see another transaction's
-- rows and forgets whatever is deleted: the upsert in fn_spend_guest_quota serialises on this row.
CREATE TABLE scheduling.guest_mail_quota (
    subject text NOT NULL,
    day date NOT NULL,
    spent integer NOT NULL DEFAULT 0 CHECK (spent >= 0),
    CONSTRAINT guest_mail_quota_pkey PRIMARY KEY (subject, day)
);

-- People who asked for no more of this. A hash, so an opt-out does not keep the address it refuses.
CREATE TABLE scheduling.guest_mail_opt_outs (
    email_hash text PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE scheduling.event_reschedules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    event_id uuid NOT NULL REFERENCES scheduling.events (id) ON DELETE CASCADE,
    -- Which attempt this is, from zero. `resolved`, `lapsed` and `withdrawn` all end a round, and a
    -- fresh proposal opens the next one with an empty ballot rather than appending to a question
    -- nobody can answer any more — which is what stops a withdrawn round becoming a dead end.
    round integer NOT NULL DEFAULT 0 CHECK (round >= 0),
    -- A property of the event's head count (rescheduleModeFor), not a choice the opener makes: two
    -- people is settled by the other one agreeing, three or more goes to a vote.
    mode text NOT NULL,
    status text NOT NULL DEFAULT 'none',
    opened_by_user_id uuid REFERENCES org.users_public (user_id) ON DELETE SET NULL,
    opened_at timestamptz,
    -- Stamped server-side from voteResolvesAt — VOTE_RESOLUTION_LEAD_HOURS before the EARLIEST slot
    -- on the ballot — so SSR and the hydrated island read one deadline instead of each deriving it
    -- from a clock they separately own.
    resolves_at timestamptz,
    -- The slot that carried. No inline FK: scheduling.reschedule_proposals references this table
    -- back, so the pair is genuinely circular and the constraint lives in the trailing
    -- 00000031_tables_fk_scheduling.sql (root CLAUDE.md §1) — a COMPOSITE key there, so the winner is
    -- provably a proposal on this round and not merely a proposal somewhere.
    resolved_proposal_id uuid,
    -- When the round was decided, and by whom: stamped by scheduling.close_reschedule_round, the one door
    -- every `resolved` and `lapsed` ending comes through. Both NULL while the round is open; the decider
    -- is NULL too on an ending nobody made by hand (a vote settled at its deadline or by its last ballot). A
    -- seat's provider-move backstop reads both (projects.fn_escrow_cancel_terms; Decision #343, ruling
    -- C2 (b)): a host-proposed move decided inside the money window refunds anyone who did not back it.
    decided_at timestamptz,
    decided_by_user_id uuid REFERENCES org.users_public (user_id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_reschedule_round UNIQUE (event_id, round),
    -- Only an ending has a decision instant.
    CONSTRAINT ck_reschedule_decided CHECK (
        decided_at IS NULL
        OR status IN ('resolved', 'lapsed')
    ),
    CONSTRAINT ck_reschedule_mode CHECK (mode IN ('counterparty', 'vote')),
    CONSTRAINT ck_reschedule_status CHECK (
        status IN (
            'none',
            'collecting',
            'awaiting_counterparty',
            'voting',
            'resolved',
            'lapsed',
            'withdrawn'
        )
    ),
    -- `resolved` and `lapsed` are two endings, not one ending and its null case: the first means a
    -- time was chosen and names it, the second means the question closed with no majority and the
    -- original time stands. Enforcing the pairing in BOTH directions is what stops a surface
    -- rendering "moved to —" from a resolved row with no winner in it.
    CONSTRAINT ck_reschedule_resolved_names_winner CHECK (
        (status = 'resolved') = (resolved_proposal_id IS NOT NULL)
    ),
    -- `none` means no negotiation has been opened, so it is the one status with no opening instant —
    -- and every other status must have one, or a history line has nothing to date itself against.
    CONSTRAINT ck_reschedule_opened CHECK ((status = 'none') = (opened_at IS NULL)),
    -- A question that was pulled no longer has a deadline to have arrived. `resolved` and `lapsed`
    -- keep theirs: it is the instant the decision was taken, which "closed 3 hours ago" reads.
    CONSTRAINT ck_reschedule_withdrawn_undated CHECK (
        status <> 'withdrawn'
        OR resolves_at IS NULL
    )
);

CREATE TABLE scheduling.reschedule_proposals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    reschedule_id uuid NOT NULL REFERENCES scheduling.event_reschedules (id) ON DELETE CASCADE,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    proposed_by_user_id uuid REFERENCES org.users_public (user_id) ON DELETE SET NULL,
    proposed_by_role text NOT NULL,
    -- One instant, not proposed_at plus created_at: a proposal is written when it is made, so a
    -- second column could only ever restate the first.
    proposed_at timestamptz NOT NULL DEFAULT now(),
    -- Whether the slot is on the ballot. A host's own arrives approved — offering a time and then
    -- approving it would be theatre — while an attendee's waits, because the host's calendar is the
    -- scarce side of the arrangement and a client should not be able to put a time in front of a
    -- cohort that the person delivering the work cannot make.
    approved boolean NOT NULL DEFAULT false,
    note text CHECK (char_length(note) <= 280),
    -- Strict `>`, unlike ck_event_span's `>=`. That relaxation exists so a DEADLINE — a point in time
    -- with no duration — is storable; a slot offered as a replacement MEETING is not that, and a
    -- zero-length one could be voted onto the calendar as an unattendable instant. The ceiling backs
    -- up the rule fn_cap_reschedule_proposals enforces (a replacement keeps the event's length): no
    -- slot longer than RESCHEDULE_SLOT_MAX_HOURS is stored, whatever wrote it (Decision #343, ruling
    -- C6 D8; pinned by coordination.contract.test.ts).
    CONSTRAINT ck_proposal_span CHECK (
        ends_at > starts_at
        AND ends_at - starts_at <= interval '24 hours'
    ),
    CONSTRAINT ck_proposal_role CHECK (proposed_by_role IN ('host', 'attendee')),
    -- Removes the second way of saying the same thing: isProposalOnBallot already treats a host's
    -- slot as on the ballot regardless, so an unapproved host row is a state with no meaning that a
    -- reader of the raw table would have to know a TypeScript predicate in order to interpret.
    CONSTRAINT ck_proposal_host_preapproved CHECK (
        proposed_by_role <> 'host'
        OR approved
    ),
    -- The same slot listed twice on one ballot would split the vote for a single time and could deny
    -- it the majority it actually holds.
    CONSTRAINT uq_proposal_slot UNIQUE (reschedule_id, starts_at, ends_at),
    -- Target for proposal_votes' composite FK below. It exists so a vote's denormalised round can be
    -- PROVEN to be the round its proposal belongs to rather than merely asserted to be.
    CONSTRAINT uq_proposal_in_reschedule UNIQUE (id, reschedule_id)
);

CREATE TABLE scheduling.proposal_votes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    -- Denormalised from the proposal so one-vote-per-attendee can be enforced across the whole
    -- ROUND rather than per slot. The composite FK below makes the copy unfalsifiable.
    reschedule_id uuid NOT NULL REFERENCES scheduling.event_reschedules (id) ON DELETE CASCADE,
    proposal_id uuid NOT NULL,
    attendee_id uuid NOT NULL REFERENCES scheduling.event_attendees (id) ON DELETE CASCADE,
    -- No updated_at: a vote is immutable once cast (the duplicate_vote refusal), which is also what
    -- lets a round settle early once every eligible voter has spoken.
    cast_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT proposal_votes_proposal_fkey FOREIGN KEY (proposal_id, reschedule_id)
        REFERENCES scheduling.reschedule_proposals (id, reschedule_id) ON DELETE CASCADE,
    -- The rule is one vote per attendee per NEGOTIATION, not per slot. A majority is measured against
    -- everyone ENTITLED to vote (voteQuorum), so an attendee backing two slots would be counted twice
    -- in the tally and would also push votesCast past eligibleVoters, settling the round before the
    -- cohort had finished answering. Keying this on (proposal_id, attendee_id) would only stop the
    -- same person backing the same slot twice, which is not the rule.
    CONSTRAINT uq_one_vote_per_attendee_per_round UNIQUE (reschedule_id, attendee_id)
);

CREATE TABLE scheduling.event_history (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    event_id uuid NOT NULL REFERENCES scheduling.events (id) ON DELETE CASCADE,
    kind text NOT NULL,
    -- auth.users, not org.users_public, matching the scheduling.call_audit precedent: an audit line
    -- must outlive the profile row it names. NULL is also the honest actor for a system transition —
    -- a vote resolving on its own deadline was nobody's act.
    actor_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
    summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 200),
    detail text CHECK (char_length(detail) <= 400),
    -- A flat id (a proposal, an attendee), NOT a path. The ticket log's positional target_path
    -- addresses a submission TREE; an event has no tree, so a path here would be a shape this domain
    -- can never fill honestly.
    target_id text CHECK (char_length(target_id) <= 120),
    -- One instant, and no updated_at. The log is append-only — a correction is a new line, never an
    -- edit (root CLAUDE.md §5) — so there is no second event for a second column to record, and a
    -- backfilled line wants the moment it HAPPENED rather than the moment it was written down.
    occurred_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_event_history_kind CHECK (
        kind IN (
            'created',
            'edited',
            'rescheduled',
            'proposal',
            'vote',
            'rsvp',
            'attachment',
            'meeting_link',
            'cancelled'
        )
    )
);

-- EventHistoryEntrySchema.unread and .dateLabel are deliberately not columns. `unread` is a fact
-- about the VIEWER, not about the line, so on a shared row it could only ever describe whoever read
-- it last — the live path needs a per-viewer read marker, not a flag here. `dateLabel` is a
-- formatted string derived from occurred_at in the reader's own locale and timezone.

CREATE TABLE scheduling.event_attachments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    event_id uuid NOT NULL REFERENCES scheduling.events (id) ON DELETE CASCADE,
    -- A JOIN, not a copy. An agenda pack is the same asset the file hub, a submission and a channel
    -- attachment already address (one asset, one owner, many anchors), so anchoring it to an event
    -- must not fork a second row that can drift from the original's name or privacy scope. Mirrors
    -- projects.project_attachments and comms.message_attachments, neither of which can reference an
    -- event, which is why this is a sibling of those rather than a reuse.
    file_id uuid NOT NULL REFERENCES files.items (id) ON DELETE CASCADE,
    added_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_event_attachment UNIQUE (event_id, file_id)
);

-- One person's own alerts for one entry, overriding their default (Decision #388). A table rather
-- than a list on the event, because an alert is the person's: two people on a meeting want different
-- leads, an attendee cannot write the event row, and a project's events take no client write at all.
-- `meta` was never a home for it: it is the `text` strapline every grid card and export prints.
-- `[]` switches the entry's alerts off for them; no row follows their default. Shaped by Zod
-- (`EntryRemindersSchema`), and read back through scheduling.fn_reminder_rows, which skips a malformed
-- element, so a write straight through PostgREST cannot fail the sweep for everyone.
CREATE TABLE scheduling.event_reminders (
    event_id uuid NOT NULL REFERENCES scheduling.events (id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    reminders jsonb NOT NULL,
    PRIMARY KEY (event_id, user_id)
);

CREATE TABLE scheduling.call_settings (
    schedule_id uuid PRIMARY KEY REFERENCES scheduling.schedules (id) ON DELETE CASCADE,
    accepts_calls boolean NOT NULL DEFAULT false,
    courtesy_enabled boolean NOT NULL DEFAULT false,
    courtesy_duration_minutes integer NOT NULL DEFAULT 15 CHECK (
        courtesy_duration_minutes BETWEEN 5 AND 240
    ),
    courtesy_max_per_week integer NOT NULL DEFAULT 0 CHECK (courtesy_max_per_week >= 0),
    courtesy_cooldown_days integer NOT NULL DEFAULT 0 CHECK (courtesy_cooldown_days >= 0),
    paid_enabled boolean NOT NULL DEFAULT false,
    paid_duration_minutes integer NOT NULL DEFAULT 30 CHECK (
        paid_duration_minutes BETWEEN 5 AND 480
    ),
    fee_amount_minor bigint CHECK (fee_amount_minor >= 0),
    fee_currency char(3) CHECK (fee_currency ~ '^[A-Z]{3}$'),
    buffer_before_minutes integer NOT NULL DEFAULT 0 CHECK (
        buffer_before_minutes BETWEEN 0 AND 240
    ),
    buffer_after_minutes integer NOT NULL DEFAULT 10 CHECK (
        buffer_after_minutes BETWEEN 0 AND 240
    ),
    min_notice_minutes integer NOT NULL DEFAULT 720 CHECK (min_notice_minutes >= 0),
    max_advance_days integer NOT NULL DEFAULT 60 CHECK (max_advance_days BETWEEN 1 AND 365),
    auto_confirm boolean NOT NULL DEFAULT false,
    agenda_required boolean NOT NULL DEFAULT true,
    preferred_provider_slug text REFERENCES integrations.providers (slug) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_paid_call_priced CHECK (
        NOT paid_enabled
        OR (
            fee_amount_minor IS NOT NULL
            AND fee_amount_minor > 0
            AND fee_currency IS NOT NULL
        )
    )
);

-- The conferencing platforms a host OFFERS for a call, in the order they prefer (Decision #108).
--
-- An allow-list, not the truth about what can be minted: a row here offers nothing unless the host
-- also holds an ACTIVE `integrations.user_connections` row for that provider carrying the
-- `conferencing` capability, and the public offer (`PublicCallOffer.platforms`) is the INTERSECTION
-- of the two — a platform the host has not connected is a room nobody can create, and one they
-- have connected but not listed here is one they chose not to take calls on. No rows at all means
-- "every connected conferencing provider", which is what a host who never visited the setting gets.
-- `call_settings.preferred_provider_slug` stays the default pick within the offered set.
--
-- A join table rather than a `text[]` on `call_settings` so the provider reference is a real FK: a
-- slug that names no provider is unrepresentable rather than silently unofferable.
CREATE TABLE scheduling.call_platforms (
    schedule_id uuid NOT NULL REFERENCES scheduling.schedules (id) ON DELETE CASCADE,
    provider_slug text NOT NULL REFERENCES integrations.providers (slug) ON DELETE CASCADE,
    position smallint NOT NULL DEFAULT 0 CHECK (position >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT call_platforms_pkey PRIMARY KEY (schedule_id, provider_slug)
);

CREATE TABLE scheduling.discovery_calls (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    host_schedule_id uuid NOT NULL REFERENCES scheduling.schedules (id) ON DELETE CASCADE,
    host_user_id uuid NOT NULL REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    requester_user_id uuid NOT NULL REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    call_type scheduling.call_type NOT NULL DEFAULT 'courtesy',
    status scheduling.call_status NOT NULL DEFAULT 'proposed',
    proposed_start timestamptz NOT NULL,
    proposed_end timestamptz NOT NULL,
    -- Who made the proposal now on the table, which decides who may accept it: its counterparty
    -- (Decision #383, SCH-WP3). A request is the requester's; a move is whoever moved it.
    proposed_by scheduling.call_party NOT NULL DEFAULT 'requester',
    confirmed_start timestamptz,
    confirmed_end timestamptz,
    requester_timezone text,
    agenda text,
    -- The listing the call was booked ABOUT, when it was booked from one (`/view/[id]`'s Contact
    -- menu); NULL when it was booked from the seller's profile (Decision #108) — a call about the
    -- seller rather than any one service. Context for the host, never a gate: the offer is the
    -- host's, and the same call settings govern both doors.
    service_blueprint_id uuid REFERENCES marketplace.service_blueprints (id) ON DELETE SET NULL,
    provider_slug text REFERENCES integrations.providers (slug) ON DELETE SET NULL,
    connection_id uuid REFERENCES integrations.user_connections (id) ON DELETE SET NULL,
    meeting_url text,
    meeting_external_id text,
    event_id uuid REFERENCES scheduling.events (id) ON DELETE SET NULL,
    fee_amount_minor bigint CHECK (fee_amount_minor >= 0),
    fee_currency char(3) CHECK (fee_currency ~ '^[A-Z]{3}$'),
    payment_ref text,
    escrow_id uuid REFERENCES finance.escrows (id) ON DELETE SET NULL,
    -- The sitting a PAID call settles on, on the host's hidden Consultations engagement (Decision #343,
    -- ruling C1, Option C; projects.fn_book_consultation). The call is the funnel record; the sitting
    -- and its one escrow are the money, released, refunded and disputed as any 1-1 sitting's. Written
    -- before the call row (a CHECK cannot be deferred), so `ck_call_paid_has_sitting` holds at insert.
    session_event_id uuid REFERENCES projects.session_events (id) ON DELETE RESTRICT,
    refund_amount_minor bigint CHECK (refund_amount_minor >= 0),
    penalty_amount_minor bigint CHECK (penalty_amount_minor >= 0),
    proposed_at timestamptz NOT NULL DEFAULT now(),
    responded_at timestamptz,
    confirmed_at timestamptz,
    cancelled_at timestamptz,
    cancelled_by scheduling.call_party,
    cancellation_reason text,
    is_late_cancel boolean NOT NULL DEFAULT false,
    completed_at timestamptz,
    no_show_party scheduling.call_party,
    reschedule_count integer NOT NULL DEFAULT 0 CHECK (reschedule_count >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_call_parties_distinct CHECK (host_user_id <> requester_user_id),
    -- A paid call has money behind it from its request: a sitting, unless it was declined or expired
    -- (whose hold was refunded). No paid call is ever born, or confirmed, with nothing held.
    CONSTRAINT ck_call_paid_has_sitting CHECK (
        call_type = 'courtesy'::scheduling.call_type
        OR status IN ('declined'::scheduling.call_status, 'expired'::scheduling.call_status)
        OR session_event_id IS NOT NULL
    ),
    CONSTRAINT ck_call_proposed_by CHECK (proposed_by <> 'both'::scheduling.call_party),
    -- Rendered as a join link, like `events.meeting_url` (ck_event_meeting_url_https).
    CONSTRAINT ck_call_meeting_url_https CHECK (meeting_url ~ '^https://[^[:space:]]+$'),
    CONSTRAINT ck_call_proposed_span CHECK (proposed_end > proposed_start),
    CONSTRAINT ck_call_confirmed_span CHECK (
        confirmed_end IS NULL
        OR confirmed_start IS NULL
        OR confirmed_end > confirmed_start
    ),
    CONSTRAINT ck_call_confirmed_has_slot CHECK (
        status <> 'confirmed'::scheduling.call_status
        OR (
            confirmed_start IS NOT NULL
            AND confirmed_end IS NOT NULL
        )
    ),
    CONSTRAINT ck_call_fee_matches_type CHECK (
        (
            call_type = 'paid'::scheduling.call_type
            AND fee_amount_minor IS NOT NULL
            AND fee_amount_minor > 0
            AND fee_currency IS NOT NULL
        )
        OR (
            call_type = 'courtesy'::scheduling.call_type
            AND COALESCE(fee_amount_minor, 0) = 0
        )
    )
);

CREATE TABLE scheduling.call_attendance (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    call_id uuid NOT NULL REFERENCES scheduling.discovery_calls (id) ON DELETE CASCADE,
    user_id uuid REFERENCES org.users_public (user_id) ON DELETE SET NULL,
    joined_at timestamptz NOT NULL DEFAULT now(),
    left_at timestamptz,
    source_provider_slug text REFERENCES integrations.providers (slug) ON DELETE SET NULL,
    external_participant_id text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_call_attendance_user UNIQUE (call_id, user_id),
    CONSTRAINT ck_attendance_span CHECK (
        left_at IS NULL
        OR left_at >= joined_at
    )
);

CREATE TABLE scheduling.call_audit (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    call_id uuid NOT NULL REFERENCES scheduling.discovery_calls (id) ON DELETE CASCADE,
    action scheduling.call_action NOT NULL,
    actor_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
    from_status scheduling.call_status,
    to_status scheduling.call_status,
    slot_start timestamptz,
    slot_end timestamptz,
    detail text,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------------------------
-- Rooms (Decision #343, ruling C4; Decision #383).
--
-- One row per meeting at a provider, whatever it belongs to: a sitting, a discovery call or a
-- calendar entry. It is the mint queue, the record of which provider meeting is whose, and the key
-- attendance is matched on. It holds no URL: a join link stays in the column its owner already
-- withholds from clients (session_events, discovery_calls, events), so its doors keep working and a
-- bearer link has one home. Definer-only: RLS on, no policy, no client grant.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE scheduling.rooms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    -- The opaque address a join goes through (Decision #88), filled by fn_slug_guard('rom').
    slug text NOT NULL,
    -- One LIVE room per entry (uq_rooms_live_event, 00004007): a host's Regenerate closes the room and
    -- opens another (Decision #700), so an entry keeps the rooms it had and an old /meet address stops
    -- answering.
    event_id uuid REFERENCES scheduling.events (id) ON DELETE CASCADE,
    session_event_id uuid UNIQUE REFERENCES projects.session_events (id) ON DELETE CASCADE,
    call_id uuid UNIQUE REFERENCES scheduling.discovery_calls (id) ON DELETE CASCADE,
    -- The meeting vocabulary, as on events.meeting_provider.
    provider text NOT NULL,
    connection_id uuid REFERENCES integrations.user_connections (id) ON DELETE SET NULL,
    -- As the provider names it: a Zoom meeting id, a Meet space name, a Graph onlineMeeting id.
    provider_meeting_id text,
    -- The host's own account at the provider, frozen at mint so a later disconnect cannot lose it.
    -- Attendance matches the host on this: whether the host came is the fact money turns on.
    provider_host_id text,
    -- People can hold personal links on this meeting, which Zoom allows on a licensed host only.
    registration boolean NOT NULL DEFAULT false,
    -- The provider confirmed that holding this room's link is not enough to get in (Decision #392):
    -- registration Projective approves, a waiting room, a knock or a lobby. Read from the provider's
    -- answer, never assumed, so a dispute case can say whether a copied link could have worked. A
    -- manual link is never guarded. A record and nothing more: no join and no money reads it, so a
    -- provider's answer can neither lock out somebody who paid nor switch a protection off.
    guarded boolean NOT NULL DEFAULT false,
    -- Opened by its host's Regenerate (Decision #700); scheduling.fn_room_regenerate_after counts these.
    regenerated boolean NOT NULL DEFAULT false,
    status text NOT NULL DEFAULT 'pending',
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_error text CHECK (char_length(last_error) <= 200),
    -- The time changed after minting, so the provider's copy still needs updating.
    moved_at timestamptz,
    -- When the provider's attendance record was last read back.
    reconciled_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT rooms_slug_key UNIQUE (slug),
    CONSTRAINT ck_room_slug_shape CHECK (slug ~ '^rom-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'),
    CONSTRAINT ck_room_one_anchor CHECK (num_nonnulls (event_id, session_event_id, call_id) = 1),
    CONSTRAINT ck_room_provider CHECK (
        provider IN ('google', 'outlook', 'zoom', 'microsoft_teams', 'discord', 'custom')
    ),
    CONSTRAINT ck_room_status CHECK (
        status IN ('pending', 'minting', 'ready', 'failed', 'closing', 'closed')
    ),
    CONSTRAINT ck_room_minted CHECK (
        status <> 'ready' OR provider = 'custom' OR provider_meeting_id IS NOT NULL
    ),
    CONSTRAINT uq_room_provider_meeting UNIQUE (provider, provider_meeting_id),
    CONSTRAINT ck_rooms_slug_shape CHECK (slug ~ '^rom-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'),
    CONSTRAINT rooms_slug_key UNIQUE (slug)
);

-- A person's own join link and the id their provider knows them by (ruling C4 (b)). Registration
-- needs a licensed host at Zoom and has no twin at Meet or Teams, so a room may have no rows here and
-- its people use the room's own link. Held by somebody with an account or by a guest's seat, one row
-- each (uq_room_registrant_holder, 00004007). Definer-only: a join link is a bearer credential.
CREATE TABLE scheduling.room_registrants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    room_id uuid NOT NULL REFERENCES scheduling.rooms (id) ON DELETE CASCADE,
    user_id uuid REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    attendee_id uuid REFERENCES scheduling.event_attendees (id) ON DELETE CASCADE,
    registrant_id text NOT NULL,
    join_url text NOT NULL CHECK (join_url ~ '^https://[^[:space:]]+$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_room_registrant_holder CHECK (num_nonnulls (user_id, attendee_id) = 1),
    CONSTRAINT uq_room_registrant UNIQUE (room_id, registrant_id)
);

-- Every join and leave, as reported (Decision #383 (b)). Append-only, and the source of truth for time
-- in the room: session_attendance and call_attendance keep one row per person, first join to last
-- leave, which is a span and not attendance. Holds no email, display name or IP: `participant_key`
-- is a hash, enough to tell one unmatched participant from another. Definer-only.
CREATE TABLE scheduling.presence_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    room_id uuid NOT NULL REFERENCES scheduling.rooms (id) ON DELETE RESTRICT,
    -- The provider's event id, a reconcile's own key, or a first-party click's: replays land here.
    idempotency_key text NOT NULL CHECK (char_length(idempotency_key) <= 240),
    action text NOT NULL,
    occurred_at timestamptz NOT NULL,
    source text NOT NULL,
    matched_by text NOT NULL,
    user_id uuid REFERENCES org.users_public (user_id) ON DELETE SET NULL,
    -- Who it was when they have no account: a guest's seat, reached through their link.
    attendee_id uuid REFERENCES scheduling.event_attendees (id) ON DELETE SET NULL,
    participant_key text NOT NULL CHECK (char_length(participant_key) <= 120),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_presence_event UNIQUE (room_id, idempotency_key),
    -- `join_click` is the person pressing join in Projective: evidence they came, never presence.
    CONSTRAINT ck_presence_action CHECK (action IN ('joined', 'left', 'waiting', 'join_click')),
    CONSTRAINT ck_presence_source CHECK (source IN ('webhook', 'reconcile', 'platform')),
    -- How the person was known. Only an email is weak evidence (ruling C4 (b)); `sole_attendee` is a
    -- one-seat room's other participant, by elimination; `session` is a signed-in Projective join;
    -- `guest_link` is a guest, by their link and its code or their own provider link.
    CONSTRAINT ck_presence_matched_by CHECK (
        matched_by IN (
            'host_account', 'registrant', 'email', 'sole_attendee', 'session', 'guest_link', 'unmatched'
        )
    ),
    CONSTRAINT ck_presence_matched_user CHECK (
        (matched_by = 'unmatched') = (user_id IS NULL AND attendee_id IS NULL)
    )
);

-- ---------------------------------------------------------------------------------------------
-- Outbound mirrors (Decision #383, ruling R3).
--
-- One row per event or discovery call per connection holding a copy of it on that person's separate
-- Projective calendar, and the queue that keeps the copy right: `dirty_at` set means it is due to be
-- written or removed. A recurring series goes out as its materialised occurrences, so a row is always
-- one occurrence. The copy is written and never read back: a provider-side edit is overwritten by the
-- next change. Definer-only: RLS on, no policy, no client grant.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE scheduling.event_mirrors (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    -- SET NULL, not CASCADE: an event gone from here still has a copy to remove there.
    event_id uuid REFERENCES scheduling.events (id) ON DELETE SET NULL,
    -- A call is its own anchor. An events row for it would hold the call's own slot against any move
    -- (fn_has_conflicting_event knows no p_exclude_call) and be editable as an entry. SET NULL as above.
    call_id uuid REFERENCES scheduling.discovery_calls (id) ON DELETE SET NULL,
    connection_id uuid NOT NULL REFERENCES integrations.user_connections (id) ON DELETE CASCADE,
    -- The provider's id for its copy; NULL until the first write lands.
    external_event_id text,
    -- The provider's version of that copy (Google's etag, Graph's changeKey).
    version text,
    -- The queue: when this copy went out of date, or a later instant while a failure backs off. NULL
    -- is settled, or given up on after too many failures until the event next changes.
    dirty_at timestamptz,
    -- A run holding this row, so a second stays off it while the provider call is out.
    claimed_at timestamptz,
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_error text CHECK (char_length(last_error) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_event_mirror UNIQUE (event_id, connection_id),
    CONSTRAINT uq_call_mirror UNIQUE (call_id, connection_id),
    -- None is a copy whose anchor was deleted, waiting to be removed.
    CONSTRAINT ck_mirror_one_anchor CHECK (num_nonnulls (event_id, call_id) <= 1)
);

-- What an entry mirrored in from a connected calendar says (Decision #387). Its owner's alone: an
-- events row is also read by platform admins and by projections built for other people, so it keeps
-- only the masked span, and this table has no client grant and no policy.
-- scheduling.get_own_event_details is the way out, and a row goes when its entry is archived, so
-- disconnecting leaves nothing here.
CREATE TABLE scheduling.connected_event_details (
    event_id uuid PRIMARY KEY REFERENCES scheduling.events (id) ON DELETE CASCADE,
    title text CHECK (char_length(title) <= 200),
    location text CHECK (char_length(location) <= 160),
    -- Can hold HTML, so it reaches the DOM only through sanitizeRichText, as an agenda does.
    description text CHECK (char_length(description) <= 8000),
    -- The provider's id for the series this is one occurrence of.
    series_id text CHECK (char_length(series_id) <= 1024),
    -- The series' repeat, in the form events.recurrence_rule holds. Nothing expands it here: every
    -- occurrence is its own row, so what reads busy time never needs this.
    recurrence_rule text CHECK (char_length(recurrence_rule) <= 400 AND recurrence_rule ~ '^FREQ='),
    -- The entry's own meeting at the provider, Meet or an add-on's such as Zoom.
    join_url text CHECK (char_length(join_url) <= 600 AND join_url ~ '^https://')
);

-- ---------------------------------------------------------------------------------------------
-- Availability presets & recurrence (Decision #217 (c)/(d), CATALOGUE_REBUILD.md §5).
--
-- A preset is a named rule set under the owner's ONE schedule; a blueprint binds one through
-- marketplace.service_blueprints.availability_preset_id (FK in 00000031 — the two tables reference
-- each other). A preset has no time zone of its own: it is evaluated in its schedule's.
--
-- The rules are authored and evaluated in TypeScript (@projective/types/scheduling evaluate.ts), the
-- one evaluator. The database never expands an RRULE: the service compiles each preset into
-- availability_occurrences over a rolling horizon through a service-role door, and the booking gate
-- reads those spans. compiled_from / compiled_through are the preset-local dates that compilation
-- covers; NULL means not compiled, and the gate falls back to the weekly bands.
-- ---------------------------------------------------------------------------------------------

CREATE TABLE scheduling.availability_presets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    schedule_id uuid NOT NULL REFERENCES scheduling.schedules (id) ON DELETE CASCADE,
    scope scheduling.preset_scope NOT NULL DEFAULT 'library',
    -- The service a fork belongs to. CASCADE because a fork means nothing without its service, and
    -- SET NULL would break ck_preset_scope_blueprint.
    blueprint_id uuid REFERENCES marketplace.service_blueprints (id) ON DELETE CASCADE,
    -- The opaque, prefixed, permanent address (`avp-…`, Decision #88), never derived from `name`,
    -- which the owner renames. Filled by security.fn_slug_guard('avp') on insert and frozen on
    -- update (00001890). UNIQUE (slug) also makes it unique within a schedule.
    slug text NOT NULL,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 200),
    is_default boolean NOT NULL DEFAULT false,
    compiled_from date,
    compiled_through date,
    -- Presets are archived, never deleted (root CLAUDE.md §5).
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_availability_presets_slug_shape CHECK (slug ~ '^avp-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'),
    CONSTRAINT availability_presets_slug_key UNIQUE (slug),
    CONSTRAINT ck_preset_scope_blueprint CHECK ((scope = 'service') = (blueprint_id IS NOT NULL)),
    CONSTRAINT ck_preset_default_is_library CHECK (NOT is_default OR scope = 'library'),
    CONSTRAINT ck_preset_compiled_window CHECK (
        (compiled_from IS NULL AND compiled_through IS NULL)
        OR (compiled_from IS NOT NULL AND compiled_through IS NOT NULL AND compiled_through >= compiled_from)
    )
);

-- One authored rule: its recurrence as a normalised RFC 5545 RRULE (DTSTART carried as starts_on),
-- what it does to the day (effect), and its bands (recurrence_rule_bands). Only the shape is checked
-- here — the TypeScript parser is the authority on what the RRULE means (Decision #217 (d)).
CREATE TABLE scheduling.recurrence_rules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    preset_id uuid NOT NULL REFERENCES scheduling.availability_presets (id) ON DELETE CASCADE,
    -- Always 'working_hours' (Decision #408, one layer): save_availability_preset refuses a call window.
    kind scheduling.availability_kind NOT NULL DEFAULT 'working_hours',
    effect scheduling.rule_effect NOT NULL DEFAULT 'add',
    rrule text NOT NULL CHECK (char_length(rrule) <= 400 AND rrule ~ '^FREQ='),
    starts_on date NOT NULL,
    -- UNTIL, inclusive; NULL runs open-ended.
    ends_on date,
    -- Breaks ties between `replace` rules occurring on one date (plan §5.2 step 2).
    priority smallint NOT NULL DEFAULT 50 CHECK (priority BETWEEN 0 AND 99),
    -- The authored "unless it is …" condition, 0 = Sunday … 6 = Saturday. Already compiled into the
    -- RRULE's BYDAY; kept so the editor can show the condition it was written as.
    unless_weekdays smallint[] NOT NULL DEFAULT '{}' CHECK (
        cardinality(unless_weekdays) <= 6
        AND unless_weekdays <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]
    ),
    label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 80),
    is_active boolean NOT NULL DEFAULT true,
    position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 63),
    -- A paid call's price inside this rule's bands, overriding call_settings' fee (Decision #408);
    -- NULL inherits it. A default template's weekly rules carry it onto availability_rules, which the
    -- call gate reads. Where two rules' bands overlap, the higher price applies (preset-model.ts). A
    -- subtract rule removes hours, so it has none.
    fee_amount_minor bigint CHECK (fee_amount_minor > 0),
    fee_currency char(3) CHECK (fee_currency ~ '^[A-Z]{3}$'),
    -- A swatch's CSS custom-property NAME (packages/types/scheduling/swatches.ts), or a colour the
    -- owner picked outside the palette as lower-case '#rrggbb' (Decision #701, amending #408), drawn
    -- as itself with a computed ink; NULL draws the default hours fill.
    color_token text CHECK (color_token ~ '^--[a-z][a-z0-9-]{0,58}$' OR color_token ~ '^#[0-9a-f]{6}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_recurrence_rule_range CHECK (ends_on IS NULL OR ends_on >= starts_on),
    CONSTRAINT ck_recurrence_rule_fee CHECK ((fee_amount_minor IS NULL) = (fee_currency IS NULL)),
    CONSTRAINT ck_recurrence_rule_subtract_fee CHECK (effect <> 'subtract' OR fee_amount_minor IS NULL)
);

-- Up to six bands per rule (a split shift is one rule). The same span CHECK as availability_rules:
-- a band never crosses local midnight. No bands on a `subtract` rule removes the whole day.
CREATE TABLE scheduling.recurrence_rule_bands (
    rule_id uuid NOT NULL REFERENCES scheduling.recurrence_rules (id) ON DELETE CASCADE,
    position smallint NOT NULL CHECK (position BETWEEN 0 AND 5),
    start_minute integer NOT NULL CHECK (start_minute BETWEEN 0 AND 1440),
    end_minute integer NOT NULL CHECK (end_minute BETWEEN 0 AND 1440),
    CONSTRAINT recurrence_rule_bands_pkey PRIMARY KEY (rule_id, position),
    CONSTRAINT ck_recurrence_rule_band_span CHECK (end_minute > start_minute)
);

-- A preset's compiled availability: absolute spans per layer, as the evaluator returned them. The
-- evaluator merges touching spans of a layer (across midnight too), so a layer's spans never share a
-- start and the primary key doubles as the gate's lookup index. Written only by
-- scheduling.replace_preset_occurrences (service role); there is no client write path.
CREATE TABLE scheduling.availability_occurrences (
    preset_id uuid NOT NULL REFERENCES scheduling.availability_presets (id) ON DELETE CASCADE,
    kind scheduling.availability_kind NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    -- The rules that produced the span (the day's `add` rules, or the `replace` rule that won it).
    rule_ids uuid[] NOT NULL DEFAULT '{}',
    CONSTRAINT availability_occurrences_pkey PRIMARY KEY (preset_id, kind, starts_at),
    CONSTRAINT ck_occurrence_span CHECK (ends_at > starts_at)
);
