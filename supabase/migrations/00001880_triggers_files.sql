-- =============================================================================================
-- 00001880_triggers_files.sql — files schema triggers (Category 1).
-- Runs after 00001160_functions_files.sql (a trigger needs its function to exist first).
-- =============================================================================================

-- #region updated_at touch
-- Both tables carry `updated_at` and neither had a trigger, so the column was only ever correct
-- when the application remembered to set it.
CREATE TRIGGER trg_files_items_touch
    BEFORE UPDATE ON files.items
    FOR EACH ROW EXECUTE FUNCTION files.fn_touch_updated_at ();

CREATE TRIGGER trg_files_folders_touch
    BEFORE UPDATE ON files.folders
    FOR EACH ROW EXECUTE FUNCTION files.fn_touch_updated_at ();
-- #endregion

-- #region storage usage rollup
-- Maintains files.storage_usage, the table the quota gate reads. The UPDATE column list is
-- deliberately WIDER than "size_bytes, deleted_at": `source` decides whether a row counts at all
-- (a hub-native upload that becomes a mounted reference stops consuming our bytes), and
-- `owner_type` / `owner_entity_id` decide WHOSE rollup it counts against. Narrowing the list back
-- to two columns would let a re-owned or re-sourced asset stay charged to the wrong principal
-- until the next unrelated write happened to fire the trigger. `status` is on the list because a
-- refusal writes nothing else, and it is what releases the refused upload's reservation.
CREATE TRIGGER trg_files_items_usage
    AFTER INSERT
        OR UPDATE OF size_bytes, deleted_at, source, owner_type, owner_entity_id, status
        OR DELETE
    ON files.items
    FOR EACH ROW EXECUTE FUNCTION files.fn_usage_trigger ();

-- A WebP tier is metered to its asset's owner (PROJECTS FL1): writing, re-encoding or removing one
-- recomputes that owner.
CREATE TRIGGER trg_files_item_variants_usage
    AFTER INSERT
        OR UPDATE OF item_id, size_bytes
        OR DELETE
    ON files.item_variants
    FOR EACH ROW EXECUTE FUNCTION files.fn_usage_trigger ();
-- #endregion

-- #region quota gate
-- ⚠️ FAIL-OPEN. This trigger fires on every stored-byte write, but files.fn_check_storage_quota
-- returns immediately unless `security.platform_params.storage_quota_enforced` is true — and that
-- param is seeded FALSE. Flipping it is a human decision (00005001), not a migration side effect.
--
-- BEFORE (not AFTER) so a refusal aborts before the row exists, and scoped to `size_bytes` on
-- UPDATE so a rename or a re-tag never re-runs the quota arithmetic.
CREATE TRIGGER trg_files_items_quota
    BEFORE INSERT OR UPDATE OF size_bytes ON files.items
    FOR EACH ROW EXECUTE FUNCTION files.fn_check_storage_quota ();
-- #endregion

-- #region pipeline-column guard
-- BEFORE, and on every INSERT/UPDATE: see files.fn_guard_pipeline_columns (00001160) for what a
-- client may and may not write. It must run before the quota gate so a forged row is refused for
-- what it claims, not metered for what it weighs.
CREATE TRIGGER trg_files_items_guard_pipeline
    BEFORE INSERT OR UPDATE ON files.items
    FOR EACH ROW EXECUTE FUNCTION files.fn_guard_pipeline_columns ();
-- #endregion

-- #region macro guard (T&S SN2, AV-5)
-- BEFORE, on every INSERT/UPDATE: see files.fn_guard_macros_private (00001160) — a file whose
-- metadata says macros is never Public, whoever writes the row.
CREATE TRIGGER trg_files_items_macros_private
    BEFORE INSERT OR UPDATE ON files.items
    FOR EACH ROW EXECUTE FUNCTION files.fn_guard_macros_private ();
-- #endregion

-- #region folder guard (Decision #314)
-- BEFORE, and on every INSERT/UPDATE: see files.fn_guard_folder_columns (00001160) — a client writes
-- only native folders, under a live parent of the same library, carrying their true ancestry.
CREATE TRIGGER trg_files_folders_guard
    BEFORE INSERT OR UPDATE ON files.folders
    FOR EACH ROW EXECUTE FUNCTION files.fn_guard_folder_columns ();
-- #endregion

-- #region hard-delete guard (Decision #314)
-- A client's DELETE is refused on both tables (files.fn_guard_hard_delete, 00001160): a delete is a
-- soft delete, so an archived library or a mounted row cannot be erased past the guards above.
CREATE TRIGGER trg_files_items_guard_delete
    BEFORE DELETE ON files.items
    FOR EACH ROW EXECUTE FUNCTION files.fn_guard_hard_delete ();

CREATE TRIGGER trg_files_folders_guard_delete
    BEFORE DELETE ON files.folders
    FOR EACH ROW EXECUTE FUNCTION files.fn_guard_hard_delete ();
-- #endregion

-- #region dispute evidence guard (00001260, Decision #212)
-- A file filed as evidence in a live dispute is not deleted until the case is resolved.
CREATE TRIGGER trg_files_items_guard_evidence
    BEFORE UPDATE OF deleted_at ON files.items
    FOR EACH ROW EXECUTE FUNCTION finance.fn_guard_evidence_file ();
-- #endregion

-- #region share links follow the tier (00001160 region 7f, Decision #570)
-- Going to Only you or Specific people revokes every live share link to the file, in the same
-- transaction, whichever write lowered it.
CREATE TRIGGER trg_files_items_revoke_links_on_tier_drop
    AFTER UPDATE OF visibility ON files.items
    FOR EACH ROW
    WHEN (
        OLD.visibility IS DISTINCT FROM NEW.visibility
        AND NEW.visibility IN ('private'::files.file_visibility, 'restricted'::files.file_visibility)
    )
    EXECUTE FUNCTION files.fn_revoke_links_on_tier_drop ();
-- #endregion

-- #region files a buyer's answer carries (MARKETPLACE SC13, Decisions #639 (1a), #648)
-- See files.fn_answer_files_trigger (00001160 region 20). AFTER, so the answer's row exists when its
-- grant names it. A quote request or invitation shares on the way in and revokes on its withdrawal;
-- an instantiation shares on the way in; a session seat shares when it is confirmed, from the answers
-- its order line kept (fn_confirm_seat may re-seat a member, hence UPDATE OF order_line_id).
CREATE TRIGGER trg_quote_requests_answer_files
    AFTER INSERT OR UPDATE OF status ON marketplace.quote_requests
    FOR EACH ROW WHEN (NEW.answers <> '{}'::jsonb)
    EXECUTE FUNCTION files.fn_answer_files_trigger ();

CREATE TRIGGER trg_project_invitations_answer_files
    AFTER INSERT OR UPDATE OF status ON projects.project_invitations
    FOR EACH ROW WHEN (NEW.answers <> '{}'::jsonb)
    EXECUTE FUNCTION files.fn_answer_files_trigger ();

-- An application's screening answers (Decision #779) share on the way in and revoke on a rejection or
-- withdrawal.
CREATE TRIGGER trg_project_applications_answer_files
    AFTER INSERT OR UPDATE OF status ON projects.project_applications
    FOR EACH ROW WHEN (NEW.screening_answers <> '{}'::jsonb)
    EXECUTE FUNCTION files.fn_answer_files_trigger ();

CREATE TRIGGER trg_service_instantiations_answer_files
    AFTER INSERT ON projects.service_instantiations
    FOR EACH ROW WHEN (NEW.intake_answers <> '{}'::jsonb)
    EXECUTE FUNCTION files.fn_answer_files_trigger ();

CREATE TRIGGER trg_cohort_memberships_answer_files
    AFTER INSERT OR UPDATE OF order_line_id ON projects.cohort_memberships
    FOR EACH ROW WHEN (NEW.order_line_id IS NOT NULL AND NEW.sponsor_membership_id IS NULL)
    EXECUTE FUNCTION files.fn_answer_files_trigger ();

-- The owner's own delete of a file an open answer carries is refused (files.fn_guard_answer_file_delete).
CREATE TRIGGER trg_files_items_guard_answer_file
    BEFORE UPDATE OF deleted_at ON files.items
    FOR EACH ROW EXECUTE FUNCTION files.fn_guard_answer_file_delete ();
-- #endregion
