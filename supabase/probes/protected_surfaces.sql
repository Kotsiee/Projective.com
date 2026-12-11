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
--      masked; an entry on someone's own schedule is stored as written while nobody is seated on it, and
--      as its seats read it once they are (PRD-D19): a stranger seated leaves it as written; the other
--      side of the protected engagement, or someone in a cold conversation's window, seated by the
--      invitation door masks it, title and agenda, queues it, and their invitation names it masked; an
--      edit after that is masked too.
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
--      (Decision #742 (a), extending #683's "Financial always, contact unlocks"). An entry on the host's
--      own schedule, once the other side is seated, has its IBAN masked and its phone as written.
--  11. What the engagement around them carries (PRD-D21): a workload report's and a status change's
--      reason, the terms' addendum, a service's brief and intake answers, an application's cover note
--      and a sale request are stored masked inside the phase; an invitation's note and answers and a
--      status change's reason keep their phone and lose their IBAN after the Unlock; a quote, its offer
--      (hashed as masked) and a discovery call between a buyer and a seller never connected are
--      masked; an entry's location, a seat's note, a proposed time's note and a history line are
--      masked as the entry is; a brief's stage, staffing role, open seat and budget note, a cohort's
--      name and its curriculum are refused as public copy, while a priced quote's words reach a stage
--      masked, never refused; Tier 1's door answers for a person, a service and an entry, and refuses
--      a stranger's entry.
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
        'comms.fn_surface_is_protected(uuid,uuid,uuid,uuid)', 'comms.fn_surface_mask_scope(uuid,uuid,uuid,uuid)',
        'comms.fn_pair_is_protected(uuid,uuid)', 'comms.tg_event_seat_mask_entry()',
        'comms.fn_pair_mask_scope(uuid,uuid,boolean)', 'comms.fn_masked(text,text,integer)',
        'comms.fn_event_mask_scope(scheduling.events,uuid)',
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
        ~ 'ticket.*submission.*revision.*event.*conversation.*workload_report.*status_change.*project_terms.*service_intake.*sale_request.*quote.*discovery_call',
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

SELECT pg_temp.ok(EXISTS (SELECT 1 FROM pg_trigger t
                           WHERE NOT t.tgisinternal
                             AND t.tgrelid = 'scheduling.event_attendees'::regclass
                             AND t.tgfoid = 'comms.tg_event_seat_mask_entry()'::regprocedure),
    '1f a seat taken on an entry asks about it again (PRD-D19)');

SELECT pg_temp.ok((SELECT count(*) FROM pg_trigger t
                    WHERE NOT t.tgisinternal
                      AND (t.tgrelid, t.tgname) IN (
                          ('projects.ticket_workload_reports'::regclass, 'trg_workload_report_mask_protected'),
                          ('projects.project_status_history'::regclass, 'trg_status_history_mask_protected'),
                          ('projects.project_terms'::regclass, 'trg_project_terms_mask_protected'),
                          ('projects.service_instantiations'::regclass, 'trg_service_instantiation_mask_protected'),
                          ('projects.project_applications'::regclass, 'trg_application_mask_protected'),
                          ('catalogue.sale_requests'::regclass, 'trg_sale_request_mask_protected'),
                          ('marketplace.quote_requests'::regclass, 'trg_quote_requests_mask_protected'),
                          ('marketplace.quote_offers'::regclass, 'trg_quote_offers_mask_protected'),
                          ('scheduling.discovery_calls'::regclass, 'trg_discovery_call_mask_protected'),
                          ('scheduling.event_attendees'::regclass, 'trg_event_attendee_note_mask'),
                          ('scheduling.reschedule_proposals'::regclass, 'trg_reschedule_proposal_note_mask'),
                          ('scheduling.event_history'::regclass, 'trg_event_history_detail_mask'))
                      AND t.tgfoid = 'comms.tg_mask_protected_surface()'::regprocedure) = 12
                  AND pg_get_triggerdef((SELECT t.oid FROM pg_trigger t
                                          WHERE t.tgrelid = 'scheduling.events'::regclass
                                            AND t.tgname = 'trg_event_mask_protected')) ~ 'location'
                  AND pg_get_triggerdef((SELECT t.oid FROM pg_trigger t
                                          WHERE t.tgrelid = 'projects.project_invitations'::regclass
                                            AND t.tgname = 'trg_project_invitations_mask_message')) ~ 'message, answers',
    '1g every surface around the engagement has its mask trigger (PRD-D21)');

SELECT pg_temp.ok((SELECT count(*) FROM pg_trigger t
                    WHERE NOT t.tgisinternal
                      AND t.tgfoid = 'security.tg_refuse_public_pii()'::regprocedure
                      AND t.tgrelid IN ('projects.project_stages'::regclass, 'projects.stage_staffing_roles'::regclass,
                                        'projects.stage_open_seats'::regclass, 'projects.stage_budget_rules'::regclass,
                                        'projects.cohorts'::regclass, 'projects.curriculum_modules'::regclass,
                                        'projects.curriculum_lessons'::regclass)) = 7,
    '1h a brief''s stages, roles, seats, budget notes, a cohort''s name and its curriculum are floored (PRD-D21)');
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
        '5c an entry on someone''s own schedule, with nobody seated on it, is stored as written');
    PERFORM set_config('probe.schedule', v_schedule::text, true);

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

-- An entry on someone's own schedule, asked about through the people seated on it (PRD-D19).
DO $$
DECLARE
    v_client uuid := current_setting('probe.client')::uuid;
    v_fl uuid := current_setting('probe.fl')::uuid;
    v_x uuid := current_setting('probe.x')::uuid;
    v_y uuid := current_setting('probe.y')::uuid;
    v_schedule uuid := current_setting('probe.schedule')::uuid;
    v_e uuid;
    v_e2 uuid;
    v_title text;
    v_desc text;
    v_note text;
BEGIN
    PERFORM pg_temp.ok(comms.fn_pair_is_protected(v_client, v_fl) AND NOT comms.fn_pair_is_protected(v_client, v_y)
                       AND comms.fn_surface_mask_scope(NULL, NULL, v_client, v_fl) = 'all'
                       AND comms.fn_surface_mask_scope(NULL, NULL, v_client, v_y) = 'none',
        '5e the client and the seated freelancer are a protected pair; the client and a stranger are not');

    PERFORM pg_temp.act(v_client);
    INSERT INTO scheduling.events (schedule_id, title, description, starts_at, ends_at, created_by)
    VALUES (v_schedule, 'Catch-up, ring 07700 900123', '<p>Agenda: mail <i>probe@example.com</i></p>',
            now() + interval '5 days', now() + interval '5 days 1 hour', v_client)
    RETURNING id INTO v_e;
    PERFORM scheduling.invite_to_event(v_e, ARRAY[v_y]);
    SELECT e.title INTO v_title FROM scheduling.events e WHERE e.id = v_e;
    PERFORM pg_temp.ok(v_title = 'Catch-up, ring 07700 900123' AND pg_temp.queued('scheduling_event', v_e) IS NULL,
        format('5f a stranger seated on it leaves it as written, not queued (%L)', v_title));

    PERFORM scheduling.invite_to_event(v_e, ARRAY[v_fl]);
    SELECT e.title, e.description INTO v_title, v_desc FROM scheduling.events e WHERE e.id = v_e;
    PERFORM pg_temp.ok(v_title = 'Catch-up, ring [phone hidden]' AND v_desc !~ 'probe@example',
        format('5g the other side of the protected engagement seated on it masks it, title and agenda (%L, %L)',
               v_title, v_desc));
    PERFORM pg_temp.ok(pg_temp.queued('scheduling_event', v_e) = 'near_miss', '5h and queues it');
    SELECT string_agg(n.title, ' | ') INTO v_note FROM comms.notifications n
     WHERE n.user_id = v_fl AND n.entity_id = v_e;
    PERFORM pg_temp.ok(v_note IS NOT NULL AND v_note !~ '900123',
        format('5i their invitation names the entry masked (%L)', v_note));

    UPDATE scheduling.events SET title = 'Catch-up, or mail probe@example.com' WHERE id = v_e RETURNING title INTO v_title;
    PERFORM pg_temp.ok(v_title = 'Catch-up, or mail [email hidden]',
        format('5j an edit after that is masked too (%L)', v_title));

    -- A cold conversation's window: the freelancer and a stranger share a group still inside it.
    PERFORM pg_temp.act(v_x);
    INSERT INTO scheduling.schedules (owner_type, owner_id) VALUES ('user', v_x)
    ON CONFLICT (owner_type, owner_id) DO NOTHING;
    INSERT INTO scheduling.events (schedule_id, title, starts_at, ends_at, created_by)
    SELECT s.id, 'Intro, text me on +44 7700 900123', now() + interval '6 days', now() + interval '6 days 1 hour', v_x
      FROM scheduling.schedules s WHERE s.owner_type = 'user' AND s.owner_id = v_x
    RETURNING id INTO v_e2;
    PERFORM scheduling.invite_to_event(v_e2, ARRAY[v_fl]);
    SELECT e.title INTO v_title FROM scheduling.events e WHERE e.id = v_e2;
    PERFORM pg_temp.ok(comms.fn_pair_is_protected(v_x, v_fl) AND v_title = 'Intro, text me on [phone hidden]',
        format('5k someone in a cold conversation''s window seated on it masks it (%L)', v_title));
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

    -- An entry on the client's own schedule, once the freelancer is seated on it (PRD-D19).
    PERFORM pg_temp.act(v_client);
    INSERT INTO scheduling.events (schedule_id, title, starts_at, ends_at, created_by)
    VALUES (current_setting('probe.schedule')::uuid, 'Settle up: GB82WEST12345698765432 or ring 07700 900123',
            now() + interval '7 days', now() + interval '7 days 1 hour', v_client)
    RETURNING id INTO v_id;
    PERFORM scheduling.invite_to_event(v_id, ARRAY[v_fl]);
    SELECT e.title INTO v_text FROM scheduling.events e WHERE e.id = v_id;
    PERFORM pg_temp.ok(NOT comms.fn_pair_is_protected(v_client, v_fl)
                       AND comms.fn_surface_mask_scope(NULL, NULL, v_client, v_fl) = 'financial'
                       AND v_text = 'Settle up: [iban hidden] or ring 07700 900123'
                       AND pg_temp.queued('scheduling_event', v_id) IS NULL,
        format('10m an own entry the other side is seated on after the Unlock: its IBAN masked, its phone as written (%L)', v_text));
END $$;
-- #endregion

-- #region 11. What the engagement around them carries (PRD-D21)
DO $$
DECLARE
    v_client uuid := current_setting('probe.client')::uuid;
    v_fl uuid := current_setting('probe.fl')::uuid;
    v_x uuid := current_setting('probe.x')::uuid;
    v_y uuid := current_setting('probe.y')::uuid;
    v_unlocked uuid := current_setting('probe.project')::uuid;
    v_a uuid := pg_temp.person('d21a');
    v_b uuid := pg_temp.person('d21b');
    v_p uuid := gen_random_uuid();
    v_p3 uuid := gen_random_uuid();
    v_stage uuid;
    v_t uuid;
    v_id uuid;
    v_ev uuid;
    v_own uuid;
    v_round uuid;
    v_module uuid;
    v_text text;
    v_note text;
    v_json jsonb;
    v_bp marketplace.service_blueprints;
    o marketplace.quote_offers;
    s projects.project_stages;
BEGIN
    PERFORM pg_temp.act(NULL);
    -- A second engagement between the two, inside its protected phase.
    INSERT INTO projects.projects (id, owner_user_id, title, status, visibility, currency, budget_type)
    VALUES (v_p, v_client, 'D21 probe brief', 'active', 'invite_only', 'USD', 'fixed_price');
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v_p, 'Design', 1) RETURNING id INTO v_stage;
    INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, status)
    VALUES (v_stage, 'freelancer', v_fl, v_client, 'accepted');
    INSERT INTO projects.tickets (project_id, current_stage_id, title) VALUES (v_p, v_stage, 'Wireframes')
    RETURNING id INTO v_t;
    PERFORM pg_temp.ok(comms.fn_surface_mask_scope(v_p, NULL, v_fl) = 'all'
                       AND comms.fn_pair_mask_scope(v_client, v_fl) = 'all'
                       AND comms.fn_pair_mask_scope(v_a, v_b) = 'none'
                       AND comms.fn_pair_mask_scope(v_a, v_b, true) = 'all'
                       AND comms.fn_pair_mask_scope(v_a, v_a, true) = 'none',
        '11a the pair''s scope: protected counterparties all, strangers none, a marketplace act between them all');

    -- The report is written directly, so the backlog ticket's suspension is not asked for (trg_open_workload_report).
    ALTER TABLE projects.ticket_workload_reports DISABLE TRIGGER trg_open_workload_report;
    INSERT INTO projects.ticket_workload_reports (ticket_id, reporter_user_id, reason)
    VALUES (v_t, v_fl, 'Bigger than scoped, ring me on 07700 900123') RETURNING reason INTO v_text;
    ALTER TABLE projects.ticket_workload_reports ENABLE TRIGGER trg_open_workload_report;
    PERFORM pg_temp.ok(v_text = 'Bigger than scoped, ring me on [phone hidden]',
        format('11b a workload report''s reason is stored masked (%L)', v_text));

    INSERT INTO projects.project_status_history (project_id, actor_user_id, to_status, reason)
    VALUES (v_p, v_client, 'active', 'Paused: mail probe@example.com') RETURNING reason INTO v_text;
    PERFORM pg_temp.ok(v_text = 'Paused: mail [email hidden]', format('11c a status change''s reason (%L)', v_text));
    INSERT INTO projects.project_status_history (project_id, actor_user_id, to_status, reason)
    VALUES (v_unlocked, v_client, 'active', 'Refund to GB82WEST12345698765432, or ring 07700 900123') RETURNING reason INTO v_text;
    PERFORM pg_temp.ok(v_text = 'Refund to [iban hidden], or ring 07700 900123',
        format('11d after the Unlock its IBAN is masked and its phone kept (%L)', v_text));

    INSERT INTO projects.project_terms (project_id, contract_addendum)
    VALUES (v_p, 'Extra terms: ring 07700 900123') RETURNING contract_addendum INTO v_text;
    PERFORM pg_temp.ok(v_text = 'Extra terms: ring [phone hidden]', format('11e the terms'' addendum (%L)', v_text));

    INSERT INTO projects.service_instantiations (project_id, owner_user_id, idempotency_key, currency, brief, intake_answers)
    VALUES (v_p, v_client, 'd21-probe-' || v_p, 'USD', 'Brief: call 07700 900123',
            jsonb_build_object('contact', 'mail probe@example.com', 'fileIds', jsonb_build_array(gen_random_uuid())))
    RETURNING brief, intake_answers INTO v_text, v_json;
    PERFORM pg_temp.ok(v_text = 'Brief: call [phone hidden]' AND v_json ->> 'contact' = 'mail [email hidden]'
                       AND jsonb_array_length(v_json -> 'fileIds') = 1,
        format('11f a service''s brief and intake answers, its ids left alone (%L, %s)', v_text, v_json));

    INSERT INTO projects.project_applications (project_id, applicant_user_id, applicant_type, applicant_profile_id, message, status)
    VALUES (v_p, v_x, 'freelancer', v_x, 'Hire me, mail probe@example.com', 'pending') RETURNING message INTO v_text;
    PERFORM pg_temp.ok(v_text = 'Hire me, mail [email hidden]',
        format('11g an application''s cover note on a direct write (projects.apply_to_seat''s path) (%L)', v_text));

    INSERT INTO projects.project_invitations (project_id, target_user_id, message, answers, role, inviter_user_id, token, status)
    VALUES (v_unlocked, v_y, 'Join us: GB82WEST12345698765432 or ring 07700 900123',
            jsonb_build_object('rate', 'sort code 01-04-35 32644353'), 'freelancer', v_client, md5(gen_random_uuid()::text), 'pending')
    RETURNING message, answers INTO v_text, v_json;
    PERFORM pg_temp.ok(v_text = 'Join us: [iban hidden] or ring 07700 900123'
                       AND v_json ->> 'rate' = 'sort code [bank details hidden]',
        format('11h after the Unlock an invitation''s note and answers lose their money, keep their phone (%L, %s)', v_text, v_json));

    INSERT INTO catalogue.sale_requests (project_id, stage_id, requested_by, ip_mode, title, note, royalty_bp, files)
    VALUES (v_p, v_stage, v_fl, 'licensed_use', 'Kit for 07700 900123', 'mail probe@example.com', 1000,
            jsonb_build_array(jsonb_build_object('id', gen_random_uuid())))
    RETURNING title, note INTO v_text, v_note;
    PERFORM pg_temp.ok(v_text = 'Kit for [phone hidden]' AND v_note = 'mail [email hidden]',
        format('11i a sale request''s title and note (%L, %L)', v_text, v_note));

    -- A quote between a seller and a buyer who were never connected.
    SELECT * INTO v_bp FROM marketplace.service_blueprints b WHERE b.owner_team_id IS NULL ORDER BY b.created_at, b.id LIMIT 1;
    INSERT INTO marketplace.quote_requests (blueprint_id, host_user_id, requester_user_id, scope, timeline, answers)
    VALUES (v_bp.id, v_bp.freelancer_profile_id, v_y, 'Need it fast, ring 07700 900123', 'by Friday, mail probe@example.com',
            jsonb_build_object('budget', 'GB82WEST12345698765432'))
    RETURNING id INTO v_id;
    SELECT q.scope || ' | ' || q.timeline || ' | ' || (q.answers ->> 'budget') INTO v_text
      FROM marketplace.quote_requests q WHERE q.id = v_id;
    PERFORM pg_temp.ok(NOT comms.fn_dm_pair_connected(v_y, v_bp.freelancer_profile_id)
                       AND v_text = 'Need it fast, ring [phone hidden] | by Friday, mail [email hidden] | [iban hidden]',
        format('11j a quote request between a buyer and a seller never connected (%L)', v_text));
    INSERT INTO marketplace.quote_offers (quote_request_id, author_user_id, scope, deliverables, price_cents, currency,
                                          turnaround_days, expires_at)
    VALUES (v_id, v_bp.freelancer_profile_id, 'Done in a week, tip paypal.me/probehandle', ARRAY['Logo', 'Call 07700 900123'],
            50000, 'USD', 7, now() + interval '7 days')
    RETURNING * INTO o;
    PERFORM pg_temp.ok(o.scope = 'Done in a week, tip [link hidden]' AND o.deliverables = ARRAY['Logo', 'Call [phone hidden]']
                       AND o.terms_hash = marketplace.fn_quote_hash(marketplace.fn_quote_terms(o)),
        format('11k its offer is masked before its terms are hashed (%L, %s)', o.scope, o.deliverables));

    INSERT INTO scheduling.discovery_calls (host_schedule_id, host_user_id, requester_user_id, proposed_start, proposed_end, agenda)
    VALUES (current_setting('probe.schedule')::uuid, v_client, v_a, now() + interval '9 days',
            now() + interval '9 days 30 minutes', 'Intro call, or WhatsApp 07700 900123')
    RETURNING id, agenda INTO v_id, v_text;
    PERFORM pg_temp.ok(v_text = 'Intro call, or WhatsApp [phone hidden]', format('11l a discovery call''s agenda (%L)', v_text));
    UPDATE scheduling.discovery_calls SET cancellation_reason = 'Busy, mail probe@example.com' WHERE id = v_id
    RETURNING cancellation_reason INTO v_text;
    PERFORM pg_temp.ok(v_text = 'Busy, mail [email hidden]', format('11m and why it was cancelled (%L)', v_text));

    -- An engagement's entry: its location, a seat's note, a proposed time's note and a history line.
    INSERT INTO scheduling.events (project_id, title, location, starts_at, ends_at, created_by)
    VALUES (v_p, 'Kick-off', 'Ring 07700 900123 at the gate', now() + interval '10 days', now() + interval '10 days 1 hour', v_client)
    RETURNING id, location INTO v_ev, v_text;
    PERFORM pg_temp.ok(v_text = 'Ring [phone hidden] at the gate', format('11n an engagement entry''s location (%L)', v_text));
    INSERT INTO scheduling.event_attendees (event_id, user_id, note) VALUES (v_ev, v_fl, 'Late, text 07700 900123')
    RETURNING note INTO v_text;
    PERFORM pg_temp.ok(v_text = 'Late, text [phone hidden]', format('11o a seat''s note (%L)', v_text));
    INSERT INTO scheduling.event_reschedules (event_id, mode, status, opened_by_user_id, opened_at)
    VALUES (v_ev, 'counterparty', 'collecting', v_fl, now()) RETURNING id INTO v_round;
    INSERT INTO scheduling.reschedule_proposals (reschedule_id, starts_at, ends_at, proposed_by_user_id, proposed_by_role, note)
    VALUES (v_round, now() + interval '11 days', now() + interval '11 days 1 hour', v_fl, 'attendee', 'Or mail probe@example.com')
    RETURNING note INTO v_text;
    PERFORM pg_temp.ok(v_text = 'Or mail [email hidden]', format('11p a proposed time''s note (%L)', v_text));
    INSERT INTO scheduling.event_history (event_id, kind, actor_user_id, summary, detail)
    VALUES (v_ev, 'rsvp', v_fl, 'Going', 'Or mail probe@example.com') RETURNING detail INTO v_text;
    PERFORM pg_temp.ok(v_text = 'Or mail [email hidden]', format('11q and the history line that repeats it (%L)', v_text));

    -- An entry on the client's own schedule: its location is masked once the other side is seated.
    PERFORM pg_temp.act(v_client);
    INSERT INTO scheduling.events (schedule_id, title, location, starts_at, ends_at, created_by)
    VALUES (current_setting('probe.schedule')::uuid, 'Walkthrough', 'Ring 07700 900123',
            now() + interval '12 days', now() + interval '12 days 1 hour', v_client)
    RETURNING id, location INTO v_own, v_text;
    PERFORM pg_temp.ok(v_text = 'Ring 07700 900123', '11r an own entry''s location is stored as written while nobody is seated');
    PERFORM scheduling.invite_to_event(v_own, ARRAY[v_fl]);
    SELECT e.location INTO v_text FROM scheduling.events e WHERE e.id = v_own;
    PERFORM pg_temp.ok(v_text = 'Ring [phone hidden]', format('11s and masked once the other side is seated (%L)', v_text));

    -- Tier 1's door, for a person, a service and an entry.
    PERFORM pg_temp.act(v_y);
    SET LOCAL ROLE authenticated;
    v_text := comms.fn_write_mask_scope('person', v_bp.freelancer_profile_id) || '/'
              || comms.fn_write_mask_scope('blueprint', v_bp.id);
    RESET ROLE;
    PERFORM pg_temp.ok(v_text = 'all/all', format('11t Tier 1 answers all for a seller never met, and for a new engagement (%s)', v_text));
    PERFORM pg_temp.act(v_fl);
    SET LOCAL ROLE authenticated;
    v_text := comms.fn_write_mask_scope('event', v_ev);
    RESET ROLE;
    PERFORM pg_temp.ok(v_text = 'all', format('11u and for an engagement''s entry its seat writes on (%s)', v_text));
    PERFORM pg_temp.act(v_b);
    SET LOCAL ROLE authenticated;
    v_text := pg_temp.refused(format('SELECT comms.fn_write_mask_scope(%L, %L)', 'event', v_ev));
    RESET ROLE;
    PERFORM pg_temp.ok(v_text = '42501', format('11v and refuses a stranger''s entry (%s)', v_text));
    PERFORM pg_temp.act(NULL);

    -- Public copy: refused, never masked.
    PERFORM pg_temp.ok(pg_temp.refused(format('UPDATE projects.project_stages SET name = %L WHERE id = %L',
                                              'Design, ring 07700 900123', v_stage)) = '22023/public_copy/name'
                       AND pg_temp.refused(format('UPDATE projects.project_stages SET default_tasks = %L::jsonb WHERE id = %L',
                                                  jsonb_build_array(jsonb_build_object('id', gen_random_uuid(),
                                                                                       'text', 'mail probe@example.com')),
                                                  v_stage)) = '22023/public_copy/default_tasks'
                       AND pg_temp.refused(format('UPDATE projects.project_stages SET name = %L WHERE id = %L',
                                                  'Design v2', v_stage)) IS NULL,
        '11w a stage''s name and checklist refuse a contact detail; a clean one is stored');
    PERFORM pg_temp.ok(pg_temp.refused(format('INSERT INTO projects.stage_staffing_roles (project_stage_id, role_title) VALUES (%L, %L)',
                                              v_stage, 'Lead, mail probe@example.com')) = '22023/public_copy/role_title'
                       AND pg_temp.refused(format('INSERT INTO projects.stage_open_seats (project_stage_id, description_of_need) VALUES (%L, %L)',
                                                  v_stage, 'Ring 07700 900123')) = '22023/public_copy/description_of_need'
                       AND pg_temp.refused(format('INSERT INTO projects.stage_budget_rules (project_stage_id, rule_type, amount_currency, amount_cents, notes) VALUES (%L, %L, %L, 100, %L)',
                                                  v_stage, 'cap', 'USD', 'Pay GB82WEST12345698765432')) = '22023/public_copy/notes'
                       AND pg_temp.refused(format('INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats) VALUES (%L, %L, %L, 4)',
                                                  v_p, v_stage, 'Cohort, ring 07700 900123')) = '22023/public_copy/name',
        '11x a staffing role, an open seat, a budget note and a cohort''s name are refused');
    INSERT INTO projects.curriculum_modules (project_stage_id, title) VALUES (v_stage, 'Intro') RETURNING id INTO v_module;
    PERFORM pg_temp.ok(pg_temp.refused(format('UPDATE projects.curriculum_modules SET summary = %L WHERE id = %L',
                                              'Mail probe@example.com', v_module)) = '22023/public_copy/summary'
                       AND pg_temp.refused(format('INSERT INTO projects.curriculum_lessons (module_id, title) VALUES (%L, %L)',
                                                  v_module, 'Ring 07700 900123')) = '22023/public_copy/title',
        '11y a curriculum module''s summary and a lesson''s title are refused');

    -- A priced quote's words reach a stage masked: the floor never stops a paid order.
    INSERT INTO projects.projects (id, owner_user_id, client_user_id, title, status, visibility, currency, budget_type,
                                   source_blueprint_id)
    VALUES (v_p3, v_bp.freelancer_profile_id, v_y, 'D21 probe service', 'active', 'invite_only', 'USD', 'fixed_price', v_bp.id);
    PERFORM pg_temp.act(v_bp.freelancer_profile_id);
    PERFORM marketplace.fn_write_blueprint_stages(v_p3, v_bp, jsonb_build_array(jsonb_build_object(
        'ord', 1, 'unit_price_cents', 10000, 'intensity', 'standard', 'intensity_locked', false,
        'stage', jsonb_build_object('name', 'Logo, ring 07700 900123', 'description', 'Mail probe@example.com',
                                    'deliverables', jsonb_build_array('Call 07700 900123')))));
    SELECT * INTO s FROM projects.project_stages x WHERE x.project_id = v_p3;
    PERFORM pg_temp.ok(s.name = 'Logo, ring [phone hidden]' AND s.description_text = 'Mail [email hidden]'
                       AND s.milestone = 'Call [phone hidden]' AND s.default_tasks -> 0 ->> 'text' = 'Call [phone hidden]',
        format('11z a priced quote''s stage is written masked (%L, %L, %L)', s.name, s.description_text, s.milestone));
END $$;
-- #endregion

ROLLBACK;
