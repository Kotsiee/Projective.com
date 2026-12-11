-- =============================================================================================
-- 00000016_tables_comms.sql — comms schema tables (Category 0), final folded form.
-- Base: 0008_comms_tables.sql. Also: 20260724090000 (notification_types), 091000 (category_prefs,
--       type_mutes), 092000 (deliveries, queue, digests, delivery_events, channel_suppressions).
-- Folded ALTERs:
--   * comms.project_messages  += pii_masked, pii_categories                          (0311)
--   * comms.notifications     += event-envelope columns + 3 constraints              (20260724090000)
--   * comms.notification_prefs+= recurring quiet hours / digest / snooze cols + CHECKs (091000)
--   * comms.device_tokens     += push registration columns                           (091000)
-- Folded columns (audit gap-close):
--   * comms.notification_prefs+= read_receipts, show_typing_indicator, sound, auto_responses_enabled
--   * comms.dm_threads        += kind, title, photo_file_id
--   * comms.dm_participants   += last_read_at, is_starred, is_archived, is_muted, deleted_at
--   * comms.dm_participants   += inbox_folder (is_archived now derived from it)
--   * comms.dm_messages       += pii_masked, pii_categories
-- Folded columns (rich messages — inline formatting + replies):
--   * comms.dm_messages       += body_delta (+ object CHECK), reply_to_id (+ self-FK)
--   * comms.project_messages  += body_delta (+ object CHECK), reply_to_id (+ self-FK)
--   * comms.auto_responses    += message_delta (+ object CHECK)                    (Decision #691)
-- Folded columns (voice memos, CAS M18):
--   * comms.message_attachments += audio_duration_ms, audio_peaks (+ four CHECKs)
-- New tables (audit gap-close): comms.auto_responses, comms.message_reactions, comms.message_pins,
--   comms.message_favorites. The newsletter opt-in moved to community.newsletter_subscriptions
--   (00000025, Decision #274).
-- =============================================================================================

CREATE TABLE comms.notification_prefs (
    user_id uuid NOT NULL,
    email boolean NOT NULL DEFAULT true,
    push boolean NOT NULL DEFAULT false,
    in_app boolean NOT NULL DEFAULT true,
    digest boolean NOT NULL DEFAULT false,
    quiet_hours tstzrange,
    -- Folded (091000): recurring quiet hours, digest cadence, global snooze.
    sms boolean NOT NULL DEFAULT false,
    digest_frequency comms.digest_frequency NOT NULL DEFAULT 'off',
    digest_hour smallint NOT NULL DEFAULT 8,
    digest_weekday smallint,
    timezone text NOT NULL DEFAULT 'UTC',
    quiet_hours_enabled boolean NOT NULL DEFAULT false,
    quiet_hours_start time,
    quiet_hours_end time,
    muted_until timestamptz,
    locale text,
    escalate_after interval NOT NULL DEFAULT '15 minutes',
    -- Messaging-surface preferences. They live here rather than on org.user_preferences because they
    -- govern what this schema emits to OTHER people (a receipt, a typing ping, an automated reply) —
    -- the same outbound-signalling concern the rest of this row already owns.
    -- Both default true: the messaging UI has always shown receipts and typing, so a false default
    -- would silently change behaviour for every existing user the moment the live path lands.
    read_receipts boolean NOT NULL DEFAULT true,
    show_typing_indicator boolean NOT NULL DEFAULT true,
    -- Audible new-message cue. A client-side rendering choice, but stored so it follows the account
    -- across devices like every other toggle in the Message Settings modal.
    sound boolean NOT NULL DEFAULT true,
    -- Master switch gating comms.auto_responses: a rule fires only when this AND the rule are on.
    -- Kept as a separate switch (not "disable every rule") so a user can silence automation for a
    -- fortnight without losing the rules they spent time writing.
    auto_responses_enabled boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT notification_prefs_pkey PRIMARY KEY (user_id),
    CONSTRAINT notification_prefs_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id),
    CONSTRAINT notification_prefs_digest_hour_check CHECK (digest_hour BETWEEN 0 AND 23),
    CONSTRAINT notification_prefs_digest_weekday_check CHECK (digest_weekday IS NULL OR digest_weekday BETWEEN 1 AND 7),
    CONSTRAINT notification_prefs_quiet_hours_complete
        CHECK (NOT quiet_hours_enabled OR (quiet_hours_start IS NOT NULL AND quiet_hours_end IS NOT NULL)),
    CONSTRAINT notification_prefs_weekly_needs_weekday
        CHECK (digest_frequency <> 'weekly' OR digest_weekday IS NOT NULL)
);

CREATE TABLE comms.device_tokens (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    provider text NOT NULL,
    token text NOT NULL,
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        -- Folded (091000): real Web Push / FCM / APNs registration columns.
        platform comms.device_platform NOT NULL DEFAULT 'web',
        endpoint text,
        p256dh text,
        auth_key text,
        label text,
        user_agent text,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        revoked_at timestamptz,
        revoked_reason text,
        failure_count smallint NOT NULL DEFAULT 0,
        -- When the current run of failures began (NULL while healthy): the reaper drops a device
        -- only once its streak spans 24 hours, so one push-service outage never does (#567).
        failing_since timestamptz,
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT device_tokens_pkey PRIMARY KEY (id),
        CONSTRAINT device_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id)
);

CREATE TABLE comms.notifications (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    type text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    entity_table text,
    entity_id uuid,
    read_at timestamp
    with
        time zone,
        created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        -- Folded (20260724090000): the event envelope, denormalized from the catalog at write time.
        category comms.notification_category NOT NULL DEFAULT 'system',
        urgency comms.notification_urgency NOT NULL DEFAULT 'medium',
        actor_user_id uuid,
        context_type text,
        context_id uuid,
        action_url text,
        payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        group_key text,
        group_count integer NOT NULL DEFAULT 1,
        channels comms.notification_channel[] NOT NULL DEFAULT ARRAY['in_app']::comms.notification_channel[],
        seen_at timestamptz,
        archived_at timestamptz,
        expires_at timestamptz,
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT notifications_pkey PRIMARY KEY (id),
        CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id),
        CONSTRAINT notifications_actor_user_id_fkey
            FOREIGN KEY (actor_user_id) REFERENCES org.users_public (user_id) ON DELETE SET NULL,
        CONSTRAINT notifications_context_type_check
            CHECK (context_type IS NULL OR context_type IN ('personal', 'project', 'team', 'business', 'enterprise', 'conversation')),
        CONSTRAINT notifications_group_count_positive CHECK (group_count >= 1),
        -- The inbox renders it as an href: an in-app path only, never `//host`, `/\host` or `javascript:`.
        CONSTRAINT notifications_action_url_relative CHECK (action_url IS NULL OR action_url ~ '^/[^/\\]')
);

CREATE TABLE comms.dm_threads (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    -- Not derivable from the participant count: a two-person group and a DM are structurally
    -- identical rows, and an inbound service inquiry is a DM that opened for a commercial reason.
    -- The inbox branches on this for the row avatar, the header sub-line and the Members tab.
    kind comms.conversation_kind NOT NULL DEFAULT 'dm',
    -- A group's name, which nothing else can supply. NULL for a DM, where the counterparty's own
    -- name is the title — storing a copy there would go stale the moment they rename themselves.
    -- An entity channel's display name (Decision #308), edited through comms.update_entity_channel;
    -- NULL reads as its slug. Renaming never touches the slug, so a channel's address is stable.
    title text,
    -- A group's own photo: a processed public rendition in the `avatars` bucket, written only through
    -- comms.set_group_photo (no client UPDATE policy). NULL for a DM — its picture is the
    -- counterparty's own, which a copy here would let go stale — and for a group or channel that has
    -- none. An entity channel's photo (Decision #308) wins over its emoji.
    photo_file_id uuid REFERENCES files.items (id) ON DELETE SET NULL,
    -- The listing a service inquiry was opened from (Decision #217(g)), so a seller can answer "new
    -- inquiries for this item". Only a `service_inquiry` carries one. Its FK is in 00000033, because
    -- `catalogue.listings` is created after this file.
    subject_listing_id uuid,
    -- An `entity_channel`'s owner (Decision #306): the (owner_type, owner_entity_id) pair files.items
    -- uses, narrowed to the two console kinds. No FK — the id names a team OR a business, and Postgres
    -- cannot point one column at two parents. Both NULL on every other kind.
    owner_type text,
    owner_entity_id uuid,
    -- The channel's name as people type it after `#` (`general`, `delivery-sync`): the address of the
    -- room within its entity, unique among the entity's live channels (00004006).
    slug text,
    -- One line saying what the channel is for; NULL when nobody wrote one.
    topic text,
    -- The channel's emoji mark (Decision #308), drawn in place of the `#`; NULL draws the `#`.
    emoji text,
    -- The room every member is in from the moment the entity exists (`general`). Never archivable, so
    -- an entity always has somewhere to talk; at most one per entity (00004006).
    is_default boolean NOT NULL DEFAULT false,
    -- A retired channel (root CLAUDE.md §5: nothing is hard-deleted). It leaves the console's list and
    -- refuses new messages; its history and participants stay.
    archived_at timestamptz,
    -- The conversation's route address, `cht-` and 10 symbols (Decision #339, ruling N1): opaque,
    -- prefixed and permanent like every other route slug (Decision #88). Named `ref` because `slug`
    -- already holds an entity channel's `#` name (Decision #306). security.fn_ref_guard always mints it
    -- on insert, so no caller chooses a thread's address, and refuses any later change (00001890). No
    -- DEFAULT, for the reason the slug columns have none (00001001 §4). The TS twin is
    -- SLUG_PREFIXES.thread (@projective/types/slugs), pinned by slug.contract.test.ts.
    ref text NOT NULL,
    -- The thread's newest message (CAS §6.1.1), so the inbox sorts and previews threads without
    -- reading each one's messages. Derived: comms.tg_dm_thread_summary moves both after every insert,
    -- never backwards, and no client may write them (trg_dm_threads_derived). No FK, because the
    -- pointer is derived and dm_messages already references this table. Both NULL until the first
    -- message, which is how an empty thread reads.
    last_message_at timestamptz,
    last_message_id uuid,
    -- The marketplace window (T&S P2b; Decision #622 (C)): a conversation whose people were not
    -- connected when it opened, or that a marketplace act reopened between unconnected people, is
    -- protected until `marketplace_window_until`, closing early at the pair's first escrow funding
    -- after `marketplace_window_armed_at` (comms.fn_dm_window_open). Derived: comms.tg_arm_dm_window
    -- stamps it as people join and comms.fn_rearm_dm_window re-arms it; no client may write either
    -- (trg_dm_threads_derived). Both NULL on a conversation between connected people and on every
    -- entity channel.
    marketplace_window_armed_at timestamptz,
    marketplace_window_until timestamptz,
    created_by_user_id uuid NOT NULL,
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        CONSTRAINT dm_threads_pkey PRIMARY KEY (id),
        CONSTRAINT dm_threads_ref_key UNIQUE (ref),
        CONSTRAINT ck_dm_threads_ref_shape CHECK (ref ~ '^cht-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'),
        CONSTRAINT ck_dm_threads_last_message_pair CHECK ((last_message_at IS NULL) = (last_message_id IS NULL)),
        CONSTRAINT ck_dm_threads_window_pair CHECK (
            (marketplace_window_armed_at IS NULL) = (marketplace_window_until IS NULL)
            AND (marketplace_window_until IS NULL OR marketplace_window_until > marketplace_window_armed_at)
        ),
        CONSTRAINT ck_dm_threads_window_kind CHECK (kind <> 'entity_channel' OR marketplace_window_until IS NULL),
        CONSTRAINT ck_dm_threads_subject_inquiry CHECK (
            subject_listing_id IS NULL OR kind = 'service_inquiry'
        ),
        -- The channel columns are set exactly when the thread is an entity channel.
        CONSTRAINT ck_dm_threads_entity_channel CHECK (
            (kind = 'entity_channel') = (owner_type IS NOT NULL)
            AND (kind = 'entity_channel') = (owner_entity_id IS NOT NULL)
            AND (kind = 'entity_channel') = (slug IS NOT NULL)
            AND (kind = 'entity_channel' OR (topic IS NULL AND emoji IS NULL AND NOT is_default AND archived_at IS NULL))
        ),
        CONSTRAINT ck_dm_threads_owner_type CHECK (owner_type IS NULL OR owner_type IN ('team', 'business')),
        -- The TS twin is CHANNEL_NAME_PATTERN / CHANNEL_NAME_MIN / CHANNEL_NAME_MAX
        -- (@projective/types/workspace channels.ts), pinned by workspace.contract.test.ts.
        CONSTRAINT ck_dm_threads_channel_slug CHECK (
            slug IS NULL OR (char_length(slug) BETWEEN 2 AND 40 AND slug ~ '^[a-z0-9][a-z0-9-]*[a-z0-9]$')
        ),
        CONSTRAINT ck_dm_threads_channel_topic CHECK (topic IS NULL OR char_length(topic) <= 200),
        -- The TS twins are CHANNEL_TITLE_MAX / CHANNEL_EMOJI_MAX (@projective/types/workspace channels.ts).
        CONSTRAINT ck_dm_threads_channel_title CHECK (
            kind <> 'entity_channel' OR title IS NULL OR char_length(title) BETWEEN 1 AND 60
        ),
        CONSTRAINT ck_dm_threads_channel_emoji CHECK (emoji IS NULL OR char_length(emoji) BETWEEN 1 AND 16),
        CONSTRAINT ck_dm_threads_default_live CHECK (NOT is_default OR archived_at IS NULL),
        CONSTRAINT dm_threads_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES org.users_public (user_id)
);

CREATE TABLE comms.dm_participants (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    thread_id uuid NOT NULL,
    user_id uuid NOT NULL,
    -- Per-viewer conversation state. It belongs on the participant row, not the thread: two people
    -- in one conversation star, mute and read it independently, so a thread-level column could only
    -- ever record one of them. Until this existed the inbox kept all of it in localStorage, so it
    -- did not survive a device change.
    -- NULL = never opened, which is deliberately distinct from "opened and read nothing" — the
    -- unread count is messages after this watermark, and a zero timestamp would fake a read.
    last_read_at timestamptz,
    is_starred boolean NOT NULL DEFAULT false,
    -- When the star was set; NULL while unstarred. Orders starred conversations newest-first on
    -- /saved and in the rail's Messages preview (comms.set_dm_starred keeps it with is_starred).
    starred_at timestamptz,
    -- Which inbox folder the conversation sits in for THIS participant. A hiring request lands in the
    -- recipient's 'requests' (comms.send_request_message) and a reply of theirs moves it to 'primary'
    -- (comms.fn_promote_thread_on_reply). The participant's own moves go through
    -- comms.set_dm_inbox_folder — there is no client UPDATE policy on this table.
    inbox_folder text NOT NULL DEFAULT 'primary',
    -- Derived, so the folder and the flag can never disagree: 'archived' IS a folder.
    is_archived boolean GENERATED ALWAYS AS (inbox_folder = 'archived') STORED,
    is_muted boolean NOT NULL DEFAULT false,
    -- Soft delete (root CLAUDE.md §5 — nothing is hard-deleted). Kept separate from is_archived
    -- because the inbox row menu offers Archive and Delete as two different intents: folding them
    -- together would make un-archiving resurrect a conversation the user meant to be rid of.
    deleted_at timestamptz,
    joined_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        CONSTRAINT dm_participants_pkey PRIMARY KEY (id),
        -- One participant row per person per thread (CAS M5). Every door that adds a person already
        -- skips or restores an existing row; this makes a race between two of them fail loudly
        -- instead of leaving a doubled roster. Its index also serves the (thread, person) lookups.
        CONSTRAINT dm_participants_thread_user_key UNIQUE (thread_id, user_id),
        CONSTRAINT dm_participants_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES comms.dm_threads (id),
        CONSTRAINT dm_participants_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id),
        CONSTRAINT dm_participants_inbox_folder_check CHECK (inbox_folder IN ('primary', 'requests', 'archived'))
);

-- A thread's place in one project's Private Messages group beyond its stamped messages (PROJECTS CH3,
-- Decision #560; the owner's ruling on stop 23). A thread is in the group when it holds an undeleted
-- message stamped with the project (comms.dm_messages.project_id) or either participant brought it
-- in, and nobody has taken it out since. A take-out hides it from the group for both people and never
-- touches a stamp: the stamps stay as evidence (the dispute vault reads them). Bringing it back clears
-- the take-out on the same row, so nothing is deleted. Written only by comms.bring_dm_into_project and
-- comms.take_dm_out_of_project: no client write policy (00002012) and no client write grant (00002520).
CREATE TABLE comms.dm_thread_projects (
    thread_id uuid NOT NULL,
    project_id uuid NOT NULL,
    -- Who last brought the thread in, and when; NULL on a stamped thread that was only ever taken out.
    brought_in_by uuid NULL,
    brought_in_at timestamp with time zone NULL,
    -- Who took it out, and when; NULL while it is in the group.
    taken_out_by uuid NULL,
    taken_out_at timestamp with time zone NULL,
    CONSTRAINT dm_thread_projects_pkey PRIMARY KEY (thread_id, project_id),
    CONSTRAINT dm_thread_projects_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES comms.dm_threads (id),
    CONSTRAINT dm_thread_projects_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects (id),
    CONSTRAINT dm_thread_projects_brought_in_by_fkey FOREIGN KEY (brought_in_by) REFERENCES org.users_public (user_id),
    CONSTRAINT dm_thread_projects_taken_out_by_fkey FOREIGN KEY (taken_out_by) REFERENCES org.users_public (user_id),
    CONSTRAINT ck_dm_thread_projects_brought_pair CHECK ((brought_in_by IS NULL) = (brought_in_at IS NULL)),
    CONSTRAINT ck_dm_thread_projects_taken_pair CHECK ((taken_out_by IS NULL) = (taken_out_at IS NULL)),
    CONSTRAINT ck_dm_thread_projects_says_something CHECK (brought_in_at IS NOT NULL OR taken_out_at IS NOT NULL)
);

CREATE TABLE comms.dm_messages (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    thread_id uuid NOT NULL,
    sender_user_id uuid NOT NULL,
    project_id uuid NULL, -- Direct messages pertaining to a specific project
    service_id uuid NULL, -- Messages likely between potential customers pertaining to a service
    body text NOT NULL,
    has_attachments boolean NOT NULL DEFAULT false,
    is_audio boolean NOT NULL DEFAULT false,
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        -- Both stamps are written only by comms.edit_message and comms.delete_message (PROJECTS CH1),
        -- as on comms.project_messages: no client UPDATE grant exists on this table.
        edited_at timestamp
    with
        time zone,
        deleted_at timestamp
    with
        time zone,
        -- PII filter state while the thread's engagement is in its protected phase, as on
        -- comms.project_messages (written by comms.tg_mask_dm_message_pii).
        pii_masked boolean NOT NULL DEFAULT false,
        pii_categories text[] NOT NULL DEFAULT '{}'::text[],
        -- Inline formatting and the replied-to message, exactly as on comms.project_messages below —
        -- read the reasoning there. The one difference is the scope a reply must stay inside: the
        -- THREAD (comms.tg_guard_dm_message_reply), where a channel message stays inside its channel.
        body_delta jsonb NULL,
        reply_to_id uuid NULL,
        -- Set only on a message comms.tg_dm_auto_reply sent for its author: the rule that fired it.
        -- The marker that stops an auto-reply answering an auto-reply, dedupes a rule per thread per
        -- day, and keeps an automatic message from promoting a request thread. No foreign key: a rule
        -- the person deletes leaves its past messages marked, which is all the column is for.
        auto_response_id uuid NULL,
        -- Set only by the quote doors (00001177, Decision #522): the quote move this message records,
        -- which the thread renders as a quote card over its plain `body`. A client write may not set
        -- it (trg_dm_messages_derived).
        quote_event_id uuid NULL,
        CONSTRAINT dm_messages_pkey PRIMARY KEY (id),
        CONSTRAINT dm_messages_quote_event_fkey FOREIGN KEY (quote_event_id) REFERENCES marketplace.quote_events (id) ON DELETE SET NULL,
        CONSTRAINT dm_messages_sender_user_id_fkey FOREIGN KEY (sender_user_id) REFERENCES org.users_public (user_id),
        CONSTRAINT dm_messages_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES comms.dm_threads (id),
        CONSTRAINT dm_messages_body_delta_object
            CHECK (body_delta IS NULL OR jsonb_typeof(body_delta) = 'object'),
        -- The send cap (SEC G6): the app's own limit (MESSAGE_TEXT_MAX, SendMessageInput.text), held
        -- here so a direct PostgREST insert is bounded like a send through the door, and an edit
        -- (comms.edit_message) like a send.
        CONSTRAINT dm_messages_body_length CHECK (char_length(body) <= 8000),
        CONSTRAINT dm_messages_reply_to_id_fkey
            FOREIGN KEY (reply_to_id) REFERENCES comms.dm_messages (id) ON DELETE SET NULL
);

CREATE TABLE comms.project_channels (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL,
    name text NOT NULL,
    stage_id uuid,
    visibility text NOT NULL DEFAULT 'project_all'::text,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    -- Soft removal (root CLAUDE.md §5). Set by projects.sanitize_single_room_topology when a room that
    -- carries history is retired by a switch to a Task or Session; an empty room is deleted instead.
    -- An archived room is never listed (the SELECT policy hides it) but its messages and files stay.
    archived_at timestamp with time zone,
    -- The team whose private room this is (PROJECTS CH2): a `team_private` room belongs to ONE hired
    -- team on one stage, and only that team's active members read it (comms.can_access_scope). Every
    -- other scope has none. Written only by comms.open_private_rooms.
    team_id uuid,
    CONSTRAINT project_channels_pkey PRIMARY KEY (id),
    CONSTRAINT project_channels_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects.projects(id),
    CONSTRAINT project_channels_team_id_fkey FOREIGN KEY (team_id) REFERENCES org.teams(id),
    CONSTRAINT ck_project_channels_team_room CHECK ((visibility = 'team_private') = (team_id IS NOT NULL))
);

CREATE TABLE comms.project_messages (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    channel_id uuid NOT NULL,
    sender_user_id uuid NOT NULL,
    body text NOT NULL,
    has_attachments boolean NOT NULL DEFAULT false,
    is_audio boolean NOT NULL DEFAULT false,
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        edited_at timestamp
    with
        time zone,
        deleted_at timestamp
    with
        time zone,
        -- Folded (0311): PII filter state during the protected phase.
        pii_masked boolean NOT NULL DEFAULT false,
        pii_categories text[] NOT NULL DEFAULT '{}'::text[],
        -- The body's inline formatting (Bold · Italic · Underline · Strikethrough) as a Quill Delta:
        -- the `{ ops }` envelope reduced to runs of text carrying those four marks and nothing else
        -- (MessageDeltaSchema, packages/types/projects/message-rich.ts). NULL is the unformatted
        -- message — the common case — and never an empty Delta.
        --
        -- The body is stored twice and the two must AGREE: the Delta's runs, joined, spell `body`
        -- exactly. `body` stays the one source of words — search, notification and inbox previews,
        -- link previews and the PII mask all read it and none of them has to learn what a Delta is —
        -- and the Delta only says how those words are dressed. The agreement is not a CHECK because
        -- spelling a Delta in SQL is a jsonb walk on every insert, and the rule is already held on
        -- both sides of the column: the send schemas refuse a payload whose Delta and text differ, and
        -- every read drops a Delta that does not spell the body it is about to show. So a stale Delta
        -- can cost a message its formatting, never put a word on screen the body does not contain.
        -- comms.tg_mask_message_pii NULLs it whenever it rewrites the body. The CHECK below pins only
        -- the envelope, so a scalar or a bare array cannot land in a column every reader parses.
        body_delta jsonb NULL,
        -- The message this one answers; its quote renders at the top of the reply. A SELF-reference
        -- rather than the polymorphic (message_table, message_id) pair the interaction tables use:
        -- that convention exists only because a reaction or a pin can hang off either message table,
        -- and a reply cannot — a channel message quotes a channel message, a DM quotes a DM — so
        -- there is exactly one possible parent and Postgres can hold the reference itself.
        --
        -- What a foreign key cannot say is "and in the SAME channel": a reply pointing into a room the
        -- reader may not be in would render a stranger's words as its quote. That half is
        -- comms.tg_guard_message_reply (00001300), a BEFORE trigger on this table.
        --
        -- ON DELETE SET NULL, although nothing in the product hard-deletes a message (deleted_at is the
        -- delete, and a soft-deleted original keeps this link — its quote then reads as unavailable).
        -- It exists so a privacy purge of an original is never blocked by somebody having replied.
        reply_to_id uuid NULL,
        CONSTRAINT project_messages_pkey PRIMARY KEY (id),
        CONSTRAINT project_messages_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES comms.project_channels (id),
        CONSTRAINT project_messages_sender_user_id_fkey FOREIGN KEY (sender_user_id) REFERENCES org.users_public (user_id),
        CONSTRAINT project_messages_body_delta_object
            CHECK (body_delta IS NULL OR jsonb_typeof(body_delta) = 'object'),
        -- The send cap (SEC G6), as on comms.dm_messages.
        CONSTRAINT project_messages_body_length CHECK (char_length(body) <= 8000),
        CONSTRAINT project_messages_reply_to_id_fkey
            FOREIGN KEY (reply_to_id) REFERENCES comms.project_messages (id) ON DELETE SET NULL
);

CREATE TABLE comms.project_channel_participants (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    channel_id uuid NOT NULL,
    profile_type public.profile_type NOT NULL,
    profile_id uuid NOT NULL,
    role text NOT NULL DEFAULT 'participant'::text,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT project_channel_participants_pkey PRIMARY KEY (id),
    CONSTRAINT project_channel_participants_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES comms.project_channels(id)
);

-- A person's read watermark in one project room (PRD-E13): the room twin of
-- comms.dm_participants.last_read_at. Its own table, because a room has no per-person row to carry
-- it: access to a room is derived from the project, the stage and the seat (comms.can_access_scope),
-- and comms.project_channel_participants is keyed by profile, not by the person who reads. No row =
-- never opened: comms.unread_rooms then counts from the reader's first lane mark on the engagement,
-- the baseline projects.get_nav_activity uses (00001145), so a person arriving on a project is not
-- shown every room's history as news. Written only by comms.mark_room_read, which moves it forward
-- and only past a newer message, so there is no client write policy (00002012) and no client write
-- grant (00002520).
CREATE TABLE comms.project_channel_reads (
    channel_id uuid NOT NULL,
    user_id uuid NOT NULL,
    last_read_at timestamp with time zone NOT NULL,
    CONSTRAINT project_channel_reads_pkey PRIMARY KEY (channel_id, user_id),
    CONSTRAINT project_channel_reads_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES comms.project_channels (id),
    CONSTRAINT project_channel_reads_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id)
);

CREATE TABLE comms.channel_files (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    channel_type text NOT NULL CHECK (
        channel_type IN ('project', 'dm')
    ),
    channel_id uuid NOT NULL,
    attachment_id uuid NOT NULL,
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        CONSTRAINT channel_files_pkey PRIMARY KEY (id),
        CONSTRAINT channel_files_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES files.items (id)
);

CREATE TABLE comms.message_attachments (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    message_table text NOT NULL CHECK (
        message_table IN (
            'comms.project_messages',
            'comms.dm_messages'
        )
    ),
    message_id uuid NOT NULL,
    attachment_id uuid NOT NULL,
    -- Decision #401: `link` grants a read only while the file is not `private` (files.fn_can_read).
    -- No UPDATE policy exists, so a stored mode is never rewritten into a permanent copy.
    mode comms.attachment_mode NOT NULL DEFAULT 'copy',
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
    -- The voice memo (CAS M18, PROJECTS CH4). Set on the one `copy` row whose file IS the message's
    -- recorded memo, by comms.send_message in the same transaction as the message, and on no other
    -- row. The feed rebuilds the player from them after a reload: the duration it prints and the
    -- amplitude envelope it draws (newest last, each sample 0..1, at most 512, matching
    -- MessageAudioSchema.peaks). No UPDATE policy exists, so the facts are written once.
    audio_duration_ms integer NULL,
    audio_peaks real[] NULL,
        CONSTRAINT message_attachments_pkey PRIMARY KEY (id),
        CONSTRAINT message_attachments_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES files.items (id),
        CONSTRAINT message_attachments_audio_pair
            CHECK ((audio_duration_ms IS NULL) = (audio_peaks IS NULL)),
        CONSTRAINT message_attachments_audio_copy
            CHECK (audio_duration_ms IS NULL OR mode = 'copy'),
        CONSTRAINT message_attachments_audio_duration
            CHECK (audio_duration_ms IS NULL OR audio_duration_ms >= 0),
        CONSTRAINT message_attachments_audio_peaks CHECK (
            audio_peaks IS NULL OR (
                cardinality(audio_peaks) <= 512
                AND (cardinality(audio_peaks) = 0 OR array_ndims(audio_peaks) = 1)
                AND array_position(audio_peaks, NULL) IS NULL
                AND 0 <= ALL (audio_peaks)
                AND 1 >= ALL (audio_peaks)
            )
        )
);

-- #region Message interactions — reactions, pins, favourites
-- All three follow the (message_table, message_id) polymorphic convention comms.message_attachments
-- already uses, so one table covers a project channel message and a DM alike. Like that table there
-- is no FK on message_id: Postgres cannot point a single column at two parents, and splitting each
-- of these into a project half and a DM half would double the tables and every query over them. The
-- CHECK on message_table is what keeps the discriminator honest.
--
-- These are toggles, not records, so un-reacting / un-pinning / un-favouriting deletes the row. That
-- is not the hard delete root CLAUDE.md section 5 forbids — no user-authored content is lost, the
-- message itself is untouched, and keeping tombstones would make the natural uniqueness keys below
-- unenforceable (you could never re-pin something you had once unpinned).

CREATE TABLE comms.message_reactions (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    message_table text NOT NULL CHECK (
        message_table IN (
            'comms.project_messages',
            'comms.dm_messages'
        )
    ),
    message_id uuid NOT NULL,
    user_id uuid NOT NULL,
    -- The grapheme itself, not a shortcode: the feed renders exactly what was picked. One of the set
    -- every picker offers (message_reactions_emoji_set below), never free text.
    emoji text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT message_reactions_pkey PRIMARY KEY (id),
    CONSTRAINT message_reactions_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    -- One person, one instance of a given emoji: the chip count is COUNT(*) over this key and the
    -- viewer mine flag is whether their own row exists, so a duplicate would inflate a number the
    -- reader interprets as "how many people".
    CONSTRAINT message_reactions_unique UNIQUE (message_table, message_id, user_id, emoji),
    -- One of the six reactions on offer, so this column can never carry words: free text here would be
    -- a second message body that no mask reads (COMMS MS5; SEC L7). The TS twin is REACTION_EMOJI
    -- (@projective/types/messaging reactions.ts), pinned in order by reactions.contract.test.ts.
    CONSTRAINT message_reactions_emoji_set CHECK (
        emoji = ANY (ARRAY['👍', '❤️', '😂', '🎉', '👀', '✅']::text[])
    )
);

-- One row per message whose reactions changed (PRD-E20): the stamp the live-update long-poll reads a
-- chat's reaction changes by (GET /api/messaging/since, services/messaging/live-changes.ts). Taking a
-- reaction back deletes its row, so the reactions keep no trace of a removal; this table does. Written
-- only by comms.tg_stamp_reaction_change (00001300) on every INSERT and DELETE of
-- comms.message_reactions, never by a client. Polymorphic like the reactions: no FK on message_id or
-- chat_id. No person in it, so account erasure has nothing here to scrub.
CREATE TABLE comms.message_reaction_changes (
    message_table text NOT NULL CHECK (
        message_table IN (
            'comms.project_messages',
            'comms.dm_messages'
        )
    ),
    message_id uuid NOT NULL,
    -- The message's conversation: its thread (dm_messages.thread_id) or its room
    -- (project_messages.channel_id), the column the long-poll asks by.
    chat_id uuid NOT NULL,
    -- The transaction's now() at the last add or removal; it never moves back.
    changed_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT message_reaction_changes_pkey PRIMARY KEY (message_table, message_id)
);

CREATE TABLE comms.message_pins (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    message_table text NOT NULL CHECK (
        message_table IN (
            'comms.project_messages',
            'comms.dm_messages'
        )
    ),
    message_id uuid NOT NULL,
    pinned_by_user_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT message_pins_pkey PRIMARY KEY (id),
    CONSTRAINT message_pins_pinned_by_user_id_fkey
        FOREIGN KEY (pinned_by_user_id) REFERENCES org.users_public (user_id),
    -- A pin is channel-wide, not per-viewer, so a message is either pinned or it is not. Two rows
    -- would put the same message in the sticky banner twice.
    CONSTRAINT message_pins_unique UNIQUE (message_table, message_id)
);

CREATE TABLE comms.message_favorites (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    message_table text NOT NULL CHECK (
        message_table IN (
            'comms.project_messages',
            'comms.dm_messages'
        )
    ),
    message_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT message_favorites_pkey PRIMARY KEY (id),
    CONSTRAINT message_favorites_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    -- The favourite mark is private to one reader, which is why it is a separate table from the
    -- channel-wide pin above and not a second column on it.
    CONSTRAINT message_favorites_unique UNIQUE (user_id, message_table, message_id)
);
-- #endregion

-- #region Message revisions — what an edit or a delete replaced (PROJECTS CH1)
-- One row per text a message stopped showing: the words an edit replaced, or the words a delete for
-- everyone removed. Written only by comms.edit_message and comms.delete_message (00001300), in the
-- same statement's transaction as the change, so a message's history is its revisions in order and
-- then its current row; the first revision is the original as it was stored (after the protected
-- phase's mask, which never kept the unmasked words). Append-only: comms.tg_message_revisions_append_only
-- (00001840) refuses every UPDATE, DELETE and TRUNCATE, the table owner's included.
--
-- Evidence, not a feature of the chat: no client reads it (RLS on, no policy, no grant, 00002520).
-- The dispute vault reads it through its definers, and an operator through
-- comms.get_message_revisions. How long a deleted message's words are kept is with counsel
-- (PROJECTS_BUILD_PROMPTS §0.3): nothing purges this table until that is ruled.
--
-- The (message_table, message_id) pair is the convention of the interaction tables above, with no
-- FK for the reason given there. `body` is NOT NULL because a message's body is.
CREATE TABLE comms.message_revisions (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    message_table text NOT NULL CHECK (
        message_table IN (
            'comms.project_messages',
            'comms.dm_messages'
        )
    ),
    message_id uuid NOT NULL,
    -- What replaced this text: an `edit` (the message's next revision or its current body follows)
    -- or the `delete` that left the message a tombstone (always its last revision).
    action text NOT NULL CHECK (action IN ('edit', 'delete')),
    body text NOT NULL,
    body_delta jsonb NULL,
    -- The mask state the text carried (comms.tg_mask_message_pii), so the vault shows a masked
    -- original as masked.
    pii_masked boolean NOT NULL DEFAULT false,
    -- When this text was written: the message's created_at for its original, else the edit that put
    -- it there (the message's edited_at at the time).
    authored_at timestamptz NOT NULL,
    -- clock_timestamp(), not now(): two edits in one transaction (a probe, a batch) still order.
    revised_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    revised_by uuid NOT NULL,
    CONSTRAINT message_revisions_pkey PRIMARY KEY (id),
    CONSTRAINT message_revisions_revised_by_fkey
        FOREIGN KEY (revised_by) REFERENCES org.users_public (user_id),
    CONSTRAINT message_revisions_body_delta_object
        CHECK (body_delta IS NULL OR jsonb_typeof(body_delta) = 'object')
);
-- #endregion

-- #region Notification engine — catalog (20260724090000_comms_notification_catalog.sql)
CREATE TABLE comms.notification_types (
    -- Canonical dotted `domain.event` key. This is what `comms.notifications.type` should carry.
    key text PRIMARY KEY,
    -- Historic / alternate keys that resolve to this row.
    aliases text[] NOT NULL DEFAULT '{}'::text[],
    category comms.notification_category NOT NULL,
    urgency comms.notification_urgency NOT NULL DEFAULT 'medium',
    default_channels comms.notification_channel[] NOT NULL DEFAULT ARRAY['in_app']::comms.notification_channel[],
    mandatory boolean NOT NULL DEFAULT false,
    overrides_quiet_hours boolean NOT NULL DEFAULT false,
    digestible boolean NOT NULL DEFAULT true,
    audit boolean NOT NULL DEFAULT false,
    group_window interval,
    action_url_template text,
    default_lead_time interval,
    description text NOT NULL DEFAULT '',
    enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT notification_types_key_format CHECK (key ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
    CONSTRAINT notification_types_marketing_never_mandatory CHECK (NOT (category = 'marketing' AND mandatory)),
    CONSTRAINT notification_types_channels_not_empty CHECK (array_length(default_channels, 1) >= 1)
);
-- #endregion

-- #region Notification engine — preferences (20260724091000_comms_notification_preferences.sql)
CREATE TABLE comms.notification_category_prefs (
    user_id uuid NOT NULL,
    category comms.notification_category NOT NULL,
    -- NULL = inherit the corresponding global toggle on comms.notification_prefs.
    in_app boolean,
    push boolean,
    email boolean,
    sms boolean,
    digest_frequency comms.digest_frequency,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT notification_category_prefs_pkey PRIMARY KEY (user_id, category),
    CONSTRAINT notification_category_prefs_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE
);

CREATE TABLE comms.notification_type_mutes (
    user_id uuid NOT NULL,
    type_key text NOT NULL,
    muted_until timestamptz,
    channels comms.notification_channel[],
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT notification_type_mutes_pkey PRIMARY KEY (user_id, type_key),
    CONSTRAINT notification_type_mutes_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE
);
-- #endregion

-- #region Notification engine — delivery & scheduling (20260724092000_comms_notification_delivery.sql)
CREATE TABLE comms.notification_deliveries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    notification_id uuid NOT NULL,
    user_id uuid NOT NULL,
    channel comms.notification_channel NOT NULL,
    status comms.delivery_status NOT NULL DEFAULT 'pending',
    device_token_id uuid,
    provider text,
    provider_ref text,
    attempts smallint NOT NULL DEFAULT 0,
    suppressed_reason text,
    error text,
    queued_at timestamptz,
    sent_at timestamptz,
    delivered_at timestamptz,
    failed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT notification_deliveries_notification_id_fkey
        FOREIGN KEY (notification_id) REFERENCES comms.notifications (id) ON DELETE CASCADE,
    CONSTRAINT notification_deliveries_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT notification_deliveries_device_token_id_fkey
        FOREIGN KEY (device_token_id) REFERENCES comms.device_tokens (id) ON DELETE SET NULL,
    CONSTRAINT notification_deliveries_attempts_check CHECK (attempts >= 0)
);

CREATE TABLE comms.notification_queue (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    type text NOT NULL,
    scheduled_for timestamptz NOT NULL,
    status comms.queue_status NOT NULL DEFAULT 'scheduled',
    dedupe_key text,
    title text NOT NULL,
    body text NOT NULL,
    entity_table text,
    entity_id uuid,
    context_type text,
    context_id uuid,
    actor_user_id uuid,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    group_key text,
    notification_id uuid,
    attempts smallint NOT NULL DEFAULT 0,
    last_error text,
    reason text NOT NULL DEFAULT 'scheduled',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT notification_queue_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT notification_queue_notification_id_fkey
        FOREIGN KEY (notification_id) REFERENCES comms.notifications (id) ON DELETE SET NULL,
    CONSTRAINT notification_queue_attempts_check CHECK (attempts >= 0)
);

CREATE TABLE comms.notification_digests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    period comms.digest_frequency NOT NULL,
    window_start timestamptz NOT NULL,
    window_end timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'pending',
    notification_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
    item_count integer NOT NULL DEFAULT 0,
    summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    sent_at timestamptz,
    -- The send (PROJECTS NO2): sends tried, the lease (a failed try also holds the row here until its
    -- 2^attempts-minute backoff ends), Resend's message id, the last error code (never an address or a
    -- body), and why a digest closed unsent.
    attempts smallint NOT NULL DEFAULT 0,
    claimed_until timestamptz,
    provider_ref text,
    last_error text,
    skipped_reason text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT notification_digests_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT notification_digests_status_check CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
    CONSTRAINT notification_digests_window_check CHECK (window_end > window_start),
    CONSTRAINT notification_digests_item_count_check CHECK (item_count >= 0),
    CONSTRAINT notification_digests_attempts_check CHECK (attempts >= 0)
);

CREATE TABLE comms.delivery_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    provider text NOT NULL,
    provider_event_id text NOT NULL,
    delivery_id uuid,
    event_type text NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    raw jsonb NOT NULL DEFAULT '{}'::jsonb,
    processed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT delivery_events_delivery_id_fkey
        FOREIGN KEY (delivery_id) REFERENCES comms.notification_deliveries (id) ON DELETE SET NULL
);

CREATE TABLE comms.channel_suppressions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    channel comms.notification_channel NOT NULL,
    destination text NOT NULL,
    user_id uuid,
    reason text NOT NULL,
    marketing_only boolean NOT NULL DEFAULT false,
    source_event_id uuid,
    lifted_at timestamptz,
    lifted_reason text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT channel_suppressions_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE SET NULL,
    CONSTRAINT channel_suppressions_source_event_id_fkey
        FOREIGN KEY (source_event_id) REFERENCES comms.delivery_events (id) ON DELETE SET NULL,
    CONSTRAINT channel_suppressions_channel_check CHECK (channel IN ('email', 'sms', 'push'))
);

-- Invitation mail opt-outs (PJ-17, Decision #753). An address that answered an INVITATION EMAIL from
-- its own link: mail a person on Projective caused to be sent to an address no account holds (a
-- project or stage invitation, PROJECTS NO1; a buyer's seat link, MK-61). Not a channel suppression:
-- that list's rows silence every category (a bounce) or Marketing alone (an unsubscribe), and either
-- would be wrong here, since this person may later sign up, ask for the newsletter or need their
-- account's security mail. This list stops invitation mail only, from anybody, to the address.
--
-- A hash (sha256 of the lowercased address, comms.fn_invite_mail_hash), so the list never keeps the
-- address it refuses: the rule scheduling.guest_mail_opt_outs follows. One row per (mail, reason), so
-- pressing either link again changes nothing and a wrong-recipient report is counted once; operators
-- count reports here (reason, mail_kind, created_at).
--   reason    stop (Stop these emails) · wrong_recipient (Not meant for you: also withdraws the offer)
--   mail_kind which queue the mail left from: project_invitation (projects.invitation_mail) ·
--             seat_share (MK-61's seat-link mail)
--   mail_id   that queue's row; no FK, because it names rows in more than one table
-- Read through comms.fn_invite_mail_blocked, written by comms.fn_record_invite_mail_opt_out from the
-- owning queue's service-role door. RLS on with no policy (00002001); nothing is ever deleted.
CREATE TABLE comms.invite_mail_opt_outs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    email_hash text NOT NULL,
    reason text NOT NULL,
    mail_kind text NOT NULL,
    mail_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_invite_mail_opt_outs_hash CHECK (email_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT ck_invite_mail_opt_outs_reason CHECK (reason IN ('stop', 'wrong_recipient')),
    CONSTRAINT ck_invite_mail_opt_outs_kind CHECK (mail_kind IN ('project_invitation', 'seat_share')),
    CONSTRAINT uq_invite_mail_opt_outs_mail UNIQUE (mail_kind, mail_id, reason)
);
-- #endregion

-- #region Messaging automation — auto-responses
CREATE TABLE comms.auto_responses (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    -- Per-rule switch, distinct from comms.notification_prefs.auto_responses_enabled: the master
    -- switch silences every rule at once, this one retires a single rule without deleting it.
    enabled boolean NOT NULL DEFAULT false,
    name text NOT NULL,
    trigger text NOT NULL,
    -- Scope columns, each meaningful for exactly one trigger. The CHECK below makes every other
    -- combination unrepresentable, so a rule can never claim to match a service while also carrying
    -- a keyword the matcher would then have to guess about. A service or product rule with no id
    -- answers every service request or product inquiry.
    service_id uuid,
    product_id uuid,
    keyword text,
    -- The condition a `status` rule answers during (comms.fn_auto_reply_status): notifications paused,
    -- in a calendar event or blackout, outside published working hours, or the rule's own dates.
    status_condition text,
    -- An optional window the rule is live in; a holiday rule must have both ends.
    starts_at timestamptz,
    ends_at timestamptz,
    -- The reply body, sent verbatim when ai_assist is false.
    message text NOT NULL,
    -- The reply's inline formatting (Decision #691): a normalised message Delta of the four marks
    -- (packages/types/projects/message-rich.ts) that spells `message`. comms.tg_dm_auto_reply copies it
    -- onto the sent dm_messages.body_delta, whose mask trigger drops it unless it still spells the
    -- body, so a stale or forged Delta can lose formatting but never show a word the body lacks.
    message_delta jsonb NULL,
    -- Forward-looking: hand this rule to the AI assistant instead of sending the stored body as
    -- written. Stored now so enabling the assistant later is a behaviour change, not a migration.
    ai_assist boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT auto_responses_pkey PRIMARY KEY (id),
    CONSTRAINT auto_responses_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT auto_responses_service_id_fkey
        FOREIGN KEY (service_id) REFERENCES marketplace.service_blueprints (id) ON DELETE CASCADE,
    CONSTRAINT auto_responses_trigger_check CHECK (
        trigger IN ('any', 'service', 'product', 'keyword', 'status', 'project_invitation')
    ),
    CONSTRAINT auto_responses_status_condition_check CHECK (
        status_condition IS NULL OR status_condition IN ('away', 'busy', 'out_of_hours', 'holiday')
    ),
    -- One trigger, one scope column populated. Without this a keyword rule with a NULL keyword is
    -- storable and the matcher has no defined behaviour for it.
    CONSTRAINT auto_responses_scope_check CHECK (
        (trigger IN ('any', 'project_invitation')
            AND service_id IS NULL AND product_id IS NULL AND keyword IS NULL AND status_condition IS NULL) OR
        (trigger = 'service' AND product_id IS NULL AND keyword IS NULL AND status_condition IS NULL) OR
        (trigger = 'product' AND service_id IS NULL AND keyword IS NULL AND status_condition IS NULL) OR
        (trigger = 'keyword' AND keyword IS NOT NULL
            AND service_id IS NULL AND product_id IS NULL AND status_condition IS NULL) OR
        (trigger = 'status' AND status_condition IS NOT NULL
            AND service_id IS NULL AND product_id IS NULL AND keyword IS NULL)
    ),
    CONSTRAINT auto_responses_window_check CHECK (
        starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at
    ),
    CONSTRAINT auto_responses_holiday_window_check CHECK (
        status_condition IS DISTINCT FROM 'holiday' OR (starts_at IS NOT NULL AND ends_at IS NOT NULL)
    ),
    CONSTRAINT auto_responses_message_delta_object
        CHECK (message_delta IS NULL OR jsonb_typeof(message_delta) = 'object')
);
-- #endregion
