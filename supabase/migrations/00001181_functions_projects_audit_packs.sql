-- =============================================================================================
-- 00001181_functions_projects_audit_packs.sql — a project's audit pack (LEGAL_COMPLIANCE LG5,
-- Decisions #530 (B), #646; PRODUCT_SPEC §Identity, Taxes & Compliance 4).
--
-- /legal/workspace/audit-packs files a request (projects.request_audit_pack); the `legal-audit-packs`
-- job (00005060, POST /api/legal/cron/audit-packs) claims it, reads each part through
-- projects.collect_audit_pack, writes one ZIP whose manifest lists every file with its SHA-256 and is
-- signed with the transfer records' key, uploads it to the private `audit_packs` bucket and settles the
-- row; the same job removes each archive once its 7 days are up. The data export's pattern (#450):
--   * one open request per requester and project, and at most one a day (a failed one does not count);
--   * refused while the requester's account erasure is scheduled;
--   * the session must have signed in within the last 10 minutes (org.fn_session_signed_in_at);
--   * never a 13–17 account (`minor_refused`, as LG4's reader refuses one), and nobody who is not that
--     side of the project (`not_party`, one answer for a project that does not exist).
-- Who gets which pack (Decision #530 (B), ruled A) is decided here, part by part, never by the job:
--   * `client`: the whole project — every issued transfer record, every party's acceptances, the NDA,
--     every invoice that carries a line for one of its escrows (whole, other projects' lines included,
--     since a consolidated invoice spans many), its escrows and the card payments that funded them;
--   * `payee`: the transfer records they made (in person, or for a team they manage), their own
--     acceptances, the NDA, and their own clearing rows on the project's escrows; never an invoice, an
--     escrow list, a receipt or another payee's row.
-- An operator produces either for a dispute (projects.produce_audit_pack), recorded in the audit log.
-- The constants are mirrored by AUDIT_PACK_POLICY (@projective/types/legal).
-- =============================================================================================

-- #region 1. Who is a party
-- Whether p_user is the project's client party: the client person (COALESCE(client_user_id,
-- owner_user_id), Decision #427), or a member holding `manage_projects` (the capability LG4's records
-- name, Decision #643 (E)) in the client business or in a business that paid one of its escrows.
CREATE OR REPLACE FUNCTION projects.fn_audit_pack_client(p_project uuid, p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_user IS NOT NULL AND EXISTS (
        SELECT 1 FROM projects.projects p
         WHERE p.id = p_project
           AND (p_user = COALESCE(p.client_user_id, p.owner_user_id)
                OR EXISTS (
                    SELECT 1
                      FROM (SELECT p.client_business_id AS business_id
                            UNION
                            SELECT e.payer_business_id
                              FROM finance.escrows e
                              JOIN projects.project_stages s ON s.id = e.project_stage_id
                             WHERE s.project_id = p.id) b
                     WHERE b.business_id IS NOT NULL
                       AND 'manage_projects'::org.workspace_capability
                           = ANY (org.fn_member_capabilities('business', b.business_id, p_user)))));
$$;

-- The wallets whose clearing rows are p_user's own payouts: their personal wallets, and the vault of
-- each team in which they hold `manage_projects` (the payee a team ticket names).
CREATE OR REPLACE FUNCTION projects.fn_audit_pack_wallets(p_user uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT w.id FROM finance.wallets w
     WHERE p_user IS NOT NULL
       AND ((w.owner_type IN ('user', 'freelancer') AND w.owner_id = p_user)
            OR (w.owner_type = 'team'
                AND 'manage_projects'::org.workspace_capability
                    = ANY (org.fn_member_capabilities('team', w.owner_id, p_user))));
$$;

-- Whether p_user is paid on the project: one of its escrows names them, or a team they manage, as
-- payee, or a clearing row of one of its escrows credits a wallet of theirs (a team member's share, a
-- finder's fee).
CREATE OR REPLACE FUNCTION projects.fn_audit_pack_payee(p_project uuid, p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_user IS NOT NULL AND (
        EXISTS (
            SELECT 1 FROM finance.escrows e
              JOIN projects.project_stages s ON s.id = e.project_stage_id
             WHERE s.project_id = p_project
               AND ((e.payee_type = 'freelancer'::public.assignment_type AND e.payee_id = p_user)
                    OR (e.payee_type = 'team'::public.assignment_type
                        AND 'manage_projects'::org.workspace_capability
                            = ANY (org.fn_member_capabilities('team', e.payee_id, p_user)))))
        OR EXISTS (
            SELECT 1 FROM finance.pending_releases r
              JOIN finance.escrows e ON e.id = r.escrow_id
              JOIN projects.project_stages s ON s.id = e.project_stage_id
             WHERE s.project_id = p_project
               AND r.wallet_id IN (SELECT projects.fn_audit_pack_wallets(p_user))));
$$;

-- Whether p_user may still read pack p_pack: its requester, while still the party it was filed as
-- (an operator's pack: while still an operator), and never a 13–17 account.
CREATE OR REPLACE FUNCTION projects.fn_audit_pack_reader(p_pack uuid, p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_user IS NOT NULL AND NOT org.fn_is_minor(p_user) AND EXISTS (
        SELECT 1 FROM projects.audit_packs k
         WHERE k.id = p_pack AND k.requested_by = p_user
           AND CASE
                   WHEN k.dispute_id IS NOT NULL
                       THEN EXISTS (SELECT 1 FROM ops.admin_users a WHERE a.user_id = p_user)
                   WHEN k.side = 'client' THEN projects.fn_audit_pack_client(k.project_id, p_user)
                   ELSE projects.fn_audit_pack_payee(k.project_id, p_user)
               END);
$$;
-- #endregion

-- #region 2. The person's state
-- Where p_user stands: the projects they may request a pack for (and as which side, and when the next
-- may be filed), their packs newest first (a ready one past its expiry reads `expired`), whether this
-- session's sign-in is fresh enough, whether an erasure is scheduled, and whether they are 13–17, who
-- are offered nothing.
CREATE OR REPLACE FUNCTION projects.fn_audit_pack_state(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_minor boolean := org.fn_is_minor(p_user);
    v_projects jsonb := '[]'::jsonb;
    v_packs jsonb := '[]'::jsonb;
BEGIN
    IF NOT v_minor THEN
        WITH memberships AS (
            SELECT m.business_id FROM org.business_members m WHERE m.user_id = p_user AND m.status = 'active'
        ), teams AS (
            SELECT m.team_id FROM org.team_members m WHERE m.user_id = p_user AND m.status = 'active'
        ), candidates AS (
            SELECT p.id FROM projects.projects p WHERE p_user = COALESCE(p.client_user_id, p.owner_user_id)
            UNION
            SELECT p.id FROM projects.projects p WHERE p.client_business_id IN (SELECT business_id FROM memberships)
            UNION
            SELECT s.project_id FROM finance.escrows e
              JOIN projects.project_stages s ON s.id = e.project_stage_id
             WHERE e.payer_business_id IN (SELECT business_id FROM memberships)
                OR (e.payee_type = 'freelancer'::public.assignment_type AND e.payee_id = p_user)
                OR (e.payee_type = 'team'::public.assignment_type AND e.payee_id IN (SELECT team_id FROM teams))
            UNION
            SELECT s.project_id FROM finance.pending_releases r
              JOIN finance.escrows e ON e.id = r.escrow_id
              JOIN projects.project_stages s ON s.id = e.project_stage_id
             WHERE r.wallet_id IN (SELECT projects.fn_audit_pack_wallets(p_user))
        ), sided AS (
            SELECT p.id, p.slug, p.title, p.created_at,
                   projects.fn_audit_pack_client(p.id, p_user) AS client,
                   projects.fn_audit_pack_payee(p.id, p_user) AS payee
              FROM candidates c JOIN projects.projects p ON p.id = c.id
             WHERE p.status <> 'draft'::public.project_status
        )
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'slug', s.slug,
                   'title', s.title,
                   'sides', pg_catalog.to_jsonb(pg_catalog.array_remove(ARRAY[
                       CASE WHEN s.client THEN 'client' END, CASE WHEN s.payee THEN 'payee' END], NULL)),
                   'open', EXISTS (
                       SELECT 1 FROM projects.audit_packs k
                        WHERE k.requested_by = p_user AND k.project_id = s.id AND k.status IN ('pending', 'building')),
                   'next_request_at', (
                       SELECT CASE WHEN pg_catalog.max(k.requested_at) > pg_catalog.now() - interval '24 hours'
                                   THEN pg_catalog.max(k.requested_at) + interval '24 hours' END
                         FROM projects.audit_packs k
                        WHERE k.requested_by = p_user AND k.project_id = s.id AND k.status <> 'failed'
                          AND k.dispute_id IS NULL))
                   ORDER BY s.created_at DESC, s.id), '[]'::jsonb)
          INTO v_projects
          FROM sided s
         WHERE s.client OR s.payee;

        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'slug', k.slug,
                   'project_slug', p.slug,
                   'project_title', p.title,
                   'side', k.side,
                   'status', CASE WHEN k.status = 'ready' AND k.expires_at <= pg_catalog.now() THEN 'expired' ELSE k.status END,
                   'requested_at', k.requested_at,
                   'ready_at', k.ready_at,
                   'expires_at', k.expires_at,
                   'byte_size', k.byte_size,
                   'file_count', k.file_count,
                   'manifest_sha256', k.manifest_sha256,
                   'failure_reason', k.failure_reason,
                   'for_dispute', k.dispute_id IS NOT NULL)
                   ORDER BY k.requested_at DESC, k.id), '[]'::jsonb)
          INTO v_packs
          FROM (SELECT * FROM projects.audit_packs k0
                 WHERE k0.requested_by = p_user
                 ORDER BY k0.requested_at DESC, k0.id LIMIT 50) k
          JOIN projects.projects p ON p.id = k.project_id;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'minor', v_minor,
        'projects', v_projects,
        'packs', v_packs,
        'sign_in_fresh', COALESCE(org.fn_session_signed_in_at() >= pg_catalog.now() - interval '10 minutes', false),
        'account_closing', EXISTS (
            SELECT 1 FROM org.deletion_requests d
             WHERE d.user_id = p_user AND d.scope = 'account' AND d.status = 'scheduled'));
END;
$$;

-- Fail a pack for good: tell its requester (unless an erasure overtook it) and record it.
CREATE OR REPLACE FUNCTION projects.fn_fail_audit_pack(p_pack uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid;
BEGIN
    UPDATE projects.audit_packs
       SET status = 'failed', failed_at = pg_catalog.now(), failure_reason = p_reason
     WHERE id = p_pack AND status IN ('pending', 'building')
    RETURNING requested_by INTO v_user;
    IF v_user IS NULL THEN
        RETURN;
    END IF;
    IF p_reason <> 'account_erased' THEN
        PERFORM comms.fn_notify(
            v_user, 'audit_pack.failed', 'Your audit pack couldn''t be prepared',
            CASE p_reason
                WHEN 'too_large' THEN 'It came out too large to store. Contact us and we''ll send it another way.'
                ELSE 'Something went wrong while we were preparing it. You can request it again.'
            END,
            'audit_packs', p_pack, pg_catalog.jsonb_build_object('reason', p_reason), NULL, NULL, NULL, NULL,
            '/legal/workspace/audit-packs');
    END IF;
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_user, 'legal.audit_pack_failed', 'projects.audit_packs', p_pack,
            pg_catalog.jsonb_build_object('reason', p_reason));
END;
$$;
-- #endregion

-- #region 3. The person's doors
CREATE OR REPLACE FUNCTION projects.get_audit_packs()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    RETURN projects.fn_audit_pack_state(v_uid);
END;
$$;

COMMENT ON FUNCTION projects.get_audit_packs() IS
'The projects the caller may request an audit pack for (and as which side), their packs, whether the session signed in recently enough, whether an erasure is scheduled, and whether they are 13–17 (LEGAL LG5).';

CREATE OR REPLACE FUNCTION projects.request_audit_pack(p_project text, p_side text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_project uuid;
    v_party boolean;
    v_last timestamptz;
    v_id uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    IF p_side IS NULL OR p_side NOT IN ('client', 'payee') THEN
        RAISE EXCEPTION 'side_invalid' USING ERRCODE = '22023';
    END IF;

    -- The account-lifecycle lock (#450): a request and an erasure being scheduled never interleave.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('account-lifecycle:' || v_uid::text));

    IF org.fn_is_minor(v_uid) THEN
        RAISE EXCEPTION 'minor_refused' USING ERRCODE = '42501';
    END IF;
    SELECT p.id INTO v_project FROM projects.projects p
     WHERE p.slug = pg_catalog.btrim(COALESCE(p_project, '')) AND p.status <> 'draft'::public.project_status;
    v_party := CASE p_side
        WHEN 'client' THEN projects.fn_audit_pack_client(v_project, v_uid)
        ELSE projects.fn_audit_pack_payee(v_project, v_uid)
    END;
    -- One answer for a project that does not exist and one the caller is no party to.
    IF v_project IS NULL OR v_party IS NOT TRUE THEN
        RAISE EXCEPTION 'not_party' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (
        SELECT 1 FROM org.deletion_requests d
         WHERE d.user_id = v_uid AND d.scope = 'account' AND d.status = 'scheduled'
    ) THEN
        RAISE EXCEPTION 'account_closing' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (
        SELECT 1 FROM projects.audit_packs k
         WHERE k.requested_by = v_uid AND k.project_id = v_project AND k.status IN ('pending', 'building')
    ) THEN
        RAISE EXCEPTION 'already_pending' USING ERRCODE = 'P0001';
    END IF;

    SELECT pg_catalog.max(k.requested_at) INTO v_last
      FROM projects.audit_packs k
     WHERE k.requested_by = v_uid AND k.project_id = v_project AND k.status <> 'failed' AND k.dispute_id IS NULL;
    IF v_last > pg_catalog.now() - interval '24 hours' THEN
        RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0001',
            DETAIL = pg_catalog.to_jsonb(v_last + interval '24 hours') #>> '{}';
    END IF;

    -- Asked last, so nobody is sent to sign in again only to be refused for another reason.
    IF COALESCE(org.fn_session_signed_in_at() < pg_catalog.now() - interval '10 minutes', true) THEN
        RAISE EXCEPTION 'reauth_required' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO projects.audit_packs (project_id, side, subject_user_id, requested_by)
    VALUES (v_project, p_side, CASE WHEN p_side = 'payee' THEN v_uid END, v_uid)
    RETURNING id INTO v_id;
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_uid, 'legal.audit_pack_requested', 'projects.audit_packs', v_id,
            pg_catalog.jsonb_build_object('project_id', v_project, 'side', p_side));

    RETURN projects.fn_audit_pack_state(v_uid);
END;
$$;

COMMENT ON FUNCTION projects.request_audit_pack(text, text) IS
'Files a request for an audit pack of project p_project (its prj- slug) as p_side (client | payee). Refuses side_invalid / minor_refused (13–17) / not_party (no such project, or not that side of it) / account_closing / already_pending (one open per project) / rate_limited (DETAIL = when the next may be filed; 24 h, a failed one not counted) / reauth_required (no sign-in in the last 10 minutes). LEGAL LG5.';

-- The pack the caller may download now: its storage path and size, when it is theirs, ready and
-- unexpired, and they are still its party (projects.fn_audit_pack_reader). NULL otherwise, one answer
-- for every reason, so the download says nothing about a pack that is not theirs.
CREATE OR REPLACE FUNCTION projects.get_audit_pack_download(p_pack text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_pack projects.audit_packs;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    SELECT * INTO v_pack FROM projects.audit_packs k WHERE k.slug = pg_catalog.btrim(COALESCE(p_pack, ''));
    IF NOT FOUND OR v_pack.status <> 'ready' OR v_pack.expires_at <= pg_catalog.now()
       OR NOT projects.fn_audit_pack_reader(v_pack.id, v_uid) THEN
        RETURN NULL;
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'slug', v_pack.slug,
        'storage_path', v_pack.storage_path,
        'byte_size', v_pack.byte_size,
        'ready_at', v_pack.ready_at,
        'project_slug', (SELECT p.slug FROM projects.projects p WHERE p.id = v_pack.project_id),
        'side', v_pack.side);
END;
$$;
-- #endregion

-- #region 4. The operator's door
-- Produce a pack for a dispute: an operator only (security.is_admin()), naming the dispute (which names
-- the project through its escrow, ticket or stage), the side and, for a payee's pack, the payee by
-- @handle, with a reason. No daily limit, and the pack is the operator's to download; it is recorded in
-- security.audit_logs with the dispute, the side, the payee and the reason. A fresh sign-in, as for a
-- person.
CREATE OR REPLACE FUNCTION projects.produce_audit_pack(p_dispute uuid, p_side text, p_payee text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_project uuid;
    v_subject uuid;
    v_reason text := NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '');
    v_id uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    IF NOT security.is_admin() THEN
        RAISE EXCEPTION 'not_operator' USING ERRCODE = '42501';
    END IF;
    IF p_side IS NULL OR p_side NOT IN ('client', 'payee') THEN
        RAISE EXCEPTION 'side_invalid' USING ERRCODE = '22023';
    END IF;
    IF v_reason IS NULL OR pg_catalog.length(v_reason) > 500 THEN
        RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023';
    END IF;
    SELECT COALESCE(es.project_id, ds.project_id, t.project_id) INTO v_project
      FROM finance.disputes d
      LEFT JOIN finance.escrows e ON e.id = d.escrow_id
      LEFT JOIN projects.project_stages es ON es.id = e.project_stage_id
      LEFT JOIN projects.project_stages ds ON ds.id = d.stage_id
      LEFT JOIN projects.tickets t ON t.id = d.ticket_id
     WHERE d.id = p_dispute;
    IF v_project IS NULL THEN
        RAISE EXCEPTION 'dispute_unknown' USING ERRCODE = '22023';
    END IF;
    IF p_side = 'payee' THEN
        SELECT u.user_id INTO v_subject FROM org.users_public u
         WHERE u.username = pg_catalog.lower(pg_catalog.ltrim(pg_catalog.btrim(COALESCE(p_payee, '')), '@'));
        IF v_subject IS NULL OR NOT projects.fn_audit_pack_payee(v_project, v_subject) THEN
            RAISE EXCEPTION 'not_party' USING ERRCODE = '42501';
        END IF;
    END IF;
    IF EXISTS (
        SELECT 1 FROM projects.audit_packs k
         WHERE k.requested_by = v_uid AND k.project_id = v_project AND k.status IN ('pending', 'building')
    ) THEN
        RAISE EXCEPTION 'already_pending' USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(org.fn_session_signed_in_at() < pg_catalog.now() - interval '10 minutes', true) THEN
        RAISE EXCEPTION 'reauth_required' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO projects.audit_packs (project_id, side, subject_user_id, requested_by, dispute_id, operator_reason)
    VALUES (v_project, p_side, v_subject, v_uid, p_dispute, v_reason)
    RETURNING id INTO v_id;
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_uid, 'legal.audit_pack_produced', 'projects.audit_packs', v_id,
            pg_catalog.jsonb_build_object('project_id', v_project, 'side', p_side, 'dispute_id', p_dispute,
                                          'subject_user_id', v_subject, 'reason', v_reason));

    RETURN projects.fn_audit_pack_state(v_uid);
END;
$$;

COMMENT ON FUNCTION projects.produce_audit_pack(uuid, text, text, text) IS
'Operators only (security.is_admin(), else 42501 not_operator): produces an audit pack of the project dispute p_dispute concerns, as p_side, for the payee @p_payee on a payee''s pack, with a reason, recorded in security.audit_logs. Refuses side_invalid / reason_required / dispute_unknown / not_party / already_pending / reauth_required. LEGAL LG5, Decision #530 (B).';
-- #endregion

-- #region 5. The job's doors (service role)
-- Claim up to p_limit open packs, oldest first: every pending one, and a building one whose worker died
-- (started over 30 minutes ago). Each claim counts an attempt; one that has used its three fails.
CREATE OR REPLACE FUNCTION projects.claim_audit_packs(p_limit integer DEFAULT 3)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_pack record;
    v_out jsonb := '[]'::jsonb;
BEGIN
    FOR v_pack IN
        SELECT k.id, k.slug, k.project_id, k.side, k.subject_user_id, k.requested_by, k.attempts, k.requested_at
          FROM projects.audit_packs k
         WHERE k.status = 'pending'
            OR (k.status = 'building' AND k.started_at < pg_catalog.now() - interval '30 minutes')
         ORDER BY k.requested_at
         LIMIT GREATEST(LEAST(COALESCE(p_limit, 3), 20), 1)
         FOR UPDATE SKIP LOCKED
    LOOP
        IF v_pack.attempts >= 3 THEN
            PERFORM projects.fn_fail_audit_pack(v_pack.id, 'build_failed');
            CONTINUE;
        END IF;
        UPDATE projects.audit_packs
           SET status = 'building', started_at = pg_catalog.now(), attempts = attempts + 1
         WHERE id = v_pack.id;
        v_out := v_out || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'id', v_pack.id, 'slug', v_pack.slug, 'project_id', v_pack.project_id, 'side', v_pack.side,
            'attempts', v_pack.attempts + 1, 'requested_at', v_pack.requested_at));
    END LOOP;
    RETURN v_out;
END;
$$;

-- One part of a building pack, decided here by its side (Decision #530 (B)). Parts: `project` (the
-- project, its IP setting, its NDA and the pack's own facts), `records` (issued transfer records, as
-- signed), `agreements` (acceptances by person), `invoices`, `escrows`, `receipts` (the client's only:
-- '[]' in a payee's pack) and `payouts` (a payee's own clearing rows: '[]' in the client's pack).
CREATE OR REPLACE FUNCTION projects.collect_audit_pack(p_pack uuid, p_part text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_pack projects.audit_packs;
    v_project projects.projects;
    v_client boolean;
    v_out jsonb;
BEGIN
    SELECT * INTO v_pack FROM projects.audit_packs k WHERE k.id = p_pack;
    IF NOT FOUND OR v_pack.status <> 'building' THEN
        RAISE EXCEPTION 'pack_not_building' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_project FROM projects.projects p WHERE p.id = v_pack.project_id;
    v_client := v_pack.side = 'client';

    IF p_part = 'project' THEN
        RETURN pg_catalog.jsonb_build_object(
            'slug', v_project.slug,
            'title', v_project.title,
            'format', v_project.format,
            'status', v_project.status,
            'createdAt', v_project.created_at,
            'clientPerson', projects.fn_ip_deed_party('person', COALESCE(v_project.client_user_id, v_project.owner_user_id)),
            'clientBusiness', CASE WHEN v_project.client_business_id IS NOT NULL
                                   THEN projects.fn_ip_deed_party('business', v_project.client_business_id) END,
            'ip', pg_catalog.jsonb_build_object(
                'mode', v_project.ip_ownership_mode,
                'portfolioRights', v_project.portfolio_display_rights,
                'stages', COALESCE((
                    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'name', s.name,
                               'override', s.ip_ownership_override,
                               'effective', COALESCE(s.ip_ownership_override, v_project.ip_ownership_mode))
                               ORDER BY s.sort_order, s.id)
                      FROM projects.project_stages s WHERE s.project_id = v_project.id), '[]'::jsonb)),
            'nda', pg_catalog.jsonb_build_object(
                'required', v_project.nda_required,
                'source', v_project.nda_source,
                'document', (
                    SELECT pg_catalog.jsonb_build_object(
                               'id', i.id, 'name', i.display_name, 'mime', i.mime_type, 'sizeBytes', i.size_bytes,
                               'stored', (i.source = 'supabase'::files.file_source AND i.status = 'uploaded'::files.file_status),
                               'bucket', i.bucket_id, 'path', i.storage_path)
                      FROM files.items i
                     WHERE v_project.nda_source = 'custom' AND i.id = v_project.nda_document_id)),
            'pack', pg_catalog.jsonb_build_object(
                'slug', v_pack.slug,
                'side', v_pack.side,
                'requestedAt', v_pack.requested_at,
                'requestedBy', projects.fn_ip_deed_party('person', v_pack.requested_by),
                'subject', CASE WHEN v_pack.subject_user_id IS NOT NULL
                                THEN projects.fn_ip_deed_party('person', v_pack.subject_user_id) END,
                'dispute', CASE WHEN v_pack.dispute_id IS NOT NULL
                                THEN pg_catalog.jsonb_build_object('id', v_pack.dispute_id, 'reason', v_pack.operator_reason) END));

    ELSIF p_part = 'records' THEN
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'slug', d.slug, 'issuedAt', d.issued_at, 'payload', d.payload_canonical,
                   'sha256', d.payload_sha256, 'signature', d.signature, 'keyId', d.key_id,
                   'publicKey', d.public_key)
                   ORDER BY d.issued_at, d.slug), '[]'::jsonb)
          INTO v_out
          FROM projects.ip_transfer_deeds d
         WHERE d.project_id = v_project.id AND d.state = 'issued'
           AND (v_client
                OR d.assignor_user_id = v_pack.subject_user_id
                OR (d.assignor_team_id IS NOT NULL
                    AND 'manage_projects'::org.workspace_capability
                        = ANY (org.fn_member_capabilities('team', d.assignor_team_id, v_pack.subject_user_id))));
        RETURN v_out;

    ELSIF p_part = 'agreements' THEN
        WITH esc AS (
            SELECT e.* FROM finance.escrows e
              JOIN projects.project_stages s ON s.id = e.project_stage_id
             WHERE s.project_id = v_project.id
        ), people AS (
            SELECT v_pack.subject_user_id AS user_id, 'payee' AS role WHERE NOT v_client
            UNION SELECT COALESCE(v_project.client_user_id, v_project.owner_user_id), 'client' WHERE v_client
            UNION SELECT e.payer_user_id, 'client' FROM esc e WHERE v_client AND e.payer_user_id IS NOT NULL
            UNION SELECT e.payee_id, 'payee' FROM esc e
                   WHERE v_client AND e.payee_type = 'freelancer'::public.assignment_type AND e.payee_id IS NOT NULL
            UNION SELECT w.owner_id, 'payee' FROM finance.pending_releases r
                    JOIN esc e ON e.id = r.escrow_id
                    JOIN finance.wallets w ON w.id = r.wallet_id
                   WHERE v_client AND w.owner_type IN ('user', 'freelancer')
            UNION SELECT a.user_id, 'payee' FROM projects.ip_transfer_deeds d
                    JOIN org.legal_acceptances a ON a.id = ANY (d.acceptance_ids)
                   WHERE v_client AND d.project_id = v_project.id AND d.state = 'issued'
        ), grouped AS (
            SELECT p.user_id, pg_catalog.array_agg(DISTINCT p.role ORDER BY p.role) AS roles
              FROM people p WHERE p.user_id IS NOT NULL GROUP BY p.user_id
        )
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'party', projects.fn_ip_deed_party('person', g.user_id),
                   'roles', pg_catalog.to_jsonb(g.roles),
                   'acceptances', COALESCE((
                       SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                  'id', a.id, 'document', a.document_slug, 'version', a.version,
                                  'surface', a.surface, 'acceptedAt', a.accepted_at,
                                  'effectiveDate', v.effective_date)
                                  ORDER BY a.accepted_at, a.id)
                         FROM org.legal_acceptances a
                         JOIN org.legal_document_versions v ON v.slug = a.document_slug AND v.version = a.version
                        WHERE a.user_id = g.user_id AND a.kind = 'accepted'::org.legal_acceptance_kind), '[]'::jsonb))
                   ORDER BY g.roles, g.user_id), '[]'::jsonb)
          INTO v_out
          FROM grouped g;
        RETURN v_out;

    ELSIF p_part = 'invoices' THEN
        IF NOT v_client THEN
            RETURN '[]'::jsonb;
        END IF;
        WITH esc AS (
            SELECT e.id FROM finance.escrows e
              JOIN projects.project_stages s ON s.id = e.project_stage_id
             WHERE s.project_id = v_project.id
        ), inv AS (
            SELECT i.* FROM finance.invoices i
             WHERE i.status <> 'draft'
               AND (EXISTS (SELECT 1 FROM finance.invoice_line_items l
                             WHERE l.invoice_id = i.id AND l.ref_type = 'escrow' AND l.ref_id IN (SELECT id FROM esc))
                    OR i.project_stage_id IN (SELECT s.id FROM projects.project_stages s WHERE s.project_id = v_project.id))
        )
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'invoice', pg_catalog.to_jsonb(i) - 'pdf_file_id',
                   'issuedTo', projects.fn_ip_deed_party('business', i.issue_to_business_id),
                   'lines', COALESCE((
                       SELECT pg_catalog.jsonb_agg(
                                  (pg_catalog.to_jsonb(l) - 'invoice_id')
                                  || pg_catalog.jsonb_build_object('on_project',
                                         l.ref_type IN ('escrow', 'platform_fee', 'bonus', 'refund')
                                         AND l.ref_id IN (SELECT id FROM esc))
                                  ORDER BY l.id)
                         FROM finance.invoice_line_items l WHERE l.invoice_id = i.id), '[]'::jsonb))
                   ORDER BY i.created_at, i.id), '[]'::jsonb)
          INTO v_out
          FROM inv i;
        RETURN v_out;

    ELSIF p_part = 'escrows' THEN
        IF NOT v_client THEN
            RETURN '[]'::jsonb;
        END IF;
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'id', e.id,
                   'ticket', CASE WHEN t.id IS NOT NULL THEN pg_catalog.jsonb_build_object('slug', t.slug, 'title', t.title) END,
                   'stage', s.name,
                   'payer', CASE WHEN e.payer_business_id IS NOT NULL
                                 THEN projects.fn_ip_deed_party('business', e.payer_business_id)
                                 ELSE projects.fn_ip_deed_party('person', e.payer_user_id) END,
                   'payee', CASE e.payee_type
                                WHEN 'freelancer'::public.assignment_type THEN projects.fn_ip_deed_party('person', e.payee_id)
                                WHEN 'team'::public.assignment_type THEN projects.fn_ip_deed_party('team', e.payee_id) END,
                   'amountCents', e.amount_cents,
                   'platformFeeCents', e.platform_fee_cents - e.commission_returned_cents,
                   'deadlineBonusCents', e.deadline_bonus_cents,
                   'clientFeeCents', e.client_fee_cents,
                   'currency', e.currency,
                   'status', e.status,
                   'createdAt', e.created_at,
                   'releasedAt', e.released_at)
                   ORDER BY e.created_at, e.id), '[]'::jsonb)
          INTO v_out
          FROM finance.escrows e
          JOIN projects.project_stages s ON s.id = e.project_stage_id
          LEFT JOIN projects.tickets t ON t.id = e.ticket_id
         WHERE s.project_id = v_project.id;
        RETURN v_out;

    ELSIF p_part = 'receipts' THEN
        IF NOT v_client THEN
            RETURN '[]'::jsonb;
        END IF;
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'id', ip.id,
                   'stage', s.name,
                   'amountCents', ip.amount_cents,
                   'receivedCents', ip.amount_received_cents,
                   'refundedCents', ip.refunded_cents,
                   'currency', ip.currency,
                   'status', ip.status,
                   'paidAt', ip.succeeded_at,
                   'createdAt', ip.created_at,
                   'escrowIds', pg_catalog.to_jsonb(ip.locked_escrow_ids))
                   ORDER BY ip.created_at, ip.id), '[]'::jsonb)
          INTO v_out
          FROM finance.inbound_payments ip
          JOIN projects.project_stages s ON s.id = ip.project_stage_id
         WHERE s.project_id = v_project.id AND ip.purpose = 'escrow_lock'
           AND ip.status IN ('succeeded'::finance.inbound_payment_status, 'settled_unapplied'::finance.inbound_payment_status);
        RETURN v_out;

    ELSIF p_part = 'payouts' THEN
        IF v_client THEN
            RETURN '[]'::jsonb;
        END IF;
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'id', r.id,
                   'escrowId', r.escrow_id,
                   'ticket', CASE WHEN t.id IS NOT NULL THEN pg_catalog.jsonb_build_object('slug', t.slug, 'title', t.title) END,
                   'stage', s.name,
                   'wallet', CASE WHEN w.owner_type = 'team' THEN projects.fn_ip_deed_party('team', w.owner_id)
                                  ELSE projects.fn_ip_deed_party('person', w.owner_id) END,
                   'reason', r.reason,
                   'amountCents', r.amount_cents,
                   'recoveredCents', r.recovered_cents,
                   'currency', r.currency,
                   'state', r.state,
                   'releasedAt', r.released_at,
                   'availableAt', r.available_at,
                   'clearedAt', r.matured_at)
                   ORDER BY r.released_at, r.id), '[]'::jsonb)
          INTO v_out
          FROM finance.pending_releases r
          JOIN finance.escrows e ON e.id = r.escrow_id
          JOIN projects.project_stages s ON s.id = e.project_stage_id
          JOIN finance.wallets w ON w.id = r.wallet_id
          LEFT JOIN projects.tickets t ON t.id = e.ticket_id
         WHERE s.project_id = v_project.id
           AND r.wallet_id IN (SELECT projects.fn_audit_pack_wallets(v_pack.subject_user_id));
        RETURN v_out;
    END IF;

    RAISE EXCEPTION 'part_invalid' USING ERRCODE = '22023';
END;
$$;

-- Settle a built pack: the path must be the pack's own (`{project_id}/{id}.zip`). Ready for 7 days,
-- announced in-app with a link to the workspace, never to the archive itself. False when the pack is
-- no longer building (an erasure failed it meanwhile), so the job removes what it uploaded.
CREATE OR REPLACE FUNCTION projects.complete_audit_pack(
    p_pack uuid,
    p_path text,
    p_bytes bigint,
    p_file_count integer,
    p_manifest_sha256 text,
    p_key_id text,
    p_public_key text
) RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_pack projects.audit_packs;
BEGIN
    SELECT * INTO v_pack FROM projects.audit_packs k WHERE k.id = p_pack FOR UPDATE;
    IF NOT FOUND OR v_pack.status <> 'building' THEN
        RETURN false;
    END IF;
    IF p_path IS DISTINCT FROM v_pack.project_id::text || '/' || v_pack.id::text || '.zip' THEN
        RAISE EXCEPTION 'path_mismatch' USING ERRCODE = '22023';
    END IF;
    IF p_bytes IS NULL OR p_bytes < 0 OR p_file_count IS NULL OR p_file_count < 1
       OR p_manifest_sha256 IS NULL OR p_manifest_sha256 !~ '^[0-9a-f]{64}$'
       OR NULLIF(pg_catalog.btrim(COALESCE(p_key_id, '')), '') IS NULL
       OR NULLIF(pg_catalog.btrim(COALESCE(p_public_key, '')), '') IS NULL THEN
        RAISE EXCEPTION 'archive_invalid' USING ERRCODE = '22023';
    END IF;

    UPDATE projects.audit_packs
       SET status = 'ready', ready_at = pg_catalog.now(), expires_at = pg_catalog.now() + interval '7 days',
           storage_path = p_path, byte_size = p_bytes, file_count = p_file_count,
           manifest_sha256 = p_manifest_sha256, key_id = p_key_id, public_key = p_public_key
     WHERE id = p_pack;

    PERFORM comms.fn_notify(
        v_pack.requested_by, 'audit_pack.ready', 'Your audit pack is ready to download',
        'Download it from the IP workspace within 7 days.',
        'audit_packs', p_pack, '{}'::jsonb, NULL, NULL, NULL, NULL,
        '/legal/workspace/audit-packs', NULL, pg_catalog.now() + interval '7 days');
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_pack.requested_by, 'legal.audit_pack_ready', 'projects.audit_packs', p_pack,
            pg_catalog.jsonb_build_object('bytes', p_bytes, 'files', p_file_count,
                                          'manifest_sha256', p_manifest_sha256, 'key_id', p_key_id));
    RETURN true;
END;
$$;

-- Hand a claimed pack back: a `build_failed` one with attempts left goes back to pending for the next
-- run; anything else (out of attempts, `too_large`) fails for good. Answers the new status, or NULL
-- when the pack was not building.
CREATE OR REPLACE FUNCTION projects.release_audit_pack(p_pack uuid, p_reason text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_pack projects.audit_packs;
BEGIN
    IF p_reason IS NULL OR p_reason NOT IN ('build_failed', 'too_large') THEN
        RAISE EXCEPTION 'reason_invalid' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_pack FROM projects.audit_packs k WHERE k.id = p_pack FOR UPDATE;
    IF NOT FOUND OR v_pack.status <> 'building' THEN
        RETURN NULL;
    END IF;
    IF p_reason = 'build_failed' AND v_pack.attempts < 3 THEN
        UPDATE projects.audit_packs SET status = 'pending' WHERE id = p_pack;
        RETURN 'pending';
    END IF;
    PERFORM projects.fn_fail_audit_pack(p_pack, p_reason);
    RETURN 'failed';
END;
$$;

-- Ready packs past their expiry (an erasure brings the expiry forward to now), oldest first.
CREATE OR REPLACE FUNCTION projects.due_audit_pack_expiries(p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', d.id, 'storage_path', d.storage_path)
                    ORDER BY d.expires_at), '[]'::jsonb)
      FROM (
        SELECT k.id, k.storage_path, k.expires_at FROM projects.audit_packs k
         WHERE k.status = 'ready' AND k.expires_at <= pg_catalog.now()
         ORDER BY k.expires_at
         LIMIT GREATEST(LEAST(COALESCE(p_limit, 50), 500), 1)
      ) d;
$$;

-- Mark a pack expired once the job has removed its archive. The row stays as the record.
CREATE OR REPLACE FUNCTION projects.expire_audit_pack(p_pack uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE projects.audit_packs
       SET status = 'expired', expired_at = pg_catalog.now()
     WHERE id = p_pack AND status = 'ready' AND expires_at <= pg_catalog.now();
    RETURN FOUND;
END;
$$;
-- #endregion
