-- =============================================================================================
-- Probe: every counterparty-visible text in the protected phase is masked, and its financial details in
-- every phase (T&S P2c; SEC L7, T3-3; Decision #340 ruling T2; Decision #742 and its ruled flag (a)).
--   1. Schema and doors: one mask trigger per surface; the masks, the predicate and the enqueue are no
--      client's; the three doors are signed-in only; the queue, the subject list and the refusal
--      counter take the new kinds.
--   2. A ticket: its title, description (a number split across formatting runs too), checklist item
--      (a wa.me link) and due-date note are stored masked inside the phase; a checklist's ids and the
--      people it names are left alone; it is queued for Tier 3, 'near_miss', and a clean one
--      'unmasked'; an edit that changes nothing a reader sees is not queued again.
--   3. A submission's notes ("send the source to me@x.com") and its review feedback, and a revision
--      request's reason, are stored masked and queued, the submission and its feedback apart.
--   4. A group's name: refused at the door (22023, HINT protected_copy, the categories in DETAIL) when
--      the group is protected (the categories the mask took), stored masked when written another way,
--      stored as written once the window has lapsed but for a payment link; an entity channel's name is
--      never masked or queued.
--   5. An engagement's calendar entry: title and agenda masked and queued; a cohort sitting's title
--      masked; an entry on someone's own schedule is stored as written.
--   6. A file sent into a protected room or put on a ticket: the person it reached reads its name
--      masked (its extension kept), through comms.attachment_names and comms.message_file_details; its
--      owner reads it as written, and the library row is never changed; a stranger reads nothing; it is
--      queued 'file'.
--   7. Tier 3's window answers a surface row alone: one row, the subject, its author and the text its
--      reader sees.
--   8. Tier 1's door answers the same scope for a party ('all' inside the phase) and refuses anyone else.
--   9. After the Unlock a contact detail is stored as written on every surface and nothing is queued; the
--      attachment's name reads as written; Tier 1's door answers 'financial'; a personal project is never
--      masked, and its door answers 'none'.
--  10. After the Unlock a financial detail is still stored masked on every surface (an IBAN, bank details,
--      a card split across formatting runs, a payment link), the contact details beside it as written,
--      and nothing is queued; a file shared then reads with its IBAN masked and its email as written
--      (Decision #742 (a), extending #683's "Financial always, contact unlocks").
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/protected_surfaces.sql
-- A clean run prints only PASS notices; any gap raises `FAIL …` and aborts.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;

-- #region 0. Helpers (as postgres)
CREATE FUNCTION pg_temp.ok(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL %', p_what;
    END IF;
    RAISE NOTICE 'PASS %', p_what;
END;
$$;

-- The SQLSTATE a statement raises, with its HINT and DETAIL ('22023/protected_copy/email'), or NULL.
CREATE FUNCTION pg_temp.refused(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_hint text;
    v_detail text;
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT, v_detail = PG_EXCEPTION_DETAIL;
    RETURN SQLSTATE || COALESCE('/' || NULLIF(v_hint, ''), '') || COALESCE('/' || NULLIF(v_detail, ''), '');
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text), pg_temp.refused(text) TO authenticated, anon;

-- Act as a signed-in person (or nobody) for the rest of the transaction (auth.uid()).
CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims',
        CASE WHEN p_user IS NULL THEN '{}' ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END,
        true);
$$;

-- A fresh adult with no ties to anyone, with a freelancer profile so a seat can name them.
CREATE FUNCTION pg_temp.person(p_tag text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v uuid := gen_random_uuid();
BEGIN
    INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, email_confirmed_at)
    VALUES (v, 'p2c-probe-' || v || '@projective.invalid', 'authenticated', 'authenticated', '{}'::jsonb, now());
    INSERT INTO org.users_public (user_id, username, dob, first_name, last_name, visibility)
    VALUES (v, 'p2cprobe_' || p_tag || '_' || left(replace(v::text, '-', ''), 10), DATE '1990-01-01',
            'Probe', upper(p_tag), 'public');
    INSERT INTO org.freelancer_profiles (user_id) VALUES (v);
    RETURN v;
END;
$$;

CREATE FUNCTION pg_temp.slug(p_prefix text) RETURNS text LANGUAGE sql AS $$
    SELECT p_prefix || translate(substr(md5(gen_random_uuid()::text), 1, 10), '01', '23');
$$;

-- The queue row of a surface row, as postgres sees it.
CREATE FUNCTION pg_temp.queued(p_kind text, p_id uuid) RETURNS text LANGUAGE sql AS $$
    SELECT q.reason FROM ops.moderation_queue q WHERE q.message_kind = p_kind AND q.message_id = p_id;
$$;
-- #endregion

-- #region 1. Schema and doors
SELECT pg_temp.ok((SELECT count(*) FROM pg_trigger t
                    WHERE NOT t.tgisinternal
                      AND (t.tgrelid, t.tgname) IN (
                          ('comms.dm_threads'::regclass, 'trg_dm_threads_mask_protected'),
                          ('projects.tickets'::regclass, 'trg_ticket_mask_protected'),
                          ('projects.stage_submissions'::regclass, 'trg_submission_mask_protected'),
                          ('projects.stage_revision_requests'::regclass, 'trg_revision_request_mask_protected'),
                          ('scheduling.events'::regclass, 'trg_event_mask_protected'),
                          ('projects.session_events'::regclass, 'trg_session_event_mask_protected'))
                      AND t.tgfoid = 'comms.tg_mask_protected_surface()'::regprocedure) = 6,
    '1a one BEFORE mask trigger per surface, all on comms.tg_mask_protected_surface');

DO $$
DECLARE
    v_fn text;
BEGIN
    FOREACH v_fn IN ARRAY ARRAY[
        'comms.fn_surface_is_protected(uuid,uuid,uuid)', 'comms.fn_surface_mask_scope(uuid,uuid,uuid)',
        'comms.fn_mask_scoped(text,text)', 'comms.fn_mask_protected(uuid,uuid,uuid,text)',
        'comms.fn_markup_shown_text(text)', 'comms.fn_mask_markup(text,text)', 'comms.fn_jsonb_is_identifier(text)',
        'comms.fn_mask_jsonb(jsonb,text,text)', 'comms.fn_jsonb_text(jsonb)', 'comms.fn_mask_file_name(text,text)',
        'comms.fn_file_shared_scope(uuid)', 'comms.fn_reader_file_name(files.items,text)',
        'comms.fn_enqueue_tier3_surface(text,uuid,boolean)', 'comms.tg_mask_protected_surface()',
        'comms.tg_dm_participants_mask_title()', 'comms.tg_enqueue_tier3_file()',
        'ops.fn_tier3_surface(text,uuid)'
    ] LOOP
        PERFORM pg_temp.ok(NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
                           AND NOT has_function_privilege('anon', v_fn, 'EXECUTE'),
            format('1b %s is no client''s', v_fn));
    END LOOP;
    FOREACH v_fn IN ARRAY ARRAY[
        'comms.fn_write_mask_scope(text,uuid)', 'comms.attachment_names(uuid[])',
        'comms.fn_attachment_display_name(uuid)'
    ] LOOP
        PERFORM pg_temp.ok(has_function_privilege('authenticated', v_fn, 'EXECUTE')
                           AND NOT has_function_privilege('anon', v_fn, 'EXECUTE'),
            format('1c %s is a signed-in door only', v_fn));
    END LOOP;
END $$;

SELECT pg_temp.ok(
    (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conname = 'moderation_queue_kind_check')
        ~ 'conversation.*ticket.*stage_submission.*submission_feedback.*revision_request.*scheduling_event.*file'
    AND (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conname = 'reports_subject_type_check')
        ~ 'conversation.*ticket.*submission_feedback.*revision_request.*scheduling_event'
    AND (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conname = 'refusal_counts_surface_check')
        ~ 'ticket.*submission.*revision.*event.*conversation',
    '1d the queue, the report subjects and the refusal counter take the surfaces');

SELECT pg_temp.ok((SELECT count(*) FROM pg_trigger t
                    WHERE NOT t.tgisinternal
                      AND t.tgfoid = 'comms.tg_enqueue_tier3_file()'::regprocedure
                      AND t.tgrelid IN ('comms.message_attachments'::regclass, 'projects.ticket_attachments'::regclass,
                                        'projects.submission_files'::regclass)) = 3
                  AND EXISTS (SELECT 1 FROM pg_trigger t
                               WHERE t.tgrelid = 'comms.dm_participants'::regclass
                                 AND t.tgfoid = 'comms.tg_dm_participants_mask_title()'::regprocedure),
    '1e a shared file queues its name from all three link tables; seating a group re-reads its name');
-- #endregion

-- #region Fixtures: a client, a seated freelancer, two strangers and a protected brief
DO $$
DECLARE
    v_client uuid := pg_temp.person('client');
    v_fl uuid := pg_temp.person('fl');
    v_x uuid := pg_temp.person('x');
    v_y uuid := pg_temp.person('y');
    v_project uuid := gen_random_uuid();
    v_stage uuid;
    v_room uuid;
BEGIN
    INSERT INTO projects.projects (id, owner_user_id, title, status, visibility, currency, budget_type)
    VALUES (v_project, v_client, 'P2c probe brief', 'active', 'public', 'USD', 'fixed_price');
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v_project, 'Build', 1)
    RETURNING id INTO v_stage;
    INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, status)
    VALUES (v_stage, 'freelancer', v_fl, v_client, 'accepted');
    -- The stage's room, as projects.add_stage opens it for the stage rather than its author.
    INSERT INTO comms.project_channels (project_id, stage_id, name, visibility)
    VALUES (v_project, v_stage, 'Build', 'stage_all')
    RETURNING id INTO v_room;

    PERFORM set_config('probe.client', v_client::text, true);
    PERFORM set_config('probe.fl', v_fl::text, true);
    PERFORM set_config('probe.x', v_x::text, true);
    PERFORM set_config('probe.y', v_y::text, true);
    PERFORM set_config('probe.project', v_project::text, true);
    PERFORM set_config('probe.stage', v_stage::text, true);
    PERFORM set_config('probe.room', v_room::text, true);
    PERFORM pg_temp.ok(projects.is_protected_phase(v_project)
                       AND comms.fn_surface_is_protected(v_project, NULL, v_fl),
        '0a the brief is in the protected phase');
END $$;
-- #endregion

-- #region 2. A ticket
DO $$
DECLARE
    v_project uuid := current_setting('probe.project')::uuid;
    v_stage uuid := current_setting('probe.stage')::uuid;
    v_fl uuid := current_setting('probe.fl')::uuid;
    v_item uuid := gen_random_uuid();
    v_t uuid;
    v_clean uuid;
    r projects.tickets;
BEGIN
    PERFORM pg_temp.act(current_setting('probe.client')::uuid);
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, tasks)
    VALUES (v_project, v_stage, 'Mail probe@example.com',
            jsonb_build_object('html', '<p>Ring <b>+44 7700</b> 900123 or <a href="mailto:probe@example.com">mail me</a></p>'),
            'Ring +44 7700 900123',
            jsonb_build_array(jsonb_build_object('id', v_item, 'text', 'Text me: wa.me/447700900123', 'done', false,
                                                 'completed_by', jsonb_build_array(v_fl))))
    RETURNING * INTO r;
    v_t := r.id;
    PERFORM set_config('probe.ticket', v_t::text, true);
    PERFORM pg_temp.ok(r.title = 'Mail [email hidden]', format('2a a ticket''s title is stored masked (%L)', r.title));
    PERFORM pg_temp.ok(r.text_description !~ '7700' AND r.text_description LIKE '%[phone hidden]%',
        format('2b its text description is stored masked (%L)', r.text_description));
    PERFORM pg_temp.ok(r.description ->> 'html' !~ '900123' AND r.description ->> 'html' !~ 'probe@example'
                       AND r.description ->> 'html' LIKE '<p>%',
        format('2c its description is masked, a number split across formatting runs too (%L)', r.description ->> 'html'));
    PERFORM pg_temp.ok(r.tasks -> 0 ->> 'text' !~ 'wa\.me' AND r.tasks -> 0 ->> 'text' !~ '447700900123',
        format('2d its checklist item''s wa.me link is masked (%L)', r.tasks -> 0 ->> 'text'));
    PERFORM pg_temp.ok((r.tasks -> 0 ->> 'id')::uuid = v_item AND (r.tasks -> 0 -> 'completed_by' ->> 0)::uuid = v_fl
                       AND (r.tasks -> 0 ->> 'done')::boolean = false,
        '2e the checklist keeps its ids, the people it names and its ticks');
    PERFORM pg_temp.ok(pg_temp.queued('ticket', v_t) = 'near_miss', '2f the ticket is queued for Tier 3, near_miss');

    UPDATE projects.tickets SET due_date_proposed = current_date + 7, due_date_proposed_at = now(),
                                due_date_proposed_by = v_fl, due_date_proposed_note = 'or ping me on t.me/probehandle'
     WHERE id = v_t RETURNING * INTO r;
    PERFORM pg_temp.ok(r.due_date_proposed_note !~ 't\.me/probehandle',
        format('2g a due-date note is stored masked (%L)', r.due_date_proposed_note));

    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description)
    VALUES (v_project, v_stage, 'Wire up the header', '{"html":"<p>Clean</p>"}', 'Clean')
    RETURNING id INTO v_clean;
    PERFORM pg_temp.ok(pg_temp.queued('ticket', v_clean) = 'unmasked', '2h a clean ticket is queued, unmasked');
    DELETE FROM ops.moderation_queue WHERE message_kind = 'ticket' AND message_id = v_clean;
    UPDATE projects.tickets SET title = title WHERE id = v_clean;
    PERFORM pg_temp.ok(pg_temp.queued('ticket', v_clean) IS NULL,
        '2i an edit that changes nothing a reader sees is not queued again');
    UPDATE projects.tickets SET title = 'Wire up the footer' WHERE id = v_clean;
    PERFORM pg_temp.ok(pg_temp.queued('ticket', v_clean) = 'unmasked', '2j an edit that does is queued again');
END $$;
-- #endregion

-- #region 3. A submission, its review and a revision request
DO $$
DECLARE
    v_stage uuid := current_setting('probe.stage')::uuid;
    v_t uuid := current_setting('probe.ticket')::uuid;
    v_fl uuid := current_setting('probe.fl')::uuid;
    v_client uuid := current_setting('probe.client')::uuid;
    s projects.stage_submissions;
    v_reason text;
    v_rev uuid;
BEGIN
    PERFORM pg_temp.act(v_fl);
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, notes, description, status)
    VALUES (v_stage, v_t, v_fl, 'v1', 'send the source to me@x.com',
            '{"html":"<p>Or call 07700 900123</p>"}', 'pending_review')
    RETURNING * INTO s;
    PERFORM set_config('probe.submission', s.id::text, true);
    PERFORM pg_temp.ok(s.notes = 'send the source to [email hidden]', format('3a a submission''s notes are stored masked (%L)', s.notes));
    PERFORM pg_temp.ok(s.description ->> 'html' !~ '900123', format('3b its description is stored masked (%L)', s.description ->> 'html'));
    PERFORM pg_temp.ok(pg_temp.queued('stage_submission', s.id) = 'near_miss'
                       AND pg_temp.queued('submission_feedback', s.id) IS NULL,
        '3c the submission is queued; it has no feedback to queue yet');

    PERFORM pg_temp.act(v_client);
    UPDATE projects.stage_submissions SET feedback = '{"global":"Great, email the files to probe@example.com"}',
                                          reviewed_by = v_client
     WHERE id = s.id RETURNING * INTO s;
    PERFORM pg_temp.ok(s.feedback ->> 'global' = 'Great, email the files to [email hidden]',
        format('3d its review feedback is stored masked (%L)', s.feedback ->> 'global'));
    PERFORM pg_temp.ok(pg_temp.queued('submission_feedback', s.id) = 'near_miss',
        '3e the feedback is queued apart, near_miss');

    INSERT INTO projects.stage_revision_requests (project_stage_id, ticket_id, requested_by, request_type, reason, status, submission_id)
    VALUES (v_stage, v_t, v_client, 'revision', 'Call me on 07700 900123 instead', 'open', s.id)
    RETURNING id, reason INTO v_rev, v_reason;
    PERFORM set_config('probe.revision', v_rev::text, true);
    PERFORM pg_temp.ok(v_reason !~ '900123', format('3f a revision request''s reason is stored masked (%L)', v_reason));
    PERFORM pg_temp.ok(pg_temp.queued('revision_request', v_rev) = 'near_miss', '3g the revision request is queued');
END $$;
-- #endregion

-- #region 4. A group's name, and an entity channel's
DO $$
DECLARE
    v_fl uuid := current_setting('probe.fl')::uuid;
    v_x uuid := current_setting('probe.x')::uuid;
    v_y uuid := current_setting('probe.y')::uuid;
    v_g uuid;
    v_g2 uuid;
    v_title text;
    v_out text;
    v_channel uuid;
BEGIN
    PERFORM pg_temp.act(v_fl);
    v_out := pg_temp.refused(format('SELECT comms.create_group_thread(%L, ARRAY[%L]::uuid[])',
                                    'Probe crew probe@example.com', v_x));
    PERFORM pg_temp.ok(v_out = '22023/protected_copy/email',
        format('4a a protected group''s name with an email is refused at the door (%s)', v_out));
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM comms.dm_threads t WHERE t.title LIKE 'Probe crew%'),
        '4b and nothing of it is stored');

    v_g := comms.create_group_thread('Probe crew', ARRAY[v_x]);
    PERFORM set_config('probe.group', v_g::text, true);
    PERFORM pg_temp.ok((SELECT t.title FROM comms.dm_threads t WHERE t.id = v_g) = 'Probe crew'
                       AND pg_temp.queued('conversation', v_g) = 'unmasked',
        '4c a clean name is stored as written and queued');

    -- Written another way (Tier 2 alone): named before anyone is seated, asked again once they are.
    INSERT INTO comms.dm_threads (kind, title, created_by_user_id) VALUES ('group', 'Probe two probe@example.com', v_fl)
    RETURNING id, title INTO v_g2, v_title;
    INSERT INTO comms.dm_participants (thread_id, user_id) VALUES (v_g2, v_fl), (v_g2, v_y);
    SELECT t.title INTO v_title FROM comms.dm_threads t WHERE t.id = v_g2;
    PERFORM pg_temp.ok(v_title = 'Probe two [email hidden]' AND pg_temp.queued('conversation', v_g2) = 'near_miss',
        format('4d a group named before its people are seated is masked once they are (%L)', v_title));

    -- The window lapses: the group is no longer protected, and a new name is stored as written.
    UPDATE comms.dm_threads SET marketplace_window_armed_at = now() - interval '40 days',
                                marketplace_window_until = now() - interval '10 days'
     WHERE id = v_g2;
    DELETE FROM ops.moderation_queue WHERE message_kind = 'conversation' AND message_id = v_g2;
    UPDATE comms.dm_threads SET title = 'Probe two probe@example.com' WHERE id = v_g2 RETURNING title INTO v_title;
    PERFORM pg_temp.ok(v_title = 'Probe two probe@example.com' AND pg_temp.queued('conversation', v_g2) IS NULL,
        format('4e once the window has lapsed a name is stored as written, not queued (%L)', v_title));

    SELECT t.id INTO v_channel FROM comms.dm_threads t WHERE t.kind = 'entity_channel' ORDER BY t.id LIMIT 1;
    IF v_channel IS NULL THEN RAISE EXCEPTION 'FAIL no fixture: no entity channel'; END IF;
    UPDATE comms.dm_threads SET title = 'studio probe@example.com' WHERE id = v_channel RETURNING title INTO v_title;
    PERFORM pg_temp.ok(v_title = 'studio probe@example.com' AND pg_temp.queued('conversation', v_channel) IS NULL,
        '4f an entity channel''s name is never masked or queued');
    PERFORM pg_temp.ok(NOT comms.fn_surface_is_protected(NULL, v_channel, v_fl)
                       AND comms.fn_surface_mask_scope(NULL, v_channel, v_fl) = 'none', '4g nor protected');

    -- A financial detail is masked in every phase (Decision #742 (a)).
    UPDATE comms.dm_threads SET title = 'Probe two, tip paypal.me/probehandle' WHERE id = v_g2 RETURNING title INTO v_title;
    PERFORM pg_temp.ok(v_title = 'Probe two, tip [link hidden]' AND pg_temp.queued('conversation', v_g2) IS NULL,
        format('4h once the window has lapsed a payment link in a name is still stored masked, not queued (%L)', v_title));
    UPDATE comms.dm_threads SET title = 'studio paypal.me/probehandle' WHERE id = v_channel RETURNING title INTO v_title;
    PERFORM pg_temp.ok(v_title = 'studio paypal.me/probehandle',
        '4i an entity channel''s name keeps even a payment link: no counterparty reads it');
    PERFORM pg_temp.act(v_fl);
    v_out := pg_temp.refused(format('SELECT comms.create_group_thread(%L, ARRAY[%L]::uuid[])',
                                    'Probe crew GB82WEST12345698765432 probe@example.com', v_x));
    PERFORM pg_temp.ok(v_out = '22023/protected_copy/email,iban',
        format('4j a refusal names every category the mask took (%s)', v_out));
END $$;
-- #endregion

-- #region 5. Calendar entries
DO $$
DECLARE
    v_project uuid := current_setting('probe.project')::uuid;
    v_client uuid := current_setting('probe.client')::uuid;
    v_e uuid;
    v_title text;
    v_desc text;
    v_schedule uuid;
BEGIN
    PERFORM pg_temp.act(v_client);
    INSERT INTO scheduling.events (project_id, title, description, starts_at, ends_at, created_by)
    VALUES (v_project, 'Kickoff, dial +44 7700 900123', '<p>Agenda: mail <i>probe@example.com</i></p>',
            now() + interval '2 days', now() + interval '2 days 1 hour', v_client)
    RETURNING id, title, description INTO v_e, v_title, v_desc;
    PERFORM set_config('probe.event', v_e::text, true);
    PERFORM pg_temp.ok(v_title !~ '900123' AND v_desc !~ 'probe@example',
        format('5a an engagement''s entry is stored masked, title and agenda (%L, %L)', v_title, v_desc));
    PERFORM pg_temp.ok(pg_temp.queued('scheduling_event', v_e) = 'near_miss', '5b and queued');

    SELECT s.id INTO v_schedule FROM scheduling.schedules s WHERE s.owner_type = 'user' AND s.owner_id = v_client;
    IF v_schedule IS NULL THEN
        INSERT INTO scheduling.schedules (owner_type, owner_id) VALUES ('user', v_client) RETURNING id INTO v_schedule;
    END IF;
    INSERT INTO scheduling.events (schedule_id, title, starts_at, ends_at, created_by)
    VALUES (v_schedule, 'Dentist, 07700 900123', now() + interval '3 days', now() + interval '3 days 1 hour', v_client)
    RETURNING id, title INTO v_e, v_title;
    PERFORM pg_temp.ok(v_title = 'Dentist, 07700 900123' AND pg_temp.queued('scheduling_event', v_e) IS NULL,
        '5c an entry on someone''s own schedule is stored as written');

    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats)
    VALUES (v_project, current_setting('probe.stage')::uuid, 'Probe cohort', 4)
    RETURNING id INTO v_schedule;
    INSERT INTO projects.session_events (cohort_id, title, slug, start_time, end_time)
    VALUES (v_schedule, 'Week 1, ask for me at probe@example.com', pg_temp.slug('ssn-'),
            now() + interval '4 days', now() + interval '4 days 1 hour')
    RETURNING title INTO v_title;
    PERFORM pg_temp.ok(v_title = 'Week 1, ask for me at [email hidden]',
        format('5d a cohort sitting''s title is stored masked (%L)', v_title));
END $$;
-- #endregion

-- #region 6. A file's name
DO $$
DECLARE
    v_fl uuid := current_setting('probe.fl')::uuid;
    v_client uuid := current_setting('probe.client')::uuid;
    v_x uuid := current_setting('probe.x')::uuid;
    v_room uuid := current_setting('probe.room')::uuid;
    v_file uuid;
    v_msg uuid;
    r record;
    v_view text;
BEGIN
    INSERT INTO files.items (slug, owner_user_id, bucket_id, storage_path, display_name, original_name, mime_type, size_bytes, status)
    VALUES (pg_temp.slug('fil-'), v_fl, 'messages', v_fl || '/room/invoice.pdf', 'Invoice probe@example.com.pdf',
            'Invoice probe@example.com.pdf', 'application/pdf', 10, 'uploaded')
    RETURNING id INTO v_file;
    PERFORM set_config('probe.file', v_file::text, true);
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body) VALUES (v_room, v_fl, 'the invoice')
    RETURNING id INTO v_msg;
    INSERT INTO comms.message_attachments (message_table, message_id, attachment_id)
    VALUES ('comms.project_messages', v_msg, v_file);

    PERFORM pg_temp.act(v_client);
    SET LOCAL ROLE authenticated;
    SELECT * INTO r FROM comms.attachment_names(ARRAY[v_file]);
    SELECT d.display_name INTO v_view FROM comms.message_file_details d WHERE d.attachment_id = v_file;
    RESET ROLE;
    PERFORM pg_temp.ok(r.display_name = 'Invoice [email hidden].pdf' AND r.original_name = 'Invoice [email hidden].pdf',
        format('6a the person it reached reads its name masked, its extension kept (%L)', r.display_name));
    PERFORM pg_temp.ok(v_view = 'Invoice [email hidden].pdf',
        format('6b and so does comms.message_file_details (%L)', v_view));

    PERFORM pg_temp.act(v_fl);
    SET LOCAL ROLE authenticated;
    SELECT * INTO r FROM comms.attachment_names(ARRAY[v_file]);
    RESET ROLE;
    PERFORM pg_temp.ok(r.display_name = 'Invoice probe@example.com.pdf', '6c its owner reads it as written');
    PERFORM pg_temp.ok((SELECT i.display_name FROM files.items i WHERE i.id = v_file) = 'Invoice probe@example.com.pdf',
        '6d the library row is never changed');

    PERFORM pg_temp.act(v_x);
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM comms.attachment_names(ARRAY[v_file])),
        '6e a stranger reads nothing');
    RESET ROLE;
    PERFORM pg_temp.ok(pg_temp.queued('file', v_file) = 'near_miss', '6f the file is queued for its name');

    INSERT INTO files.items (slug, owner_user_id, bucket_id, storage_path, display_name, original_name, mime_type, size_bytes, status)
    VALUES (pg_temp.slug('fil-'), v_client, 'messages', v_client || '/brief/spec.docx', 'Spec, call 07700 900123.docx',
            'Spec, call 07700 900123.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            10, 'uploaded')
    RETURNING id INTO v_file;
    INSERT INTO projects.ticket_attachments (ticket_id, file_id, added_by, origin)
    VALUES (current_setting('probe.ticket')::uuid, v_file, v_client, 'attached');
    PERFORM pg_temp.act(v_fl);
    SET LOCAL ROLE authenticated;
    SELECT * INTO r FROM comms.attachment_names(ARRAY[v_file]);
    RESET ROLE;
    PERFORM pg_temp.ok(r.display_name = 'Spec, call [phone hidden].docx' AND pg_temp.queued('file', v_file) = 'near_miss',
        format('6g a file on a ticket reads masked to the other side and is queued (%L)', r.display_name));
    PERFORM pg_temp.act(v_client);
    SET LOCAL ROLE authenticated;
    SELECT * INTO r FROM comms.attachment_names(ARRAY[v_file]);
    RESET ROLE;
    PERFORM pg_temp.ok(r.display_name = 'Spec, call 07700 900123.docx', '6h and as written to its owner');
END $$;
-- #endregion

-- #region 7. Tier 3's window on a surface row
DO $$
DECLARE
    v_n integer;
    r record;
BEGIN
    SELECT count(*) INTO v_n FROM ops.tier3_window('ticket', current_setting('probe.ticket')::uuid);
    SELECT * INTO r FROM ops.tier3_window('ticket', current_setting('probe.ticket')::uuid);
    PERFORM pg_temp.ok(v_n = 1 AND r.is_subject AND r.sender_user_id IS NULL AND r.pii_masked
                       AND r.body LIKE 'Mail [email hidden]%' AND NOT r.leak_pending AND NOT r.fragment_pending,
        '7a a ticket answers alone: the subject, no author, the text its reader sees');
    SELECT * INTO r FROM ops.tier3_window('stage_submission', current_setting('probe.submission')::uuid);
    PERFORM pg_temp.ok(r.sender_user_id = current_setting('probe.fl')::uuid AND r.body LIKE '%[email hidden]%',
        '7b a submission names its submitter');
    SELECT * INTO r FROM ops.tier3_window('submission_feedback', current_setting('probe.submission')::uuid);
    PERFORM pg_temp.ok(r.sender_user_id = current_setting('probe.client')::uuid AND r.body LIKE 'Great%',
        '7c its feedback names the reviewer');
    SELECT * INTO r FROM ops.tier3_window('revision_request', current_setting('probe.revision')::uuid);
    PERFORM pg_temp.ok(r.sender_user_id = current_setting('probe.client')::uuid, '7d a revision request names who asked');
    SELECT * INTO r FROM ops.tier3_window('scheduling_event', current_setting('probe.event')::uuid);
    PERFORM pg_temp.ok(r.sender_user_id = current_setting('probe.client')::uuid AND r.body ~ 'Agenda',
        '7e a calendar entry names its writer, title and agenda');
    SELECT * INTO r FROM ops.tier3_window('conversation', current_setting('probe.group')::uuid);
    PERFORM pg_temp.ok(r.sender_user_id = current_setting('probe.fl')::uuid AND r.body = 'Probe crew',
        '7f a group names its creator');
    SELECT * INTO r FROM ops.tier3_window('file', current_setting('probe.file')::uuid);
    PERFORM pg_temp.ok(r.sender_user_id = current_setting('probe.fl')::uuid AND r.body = 'Invoice [email hidden].pdf',
        '7g a file names its owner and the name its reader sees');
    PERFORM pg_temp.ok(pg_temp.refused($q$SELECT * FROM ops.tier3_window('listing', gen_random_uuid())$q$) = '22023',
        '7h an unknown kind is refused (22023)');
END $$;
-- #endregion

-- #region 8. Tier 1's door
DO $$
DECLARE
    v_project uuid := current_setting('probe.project')::uuid;
    v_out text;
BEGIN
    PERFORM pg_temp.act(current_setting('probe.fl')::uuid);
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.ok(comms.fn_write_mask_scope('project', v_project) = 'all', '8a a seated freelancer: protected');
    PERFORM pg_temp.ok(comms.fn_write_mask_scope('thread', current_setting('probe.group')::uuid) = 'all',
        '8b their protected group: protected');
    v_out := pg_temp.refused(format('SELECT comms.fn_write_mask_scope(%L, %L)', 'listing', v_project));
    PERFORM pg_temp.ok(v_out = '22023', format('8c an unknown kind is refused (%s)', v_out));
    RESET ROLE;
    PERFORM pg_temp.act(current_setting('probe.client')::uuid);
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.ok(comms.fn_write_mask_scope('project', v_project) = 'all', '8d the client: protected');
    RESET ROLE;
    PERFORM pg_temp.act(current_setting('probe.y')::uuid);
    SET LOCAL ROLE authenticated;
    v_out := pg_temp.refused(format('SELECT comms.fn_write_mask_scope(%L, %L)', 'project', v_project));
    PERFORM pg_temp.ok(v_out = '42501', format('8e a stranger is refused the project (%s)', v_out));
    v_out := pg_temp.refused(format('SELECT comms.fn_write_mask_scope(%L, %L)', 'thread',
                                    current_setting('probe.group')));
    PERFORM pg_temp.ok(v_out = '42501', format('8f and a conversation they are not in (%s)', v_out));
    RESET ROLE;
    PERFORM pg_temp.act(NULL);
    SET LOCAL ROLE authenticated;
    v_out := pg_temp.refused(format('SELECT comms.fn_write_mask_scope(%L, %L)', 'project', v_project));
    PERFORM pg_temp.ok(v_out = '42501', format('8g nobody signed in is refused (%s)', v_out));
    RESET ROLE;
    PERFORM pg_temp.act(current_setting('probe.fl')::uuid);
    SET LOCAL ROLE authenticated;
    PERFORM ops.fn_count_refusal('ticket', ARRAY['email']);
    RESET ROLE;
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM ops.refusal_counts c
                                WHERE c.user_id = current_setting('probe.fl')::uuid AND c.surface = 'ticket'
                                  AND c.category = 'email'),
        '8h a surface''s refusal is counted under its surface');
END $$;
-- #endregion

-- #region 9. After the Unlock, and a personal project
UPDATE projects.projects SET handover_unlocked_at = now() WHERE id = current_setting('probe.project')::uuid;
DO $$
DECLARE
    v_project uuid := current_setting('probe.project')::uuid;
    v_stage uuid := current_setting('probe.stage')::uuid;
    v_fl uuid := current_setting('probe.fl')::uuid;
    v_client uuid := current_setting('probe.client')::uuid;
    v_t uuid;
    v_text text;
    v_id uuid;
    v_personal uuid := gen_random_uuid();
    r record;
BEGIN
    PERFORM pg_temp.ok(NOT comms.fn_surface_is_protected(v_project, NULL, v_fl)
                       AND comms.fn_surface_mask_scope(v_project, NULL, v_fl) = 'financial',
        '9a the Unlock ends the phase: what is masked now is the financial kind');
    PERFORM pg_temp.act(v_client);
    INSERT INTO projects.tickets (project_id, current_stage_id, title, tasks)
    VALUES (v_project, v_stage, 'Mail probe@example.com',
            jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'text', 'Text me: wa.me/447700900123', 'done', false)))
    RETURNING id, title || ' | ' || (tasks -> 0 ->> 'text') INTO v_t, v_text;
    PERFORM pg_temp.ok(v_text = 'Mail probe@example.com | Text me: wa.me/447700900123'
                       AND pg_temp.queued('ticket', v_t) IS NULL,
        format('9b a ticket is stored as written and not queued (%L)', v_text));

    PERFORM pg_temp.act(v_fl);
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, notes, status)
    VALUES (v_stage, v_t, v_fl, 'v2', 'send the source to me@x.com', 'pending_review')
    RETURNING id, notes INTO v_id, v_text;
    PERFORM pg_temp.ok(v_text = 'send the source to me@x.com' AND pg_temp.queued('stage_submission', v_id) IS NULL,
        '9c a submission''s notes are stored as written');

    PERFORM pg_temp.act(v_client);
    INSERT INTO projects.stage_revision_requests (project_stage_id, ticket_id, requested_by, request_type, reason, status)
    VALUES (v_stage, v_t, v_client, 'revision', 'Call me on 07700 900123', 'open')
    RETURNING id, reason INTO v_id, v_text;
    PERFORM pg_temp.ok(v_text = 'Call me on 07700 900123', '9d a revision request''s reason is stored as written');

    INSERT INTO scheduling.events (project_id, title, starts_at, ends_at, created_by)
    VALUES (v_project, 'Handover, dial +44 7700 900123', now() + interval '4 days', now() + interval '4 days 1 hour', v_client)
    RETURNING id, title INTO v_id, v_text;
    PERFORM pg_temp.ok(v_text = 'Handover, dial +44 7700 900123', '9e a calendar entry is stored as written');

    PERFORM pg_temp.ok((SELECT t.title FROM projects.tickets t WHERE t.id = current_setting('probe.ticket')::uuid)
                       = 'Mail [email hidden]',
        '9f what was masked inside the phase stays masked');

    SET LOCAL ROLE authenticated;
    SELECT * INTO r FROM comms.attachment_names(ARRAY[current_setting('probe.file')::uuid]);
    PERFORM pg_temp.ok(comms.fn_write_mask_scope('project', v_project) = 'financial',
        '9g Tier 1''s door answers the financial kind only');
    RESET ROLE;
    PERFORM pg_temp.ok(r.display_name = 'Invoice probe@example.com.pdf', '9h the attachment''s name reads as written');

    INSERT INTO projects.projects (id, owner_user_id, title, status, visibility, currency, budget_type, is_personal)
    VALUES (v_personal, v_client, 'P2c probe personal', 'active', 'invite_only', 'USD', 'fixed_price', true);
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v_personal, 'Mine', 1) RETURNING id INTO v_id;
    INSERT INTO projects.tickets (project_id, current_stage_id, title)
    VALUES (v_personal, v_id, 'Mail probe@example.com or paypal.me/probehandle') RETURNING id, title INTO v_t, v_text;
    PERFORM pg_temp.ok(projects.is_protected_phase(v_personal) AND NOT comms.fn_surface_is_protected(v_personal, NULL, v_client)
                       AND v_text = 'Mail probe@example.com or paypal.me/probehandle' AND pg_temp.queued('ticket', v_t) IS NULL,
        '9i a personal project''s ticket is stored as written, a payment link too: nobody else reads it (#192)');
    SET LOCAL ROLE authenticated;
    v_text := comms.fn_write_mask_scope('project', v_personal);
    RESET ROLE;
    PERFORM pg_temp.ok(v_text = 'none', format('9j and Tier 1''s door answers none for it (%s)', v_text));
END $$;
-- #endregion

-- #region 10. Financial details after the Unlock (Decision #742 (a))
DO $$
DECLARE
    v_project uuid := current_setting('probe.project')::uuid;
    v_stage uuid := current_setting('probe.stage')::uuid;
    v_fl uuid := current_setting('probe.fl')::uuid;
    v_client uuid := current_setting('probe.client')::uuid;
    v_room uuid := current_setting('probe.room')::uuid;
    k projects.tickets;
    v_id uuid;
    v_text text;
    v_desc text;
    v_file uuid;
    v_msg uuid;
    r record;
BEGIN
    PERFORM pg_temp.act(v_client);
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, tasks)
    VALUES (v_project, v_stage, 'Pay GB82 WEST 1234 5698 7654 32 or mail probe@example.com',
            jsonb_build_object('html', '<p>Card <b>4242 4242</b> 4242 4242</p>'),
            'Ring +44 7700 900123, sort code 01-04-35 32644353',
            jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'text', 'Tip me at paypal.me/probehandle',
                                                 'done', false)))
    RETURNING * INTO k;
    PERFORM pg_temp.ok(k.title = 'Pay [iban hidden] or mail probe@example.com',
        format('10a a ticket''s IBAN is stored masked after the Unlock, the email beside it as written (%L)', k.title));
    PERFORM pg_temp.ok(k.text_description = 'Ring +44 7700 900123, sort code [bank details hidden]',
        format('10b its bank details are masked, its phone number kept (%L)', k.text_description));
    PERFORM pg_temp.ok(k.description ->> 'html' = '<p>Card [card hidden]</p>',
        format('10c a card split across formatting runs is masked (%L)', k.description ->> 'html'));
    PERFORM pg_temp.ok(k.tasks -> 0 ->> 'text' = 'Tip me at [link hidden]',
        format('10d a checklist''s payment link is masked (%L)', k.tasks -> 0 ->> 'text'));
    PERFORM pg_temp.ok(pg_temp.queued('ticket', k.id) IS NULL, '10e and nothing is queued for Tier 3');

    PERFORM pg_temp.act(v_fl);
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, notes, status)
    VALUES (v_stage, k.id, v_fl, 'v3', 'invoice to GB82WEST12345698765432 or me@x.com', 'pending_review')
    RETURNING id, notes INTO v_id, v_text;
    PERFORM pg_temp.ok(v_text = 'invoice to [iban hidden] or me@x.com' AND pg_temp.queued('stage_submission', v_id) IS NULL,
        format('10f a submission''s notes: the IBAN masked, the email as written (%L)', v_text));
    PERFORM pg_temp.act(v_client);
    UPDATE projects.stage_submissions SET feedback = '{"global":"Thanks, a tip to paypal.me/probehandle"}',
                                          reviewed_by = v_client
     WHERE id = v_id RETURNING feedback ->> 'global' INTO v_text;
    PERFORM pg_temp.ok(v_text = 'Thanks, a tip to [link hidden]' AND pg_temp.queued('submission_feedback', v_id) IS NULL,
        format('10g its review''s payment link is masked (%L)', v_text));
    INSERT INTO projects.stage_revision_requests (project_stage_id, ticket_id, requested_by, request_type, reason, status)
    VALUES (v_stage, k.id, v_client, 'revision', 'Refund me: 01-04-35 32644353, or probe@example.com', 'open')
    RETURNING reason INTO v_text;
    PERFORM pg_temp.ok(v_text = 'Refund me: [bank details hidden], or probe@example.com',
        format('10h a revision request''s bank details are masked (%L)', v_text));

    INSERT INTO scheduling.events (project_id, title, description, starts_at, ends_at, created_by)
    VALUES (v_project, 'Wrap-up, pay paypal.me/probehandle', '<p>Bring <i>GB82WEST12345698765432</i>, mail probe@example.com</p>',
            now() + interval '5 days', now() + interval '5 days 1 hour', v_client)
    RETURNING id, title, description INTO v_id, v_text, v_desc;
    PERFORM pg_temp.ok(v_text = 'Wrap-up, pay [link hidden]'
                       AND v_desc = '<p>Bring <i>[iban hidden]</i>, mail probe@example.com</p>'
                       AND pg_temp.queued('scheduling_event', v_id) IS NULL,
        format('10i a calendar entry''s title and agenda keep their formatting and email, not their money (%L, %L)',
               v_text, v_desc));
    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats)
    VALUES (v_project, v_stage, 'Probe cohort two', 4)
    RETURNING id INTO v_id;
    INSERT INTO projects.session_events (cohort_id, title, slug, start_time, end_time)
    VALUES (v_id, 'Week 2, tip paypal.me/probehandle', pg_temp.slug('ssn-'),
            now() + interval '6 days', now() + interval '6 days 1 hour')
    RETURNING title INTO v_text;
    PERFORM pg_temp.ok(v_text = 'Week 2, tip [link hidden]', format('10j a cohort sitting''s title (%L)', v_text));

    INSERT INTO files.items (slug, owner_user_id, bucket_id, storage_path, display_name, original_name, mime_type, size_bytes, status)
    VALUES (pg_temp.slug('fil-'), v_fl, 'messages', v_fl || '/room/refund.pdf', 'Refund GB82WEST12345698765432 probe@example.com.pdf',
            'Refund GB82WEST12345698765432 probe@example.com.pdf', 'application/pdf', 10, 'uploaded')
    RETURNING id INTO v_file;
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body) VALUES (v_room, v_fl, 'the refund')
    RETURNING id INTO v_msg;
    INSERT INTO comms.message_attachments (message_table, message_id, attachment_id)
    VALUES ('comms.project_messages', v_msg, v_file);
    PERFORM pg_temp.act(v_client);
    SET LOCAL ROLE authenticated;
    SELECT * INTO r FROM comms.attachment_names(ARRAY[v_file]);
    RESET ROLE;
    PERFORM pg_temp.ok(r.display_name = 'Refund [iban hidden] probe@example.com.pdf'
                       AND pg_temp.queued('file', v_file) IS NULL,
        format('10k a file shared after the Unlock reads with its IBAN masked, its email as written (%L)', r.display_name));
    PERFORM pg_temp.act(v_fl);
    SET LOCAL ROLE authenticated;
    SELECT * INTO r FROM comms.attachment_names(ARRAY[v_file]);
    RESET ROLE;
    PERFORM pg_temp.ok(r.display_name = 'Refund GB82WEST12345698765432 probe@example.com.pdf',
        '10l and as written to its owner');
END $$;
-- #endregion

ROLLBACK;
