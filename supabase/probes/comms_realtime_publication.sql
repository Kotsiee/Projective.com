-- =============================================================================================
-- Probe: no comms table is in the supabase_realtime publication (00002600; Decision #339, ruling
-- N2; CAS M7). Live chat is a long-poll of GET /api/messaging/since and the notification inbox
-- polls its summary, so nothing subscribes to comms over Realtime, and a published comms table
-- would stream private messages past the server. The projects tables the publication carries stay.
-- And the long-poll's change read (services/messaging/live-changes.ts: messages edited or deleted
-- in place after a mark, PROJECTS CH1) is backed by its four partial indexes (00004006), so every
-- look at an open chat is index probes, never a scan of the chat's history.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/comms_realtime_publication.sql
--
-- A clean run prints only PASS notices; any gap raises `FAIL …` and aborts.
-- =============================================================================================

BEGIN;

DO $$
DECLARE
    v_comms text;
    v_projects text[];
    v_kept constant text[] := ARRAY[
        'project_activity', 'project_stages', 'stage_assignments', 'stage_submissions'
    ];
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_publication p WHERE p.pubname = 'supabase_realtime') THEN
        RAISE EXCEPTION 'FAIL no supabase_realtime publication (is this a Supabase database?)';
    END IF;

    SELECT string_agg(t.tablename::text, ', ' ORDER BY t.tablename) INTO v_comms
      FROM pg_catalog.pg_publication_tables t
     WHERE t.pubname = 'supabase_realtime' AND t.schemaname = 'comms';
    IF v_comms IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL comms tables are in supabase_realtime: %', v_comms;
    END IF;
    RAISE NOTICE 'PASS no comms table is in supabase_realtime';

    SELECT coalesce(array_agg(t.tablename::text ORDER BY t.tablename), '{}') INTO v_projects
      FROM pg_catalog.pg_publication_tables t
     WHERE t.pubname = 'supabase_realtime' AND t.schemaname = 'projects';
    IF NOT (v_kept <@ v_projects) THEN
        RAISE EXCEPTION 'FAIL the projects tables left supabase_realtime: has %, needs %',
            v_projects, v_kept;
    END IF;
    RAISE NOTICE 'PASS the projects tables stay published: %', array_to_string(v_projects, ', ');
END $$;

DO $$
DECLARE
    v_index record;
    v_found integer := 0;
BEGIN
    FOR v_index IN
        SELECT w.name, w.tbl, w.chat, w.stamp, i.indexdef
          FROM (VALUES
                ('idx_dm_messages_thread_edited', 'dm_messages', 'thread_id', 'edited_at'),
                ('idx_dm_messages_thread_deleted', 'dm_messages', 'thread_id', 'deleted_at'),
                ('idx_project_messages_channel_edited', 'project_messages', 'channel_id', 'edited_at'),
                ('idx_project_messages_channel_deleted', 'project_messages', 'channel_id', 'deleted_at')
               ) AS w(name, tbl, chat, stamp)
          LEFT JOIN pg_catalog.pg_indexes i
            ON i.schemaname = 'comms' AND i.tablename = w.tbl AND i.indexname = w.name
    LOOP
        IF v_index.indexdef IS NULL THEN
            RAISE EXCEPTION 'FAIL comms.% has no index %', v_index.tbl, v_index.name;
        END IF;
        IF position(format('(%s, %s, id)', v_index.chat, v_index.stamp) IN v_index.indexdef) = 0
           OR position(format('WHERE (%s IS NOT NULL)', v_index.stamp) IN v_index.indexdef) = 0 THEN
            RAISE EXCEPTION 'FAIL % is not the partial (%, %, id) index: %',
                v_index.name, v_index.chat, v_index.stamp, v_index.indexdef;
        END IF;
        v_found := v_found + 1;
    END LOOP;
    RAISE NOTICE 'PASS the long-poll''s change read has its % partial indexes', v_found;
END $$;

ROLLBACK;
