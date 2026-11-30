-- =============================================================================================
-- Probe: a project's audit pack holds what its side may have, and only that (LEGAL_COMPLIANCE LG5,
-- Decisions #530 (B), #646; PRODUCT_SPEC §Identity, Taxes & Compliance 4; PRD-M4).
--
--   1  shape: projects.audit_packs has RLS on, no policy and no client grant; the person's doors and
--      the operator's are authenticated's, the job's are the service role's, the internals nobody's.
--   2  refusals: a stranger, a payee asking for the client's pack, the client asking for a payee's, an
--      unknown project, a stale sign-in and a bad side are refused, and nothing is filed.
--   3  the client files one; a second while it is open is already_pending; one a day once it is built.
--   4  the client's pack: every invoice that carries a line for one of the project's escrows, whole
--      (another project's line included) and none that does not; every issued record; the escrows and
--      the receipts; no payout rows.
--   5  a payee's pack: no invoice, escrow or receipt; only their own records and clearing rows, never
--      the other payee's; only their own acceptances.
--   6  settling and the download: ready for 7 days, told in-app; the requester may download it; a
--      stranger, the other payee and, once 13–17, the requester may not; an expired pack is removed.
--   7  a 13–17 account is refused a pack and offered nothing.
--   8  the operator's door: refused to a non-operator; an operator produces a payee's pack for a dispute
--      on the project, recorded in the audit log, and may download it.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/audit_packs.sql
-- Fixtures (seeded): a business-paid project whose team tickets hold escrows, the team having a
-- member without `manage_projects` and a lead with it. Releasing them splits each across the members'
-- own wallets and the team's vault, so two payees are paid from the same escrow and each pack must hold
-- only its own rows. The probe writes the issued transfer records and the invoices as postgres, in the
-- shapes the doors leave them. Sections 2, 7 and 8 sit between a SAVEPOINT and a ROLLBACK TO; 3–6
-- build on one another.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;
-- The pg_temp helpers below also run as authenticated, and 00002500 gives a new function no PUBLIC
-- EXECUTE; this hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Helpers + fixtures (as postgres)
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.s(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key);
$$;

-- Act as p_user (authenticated), signed in p_ago ago; with NULL, as postgres with no JWT.
CREATE FUNCTION pg_temp.act(p_user uuid, p_ago interval DEFAULT interval '1 minute') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_user IS NULL THEN
        PERFORM set_config('role', 'postgres', true);
        PERFORM set_config('request.jwt.claims', '', true);
        PERFORM set_config('request.jwt.claim.sub', '', true);
    ELSE
        PERFORM set_config('request.jwt.claims',
            json_build_object('sub', p_user, 'role', 'authenticated',
                'amr', json_build_array(json_build_object('method', 'password',
                    'timestamp', floor(extract(epoch FROM pg_catalog.now() - p_ago))::bigint)))::text, true);
        PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
        PERFORM set_config('role', 'authenticated', true);
    END IF;
END $$;

-- What a person's door raises: its message, or 'ok'.
CREATE FUNCTION pg_temp.refusal(p_user uuid, p_sql text, p_ago interval DEFAULT interval '1 minute') RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_msg text;
BEGIN
    PERFORM pg_temp.act(p_user, p_ago);
    BEGIN
        EXECUTE p_sql;
        v_msg := 'ok';
    EXCEPTION WHEN OTHERS THEN
        v_msg := SQLERRM;
    END;
    PERFORM pg_temp.act(NULL);
    RETURN v_msg;
END $$;

-- A part of a pack, as the job reads it (the service role).
CREATE FUNCTION pg_temp.part(p_pack uuid, p_part text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v jsonb;
BEGIN
    PERFORM set_config('role', 'service_role', true);
    v := projects.collect_audit_pack(p_pack, p_part);
    PERFORM set_config('role', 'postgres', true);
    RETURN v;
END $$;

-- An issued transfer record for a team ticket escrow, in the shape projects.issue_ip_transfer_deed
-- leaves one: the team is the assignor, the paying business the assignee.
CREATE FUNCTION pg_temp.record(p_escrow uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    e finance.escrows;
    v_id uuid;
    v_version text;
BEGIN
    SELECT * INTO e FROM finance.escrows WHERE id = p_escrow;
    SELECT v.version INTO v_version FROM org.legal_document_versions v
     WHERE v.slug = 'ip-transfer-deed' ORDER BY v.effective_date DESC LIMIT 1;
    INSERT INTO projects.ip_transfer_deeds (escrow_id, ticket_id, stage_id, project_id, assignor_team_id,
        assignee_business_id, state, ip_mode, portfolio_rights, document_slug, document_version, manifest,
        payload_canonical, payload_sha256, signature, key_id, public_key, issued_at)
    SELECT e.id, e.ticket_id, e.project_stage_id, s.project_id, e.payee_id, e.payer_business_id, 'issued',
           'exclusive_transfer', 'allowed', 'ip-transfer-deed', v_version, '[]'::jsonb,
           '{"probe":"' || e.id || '"}', pg_catalog.encode(pg_catalog.sha256(convert_to(e.id::text, 'UTF8')), 'hex'),
           'c2lnbmF0dXJl', 'probe0123456789a', 'cHVibGljLWtleQ', pg_catalog.now()
      FROM projects.project_stages s WHERE s.id = e.project_stage_id
    RETURNING id INTO v_id;
    RETURN v_id;
END $$;

-- Who a clearing row pays: the wallet's owner.
CREATE FUNCTION pg_temp.payee_of(p_row uuid) RETURNS uuid LANGUAGE sql AS $$
    SELECT w.owner_id FROM finance.pending_releases r JOIN finance.wallets w ON w.id = r.wallet_id WHERE r.id = p_row;
$$;

DO $$
DECLARE
    v_project uuid;
    v_business uuid;
    v_team uuid;
    v_owner uuid;
    v_first uuid;
    v_other uuid;
    v_a uuid;
    v_b uuid;
    v_stranger uuid;
    v_admin uuid;
    v_slug text;
    v_escrow finance.escrows;
BEGIN
    -- A business-paid project with a held team ticket escrow, the team having a plain member and a
    -- lead who holds manage_projects.
    SELECT s.project_id, e.payer_business_id, e.payee_id INTO v_project, v_business, v_team
      FROM finance.escrows e
      JOIN projects.project_stages s ON s.id = e.project_stage_id
      JOIN projects.projects p ON p.id = s.project_id
     WHERE e.status = 'held' AND e.ticket_id IS NOT NULL AND e.revision_id IS NULL AND e.cohort_membership_id IS NULL
       AND e.payer_business_id IS NOT NULL AND e.payee_type = 'team'::assignment_type AND p.status <> 'draft'
       AND NOT EXISTS (SELECT 1 FROM finance.escrows o WHERE o.ticket_id = e.ticket_id AND o.status = 'held' AND o.id <> e.id)
       AND EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = e.payee_id AND m.status = 'active'
                      AND NOT ('manage_projects'::org.workspace_capability = ANY (org.fn_member_capabilities('team', m.team_id, m.user_id))))
       AND EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = e.payee_id AND m.status = 'active' AND m.role <> 'owner'
                      AND 'manage_projects'::org.workspace_capability = ANY (org.fn_member_capabilities('team', m.team_id, m.user_id)))
     ORDER BY s.project_id LIMIT 1;
    IF v_project IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: fixtures: need a business-paid project with a held team ticket escrow (run deno task db:reset)';
    END IF;

    -- Every held team ticket escrow of the project is released (split across the members' wallets and
    -- the vault) and gets an issued transfer record.
    FOR v_escrow IN
        SELECT e.* FROM finance.escrows e JOIN projects.project_stages s ON s.id = e.project_stage_id
         WHERE s.project_id = v_project AND e.status = 'held' AND e.ticket_id IS NOT NULL AND e.revision_id IS NULL
           AND e.payee_type = 'team'::assignment_type AND e.payee_id = v_team
           AND NOT EXISTS (SELECT 1 FROM finance.escrows o WHERE o.ticket_id = e.ticket_id AND o.status = 'held' AND o.id <> e.id)
         ORDER BY e.id
    LOOP
        PERFORM finance.fn_release_ticket_escrow(v_escrow.ticket_id);
        PERFORM pg_temp.record(v_escrow.id);
        v_first := COALESCE(v_first, v_escrow.id);
    END LOOP;

    -- Payee A: a plain member paid a share. Payee B: a lead (manage_projects) paid a share.
    SELECT m.user_id INTO v_a FROM org.team_members m
     WHERE m.team_id = v_team AND m.status = 'active'
       AND NOT ('manage_projects'::org.workspace_capability = ANY (org.fn_member_capabilities('team', m.team_id, m.user_id)))
       AND EXISTS (SELECT 1 FROM finance.pending_releases r JOIN finance.wallets w ON w.id = r.wallet_id
                    WHERE r.escrow_id = v_first AND w.owner_id = m.user_id)
     ORDER BY m.user_id LIMIT 1;
    SELECT m.user_id INTO v_b FROM org.team_members m
     WHERE m.team_id = v_team AND m.status = 'active' AND m.role <> 'owner'
       AND 'manage_projects'::org.workspace_capability = ANY (org.fn_member_capabilities('team', m.team_id, m.user_id))
       AND EXISTS (SELECT 1 FROM finance.pending_releases r JOIN finance.wallets w ON w.id = r.wallet_id
                    WHERE r.escrow_id = v_first AND w.owner_id = m.user_id)
     ORDER BY m.user_id LIMIT 1;
    -- An escrow on another project, for a consolidated invoice that spans both.
    SELECT e.id INTO v_other FROM finance.escrows e JOIN projects.project_stages s ON s.id = e.project_stage_id
     WHERE s.project_id <> v_project ORDER BY e.id LIMIT 1;
    SELECT bp.owner_user_id INTO v_owner FROM org.business_profiles bp WHERE bp.id = v_business;
    SELECT u.user_id INTO v_stranger FROM org.users_public u
     WHERE NOT EXISTS (SELECT 1 FROM ops.admin_users a WHERE a.user_id = u.user_id)
       AND NOT projects.fn_audit_pack_client(v_project, u.user_id)
       AND NOT projects.fn_audit_pack_payee(v_project, u.user_id)
       AND NOT org.fn_is_minor(u.user_id)
     ORDER BY u.username LIMIT 1;
    SELECT a.user_id INTO v_admin FROM ops.admin_users a
     WHERE a.user_id NOT IN (v_a, v_b, v_owner) ORDER BY a.user_id LIMIT 1;
    IF v_a IS NULL OR v_b IS NULL OR v_other IS NULL OR v_owner IS NULL OR v_stranger IS NULL OR v_admin IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: fixtures: a paid member, a paid lead, another project''s escrow, the business owner, a stranger or an operator is missing';
    END IF;
    SELECT p.slug INTO v_slug FROM projects.projects p WHERE p.id = v_project;

    -- Invoices to the paying business: a consolidated month with a line for this project's escrow and
    -- one for another project's; a per-stage invoice for this project's stage; one with no line for the
    -- project; and a draft, which is not an invoice yet.
    WITH i AS (
        INSERT INTO finance.invoices (issue_to_business_id, invoice_type, billing_period_start, billing_period_end,
            amount_cents, subtotal_cents, total_cents, currency, status)
        VALUES (v_business, 'consolidated_monthly', '2031-01-01', '2031-02-01', 300, 300, 300, 'USD', 'issued')
        RETURNING id
    )
    INSERT INTO finance.invoice_line_items (invoice_id, ref_type, ref_id, description, amount_cents, currency)
    SELECT i.id, 'escrow', x.ref, x.descr, 100, 'USD'
      FROM i, (VALUES (v_first, 'Probe: this project'), (v_other, 'Probe: another project')) x(ref, descr);
    PERFORM pg_catalog.set_config('probe.inv_consolidated',
        (SELECT id::text FROM finance.invoices WHERE issue_to_business_id = v_business AND billing_period_start = '2031-01-01'), true);
    INSERT INTO finance.invoices (project_stage_id, issue_to_business_id, invoice_type, billing_period_start,
        amount_cents, total_cents, currency, status)
    SELECT e.project_stage_id, v_business, 'per_stage', '2031-03-01', 200, 200, 'USD', 'paid'
      FROM finance.escrows e WHERE e.id = v_first;
    WITH i AS (
        INSERT INTO finance.invoices (issue_to_business_id, invoice_type, billing_period_start, billing_period_end,
            amount_cents, total_cents, currency, status)
        VALUES (v_business, 'consolidated_monthly', '2031-04-01', '2031-05-01', 100, 100, 'USD', 'issued')
        RETURNING id
    )
    INSERT INTO finance.invoice_line_items (invoice_id, ref_type, ref_id, description, amount_cents, currency)
    SELECT i.id, 'escrow', v_other, 'Probe: another project only', 100, 'USD' FROM i;
    PERFORM pg_catalog.set_config('probe.inv_unrelated',
        (SELECT id::text FROM finance.invoices WHERE issue_to_business_id = v_business AND billing_period_start = '2031-04-01'), true);
    WITH i AS (
        INSERT INTO finance.invoices (issue_to_business_id, invoice_type, billing_period_start, amount_cents, currency, status)
        VALUES (v_business, 'consolidated_monthly', '2031-06-01', 100, 'USD', 'draft')
        RETURNING id
    )
    INSERT INTO finance.invoice_line_items (invoice_id, ref_type, ref_id, description, amount_cents, currency)
    SELECT i.id, 'escrow', v_first, 'Probe: a draft', 100, 'USD' FROM i;

    PERFORM pg_catalog.set_config('probe.project', v_project::text, true);
    PERFORM pg_catalog.set_config('probe.slug', v_slug, true);
    PERFORM pg_catalog.set_config('probe.business', v_business::text, true);
    PERFORM pg_catalog.set_config('probe.team', v_team::text, true);
    PERFORM pg_catalog.set_config('probe.client', v_owner::text, true);
    PERFORM pg_catalog.set_config('probe.first', v_first::text, true);
    PERFORM pg_catalog.set_config('probe.a_payee', v_a::text, true);
    PERFORM pg_catalog.set_config('probe.b_payee', v_b::text, true);
    PERFORM pg_catalog.set_config('probe.other', v_other::text, true);
    PERFORM pg_catalog.set_config('probe.stranger', v_stranger::text, true);
    PERFORM pg_catalog.set_config('probe.admin', v_admin::text, true);
END $$;

DO $$
BEGIN
    PERFORM pg_temp.ok(projects.fn_audit_pack_client(pg_temp.s('project')::uuid, pg_temp.s('client')::uuid),
        '0 fixture: the business owner is the client party');
    PERFORM pg_temp.ok(projects.fn_audit_pack_payee(pg_temp.s('project')::uuid, pg_temp.s('a_payee')::uuid)
                       AND projects.fn_audit_pack_payee(pg_temp.s('project')::uuid, pg_temp.s('b_payee')::uuid),
        '0 fixture: the member and the lead are payees');
    PERFORM pg_temp.ok(NOT projects.fn_audit_pack_client(pg_temp.s('project')::uuid, pg_temp.s('a_payee')::uuid)
                       AND NOT projects.fn_audit_pack_payee(pg_temp.s('project')::uuid, pg_temp.s('client')::uuid),
        '0 fixture: neither side is the other');
    PERFORM pg_temp.ok((SELECT pg_catalog.count(DISTINCT w.owner_id) FROM finance.pending_releases r
                          JOIN finance.wallets w ON w.id = r.wallet_id WHERE r.escrow_id = pg_temp.s('first')::uuid) >= 3,
        '0 fixture: one release paid several wallets');
END $$;
-- #endregion

-- #region 1. Shape
DO $$
BEGIN
    PERFORM pg_temp.ok((SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = 'projects.audit_packs'::regclass),
        '1 RLS is on');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname = 'projects' AND tablename = 'audit_packs'),
        '1 no policy: nothing reads the table but the doors');
    PERFORM pg_temp.ok(NOT has_table_privilege('authenticated', 'projects.audit_packs', 'SELECT')
                       AND NOT has_table_privilege('authenticated', 'projects.audit_packs', 'INSERT')
                       AND NOT has_table_privilege('authenticated', 'projects.audit_packs', 'UPDATE')
                       AND NOT has_table_privilege('anon', 'projects.audit_packs', 'SELECT'),
        '1 no client grant');
    PERFORM pg_temp.ok(has_function_privilege('authenticated', 'projects.get_audit_packs()', 'EXECUTE')
                       AND has_function_privilege('authenticated', 'projects.request_audit_pack(text, text)', 'EXECUTE')
                       AND has_function_privilege('authenticated', 'projects.get_audit_pack_download(text)', 'EXECUTE')
                       AND has_function_privilege('authenticated', 'projects.produce_audit_pack(uuid, text, text, text)', 'EXECUTE')
                       AND NOT has_function_privilege('anon', 'projects.request_audit_pack(text, text)', 'EXECUTE'),
        '1 the person''s and the operator''s doors are authenticated''s');
    PERFORM pg_temp.ok(has_function_privilege('service_role', 'projects.claim_audit_packs(integer)', 'EXECUTE')
                       AND NOT has_function_privilege('authenticated', 'projects.claim_audit_packs(integer)', 'EXECUTE')
                       AND has_function_privilege('service_role', 'projects.collect_audit_pack(uuid, text)', 'EXECUTE')
                       AND NOT has_function_privilege('authenticated', 'projects.collect_audit_pack(uuid, text)', 'EXECUTE')
                       AND NOT has_function_privilege('authenticated', 'projects.complete_audit_pack(uuid, text, bigint, integer, text, text, text)', 'EXECUTE'),
        '1 the job''s doors are the service role''s');
    PERFORM pg_temp.ok(NOT has_function_privilege('authenticated', 'projects.fn_audit_pack_client(uuid, uuid)', 'EXECUTE')
                       AND NOT has_function_privilege('service_role', 'projects.fn_audit_pack_state(uuid)', 'EXECUTE')
                       AND NOT has_function_privilege('authenticated', 'projects.fn_audit_pack_reader(uuid, uuid)', 'EXECUTE'),
        '1 the internals are nobody''s');
END $$;
-- #endregion

-- #region 2. Refusals
SAVEPOINT s2;
DO $$
DECLARE
    v_req text := pg_catalog.format('SELECT projects.request_audit_pack(%L, %%L)', pg_temp.s('slug'));
BEGIN
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('stranger')::uuid, pg_catalog.format(v_req, 'client')) = 'not_party'
                       AND pg_temp.refusal(pg_temp.s('stranger')::uuid, pg_catalog.format(v_req, 'payee')) = 'not_party',
        '2 a stranger is refused either side');
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('a_payee')::uuid, pg_catalog.format(v_req, 'client')) = 'not_party',
        '2 a payee is refused the client''s pack');
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('client')::uuid, pg_catalog.format(v_req, 'payee')) = 'not_party',
        '2 the client is refused a payee''s pack');
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('client')::uuid,
                           'SELECT projects.request_audit_pack(''prj-nosuchproj'', ''client'')') = 'not_party',
        '2 an unknown project is the same not_party');
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('client')::uuid, pg_catalog.format(v_req, 'client'), interval '2 hours') = 'reauth_required',
        '2 a stale sign-in is sent to sign in again');
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('client')::uuid, pg_catalog.format(v_req, 'everyone')) = 'side_invalid',
        '2 a side that is neither is refused');
    PERFORM pg_temp.ok(pg_temp.refusal(NULL, pg_catalog.format(v_req, 'client')) IS NOT NULL,
        '2 fixture: postgres is no person');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM projects.audit_packs WHERE project_id = pg_temp.s('project')::uuid),
        '2 nothing was filed');
END $$;
ROLLBACK TO s2;
-- #endregion

-- #region 3–6. Request, contents, settling and the download
DO $$
DECLARE
    v_state jsonb;
    v_req text := pg_catalog.format('SELECT projects.request_audit_pack(%L, %%L)', pg_temp.s('slug'));
BEGIN
    -- 3. Filing.
    PERFORM pg_temp.act(pg_temp.s('client')::uuid);
    v_state := projects.request_audit_pack(pg_temp.s('slug'), 'client');
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok((v_state -> 'packs' -> 0 ->> 'status') = 'pending' AND (v_state -> 'packs' -> 0 ->> 'side') = 'client',
        '3 the client files a pending pack and the state lists it');
    PERFORM pg_temp.ok((SELECT pg_catalog.count(*) FROM security.audit_logs
                         WHERE action = 'legal.audit_pack_requested' AND user_id = pg_temp.s('client')::uuid
                           AND entity_id = (SELECT id FROM projects.audit_packs WHERE requested_by = pg_temp.s('client')::uuid)) = 1,
        '3 the request is in the audit log');
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('client')::uuid, pg_catalog.format(v_req, 'client')) = 'already_pending',
        '3 a second while it is open is already_pending');
    PERFORM pg_temp.act(pg_temp.s('a_payee')::uuid);
    v_state := projects.request_audit_pack(pg_temp.s('slug'), 'payee');
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.act(pg_temp.s('b_payee')::uuid);
    v_state := projects.request_audit_pack(pg_temp.s('slug'), 'payee');
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok((v_state -> 'projects') @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
                            'slug', pg_temp.s('slug'), 'sides', '["payee"]'::jsonb)),
        '3 a payee is offered the project as a payee only');
END $$;

DO $$
DECLARE
    v_claims jsonb;
    v_client uuid := (SELECT id FROM projects.audit_packs WHERE requested_by = pg_temp.s('client')::uuid);
    v_pa uuid := (SELECT id FROM projects.audit_packs WHERE requested_by = pg_temp.s('a_payee')::uuid);
    v_pb uuid := (SELECT id FROM projects.audit_packs WHERE requested_by = pg_temp.s('b_payee')::uuid);
    v jsonb;
    v_want uuid[];
    v_got uuid[];
    v_cons jsonb;
BEGIN
    PERFORM set_config('role', 'service_role', true);
    v_claims := projects.claim_audit_packs(20);
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.ok((SELECT pg_catalog.count(*) FROM projects.audit_packs WHERE id IN (v_client, v_pa, v_pb) AND status = 'building') = 3,
        '4 the job claims the three packs');

    -- 4. The client's pack.
    SELECT pg_catalog.array_agg(DISTINCT i.id ORDER BY i.id) INTO v_want
      FROM finance.invoices i
     WHERE i.status <> 'draft'
       AND (EXISTS (SELECT 1 FROM finance.invoice_line_items l
                     JOIN finance.escrows e ON e.id = l.ref_id
                     JOIN projects.project_stages s ON s.id = e.project_stage_id
                    WHERE l.invoice_id = i.id AND l.ref_type = 'escrow' AND s.project_id = pg_temp.s('project')::uuid)
            OR i.project_stage_id IN (SELECT id FROM projects.project_stages WHERE project_id = pg_temp.s('project')::uuid));
    v := pg_temp.part(v_client, 'invoices');
    SELECT pg_catalog.array_agg(DISTINCT (x -> 'invoice' ->> 'id')::uuid ORDER BY (x -> 'invoice' ->> 'id')::uuid) INTO v_got
      FROM pg_catalog.jsonb_array_elements(v) x;
    PERFORM pg_temp.ok(v_got = v_want AND pg_catalog.cardinality(v_want) >= 2,
        pg_catalog.format('4 the client''s pack holds every invoice with a line for the project (%s), and only those', pg_catalog.cardinality(v_want)));
    PERFORM pg_temp.ok(NOT (pg_temp.s('inv_unrelated')::uuid = ANY (v_got)),
        '4 an invoice with no line for the project is not in it');
    SELECT x INTO v_cons FROM pg_catalog.jsonb_array_elements(v) x WHERE x -> 'invoice' ->> 'id' = pg_temp.s('inv_consolidated');
    PERFORM pg_temp.ok(pg_catalog.jsonb_array_length(v_cons -> 'lines') = 2
                       AND v_cons -> 'lines' @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('ref_id', pg_temp.s('other'), 'on_project', false))
                       AND v_cons -> 'lines' @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('ref_id', pg_temp.s('first'), 'on_project', true)),
        '4 a consolidated invoice is whole: another project''s line too, marked');
    PERFORM pg_temp.ok(NOT (v_cons -> 'invoice' ? 'pdf_file_id'), '4 no storage reference leaves with an invoice');
    v := pg_temp.part(v_client, 'records');
    PERFORM pg_temp.ok(pg_catalog.jsonb_array_length(v) = (SELECT pg_catalog.count(*) FROM projects.ip_transfer_deeds
                                                             WHERE project_id = pg_temp.s('project')::uuid AND state = 'issued')
                       AND pg_catalog.jsonb_array_length(v) >= 2,
        '4 every issued record on the project');
    v := pg_temp.part(v_client, 'escrows');
    PERFORM pg_temp.ok(v @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', pg_temp.s('first')))
                       AND pg_catalog.jsonb_array_length(v) = (SELECT pg_catalog.count(*) FROM finance.escrows e
                             JOIN projects.project_stages s ON s.id = e.project_stage_id WHERE s.project_id = pg_temp.s('project')::uuid),
        '4 every escrow on the project');
    PERFORM pg_temp.ok(pg_temp.part(v_client, 'payouts') = '[]'::jsonb, '4 no payout rows in the client''s pack');
    PERFORM pg_temp.ok(pg_catalog.jsonb_typeof(pg_temp.part(v_client, 'receipts')) = 'array', '4 the receipts part answers');
    v := pg_temp.part(v_client, 'agreements');
    PERFORM pg_temp.ok(v @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('party', pg_catalog.jsonb_build_object('id', pg_temp.s('a_payee'))))
                       AND v @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('party', pg_catalog.jsonb_build_object('id', pg_temp.s('client')))),
        '4 every party''s acceptances, the payees'' and the client''s');

    -- 5. A payee's pack.
    PERFORM pg_temp.ok(pg_temp.part(v_pa, 'invoices') = '[]'::jsonb AND pg_temp.part(v_pa, 'escrows') = '[]'::jsonb
                       AND pg_temp.part(v_pa, 'receipts') = '[]'::jsonb,
        '5 a payee''s pack holds no client invoice, escrow list or receipt');
    v := pg_temp.part(v_pa, 'payouts');
    PERFORM pg_temp.ok(pg_catalog.jsonb_array_length(v) >= 1
                       AND NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v) x
                                        WHERE (x ->> 'id')::uuid NOT IN (
                                            SELECT r.id FROM finance.pending_releases r JOIN finance.wallets w ON w.id = r.wallet_id
                                             WHERE w.owner_id = pg_temp.s('a_payee')::uuid)),
        '5 a payee''s payouts are rows on their own wallet');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v) x
                                    WHERE pg_temp.payee_of((x ->> 'id')::uuid) IS DISTINCT FROM pg_temp.s('a_payee')::uuid),
        '5 never another payee''s payout: not the lead''s share, the owner''s or the team''s vault, from the same escrow');
    v := pg_temp.part(v_pa, 'records');
    PERFORM pg_temp.ok(v = '[]'::jsonb,
        '5 a member who does not manage the team''s projects holds none of its records, as LG4''s reader');
    v := pg_temp.part(v_pb, 'records');
    PERFORM pg_temp.ok(pg_catalog.jsonb_array_length(v) = (SELECT pg_catalog.count(*) FROM projects.ip_transfer_deeds
                                                             WHERE project_id = pg_temp.s('project')::uuid AND state = 'issued'
                                                               AND assignor_team_id = pg_temp.s('team')::uuid),
        '5 the lead holds the team''s records');
    v := pg_temp.part(v_pa, 'agreements');
    PERFORM pg_temp.ok(pg_catalog.jsonb_array_length(v) = 1 AND (v -> 0 -> 'party' ->> 'id') = pg_temp.s('a_payee'),
        '5 only their own acceptances');
    v := pg_temp.part(v_pb, 'payouts');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v) x
                                    WHERE pg_temp.payee_of((x ->> 'id')::uuid) NOT IN (pg_temp.s('b_payee')::uuid, pg_temp.s('team')::uuid))
                       AND EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v) x WHERE pg_temp.payee_of((x ->> 'id')::uuid) = pg_temp.s('b_payee')::uuid)
                       AND EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v) x WHERE pg_temp.payee_of((x ->> 'id')::uuid) = pg_temp.s('team')::uuid),
        '5 the lead''s: their own share and the vault of the team they manage, never the member''s or the owner''s');
    PERFORM pg_temp.ok((pg_temp.part(v_pa, 'project') -> 'pack' ->> 'side') = 'payee'
                       AND (pg_temp.part(v_pa, 'project') -> 'pack' -> 'subject' ->> 'id') = pg_temp.s('a_payee'),
        '5 the pack names its side and its payee');
END $$;

DO $$
DECLARE
    v_client projects.audit_packs := (SELECT k FROM projects.audit_packs k WHERE requested_by = pg_temp.s('client')::uuid);
    v_done boolean;
    v_dl jsonb;
    v_msg text;
BEGIN
    -- 6. Settling.
    PERFORM set_config('role', 'service_role', true);
    BEGIN
        PERFORM projects.complete_audit_pack(v_client.id, 'elsewhere/' || v_client.id || '.zip', 10, 3, pg_catalog.repeat('ab', 32), 'k', 'pk');
        v_msg := 'ok';
    EXCEPTION WHEN OTHERS THEN
        v_msg := SQLERRM;
    END;
    v_done := projects.complete_audit_pack(v_client.id, v_client.project_id || '/' || v_client.id || '.zip', 10, 3,
        pg_catalog.repeat('ab', 32), 'probe0123456789a', 'cHVibGljLWtleQ');
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.ok(v_msg = 'path_mismatch', '6 a path that is not the pack''s own is refused');
    PERFORM pg_temp.ok(v_done AND (SELECT status = 'ready' AND expires_at > pg_catalog.now() + interval '6 days'
                                    FROM projects.audit_packs WHERE id = v_client.id),
        '6 settled: ready for 7 days');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM comms.notifications n
                                WHERE n.user_id = pg_temp.s('client')::uuid AND n.type = 'audit_pack.ready'),
        '6 the requester is told in-app');

    PERFORM pg_temp.act(pg_temp.s('client')::uuid);
    v_dl := projects.get_audit_pack_download(v_client.slug);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok((v_dl ->> 'storage_path') = v_client.project_id || '/' || v_client.id || '.zip',
        '6 the requester may download it');
    PERFORM pg_temp.act(pg_temp.s('stranger')::uuid);
    v_dl := projects.get_audit_pack_download(v_client.slug);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(v_dl IS NULL, '6 a stranger may not');
    PERFORM pg_temp.act(pg_temp.s('a_payee')::uuid);
    v_dl := projects.get_audit_pack_download(v_client.slug);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(v_dl IS NULL, '6 a payee may not download the client''s');
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('client')::uuid,
                           pg_catalog.format('SELECT projects.request_audit_pack(%L, ''client'')', pg_temp.s('slug'))) = 'rate_limited',
        '6 the next the same day is rate_limited');

    -- Past its date it is due for removal, and expires once removed.
    UPDATE projects.audit_packs SET ready_at = pg_catalog.now() - interval '8 days', expires_at = pg_catalog.now() - interval '1 day',
                                    requested_at = pg_catalog.now() - interval '8 days', started_at = pg_catalog.now() - interval '8 days'
     WHERE id = v_client.id;
    PERFORM pg_temp.act(pg_temp.s('client')::uuid);
    v_dl := projects.get_audit_pack_download(v_client.slug);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(v_dl IS NULL, '6 an expired pack is not downloaded');
    PERFORM set_config('role', 'service_role', true);
    PERFORM pg_temp.ok(projects.due_audit_pack_expiries(50) @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', v_client.id))
                       AND projects.expire_audit_pack(v_client.id),
        '6 the job removes it and marks it expired');
    PERFORM set_config('role', 'postgres', true);

    -- Once the requester is 13–17, nothing more is downloaded.
    UPDATE projects.audit_packs SET status = 'ready', expired_at = NULL, ready_at = pg_catalog.now(), expires_at = pg_catalog.now() + interval '7 days'
     WHERE id = v_client.id;
    UPDATE org.users_public SET dob = (pg_catalog.now() - interval '15 years')::date WHERE user_id = pg_temp.s('client')::uuid;
    PERFORM pg_temp.act(pg_temp.s('client')::uuid);
    v_dl := projects.get_audit_pack_download(v_client.slug);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(v_dl IS NULL, '6 a requester who is 13–17 downloads nothing');
END $$;
-- #endregion

-- #region 7. A 13–17 account
SAVEPOINT s7;
DO $$
DECLARE
    v_state jsonb;
BEGIN
    UPDATE org.users_public SET dob = (pg_catalog.now() - interval '15 years')::date WHERE user_id = pg_temp.s('b_payee')::uuid;
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('b_payee')::uuid,
                           pg_catalog.format('SELECT projects.request_audit_pack(%L, ''payee'')', pg_temp.s('slug'))) = 'minor_refused',
        '7 a 13–17 account is refused a pack');
    PERFORM pg_temp.act(pg_temp.s('b_payee')::uuid);
    v_state := projects.get_audit_packs();
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok((v_state ->> 'minor')::boolean AND v_state -> 'projects' = '[]'::jsonb AND v_state -> 'packs' = '[]'::jsonb,
        '7 and is offered nothing, its own packs included');
END $$;
ROLLBACK TO s7;
-- #endregion

-- #region 8. The operator's door
SAVEPOINT s8;
DO $$
DECLARE
    v_dispute uuid;
    v_handle text := (SELECT username FROM org.users_public WHERE user_id = pg_temp.s('b_payee')::uuid);
    v_sql text;
    v_pack projects.audit_packs;
    v_dl jsonb;
BEGIN
    INSERT INTO finance.disputes (subject_kind, escrow_id, ticket_id, stage_id, claimant_side, opened_by_profile, reason)
    SELECT 'ticket_escrow', e.id, e.ticket_id, e.project_stage_id, 'payer', pg_temp.s('client')::uuid, 'Probe dispute (LG5)'
      FROM finance.escrows e WHERE e.id = pg_temp.s('first')::uuid
    RETURNING id INTO v_dispute;
    v_sql := pg_catalog.format('SELECT projects.produce_audit_pack(%L, ''payee'', %L, %%L)', v_dispute, '@' || v_handle);
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('client')::uuid, pg_catalog.format(v_sql, 'For the dispute')) = 'not_operator',
        '8 a non-operator is refused');
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('admin')::uuid, pg_catalog.format(v_sql, '  ')) = 'reason_required',
        '8 an operator must give a reason');
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('admin')::uuid, pg_catalog.format(
                           'SELECT projects.produce_audit_pack(%L, ''payee'', %L, ''For the dispute'')', v_dispute,
                           (SELECT username FROM org.users_public WHERE user_id = pg_temp.s('stranger')::uuid))) = 'not_party',
        '8 a payee''s pack names a payee of the project');
    PERFORM pg_temp.ok(pg_temp.refusal(pg_temp.s('admin')::uuid, pg_catalog.format(v_sql, 'For the dispute')) = 'ok',
        '8 an operator produces a payee''s pack for the dispute');
    SELECT * INTO v_pack FROM projects.audit_packs WHERE requested_by = pg_temp.s('admin')::uuid AND dispute_id = v_dispute;
    PERFORM pg_temp.ok(v_pack.side = 'payee' AND v_pack.subject_user_id = pg_temp.s('b_payee')::uuid
                       AND v_pack.project_id = pg_temp.s('project')::uuid AND v_pack.operator_reason = 'For the dispute',
        '8 the pack is the payee''s, of the dispute''s project, with its reason');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM security.audit_logs l
                                WHERE l.action = 'legal.audit_pack_produced' AND l.user_id = pg_temp.s('admin')::uuid
                                  AND l.entity_id = v_pack.id AND l.metadata ->> 'dispute_id' = v_dispute::text
                                  AND l.metadata ->> 'reason' = 'For the dispute'),
        '8 recorded in the audit log with the dispute and the reason');
    UPDATE projects.audit_packs SET status = 'ready', started_at = pg_catalog.now(), ready_at = pg_catalog.now(),
           expires_at = pg_catalog.now() + interval '7 days', storage_path = project_id || '/' || id || '.zip',
           byte_size = 1, file_count = 1, manifest_sha256 = pg_catalog.repeat('cd', 32), key_id = 'k', public_key = 'pk'
     WHERE id = v_pack.id;
    PERFORM pg_temp.act(pg_temp.s('admin')::uuid);
    v_dl := projects.get_audit_pack_download(v_pack.slug);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(v_dl IS NOT NULL, '8 the operator may download it');
    PERFORM pg_temp.act(pg_temp.s('b_payee')::uuid);
    v_dl := projects.get_audit_pack_download(v_pack.slug);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(v_dl IS NULL, '8 the payee it is about may not: it is the operator''s');
END $$;
ROLLBACK TO s8;
-- #endregion

ROLLBACK;
