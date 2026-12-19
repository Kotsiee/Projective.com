-- =============================================================================================
-- Probe: Decision #671 — an engagement's contract (projects.project_terms) is the parties' to read and
-- the configuring side's to write, through projects.save_project_terms inside the setup batch.
--
--   1. A project with no terms row reads as none (the standard terms); the owner's first contract
--      save upserts it, and a later save changes only the keys it names.
--   2. A custom contract must be a PDF the owner can read: a non-PDF is refused, and so is a file
--      they cannot read. Choosing the standard terms clears the document in the same save.
--   3. An addendum over 4,000 characters is refused by the table (ck_project_terms_addendum).
--   4. A stranger can neither read the row nor write it; a signed-out reader has no grant at all.
--   5. A person with a pending application reads the terms they are applying under.
--   6. A file a project names as its contract is held at an erasure (org.fn_erasure_file_held).
--   7. The custom-terms acknowledgment (Decision #778): attaching or replacing a document needs the
--      statement confirmed in the same save, which stamps who and when; a repeat save never
--      re-stamps; a document held with no stamp stays unconfirmed until the client confirms; removing
--      the document or choosing the standard terms clears the stamp; a direct write cannot stamp for
--      someone else, backdate, or swap the document under a stamp; the table refuses half a stamp
--      and a stamp on the standard terms.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/project_terms_contract.sql
--
-- Fixture (seeded): the oldest unarchived, non-personal project with a pending application, its
-- owner and that applicant; the first user with no access to it; and two of the owner's files, one
-- re-typed as a PDF and one left as it is (as postgres, rolled back). A clean run prints only `ok`.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;

-- #region 0. Helpers
CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE k = p_key;
$$;

CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

-- Act as p_uid, as the app does: the authenticated role under that user's claims.
CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', p_uid::text, true),
           pg_catalog.set_config('request.jwt.claims',
               pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

-- A contract save as the setup form sends it: one batch with the terms door, reported as `contract`.
CREATE FUNCTION pg_temp.save(p_patch jsonb) RETURNS jsonb LANGUAGE sql AS $$
    SELECT projects.apply_write_batch(pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('kind', 'rpc', 'fn', 'save_project_terms', 'field', 'contract',
            'args', pg_catalog.jsonb_build_object('p_project_id', pg_temp.id('project'), 'p_patch', p_patch))));
$$;

-- The SQLSTATE a save raises, or 'none'.
CREATE FUNCTION pg_temp.refusal(p_patch jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
BEGIN
    PERFORM pg_temp.save(p_patch);
    RETURN 'none';
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    RETURN v_state;
END $$;

CREATE FUNCTION pg_temp.terms() RETURNS projects.project_terms LANGUAGE sql AS $$
    SELECT t FROM projects.project_terms t WHERE t.project_id = pg_temp.id('project');
$$;

GRANT EXECUTE ON FUNCTION pg_temp.id(text), pg_temp.ok(boolean, text), pg_temp.save(jsonb),
    pg_temp.refusal(jsonb), pg_temp.terms() TO authenticated;
GRANT SELECT ON probe_ids TO authenticated;
-- #endregion

-- #region Fixture
DO $$
DECLARE
    v record;
    v_stranger uuid;
    v_pdf uuid;
    v_other uuid;
BEGIN
    SELECT p.id AS project, p.owner_user_id AS owner, a.applicant_user_id AS applicant
      INTO v
      FROM projects.projects p
      JOIN projects.project_applications a ON a.project_id = p.id AND a.status = 'pending'
     WHERE p.archived_at IS NULL AND p.is_personal IS NOT TRUE AND p.source_blueprint_id IS NULL
       AND a.applicant_user_id <> p.owner_user_id
     ORDER BY p.created_at, p.id, a.applicant_user_id
     LIMIT 1;
    PERFORM pg_temp.ok(v.project IS NOT NULL, 'fixture: a seeded project with a pending application');
    INSERT INTO probe_ids VALUES ('project', v.project), ('owner', v.owner), ('applicant', v.applicant);

    -- Two files the owner holds, by re-pointing seeded items (rolled back with everything else).
    SELECT i.id INTO v_pdf FROM files.items i ORDER BY i.created_at, i.id LIMIT 1;
    SELECT i.id INTO v_other FROM files.items i WHERE i.id <> v_pdf ORDER BY i.created_at, i.id LIMIT 1;
    PERFORM pg_temp.ok(v_pdf IS NOT NULL AND v_other IS NOT NULL, 'fixture: two seeded files');
    SET LOCAL session_replication_role = replica;
    UPDATE files.items SET owner_user_id = v.owner, mime_type = 'application/pdf' WHERE id = v_pdf;
    UPDATE files.items SET owner_user_id = v.owner, mime_type = 'image/png' WHERE id = v_other;
    SET LOCAL session_replication_role = origin;
    INSERT INTO probe_ids VALUES ('pdf', v_pdf), ('png', v_other);

    -- A file the owner cannot read: someone else's, made private (rolled back).
    INSERT INTO probe_ids
    SELECT 'foreign', i.id FROM files.items i
     WHERE i.owner_user_id <> v.owner AND i.id NOT IN (v_pdf, v_other)
     ORDER BY i.created_at, i.id LIMIT 1;
    SET LOCAL session_replication_role = replica;
    UPDATE files.items SET visibility = 'private', mime_type = 'application/pdf'
     WHERE id = pg_temp.id('foreign');
    SET LOCAL session_replication_role = origin;

    FOR v_stranger IN SELECT u.user_id FROM org.users_public u ORDER BY u.user_id LOOP
        PERFORM pg_temp.act(v_stranger);
        EXIT WHEN NOT projects.has_project_access(v.project) AND NOT projects.can_review_project(v.project)
              AND NOT projects.can_edit_project_details(v.project)
              AND v_stranger <> v.applicant;
        v_stranger := NULL;
    END LOOP;
    PERFORM pg_catalog.set_config('request.jwt.claims', '', true);
    PERFORM pg_temp.ok(v_stranger IS NOT NULL, 'fixture: a user with no access to the project');
    INSERT INTO probe_ids VALUES ('stranger', v_stranger);

    -- Start from no row, as every seeded project does.
    DELETE FROM projects.project_terms WHERE project_id = v.project;
END $$;
-- #endregion

-- #region 1. No row reads as none; the first save upserts; a later save changes only its keys
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.id('owner'));
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.ok((pg_temp.terms()).project_id IS NULL, 'a project with no terms row reads as none');

    PERFORM pg_temp.save(pg_catalog.jsonb_build_object(
        'contract_source', 'custom', 'contract_document_id', pg_temp.id('pdf'), 'contract_acknowledged', true));
    PERFORM pg_temp.ok((pg_temp.terms()).contract_source = 'custom', 'the first save creates the row');
    PERFORM pg_temp.ok((pg_temp.terms()).contract_document_id = pg_temp.id('pdf'), 'with the contract PDF');

    PERFORM pg_temp.save(pg_catalog.jsonb_build_object('contract_addendum', '  Weekly check-in on Mondays.  '));
    PERFORM pg_temp.ok((pg_temp.terms()).contract_addendum = 'Weekly check-in on Mondays.',
        'an addendum is stored trimmed');
    PERFORM pg_temp.ok((pg_temp.terms()).contract_document_id = pg_temp.id('pdf'),
        'a save naming only the addendum leaves the document');

    PERFORM pg_temp.save(pg_catalog.jsonb_build_object('contract_addendum', '   '));
    PERFORM pg_temp.ok((pg_temp.terms()).contract_addendum IS NULL, 'a blank addendum is stored as none');
    RESET ROLE;
END $$;
-- #endregion

-- #region 2. Only a readable PDF; the standard terms clear the document
DO $$
DECLARE
    v_state text;
BEGIN
    PERFORM pg_temp.act(pg_temp.id('owner'));
    SET LOCAL ROLE authenticated;
    v_state := pg_temp.refusal(pg_catalog.jsonb_build_object('contract_document_id', pg_temp.id('png')));
    PERFORM pg_temp.ok(v_state = '22023', 'a file that is not a PDF is refused (got ' || v_state || ')');

    IF pg_temp.id('foreign') IS NOT NULL AND NOT files.fn_can_read(pg_temp.id('foreign')) THEN
        v_state := pg_temp.refusal(pg_catalog.jsonb_build_object('contract_document_id', pg_temp.id('foreign')));
        PERFORM pg_temp.ok(v_state = '42501', 'a file the owner cannot read is refused (got ' || v_state || ')');
    ELSE
        RAISE NOTICE 'skip  no seeded file is unreadable to the owner';
    END IF;

    v_state := pg_temp.refusal(pg_catalog.jsonb_build_object('contract_terms', 'x'));
    PERFORM pg_temp.ok(v_state = '22023', 'a patch naming another column is refused (got ' || v_state || ')');

    PERFORM pg_temp.save(pg_catalog.jsonb_build_object('contract_source', 'platform'));
    PERFORM pg_temp.ok((pg_temp.terms()).contract_source = 'platform', 'the owner switches to the standard terms');
    PERFORM pg_temp.ok((pg_temp.terms()).contract_document_id IS NULL, 'and the document is cleared with it');
    RESET ROLE;
END $$;
-- #endregion

-- #region 3. The addendum's length is the table's to refuse
DO $$
DECLARE
    v_state text;
BEGIN
    PERFORM pg_temp.act(pg_temp.id('owner'));
    SET LOCAL ROLE authenticated;
    v_state := pg_temp.refusal(pg_catalog.jsonb_build_object('contract_addendum', pg_catalog.repeat('a', 4001)));
    PERFORM pg_temp.ok(v_state = '23514', 'an addendum over 4,000 characters is refused (got ' || v_state || ')');
    PERFORM pg_temp.save(pg_catalog.jsonb_build_object(
        'contract_source', 'custom', 'contract_document_id', pg_temp.id('pdf'),
        'contract_addendum', 'Source files are delivered in Figma.', 'contract_acknowledged', true));
    RESET ROLE;
END $$;
-- #endregion

-- #region 4. A stranger reads nothing and writes nothing; anon has no grant
DO $$
DECLARE
    v_state text;
BEGIN
    PERFORM pg_temp.act(pg_temp.id('stranger'));
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.ok((pg_temp.terms()).project_id IS NULL, 'a stranger cannot read the terms');
    v_state := pg_temp.refusal(pg_catalog.jsonb_build_object('contract_source', 'platform'));
    PERFORM pg_temp.ok(v_state = 'PW403', 'a stranger''s save is not written (got ' || v_state || ')');
    RESET ROLE;
END $$;

DO $$
BEGIN
    PERFORM pg_temp.ok(NOT pg_catalog.has_table_privilege('anon', 'projects.project_terms', 'SELECT'),
        'a signed-out reader has no grant on the terms');
    PERFORM pg_temp.ok(NOT pg_catalog.has_table_privilege('authenticated', 'projects.project_terms', 'DELETE'),
        'nobody signed in may delete a terms row');
    PERFORM pg_temp.ok(
        NOT pg_catalog.has_column_privilege('authenticated', 'projects.project_terms', 'project_id', 'UPDATE'),
        'a terms row cannot be re-pointed at another project');
END $$;
-- #endregion

-- #region 5. A pending applicant reads the terms they are applying under
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.id('applicant'));
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.ok((pg_temp.terms()).contract_addendum = 'Source files are delivered in Figma.',
        'a pending applicant reads the terms');
    RESET ROLE;
END $$;
-- #endregion

-- #region 6. A contract file is held at an erasure
DO $$
BEGIN
    PERFORM pg_temp.ok(org.fn_erasure_file_held(pg_temp.id('pdf')), 'a project''s contract file is held at an erasure');
END $$;
-- #endregion

-- #region 7. The custom-terms acknowledgment (Decision #778)
-- Everything here runs in one transaction, so now() never moves: a stamp is backdated as postgres to
-- tell a kept stamp from a new one.
DO $$
BEGIN
    -- Region 3 left the owner's PDF attached with the statement confirmed.
    PERFORM pg_temp.ok((pg_temp.terms()).contract_acknowledged_by = pg_temp.id('owner'),
        'attaching a contract with the statement confirmed records who confirmed it');
    PERFORM pg_temp.ok((pg_temp.terms()).contract_acknowledged_at = pg_catalog.now(), 'and when');
    UPDATE projects.project_terms SET contract_acknowledged_at = pg_catalog.now() - interval '1 day'
     WHERE project_id = pg_temp.id('project');
END $$;

DO $$
DECLARE
    v_state text;
    v_then timestamptz := pg_catalog.now() - interval '1 day';
BEGIN
    PERFORM pg_temp.act(pg_temp.id('owner'));
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.save(pg_catalog.jsonb_build_object(
        'contract_source', 'custom', 'contract_document_id', pg_temp.id('pdf'),
        'contract_addendum', 'Source files are delivered in Figma.', 'contract_acknowledged', true));
    PERFORM pg_temp.ok((pg_temp.terms()).contract_acknowledged_at = v_then,
        'the form''s repeat save of the same document keeps the stamp');
    PERFORM pg_temp.save(pg_catalog.jsonb_build_object('contract_addendum', 'Weekly check-in on Mondays.'));
    PERFORM pg_temp.ok((pg_temp.terms()).contract_acknowledged_at = v_then, 'so does a save of the addendum alone');
    -- Past the door: the column grants let the owner write the row directly, and the guard trigger
    -- refuses a stamp that is not theirs, made now.
    BEGIN
        UPDATE projects.project_terms SET contract_acknowledged_by = pg_temp.id('applicant')
         WHERE project_id = pg_temp.id('project');
        v_state := 'none';
    EXCEPTION WHEN insufficient_privilege THEN
        v_state := '42501';
    END;
    PERFORM pg_temp.ok(v_state = '42501', 'a direct write naming someone else as the confirmer is refused (got ' || v_state || ')');
    BEGIN
        UPDATE projects.project_terms SET contract_acknowledged_at = pg_catalog.now() - interval '2 days'
         WHERE project_id = pg_temp.id('project');
        v_state := 'none';
    EXCEPTION WHEN insufficient_privilege THEN
        v_state := '42501';
    END;
    PERFORM pg_temp.ok(v_state = '42501', 'so is a backdated one (got ' || v_state || ')');
    BEGIN
        UPDATE projects.project_terms SET contract_document_id = pg_temp.id('png')
         WHERE project_id = pg_temp.id('project');
        v_state := 'none';
    EXCEPTION WHEN insufficient_privilege THEN
        v_state := '42501';
    END;
    PERFORM pg_temp.ok(v_state = '42501', 'and a document swapped under a stamp (got ' || v_state || ')');

    v_state := pg_temp.refusal(pg_catalog.jsonb_build_object('contract_acknowledged', 'yes'));
    PERFORM pg_temp.ok(v_state = '22023', 'an acknowledgment that is not true or false is refused (got ' || v_state || ')');
    RESET ROLE;
END $$;

-- A second PDF, by re-typing the owner's other file (rolled back).
SET LOCAL session_replication_role = replica;
UPDATE files.items SET mime_type = 'application/pdf' WHERE id = (SELECT id FROM probe_ids WHERE k = 'png');
SET LOCAL session_replication_role = origin;

DO $$
DECLARE
    v_state text;
    v_then timestamptz := pg_catalog.now() - interval '1 day';
BEGIN
    PERFORM pg_temp.act(pg_temp.id('owner'));
    SET LOCAL ROLE authenticated;
    v_state := pg_temp.refusal(pg_catalog.jsonb_build_object('contract_document_id', pg_temp.id('png')));
    PERFORM pg_temp.ok(v_state = '22023', 'replacing the document without confirming is refused (got ' || v_state || ')');
    PERFORM pg_temp.ok((pg_temp.terms()).contract_document_id = pg_temp.id('pdf')
        AND (pg_temp.terms()).contract_acknowledged_at = v_then, 'and leaves the document and its stamp');

    PERFORM pg_temp.save(pg_catalog.jsonb_build_object(
        'contract_document_id', pg_temp.id('png'), 'contract_acknowledged', true));
    PERFORM pg_temp.ok((pg_temp.terms()).contract_document_id = pg_temp.id('png')
        AND (pg_temp.terms()).contract_acknowledged_at = pg_catalog.now(),
        'replacing it with the statement confirmed stamps the new document');

    PERFORM pg_temp.save('{"contract_document_id": null}'::jsonb);
    PERFORM pg_temp.ok((pg_temp.terms()).contract_document_id IS NULL
        AND (pg_temp.terms()).contract_acknowledged_at IS NULL
        AND (pg_temp.terms()).contract_acknowledged_by IS NULL, 'removing the document clears the stamp');
    RESET ROLE;
END $$;

-- A document held with no stamp, as one attached before the statement existed is.
UPDATE projects.project_terms SET contract_document_id = (SELECT id FROM probe_ids WHERE k = 'pdf')
 WHERE project_id = (SELECT id FROM probe_ids WHERE k = 'project');

DO $$
DECLARE
    v_state text;
BEGIN
    PERFORM pg_temp.act(pg_temp.id('owner'));
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.save(pg_catalog.jsonb_build_object('contract_addendum', 'Weekly check-in on Mondays.'));
    PERFORM pg_temp.ok((pg_temp.terms()).contract_acknowledged_at IS NULL,
        'a document held with no stamp is saved around and stays unconfirmed');
    PERFORM pg_temp.save(pg_catalog.jsonb_build_object('contract_acknowledged', true));
    PERFORM pg_temp.ok((pg_temp.terms()).contract_acknowledged_by = pg_temp.id('owner')
        AND (pg_temp.terms()).contract_acknowledged_at = pg_catalog.now(), 'until the client confirms it');

    PERFORM pg_temp.save(pg_catalog.jsonb_build_object('contract_source', 'platform'));
    PERFORM pg_temp.ok((pg_temp.terms()).contract_acknowledged_at IS NULL, 'the standard terms clear the stamp');
    v_state := pg_temp.refusal(pg_catalog.jsonb_build_object(
        'contract_source', 'custom', 'contract_document_id', pg_temp.id('pdf')));
    PERFORM pg_temp.ok(v_state = '22023', 'a first attachment without confirming is refused (got ' || v_state || ')');
    PERFORM pg_temp.ok((pg_temp.terms()).contract_source = 'platform', 'and writes nothing');
    RESET ROLE;
END $$;

DO $$
DECLARE
    v_state text := 'none';
BEGIN
    BEGIN
        UPDATE projects.project_terms
           SET contract_source = 'custom', contract_acknowledged_at = pg_catalog.now()
         WHERE project_id = pg_temp.id('project');
    EXCEPTION WHEN check_violation THEN
        v_state := '23514';
    END;
    PERFORM pg_temp.ok(v_state = '23514', 'the table refuses a stamp without a person (got ' || v_state || ')');

    v_state := 'none';
    BEGIN
        UPDATE projects.project_terms
           SET contract_acknowledged_at = pg_catalog.now(), contract_acknowledged_by = pg_temp.id('owner')
         WHERE project_id = pg_temp.id('project');
    EXCEPTION WHEN check_violation THEN
        v_state := '23514';
    END;
    PERFORM pg_temp.ok(v_state = '23514', 'and a stamp on the standard terms (got ' || v_state || ')');
END $$;
-- #endregion

ROLLBACK;
