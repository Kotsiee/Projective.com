-- ============================================================================
-- 00001840 triggers comms
-- Consolidated verbatim from: 0311_e7_private_channels_pii_handover.sql, 20260724090000_comms_notification_catalog.sql, 20260724091000_comms_notification_preferences.sql, 20260724092000_comms_notification_delivery.sql, 20260724094000_comms_notification_rls_jobs.sql
-- ============================================================================

CREATE TRIGGER trg_mask_message_pii
    BEFORE INSERT OR UPDATE OF body, body_delta ON comms.project_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_message_pii();

-- On UPDATE as well, though no client UPDATE door exists on dm_messages today: the mask and the Delta
-- agreement (00001300) must not depend on that staying true.
CREATE TRIGGER trg_dm_messages_mask_pii
    BEFORE INSERT OR UPDATE OF body, body_delta ON comms.dm_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_dm_message_pii();

-- Tier 3's queue (T&S SN6): AFTER the row is stored, so Tier 2's mask has run and a send never waits on
-- Tier 3; a protected-phase message is queued (comms.tg_enqueue_tier3, 00001300).
CREATE TRIGGER trg_project_messages_enqueue_tier3
    AFTER INSERT OR UPDATE OF body ON comms.project_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_enqueue_tier3();

CREATE TRIGGER trg_dm_messages_enqueue_tier3
    AFTER INSERT OR UPDATE OF body ON comms.dm_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_enqueue_tier3();

CREATE TRIGGER trg_dm_messages_promote_on_reply
    BEFORE INSERT ON comms.dm_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.fn_promote_thread_on_reply();

-- Only comms.tg_dm_auto_reply marks a message automatic, and only the quote doors (00001177,
-- Decision #522) make one a quote card; a client write may do neither.
CREATE TRIGGER trg_dm_messages_derived
    BEFORE INSERT OR UPDATE ON comms.dm_messages
    FOR EACH ROW
    EXECUTE FUNCTION security.fn_guard_derived_columns('auto_response_id', 'quote_event_id');

-- Settings → Messaging away replies (00001300 §Auto-replies).
CREATE TRIGGER trg_dm_messages_auto_reply
    AFTER INSERT ON comms.dm_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_dm_auto_reply();

-- A reply's original must be in the reply's own channel / thread (00001300). On UPDATE as well as
-- INSERT, scoped to the two columns that could move a reply out of its room after the fact.
CREATE TRIGGER trg_project_messages_guard_reply
    BEFORE INSERT OR UPDATE OF reply_to_id, channel_id ON comms.project_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_guard_message_reply();

CREATE TRIGGER trg_dm_messages_guard_reply
    BEFORE INSERT OR UPDATE OF reply_to_id, thread_id ON comms.dm_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_guard_dm_message_reply();

-- The send throttle (T&S P2d, SEC G6; 00001300): a signed-in client's message past its sender's
-- `message_rate_per_minute` in the last 60 seconds, room messages and DMs counted together, is refused
-- PR429. INSERT only: an edit is not a send.
CREATE TRIGGER trg_project_messages_rate_limit
    BEFORE INSERT ON comms.project_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_limit_send_rate();

CREATE TRIGGER trg_dm_messages_rate_limit
    BEFORE INSERT ON comms.dm_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_limit_send_rate();

CREATE TRIGGER trg_notification_types_touch
    BEFORE UPDATE ON comms.notification_types
    FOR EACH ROW EXECUTE FUNCTION comms.fn_touch_updated_at();

CREATE TRIGGER trg_notifications_touch
    BEFORE UPDATE ON comms.notifications
    FOR EACH ROW EXECUTE FUNCTION comms.fn_touch_updated_at();

CREATE TRIGGER trg_notification_prefs_touch
    BEFORE UPDATE ON comms.notification_prefs
    FOR EACH ROW EXECUTE FUNCTION comms.fn_touch_updated_at();

CREATE TRIGGER trg_notification_category_prefs_touch
    BEFORE UPDATE ON comms.notification_category_prefs
    FOR EACH ROW EXECUTE FUNCTION comms.fn_touch_updated_at();

-- Turning Marketing email back on lifts a one-click unsubscribe (PRD-E16, 00001310 §11 (c)). Only a
-- write that names the email column and leaves Marketing on: a master toggle writes NULL.
CREATE TRIGGER trg_notification_category_prefs_marketing_resubscribe
    AFTER INSERT OR UPDATE OF email ON comms.notification_category_prefs
    FOR EACH ROW
    WHEN (NEW.category = 'marketing' AND NEW.email IS TRUE)
    EXECUTE FUNCTION comms.tg_lift_marketing_unsubscribe();

CREATE TRIGGER trg_notification_type_mutes_touch
    BEFORE UPDATE ON comms.notification_type_mutes
    FOR EACH ROW EXECUTE FUNCTION comms.fn_touch_updated_at();

CREATE TRIGGER trg_device_tokens_touch
    BEFORE UPDATE ON comms.device_tokens
    FOR EACH ROW EXECUTE FUNCTION comms.fn_touch_updated_at();

CREATE TRIGGER trg_notification_deliveries_touch
    BEFORE UPDATE ON comms.notification_deliveries
    FOR EACH ROW EXECUTE FUNCTION comms.fn_touch_updated_at();

CREATE TRIGGER trg_notification_queue_touch
    BEFORE UPDATE ON comms.notification_queue
    FOR EACH ROW EXECUTE FUNCTION comms.fn_touch_updated_at();

CREATE TRIGGER trg_notification_digests_touch
    BEFORE UPDATE ON comms.notification_digests
    FOR EACH ROW EXECUTE FUNCTION comms.fn_touch_updated_at();

CREATE TRIGGER on_notification_created_dispatch
    AFTER INSERT ON comms.notifications
    FOR EACH ROW EXECUTE FUNCTION comms.fn_dispatch_notification();

-- #region Direct-message shielding for under-18 accounts (Decision #208)
CREATE TRIGGER trg_dm_shield BEFORE INSERT ON comms.dm_participants
    FOR EACH ROW EXECUTE FUNCTION comms.trg_dm_shield();
CREATE TRIGGER trg_dm_shield BEFORE INSERT ON comms.dm_messages
    FOR EACH ROW EXECUTE FUNCTION comms.trg_dm_shield();
-- A block between the pair closes a DM or a service inquiry to new messages (Decision #749).
CREATE TRIGGER trg_dm_block_shield BEFORE INSERT ON comms.dm_messages
    FOR EACH ROW EXECUTE FUNCTION comms.trg_dm_block_shield();
-- #endregion

-- #region Entity channels (Decision #306, 00001300)
-- A channel's people are its entity's active members: seeded when the channel is created, joined and
-- left as memberships become and stop being active. Every entity gets its `general` when it is created.
CREATE TRIGGER trg_entity_channel_seed_members
    AFTER INSERT ON comms.dm_threads
    FOR EACH ROW WHEN (NEW.kind = 'entity_channel')
    EXECUTE FUNCTION comms.tg_entity_channel_seed_members();

CREATE TRIGGER trg_team_member_channels
    AFTER INSERT OR UPDATE OF status ON org.team_members
    FOR EACH ROW EXECUTE FUNCTION comms.tg_entity_member_channels('team');

CREATE TRIGGER trg_business_member_channels
    AFTER INSERT OR UPDATE OF status ON org.business_members
    FOR EACH ROW EXECUTE FUNCTION comms.tg_entity_member_channels('business');

CREATE TRIGGER trg_team_default_channel
    AFTER INSERT ON org.teams
    FOR EACH ROW EXECUTE FUNCTION comms.tg_entity_default_channel('team');

CREATE TRIGGER trg_business_default_channel
    AFTER INSERT ON org.business_profiles
    FOR EACH ROW EXECUTE FUNCTION comms.tg_entity_default_channel('business');
-- #endregion

-- #region The inbox read model and project-stamped DMs (Decision #339 ruling N1, 00001300)
-- BEFORE INSERT, and named to sort before trg_dm_messages_mask_pii: triggers of one timing fire in name
-- order, and the mask must read the project this one settles.
CREATE TRIGGER trg_dm_messages_bind_project
    BEFORE INSERT ON comms.dm_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_bind_dm_project();

CREATE TRIGGER trg_dm_messages_thread_summary
    AFTER INSERT ON comms.dm_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_dm_thread_summary();

-- Only comms.tg_dm_thread_summary moves a thread's summary, and only comms.tg_arm_dm_window and
-- comms.fn_rearm_dm_window its marketplace window (T&S P2b); a client write may not.
CREATE TRIGGER trg_dm_threads_derived
    BEFORE INSERT OR UPDATE ON comms.dm_threads
    FOR EACH ROW
    EXECUTE FUNCTION security.fn_guard_derived_columns(
        'last_message_at', 'last_message_id', 'marketplace_window_armed_at', 'marketplace_window_until'
    );

-- A person joining a conversation arms its marketplace window when they and someone in it were not
-- connected then (T&S P2b, Decision #622 (C)).
CREATE TRIGGER trg_dm_participants_arm_window
    AFTER INSERT ON comms.dm_participants
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_arm_dm_window();
-- #endregion

-- #region Message revisions are append-only (PROJECTS CH1, 00001300)
-- A revision is evidence: no row of comms.message_revisions is ever changed or removed, by anyone,
-- the table owner included, save the one change an account erasure makes to its words (the function's
-- note, Decision #616). TRUNCATE fires no row trigger, so it has its own statement trigger.
CREATE TRIGGER trg_message_revisions_append_only
    BEFORE UPDATE OR DELETE ON comms.message_revisions
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_message_revisions_append_only();

CREATE TRIGGER trg_message_revisions_no_truncate
    BEFORE TRUNCATE ON comms.message_revisions
    FOR EACH STATEMENT
    EXECUTE FUNCTION comms.tg_message_revisions_append_only();
-- #endregion

-- #region Message notices (COMMS MS4, 00001300)
-- A message tells its readers through the notification engine (comms.tg_notify_message). Named to fire
-- after every other AFTER INSERT trigger on its table (one timing fires in name order), so the notice
-- reads the conversation as its message left it.
CREATE TRIGGER trg_dm_messages_zz_notify
    AFTER INSERT ON comms.dm_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_notify_message();

CREATE TRIGGER trg_project_messages_zz_notify
    AFTER INSERT ON comms.project_messages
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_notify_message();
-- #endregion

-- #region Reaction notices (COMMS MS5, 00001300)
-- A reaction to someone else's message tells its author (comms.tg_notify_reaction). A toggle that
-- re-adds an existing reaction inserts nothing (ON CONFLICT DO NOTHING), so it tells nobody again.
CREATE TRIGGER trg_message_reactions_notify
    AFTER INSERT ON comms.message_reactions
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_notify_reaction();
-- #endregion

-- #region Reaction changes for the live-update long-poll (PRD-E20, 00001300)
-- Every add and every removal stamps its message (comms.tg_stamp_reaction_change), so an open chat
-- redraws the counts without a reload. A re-add of an existing reaction inserts nothing, so it stamps
-- nothing either.
CREATE TRIGGER trg_message_reactions_stamp_change
    AFTER INSERT OR DELETE ON comms.message_reactions
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_stamp_reaction_change();
-- #endregion

-- #region [protected-surfaces] A group's name and a sent file's name (T&S P2c; Decision #742; 00001300)
-- A group conversation's name is masked while the conversation is protected and queued for Tier 3
-- (comms.tg_mask_protected_surface); never an entity channel's. Named to fire after
-- trg_dm_threads_derived.
CREATE TRIGGER trg_dm_threads_mask_protected
    BEFORE INSERT OR UPDATE OF title ON comms.dm_threads
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

-- A quote rides its pair's conversation (marketplace.fn_quote_event posts each move there), so its
-- words are masked as the pair reads them (PRD-D21): every contact and financial detail while the pair
-- is protected or was never connected, the quote itself opening their window (comms.fn_pair_mask_scope),
-- the financial ones otherwise. An offer is masked before trg_quote_offers_stamp hashes its terms, so
-- the hash is of what the buyer reads and accepts.
CREATE TRIGGER trg_quote_requests_mask_protected
    BEFORE INSERT OR UPDATE OF scope, timeline, answers, decline_reason ON marketplace.quote_requests
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

CREATE TRIGGER trg_quote_offers_mask_protected
    BEFORE INSERT ON marketplace.quote_offers
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_mask_protected_surface();

-- A name is written before anyone is seated, so it is asked about again once a statement seats people
-- (comms.tg_dm_participants_mask_title). A statement trigger, so it runs after trg_dm_participants_arm_window
-- has armed the window for every row.
CREATE TRIGGER trg_dm_participants_mask_title
    AFTER INSERT ON comms.dm_participants
    REFERENCING NEW TABLE AS added
    FOR EACH STATEMENT
    EXECUTE FUNCTION comms.tg_dm_participants_mask_title();

-- A file sent into a protected conversation joins Tier 3's queue for its name (comms.tg_enqueue_tier3_file;
-- a ticket's and a submission's files in 00001850 and 00001820).
CREATE TRIGGER trg_message_attachments_enqueue_tier3
    AFTER INSERT ON comms.message_attachments
    FOR EACH ROW
    EXECUTE FUNCTION comms.tg_enqueue_tier3_file();
-- #endregion
