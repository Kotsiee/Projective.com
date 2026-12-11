-- Indexes: comms notifications (from 20260724090000, 20260724091000, 20260724092000)
--          plus the messaging read/write paths.

-- Messaging had NO indexes at all beyond its primary keys, while the chat feed is
-- the platform's hottest read: it pages a channel newest-first and re-reads it on
-- every navigation. DESC matches the order the feed actually asks for, so the
-- cursor walk is an index scan rather than a sort over the channel's whole
-- history.
CREATE INDEX IF NOT EXISTS idx_project_messages_channel_recent
    ON comms.project_messages (channel_id, created_at DESC);

-- One private room per stage, scope and team (PROJECTS CH2): what makes comms.open_private_rooms
-- idempotent under concurrent seat moves (its INSERT … ON CONFLICT DO NOTHING). Archived rooms count,
-- so a retired room is never re-opened beside its history.
CREATE UNIQUE INDEX IF NOT EXISTS uq_project_channels_private_room
    ON comms.project_channels (stage_id, visibility, team_id) NULLS NOT DISTINCT
    WHERE visibility IN ('team_private', 'business_private');

-- The polymorphic attachment lookup. There is no foreign key on message_id —
-- Postgres cannot point one column at two parents — so the discriminator pair is
-- the only way in, and every rendered message asks it.
CREATE INDEX IF NOT EXISTS idx_message_attachments_message
    ON comms.message_attachments (message_table, message_id);

-- The reverse lookup: which messages one file was posted in. The preview modal's source-message
-- section and its "Go to message" ask it per opened file, and without this it scans every link row.
CREATE INDEX IF NOT EXISTS idx_message_attachments_attachment
    ON comms.message_attachments (attachment_id);

-- A message has at most one voice memo (CAS M18, PROJECTS CH4): the link row carrying its duration
-- and waveform. comms.send_message writes one; a second would give the feed two players to choose
-- between for one message.
CREATE UNIQUE INDEX IF NOT EXISTS uq_message_attachments_one_memo
    ON comms.message_attachments (message_table, message_id)
    WHERE audio_duration_ms IS NOT NULL;

-- The channel Files tab. Same shape, different vocabulary: this table
-- discriminates on the BARE 'project' / 'dm' pair, not the schema-qualified one
-- above.
CREATE INDEX IF NOT EXISTS idx_channel_files_channel
    ON comms.channel_files (channel_type, channel_id);

-- The inbox reads one person's conversations a folder at a time (Primary · Requests · Archived).
CREATE INDEX IF NOT EXISTS idx_dm_participants_folder
    ON comms.dm_participants (user_id, inbox_folder);

-- Membership checks, the roster and the reply-promotion trigger look a participant up by
-- (thread, person) through the index of UNIQUE dm_participants_thread_user_key (00000016).

-- A thread's newest messages: the inbox tail, the feed's keyset walk, and the request routing's
-- "has anything been said here yet" probe.
CREATE INDEX IF NOT EXISTS idx_dm_messages_thread_recent
    ON comms.dm_messages (thread_id, created_at DESC);

-- A sender's newest messages, one index per message table: the send throttle counts the last
-- minute's on every client send (comms.tg_limit_send_rate, SEC G6), and an account erasure finds the
-- person's messages by sender (org.fn_erase_account).
CREATE INDEX IF NOT EXISTS idx_project_messages_sender_recent
    ON comms.project_messages (sender_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dm_messages_sender_recent
    ON comms.dm_messages (sender_user_id, created_at DESC);

-- The messages of one chat changed in place after a mark: edited (edited_at) or deleted for everyone
-- (deleted_at, PROJECTS CH1). The live-update long-poll asks it of every open chat at every look
-- (GET /api/messaging/since, Decision #339 ruling N2; services/messaging/live-changes.ts), one probe
-- per stamp in its own order. Partial: only changed rows are indexed, so each is a few entries per
-- chat however long its history, and an unchanged chat costs one empty probe.
CREATE INDEX IF NOT EXISTS idx_dm_messages_thread_edited
    ON comms.dm_messages (thread_id, edited_at, id) WHERE edited_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dm_messages_thread_deleted
    ON comms.dm_messages (thread_id, deleted_at, id) WHERE deleted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_project_messages_channel_edited
    ON comms.project_messages (channel_id, edited_at, id) WHERE edited_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_project_messages_channel_deleted
    ON comms.project_messages (channel_id, deleted_at, id) WHERE deleted_at IS NOT NULL;

-- The messages of one chat whose reactions changed after a mark (PRD-E20): the long-poll's third probe
-- beside the two above, in the stamp's own order.
CREATE INDEX IF NOT EXISTS idx_message_reaction_changes_chat
    ON comms.message_reaction_changes (chat_id, changed_at, message_id);

-- A thread's `cht-` address resolves through the index of UNIQUE dm_threads_ref_key (00000016), and
-- comms.inbox_tails' k = 1 read through the summary's primary-key lookup, so neither needs one here.
-- A project's Private Messages group: the threads holding a message stamped with that project
-- (comms.tg_bind_dm_project). Most DMs carry none, so only stamped rows are indexed.
CREATE INDEX IF NOT EXISTS idx_dm_messages_project
    ON comms.dm_messages (project_id, thread_id)
    WHERE project_id IS NOT NULL;

-- Replies, looked up from the ORIGINAL's side. A reply's quote resolves its original by primary key,
-- so the feed needs nothing new; these serve the other direction — the self-FK's ON DELETE SET NULL,
-- which must find every reply pointing at a purged original and would otherwise scan the whole table
-- per deleted row, and any "replies to this message" read. Partial because almost no message is a
-- reply, so the NULLs would be nearly the entire index; `reply_to_id = $1` implies NOT NULL, so the
-- planner can still use it for the FK's own lookup.
CREATE INDEX IF NOT EXISTS idx_project_messages_reply_to
    ON comms.project_messages (reply_to_id)
    WHERE reply_to_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dm_messages_reply_to
    ON comms.dm_messages (reply_to_id)
    WHERE reply_to_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dm_messages_quote_event
    ON comms.dm_messages (quote_event_id)
    WHERE quote_event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notification_types_aliases ON comms.notification_types USING gin (aliases);
CREATE INDEX IF NOT EXISTS idx_notification_types_category ON comms.notification_types (category) WHERE enabled;
CREATE INDEX IF NOT EXISTS idx_notifications_user_feed
    ON comms.notifications (user_id, created_at DESC)
    WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
    ON comms.notifications (user_id, category)
    WHERE read_at IS NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_user_category
    ON comms.notifications (user_id, category, created_at DESC)
    WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_group
    ON comms.notifications (user_id, group_key, created_at DESC)
    WHERE group_key IS NOT NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_entity
    ON comms.notifications (entity_table, entity_id)
    WHERE entity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_context
    ON comms.notifications (context_type, context_id, created_at DESC)
    WHERE context_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_expiring
    ON comms.notifications (expires_at)
    WHERE expires_at IS NOT NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_escalation
    ON comms.notifications (created_at)
    WHERE read_at IS NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_type ON comms.notifications (type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notification_type_mutes_lookup
    ON comms.notification_type_mutes (user_id, type_key) INCLUDE (muted_until);
CREATE UNIQUE INDEX IF NOT EXISTS idx_device_tokens_user_token_live
    ON comms.device_tokens (user_id, token)
    WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_device_tokens_user_live
    ON comms.device_tokens (user_id, platform)
    WHERE revoked_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_deliveries_unique_target
    ON comms.notification_deliveries
       (notification_id, channel, COALESCE(device_token_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS idx_notification_deliveries_pending
    ON comms.notification_deliveries (channel, created_at)
    WHERE status IN ('pending', 'queued');
CREATE INDEX IF NOT EXISTS idx_notification_deliveries_notification
    ON comms.notification_deliveries (notification_id, channel);
CREATE INDEX IF NOT EXISTS idx_notification_deliveries_user
    ON comms.notification_deliveries (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_deliveries_provider_ref
    ON comms.notification_deliveries (provider, provider_ref)
    WHERE provider_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_queue_dedupe_live
    ON comms.notification_queue (dedupe_key)
    WHERE dedupe_key IS NOT NULL AND status IN ('scheduled', 'processing');
CREATE INDEX IF NOT EXISTS idx_notification_queue_due
    ON comms.notification_queue (scheduled_for)
    WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_notification_queue_user
    ON comms.notification_queue (user_id, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_notification_queue_entity
    ON comms.notification_queue (entity_table, entity_id)
    WHERE status = 'scheduled';
CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_digests_window
    ON comms.notification_digests (user_id, period, window_start);
CREATE INDEX IF NOT EXISTS idx_notification_digests_pending
    ON comms.notification_digests (created_at)
    WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_events_provider_unique
    ON comms.delivery_events (provider, provider_event_id);
CREATE INDEX IF NOT EXISTS idx_delivery_events_delivery
    ON comms.delivery_events (delivery_id, occurred_at DESC)
    WHERE delivery_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_delivery_events_unprocessed
    ON comms.delivery_events (created_at)
    WHERE processed_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_channel_suppressions_active
    ON comms.channel_suppressions (channel, lower(destination))
    WHERE lifted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_channel_suppressions_user
    ON comms.channel_suppressions (user_id)
    WHERE lifted_at IS NULL;
-- comms.fn_invite_mail_blocked's lookup (PJ-17, Decision #753).
CREATE INDEX IF NOT EXISTS idx_invite_mail_opt_outs_hash
    ON comms.invite_mail_opt_outs (email_hash);
-- "New inquiries for this item" (Decision #217(g)).
CREATE INDEX IF NOT EXISTS idx_dm_threads_subject_listing
    ON comms.dm_threads (subject_listing_id)
    WHERE subject_listing_id IS NOT NULL;
-- Entity channels (Decision #306): one live channel per name per entity — an archived one frees its
-- name — and one default per entity. The first also serves the console's list and the member sync,
-- which read an entity's channels by (owner_type, owner_entity_id).
CREATE UNIQUE INDEX IF NOT EXISTS uq_dm_threads_channel_slug
    ON comms.dm_threads (owner_type, owner_entity_id, slug)
    WHERE kind = 'entity_channel' AND archived_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_dm_threads_channel_default
    ON comms.dm_threads (owner_type, owner_entity_id)
    WHERE is_default;
CREATE INDEX IF NOT EXISTS idx_dm_threads_entity_channels
    ON comms.dm_threads (owner_type, owner_entity_id)
    WHERE kind = 'entity_channel';

-- A message's history (PROJECTS CH1): the vault and comms.get_message_revisions read one message's
-- revisions in order.
CREATE INDEX IF NOT EXISTS idx_message_revisions_message
    ON comms.message_revisions (message_id, revised_at);
