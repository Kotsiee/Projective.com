-- =============================================================================================
-- 00001160_functions_files.sql — files schema functions (Category 1).
--
-- The `files` schema had ZERO functions before this file: no touch trigger, no read predicate, no
-- quota gate, no usage rollup. Its RLS therefore had to be expressed as raw predicates inline in
-- every policy — which is exactly how a read rule and a share route drift apart.
--
-- Placed AFTER the projects function files (00001100–00001150) because files.fn_can_read delegates
-- to projects.has_project_access, and BEFORE 00001200_functions_finance_core.sql. The CREATE
-- TRIGGERs that bind these live in 00001880_triggers_files.sql (a trigger needs its function first).
--
-- Every function pins `SET search_path = ''` and fully qualifies every identifier, so nothing here
-- can be hijacked by a caller's search_path. SECURITY DEFINER is used only where a function MUST
-- read a table the caller cannot (membership tables, the item row itself, the platform params).
-- =============================================================================================

-- #region 1. Touch — updated_at maintenance
-- The files schema's `updated_at` columns were previously only ever set by the application, so any
-- write that did not remember to set them left a stale timestamp. Bound to both tables in 00001880.
CREATE OR REPLACE FUNCTION files.fn_touch_updated_at ()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;
-- #endregion

-- #region 2. files.fn_recompute_usage — the metered rollup
-- Recomputes one owner's stored-byte total from scratch and upserts files.storage_usage.
--
-- Recompute rather than increment DELIBERATELY: an incremental counter drifts silently the first
-- time a write path is missed, and a storage total that is quietly wrong is worse than one that is
-- momentarily expensive. It counts ONLY what we actually store — `source = 'supabase'`, not soft
-- deleted — because a mounted Drive file consumes the provider's quota and a link consumes none.
--
-- Every stored byte of a counted asset is the owner's: its original AND the WebP tiers the media
-- pipeline wrote beside it (files.item_variants), which follow the asset in and out of the total
-- (PROJECTS FL1, Decision #564). `item_count` stays a count of assets.
--
-- An upload still in flight (`pending_upload`, `scanning`) COUNTS at its declared size: that is a
-- reservation, and fn_check_storage_quota depends on it — it charges a promotion only the DELTA
-- between declared and measured size, so parallel declarations must each see the others. A refused
-- or failed upload (`quarantined`, `error`) holds no bytes and releases its reservation; counting
-- it would let a rejected file eat the allowance forever.
--
-- SECURITY DEFINER: it runs from an AFTER trigger and must see every row of the owner's library,
-- including rows the acting user cannot read.
CREATE OR REPLACE FUNCTION files.fn_recompute_usage (
    p_owner_type files.owner_kind,
    p_owner_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_bytes bigint;
    v_count integer;
BEGIN
    IF p_owner_id IS NULL THEN
        RETURN;
    END IF;

    SELECT COALESCE(sum(i.size_bytes + COALESCE(v.bytes, 0)), 0), count(*)
    INTO v_bytes, v_count
    FROM files.items i
    LEFT JOIN LATERAL (
        SELECT sum(iv.size_bytes) AS bytes FROM files.item_variants iv WHERE iv.item_id = i.id
    ) v ON true
    WHERE i.owner_type = p_owner_type
      AND COALESCE(i.owner_entity_id, i.owner_user_id) = p_owner_id
      AND i.source = 'supabase'::files.file_source
      AND i.status NOT IN ('quarantined'::files.file_status, 'error'::files.file_status)
      AND i.deleted_at IS NULL;

    INSERT INTO files.storage_usage (owner_type, owner_id, bytes_used, item_count, recomputed_at)
    VALUES (p_owner_type, p_owner_id, v_bytes, v_count, now())
    ON CONFLICT (owner_type, owner_id) DO UPDATE
        SET bytes_used = EXCLUDED.bytes_used,
            item_count = EXCLUDED.item_count,
            recomputed_at = EXCLUDED.recomputed_at;
END;
$$;
-- #endregion

-- #region 2b. files.fn_usage_trigger — the trigger adapter for fn_recompute_usage
-- A trigger function must be `RETURNS trigger` and take no declared parameters, while
-- fn_recompute_usage takes (owner_type, owner_id) — so a thin adapter is structurally required, not
-- a convenience. It recomputes BOTH sides of an ownership change: moving an asset from a personal
-- library into a team vault has to debit one rollup and credit the other, and a single-sided
-- recompute would leave the origin permanently overstated.
--
-- Bound to files.item_variants too: a tier is metered to its asset's owner, so a variant row
-- recomputes whoever owns its asset. A variant removed by its asset's hard delete finds no asset
-- row, and the asset's own trigger recomputes that owner.
CREATE OR REPLACE FUNCTION files.fn_usage_trigger ()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_TABLE_NAME = 'item_variants' THEN
        PERFORM files.fn_recompute_usage (i.owner_type, COALESCE(i.owner_entity_id, i.owner_user_id))
        FROM files.items i
        WHERE (TG_OP <> 'INSERT' AND i.id = OLD.item_id)
           OR (TG_OP <> 'DELETE' AND i.id = NEW.item_id);
        RETURN NULL;
    END IF;

    IF TG_OP <> 'INSERT' THEN
        PERFORM files.fn_recompute_usage (
            OLD.owner_type, COALESCE(OLD.owner_entity_id, OLD.owner_user_id)
        );
    END IF;

    IF TG_OP <> 'DELETE' THEN
        PERFORM files.fn_recompute_usage (
            NEW.owner_type, COALESCE(NEW.owner_entity_id, NEW.owner_user_id)
        );
    END IF;

    RETURN NULL;   -- AFTER trigger: the return value is ignored
END;
$$;
-- #endregion

-- #region 2c. The purge of soft-deleted bytes — files.fn_item_bytes_held · files.claim_purge · files.release_purge
-- PROJECTS FL1, Decision #564 (owner ruling): a soft-deleted file's stored bytes, its object and its
-- WebP tiers, are removed 30 days after its deletion, and its row stays with `purged_at`. Nobody can
-- read a soft-deleted file (files.fn_can_read, the media proxy), so the purge changes nothing anyone
-- can open; it only stops keeping what nobody may read.
--
-- Never claimed, whatever its age, while anything that must keep the bytes names the file
-- (files.fn_item_bytes_held, below; an account erasure asks the same list, ERA1):
--   * a delivery submission (projects.submission_files), or a dispute's evidence or Evidence Vault
--     (finance.dispute_evidence; finance.dispute_vaults' manifest, whose files are submission files);
--   * an order version (catalogue.product_versions' manifest) or an order line (finance.order_lines);
--   * a legal record: an invoice's or a statement's PDF (finance.invoices, finance.statements) and a
--     sent /contact request's attachment (ops.contact_request_attachments);
--   * a hold for preservation (files.item_holds): a picture the known-image match held (T&S H1,
--     Decision #731), whose quarantine object is kept. A legal hold of another kind joins that table
--     as another reason when one exists (Decision #564 flag (e)).
--
-- files.claim_purge stamps up to p_limit due rows, oldest deletion first, under row locks (SKIP
-- LOCKED: a row another session holds, such as one a reference's foreign-key check is locking, is
-- left for the next run), and answers every stored object of each for the app to delete through
-- the Storage API, because storage objects cannot be deleted from SQL. Stamping before the delete
-- means the decision and the lock are one statement; files.release_purge clears the stamp on a row
-- whose objects the app could not delete, so the next run tries it again. `p_now` moves only the
-- 30-day cutoff (a probe's clock); the stamp is the real time. Only `supabase`-stored rows have bytes
-- of ours: a link stores none and a mounted file is its provider's. Service role only.
--
-- files.fn_item_bytes_held answers whether anything on the list above names a file. Internal: the purge
-- and the erasure (org.fn_erasure_file_held, 00001060) ask it as their owner.
CREATE OR REPLACE FUNCTION files.fn_item_bytes_held (p_item_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM projects.submission_files sf WHERE sf.file_id = p_item_id)
        OR EXISTS (SELECT 1 FROM finance.dispute_evidence de WHERE de.file_id = p_item_id)
        OR EXISTS (
            SELECT 1 FROM finance.dispute_vaults dv
             WHERE pg_catalog.jsonb_path_exists(
                 dv.manifest, '$.submissions[*].files[*] ? (@.file_id == $id)',
                 pg_catalog.jsonb_build_object('id', p_item_id))
        )
        OR EXISTS (
            SELECT 1 FROM catalogue.product_versions pv
             WHERE pv.manifest @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('fileId', p_item_id))
        )
        OR EXISTS (SELECT 1 FROM finance.order_lines ol WHERE ol.asset_id = p_item_id)
        OR EXISTS (SELECT 1 FROM finance.invoices iv WHERE iv.pdf_file_id = p_item_id)
        OR EXISTS (SELECT 1 FROM finance.statements st WHERE st.pdf_file_id = p_item_id)
        OR EXISTS (SELECT 1 FROM ops.contact_request_attachments ca WHERE ca.file_id = p_item_id)
        OR EXISTS (SELECT 1 FROM files.item_holds h WHERE h.item_id = p_item_id);
$$;

CREATE OR REPLACE FUNCTION files.claim_purge (
    p_limit integer DEFAULT 100,
    p_now timestamptz DEFAULT NULL
)
RETURNS TABLE (item_id uuid, bucket_id text, storage_path text)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH due AS (
        SELECT i.id
          FROM files.items i
         WHERE i.deleted_at IS NOT NULL
           AND i.purged_at IS NULL
           AND i.source = 'supabase'::files.file_source
           AND i.deleted_at < COALESCE(p_now, pg_catalog.now()) - interval '30 days'
           AND NOT files.fn_item_bytes_held(i.id)
         ORDER BY i.deleted_at
         LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 1000)
           FOR UPDATE OF i SKIP LOCKED
    ),
    claimed AS (
        UPDATE files.items t
           SET purged_at = pg_catalog.now()
          FROM due
         WHERE t.id = due.id
        RETURNING t.id, t.bucket_id, t.storage_path
    )
    SELECT c.id, c.bucket_id, c.storage_path FROM claimed c
    UNION ALL
    SELECT v.item_id, v.bucket_id, v.storage_path
      FROM files.item_variants v
      JOIN claimed c ON c.id = v.item_id;
$$;

-- Clears the purge stamp on rows whose objects could not be deleted, and answers how many it cleared.
CREATE OR REPLACE FUNCTION files.release_purge (p_item_ids uuid[])
RETURNS integer
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH released AS (
        UPDATE files.items t
           SET purged_at = NULL
         WHERE t.id = ANY (COALESCE(p_item_ids, '{}'::uuid[]))
           AND t.purged_at IS NOT NULL
        RETURNING 1
    )
    SELECT count(*)::integer FROM released;
$$;
-- #endregion

-- #region 2d. files.hold_known_image — keep a known image for preservation (T&S H1, Decision #731)
-- The admission's one writer for a held upload (services/files/admission.ts settleAdmission, as the
-- service role), reached only with HASH_MATCH_LIVE on, which stays off pending counsel (Decision #340,
-- ruling T5 ⚖️). In one transaction: the upload, still mid-admission (`scanning`) in `quarantine`, is
-- parked `quarantined` with its quarantine object untouched and nothing about the match written to
-- the row its uploader can read; the hold is recorded in files.item_holds, which only definers read;
-- and one `error` row in ops.log_entries (scope `files.hash_match`) alerts operators with the file's
-- id and the matcher's name, never its name, a hash or a byte. Answers true when it held the file, false
-- when the row was not mid-admission in quarantine (nothing changes). Refusals: 22023 (a field missing),
-- 23514 (a matcher name the table refuses). Service role only.
CREATE OR REPLACE FUNCTION files.hold_known_image (p_item_id uuid, p_matcher text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_item_id IS NULL OR p_matcher IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'holds: the file and the matcher are required';
    END IF;
    UPDATE files.items i
       SET status = 'quarantined'::files.file_status, updated_at = pg_catalog.now()
     WHERE i.id = p_item_id
       AND i.bucket_id = 'quarantine'
       AND i.status = 'scanning'::files.file_status;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    INSERT INTO files.item_holds (item_id, reason, matcher)
    VALUES (p_item_id, 'known_hash_match', p_matcher)
    ON CONFLICT (item_id) DO NOTHING;
    INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
    VALUES ('hash-match:' || p_item_id::text, 'error',
            'An upload matched known illegal imagery; it is held in quarantine for preservation.',
            pg_catalog.now(), 'server', 'files.hash_match',
            pg_catalog.jsonb_build_object('item_id', p_item_id, 'matcher', p_matcher));
    RETURN true;
END;
$$;
-- #endregion

-- #region 2e. files.quarantine_rescanned_file — a rescan's hit, and its owner told (PRD-D16, #732)
-- The rescan's one writer for a hit (services/files/av-rescan.ts, as the service role): a stored file the
-- daily `files-av-rescan` or `deno task files:av-backfill` found infected under newer signatures, whose
-- object and WebP tiers the app has just removed. In one transaction the row becomes `quarantined`
-- with the scan's record as `metadata.av`, and the person who uploaded it (`owner_user_id`, the
-- uploader of a team's or business's file too) gets the mandatory `file.quarantined` notice naming
-- the file and never the signature, so nothing leaves their files unexplained (Decision #147 (d)).
-- Only a row still `uploaded` flips, so a file is told about once: a second call answers false and
-- sends nothing. Refusals: 22023 (the file missing, or a record that is not an object). Service role
-- only.
CREATE OR REPLACE FUNCTION files.quarantine_rescanned_file (p_item_id uuid, p_av jsonb)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_owner uuid;
    v_name text;
BEGIN
    IF p_item_id IS NULL OR p_av IS NULL OR pg_catalog.jsonb_typeof (p_av) <> 'object' THEN
        RAISE EXCEPTION USING ERRCODE = '22023',
            MESSAGE = 'rescan: the file and its scan record are required';
    END IF;
    UPDATE files.items i
       SET status = 'quarantined'::files.file_status,
           metadata = pg_catalog.jsonb_set (COALESCE (i.metadata, '{}'::jsonb), '{av}', p_av),
           updated_at = pg_catalog.now()
     WHERE i.id = p_item_id
       AND i.status = 'uploaded'::files.file_status
    RETURNING i.owner_user_id, i.display_name INTO v_owner, v_name;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    PERFORM comms.fn_notify (
        v_owner,
        'file.quarantined',
        'A file was removed for malware',
        pg_catalog.format (
            'Projective checks stored files again when new malware signatures arrive. "%s" now matches one, so it was removed from your files and can no longer be opened or shared. If you have a copy you know is clean, you can upload it again.',
            pg_catalog.left (v_name, 120)),
        'files.items',
        p_item_id,
        '{}'::jsonb,
        NULL);
    RETURN true;
END;
$$;
-- #endregion

-- #region 3a. files.fn_item_grant_role — the caller's strongest live grant on one file
-- Decision #402. The role of the strongest LIVE grant that reaches the caller — granted to them by
-- name, to a team or business they are an active member of, or to a project they have access to — or
-- NULL. It does not read the file's tier: fn_can_read and the access RPCs count a grant only while the
-- file is not `private`, which is how choosing Private pauses every grant at once.
--
-- SECURITY DEFINER + STABLE: files.item_grants is read by the file's owner and the named grantee only,
-- and a team-, business- or project-wide grant names nobody.
CREATE OR REPLACE FUNCTION files.fn_item_grant_role (p_item_id uuid)
RETURNS files.grant_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT g.role
    FROM files.item_grants g
    WHERE g.item_id = p_item_id
      AND g.revoked_at IS NULL
      AND auth.uid () IS NOT NULL
      AND CASE g.grantee_kind
          WHEN 'user'::files.grantee_kind THEN g.grantee_id = auth.uid ()
          WHEN 'team'::files.grantee_kind THEN org.is_active_team_member (g.grantee_id)
          WHEN 'business'::files.grantee_kind THEN org.is_active_business_member (g.grantee_id)
          WHEN 'project'::files.grantee_kind THEN projects.has_project_access (g.grantee_id)
          ELSE false
      END
    ORDER BY (g.role = 'editor'::files.grant_role) DESC
    LIMIT 1;
$$;
-- #endregion

-- #region 3b. files.fn_entity_admin — does the caller govern this entity's library?
-- Decision #402. An active owner or admin of the team / business / enterprise. They read every file of
-- its library whatever its `member_access`, so turning a file away from the members never hides it
-- from the people answerable for the workspace.
CREATE OR REPLACE FUNCTION files.fn_entity_admin (p_owner_type files.owner_kind, p_entity_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE p_owner_type
        WHEN 'team'::files.owner_kind THEN EXISTS (
            SELECT 1
            FROM org.team_members m
            WHERE m.team_id = p_entity_id
              AND m.user_id = auth.uid ()
              AND m.status = 'active'
              AND m.role IN ('owner', 'admin')
        )
        WHEN 'business'::files.owner_kind THEN EXISTS (
            SELECT 1
            FROM org.business_members m
            WHERE m.business_id = p_entity_id
              AND m.user_id = auth.uid ()
              AND m.status = 'active'
              AND m.role IN ('owner', 'admin')
        )
        WHEN 'enterprise'::files.owner_kind THEN
            org.is_enterprise_member (p_entity_id, 'admin'::org.enterprise_role)
        ELSE false
    END;
$$;
-- #endregion

-- #region 3. files.fn_can_read — THE read predicate
-- One function, called by the RLS SELECT policy on files.items AND by the share route, so a read
-- rule cannot be tightened in one place and left open in the other (the scheduling refusal-function
-- precedent, Decision #56 §(g)).
--
-- What grants a read:
--   * `public` visibility — world readable by design. For a library file the bytes behind that arm are
--     its screened Public copy, never the original (T&S SN3, ruling T3 (a); files.fn_reads_public_copy).
--   * Personal ownership — owner_type = 'user' and the caller is owner_user_id.
--   * Entity membership — an active member of the owning team / business / enterprise, while the
--     row's `member_access` is on; with it off, the entity's owners and admins (Decision #402).
--   * A project mount — the asset sits in the `project` bucket and the caller passes the existing
--     projects.has_project_access gate for the {project_id} path anchor.
--   * A live grant (files.item_grants, Decision #402) that reaches the caller, while the file is not
--     `private`: the one arm an entity's or a project's file shares with a personal one, so a grant
--     can open a file beyond the library it sits in.
--
-- What does NOT grant a read, deliberately:
--   * `link` visibility. The opaque SLUG is the credential, not the item id. If `link` returned
--     true here, any signed-in user could enumerate every link-shared asset on the platform with a
--     bare `SELECT * FROM files.items`. The share route resolves slug -> item through
--     files.fn_resolve_share (§4b), which takes the slug as INPUT and carries the
--     revoked/expired/exhausted predicate, and only then serves the bytes.
--
-- SECURITY DEFINER + STABLE: it reads the item row and the membership tables the caller cannot.
CREATE OR REPLACE FUNCTION files.fn_can_read (p_item_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_item files.items%ROWTYPE;
BEGIN
    SELECT * INTO v_item FROM files.items i WHERE i.id = p_item_id;

    IF NOT FOUND OR v_item.deleted_at IS NOT NULL THEN
        RETURN false;
    END IF;

    IF v_item.visibility = 'public'::files.file_visibility THEN
        RETURN true;
    END IF;

    RETURN files.fn_can_read_privately (v_item);
END;
$$;

-- Every arm of files.fn_can_read but the public one, on a row already read (T&S SN3). Split out so
-- files.fn_reads_public_copy can ask whether a caller reaches a Public file through some arm of their
-- own (the owner, a member, a project participant, a message's reader, a grantee, a dispute party, an
-- operator) or through the public arm alone. Internal: called only from those two definers.
CREATE OR REPLACE FUNCTION files.fn_can_read_privately (p_item files.items)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
    v_project_id uuid;
    v_member boolean;
BEGIN
    -- Everything below requires an identity.
    IF v_uid IS NULL THEN
        RETURN false;
    END IF;

    IF p_item.owner_user_id = v_uid THEN
        RETURN true;
    END IF;

    -- An entity's library answers here and nowhere below: its file sent in a message travels no further
    -- than the entity allows (Decision #401), and only a grant opens it to someone outside.
    IF p_item.owner_type <> 'user'::files.owner_kind THEN
        v_member := CASE p_item.owner_type
            WHEN 'team'::files.owner_kind THEN org.is_active_team_member (p_item.owner_entity_id)
            WHEN 'business'::files.owner_kind THEN org.is_active_business_member (p_item.owner_entity_id)
            ELSE org.is_enterprise_member (p_item.owner_entity_id)
        END;
        -- Nested, not AND/OR: PL/pgSQL does not promise to evaluate either left to right, and these
        -- run per row of a library listing.
        IF v_member THEN
            IF p_item.member_access THEN
                RETURN true;
            END IF;
            IF files.fn_entity_admin (p_item.owner_type, p_item.owner_entity_id) THEN
                RETURN true;
            END IF;
        END IF;
        IF p_item.visibility = 'private'::files.file_visibility THEN
            RETURN false;
        END IF;
        RETURN files.fn_item_grant_role (p_item.id) IS NOT NULL;
    END IF;

    -- Mounted engagement attachment: the `project` bucket anchors on {project_id}, the same anchor
    -- 00002017_policies_storage.sql gates storage.objects on. Reusing that one gate is why a hub
    -- read and a storage read can never disagree about who is on a project. Stored bytes only: a link
    -- or a mount has no object in the bucket, so its path anchors nothing (SEC G9).
    IF p_item.bucket_id = 'project' AND p_item.source = 'supabase'::files.file_source THEN
        BEGIN
            v_project_id := (string_to_array (p_item.storage_path, '/')) [1]::uuid;
        EXCEPTION WHEN OTHERS THEN
            RETURN false;   -- an unparseable anchor is not an authorization
        END;
        -- Everyone on the project, always: a project's files are the engagement's record, so a grant
        -- can only widen them (Decision #402).
        IF projects.has_project_access (v_project_id) THEN
            RETURN true;
        END IF;
        IF p_item.visibility = 'private'::files.file_visibility THEN
            RETURN false;
        END IF;
        RETURN files.fn_item_grant_role (p_item.id) IS NOT NULL;
    END IF;

    -- A file attached to a message is readable by whoever may read that message. A chat attachment
    -- is uploaded into the SENDER's own library (`personal`, private, owned by them), so without this
    -- branch the person it was sent to read zero rows for it: the message arrived, the link row was
    -- visible, and the file behind it was withheld. Reading the message is the grant — channel access
    -- for a project message, thread participation for a DM — through the one predicate the reaction /
    -- pin / favourite policies already share. Linking cannot widen it: the INSERT policy on
    -- comms.message_attachments requires the linker to be able to read the file already.
    -- A LINK-mode row (Decision #401) shares the file in place rather than handing over a copy, so it
    -- counts only while the file is not `private`: the owner sets it back to private and every link
    -- share stops opening at once, while copies sent earlier stay with their readers.
    IF EXISTS (
        SELECT 1
        FROM comms.message_attachments ma
        WHERE ma.attachment_id = p_item.id
          AND (
              ma.mode = 'copy'::comms.attachment_mode
              OR p_item.visibility <> 'private'::files.file_visibility
          )
          AND comms.can_read_message (ma.message_table, ma.message_id)
    ) THEN
        RETURN true;
    END IF;

    -- A file hung on a ticket (Decision #679) is readable by the ticket's parties
    -- (projects.fn_can_read_ticket_files: its assignee, its client side, anyone on the project), on the
    -- same terms as a message attachment: the doors that link one (projects.change_ticket_attachments)
    -- require the linker to read it already, and a deliverable is copied back only by the client who
    -- approved it, whose work product it is by then (projects.copy_deliverables_to_source).
    IF EXISTS (
        SELECT 1
        FROM projects.ticket_attachments ta
        WHERE ta.file_id = p_item.id
          AND projects.fn_can_read_ticket_files (ta.ticket_id)
    ) THEN
        RETURN true;
    END IF;

    -- A file carried into a linked project from its source ticket (Decision #679) is readable by that
    -- project's people, and only those of its files that were carried: `carried_by` is written by
    -- projects.create_project alone, after it checked the creator could read the file on the ticket, so a
    -- client cannot mark an arbitrary file into their project (the guard on derived columns and the column
    -- grants keep every client write off it). An ordinary reference file gains nothing here.
    IF EXISTS (
        SELECT 1
        FROM projects.project_attachments pa
        WHERE pa.attachment_id = p_item.id
          AND pa.carried_by IS NOT NULL
          AND (projects.has_project_access (pa.project_id) OR projects.can_review_project (pa.project_id))
    ) THEN
        RETURN true;
    END IF;

    -- A person, team, business or project the owner granted it to (Decision #402), counted on the same
    -- terms as a link share: only while the file is not `private`.
    IF p_item.visibility <> 'private'::files.file_visibility THEN
        IF files.fn_item_grant_role (p_item.id) IS NOT NULL THEN
            RETURN true;
        END IF;
    END IF;

    -- Dispute evidence (Decision #212): a file filed in a dispute's Evidence Vault is uploaded into its
    -- sender's private library, and is read by the dispute's parties and the platform's operators.
    -- Filing cannot widen it: finance.respond_to_dispute files only the caller's own uploaded files.
    IF EXISTS (
        SELECT 1
        FROM finance.dispute_evidence ev
        WHERE ev.file_id = p_item.id
          AND (finance.fn_dispute_party (ev.dispute_id, v_uid) IS NOT NULL OR security.is_admin ())
    ) THEN
        RETURN true;
    END IF;

    -- A /contact attachment (Decision #276) is read by the platform's operators, who answer the
    -- request it came with — and only once it CAME with one: a file its sender removed, or left on a
    -- form they never sent, is not theirs to read. Its uploader already passed the ownership arm
    -- above, and nobody else may.
    IF p_item.purpose = 'contact'::files.asset_purpose AND security.is_admin ()
       AND EXISTS (SELECT 1 FROM ops.contact_request_attachments a WHERE a.file_id = p_item.id) THEN
        RETURN true;
    END IF;

    RETURN false;
END;
$$;
-- #endregion

-- #region 4. files.fn_check_storage_quota — the FAIL-OPEN gate
-- BEFORE INSERT / UPDATE OF size_bytes on files.items.
--
-- ⚠️ SHIPS FAIL-OPEN, exactly like `proposal_allowance_enforced` and `footprint_caps_enforced`
-- (Decision #58). While `security.platform_params.storage_quota_enforced` is false this function
-- RETURNS WITHOUT RAISING — it does not meter, warn or block. Flipping that param to true changes
-- user-visible behaviour on a live tenant (an upload starts failing) and is a deliberate human
-- decision, never a side effect of running a migration.
--
-- The quota is resolved through finance.fn_effective_limit, which is already generic over
-- finance.entitlement_key — so plan × standing × grant resolution, and the "NULL = unlimited"
-- convention, come for free and stay in one place.
--
-- The used total is the rollup's, so it holds every tier the pipeline wrote beside the owner's
-- images. A tier itself is never gated: it is written after its asset was admitted, and refusing it
-- would leave an admitted image unservable. The next upload pays for it.
--
-- UNITS: the entitlement is MEBIBYTES and the usage rollup is BYTES. The conversion happens HERE,
-- once, and nowhere else. `limit_value` is `integer`; 25 GB in bytes is 26,843,545,600, which
-- overflows int4 — so the ladder is never denominated in bytes anywhere in the system.
CREATE OR REPLACE FUNCTION files.fn_check_storage_quota ()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_enforced boolean;
    v_owner_id uuid;
    v_subject_type text;
    v_limit_mib integer;
    v_used bigint;
    v_projected bigint;
BEGIN
    -- Only stored bytes count. A mounted connector file is metered by its provider and a link has
    -- no bytes, so neither can ever exhaust our quota — and neither can a refused or failed upload,
    -- which fn_recompute_usage has already released. The gate and the rollup must agree on this set.
    IF NEW.source <> 'supabase'::files.file_source OR NEW.deleted_at IS NOT NULL
       OR NEW.status IN ('quarantined'::files.file_status, 'error'::files.file_status) THEN
        RETURN NEW;
    END IF;

    SELECT (p.value #>> '{}')::boolean INTO v_enforced
    FROM security.platform_params p
    WHERE p.key = 'storage_quota_enforced';

    -- FAIL OPEN: absent param, malformed param, or an explicit false all mean "do not block".
    IF COALESCE(v_enforced, false) IS NOT TRUE THEN
        RETURN NEW;
    END IF;

    v_owner_id := COALESCE(NEW.owner_entity_id, NEW.owner_user_id);
    v_subject_type := CASE NEW.owner_type
        WHEN 'user' THEN 'user'
        WHEN 'team' THEN 'team'
        WHEN 'business' THEN 'business'
        WHEN 'enterprise' THEN 'enterprise'
    END;

    v_limit_mib := finance.fn_effective_limit (
        v_subject_type, v_owner_id, 'storage_megabytes'::finance.entitlement_key
    );

    -- NULL = UNLIMITED (the fn_effective_limit convention). 0 = the plan does not grant storage at
    -- all, which is a real refusal and is allowed to fall through to the comparison below.
    IF v_limit_mib IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT u.bytes_used INTO v_used
    FROM files.storage_usage u
    WHERE u.owner_type = NEW.owner_type AND u.owner_id = v_owner_id;
    v_used := COALESCE(v_used, 0);

    -- On UPDATE only the DELTA is new capacity, because the old size is already in the rollup; on
    -- INSERT the whole file is — and so it is for a row the rollup had released.
    IF TG_OP = 'UPDATE'
       AND OLD.status NOT IN ('quarantined'::files.file_status, 'error'::files.file_status) THEN
        v_projected := v_used + (NEW.size_bytes - COALESCE(OLD.size_bytes, 0));
    ELSE
        v_projected := v_used + NEW.size_bytes;
    END IF;

    IF v_projected > (v_limit_mib::bigint * 1048576) THEN
        RAISE EXCEPTION
            'Storage quota exceeded: % MiB used of % MiB allowed.',
            (v_projected / 1048576), v_limit_mib
            USING ERRCODE = 'check_violation',
                  HINT = 'Free space or upgrade the plan holding this storage_megabytes entitlement.';
    END IF;

    RETURN NEW;
END;
$$;
-- #endregion

-- #region 4b. files.fn_resolve_share — the ONLY way in from a slug
-- Resolves a share slug to its target, or returns nothing.
--
-- ⚠️ THIS EXISTS INSTEAD OF AN `anon SELECT` POLICY ON files.share_links, and the reason is not
-- stylistic. RLS filters ROWS; it cannot require that the caller already knew the slug. A policy of
-- `USING (revoked_at IS NULL AND ...)` plus an anon table grant would let any visitor run
-- `SELECT slug FROM files.share_links` and harvest every live share credential on the platform.
-- The slug IS the credential, so it must be an INPUT, never an output of an unfiltered read.
--
-- Same discipline as integrations.connection_secrets: the table keeps RLS on with no visitor
-- policy and no visitor grant, and the one sanctioned operation is exposed as a definer function.
-- The revoked / expired / exhausted predicate lives HERE, in one place, so a route that forgets to
-- check cannot resurrect a revoked link.
--
-- Returns READ metadata only — never the bytes, never a signed URL. Minting a download URL stays a
-- server decision so the download can be counted and audited (files.download_events).
CREATE OR REPLACE FUNCTION files.fn_resolve_share (p_slug text)
RETURNS TABLE (
    share_id uuid,
    item_id uuid,
    folder_id uuid,
    visibility files.file_visibility,
    expires_at timestamptz,
    downloads_remaining integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT
        s.id,
        s.item_id,
        s.folder_id,
        s.visibility,
        s.expires_at,
        CASE WHEN s.download_limit IS NULL
             THEN NULL::integer
             ELSE GREATEST(s.download_limit - s.download_count, 0)
        END
    FROM files.share_links s
    WHERE s.slug = p_slug
      AND s.revoked_at IS NULL
      AND (s.expires_at IS NULL OR s.expires_at > now())
      AND (s.download_limit IS NULL OR s.download_count < s.download_limit)
      -- A share of a soft-deleted asset resolves to nothing: the link outliving its target would
      -- otherwise present as a broken download rather than an honest 404. Nor does a link open a file
      -- on Only you or Specific people (Decision #570): lowering the tier revokes its links (region
      -- 7f), and one minted on a file already below Anyone with the link never opened it.
      AND (
          s.item_id IS NULL
          OR EXISTS (
              SELECT 1 FROM files.items i
              WHERE i.id = s.item_id
                AND i.deleted_at IS NULL
                AND i.visibility IN ('link'::files.file_visibility, 'public'::files.file_visibility)
          )
      );
$$;
-- #endregion

-- #region 5. files.fn_mint_share_slug — the opaque share token
-- Server-minted, >= 128 bits of entropy, URL-safe. The slug IS the credential for a `link`-
-- visibility asset, so it is never derived from the item id, the filename or a counter — anything
-- guessable would make revocation meaningless.
--
-- ⚠️ DEVIATION (flagged, deliberate): the brief specified `gen_random_bytes(16)`, which lives in
-- pgcrypto. pgcrypto's home schema is NOT stable across environments — a from-scratch
-- `CREATE EXTENSION pgcrypto` puts it in `public`, hosted Supabase puts it in `extensions` — so no
-- single qualified reference works under `SET search_path = ''`, and relaxing the search_path to
-- guess at both would weaken every other function in this file by example. `gen_random_uuid()` is a
-- pg_catalog builtin backed by the same CSPRNG; two of them yield 244 bits of entropy, of which 24
-- bytes (192 bits) are taken. Strictly MORE entropy than the brief asked for, and portable.
CREATE OR REPLACE FUNCTION files.fn_mint_share_slug ()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SET search_path = ''
AS $$
DECLARE
    v_raw bytea;
BEGIN
    v_raw := pg_catalog.decode (
        pg_catalog.replace (pg_catalog.gen_random_uuid ()::text, '-', '')
        || pg_catalog.replace (pg_catalog.gen_random_uuid ()::text, '-', ''),
        'hex'
    );

    -- base64 -> base64url: '+/' become '-_', the '=' padding is dropped, and any wrap newline
    -- encode() may insert is stripped (it wraps at 76 chars; 24 bytes is 32, but never rely on it).
    RETURN pg_catalog.rtrim (
        pg_catalog.translate (
            pg_catalog.replace (
                pg_catalog.encode (pg_catalog.substring (v_raw, 1, 24), 'base64'),
                E'\n', ''
            ),
            '+/', '-_'
        ),
        '='
    );
END;
$$;
-- #endregion

-- #region 6a. files.fn_is_suggestive / files.fn_withholds_suggestive — the suggestive mark (#686)
-- The owner's rule (2026-12-03): explicit or suggestive content is never shown to anyone under 18.
-- Explicit pictures never publish (the publication gate refuses them); a suggestive one (lingerie,
-- swimwear: NudeNet's covered labels at the suggestive tier) publishes MARKED, and these two decide who
-- is shown it.
--
-- fn_is_suggestive: whether a picture carries the mark, on a verdict about itself or about the library
-- original it was cut from (`derived_from_id`: an avatar, a showcase slot, a listing picture, a group
-- photo, a Public copy are all cut from one), so everything cut from a marked original is marked. A
-- fact about the picture, the same for every viewer. Service role and the definer reads only: it
-- answers for any id, a private one included.
CREATE OR REPLACE FUNCTION files.fn_is_suggestive (p_item_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM files.publication_screenings s
         WHERE s.suggestive
           AND s.item_id IN (
               p_item_id,
               (SELECT i.derived_from_id FROM files.items i WHERE i.id = p_item_id)
           )
    );
$$;

-- fn_withholds_suggestive: whether the CALLER is withheld marked pictures: signed in and not provably
-- 18 by their stored date of birth (org.fn_is_minor, which fails closed for an identity with no date
-- of birth). Never a request flag or a token claim: the date of birth is read on every call. A
-- signed-out caller and the service role are no person (fn_is_minor(NULL) is false), so a guest is
-- shown what any adult is (#686 flag (a)). One boolean about the caller alone, so `authenticated` may
-- ask it: the shared reads (the explore catalogue, read once for every visitor) ask it per request to
-- run their viewer pass.
CREATE OR REPLACE FUNCTION files.fn_withholds_suggestive ()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT org.fn_is_minor (auth.uid ());
$$;

-- fn_public_suggestive: the mark on a picture that is already PUBLIC and live; false for anything
-- else, so it tells nobody anything about a private file. A view that projects raw bucket/path
-- columns for every reader (org.profiles_index) calls it as that reader, anon included, so a read
-- shared across viewers can drop a marked picture for a viewer under 18.
CREATE OR REPLACE FUNCTION files.fn_public_suggestive (p_item_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM files.items i
         WHERE i.id = p_item_id
           AND i.visibility = 'public'::files.file_visibility
           AND i.deleted_at IS NULL
    ) AND files.fn_is_suggestive (p_item_id);
$$;

-- fn_withheld_from_caller: a public picture the mark keeps from THIS caller (marked, and the caller is
-- withheld marked pictures). Such a view joins a picture only when this is false, so a read under the
-- viewer's own session never projects a withheld picture's bucket or path at all.
CREATE OR REPLACE FUNCTION files.fn_withheld_from_caller (p_item_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT files.fn_public_suggestive (p_item_id) AND files.fn_withholds_suggestive ();
$$;
-- #endregion

-- #region 6. files.fn_public_media_ref — one stored image, as a public reference with its tiers
-- The projection every public surface reads an image through: where the original lives, what is
-- known about it before it loads (dimensions, BlurHash, average colour) and the WebP tiers the
-- media pipeline wrote beside it (files.item_variants). NULL for anything that is not PUBLIC, not
-- live, not stored by us, or not yet through the pipeline — so a caller renders the honest absence
-- (an initials avatar, no slide) rather than a URL a visitor cannot load.
--
-- Storage REFS, never URLs: the URL is a deployment fact (the public storage host) and is built
-- once, in packages/backend/core/storage-url.ts.
--
-- SECURITY DEFINER because the caller may be anonymous and the item row is not theirs to read; the
-- visibility test above is what makes that safe — nothing it returns is not already world-readable.
--
-- A picture with the suggestive mark (files.fn_is_suggestive, Decision #686) is NULL for a caller under
-- 18 (files.fn_withholds_suggestive), the same honest absence, so every read that runs under the
-- viewer's own session withholds it with no change of its own. Any other caller is told the mark
-- (`suggestive: true`, present only when marked), so a read shared across viewers or run as the
-- service role can drop it for a viewer under 18 in its own viewer pass.
CREATE OR REPLACE FUNCTION files.fn_public_media_ref (p_item_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_item files.items%ROWTYPE;
    v_media jsonb;
    v_suggestive boolean;
BEGIN
    IF p_item_id IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT * INTO v_item FROM files.items i WHERE i.id = p_item_id;
    IF NOT FOUND
       OR v_item.deleted_at IS NOT NULL
       OR v_item.visibility <> 'public'::files.file_visibility
       OR v_item.source <> 'supabase'::files.file_source
       OR v_item.status <> 'uploaded'::files.file_status THEN
        RETURN NULL;
    END IF;
    v_suggestive := files.fn_is_suggestive (v_item.id);
    IF v_suggestive AND files.fn_withholds_suggestive () THEN
        RETURN NULL;
    END IF;

    v_media := v_item.metadata -> 'media';
    RETURN CASE WHEN v_suggestive THEN '{"suggestive": true}'::jsonb ELSE '{}'::jsonb END
        || jsonb_build_object(
        'id', v_item.id,
        'bucket', v_item.bucket_id,
        'path', v_item.storage_path,
        'mime', v_item.mime_type,
        'purpose', v_item.purpose,
        -- Numbers are read defensively: metadata is a client-extracted document on older rows, and
        -- one malformed value must cost that field, not the whole profile read.
        'width', CASE WHEN (v_media ->> 'width') ~ '^[0-9]{1,6}$' THEN (v_media ->> 'width')::integer END,
        'height', CASE WHEN (v_media ->> 'height') ~ '^[0-9]{1,6}$' THEN (v_media ->> 'height')::integer END,
        'duration_ms', CASE WHEN (v_media ->> 'durationMs') ~ '^[0-9]{1,10}$' THEN (v_media ->> 'durationMs')::bigint END,
        'blurhash', v_media ->> 'blurhash',
        'color', v_media -> 'colors' ->> 'average',
        'variants', COALESCE((
            SELECT jsonb_object_agg(
                v.tier::text,
                jsonb_build_object(
                    'bucket', v.bucket_id,
                    'path', v.storage_path,
                    'width', v.width,
                    'height', v.height,
                    'mime', v.mime_type
                )
            )
            FROM files.item_variants v
            WHERE v.item_id = v_item.id
        ), '{}'::jsonb)
    );
END;
$$;

-- The batch door onto fn_public_media_ref, for readers that hold file ids rather than a profile
-- (a roster, a message list). Capped at 500 ids per call; ids that resolve to nothing public come
-- back with a NULL ref so a caller can tell "asked and absent" from "never asked".
CREATE OR REPLACE FUNCTION files.get_public_media (p_ids uuid[])
RETURNS TABLE (id uuid, ref jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN QUERY
    SELECT x.item_id, files.fn_public_media_ref (x.item_id)
    FROM (
        SELECT DISTINCT u.item_id
        FROM unnest(p_ids[1:500]) AS u (item_id)
        WHERE u.item_id IS NOT NULL
    ) x;
END;
$$;
-- #endregion

-- #region 7. files.fn_guard_pipeline_columns — only the server may claim "processed"
-- BEFORE INSERT OR UPDATE on files.items.
--
-- The row-level policies let an owner write their own rows, and a row-level policy cannot tell a
-- rename from a forgery: without this, an owner could INSERT a row that says `status = 'uploaded'`,
-- `bucket_id = 'avatars'`, `purpose = 'avatar'` for an object that never went through the quarantine
-- scan, and every reader that trusts "uploaded" would serve it. So the columns that describe the
-- BYTES and their processing belong to the server: the upload pipeline (service role) and the
-- definer functions (whose current_user is their owner) pass; the two roles PostgREST runs a
-- client's request as do not.
--
-- The same holds for what the server ATTESTS about a row (Decision #313): a link's target and safety
-- verdict (re-pointing a scanned link, or calling one `safe`, would launder a URL past the scan), the
-- share slug and download count, and a mounted row's provenance. A mount's connection and external
-- ids are what a sync job will act on with a stored credential, so a client able to set them could
-- aim that job at someone else's connection; a client therefore never inserts a mounted row at all —
-- mounting is the connector service's act.
--
-- What a client may still do, deliberately: DECLARE an upload (a `pending_upload` row in
-- `quarantine`), attach a link (no bytes), and edit the presentational columns the hub edits — the
-- name, folder, visibility, star, archive flag and soft-delete stamp. Decision #314 narrows each:
--   * A link is inserted `pending`, with no scan time, favicon, title or description. Those are what
--     the scan concluded and read from the page, so the scan's service-role write fills them; a
--     client that could insert `safe` would launder a URL past the scan. A non-link row carries no
--     link facet at all.
--   * A file is filed only into a live folder of its own library (files.fn_folder_in_library).
--   * An archived entity's library is read-only: no row is written into or out of it
--     (files.fn_library_archived, closing #306 (h)).
--   * A mounted row mirrors its provider: its name, folder, visibility and library are the connector
--     service's to change; its owner keeps the shelf marks (star, archive) and the soft-delete stamp.
--   * What the pipeline derived from the bytes (`original_name`, `category`, `hash_sampled`) and what
--     the scan read from a page (`link_title`, `link_description`) are fixed once written.
CREATE OR REPLACE FUNCTION files.fn_guard_pipeline_columns ()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_refiled boolean;
BEGIN
    IF current_user NOT IN ('authenticated', 'anon') THEN
        RETURN NEW;
    END IF;

    IF files.fn_library_archived (NEW.owner_type, NEW.owner_entity_id) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'files: an archived library is read-only';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF files.fn_library_archived (OLD.owner_type, OLD.owner_entity_id) THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: an archived library is read-only';
        END IF;
    END IF;

    IF NEW.folder_id IS NOT NULL THEN
        IF TG_OP = 'INSERT' THEN
            v_refiled := true;
        ELSE
            v_refiled := NEW.folder_id IS DISTINCT FROM OLD.folder_id
                OR NEW.owner_type IS DISTINCT FROM OLD.owner_type
                OR NEW.owner_entity_id IS DISTINCT FROM OLD.owner_entity_id;
        END IF;
        IF v_refiled
           AND NOT files.fn_folder_in_library (
               NEW.folder_id, NEW.owner_type, NEW.owner_entity_id, NEW.owner_user_id
           ) THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: a file is filed only into a live native folder of its own library';
        END IF;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.purpose <> 'library'::files.asset_purpose OR NEW.derived_from_id IS NOT NULL THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: renditions are written by the media pipeline only';
        END IF;
        IF NEW.source = 'supabase'::files.file_source
           AND (NEW.status <> 'pending_upload'::files.file_status OR NEW.bucket_id <> 'quarantine') THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: an upload starts pending in quarantine; only the upload pipeline promotes it';
        END IF;
        -- `target_*` name where a promotion writes. Only the /contact pipeline declares one, `contact`,
        -- which it alone finishes; any other target would aim a service-role write at someone else's object.
        IF NEW.target_path IS NOT NULL
           OR (NEW.target_bucket IS NOT NULL AND NEW.target_bucket <> 'contact') THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: an upload''s destination is the pipeline''s to choose';
        END IF;
        IF NEW.source NOT IN ('supabase'::files.file_source, 'link'::files.file_source)
           OR NEW.source_connection_id IS NOT NULL
           OR NEW.external_file_id IS NOT NULL THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: a mounted asset is written by the connector service only';
        END IF;
        -- A link stores no object, so its synthesised address is fixed (SEC G9): `link` / its own id,
        -- exactly what attachLink writes. Any other address would let a forged link row claim a
        -- `project` path and surface in that project's file listing through fn_can_read.
        IF NEW.source = 'link'::files.file_source
           AND (NEW.bucket_id IS DISTINCT FROM 'link' OR NEW.storage_path IS DISTINCT FROM NEW.id::text) THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: a link is stored at bucket link under its own id';
        END IF;
        IF NEW.source = 'link'::files.file_source
           AND (NEW.link_scan_status IS DISTINCT FROM 'pending'::files.link_scan_status
                OR num_nonnulls (
                    NEW.link_scanned_at, NEW.link_favicon_url, NEW.link_image_url, NEW.link_title,
                    NEW.link_description
                ) > 0) THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: a link starts pending; only the link scan writes its verdict and what it read';
        END IF;
        IF NEW.source <> 'link'::files.file_source
           AND num_nonnulls (
               NEW.link_url, NEW.link_domain, NEW.link_title, NEW.link_description,
               NEW.link_favicon_url, NEW.link_image_url, NEW.link_scan_status, NEW.link_scanned_at
           ) > 0 THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: only a link carries a link facet';
        END IF;
        IF NEW.purged_at IS NOT NULL THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: only the purge stamps purged_at';
        END IF;
        RETURN NEW;
    END IF;

    -- The purge's stamp (PROJECTS FL1) is files.claim_purge's alone, set or cleared.
    IF NEW.purged_at IS DISTINCT FROM OLD.purged_at THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'files: only the purge stamps purged_at';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.bucket_id IS DISTINCT FROM OLD.bucket_id
       OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
       OR NEW.target_bucket IS DISTINCT FROM OLD.target_bucket
       OR NEW.target_path IS DISTINCT FROM OLD.target_path
       OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
       OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
       OR NEW.metadata IS DISTINCT FROM OLD.metadata
       OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
       OR NEW.hash_algo IS DISTINCT FROM OLD.hash_algo
       OR NEW.hash_sampled IS DISTINCT FROM OLD.hash_sampled
       OR NEW.original_name IS DISTINCT FROM OLD.original_name
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.source IS DISTINCT FROM OLD.source
       OR NEW.purpose IS DISTINCT FROM OLD.purpose
       OR NEW.derived_from_id IS DISTINCT FROM OLD.derived_from_id THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'files: an asset''s bytes and processing state are written by the upload pipeline only';
    END IF;

    IF NEW.link_url IS DISTINCT FROM OLD.link_url
       OR NEW.link_domain IS DISTINCT FROM OLD.link_domain
       OR NEW.link_title IS DISTINCT FROM OLD.link_title
       OR NEW.link_description IS DISTINCT FROM OLD.link_description
       OR NEW.link_favicon_url IS DISTINCT FROM OLD.link_favicon_url
       OR NEW.link_image_url IS DISTINCT FROM OLD.link_image_url
       OR NEW.link_scan_status IS DISTINCT FROM OLD.link_scan_status
       OR NEW.link_scanned_at IS DISTINCT FROM OLD.link_scanned_at
       OR NEW.share_slug IS DISTINCT FROM OLD.share_slug
       OR NEW.download_count IS DISTINCT FROM OLD.download_count
       OR NEW.source_connection_id IS DISTINCT FROM OLD.source_connection_id
       OR NEW.external_file_id IS DISTINCT FROM OLD.external_file_id
       OR NEW.external_parent_id IS DISTINCT FROM OLD.external_parent_id
       OR NEW.external_web_url IS DISTINCT FROM OLD.external_web_url
       OR NEW.external_etag IS DISTINCT FROM OLD.external_etag THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'files: a link''s target and verdict, its sharing counters and a mount''s provenance are written by the server only';
    END IF;

    IF NEW.source NOT IN ('supabase'::files.file_source, 'link'::files.file_source)
       AND (NEW.display_name IS DISTINCT FROM OLD.display_name
            OR NEW.folder_id IS DISTINCT FROM OLD.folder_id
            OR NEW.visibility IS DISTINCT FROM OLD.visibility
            OR NEW.owner_type IS DISTINCT FROM OLD.owner_type
            OR NEW.owner_entity_id IS DISTINCT FROM OLD.owner_entity_id) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'files: a mounted asset mirrors its provider; only the connector service changes it';
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region 7b. files.fn_folder_in_library — is this a live folder of that library?
-- The one same-library rule both guards apply (Decision #314): a file's folder and a folder's parent
-- must be live NATIVE folders of the row's OWN library. Library, not creator: in an entity library any
-- member's folder qualifies, while a personal library is its one owner's. Native, because a mounted
-- folder mirrors a provider directory and a client row filed into it would be a local file posing as
-- the provider's. INVOKER, so a client only ever matches a folder its own read policy shows it.
CREATE OR REPLACE FUNCTION files.fn_folder_in_library (
    p_folder_id uuid,
    p_owner_type files.owner_kind,
    p_owner_entity_id uuid,
    p_owner_user_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM files.folders f
        WHERE f.id = p_folder_id
          AND f.deleted_at IS NULL
          AND f.source = 'supabase'::files.file_source
          AND f.owner_type = p_owner_type
          AND f.owner_entity_id IS NOT DISTINCT FROM p_owner_entity_id
          AND (p_owner_type <> 'user'::files.owner_kind OR f.owner_user_id = p_owner_user_id)
    );
$$;
-- #endregion

-- #region 7c. files.fn_guard_folder_columns — the folder tree's provenance and shape
-- BEFORE INSERT OR UPDATE on files.folders (Decision #314).
--
-- The folders policies check WHO writes a row and WHICH library it names, never what it says. Without
-- this a client could insert a folder that claims to be a provider directory (aiming a future sync at
-- someone else's connection), set its own share slug, hang it under another library's folder, loop
-- the tree back on itself, or write a breadcrumb trail that is not its ancestry. So a client writes
-- only native folders, under a live parent of the same library, whose `path` is exactly the parent's
-- path plus the parent's name. A mounted folder mirrors its provider and is the connector service's
-- to change. The service role and definer functions pass, as on files.items.
CREATE OR REPLACE FUNCTION files.fn_guard_folder_columns ()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_reshaped boolean;
    v_parent_path text[];
    v_parent_name text;
BEGIN
    IF current_user NOT IN ('authenticated', 'anon') THEN
        RETURN NEW;
    END IF;

    IF files.fn_library_archived (NEW.owner_type, NEW.owner_entity_id) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'files: an archived library is read-only';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF files.fn_library_archived (OLD.owner_type, OLD.owner_entity_id) THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: an archived library is read-only';
        END IF;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.source <> 'supabase'::files.file_source
           OR num_nonnulls (NEW.source_connection_id, NEW.external_folder_id, NEW.external_parent_id) > 0 THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: a mounted folder is written by the connector service only';
        END IF;
        IF NEW.share_slug IS NOT NULL THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: a share slug is minted by the server only';
        END IF;
        v_reshaped := true;
    ELSE
        IF NEW.source IS DISTINCT FROM OLD.source
           OR NEW.source_connection_id IS DISTINCT FROM OLD.source_connection_id
           OR NEW.external_folder_id IS DISTINCT FROM OLD.external_folder_id
           OR NEW.external_parent_id IS DISTINCT FROM OLD.external_parent_id
           OR NEW.share_slug IS DISTINCT FROM OLD.share_slug THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: a folder''s provenance and share slug are written by the server only';
        END IF;
        IF NEW.source <> 'supabase'::files.file_source
           AND (NEW.name IS DISTINCT FROM OLD.name
                OR NEW.parent_folder_id IS DISTINCT FROM OLD.parent_folder_id
                OR NEW.path IS DISTINCT FROM OLD.path
                OR NEW.color IS DISTINCT FROM OLD.color
                OR NEW.visibility IS DISTINCT FROM OLD.visibility
                OR NEW.owner_type IS DISTINCT FROM OLD.owner_type
                OR NEW.owner_entity_id IS DISTINCT FROM OLD.owner_entity_id) THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: a mounted folder mirrors its provider; only the connector service changes it';
        END IF;
        v_reshaped := NEW.parent_folder_id IS DISTINCT FROM OLD.parent_folder_id
            OR NEW.path IS DISTINCT FROM OLD.path
            OR NEW.owner_type IS DISTINCT FROM OLD.owner_type
            OR NEW.owner_entity_id IS DISTINCT FROM OLD.owner_entity_id;
    END IF;

    IF NOT v_reshaped THEN
        RETURN NEW;
    END IF;

    IF NEW.parent_folder_id IS NULL THEN
        IF NEW.path IS DISTINCT FROM '{}'::text[] THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'files: a folder at the library root has an empty path';
        END IF;
        RETURN NEW;
    END IF;

    IF NOT files.fn_folder_in_library (
        NEW.parent_folder_id, NEW.owner_type, NEW.owner_entity_id, NEW.owner_user_id
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'files: a folder sits only inside a live native folder of its own library';
    END IF;

    IF TG_OP = 'UPDATE' AND EXISTS (
        WITH RECURSIVE up (id) AS (
            SELECT NEW.parent_folder_id
            UNION
            SELECT f.parent_folder_id
            FROM files.folders f
            JOIN up ON f.id = up.id
            WHERE f.parent_folder_id IS NOT NULL
        )
        SELECT 1 FROM up WHERE up.id = NEW.id
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'files: a folder cannot be moved inside itself';
    END IF;

    SELECT f.path, f.name INTO v_parent_path, v_parent_name
    FROM files.folders f
    WHERE f.id = NEW.parent_folder_id;
    IF NEW.path IS DISTINCT FROM v_parent_path || v_parent_name THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'files: a folder''s path is its parent''s path and name';
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region 7d. files.fn_library_archived — is this an archived entity's library?
-- Both guards refuse a client's every write into or out of an archived team, business or enterprise
-- library (Decision #314, closing #306 (h)): its rows stay readable and nothing new lands in it. DEFINER
-- because `org.business_profiles` has no member read policy, and gated on the caller's ACTIVE
-- membership so it answers nothing about an entity they are not part of — a non-member is refused by
-- files.fn_owns_library regardless.
CREATE OR REPLACE FUNCTION files.fn_library_archived (
    p_owner_type files.owner_kind,
    p_owner_entity_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE p_owner_type
        WHEN 'team'::files.owner_kind THEN EXISTS (
            SELECT 1 FROM org.teams t
            WHERE t.id = p_owner_entity_id AND t.status = 'archived' AND org.is_active_team_member (t.id)
        )
        WHEN 'business'::files.owner_kind THEN EXISTS (
            SELECT 1 FROM org.business_profiles b
            WHERE b.id = p_owner_entity_id AND b.status = 'archived' AND org.is_active_business_member (b.id)
        )
        WHEN 'enterprise'::files.owner_kind THEN EXISTS (
            SELECT 1 FROM org.enterprises e
            WHERE e.id = p_owner_entity_id
              AND e.status = 'archived'::org.enterprise_status
              AND org.is_enterprise_member (e.id)
        )
        ELSE false
    END;
$$;
-- #endregion

-- #region 7e. files.fn_guard_hard_delete — a client never hard-deletes a file or a folder
-- BEFORE DELETE on files.items and files.folders (Decision #314).
--
-- Nothing in this schema is hard-deleted by the app (root CLAUDE.md §5): a delete stamps `deleted_at`,
-- so a restore, an audit and the quota rollup stay coherent. The owner-only DELETE policies in 00002011
-- would still let a direct PostgREST call erase a row outright — including a row of an archived
-- library or a mounted row, both of which the guards above hold read-only. So a client's hard delete
-- is refused here; the service role and definer functions pass. No app path issues one.
CREATE OR REPLACE FUNCTION files.fn_guard_hard_delete ()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('authenticated', 'anon') THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'files: nothing is hard-deleted; a delete sets deleted_at';
    END IF;
    RETURN OLD;
END;
$$;
-- #endregion

-- #region 7f. files.fn_revoke_links_on_tier_drop — a share link does not outlive its tier
-- AFTER UPDATE OF visibility on files.items (00001880; Decision #570, re-ruling #402 (k)).
--
-- When a file goes to Only you or Specific people, every live share link to it is revoked in the same
-- transaction, whichever write lowered it (the Access tab's files.set_item_access or the hub's
-- visibility change). A revoked link stays dead if the file is raised again: the owner makes a new one.
-- The service asks the owner first, naming how many links will stop working (409 `links_would_stop`).
-- SECURITY DEFINER so the revoke reaches every link to the file, whoever minted it.
CREATE OR REPLACE FUNCTION files.fn_revoke_links_on_tier_drop ()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE files.share_links s
       SET revoked_at = pg_catalog.now ()
     WHERE s.item_id = NEW.id
       AND s.revoked_at IS NULL;
    RETURN NULL;
END;
$$;
-- #endregion

-- #region 8. files.fn_owns_library — may the caller file things into this library?
-- The WRITE-side twin of fn_can_read's ownership arms, for the items/folders INSERT and UPDATE
-- policies. Those policies long checked only `owner_user_id = auth.uid()` — who CREATED the row — and
-- never whether the creator belonged to the library they filed it into, so any signed-in user could
-- plant a link ("Invoice.pdf" → anywhere) or a folder into another team's library and every member of
-- that team would see it as their own team's file. Verified by execution before this was written.
--
-- A personal row names no entity; an entity row needs ACTIVE membership of the entity it names. The
-- membership helpers are definer functions the policies already call, so this stays INVOKER.
CREATE OR REPLACE FUNCTION files.fn_owns_library (
    p_owner_type files.owner_kind,
    p_owner_entity_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT CASE p_owner_type
        WHEN 'user'::files.owner_kind THEN p_owner_entity_id IS NULL
        WHEN 'team'::files.owner_kind THEN
            p_owner_entity_id IS NOT NULL AND org.is_active_team_member (p_owner_entity_id)
        WHEN 'business'::files.owner_kind THEN
            p_owner_entity_id IS NOT NULL AND org.is_active_business_member (p_owner_entity_id)
        WHEN 'enterprise'::files.owner_kind THEN
            p_owner_entity_id IS NOT NULL AND org.is_enterprise_member (p_owner_entity_id)
        ELSE false
    END;
$$;
-- #endregion

-- #region 8b. files.fn_manages_library — does the caller govern this library's mounts?
-- Decision #568 ruling 2 (the owner, 2026-12-11): a connected drive's file in a team, business or
-- enterprise library may be taken out of it by the person who added it or by whoever governs that
-- library, its active owners and admins (files.fn_entity_admin, Decision #402), and by nobody while
-- the library is archived. Otherwise a mount outlives the person who added it once they leave or
-- disconnect their drive. The hub asks this once per page to offer "Remove from Library" on other
-- members' mounts; files.unmount_items asks it again per row. It answers only about the caller, so it
-- discloses nothing. A personal library: false (its mounts are its owner's own). DEFINER because
-- files.fn_entity_admin is internal.
CREATE OR REPLACE FUNCTION files.fn_manages_library (
    p_owner_type files.owner_kind,
    p_owner_entity_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_owner_type <> 'user'::files.owner_kind
       AND p_owner_entity_id IS NOT NULL
       AND files.fn_entity_admin (p_owner_type, p_owner_entity_id)
       AND NOT files.fn_library_archived (p_owner_type, p_owner_entity_id);
$$;
-- #endregion

-- #region 8c. files.unmount_items — take connected-drive files out of their library
-- Decision #568 (c) and ruling 2. Stamps `deleted_at` on each named row that is a mount (a connector
-- source, never `supabase` or `link`), still live, in a library that is not archived, when the caller
-- either added it and still belongs to that library (files.fn_owns_library) or governs it
-- (files.fn_manages_library). Every other id is skipped, never refused, so one call can carry a
-- mixed selection. Nothing reaches the provider: the row keeps its provider references, its bytes were
-- never metered (usage counts `source = 'supabase'` only) and files.claim_purge never claims it, so
-- adding the file again revives the same row. Returns the ids it stamped.
--
-- DEFINER because the UPDATE policy limits a write to the row's owner and an admin is not one; the
-- conditions above are the whole of what it may do. Refusals: 42501 signed out, 22023 over 1,000 ids.
CREATE OR REPLACE FUNCTION files.unmount_items (p_ids uuid[])
RETURNS SETOF uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'files: sign in to remove a file';
    END IF;
    IF pg_catalog.cardinality (p_ids) > 1000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'files: at most 1,000 files at once';
    END IF;
    RETURN QUERY
    UPDATE files.items i
       SET deleted_at = pg_catalog.now ()
     WHERE i.id = ANY (p_ids)
       AND i.deleted_at IS NULL
       AND i.source NOT IN ('supabase'::files.file_source, 'link'::files.file_source)
       AND NOT files.fn_library_archived (i.owner_type, i.owner_entity_id)
       AND (
            (i.owner_user_id = v_uid AND files.fn_owns_library (i.owner_type, i.owner_entity_id))
         OR files.fn_manages_library (i.owner_type, i.owner_entity_id)
       )
    RETURNING i.id;
END;
$$;
-- #endregion

-- #region 9. files.get_storage_quota — one principal's allowance, for the principal only
-- Everything the storage meter shows, in one round trip: the effective limit (plan × standing ×
-- grants, through finance.fn_effective_limit — so the ladder lives in one place), the bytes the
-- usage rollup measured, the plan it came from, whether a grant raised it, and whether the cap is
-- enforced at all.
--
-- A definer because the resolver and the plan tables are not the caller's to read — and therefore it
-- authorises first: the caller must BE the user, or an active member of the entity, whose allowance
-- they ask for. An allowance is a fact about someone's subscription and not public.
--
-- `limit_mib` NULL means unlimited (the fn_effective_limit convention). Refusals: 42501.
CREATE OR REPLACE FUNCTION files.get_storage_quota (
    p_owner_type files.owner_kind,
    p_owner_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
    v_subject text := p_owner_type::text;
    v_plan uuid;
    v_code text;
    v_limit integer;
    v_used bigint;
    v_count integer;
    v_grant boolean;
    v_enforced boolean;
BEGIN
    IF v_uid IS NULL OR p_owner_id IS NULL THEN
        RAISE EXCEPTION 'Sign in to read a storage allowance' USING ERRCODE = '42501';
    END IF;
    IF NOT (
        (p_owner_type = 'user'::files.owner_kind AND p_owner_id = v_uid)
        OR (p_owner_type = 'team'::files.owner_kind AND org.is_active_team_member (p_owner_id))
        OR (p_owner_type = 'business'::files.owner_kind AND org.is_active_business_member (p_owner_id))
        OR (p_owner_type = 'enterprise'::files.owner_kind AND org.is_enterprise_member (p_owner_id))
    ) THEN
        RAISE EXCEPTION 'That allowance isn''t yours to read' USING ERRCODE = '42501';
    END IF;

    v_plan := finance.fn_active_plan (v_subject, p_owner_id);
    SELECT p.code INTO v_code FROM finance.plans p WHERE p.id = v_plan;
    v_limit := finance.fn_effective_limit (v_subject, p_owner_id, 'storage_megabytes'::finance.entitlement_key);

    SELECT EXISTS (
        SELECT 1 FROM finance.entitlement_grants g
        WHERE g.subject_type = v_subject
          AND g.subject_id = p_owner_id
          AND g.entitlement_key = 'storage_megabytes'::finance.entitlement_key
          AND g.starts_at <= now ()
          AND (g.expires_at IS NULL OR g.expires_at > now ())
    ) INTO v_grant;

    SELECT u.bytes_used, u.item_count INTO v_used, v_count
    FROM files.storage_usage u
    WHERE u.owner_type = p_owner_type AND u.owner_id = p_owner_id;

    SELECT (p.value #>> '{}')::boolean INTO v_enforced
    FROM security.platform_params p
    WHERE p.key = 'storage_quota_enforced';

    RETURN jsonb_build_object(
        'limit_mib', v_limit,
        'used_bytes', COALESCE(v_used, 0),
        'item_count', COALESCE(v_count, 0),
        'plan_code', v_code,
        'from_grant', COALESCE(v_grant, false),
        'enforced', COALESCE(v_enforced, false)
    );
END;
$$;
-- #endregion

-- #region 10. files.fn_record_download — the download ledger's only writer
-- Appends one download and bumps the counters it moves, in ONE transaction. For a share download the
-- link's own count is bumped FIRST and only while the link is still live and under its limit — a
-- single guarded UPDATE, so a link with one download left cannot serve two to concurrent requests —
-- and the link must actually reach the file (the file itself, or a folder the file sits in).
--
-- Service role only: the server calls this after it has decided the caller may read the file, and
-- `p_actor` is the identity the SESSION evidenced. "This was downloaded" is a server observation, never
-- a claim a browser makes (the table carries no client INSERT policy for the same reason).
--
-- Only a SETTLED file (`status = 'uploaded'`; a link is written so too) can be downloaded: a pending,
-- refused or failed upload has no bytes, and recording a download of one would write a false ledger
-- line and spend a share link's allowance on nothing.
-- Refusals: PS404 the link is not live or does not reach the file · PB404 no such file.
CREATE OR REPLACE FUNCTION files.fn_record_download (
    p_item_id uuid,
    p_actor uuid,
    p_device text,
    p_via files.download_via,
    p_share_slug text
)
RETURNS files.download_events
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_event files.download_events;
    v_target uuid;
    v_folder uuid;
BEGIN
    -- Checked before the share's count moves, so a refusal here never costs the link a download.
    IF NOT EXISTS (
        SELECT 1 FROM files.items i
        WHERE i.id = p_item_id AND i.deleted_at IS NULL AND i.status = 'uploaded'::files.file_status
    ) THEN
        RAISE EXCEPTION 'No such file' USING ERRCODE = 'PB404';
    END IF;

    IF p_share_slug IS NOT NULL THEN
        UPDATE files.share_links s
           SET download_count = s.download_count + 1
         WHERE s.slug = p_share_slug
           AND s.revoked_at IS NULL
           AND (s.expires_at IS NULL OR s.expires_at > now ())
           AND (s.download_limit IS NULL OR s.download_count < s.download_limit)
        RETURNING s.item_id, s.folder_id INTO v_target, v_folder;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'That link is no longer available' USING ERRCODE = 'PS404';
        END IF;
        IF NOT (
            v_target = p_item_id
            OR (v_folder IS NOT NULL AND EXISTS (
                SELECT 1 FROM files.items i
                WHERE i.id = p_item_id AND i.folder_id = v_folder AND i.deleted_at IS NULL
            ))
        ) THEN
            RAISE EXCEPTION 'That link does not reach this file' USING ERRCODE = 'PS404';
        END IF;
    END IF;

    UPDATE files.items i
       SET download_count = i.download_count + 1
     WHERE i.id = p_item_id AND i.deleted_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No such file' USING ERRCODE = 'PB404';
    END IF;

    INSERT INTO files.download_events (item_id, actor_user_id, device_fingerprint, via, share_slug)
    VALUES (p_item_id, p_actor, NULLIF (p_device, ''), p_via, p_share_slug)
    RETURNING * INTO v_event;
    RETURN v_event;
END;
$$;
-- #endregion

-- #region 11. files.fn_grantee_card — a grantee as the people who manage a file see it
-- Decision #402. One person, team, business or project, as `{ name, detail, avatar }` (the avatar a
-- public media reference, or NULL). NULL when the grantee no longer exists. Internal: called by the
-- access read and the picker below, which have already decided the caller may know it.
CREATE OR REPLACE FUNCTION files.fn_grantee_card (p_kind files.grantee_kind, p_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE p_kind
        WHEN 'user'::files.grantee_kind THEN (
            SELECT jsonb_build_object (
                'name', COALESCE (NULLIF (btrim (concat_ws (' ', u.first_name, u.last_name)), ''), u.username),
                'detail', '@' || u.username,
                'avatar', files.fn_public_media_ref (u.avatar_file_id)
            )
            FROM org.users_public u
            WHERE u.user_id = p_id
        )
        WHEN 'team'::files.grantee_kind THEN (
            SELECT jsonb_build_object (
                'name', t.name,
                'detail', 'Team',
                'avatar', files.fn_public_media_ref (t.avatar_file_id)
            )
            FROM org.teams t
            WHERE t.id = p_id
        )
        WHEN 'business'::files.grantee_kind THEN (
            SELECT jsonb_build_object (
                'name', b.name,
                'detail', 'Business',
                'avatar', files.fn_public_media_ref (b.logo_file_id)
            )
            FROM org.business_profiles b
            WHERE b.id = p_id
        )
        WHEN 'project'::files.grantee_kind THEN (
            SELECT jsonb_build_object ('name', p.title, 'detail', 'Project', 'avatar', NULL)
            FROM projects.projects p
            WHERE p.id = p_id
        )
    END;
$$;
-- #endregion

-- #region 12. files.get_item_access — who may open one file, for the inspector's Access tab
-- Decision #402. Anyone who can read the file learns its tier, the library it sits in and their own
-- standing (`owner`, `editor` or `viewer`). Only the owner and the editors are told who it is granted
-- to and who owns it (so their picker never offers the owner), and only the owner how many messages
-- carry it as a link share (#401): being able to open a file is not the same right as knowing who else
-- can.
--
-- `PF404` for a file the caller cannot read (or that is gone), the same answer as one that does not
-- exist. The service adds the owner's live share link, whose terms are read in TypeScript.
CREATE OR REPLACE FUNCTION files.get_item_access (p_item_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
    v_item files.items%ROWTYPE;
    v_standing text := 'viewer';
    v_container jsonb;
    v_anchor text;
    v_grants jsonb := '[]'::jsonb;
    v_shares integer;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to see who has access' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_item FROM files.items i WHERE i.id = p_item_id AND i.deleted_at IS NULL;
    IF NOT FOUND OR NOT files.fn_can_read (p_item_id) THEN
        RAISE EXCEPTION 'No such file' USING ERRCODE = 'PF404';
    END IF;

    IF v_item.owner_user_id = v_uid THEN
        v_standing := 'owner';
    ELSIF v_item.visibility <> 'private'::files.file_visibility
          AND files.fn_item_grant_role (p_item_id) = 'editor'::files.grant_role THEN
        v_standing := 'editor';
    END IF;

    IF v_item.owner_type <> 'user'::files.owner_kind THEN
        v_container := jsonb_build_object (
            'kind', 'entity',
            'entityKind', v_item.owner_type,
            'entityId', v_item.owner_entity_id,
            'name', COALESCE (
                CASE v_item.owner_type
                    WHEN 'team'::files.owner_kind THEN
                        (SELECT t.name FROM org.teams t WHERE t.id = v_item.owner_entity_id)
                    WHEN 'business'::files.owner_kind THEN
                        (SELECT b.name FROM org.business_profiles b WHERE b.id = v_item.owner_entity_id)
                    ELSE (
                        SELECT COALESCE (e.trading_name, e.legal_name)
                        FROM org.enterprises e
                        WHERE e.id = v_item.owner_entity_id
                    )
                END,
                'This workspace'
            ),
            'memberAccess', v_item.member_access
        );
    ELSIF v_item.bucket_id = 'project' AND v_item.source = 'supabase'::files.file_source THEN
        v_anchor := split_part (v_item.storage_path, '/', 1);
        IF v_anchor ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            v_container := jsonb_build_object (
                'kind', 'project',
                'projectId', v_anchor::uuid,
                'name', COALESCE (
                    (SELECT p.title FROM projects.projects p WHERE p.id = v_anchor::uuid),
                    'This project'
                )
            );
        END IF;
    END IF;

    IF v_standing IN ('owner', 'editor') THEN
        SELECT COALESCE (
            jsonb_agg (
                jsonb_build_object (
                    'kind', g.grantee_kind,
                    'id', g.grantee_id,
                    'role', g.role,
                    'grantedAt', g.created_at,
                    'name', COALESCE (c.card ->> 'name', 'No longer on Projective'),
                    'detail', c.card ->> 'detail',
                    'avatar', c.card -> 'avatar'
                )
                ORDER BY g.created_at, g.id
            ),
            '[]'::jsonb
        )
        INTO v_grants
        FROM files.item_grants g
        CROSS JOIN LATERAL (SELECT files.fn_grantee_card (g.grantee_kind, g.grantee_id) AS card) c
        WHERE g.item_id = p_item_id AND g.revoked_at IS NULL;
    END IF;

    IF v_standing = 'owner' THEN
        SELECT count (*)::integer INTO v_shares
        FROM comms.message_attachments ma
        WHERE ma.attachment_id = p_item_id AND ma.mode = 'link'::comms.attachment_mode;
    END IF;

    RETURN jsonb_build_object (
        'itemId', v_item.id,
        'visibility', v_item.visibility,
        'standing', v_standing,
        'container', COALESCE (v_container, jsonb_build_object ('kind', 'personal')),
        'grants', v_grants,
        'ownerId', CASE WHEN v_standing IN ('owner', 'editor') THEN v_item.owner_user_id END,
        'messageShares', v_shares
    );
END;
$$;
-- #endregion

-- #region 13. files.set_item_access — one save of the Access tab
-- Decision #402. Applies a file's tier, its library's member switch and its whole grant list in ONE
-- transaction, so a save lands entirely or not at all. A NULL argument leaves that part as it is;
-- `p_grants` is the complete list the file should hold afterwards, so a live grant missing from it is
-- revoked (a column, never a DELETE) and a revoked one can be granted again.
--
-- Who may do what, decided here because the function writes past RLS:
--   * the tier and the member switch: the owner (owner_user_id), as the items UPDATE policy says;
--   * the grants: the owner, or an editor while the file is not `private`.
-- A NEW grant must name a person who exists and is not the owner, or a team, business or project the
-- CALLER belongs to (or is on): nobody hands a file to a workspace they cannot see into. A grant kept
-- from before is not re-checked, so an editor can keep the owner's grant to a team the editor is not in.
-- An archived entity's library is read-only here as it is through the guard trigger, which a definer
-- write does not fire for.
--
-- A NEW person grant tells that person (`file.shared`, Decision #570) unless the save leaves the file
-- on Only you, where a grant opens nothing. A change of level, a removal, and a team, business or
-- project grant tell nobody; a group's members find the file in Shared with me (region 16). Lowering
-- the tier revokes the file's share links through the trigger in region 7f.
--
-- Errors: 42501 not yours to change; PF404 no such file; 22023 a grant list the rules refuse (the
-- message says which); 22P02 a malformed kind, role or id.
CREATE OR REPLACE FUNCTION files.set_item_access (
    p_item_id uuid,
    p_visibility files.file_visibility DEFAULT NULL,
    p_member_access boolean DEFAULT NULL,
    p_grants jsonb DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
    v_item files.items%ROWTYPE;
    v_owner boolean;
    v_entry jsonb;
    v_kind files.grantee_kind;
    v_id uuid;
    v_role files.grant_role;
    v_key text;
    v_wanted jsonb := '{}'::jsonb;
    v_sharer text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to change who has access' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_item FROM files.items i WHERE i.id = p_item_id AND i.deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND OR NOT files.fn_can_read (p_item_id) THEN
        RAISE EXCEPTION 'No such file' USING ERRCODE = 'PF404';
    END IF;
    IF v_item.source <> 'supabase'::files.file_source THEN
        RAISE EXCEPTION 'Only a file stored on Projective can be shared with people' USING ERRCODE = '22023';
    END IF;
    IF files.fn_library_archived (v_item.owner_type, v_item.owner_entity_id) THEN
        RAISE EXCEPTION 'files: an archived library is read-only' USING ERRCODE = '42501';
    END IF;

    v_owner := v_item.owner_user_id = v_uid;
    IF NOT v_owner AND NOT (
        v_item.visibility <> 'private'::files.file_visibility
        AND files.fn_item_grant_role (p_item_id) = 'editor'::files.grant_role
    ) THEN
        RAISE EXCEPTION 'Only the owner and people who can edit decide who has access'
            USING ERRCODE = '42501';
    END IF;

    IF p_visibility IS NOT NULL AND p_visibility <> v_item.visibility THEN
        IF NOT v_owner THEN
            RAISE EXCEPTION 'Only the owner can change who can see this' USING ERRCODE = '42501';
        END IF;
        UPDATE files.items SET visibility = p_visibility WHERE id = p_item_id;
    END IF;

    IF p_member_access IS NOT NULL AND p_member_access <> v_item.member_access THEN
        IF NOT v_owner THEN
            RAISE EXCEPTION 'Only the owner can change who in the workspace can see this'
                USING ERRCODE = '42501';
        END IF;
        IF v_item.owner_type = 'user'::files.owner_kind THEN
            RAISE EXCEPTION 'A file in your own library has no members to open it to'
                USING ERRCODE = '22023';
        END IF;
        UPDATE files.items SET member_access = p_member_access WHERE id = p_item_id;
    END IF;

    IF p_grants IS NULL THEN
        RETURN;
    END IF;
    IF jsonb_typeof (p_grants) <> 'array' THEN
        RAISE EXCEPTION 'The people list is not valid' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length (p_grants) > 50 THEN
        RAISE EXCEPTION 'A file can be shared with at most 50 people, teams and projects'
            USING ERRCODE = '22023';
    END IF;

    FOR v_entry IN SELECT e.value FROM jsonb_array_elements (p_grants) e LOOP
        v_kind := (v_entry ->> 'kind')::files.grantee_kind;
        v_id := (v_entry ->> 'id')::uuid;
        v_role := COALESCE (v_entry ->> 'role', 'viewer')::files.grant_role;
        IF v_kind IS NULL OR v_id IS NULL THEN
            RAISE EXCEPTION 'The people list is not valid' USING ERRCODE = '22023';
        END IF;
        v_key := v_kind::text || ':' || v_id::text;
        IF v_wanted ? v_key THEN
            RAISE EXCEPTION 'Each person, team or project can be added once' USING ERRCODE = '22023';
        END IF;
        v_wanted := v_wanted || jsonb_build_object (v_key, v_role);

        IF EXISTS (
            SELECT 1
            FROM files.item_grants g
            WHERE g.item_id = p_item_id
              AND g.revoked_at IS NULL
              AND g.grantee_kind = v_kind
              AND g.grantee_id = v_id
        ) THEN
            -- A role the owner sets by hand is theirs: the grant no longer follows an answer (#648).
            UPDATE files.item_grants g
               SET role = v_role, source_table = NULL, source_id = NULL, updated_at = now ()
             WHERE g.item_id = p_item_id
               AND g.revoked_at IS NULL
               AND g.grantee_kind = v_kind
               AND g.grantee_id = v_id
               AND g.role <> v_role;
            CONTINUE;
        END IF;

        IF v_kind = 'user'::files.grantee_kind THEN
            IF v_id = v_item.owner_user_id THEN
                RAISE EXCEPTION 'The owner already has access' USING ERRCODE = '22023';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM org.users_public u WHERE u.user_id = v_id) THEN
                RAISE EXCEPTION 'One of those people is no longer on Projective' USING ERRCODE = '22023';
            END IF;
            -- A block between the sharer and this person, or between the file's owner and them, refuses
            -- a NEW person grant (Decision #749, PJ-78): PB403, the blocker named, the other neutral.
            PERFORM org.fn_refuse_if_blocked (v_uid, v_id, 'share', v_item.owner_user_id);
        ELSIF v_kind = 'team'::files.grantee_kind AND NOT org.is_active_team_member (v_id) THEN
            RAISE EXCEPTION 'You can share a file only with teams you belong to' USING ERRCODE = '22023';
        ELSIF v_kind = 'business'::files.grantee_kind AND NOT org.is_active_business_member (v_id) THEN
            RAISE EXCEPTION 'You can share a file only with businesses you belong to'
                USING ERRCODE = '22023';
        ELSIF v_kind = 'project'::files.grantee_kind AND NOT projects.has_project_access (v_id) THEN
            RAISE EXCEPTION 'You can share a file only with projects you are on' USING ERRCODE = '22023';
        END IF;

        INSERT INTO files.item_grants (item_id, grantee_kind, grantee_id, role, granted_by)
        VALUES (p_item_id, v_kind, v_id, v_role, v_uid);

        IF v_kind = 'user'::files.grantee_kind
           AND COALESCE (p_visibility, v_item.visibility) <> 'private'::files.file_visibility THEN
            IF v_sharer IS NULL THEN
                SELECT COALESCE (
                    NULLIF (pg_catalog.btrim (COALESCE (u.first_name, '') || ' ' || COALESCE (u.last_name, '')), ''),
                    'Someone'
                )
                INTO v_sharer
                FROM org.users_public u
                WHERE u.user_id = v_uid;
            END IF;
            PERFORM comms.fn_notify (
                v_id,
                'file.shared',
                pg_catalog.format ('%s shared a file with you', COALESCE (v_sharer, 'Someone')),
                v_item.display_name,
                'files.items',
                p_item_id,
                pg_catalog.jsonb_build_object ('file_name', v_item.display_name, 'role', v_role),
                v_uid,
                -- The inspector is addressed by the file's slug, never its uuid (Decision #563).
                p_action_url => '/inspect/' || v_item.slug
            );
        END IF;
    END LOOP;

    UPDATE files.item_grants g
       SET revoked_at = now (), revoked_by = v_uid, updated_at = now ()
     WHERE g.item_id = p_item_id
       AND g.revoked_at IS NULL
       AND NOT (v_wanted ? (g.grantee_kind::text || ':' || g.grantee_id::text));
END;
$$;
-- #endregion

-- #region 14. files.list_access_targets — the teams, businesses and projects the caller can grant to
-- Decision #402. The caller's active teams and businesses (not archived) and the projects they are on
-- (not archived), each with its card, narrowed by a case-insensitive substring of the name. People come
-- from the messaging contact search instead, which already ranks them.
--
-- Projects are gathered from every road into one (ownership, participation, a live stage assignment,
-- a cohort seat) and then each is confirmed through projects.has_project_access, the one rule.
CREATE OR REPLACE FUNCTION files.list_access_targets (p_query text DEFAULT NULL, p_limit integer DEFAULT 30)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH args AS (
        SELECT
            lower (NULLIF (btrim (COALESCE (p_query, '')), '')) AS term,
            LEAST (GREATEST (COALESCE (p_limit, 30), 1), 50) AS cap
    ),
    my_teams AS (
        SELECT 'team'::text AS kind, t.id, t.name, 1 AS rank
        FROM org.team_members m
        JOIN org.teams t ON t.id = m.team_id
        WHERE m.user_id = auth.uid () AND m.status = 'active' AND t.status <> 'archived'
    ),
    my_businesses AS (
        SELECT 'business'::text AS kind, b.id, b.name, 2 AS rank
        FROM org.business_members m
        JOIN org.business_profiles b ON b.id = m.business_id
        WHERE m.user_id = auth.uid () AND m.status = 'active' AND b.status <> 'archived'
    ),
    project_roads AS (
        SELECT p.id FROM projects.projects p WHERE p.owner_user_id = auth.uid () OR p.client_user_id = auth.uid ()
        UNION
        SELECT pp.project_id
        FROM projects.project_participants pp
        WHERE (pp.profile_type = 'freelancer' AND pp.profile_id = auth.uid ())
           OR (pp.profile_type = 'business' AND pp.profile_id IN (
                SELECT b.id FROM org.business_profiles b WHERE b.owner_user_id = auth.uid ()
           ))
        UNION
        SELECT ps.project_id
        FROM projects.stage_assignments sa
        JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
        WHERE sa.status NOT IN ('declined', 'cancelled', 'released')
          AND (
              sa.freelancer_profile_id = auth.uid ()
              OR sa.team_id IN (
                  SELECT m.team_id FROM org.team_members m
                  WHERE m.user_id = auth.uid () AND m.status = 'active'
              )
          )
        UNION
        SELECT c.project_id
        FROM projects.cohort_memberships cm
        JOIN projects.cohorts c ON c.id = cm.cohort_id
        WHERE cm.user_id = auth.uid () AND cm.status <> 'cancelled'
    ),
    my_projects AS (
        SELECT 'project'::text AS kind, p.id, p.title AS name, 3 AS rank
        FROM projects.projects p
        JOIN project_roads r ON r.id = p.id
        WHERE p.archived_at IS NULL AND projects.has_project_access (p.id)
    ),
    picked AS (
        SELECT x.*
        FROM (
            SELECT * FROM my_teams
            UNION ALL SELECT * FROM my_businesses
            UNION ALL SELECT * FROM my_projects
        ) x, args a
        WHERE auth.uid () IS NOT NULL
          AND (a.term IS NULL OR strpos (lower (x.name), a.term) > 0)
        ORDER BY x.rank, lower (x.name)
        LIMIT (SELECT cap FROM args)
    )
    SELECT COALESCE (
        jsonb_agg (
            jsonb_build_object (
                'kind', pk.kind,
                'id', pk.id,
                'name', pk.name,
                'detail', files.fn_grantee_card (pk.kind::files.grantee_kind, pk.id) ->> 'detail',
                'avatar', files.fn_grantee_card (pk.kind::files.grantee_kind, pk.id) -> 'avatar'
            )
            ORDER BY pk.rank, lower (pk.name)
        ),
        '[]'::jsonb
    )
    FROM picked pk;
$$;
-- #endregion

-- #region 15. files.fn_storage_object_withheld — is this stored object a file kept from the caller?
-- Decision #402. True when the object is the original or a WebP tier of a file whose owner turned it
-- away from its library's members (`member_access` off) and that files.fn_can_read does not admit the
-- caller to. The `workspace` storage policy (00002017) refuses such an object to a member who would
-- otherwise read every object under the entity's anchor.
--
-- SECURITY DEFINER: the row it looks for is exactly the one the caller's RLS hides, so an invoker
-- lookup would find nothing and wave the object through.
CREATE OR REPLACE FUNCTION files.fn_storage_object_withheld (p_bucket text, p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM files.items i
        WHERE i.bucket_id = p_bucket
          AND i.storage_path = p_name
          AND NOT i.member_access
          AND NOT files.fn_can_read (i.id)
    )
    OR EXISTS (
        SELECT 1
        FROM files.item_variants v
        JOIN files.items i ON i.id = v.item_id
        WHERE v.bucket_id = p_bucket
          AND v.storage_path = p_name
          AND NOT i.member_access
          AND NOT files.fn_can_read (i.id)
    );
$$;
-- #endregion

-- #region 17. files.fn_guard_macros_private — a file with macros is never Public (AV-5)
-- BEFORE INSERT OR UPDATE on files.items (00001880), for EVERY role, the service role included: a
-- macro-bearing Office file (metadata.macros = true, written only by the admission sequence, T&S SN2)
-- is admitted for private and link-only sharing and refused Public (Decision #340, ruling T5). The
-- service's own check (live-library-writes.ts setVisibility) names the field first; this is the floor
-- under any other writer. No column list on the trigger: a BEFORE trigger's own write would slip past
-- UPDATE OF, and metadata changes too.
CREATE OR REPLACE FUNCTION files.fn_guard_macros_private ()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.visibility = 'public'::files.file_visibility
       AND NEW.metadata ->> 'macros' = 'true' THEN
        RAISE EXCEPTION USING
            ERRCODE = '22023',
            MESSAGE = 'visibility: files with macros stay private';
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region 16. files.list_shared_with_me — the files other people shared with the caller
-- Decision #570 (#402 (d) ruled). Every file that reaches the caller through a live grant: one naming
-- them, or one to a team or business they are an active member of or a project they are on. One row per
-- file, through the grant that names the caller if there is one, else the strongest; newest grant
-- first. A file the caller owns, a deleted or unsettled one, and one files.fn_can_read refuses (a
-- grant counts only while the file is not `private`) are left out. Read by `/files?source=shared`.
--
-- SECURITY DEFINER: files.item_grants shows a grant only to the file's owner and the person it names,
-- so a team, business or project member could not see the grant that reaches them.
CREATE OR REPLACE FUNCTION files.list_shared_with_me (p_limit integer DEFAULT 100)
RETURNS TABLE (
    item_id uuid,
    slug text,
    name text,
    mime_type text,
    size_bytes bigint,
    role files.grant_role,
    via_kind files.grantee_kind,
    via_name text,
    shared_by uuid,
    shared_by_name text,
    shared_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH reach AS (
        SELECT DISTINCT ON (g.item_id)
            g.item_id, g.role, g.grantee_kind, g.grantee_id, g.granted_by, g.created_at
        FROM files.item_grants g
        WHERE g.revoked_at IS NULL
          AND CASE g.grantee_kind
                  WHEN 'user'::files.grantee_kind THEN g.grantee_id = auth.uid ()
                  WHEN 'team'::files.grantee_kind THEN org.is_active_team_member (g.grantee_id)
                  WHEN 'business'::files.grantee_kind THEN org.is_active_business_member (g.grantee_id)
                  WHEN 'project'::files.grantee_kind THEN projects.has_project_access (g.grantee_id)
                  ELSE false
              END
        ORDER BY g.item_id,
                 (g.grantee_kind = 'user'::files.grantee_kind) DESC,
                 (g.role = 'editor'::files.grant_role) DESC,
                 g.created_at DESC
    )
    SELECT
        i.id,
        i.slug,
        i.display_name,
        i.mime_type,
        i.size_bytes::bigint,
        r.role,
        r.grantee_kind,
        files.fn_grantee_card (r.grantee_kind, r.grantee_id) ->> 'name',
        r.granted_by,
        NULLIF (pg_catalog.btrim (COALESCE (u.first_name, '') || ' ' || COALESCE (u.last_name, '')), ''),
        r.created_at
    FROM reach r
    JOIN files.items i ON i.id = r.item_id
    LEFT JOIN org.users_public u ON u.user_id = r.granted_by
    WHERE i.deleted_at IS NULL
      AND i.status = 'uploaded'::files.file_status
      AND i.owner_user_id <> auth.uid ()
      AND files.fn_can_read (i.id)
    ORDER BY r.created_at DESC, i.id
    LIMIT LEAST (GREATEST (COALESCE (p_limit, 100), 1), 200);
$$;
-- #endregion

-- #region 16b. files.list_shared_with_entity — the files shared with one team or business
-- Decision #723: the console drive's "Shared with {entity}" mount. Every file a live grant opens to the
-- team or business ITSELF (not to one of its members by name, not to a project it is on), for an
-- active member of that entity; anyone else gets no rows, exactly as for an entity they are not in.
-- One row per file (its newest live grant to the entity), newest first. A file the entity owns, a
-- deleted or unsettled one, and one files.fn_can_read refuses the caller (a grant counts only while
-- the file is not `private`) are left out. A folder cannot be granted (item_grants names files only),
-- so the mount lists files. Ids beside the grant's facts only: the service reads the rows themselves
-- under the caller's own session, so RLS still decides what a member sees of each file.
--
-- SECURITY DEFINER for list_shared_with_me's reason: files.item_grants shows a grant only to the
-- file's owner and the person it names, so the entity's members could not see the grant that
-- reaches them.
CREATE OR REPLACE FUNCTION files.list_shared_with_entity (
    p_kind files.grantee_kind,
    p_entity_id uuid,
    p_limit integer DEFAULT 100
)
RETURNS TABLE (
    item_id uuid,
    role files.grant_role,
    shared_by uuid,
    shared_by_name text,
    shared_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH reach AS (
        SELECT DISTINCT ON (g.item_id) g.item_id, g.role, g.granted_by, g.created_at
        FROM files.item_grants g
        WHERE g.revoked_at IS NULL
          AND g.grantee_kind = p_kind
          AND g.grantee_id = p_entity_id
          AND CASE p_kind
                  WHEN 'team'::files.grantee_kind THEN org.is_active_team_member (p_entity_id)
                  WHEN 'business'::files.grantee_kind THEN org.is_active_business_member (p_entity_id)
                  ELSE false
              END
        ORDER BY g.item_id, g.created_at DESC
    )
    SELECT
        r.item_id,
        r.role,
        r.granted_by,
        NULLIF (pg_catalog.btrim (COALESCE (u.first_name, '') || ' ' || COALESCE (u.last_name, '')), ''),
        r.created_at
    FROM reach r
    JOIN files.items i ON i.id = r.item_id
    LEFT JOIN org.users_public u ON u.user_id = r.granted_by
    WHERE i.deleted_at IS NULL
      AND i.status = 'uploaded'::files.file_status
      AND i.owner_entity_id IS DISTINCT FROM p_entity_id
      AND files.fn_can_read (i.id)
    ORDER BY r.created_at DESC, r.item_id
    LIMIT LEAST (GREATEST (COALESCE (p_limit, 100), 1), 200);
$$;
-- #endregion

-- #region 16c. files.list_entity_projects — the engagements a console drive mounts
-- Decision #723: the console drive's "Project files" mount. The projects a team DELIVERS (a stage
-- assignment held by the team, not declined or cancelled) or a business COMMISSIONS (its
-- client_business_id, past draft), archived ones left out for both kinds (the user's ruling under
-- #723): the same two rules as the console's own project lists (org.get_workspace_detail's
-- `projects` and org.get_workspace_projects, 00001020), so the drive mounts exactly the engagements
-- the console lists. For an active member of the entity only; anyone else gets no rows. Ids, slugs and
-- titles only: the files under each project are read by the service under the caller's own session,
-- so a member who cannot open a project's files sees its folder empty, never its contents.
--
-- SECURITY DEFINER: projects.stage_assignments shows a seat to the project's people, not to the
-- members of the team that holds it.
CREATE OR REPLACE FUNCTION files.list_entity_projects (p_kind text, p_entity_id uuid)
RETURNS TABLE (
    project_id uuid,
    slug text,
    title text,
    status text,
    created_at timestamptz,
    updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT pr.id, pr.slug, pr.title, pr.status::text, pr.created_at, pr.updated_at
    FROM projects.projects pr
    WHERE (p_kind = 'team'
            AND org.is_active_team_member (p_entity_id)
            AND pr.status <> 'archived'
            AND EXISTS (
                SELECT 1
                FROM projects.stage_assignments sa
                JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                WHERE ps.project_id = pr.id
                  AND sa.team_id = p_entity_id
                  AND sa.status NOT IN ('declined', 'cancelled')
            ))
       OR (p_kind = 'business'
            AND org.is_active_business_member (p_entity_id)
            AND pr.client_business_id = p_entity_id
            AND pr.status NOT IN ('draft', 'archived'))
    ORDER BY pr.status = 'completed', pr.updated_at DESC, pr.id
    LIMIT 100;
$$;
-- #endregion

-- #region 18. files.fn_reads_public_copy — does this caller get the Public copy, not the original? (T3 (a))
-- A library picture made Public is served to the world as a screened, re-encoded, metadata-stripped copy
-- (purpose `public_copy`, T&S SN3, Decision #340 ruling T3 (a)); its original stays private. The public
-- arm of files.fn_can_read admits the ROW to anyone; this answers whether that arm is the only one
-- that admits the caller, in which case the media proxy (live-objects.ts) serves the copy and never the
-- original's bytes. An object in a public bucket (a rendition, a seeded public asset) is the published
-- copy already and answers false. STABLE + SECURITY DEFINER: it reads the row and the arms' tables.
CREATE OR REPLACE FUNCTION files.fn_reads_public_copy (p_item_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_item files.items%ROWTYPE;
BEGIN
    SELECT * INTO v_item FROM files.items i WHERE i.id = p_item_id;
    IF NOT FOUND OR v_item.deleted_at IS NOT NULL
       OR v_item.visibility <> 'public'::files.file_visibility
       OR v_item.purpose <> 'library'::files.asset_purpose THEN
        RETURN false;
    END IF;
    IF EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id = v_item.bucket_id AND b.public) THEN
        RETURN false;
    END IF;
    RETURN NOT files.fn_can_read_privately (v_item);
END;
$$;
-- #endregion

-- #region 19. files.record_publication_screening — keep one verdict, notify a refusal (T&S SN3)
-- The publication gate's only writer (services/media/publication-gate.ts, as the service role): one row
-- per answer the safety node gave, and, on the one flagged verdict that refuses a publication, the
-- mandatory correction notice (`publication.refused`) to the person who asked, in the same transaction,
-- so a refusal is never silent. Takes ids, labels, entity types, scores and versions only. Refusals:
-- 22023 (a field missing), 23514 (an unknown purpose or verdict, the table's CHECKs), 23503 (no such
-- file). `p_suggestive` is the suggestive mark (Decision #686; files.fn_is_suggestive reads it);
-- `suggestive` in p_notify is the refusal of a publisher under 18.
CREATE OR REPLACE FUNCTION files.record_publication_screening (
    p_item_id uuid,
    p_purpose text,
    p_verdict text,
    p_scores jsonb,
    p_model_versions jsonb,
    p_actor_user_id uuid,
    p_notify text[] DEFAULT '{}',
    p_suggestive boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id uuid;
    v_what text;
    v_where text;
    v_phrases text[];
BEGIN
    IF p_item_id IS NULL OR p_purpose IS NULL OR p_verdict IS NULL OR p_scores IS NULL
       OR p_model_versions IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '22023',
            MESSAGE = 'screenings: the file, purpose, verdict, scores and versions are required';
    END IF;

    INSERT INTO files.publication_screenings (item_id, purpose, verdict, suggestive, scores,
                                              model_versions, actor_user_id)
    VALUES (p_item_id, p_purpose, p_verdict, COALESCE (p_suggestive, false), p_scores,
            p_model_versions, p_actor_user_id)
    RETURNING id INTO v_id;

    IF p_verdict = 'flagged' AND p_actor_user_id IS NOT NULL
       AND pg_catalog.cardinality (COALESCE (p_notify, '{}'::text[])) > 0 THEN
        -- Every category found, in one order, as publicationRefusalWhat words it (files/screening.ts):
        -- the node's nudity and contact details (SN3), Sightengine's violence and hate symbols (SN4),
        -- and suggestive content, which refuses a publisher under 18 only (#686).
        SELECT pg_catalog.array_agg(w.phrase ORDER BY w.ord) INTO v_phrases
          FROM (VALUES (1, 'nudity', 'nudity'), (2, 'contact_details', 'contact details'),
                       (3, 'violence', 'violence'), (4, 'hate_symbols', 'a hate symbol'),
                       (5, 'suggestive', 'suggestive content'))
               AS w (ord, category, phrase)
         WHERE w.category = ANY (p_notify);
        v_what := CASE
            WHEN COALESCE(pg_catalog.cardinality(v_phrases), 0) = 0
              OR (pg_catalog.cardinality(v_phrases) = 1 AND 'contact_details' = ANY (p_notify))
                THEN 'contact details (an email, phone number, link or payment detail)'
            WHEN pg_catalog.cardinality(v_phrases) = 1 THEN v_phrases[1]
            ELSE pg_catalog.array_to_string(v_phrases[1:pg_catalog.cardinality(v_phrases) - 1], ', ')
                 || ' and ' || v_phrases[pg_catalog.cardinality(v_phrases)]
        END;
        v_where := CASE p_purpose
            WHEN 'avatar' THEN 'used as your profile photo'
            WHEN 'showcase' THEN 'added to your showcase'
            WHEN 'catalogue' THEN 'added to your listing'
            WHEN 'group_photo' THEN 'used as the group''s photo'
            ELSE 'made public'
        END;
        PERFORM comms.fn_notify (
            p_actor_user_id,
            'publication.refused',
            'A picture wasn''t published',
            pg_catalog.format (
                'Projective checks every picture before it is shown publicly. This one appears to contain %s, so it wasn''t %s. The original is still in your library, private.',
                v_what, v_where),
            'files.items',
            p_item_id,
            pg_catalog.jsonb_build_object ('purpose', p_purpose, 'categories', pg_catalog.to_jsonb (p_notify)),
            NULL);
    END IF;
    RETURN v_id;
END;
$$;
-- #endregion

-- #region 20. Files a buyer's answer carries to a seller (MARKETPLACE SC13, Decisions #639 (1), #648)
-- A buyer question may take a file (@projective/types/services/intake.ts, the `file` kind). The buyer
-- uploads it to their own library at the Link tier with no share link minted (#648 (1a′)), and the
-- answer stores `[{ fileId, name }]` under the question's id. When the answer REACHES the seller, a
-- viewer grant opens each file to them: the listing's team, else the seller in person. An answer
-- reaches the seller when a quote request is sent, a hire invitation is sent, an engagement is
-- instantiated (Add to Projects, or a One-Off or Task paid at checkout), or a session's seat is
-- confirmed; a basket line never reaches anyone (#639 (1a)). Under #402 the grant counts while the file
-- is not Only you, so a buyer who later sets it to Only you takes it back as for any shared file.
--
-- Each grant names the answer that made it (`files.item_grants.source_table` / `source_id`). A
-- withdrawn quote request or a revoked invitation revokes the grants its own answer made, unless
-- another open answer still carries the same file to the same seller, which then takes the grant over.
-- A grant the owner made by hand is never touched. The owner cannot delete a file while an answer
-- carrying it is open (#648 (1c)): a quote request `sent` or `answered`, an invitation `pending`, an
-- instantiated engagement not yet completed, cancelled or archived, a session seat still `active`.
--
-- Only files the answer's author owns in their own library are shared, whatever ids the answers hold:
-- the fat service checks ownership before it writes an answer (BookingBackendService,
-- ProjectBackendService), and this is the floor under a door called directly.

-- Every file id an answers object carries: the `fileId` of each object in each list it holds.
CREATE OR REPLACE FUNCTION files.fn_answer_file_ids (p_answers jsonb)
RETURNS uuid[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT (e.value ->> 'fileId')::uuid), '{}'::uuid[])
      FROM pg_catalog.jsonb_each(
               CASE WHEN pg_catalog.jsonb_typeof(p_answers) = 'object' THEN p_answers ELSE '{}'::jsonb END
           ) AS a
     CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
               CASE WHEN pg_catalog.jsonb_typeof(a.value) = 'array' THEN a.value ELSE '[]'::jsonb END
           ) AS e
     WHERE pg_catalog.jsonb_typeof(e.value) = 'object'
       AND (e.value ->> 'fileId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
$$;

-- The open answers that carry one file, each with the seller it reaches. "Open" is #648 (1c)'s: the
-- work the answer belongs to has not ended. Read by the delete guard and by a revocation, which hands
-- the grant to another open answer instead of revoking it.
CREATE OR REPLACE FUNCTION files.fn_open_answer_uses (p_item_id uuid)
RETURNS TABLE (source_table text, source_id uuid, grantee_kind files.grantee_kind, grantee_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH f AS (
        SELECT i.id, i.owner_user_id
          FROM files.items i
         WHERE i.id = p_item_id AND i.owner_type = 'user'::files.owner_kind
    )
    SELECT 'marketplace.quote_requests'::text, q.id,
           CASE WHEN sb.owner_team_id IS NOT NULL THEN 'team' ELSE 'user' END::files.grantee_kind,
           COALESCE(sb.owner_team_id, q.host_user_id)
      FROM f
      JOIN marketplace.quote_requests q ON q.requester_user_id = f.owner_user_id
      JOIN marketplace.service_blueprints sb ON sb.id = q.blueprint_id
     WHERE q.status IN ('sent', 'answered')
       AND f.id = ANY (files.fn_answer_file_ids(q.answers))
    UNION ALL
    SELECT 'projects.project_invitations'::text, i.id, 'user'::files.grantee_kind, i.target_user_id
      FROM f
      JOIN projects.project_invitations i ON i.inviter_user_id = f.owner_user_id
     WHERE i.status = 'pending' AND i.target_user_id IS NOT NULL
       AND f.id = ANY (files.fn_answer_file_ids(i.answers))
    UNION ALL
    SELECT 'projects.service_instantiations'::text, s.id,
           CASE WHEN p.owner_team_id IS NOT NULL THEN 'team' ELSE 'user' END::files.grantee_kind,
           COALESCE(p.owner_team_id, p.owner_user_id)
      FROM f
      JOIN projects.service_instantiations s ON s.owner_user_id = f.owner_user_id
      JOIN projects.projects p ON p.id = s.project_id
     WHERE p.status NOT IN ('completed', 'cancelled', 'archived')
       AND f.id = ANY (files.fn_answer_file_ids(s.intake_answers))
    UNION ALL
    SELECT 'finance.order_lines'::text, l.id,
           CASE WHEN p.owner_team_id IS NOT NULL THEN 'team' ELSE 'user' END::files.grantee_kind,
           COALESCE(p.owner_team_id, p.owner_user_id)
      FROM f
      JOIN projects.cohort_memberships m ON m.user_id = f.owner_user_id
      JOIN finance.order_lines l ON l.id = m.order_line_id
      JOIN projects.cohorts c ON c.id = m.cohort_id
      JOIN projects.projects p ON p.id = c.project_id
     WHERE m.status = 'active' AND m.sponsor_membership_id IS NULL
       AND f.id = ANY (files.fn_answer_file_ids(l.intake_answers))
    UNION ALL
    -- A project application's screening answers (Decision #779), open while it waits for an answer.
    SELECT 'projects.project_applications'::text, a.id,
           CASE WHEN p.owner_team_id IS NOT NULL THEN 'team' ELSE 'user' END::files.grantee_kind,
           COALESCE(p.owner_team_id, p.owner_user_id)
      FROM f
      JOIN projects.project_applications a ON a.applicant_user_id = f.owner_user_id
      JOIN projects.projects p ON p.id = a.project_id
     WHERE a.status = 'pending'
       AND f.id = ANY (files.fn_answer_file_ids(a.screening_answers));
$$;

-- Grants the seller a viewer grant on each file the answers carry that the author owns, in their own
-- library, not deleted. A live grant to the same seller already there (a hand-made one, or one an
-- earlier answer made) is left as it is. Returns how many grants it wrote.
CREATE OR REPLACE FUNCTION files.fn_share_answer_files (
    p_answers jsonb,
    p_owner uuid,
    p_grantee_kind files.grantee_kind,
    p_grantee_id uuid,
    p_source_table text,
    p_source_id uuid
)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_ids uuid[] := files.fn_answer_file_ids(p_answers);
    v_count integer;
BEGIN
    IF p_owner IS NULL OR p_grantee_kind IS NULL OR p_grantee_id IS NULL
       OR pg_catalog.cardinality(v_ids) = 0
       OR (p_grantee_kind = 'user'::files.grantee_kind AND p_grantee_id = p_owner) THEN
        RETURN 0;
    END IF;
    INSERT INTO files.item_grants (item_id, grantee_kind, grantee_id, role, granted_by, source_table, source_id)
    SELECT i.id, p_grantee_kind, p_grantee_id, 'viewer'::files.grant_role, p_owner, p_source_table, p_source_id
      FROM files.items i
     WHERE i.id = ANY (v_ids)
       AND i.owner_type = 'user'::files.owner_kind
       AND i.owner_user_id = p_owner
       AND i.source = 'supabase'::files.file_source
       AND i.deleted_at IS NULL
    ON CONFLICT (item_id, grantee_kind, grantee_id) WHERE revoked_at IS NULL DO NOTHING;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- Revokes the live grants one answer made, on its withdrawal. A grant whose file another open answer
-- still carries to the same seller passes to that answer instead. Returns how many it revoked.
CREATE OR REPLACE FUNCTION files.fn_revoke_answer_files (p_source_table text, p_source_id uuid)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_grant record;
    v_next record;
    v_count integer := 0;
BEGIN
    FOR v_grant IN
        SELECT g.id, g.item_id, g.grantee_kind, g.grantee_id, g.granted_by
          FROM files.item_grants g
         WHERE g.source_table = p_source_table AND g.source_id = p_source_id AND g.revoked_at IS NULL
           FOR UPDATE
    LOOP
        SELECT u.source_table, u.source_id INTO v_next
          FROM files.fn_open_answer_uses(v_grant.item_id) u
         WHERE u.grantee_kind = v_grant.grantee_kind AND u.grantee_id = v_grant.grantee_id
           AND NOT (u.source_table = p_source_table AND u.source_id = p_source_id)
         LIMIT 1;
        IF FOUND THEN
            UPDATE files.item_grants
               SET source_table = v_next.source_table, source_id = v_next.source_id, updated_at = pg_catalog.now()
             WHERE id = v_grant.id;
        ELSE
            UPDATE files.item_grants
               SET revoked_at = pg_catalog.now(), revoked_by = v_grant.granted_by, updated_at = pg_catalog.now()
             WHERE id = v_grant.id;
            v_count := v_count + 1;
        END IF;
    END LOOP;
    RETURN v_count;
END;
$$;

-- The trigger behind every answer store (00001880): shares on the way in, revokes on a withdrawal.
-- One function, branched on the table, so the five stores cannot drift apart on who the seller is. An
-- application's screening answers (Decision #779) go to the project's owner (its team, when a team
-- owns it) and are withdrawn when the application is rejected or withdrawn.
CREATE OR REPLACE FUNCTION files.fn_answer_files_trigger ()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_kind files.grantee_kind;
    v_id uuid;
    v_answers jsonb;
BEGIN
    CASE TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME
    WHEN 'marketplace.quote_requests' THEN
        IF TG_OP = 'INSERT' THEN
            SELECT CASE WHEN sb.owner_team_id IS NOT NULL THEN 'team' ELSE 'user' END::files.grantee_kind,
                   COALESCE(sb.owner_team_id, NEW.host_user_id)
              INTO v_kind, v_id
              FROM marketplace.service_blueprints sb
             WHERE sb.id = NEW.blueprint_id;
            PERFORM files.fn_share_answer_files(NEW.answers, NEW.requester_user_id, v_kind, v_id,
                'marketplace.quote_requests', NEW.id);
        ELSIF NEW.status = 'withdrawn' AND OLD.status IS DISTINCT FROM 'withdrawn' THEN
            PERFORM files.fn_revoke_answer_files('marketplace.quote_requests', NEW.id);
        END IF;
    WHEN 'projects.project_invitations' THEN
        IF TG_OP = 'INSERT' THEN
            IF NEW.status = 'pending' THEN
                PERFORM files.fn_share_answer_files(NEW.answers, NEW.inviter_user_id, 'user'::files.grantee_kind,
                    NEW.target_user_id, 'projects.project_invitations', NEW.id);
            END IF;
        ELSIF NEW.status = 'revoked' AND OLD.status IS DISTINCT FROM 'revoked' THEN
            PERFORM files.fn_revoke_answer_files('projects.project_invitations', NEW.id);
        END IF;
    WHEN 'projects.project_applications' THEN
        IF TG_OP = 'INSERT' THEN
            SELECT CASE WHEN p.owner_team_id IS NOT NULL THEN 'team' ELSE 'user' END::files.grantee_kind,
                   COALESCE(p.owner_team_id, p.owner_user_id)
              INTO v_kind, v_id
              FROM projects.projects p
             WHERE p.id = NEW.project_id;
            PERFORM files.fn_share_answer_files(NEW.screening_answers, NEW.applicant_user_id, v_kind, v_id,
                'projects.project_applications', NEW.id);
        ELSIF NEW.status IN ('rejected', 'withdrawn') AND OLD.status IS DISTINCT FROM NEW.status THEN
            PERFORM files.fn_revoke_answer_files('projects.project_applications', NEW.id);
        END IF;
    WHEN 'projects.service_instantiations' THEN
        SELECT CASE WHEN p.owner_team_id IS NOT NULL THEN 'team' ELSE 'user' END::files.grantee_kind,
               COALESCE(p.owner_team_id, p.owner_user_id)
          INTO v_kind, v_id
          FROM projects.projects p
         WHERE p.id = NEW.project_id;
        PERFORM files.fn_share_answer_files(NEW.intake_answers, NEW.owner_user_id, v_kind, v_id,
            'projects.service_instantiations', NEW.id);
    WHEN 'projects.cohort_memberships' THEN
        SELECT l.intake_answers,
               CASE WHEN p.owner_team_id IS NOT NULL THEN 'team' ELSE 'user' END::files.grantee_kind,
               COALESCE(p.owner_team_id, p.owner_user_id)
          INTO v_answers, v_kind, v_id
          FROM finance.order_lines l
          JOIN projects.cohorts c ON c.id = NEW.cohort_id
          JOIN projects.projects p ON p.id = c.project_id
         WHERE l.id = NEW.order_line_id;
        PERFORM files.fn_share_answer_files(v_answers, NEW.user_id, v_kind, v_id,
            'finance.order_lines', NEW.order_line_id);
    ELSE
        NULL;
    END CASE;
    RETURN NULL;
END;
$$;

-- Whether one of the caller's own files is carried by an open answer. FALSE for anybody else's file,
-- so the answer tells no one about a file they do not own. Called by the delete guard below, which
-- runs as the client role.
CREATE OR REPLACE FUNCTION files.fn_answer_file_in_use (p_item_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM files.items i
         WHERE i.id = p_item_id AND i.owner_user_id = (SELECT auth.uid())
    ) AND EXISTS (SELECT 1 FROM files.fn_open_answer_uses(p_item_id));
$$;

-- BEFORE UPDATE OF deleted_at ON files.items (00001880): the owner's own delete of a file an open
-- answer carries is refused (#648 (1c)). Only a write the client role makes counts, so it runs as the
-- invoker: inside a definer, current_user is the definer, and the account erasure, the retention
-- sweeps and every other server path pass, as an erasure must never wait on a request a seller
-- never answers.
CREATE OR REPLACE FUNCTION files.fn_guard_answer_file_delete ()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
       AND current_user = 'authenticated'
       AND files.fn_answer_file_in_use(NEW.id) THEN
        RAISE EXCEPTION 'This file answers a request or booking that is still open, so it can''t be deleted until that work ends'
            USING ERRCODE = 'PS409';
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion
