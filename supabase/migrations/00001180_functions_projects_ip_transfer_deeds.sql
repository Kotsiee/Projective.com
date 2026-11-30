-- =============================================================================================
-- 00001180_functions_projects_ip_transfer_deeds.sql — the signed transfer record issued when a
-- ticket escrow's money has finally cleared to its payee (LEGAL_COMPLIANCE LG4, Decisions #530, #643).
--
-- The lifecycle of a projects.ip_transfer_deeds row (PRODUCT_MANAGEMENT.md §3.12):
--   requested — recorded in the transaction that cleared the escrow's last clearing row
--               (finance.fn_mature_pending_releases), or at the immediate credit when
--               `pending_release_days` is 0 (finance.fn_wallet_credit_pending), one per escrow;
--   issued    — the `legal-issue-deeds` job hashed the delivered files' stored bytes, signed the
--               record's RFC 8785 canonical JSON with the platform's Ed25519 key, and this file's
--               issue door checked the payload against the database and wrote it, once, for good;
--   withdrawn — the issue job's claim found the escrow had not finally released after all (a Fair Exit
--               or a split ruling that settled on the immediate-credit path). Never issued.
-- Nothing is ever deleted, and an issued or withdrawn row is never changed again
-- (projects.trg_ip_transfer_deeds_guard, 00001820).
--
-- In the projects schema beside the other ticket-money definers. Every function pins search_path
-- to '' and schema-qualifies each name.
-- =============================================================================================

-- #region 1. When an escrow's money has finally cleared (Decision #530 (a), (b))
-- True when a ticket escrow has released in full and every part of what it paid has cleared to its
-- payee for good: the escrow is `released`; it was not settled through Fair Exit's split (a
-- `fair_exit_refund` credit, a Fair Exit window that did not close by fact, a Fair Exit clearing
-- reason, or a split or refund ruling on its ticket's stage since the escrow was funded); none of its
-- clearing rows is still `pending` or `on_hold`; and no clearing row was ever recovered by a lost
-- dispute (`hold_chargeback_id`, DB6, or `hold_dispute_id`, EX2, kept after the dispute closes, with
-- `recovered_cents` above 0). A won dispute leaves its row unrecovered, so it clears and counts. An
-- escrow that paid nothing out (no clearing row and no earned credit) is not a transfer. Internal.
-- PL/pgSQL, so its body is bound at the first call: finance.fn_is_income_reason is created after this file.
CREATE OR REPLACE FUNCTION projects.fn_ip_deed_escrow_final(p_escrow uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1
          FROM finance.escrows e
         WHERE e.id = p_escrow
           AND e.status = 'released'
           AND e.ticket_id IS NOT NULL
           AND e.cohort_membership_id IS NULL
           AND e.payee_id IS NOT NULL
           AND NOT EXISTS (
                SELECT 1 FROM finance.transactions t
                 WHERE t.ref_table = 'escrows' AND t.ref_id = e.id AND t.reason = 'fair_exit_refund')
           AND NOT EXISTS (
                SELECT 1 FROM projects.fair_exit_windows w
                 WHERE w.escrow_id = e.id AND w.settled_by IS DISTINCT FROM 'fact')
           AND NOT EXISTS (
                SELECT 1 FROM finance.disputes d
                 WHERE d.subject_kind = 'ticket_escrow' AND d.ticket_id = e.ticket_id
                   AND d.stage_id = e.project_stage_id
                   AND d.status IN ('resolved_split', 'resolved_refund')
                   AND d.resolved_at >= e.created_at)
           AND NOT EXISTS (
                SELECT 1 FROM finance.pending_releases pr
                 WHERE pr.escrow_id = e.id
                   AND (pr.reason IN ('fair_exit_release', 'fair_exit_release_vault_retention')
                        OR pr.state IN ('pending', 'on_hold')
                        OR (pr.recovered_cents > 0
                            AND (pr.hold_chargeback_id IS NOT NULL OR pr.hold_dispute_id IS NOT NULL))))
           AND (
                EXISTS (SELECT 1 FROM finance.pending_releases pr WHERE pr.escrow_id = e.id)
                OR EXISTS (
                    SELECT 1 FROM finance.transactions t
                     WHERE t.ref_table = 'escrows' AND t.ref_id = e.id AND t.direction = 'credit'
                       AND finance.fn_is_income_reason(t.reason)))
    );
END;
$$;
-- #endregion

-- #region 2. Recording the request (Decision #530 (a); one PERFORM in each of the two 00001240 doors)
-- Records the escrow's transfer request when it has finally cleared, once: a replay, a second
-- clearing row of the same escrow or the next sweep adds nothing (uq_ip_transfer_deeds_escrow).
-- Called by finance.fn_mature_pending_releases for each row it closes (p_release that row) and by
-- finance.fn_wallet_credit_pending's zero-day branch for each credit it makes (p_release NULL). A NULL
-- escrow (an order's row) and a Fair Exit's own clearing reason return at once; everything else is
-- projects.fn_ip_deed_escrow_final's to decide, so a team release that clears as several rows is
-- recorded by the row that clears last. Moves no money. Internal.
CREATE OR REPLACE FUNCTION projects.fn_record_ip_transfer_request(
    p_escrow uuid, p_reason text DEFAULT NULL, p_release uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    e finance.escrows;
    v_project uuid;
BEGIN
    IF p_escrow IS NULL OR p_reason IN ('fair_exit_release', 'fair_exit_release_vault_retention') THEN
        RETURN;
    END IF;
    IF NOT projects.fn_ip_deed_escrow_final(p_escrow) THEN
        RETURN;
    END IF;
    SELECT * INTO e FROM finance.escrows x WHERE x.id = p_escrow;
    SELECT s.project_id INTO v_project FROM projects.project_stages s WHERE s.id = e.project_stage_id;
    INSERT INTO projects.ip_transfer_deeds (
        escrow_id, ticket_id, stage_id, project_id, pending_release_id,
        assignor_user_id, assignor_team_id, assignee_user_id, assignee_business_id, document_slug
    )
    VALUES (
        e.id, e.ticket_id, e.project_stage_id, v_project, p_release,
        CASE WHEN e.payee_type = 'freelancer'::public.assignment_type THEN e.payee_id END,
        CASE WHEN e.payee_type = 'team'::public.assignment_type THEN e.payee_id END,
        e.payer_user_id, e.payer_business_id, 'ip-transfer-deed'
    )
    ON CONFLICT (escrow_id) DO NOTHING;
END;
$$;
-- #endregion

-- #region 3. The record's facts, as the database holds them
-- One party as the record names it: its kind, id, handle and name (a business's legal name too).
CREATE OR REPLACE FUNCTION projects.fn_ip_deed_party(p_kind text, p_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE p_kind
        WHEN 'person' THEN (
            SELECT pg_catalog.jsonb_build_object(
                'kind', 'person', 'id', u.user_id, 'handle', u.username,
                'name', NULLIF(pg_catalog.btrim(pg_catalog.concat_ws(' ', u.first_name, u.last_name)), ''))
              FROM org.users_public u WHERE u.user_id = p_id)
        WHEN 'team' THEN (
            SELECT pg_catalog.jsonb_build_object('kind', 'team', 'id', t.id, 'handle', t.slug, 'name', t.name)
              FROM org.teams t WHERE t.id = p_id)
        WHEN 'business' THEN (
            SELECT pg_catalog.jsonb_build_object(
                'kind', 'business', 'id', b.id, 'handle', b.slug, 'name', b.name,
                'legalName', NULLIF(pg_catalog.btrim(COALESCE(b.legal_name, '')), ''))
              FROM org.business_profiles b WHERE b.id = p_id)
    END;
$$;

-- Everything a record states that the database decides, for the issue job to sign and for the issue
-- door to check the signed payload against. The IP setting is the effective one as at this call
-- (Decision #530 (f)): the stage's override, else the project's mode. The deed version is the one in
-- effect today (org.fn_current_legal_version). The assignor's acceptances are referenced, never copied
-- (Decision #530 (g)): the acting person's newest acceptance of the IP Transfer Deed (LG3's, at the
-- claim), else their newest acceptance of the Terms; the acting person is the payee, or on a team
-- ticket its assignee, else the team's owner. The files are those of the ticket's accepted
-- submissions for the escrow's stage, with where their bytes are stored (for the job to hash; the
-- payload never carries the storage path). Internal.
CREATE OR REPLACE FUNCTION projects.fn_ip_deed_facts(p_deed uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    d projects.ip_transfer_deeds;
    e finance.escrows;
    v_actor uuid;
    v_acceptances jsonb;
    v_files jsonb;
    v_cleared timestamptz;
BEGIN
    SELECT * INTO d FROM projects.ip_transfer_deeds x WHERE x.id = p_deed;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    SELECT * INTO e FROM finance.escrows x WHERE x.id = d.escrow_id;

    v_actor := COALESCE(
        d.assignor_user_id,
        (SELECT tk.current_assignee_id FROM projects.tickets tk WHERE tk.id = d.ticket_id),
        (SELECT t.owner_user_id FROM org.teams t WHERE t.id = d.assignor_team_id)
    );
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', a.id, 'document', a.document_slug, 'version', a.version, 'acceptedAt', a.accepted_at)
           ORDER BY a.document_slug), '[]'::jsonb)
      INTO v_acceptances
      FROM (
        SELECT la.*
          FROM org.legal_acceptances la
         WHERE la.user_id = v_actor AND la.kind = 'accepted'
           AND la.document_slug IN ('ip-transfer-deed', 'terms')
         ORDER BY (la.document_slug = 'ip-transfer-deed') DESC, la.accepted_at DESC, la.id
         LIMIT 1
      ) a;

    SELECT COALESCE(pg_catalog.jsonb_agg(f.obj ORDER BY f.name, f.id), '[]'::jsonb)
      INTO v_files
      FROM (
        SELECT DISTINCT ON (i.id) i.id, i.display_name AS name,
               pg_catalog.jsonb_build_object(
                   'id', i.id, 'name', i.display_name, 'mimeType', i.mime_type, 'sizeBytes', i.size_bytes,
                   'stored', (i.source = 'supabase'::files.file_source AND i.status = 'uploaded'::files.file_status),
                   'bucket', i.bucket_id, 'path', i.storage_path) AS obj
          FROM projects.stage_submissions s
          JOIN projects.submission_files sf ON sf.submission_id = s.id
          JOIN files.items i ON i.id = sf.file_id
         WHERE s.ticket_id = d.ticket_id AND s.project_stage_id = d.stage_id AND s.status = 'accepted'
         ORDER BY i.id
      ) f;

    SELECT COALESCE(pg_catalog.max(pr.matured_at), e.released_at)
      INTO v_cleared FROM finance.pending_releases pr WHERE pr.escrow_id = e.id;

    RETURN pg_catalog.jsonb_build_object(
        'deedId', d.id,
        'slug', d.slug,
        'project', (SELECT pg_catalog.jsonb_build_object('id', p.id, 'slug', p.slug, 'title', p.title)
                      FROM projects.projects p WHERE p.id = d.project_id),
        'stage', (SELECT pg_catalog.jsonb_build_object('id', s.id, 'slug', s.slug, 'name', s.name)
                    FROM projects.project_stages s WHERE s.id = d.stage_id),
        'ticket', (SELECT pg_catalog.jsonb_build_object('id', tk.id, 'slug', tk.slug, 'title', tk.title)
                     FROM projects.tickets tk WHERE tk.id = d.ticket_id),
        'escrow', pg_catalog.jsonb_build_object(
            'id', e.id, 'currency', pg_catalog.upper(e.currency), 'amountMinor', e.amount_cents,
            'releasedAt', e.released_at, 'clearedAt', v_cleared),
        'assignor', CASE WHEN d.assignor_user_id IS NOT NULL
                         THEN projects.fn_ip_deed_party('person', d.assignor_user_id)
                         ELSE projects.fn_ip_deed_party('team', d.assignor_team_id) END,
        'assignee', CASE WHEN d.assignee_user_id IS NOT NULL
                         THEN projects.fn_ip_deed_party('person', d.assignee_user_id)
                         ELSE projects.fn_ip_deed_party('business', d.assignee_business_id) END,
        'ip', (SELECT pg_catalog.jsonb_build_object(
                          'mode', COALESCE(s.ip_ownership_override, p.ip_ownership_mode),
                          'portfolioRights', p.portfolio_display_rights)
                 FROM projects.project_stages s JOIN projects.projects p ON p.id = s.project_id
                WHERE s.id = d.stage_id),
        'deed', pg_catalog.jsonb_build_object(
            'document', 'ip-transfer-deed', 'version', org.fn_current_legal_version('ip-transfer-deed')),
        'acceptances', v_acceptances,
        'files', v_files
    );
END;
$$;
-- #endregion

-- #region 4. The issue job's doors (service role only; the `legal-issue-deeds` job, 00005060)
-- Claims up to p_limit requests for the job: oldest first, FOR UPDATE SKIP LOCKED, each leased for
-- 15 minutes so two overlapping runs never take the same one. A request whose escrow no longer
-- reads as finally released is withdrawn here and not handed out. Answers one facts object per
-- claimed request (projects.fn_ip_deed_facts), with its attempt number.
CREATE OR REPLACE FUNCTION projects.claim_ip_transfer_requests(p_limit integer DEFAULT 10)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r projects.ip_transfer_deeds;
    v_out jsonb := '[]'::jsonb;
BEGIN
    FOR r IN
        SELECT * FROM projects.ip_transfer_deeds d
         WHERE d.state = 'requested' AND (d.claimed_until IS NULL OR d.claimed_until <= pg_catalog.now())
         ORDER BY d.requested_at, d.id
         LIMIT GREATEST(LEAST(COALESCE(p_limit, 10), 50), 1)
           FOR UPDATE SKIP LOCKED
    LOOP
        IF NOT projects.fn_ip_deed_escrow_final(r.escrow_id) THEN
            UPDATE projects.ip_transfer_deeds
               SET state = 'withdrawn', withdrawn_at = pg_catalog.now(),
                   withdrawn_reason = 'not_finally_released', claimed_until = NULL
             WHERE id = r.id;
            CONTINUE;
        END IF;
        UPDATE projects.ip_transfer_deeds
           SET attempts = attempts + 1, claimed_until = pg_catalog.now() + interval '15 minutes'
         WHERE id = r.id;
        v_out := v_out || pg_catalog.jsonb_build_array(
            projects.fn_ip_deed_facts(r.id) || pg_catalog.jsonb_build_object('attempt', r.attempts + 1));
    END LOOP;
    RETURN v_out;
END;
$$;

-- Issues one record, once. The job signed p_payload (the record's RFC 8785 canonical JSON) with the
-- key p_key_id / p_public_key; this door refuses, writing nothing, unless the request is still
-- `requested`, the escrow still reads as finally released, p_sha256 is the SHA-256 of p_payload, and
-- the payload names exactly what the database holds: the record's slug and key id, the escrow,
-- project, stage and ticket, both parties, the effective IP setting, the deed version in effect, the
-- acceptances and the set of delivered files (each stored file with a SHA-256, never a path), with
-- `issuedAt` inside the last 15 minutes. Then it tells both parties (`ip_transfer.issued`): the
-- person on each side, or the members of a paid team or paying business who hold `manage_projects`,
-- never a 13–17 account. Answers {issued, slug} or {issued: false, reason}.
CREATE OR REPLACE FUNCTION projects.issue_ip_transfer_deed(
    p_deed uuid, p_payload text, p_sha256 text, p_signature text, p_key_id text, p_public_key text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    d projects.ip_transfer_deeds;
    v_facts jsonb;
    v_body jsonb;
    v_issued_at timestamptz;
    v_files jsonb;
    v_title text;
    v_recipient uuid;
BEGIN
    SELECT * INTO d FROM projects.ip_transfer_deeds x WHERE x.id = p_deed FOR UPDATE;
    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('issued', false, 'reason', 'not_found');
    END IF;
    IF d.state <> 'requested' THEN
        RETURN pg_catalog.jsonb_build_object('issued', false, 'reason', 'not_requested', 'state', d.state);
    END IF;
    IF NOT projects.fn_ip_deed_escrow_final(d.escrow_id) THEN
        RETURN pg_catalog.jsonb_build_object('issued', false, 'reason', 'not_finally_released');
    END IF;
    IF p_payload IS NULL OR p_signature IS NULL OR NULLIF(pg_catalog.btrim(p_key_id), '') IS NULL
       OR NULLIF(pg_catalog.btrim(p_public_key), '') IS NULL
       OR pg_catalog.lower(COALESCE(p_sha256, '')) <> pg_catalog.encode(
              pg_catalog.sha256(pg_catalog.convert_to(p_payload, 'UTF8')), 'hex') THEN
        RETURN pg_catalog.jsonb_build_object('issued', false, 'reason', 'hash_mismatch');
    END IF;
    BEGIN
        v_body := p_payload::jsonb;
        v_issued_at := (v_body ->> 'issuedAt')::timestamptz;
    EXCEPTION WHEN others THEN
        RETURN pg_catalog.jsonb_build_object('issued', false, 'reason', 'payload_unreadable');
    END;

    v_facts := projects.fn_ip_deed_facts(d.id);
    v_files := (
        SELECT COALESCE(pg_catalog.jsonb_agg(f - 'bucket' - 'path' ORDER BY f ->> 'id'), '[]'::jsonb)
          FROM pg_catalog.jsonb_array_elements(v_facts -> 'files') f
    );
    IF v_body ->> 'type' IS DISTINCT FROM 'projective.ip-transfer-record'
       OR v_body ->> 'slug' IS DISTINCT FROM d.slug
       OR v_body ->> 'keyId' IS DISTINCT FROM p_key_id
       OR v_issued_at IS NULL
       OR v_issued_at > pg_catalog.now() + interval '1 minute'
       OR v_issued_at < pg_catalog.now() - interval '15 minutes'
       OR (v_body -> 'escrow') IS DISTINCT FROM (v_facts -> 'escrow')
       OR (v_body -> 'project') IS DISTINCT FROM (v_facts -> 'project')
       OR (v_body -> 'stage') IS DISTINCT FROM (v_facts -> 'stage')
       OR (v_body -> 'ticket') IS DISTINCT FROM (v_facts -> 'ticket')
       OR (v_body -> 'assignor') IS DISTINCT FROM (v_facts -> 'assignor')
       OR (v_body -> 'assignee') IS DISTINCT FROM (v_facts -> 'assignee')
       OR (v_body -> 'ip') IS DISTINCT FROM (v_facts -> 'ip')
       OR (v_body -> 'deed') IS DISTINCT FROM (v_facts -> 'deed')
       OR (v_body -> 'acceptances') IS DISTINCT FROM (v_facts -> 'acceptances') THEN
        RETURN pg_catalog.jsonb_build_object('issued', false, 'reason', 'facts_changed');
    END IF;
    -- The signed files are the delivered files, each as the database knows it plus, for a stored
    -- one, the SHA-256 the job read from its bytes (64 lowercase hex), and never anything else.
    IF pg_catalog.jsonb_typeof(v_body -> 'files') IS DISTINCT FROM 'array'
       OR (SELECT COALESCE(pg_catalog.jsonb_agg(f - 'sha256' ORDER BY f ->> 'id'), '[]'::jsonb)
             FROM pg_catalog.jsonb_array_elements(v_body -> 'files') f) IS DISTINCT FROM v_files
       OR EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements(v_body -> 'files') f
             WHERE CASE WHEN (f ->> 'stored')::boolean
                        THEN COALESCE(f ->> 'sha256', '') !~ '^[0-9a-f]{64}$'
                        ELSE f ? 'sha256' END) THEN
        RETURN pg_catalog.jsonb_build_object('issued', false, 'reason', 'manifest_mismatch');
    END IF;

    UPDATE projects.ip_transfer_deeds
       SET state = 'issued',
           issued_at = v_issued_at,
           ip_mode = (v_facts -> 'ip' ->> 'mode')::public.ip_option_mode,
           portfolio_rights = (v_facts -> 'ip' ->> 'portfolioRights')::public.portfolio_rights,
           document_version = v_facts -> 'deed' ->> 'version',
           acceptance_ids = ARRAY(SELECT (a ->> 'id')::uuid FROM pg_catalog.jsonb_array_elements(v_facts -> 'acceptances') a),
           manifest = v_body -> 'files',
           payload_canonical = p_payload,
           payload_sha256 = pg_catalog.lower(p_sha256),
           signature = p_signature,
           key_id = p_key_id,
           public_key = p_public_key,
           claimed_until = NULL,
           last_error = NULL
     WHERE id = d.id;

    v_title := COALESCE(v_facts -> 'ticket' ->> 'title', 'your work');
    FOR v_recipient IN
        SELECT DISTINCT x.user_id FROM (
            SELECT d.assignor_user_id AS user_id
            UNION ALL SELECT d.assignee_user_id
            UNION ALL SELECT m.user_id FROM org.team_members m
             WHERE m.team_id = d.assignor_team_id AND m.status = 'active'
               AND 'manage_projects'::org.workspace_capability
                   = ANY (org.fn_member_capabilities('team', m.team_id, m.user_id))
            UNION ALL SELECT m.user_id FROM org.business_members m
             WHERE m.business_id = d.assignee_business_id AND m.status = 'active'
               AND 'manage_projects'::org.workspace_capability
                   = ANY (org.fn_member_capabilities('business', m.business_id, m.user_id))
        ) x
         WHERE x.user_id IS NOT NULL AND NOT org.fn_is_minor(x.user_id)
    LOOP
        PERFORM comms.fn_notify(
            v_recipient, 'ip_transfer.issued', 'Transfer record issued',
            pg_catalog.format('The signed transfer record for "%s" is ready: it names the delivered files, the project, both parties and the IP setting.', v_title),
            'projects.ip_transfer_deeds', d.id,
            pg_catalog.jsonb_build_object('slug', d.slug, 'ip_mode', v_facts -> 'ip' ->> 'mode')
        );
    END LOOP;

    RETURN pg_catalog.jsonb_build_object('issued', true, 'slug', d.slug);
END;
$$;

-- A failed attempt (a file that could not be read, a refused issue): the request stays `requested`
-- with the error kept, and is handed out again after a backoff of 5 minutes doubling per attempt, at
-- most 12 hours. Nothing partial is ever written: the record is issued whole or not at all.
CREATE OR REPLACE FUNCTION projects.fail_ip_transfer_deed(p_deed uuid, p_error text)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE projects.ip_transfer_deeds
       SET last_error = pg_catalog.left(COALESCE(p_error, 'unknown'), 500),
           claimed_until = pg_catalog.now() + pg_catalog.make_interval(
               mins => LEAST(5 * (2 ^ LEAST(GREATEST(attempts - 1, 0), 8))::integer, 720))
     WHERE id = p_deed AND state = 'requested';
$$;
-- #endregion

-- #region 5. Who reads a record (the RLS helper, 00002011) and the public check (Decision #530 (e))
-- Is the caller a party to a record with these parties? The person paid or paying, or a member of
-- the paid team or the paying business who holds `manage_projects`; never a 13–17 account. The
-- policy on projects.ip_transfer_deeds calls it as the invoking role.
CREATE OR REPLACE FUNCTION projects.fn_ip_deed_reader(
    p_assignor_user uuid, p_assignor_team uuid, p_assignee_user uuid, p_assignee_business uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid() IS NOT NULL
       AND NOT org.fn_is_minor(auth.uid())
       AND (
            auth.uid() = p_assignor_user
            OR auth.uid() = p_assignee_user
            OR (p_assignor_team IS NOT NULL AND org.fn_member_can('team', p_assignor_team, 'manage_projects'))
            OR (p_assignee_business IS NOT NULL
                AND org.fn_member_can('business', p_assignee_business, 'manage_projects'))
       );
$$;

-- The public check: given a record's slug and the SHA-256 of its payload, answers only whether it is
-- an issued record and when it was issued; never a party, a project or a file. Open to anon.
CREATE OR REPLACE FUNCTION projects.verify_ip_transfer_deed(p_slug text, p_sha256 text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        (SELECT pg_catalog.jsonb_build_object('valid', true, 'issuedAt', d.issued_at)
           FROM projects.ip_transfer_deeds d
          WHERE d.slug = pg_catalog.btrim(COALESCE(p_slug, ''))
            AND d.state = 'issued'
            AND d.payload_sha256 = pg_catalog.lower(pg_catalog.btrim(COALESCE(p_sha256, '')))),
        pg_catalog.jsonb_build_object('valid', false)
    );
$$;

-- Every public key a record has been signed with: its key id, the key, and the first and last time
-- it signed. The app adds the key it signs with now (/legal/transfer-keys). Open to anon.
CREATE OR REPLACE FUNCTION projects.list_ip_deed_keys()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'keyId', k.key_id, 'publicKey', k.public_key, 'firstUsed', k.first_used, 'lastUsed', k.last_used)
           ORDER BY k.first_used), '[]'::jsonb)
      FROM (
        SELECT u.key_id, u.public_key, pg_catalog.min(u.used_at) AS first_used,
               pg_catalog.max(u.used_at) AS last_used
          FROM (
            SELECT d.key_id, d.public_key, d.issued_at AS used_at
              FROM projects.ip_transfer_deeds d
             WHERE d.state = 'issued'
            UNION ALL
            -- An audit pack's manifest is signed with the same key (LEGAL LG5, Decision #646).
            SELECT a.key_id, a.public_key, a.ready_at
              FROM projects.audit_packs a
             WHERE a.status IN ('ready', 'expired') AND a.key_id IS NOT NULL
          ) u
         GROUP BY u.key_id, u.public_key
      ) k;
$$;
-- #endregion

-- #region 6. Append-only (the trigger is 00001820's)
-- A request may change only while it is `requested`, and then only in the job's bookkeeping and its
-- one move to `issued` or `withdrawn`; what it is about never changes. An issued or withdrawn row is
-- final. Nothing is deleted or truncated, for any role.
CREATE OR REPLACE FUNCTION projects.trg_ip_transfer_deeds_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
        RAISE EXCEPTION 'projects.ip_transfer_deeds is append-only: % refused', TG_OP USING ERRCODE = '55000';
    END IF;
    IF OLD.state <> 'requested' THEN
        RAISE EXCEPTION 'transfer record % is %, and never changes again', OLD.slug, OLD.state USING ERRCODE = '55000';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.slug IS DISTINCT FROM OLD.slug
       OR NEW.escrow_id IS DISTINCT FROM OLD.escrow_id OR NEW.ticket_id IS DISTINCT FROM OLD.ticket_id
       OR NEW.stage_id IS DISTINCT FROM OLD.stage_id OR NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.pending_release_id IS DISTINCT FROM OLD.pending_release_id
       OR NEW.assignor_user_id IS DISTINCT FROM OLD.assignor_user_id
       OR NEW.assignor_team_id IS DISTINCT FROM OLD.assignor_team_id
       OR NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id
       OR NEW.assignee_business_id IS DISTINCT FROM OLD.assignee_business_id
       OR NEW.requested_at IS DISTINCT FROM OLD.requested_at THEN
        RAISE EXCEPTION 'transfer record %: what it is about never changes', OLD.slug USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion
