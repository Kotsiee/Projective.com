# files: Functions

**`EXECUTE` is deny by default (Decision #477).** The first region of `00002510` revokes it from
`PUBLIC`, `anon` and `authenticated` on every function here and `00002500` closes the default for
functions created later, so a client role holds only what `00002510` grants by name. `anon` may
execute only `files.fn_folder_in_library`, `files.fn_library_archived`, `files.fn_owns_library`,
`files.fn_resolve_share`, `files.fn_storage_object_withheld`, `files.get_public_media`. The full
allowlist, one reason per line, is in `supabase/probes/function_grants.sql`.

Migration:
[`00001160_functions_files.sql`](../../../supabase/migrations/00001160_functions_files.sql)
(functions) and
[`00001880_triggers_files.sql`](../../../supabase/migrations/00001880_triggers_files.sql) (the
triggers that bind them).

Before the asset-management pass the `files` schema had **zero** functions — no touch trigger, no
read predicate, no quota gate, no usage rollup. Every access rule therefore had to be written as a
raw predicate inline in each policy, which is precisely how a read rule and a share route drift
apart. **There are now thirteen**, plus one `finance` branch that reads this schema.

Every function pins `SET search_path = ''` and fully qualifies every identifier. `SECURITY DEFINER`
is used **only** where a function must read or write a table the caller cannot: the membership
tables, the item row itself, `security.platform_params`, the `finance` plan and grant tables
(`get_storage_quota`), and the server-written `storage_usage` / `download_events` / `share_links`
counters (`fn_recompute_usage`, `fn_record_download`).

## The functions

| Function                                             | Kind       | Definer | Reachable by                    | Purpose                                                     |
| :--------------------------------------------------- | :--------- | :------ | :------------------------------ | :---------------------------------------------------------- |
| `fn_touch_updated_at()`                              | trigger    | —       | trigger only (`REVOKE`d)        | `updated_at` maintenance on `items` + `folders`.            |
| `fn_recompute_usage(owner_kind, uuid)`               | `void`     | ✅      | `service_role`                  | Rebuilds one owner's `storage_usage` row from scratch, WebP tiers included. |
| `fn_usage_trigger()`                                 | trigger    | ✅      | trigger only (`REVOKE`d)        | Adapter — recomputes **both** sides of an ownership change, and a tier's asset owner. |
| `claim_purge(integer, timestamptz) → TABLE`          | `VOLATILE` | ✅      | `service_role`                  | Stamps `purged_at` on due soft-deleted files and answers their objects to delete. |
| `release_purge(uuid[]) → integer`                    | `VOLATILE` | ✅      | `service_role`                  | Hands back a claimed file whose objects Storage refused.    |
| `fn_item_bytes_held(uuid) → boolean`                 | `STABLE`   | ✅      | internal (`REVOKE`d)            | Whether anything that must keep a file's bytes names it: the purge's and the erasure's hold list (Decision #616). |
| `hold_known_image(uuid, text) → boolean`             | `VOLATILE` | ✅      | `service_role`                  | Holds an upload the known-image match flagged, for preservation (T&S H1, Decision #731). |
| `quarantine_rescanned_file(uuid, jsonb) → boolean`   | `VOLATILE` | ✅      | `service_role`                  | A rescan's hit: quarantines a stored file and tells its owner, once (PRD-D16, Decision #732). |
| `fn_can_read(uuid) → boolean`                        | `STABLE`   | ✅      | `authenticated` (it **is** the policy) | **The** read predicate for `files.items`.                   |
| `fn_can_read_privately(files.items) → boolean`       | `STABLE`   | ✅      | definers only (`REVOKE`d)       | Every arm of `fn_can_read` but the public one (T&S SN3).    |
| `fn_reads_public_copy(uuid) → boolean`               | `STABLE`   | ✅      | `authenticated` · svc           | Does the caller get a Public file's screened copy, not its original? (T3 (a)) |
| `record_publication_screening(…) → uuid`             | `VOLATILE` | ✅      | `service_role`                  | The publication gate's verdict writer + its correction notice (T&S SN3; Sightengine's verdicts and categories, SN4). |
| `fn_check_storage_quota()`                           | trigger    | ✅      | trigger only (`REVOKE`d)        | The **fail-open** quota gate.                               |
| `fn_resolve_share(text) → TABLE`                     | `STABLE`   | ✅      | `anon` · `authenticated` · svc  | The only **visitor** door from a slug into `share_links`; a file link opens only while the file is `link` or `public`. |
| `fn_revoke_links_on_tier_drop()`                     | trigger    | ✅      | trigger only (`REVOKE`d)        | A file going to `private` / `restricted` revokes its share links (Decision #570). |
| `fn_mint_share_slug() → text`                        | `VOLATILE` | —       | `service_role`                  | Mints the opaque capability token.                          |
| `fn_is_suggestive(uuid) → boolean`                   | `STABLE`   | ✅      | `service_role` (+ definers)     | The publication gate's suggestive mark on a picture or its library original (Decision #686). |
| `fn_withholds_suggestive() → boolean`                | `STABLE`   | ✅      | `authenticated` · svc           | Is the caller withheld marked pictures? `org.fn_is_minor(auth.uid())` (Decision #686). |
| `fn_public_suggestive(uuid) → boolean`               | `STABLE`   | ✅      | `anon` · `authenticated` · svc  | The mark on a picture that is already public and live; `org.profiles_index` projects it (Decision #686). |
| `fn_withheld_from_caller(uuid) → boolean`            | `STABLE`   | ✅      | `anon` · `authenticated` · svc  | A public marked picture the caller is withheld; `org.profiles_index` joins a picture only when false; the media proxy asks it (Decision #686). |
| `fn_public_media_ref(uuid) → jsonb`                  | `STABLE`   | ✅      | `service_role` (+ definers)     | One PUBLIC stored image as a storage reference + its tiers; `NULL` for a marked picture under a caller under 18. |
| `get_public_media(uuid[]) → TABLE`                   | `STABLE`   | ✅      | `anon` · `authenticated` · svc  | The batch door onto `fn_public_media_ref` (≤ 500 ids).      |
| `fn_guard_pipeline_columns()`                        | trigger    | —       | trigger only (`REVOKE`d)        | Only the server may claim an asset was processed.           |
| `fn_folder_in_library(uuid, owner_kind, uuid, uuid)` | `STABLE`   | —       | `PUBLIC` (the guards call it)   | Is this a live folder of that library?                      |
| `fn_guard_folder_columns()`                          | trigger    | —       | trigger only (`REVOKE`d)        | A folder's provenance and true ancestry are the server's.   |
| `fn_library_archived(owner_kind, uuid)`              | `STABLE`   | ✅      | `anon` · `authenticated` · svc  | Is this an archived entity's library (for a member)?        |
| `fn_guard_hard_delete()`                             | trigger    | —       | trigger only (`REVOKE`d)        | A client never hard-deletes a file or a folder.             |
| `fn_owns_library(owner_kind, uuid)`                  | `STABLE`   | —       | `anon` · `authenticated` (it **is** the policy) | The WRITE twin of `fn_can_read`'s ownership arms.           |
| `fn_manages_library(owner_kind, uuid) → boolean`     | `STABLE`   | ✅      | `authenticated`                 | Does the caller govern this library's mounts (Decision #568 ruling 2)? |
| `unmount_items(uuid[]) → SETOF uuid`                 | `VOLATILE` | ✅      | `authenticated`                 | Takes connected-drive files out of their library (Decision #568 (c), ruling 2). |
| `get_storage_quota(owner_kind, uuid)`                | `STABLE`   | ✅      | `authenticated` · svc           | One principal's allowance, for that principal only.         |
| `fn_record_download(…)`                              | `VOLATILE` | ✅      | `service_role`                  | The download ledger's only writer.                          |
| `fn_item_grant_role(uuid) → grant_role`              | `STABLE`   | ✅      | definers only (`REVOKE`d)       | The caller's strongest live grant on a file (Decision #402). |
| `fn_entity_admin(owner_kind, uuid) → boolean`        | `STABLE`   | ✅      | definers only (`REVOKE`d)       | Is the caller an owner or admin of that entity?             |
| `fn_grantee_card(grantee_kind, uuid) → jsonb`        | `STABLE`   | ✅      | definers only (`REVOKE`d)       | A grantee's name, detail line and public picture.           |
| `get_item_access(uuid) → jsonb`                      | `STABLE`   | ✅      | `authenticated` · svc           | The Access tab's read.                                      |
| `fn_answer_file_ids(jsonb) → uuid[]`                 | `IMMUTABLE` | —      | internal (`REVOKE`d)            | Every `fileId` an answers object carries (SC13).           |
| `fn_open_answer_uses(uuid) → TABLE`                  | `STABLE`   | ✅      | internal (`REVOKE`d)            | The open answers that carry one file, with the seller each reaches (SC13). |
| `fn_share_answer_files(jsonb, uuid, grantee_kind, uuid, text, uuid) → integer` | `VOLATILE` | ✅ | internal (`REVOKE`d) | Grants the seller each file the answer's author owns (SC13). |
| `fn_revoke_answer_files(text, uuid) → integer`       | `VOLATILE` | ✅      | internal (`REVOKE`d)            | Revokes, or hands on, the grants one withdrawn answer made (SC13). |
| `fn_answer_files_trigger()`                          | trigger    | ✅      | trigger only (`REVOKE`d)        | Shares on the way in, revokes on a withdrawal, on the five answer stores (SC13; a project application's screening answers, Decision #779). |
| `fn_answer_file_in_use(uuid) → boolean`              | `STABLE`   | ✅      | `authenticated` (the guard calls it) | Is one of the caller's own files carried by an open answer? (SC13) |
| `fn_guard_answer_file_delete()`                      | trigger    | —       | trigger only (`REVOKE`d)        | The owner's own delete of a file an open answer carries is refused (`PS409`, #648 (1c)). |
| `set_item_access(uuid, file_visibility, boolean, jsonb)` | `VOLATILE` | ✅  | `authenticated` · svc           | The Access tab's one save: tier, member switch, grants.     |
| `list_access_targets(text, integer) → jsonb`         | `STABLE`   | ✅      | `authenticated` · svc           | The caller's teams, businesses and projects to grant to.    |
| `list_shared_with_me(integer) → TABLE`               | `STABLE`   | ✅      | `authenticated` · svc           | Shared with me: the files granted to the caller or their groups (Decision #570). |
| `list_shared_with_entity(grantee_kind, uuid, integer) → TABLE` | `STABLE` | ✅ | `authenticated` · svc | A console drive's Shared with {entity}: files granted to the team or business itself (Decision #723). |
| `list_entity_projects(text, uuid) → TABLE`          | `STABLE`   | ✅      | `authenticated` · svc           | A console drive's Project files: the projects a team delivers or a business commissions (Decision #723). |
| `fn_storage_object_withheld(text, text) → boolean`   | `STABLE`   | ✅      | `anon` · `authenticated` · svc  | Is this object a file turned away from the caller? (the `workspace` storage policy calls it) |

Grants are in [`00002510`](../../../supabase/migrations/00002510_permissions_function_grants.sql);
the reasoning for each `REVOKE` / `GRANT` is in [Policies.md](Policies.md#grants).

### Triggers bound in `00001880`

| Trigger                          | Timing                                                                                                                                                 | Function                                      |
| :------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------- |
| `trg_files_items_touch`          | `BEFORE UPDATE ON files.items`                                                                                                                         | `fn_touch_updated_at`                         |
| `trg_files_folders_touch`        | `BEFORE UPDATE ON files.folders`                                                                                                                       | `fn_touch_updated_at`                         |
| `trg_files_items_usage`          | `AFTER INSERT OR UPDATE OF size_bytes, deleted_at, source, owner_type, owner_entity_id, status OR DELETE`                                              | `fn_usage_trigger`                            |
| `trg_files_item_variants_usage`  | `AFTER INSERT OR UPDATE OF item_id, size_bytes OR DELETE ON files.item_variants` — a tier is metered to its asset's owner (PROJECTS FL1)               | `fn_usage_trigger`                            |
| `trg_files_items_quota`          | `BEFORE INSERT OR UPDATE OF size_bytes ON files.items`                                                                                                 | `fn_check_storage_quota`                      |
| `trg_files_items_guard_pipeline` | `BEFORE INSERT OR UPDATE ON files.items` — before the quota gate, so a forged row is refused for what it claims rather than metered for what it weighs | `fn_guard_pipeline_columns`                   |
| `trg_files_items_guard_delete`   | `BEFORE DELETE ON files.items` — a client's hard delete is refused (Decision #314)                                                                     | `fn_guard_hard_delete`                        |
| `trg_files_folders_guard_delete` | `BEFORE DELETE ON files.folders` — likewise                                                                                                            | `fn_guard_hard_delete`                        |
| `trg_files_folders_guard`        | `BEFORE INSERT OR UPDATE ON files.folders` (Decision #314)                                                                                             | `fn_guard_folder_columns`                     |
| `trg_files_items_guard_evidence` | `BEFORE UPDATE OF deleted_at ON files.items` — refuses (`PS409`) a soft delete while the file is evidence in an open dispute (Decision #212)           | `finance.fn_guard_evidence_file` (`00001260`) |
| `trg_files_items_revoke_links_on_tier_drop` | `AFTER UPDATE OF visibility ON files.items WHEN` the tier changed to `private` or `restricted` — revokes the file's live share links (Decision #570) | `fn_revoke_links_on_tier_drop`                |
| `trg_files_items_guard_answer_file` | `BEFORE UPDATE OF deleted_at ON files.items` — refuses (`PS409`) the owner's own soft delete while an open answer carries the file (SC13, #648 (1c)) | `fn_guard_answer_file_delete` |
| `trg_quote_requests_answer_files` | `AFTER INSERT OR UPDATE OF status ON marketplace.quote_requests WHEN (answers <> '{}')` — shares a request's files; revokes on `withdrawn` | `fn_answer_files_trigger` |
| `trg_project_invitations_answer_files` | `AFTER INSERT OR UPDATE OF status ON projects.project_invitations WHEN (answers <> '{}')` — shares a pending invitation's files; revokes on `revoked` | `fn_answer_files_trigger` |
| `trg_project_applications_answer_files` | `AFTER INSERT OR UPDATE OF status ON projects.project_applications WHEN (screening_answers <> '{}')` — shares an application's screening-answer files with the project's owner; revokes on `rejected` or `withdrawn` (Decision #779) | `fn_answer_files_trigger` |
| `trg_service_instantiations_answer_files` | `AFTER INSERT ON projects.service_instantiations WHEN (intake_answers <> '{}')` — shares an engagement request's files | `fn_answer_files_trigger` |
| `trg_cohort_memberships_answer_files` | `AFTER INSERT OR UPDATE OF order_line_id ON projects.cohort_memberships WHEN` a paid, unsponsored seat — shares the files its order line's answers carry | `fn_answer_files_trigger` |

> **The usage trigger's `UPDATE OF` list is deliberately wider than `size_bytes, deleted_at`.**
> `source` decides whether a row counts **at all** (a hub-native upload that becomes a mounted
> reference stops consuming our bytes), and `owner_type` / `owner_entity_id` decide **whose** rollup
> it counts against. Narrowing the list back to two columns would leave a re-owned or re-sourced
> asset charged to the wrong principal until some unrelated write happened to fire the trigger.
> `status` is on it because a refused upload writes **nothing else** — the transition into
> `quarantined` / `error` is what releases the refused upload's reservation.

---

## 🔁 `files.fn_touch_updated_at()`

`RETURNS trigger` · not definer.

Sets `NEW.updated_at := now()`. Bound `BEFORE UPDATE` on both `files.items` and `files.folders`.
Both columns existed before this pass and neither had a trigger, so `updated_at` was only ever
correct when the application remembered to set it.

---

## 📊 `files.fn_recompute_usage(p_owner_type files.owner_kind, p_owner_id uuid)`

`RETURNS void` · `SECURITY DEFINER`.

Recomputes one owner's stored-byte total from scratch and upserts `files.storage_usage`.

- **Recompute, not increment — deliberately.** An incremental counter drifts silently the first time
  a write path is missed, and a storage total that is quietly wrong is worse than one that is
  momentarily expensive.
- Counts **only what we actually store**: `source = 'supabase'` and `deleted_at IS NULL`. A mounted
  Drive/Dropbox/OneDrive (SharePoint included)/S3/Frame.io file consumes the **provider's** quota;
  a `link` consumes none.
- **Every stored byte of a counted asset:** its original's `size_bytes` plus the `size_bytes` of
  every WebP tier in `files.item_variants`. A tier follows its asset in and out of the total (a
  soft-deleted or refused asset releases its tiers too), and `item_count` stays a count of assets
  (PROJECTS FL1, Decision #564; probe `storage_usage_variants.sql`).
- **The backfill.** A database that was not rebuilt by `db reset` after this change (a hosted one,
  in its release delta) recomputes every owner once, as `postgres` or the service role:

  ```sql
  SELECT count(*) AS owners_recomputed
  FROM (
      SELECT files.fn_recompute_usage (o.owner_type, o.owner_id)
      FROM (
          SELECT i.owner_type, COALESCE(i.owner_entity_id, i.owner_user_id) AS owner_id FROM files.items i
          UNION
          SELECT u.owner_type, u.owner_id FROM files.storage_usage u
      ) o
  ) r;
  ```

  A `db reset` needs none: every seeded row passes through the triggers.
- **An in-flight upload reserves; a refused one releases.** A `pending_upload` / `scanning` row
  counts at its **declared** size — `fn_check_storage_quota` charges a promotion only the delta
  between declared and measured size, so parallel declarations must each see the others. A
  `quarantined` or `error` row holds no bytes and is **excluded**; counting it would let a rejected
  file consume the allowance forever. (Verified by execution: a 5 MB declaration reserves 5 MB, and
  a status-only refusal returns the rollup to its baseline.)
- Definer because it runs from an `AFTER` trigger and must see every row of the owner's library,
  including rows the acting user cannot read.

### `files.fn_usage_trigger()`

`RETURNS trigger` · `SECURITY DEFINER`. The adapter that lets a trigger call the function above (a
trigger function must be `RETURNS trigger` with no declared parameters). It recomputes **both
sides** of an ownership change: moving an asset from a personal library into a team vault has to
debit one rollup and credit the other, and a single-sided recompute would leave the origin
permanently overstated. Bound to `files.item_variants` as well, where it recomputes the owner of the
tier's asset; a tier removed by its asset's hard delete finds no asset, and the asset's own trigger
recomputes that owner.

---

## 🧹 The purge of soft-deleted bytes

PROJECTS FL1 step 3, Decision #564 (owner ruling). A soft-deleted file's stored bytes, its object
and its WebP tiers, are removed **30 days** after `deleted_at`, and its row stays with `purged_at`.
Nobody can read a soft-deleted file (`fn_can_read`, the media proxy), so the purge changes nothing
anyone can open. Probe `file_purge.sql`.

- **`files.claim_purge(p_limit integer DEFAULT 100, p_now timestamptz DEFAULT NULL) → TABLE(item_id,
  bucket_id, storage_path)`**
  · `VOLATILE` · `SECURITY DEFINER` · service role only. Stamps `purged_at` on up to `p_limit`
  (1–1000) `supabase`-stored rows deleted more than 30 days before `p_now`, oldest deletion first,
  `FOR UPDATE … SKIP LOCKED`, and answers every object of each: the original and its
  `files.item_variants` tiers. `p_now` moves only the cutoff; the stamp is the real time. Stamping
  before the delete makes the decision and the lock one statement.
- **Never claimed** while anything that must keep the bytes names the file
  (**`files.fn_item_bytes_held(p_item_id uuid) → boolean`**, internal, the one copy of the list):
  `projects.submission_files`, `finance.dispute_evidence`, a `finance.dispute_vaults` manifest, a
  `catalogue.product_versions` manifest, `finance.order_lines.asset_id`, an invoice's or a
  statement's PDF (`finance.invoices`, `finance.statements`) and a sent request's attachment
  (`ops.contact_request_attachments`), and a hold for preservation (`files.item_holds`: a picture
  the known-image match held, T&S H1, Decision #731). A legal hold of another kind joins that table
  as another reason (Decision #564 flag (e)). An account erasure asks the same list, plus a project's
  files and a held message's attachments (`org.fn_erasure_file_held`, IDENTITY ERA1, Decision #616).
- An erased person's files are claimed sooner, by `security.claim_erased_objects` (the erasure sweep,
  `security/Functions.md`): the same `purged_at` stamp and the same release, so the 30-day purge never
  takes them a second time.
- **`files.release_purge(p_item_ids uuid[]) → integer`** · service role only. Clears the stamp on a
  claimed row whose objects Storage refused, so the next run tries it again.
- The nightly `files-soft-delete-purge` job (`POST /api/files/cron/purge`, `OPS_CRON_SECRET`) runs
  them (`packages/backend/services/files/purge.ts`): claim, delete each bucket's objects through the
  Storage API, release what failed.
- The daily `files-av-rescan` job (`POST /api/files/cron/av-rescan`, `FILES_CRON_SECRET`; T&S SN1,
  SEC AV-3): as the service role, `services/files/av-rescan.ts` reads the
  `uploaded` rows whose `metadata.av.at` is within `av_rescan_days` and whose `metadata.av.db_version`
  is not the safety node's current one, rescans their bytes, refreshes `metadata.av` on a clean
  answer, and on a hit removes the object and its tiers and calls
  `files.quarantine_rescanned_file` (below), which quarantines the row and tells its owner. `npm run files:av-backfill` does
  the same, once, for rows with no `metadata.av`.
- The hourly `files-upload-sweep` job (`POST /api/files/cron/upload-sweep`, `FILES_CRON_SECRET`; T&S
  SN2, SEC V6, CAS F15) needs no function either: `services/files/upload-sweep.ts` marks `error`
  every quarantine row still `pending_upload` past `upload_pending_max_hours` or `scanning` past
  `upload_scanning_max_minutes` (only while it is still in that state), then deletes those rows'
  quarantine objects through the Storage API; a refused delete puts the rows back for the next run.

---

## 🔒 `files.hold_known_image(p_item_id uuid, p_matcher text) → boolean`

`VOLATILE` · `SECURITY DEFINER` · `search_path = ''` · `service_role` only (T&S H1, Decision #731;
Decision #340, ruling T5 ⚖️). The admission's one writer for a held upload
(`services/files/admission.ts` `settleAdmission`), reached only with `HASH_MATCH_LIVE` on, which
stays off pending counsel. In one transaction: an upload still mid-admission (`scanning`, in
`quarantine`) becomes `quarantined` with its object untouched and nothing about the match written
to the row its uploader reads; one [`files.item_holds`](Tables.md#-filesitem_holds) row records the
hold (`known_hash_match`, the matcher's name); and one `error` row in `ops.log_entries`
(`scope = 'files.hash_match'`, `client_id = 'hash-match:<id>'`) alerts operators with the file's id
and the matcher, never its name, a hash or a byte. Answers `true` when it held the file, `false`
when the row was not mid-admission in quarantine (nothing changes). Refusals: `22023` (a field
missing), `23514` (a matcher name the table refuses). When the call itself fails, the service parks
the row `quarantined` anyway and the object is still kept. Probe:
`supabase/probes/known_image_hold.sql`.

## 🦠 `files.quarantine_rescanned_file(p_item_id uuid, p_av jsonb) → boolean`

`VOLATILE` · `SECURITY DEFINER` · `search_path = ''` · `service_role` only (PRD-D16, Decision #732;
Decision #147 (d): nothing restricts a person silently). The rescan's hit door
(`services/files/av-rescan.ts`, for `files-av-rescan` and `npm run files:av-backfill`), called
once the object and its WebP tiers have left storage. In one transaction: a row still `uploaded`
becomes `quarantined` with `p_av`, the scan's record, as `metadata.av` (the rest of its envelope
kept); and its `owner_user_id` (the uploader, for a team's or business's file too) gets the
mandatory `file.quarantined` notice ([comms Tables.md](../comms/Tables.md)), which names the file
(its display name, at most 120 characters), never the signature, and opens `/files`. Only the flip
from `uploaded` sends it, so a file is told about once: a second call, or one on a row no longer
`uploaded`, answers `false` and sends nothing, and the service writes its `files.malware_scan`
warn row only on `true`. Refusals: `22023` (no file id, or a record that is not an object). Probe:
`supabase/probes/rescan_quarantine_notice.sql`.

## 🛡️ `files.fn_guard_macros_private()` → trigger

`BEFORE INSERT OR UPDATE` on `files.items` (`trg_files_items_macros_private`, `00001880`), for every
role, the service role included (T&S SN2, Decision #637; SEC AV-5, Decision #340 ruling T5): a row
whose `metadata ->> 'macros'` is `'true'` (written only by the admission sequence) cannot be
`visibility = 'public'`; the write raises `22023` `visibility: files with macros stay private`.
Private, restricted and link-only stay open. `setVisibility` refuses first with a 422 naming
`visibility`; this is the floor under every other writer. No column list, so a `metadata` change is
checked too. Probe: `supabase/probes/files_macros_private.sql`.

---

## 🔐 `files.fn_can_read(p_item_id uuid) → boolean`

`STABLE` · `SECURITY DEFINER`. **The** read predicate — one function, called by the RLS `SELECT`
policy on `files.items`, the `files.item_variants` read policy, the `comms.message_attachments`
INSERT check and the share route, so a read rule cannot be tightened in one place and left open in
the other (the `scheduling` refusal-function precedent).

**Grants a read:**

| Condition                                                                           |
| :---------------------------------------------------------------------------------- |
| `visibility = 'public'` — for a library file in a private bucket the bytes behind this arm are its screened Public copy, never the original (T&S SN3, `fn_reads_public_copy` below) |
| `owner_user_id = auth.uid()`                                                        |
| `owner_type = 'team'` and `org.is_active_team_member(owner_entity_id)`, while `member_access` is on — with it off, only `files.fn_entity_admin` (an owner or admin) (Decision #402) |
| `owner_type = 'business'` and `org.is_active_business_member(owner_entity_id)`, on the same terms |
| `owner_type = 'enterprise'` and `org.is_enterprise_member(owner_entity_id)`, on the same terms |
| `bucket_id = 'project'`, `source = 'supabase'` and `projects.has_project_access({project_id} path anchor)` (stored bytes only — a link or mount anchors nothing, SEC G9) |
| attached (`comms.message_attachments`) to a message `comms.can_read_message()` admits — a `link`-mode row only while the item is not `private` (Decision #401) |
| on a ticket (`projects.ticket_attachments`) the reader is a party to (`projects.fn_can_read_ticket_files`: its assignee, its client side, anyone on the project while the ticket is not suspended; no public-listing arm) — the doors that link one require the linker to read it already (Decision #679) |
| carried into a linked project from its source ticket (`projects.project_attachments` with `carried_by` set, written only by `projects.create_project`) and the reader has `has_project_access` or `can_review_project` on that project — an ordinary reference file gains nothing here (Decision #679) |
| a live `files.item_grants` row reaches the caller (`files.fn_item_grant_role`) while the item is not `private` (Decision #402) — the one arm entity and project rows share with personal ones |
| filed as dispute evidence (`finance.dispute_evidence`) and the reader is a party (`finance.fn_dispute_party`) or `security.is_admin()` |
| `purpose = 'contact'` (a `/contact` attachment, Decision #276), linked to a request (`ops.contact_request_attachments`), and the reader is `security.is_admin()` — a file its sender removed or never sent is not readable |

**The arms run top to bottom, and two of them end the evaluation.** An entity-owned row (`team` /
`business` / `enterprise`) answers with its membership (on the `member_access` terms above) or else a
live grant, and a row in the `project` bucket answers with `has_project_access` or else a live grant —
neither falls through to the message arm. So the message, ticket, carried, dispute-evidence and contact
arms only ever decide `owner_type = 'user'` rows outside the `project` bucket, and an entity's or a project's file
reaches someone outside only through a grant (Decision #402): a project's people always keep it,
because a project's files are the engagement's record.

The message arm (Decision #132) is what lets the person a chat file was SENT to read it: a chat
upload lands in the sender's own `personal` library, private, so no other arm admits the recipient
— the link row was visible and the file behind it was not. It cannot be used to reach somebody
else's asset, because the INSERT policy on `comms.message_attachments` requires the linker to
pass `fn_can_read` for the file already.

**Copies and link shares (Decision #401).** A row's `mode` says how the file rode the message. A
`copy` grants the read for as long as the message is readable, as every attachment always has. A
`link` shares the sender's own file in place and grants it only while `visibility <> 'private'`:
sending one raises a private file to `restricted` (`files/link-shares.ts`, under the sender's JWT and
the owner-only UPDATE policy), and the owner setting it back to `private` stops every link share at
once. No UPDATE policy exists on `comms.message_attachments`, so a stored `link` row can never be
rewritten into a permanent `copy`.

The dispute-evidence arm (Decision #212) is the same shape: evidence is uploaded into its sender's
private library, and the counterparty and the auditor must open it. Filing cannot widen it —
`finance.respond_to_dispute` files only the caller's OWN uploaded files. While the dispute is live the
file cannot be soft-deleted (`trg_files_items_guard_evidence`, `finance.fn_guard_evidence_file`).

**Does not grant a read, deliberately:** `visibility = 'link'`. The opaque **slug** is the
credential, not the item id. If `link` returned true here, any signed-in user could enumerate every
link-shared asset on the platform with a bare `SELECT * FROM files.items`. The share route resolves
slug → item through `files.fn_resolve_share()`, which takes the slug as **input** and carries the
revoked / expired / exhausted predicate, and only then serves the bytes.

A soft-deleted row (`deleted_at IS NOT NULL`) is never readable. An unparseable project path anchor
returns `false` — a malformed anchor is not an authorization.

**Two functions since T&S SN3.** `fn_can_read` reads the row, answers the deleted and public arms,
and hands every other arm to `files.fn_can_read_privately(files.items)` on the row it already read.
The answer is unchanged; the split lets `fn_reads_public_copy` ask the private arms alone.

## 🪞 `files.fn_reads_public_copy(p_item_id uuid) → boolean`

`STABLE` · `SECURITY DEFINER` · `authenticated` and `service_role` (T&S SN3; Decision #340 ruling
T3 (a), #621 (B)). True when the item is a live `library` file, `visibility = 'public'`, stored in a
private bucket (`storage.buckets.public` false), and `fn_can_read_privately` does not admit the
caller: the public arm is the only one that lets them in. The media proxy (`live-objects.ts`) then
serves the file's `public_copy` (and the original's tiers, re-encoded at ingest), never the original;
with no copy cut, nothing. An anonymous caller always gets the copy, so `anon` never calls it. A
rendition or a seeded object in a public bucket is published already and answers false. Probe:
`supabase/probes/publication_screenings.sql`.

## 🧪 `files.record_publication_screening(p_item_id, p_purpose, p_verdict, p_scores, p_model_versions, p_actor_user_id, p_notify, p_suggestive) → uuid`

`VOLATILE` · `SECURITY DEFINER` · `service_role` only. The publication gate's only writer
(`services/media/publication-gate.ts`, T&S SN3, EPI §6.3): inserts one `files.publication_screenings`
row per answer the node or Sightengine gave (T&S SN4: `model_versions` `{sightengine: …}`, `scores` its
labels per frame), and, when `p_verdict = 'flagged'` with categories in `p_notify`
(`nudity`, `contact_details`, and since SN4 `violence`, `hate_symbols`), sends the mandatory `publication.refused` correction notice to the
person who asked, in the same transaction, naming what was found and where the picture was going
(`comms.fn_notify`, entity `files.items` / the file). The gate passes categories on the one flagged
verdict that refuses a publication, so an animation screened twice sends one notice. Refusals:
`22023` (a field missing), `23514` (an unknown purpose or verdict), `23503` (no such file).
`p_suggestive` (`DEFAULT false`, Decision #686) is the verdict's suggestive mark, stored in
`suggestive`; `suggestive` in `p_notify` is the refusal of a publisher under 18 and reads "suggestive
content" in the notice.

## 🔞 `files.fn_is_suggestive(p_item_id uuid) → boolean` · `files.fn_withholds_suggestive() → boolean`

The owner's rule (2026-12-03), applied to the public zone (Decision #686): explicit or suggestive
content is never shown to anyone under 18. Explicit pictures never publish; a suggestive one
publishes **marked**, and these two decide who is shown it.

- `fn_is_suggestive` · `STABLE` · `SECURITY DEFINER` · `service_role` (+ the definer reads). True
  when a `files.publication_screenings` row with `suggestive` names the item or the library original
  it was cut from (`derived_from_id`), so an avatar, a showcase slot, a listing picture, a group photo
  or a Public copy cut from a marked original is marked. A fact about the picture, the same for every
  viewer. Not granted to clients: it answers for any id, a private one included.
- `fn_withholds_suggestive` · `STABLE` · `SECURITY DEFINER` · `authenticated` · `service_role`.
  `org.fn_is_minor(auth.uid())`: the caller is signed in and not provably 18 by their stored date of
  birth (failing closed for an identity with none). Never a request flag or a token claim. A
  signed-out caller and the service role are no person and answer false (#686 flag (a)). The shared
  reads ask it once per request, under the viewer's own session, for their viewer pass
  (`services/files/suggestive-media.ts`).
- `fn_public_suggestive` · `STABLE` · `SECURITY DEFINER` · `anon` · `authenticated` ·
  `service_role`. `fn_is_suggestive` for a picture that is `public` and live, false for anything
  else, so it tells a guest nothing about a private file. `org.profiles_index` projects it as
  `avatar_suggestive` · `banner_suggestive` · `showcase_suggestive` (a view's function calls run as its
  reader, so both client roles hold it).
- `fn_withheld_from_caller` · `STABLE` · `SECURITY DEFINER` · `anon` · `authenticated` ·
  `service_role`. `fn_public_suggestive(item) AND fn_withholds_suggestive()`: false for every guest.
  `org.profiles_index` joins an avatar, banner or showcase picture only when it is false, so a read made
  under a withheld viewer's own session projects no bucket or path for it; the media proxy
  (`services/files/live-objects.ts`) refuses a Public picture's bytes when it is true.

`fn_public_media_ref` answers `NULL` for a marked picture when `fn_withholds_suggestive()` is true,
and otherwise adds `"suggestive": true` to a marked picture's reference. Probe:
`supabase/probes/suggestive_media.sql`.

---

## 👥 Who else may open a file (Decision #402)

`files.fn_item_grant_role(p_item_id)` · `STABLE` · `SECURITY DEFINER`. The role of the strongest live
grant that reaches the caller — named to them, to a team or business they are an active member of, or
to a project `projects.has_project_access` admits them to — or `NULL`. It does not read the tier:
`fn_can_read` and the two RPCs below count a grant only while the file is not `private`.

`files.fn_entity_admin(p_owner_type, p_entity_id)` · `STABLE` · `SECURITY DEFINER`. An active `owner`
or `admin` of the team or business (`role`, kept in step with `role_id` by `org.fn_member_role_sync`),
or `org.is_enterprise_member(…, 'admin')`. They read every file of the library whatever its
`member_access`.

`files.get_item_access(p_item_id) → jsonb` · `STABLE` · `SECURITY DEFINER`. For anyone who can read
the file: its `visibility`, the caller's `standing` (`owner` · `editor` · `viewer`) and its `container`
(`personal`; `entity` with its name and `memberAccess`; `project` with its title). The live grants
with their cards (`files.fn_grantee_card`) and the `ownerId` (so a picker never offers the owner) go to
the owner and editors only, and `messageShares` (the
`link`-mode `comms.message_attachments` rows) to the owner only. `PF404` for a file the caller cannot
read. The service adds the owner's live share link.

`files.set_item_access(p_item_id, p_visibility, p_member_access, p_grants) → void` · `VOLATILE` ·
`SECURITY DEFINER`. One save, one transaction. A `NULL` argument is left alone; `p_grants` is the
complete list afterwards (≤ 50), so a live grant missing from it is revoked by stamping
`revoked_at` / `revoked_by`, and a role change updates the live row in place. A named person in a block
with the caller or the file's owner is refused `PB403` (`org.fn_refuse_if_blocked`, `share`; Decision
#749, PJ-78). The rules, checked here because the function writes past RLS:

| Change                         | Who                                   | Refused with |
| :----------------------------- | :------------------------------------ | :----------- |
| `visibility`, `member_access`  | the owner (`owner_user_id`)           | `42501`      |
| the grants                     | the owner, or an editor while the file is not `private` | `42501` |
| `member_access` on a personal file | nobody                            | `22023`      |
| a NEW grant to a person        | they exist in `org.users_public` and are not the owner | `22023` |
| a NEW grant to a team / business / project | the caller is an active member / has project access | `22023` |
| a duplicate grantee, a list over 50 | nobody                           | `22023`      |
| a malformed kind, role or id   | nobody                                | `22P02`      |

A grant kept from before is not re-checked, so an editor can keep the owner's grant to a team the
editor is not in. Only a stored upload (`source = 'supabase'`) takes grants, and an archived entity's
library is refused (`42501`) as the guard trigger would, since a definer write does not fire it.

**Who is told (Decision #570, #402 (d) ruled).** A NEW person grant writes one `file.shared` notice to
that person through `comms.fn_notify` (the file as its entity, the sharer as actor, "{name} shared a
file with you", the file's name as body; digestible, opening `/inspect/{slug}`, passed as the notice's
action URL since the catalogue's uuid template went, Decision #563), unless the save leaves
the file `private`, where a grant opens nothing. A change of level, a removal and a team, business or
project grant tell nobody: a group's members find the file in `list_shared_with_me`. **A tier drop**
to `private` or `restricted` revokes every live share link to the file in the same transaction
(`trg_files_items_revoke_links_on_tier_drop`, below); the service asks the owner first (409
`links_would_stop` with the count, then `stopLinks`).

`files.list_shared_with_me(p_limit integer DEFAULT 100) → TABLE(item_id, slug, name, mime_type, size_bytes,
role, via_kind, via_name, shared_by, shared_by_name, shared_at)` · `STABLE` · `SECURITY DEFINER` ·
`authenticated` only (Decision #570). Every file that reaches the caller through a live grant: one
naming them, or one to a team or business they are an active member of or a project they are on. One
row per file, through the grant that names the caller if there is one, else the strongest; newest grant
first; capped at 200. The caller's own files, deleted or unsettled ones, and any `fn_can_read` refuses
(a grant counts only while the file is not `private`) are left out. A definer because `item_grants`
shows a grant only to the file's owner and the person it names. `/files?source=shared` reads it.

`files.list_shared_with_entity(p_kind grantee_kind, p_entity_id uuid, p_limit integer DEFAULT 100) →
TABLE(item_id, role, shared_by, shared_by_name, shared_at)` · `STABLE` · `SECURITY DEFINER` · `authenticated`
only (Decision #723). The console drive's **Shared with {entity}** mount: every file a live grant opens
to the team or business itself — not to one of its members by name, not to a project it is on — for an
active member of that entity; anyone else, and a `p_kind` that is neither `team` nor `business`, gets
no rows. One row per file (its newest live grant to the entity), newest first, capped at 200. A file
the entity owns, deleted or unsettled ones, and any `fn_can_read` refuses the caller are left out. Ids
and the grant's facts only: the service reads each row under the caller's own session. A folder
cannot be granted, so the mount lists files. A definer for `list_shared_with_me`'s reason.

`files.list_entity_projects(p_kind text, p_entity_id uuid) → TABLE(project_id, slug, title, status,
created_at, updated_at)` ·
`STABLE` · `SECURITY DEFINER` · `authenticated` only (Decision #723). The console drive's **Project
files** mount: the projects a team delivers (a stage assignment the team holds, not declined or
cancelled) or a business commissions (`client_business_id`, past draft), never an archived one for
either kind: the same rules as `org.get_workspace_detail`'s `projects` and
`org.get_workspace_projects`, for an active member only; at most 100, live before
completed, most recently updated first. The files under each are read by the service under the
caller's session, so a member who cannot open a project's files sees its folder empty. A definer
because `projects.stage_assignments` shows a seat to the project's people, not to the team's members.

`files.fn_revoke_links_on_tier_drop()` · trigger · `SECURITY DEFINER`. Stamps `revoked_at` on every
live `share_links` row of the file whose `visibility` just went to `private` or `restricted`; the row
stays, and raising the file again leaves the link dead.

`files.list_access_targets(p_query, p_limit) → jsonb` · `STABLE` · `SECURITY DEFINER`. The caller's
active, non-archived teams and businesses and the non-archived projects they are on (gathered from
ownership, participation, live stage assignments and cohort seats, each confirmed through
`projects.has_project_access`), with their cards, narrowed by a case-insensitive substring and capped
at 50. People come from the messaging contact search instead.

`files.fn_storage_object_withheld(p_bucket, p_name)` · `STABLE` · `SECURITY DEFINER`. True when the
object is the original or a WebP tier of a file with `member_access` off that `fn_can_read` does not
admit the caller to. The `workspace` storage policy refuses such an object; a definer because the row
it looks for is the one the caller's RLS hides.

---

## 📎 Files a buyer's answer carries to a seller (MARKETPLACE SC13)

Decisions #639 (1) and #648. A buyer question may take one to five files (`@projective/types/services`
`file` kind). The buyer uploads each to their own library at the Link tier with no share link minted
(`purpose: "intake"` on the upload handshake, the `intake` admission policy), and the answer stores
`[{ fileId, name }]` under the question's id. The fat service checks every id is the buyer's own
finished upload before it writes an answer (`packages/backend/services/files/intake-answers.ts`).

**When the answer reaches the seller**, `files.fn_answer_files_trigger` writes one viewer grant per
file to them, tagged `source_table` / `source_id`:

| Answer store                         | Reaches the seller when                        | Seller (grantee)                                   | Author (owner of the files) |
| :----------------------------------- | :--------------------------------------------- | :------------------------------------------------- | :-------------------------- |
| `marketplace.quote_requests.answers` | the request is written                         | the listing's team, else `host_user_id`            | `requester_user_id`         |
| `projects.project_invitations.answers` | a `pending` invitation is written            | `target_user_id`                                   | `inviter_user_id`           |
| `projects.service_instantiations.intake_answers` | the request is written (Add to Projects, or a One-Off or Task paid at checkout) | the engagement's team, else its `owner_user_id` | `owner_user_id` |
| `finance.order_lines.intake_answers` (a session line) | its paid seat (`projects.cohort_memberships`) is written | the session's team, else its owner | the seat's `user_id` |
| `projects.project_applications.screening_answers` | the application is written (withdrawn on `rejected` or `withdrawn`) | the project's team, else its `owner_user_id` | `applicant_user_id` |

A basket line never reaches anyone. `files.fn_share_answer_files` shares only files the author owns in
their own library (`owner_type = 'user'`), stored (`source = 'supabase'`) and not deleted, so an id the
answers name that is somebody else's shares nothing; a live grant already there for that seller (a
hand-made one, or one an earlier answer made) is left as it is (`ON CONFLICT … DO NOTHING` on the live
index). Under #402 the grant opens the file while it is not `private`.

**A withdrawal** (`quote_requests.status` → `withdrawn`, `project_invitations.status` → `revoked`,
`project_applications.status` → `rejected` or `withdrawn`)
runs `files.fn_revoke_answer_files`: each live grant that answer made is revoked in the author's name,
unless another open answer still carries the same file to the same seller, which then takes the grant
over (its `source_*`). A grant the owner made by hand never follows an answer, and `set_item_access`
clears `source_*` when the owner changes a grant's role.

**The delete guard** (`trg_files_items_guard_answer_file`, #648 (1c)). The owner cannot soft-delete a
file while an open answer carries it (`files.fn_open_answer_uses`): a quote request `sent` or
`answered`, an invitation `pending`, an instantiated engagement not `completed`, `cancelled` or
`archived`, a session seat still `active`, a project application still `pending` (Decision #779). `PS409` with the sentence the library shows (`removeAssets`
answers it as a 409). The guard counts only a write the client role makes (`current_user =
'authenticated'`, read in an invoker trigger), so the account erasure, the retention sweeps and every
server path pass: an erasure never waits on a request a seller never answers. Its one lookup,
`files.fn_answer_file_in_use`, answers `false` for a file the caller does not own.

Probe: [`intake_file_answers.sql`](../../../supabase/probes/intake_file_answers.sql).

---

## 🚦 `files.fn_check_storage_quota()`

`RETURNS trigger` · `SECURITY DEFINER`. `BEFORE INSERT OR UPDATE OF size_bytes ON files.items`.

> ⚠️ **Ships FAIL-OPEN.** While `security.platform_params.storage_quota_enforced` is `false` — its
> seeded value — this function returns without raising. It is one of two
> fail-open enforcement switches left, with `footprint_caps_enforced` (proposals refuse since Decision #772). Flipping
> it starts **refusing uploads** on a live tenant and is a deliberate human decision, never a side
> effect of running a migration.

- Returns immediately for `source <> 'supabase'` (mounted and link assets cost us nothing), for a
  soft-deleted row, and for a `quarantined` / `error` row — the rollup does not count those, and the
  gate and the rollup must agree on what counts, or a refusal could itself be refused for quota.
- Resolves the ceiling through `finance.fn_effective_limit(..., 'storage_megabytes')`, so plan ×
  standing × grant resolution and the `NULL = unlimited` convention live in one place.
- **Units.** The entitlement is **mebibytes**; the rollup is **bytes**. The conversion happens here,
  once, and nowhere else. `plan_entitlements.limit_value` is `integer` and 25 GB in bytes is
  26,843,545,600 — an int4 overflow — so the ladder is never denominated in bytes anywhere.
- On `UPDATE` only the **delta** counts as new capacity (the old size is already in the rollup); on
  `INSERT` the whole file does — and so does an `UPDATE` of a row the rollup had released.
- The used total is the rollup's, so it holds the WebP tiers of the owner's images. A tier itself is
  never gated: the pipeline writes it after its asset was admitted, and the next upload pays for it.
- Raises `check_violation` when exceeded.

**Known limit, inherited from the same design:** once enforcement is on, the `RAISE` aborts the
transaction and would roll back any denial telemetry written moments earlier in the same statement
(Postgres has no autonomous transactions). A denial under active enforcement must be recorded by the
**app** layer catching the `check_violation`.

---

## 🎟 `files.fn_resolve_share(p_slug text) → TABLE(…)`

`STABLE` · `SECURITY DEFINER` · `EXECUTE` to **`anon`**, `authenticated`, `service_role`.

Resolves a share slug to its target, or returns **nothing**.

```sql
RETURNS TABLE (
  share_id uuid, item_id uuid, folder_id uuid,
  visibility files.file_visibility,
  expires_at timestamptz,
  downloads_remaining integer   -- NULL when download_limit IS NULL (unlimited)
)
```

### It exists instead of an `anon SELECT` policy on `files.share_links`, and that is not stylistic

RLS filters **rows**. It cannot require that the caller **already knew the slug**. Granting `anon`
`SELECT` on the table plus the obvious liveness predicate would let any anonymous visitor run

```sql
SELECT slug FROM files.share_links;
```

through PostgREST and harvest **every live share credential on the platform**. The slug _is_ the
credential, so it must be an **input**, never an output of an unfiltered read — an enumerable
credential is not a credential, and revocation becomes meaningless.

Same structural discipline as `integrations.connection_secrets`: RLS on, **no** visitor policy,
**no** visitor table grant, and one sanctioned operation exposed as a definer function. `EXECUTE` to
`anon` grants nothing on its own, because holding it without holding a slug returns zero rows.

### The visitor-facing liveness predicate lives here

```sql
WHERE s.slug = p_slug
  AND s.revoked_at IS NULL
  AND (s.expires_at IS NULL OR s.expires_at > now())
  AND (s.download_limit IS NULL OR s.download_count < s.download_limit)
  AND (s.item_id IS NULL OR EXISTS (
        SELECT 1 FROM files.items i WHERE i.id = s.item_id AND i.deleted_at IS NULL
          AND i.visibility IN ('link', 'public')))
```

so a route that forgets to check **cannot resurrect a revoked link**. The last clause is easy to
miss and matters: a share of a **soft-deleted** asset resolves to nothing, because a link outliving
its target would otherwise present as a broken download rather than an honest 404. Nor does a link
open a file on Only you or Specific people (Decision #570, re-ruling #402 (k)): lowering the tier
revokes the file's links through `fn_revoke_links_on_tier_drop`, and a link minted on a file already
below Anyone with the link never opened it. A folder link is not tied to the folder's tier.

It has exactly one other copy: `fn_record_download`'s guarded `UPDATE` (service role only, below)
re-tests revoked / expired / exhausted in the same statement that spends the download, and checks the
file's own liveness separately rather than through the last clause.

### What it does not do

- **It never returns the bytes, and never a signed URL.** Minting a download URL stays a server
  decision so the download can be counted and audited into `files.download_events` — a function that
  handed back a URL would make the audit optional. Bytes reach a browser only through the server
  door in [Storage.md](Storage.md) §The upload pipeline: the `/api/media/proxy/[fileId]` stream
  (Decision #161(A); the old `/api/files/object/[id]` redirect is a `308` to it since ASSET phase 1,
  #SC9P1). It resolves a share slug through this function's liveness predicate and **never counts a
  read** — only an explicit Download recorded via
  `fn_record_download` moves `download_count`, so a `download_limit` bounds recorded downloads, not
  views or streams (flagged in Decision #161).
- **It does not re-check ownership.** By the time it runs, the slug has already been accepted as the
  credential. That is exactly why the `WITH CHECK` ownership arm on the `share_links` policy is
  load-bearing (see [Policies.md](Policies.md)) — this function will faithfully resolve a **forged**
  link, so forgery has to be impossible at write time.
- **It does not distinguish its failures.** All four failure modes return zero rows. The
  client-facing `ShareResolution` union (`not_found` / `expired` / `revoked` / `exhausted`, in
  `@projective/types/files/sharing.ts`) exists so the **service** can log and meter them; the route
  maps all four to the same 404 with the same body, because telling an anonymous caller _"this link
  expired"_ rather than _"no such link"_ confirms a link existed — precisely the fact a scanner
  probes for.

---

## 🎲 `files.fn_mint_share_slug() → text`

`VOLATILE` · not definer. Mints the opaque, URL-safe share token.

The slug **is** the credential for a `link`-visibility asset, so it is never derived from the item
id, the filename or a counter — anything guessable would make revocation meaningless.

> **Deviation, deliberate and flagged.** The specification called for `gen_random_bytes(16)`
> (pgcrypto). pgcrypto's home schema is not stable across environments — a from-scratch
> `CREATE EXTENSION pgcrypto` puts it in `public`, hosted Supabase puts it in `extensions` — so no
> single qualified reference works under `SET search_path = ''`, and relaxing the search_path would
> weaken every other function in the file by example. `gen_random_uuid()` is a `pg_catalog` builtin
> backed by the same CSPRNG; two of them yield 244 bits, of which 24 bytes (**192 bits**) are taken
> and base64url-encoded. Strictly more entropy than 128 bits, and portable.

---

## 🖼 `files.fn_public_media_ref(p_item_id uuid) → jsonb`

`STABLE` · `SECURITY DEFINER`. The projection every public surface reads an image through — the
profile hero, a showcase slide, the nav's account button, a roster row, a message sender.

Returns `NULL` for anything that is not **public**, not **live** (`deleted_at`), not **stored by us**
(`source = 'supabase'`) or not yet **through the pipeline** (`status = 'uploaded'`), so a caller
renders the honest absence (an initials avatar, no slide) instead of a URL a visitor cannot load.
Otherwise:

```json
{
  "id": "…", "bucket": "avatars", "path": "{owner}/avatar/{rendition}/full.webp",
  "mime": "image/webp", "purpose": "avatar",
  "width": 207, "height": 207, "duration_ms": null,
  "blurhash": "LKO2?U%2Tw=w]~RBVZRi};RPxuwH", "color": "#8a6f5c",
  "variants": { "sm": { "bucket": "…", "path": "…/sm.webp", "width": 96, "height": 96, "mime": "image/webp" }, "md": {…}, "lg": {…} }
}
```

**Storage REFERENCES, never URLs.** A URL is a deployment fact (the public storage host), built
once in `packages/backend/core/storage-url.ts`; the database stays portable across environments. The
numbers are read defensively (`^[0-9]{1,6}$` before the `integer` cast for width / height,
`^[0-9]{1,10}$` before the `bigint` cast for `duration_ms`) because `metadata` on older rows is a
client-extracted document and one malformed value must cost that field, not the whole profile read.
Definer because the caller may be anonymous and the item row is not theirs to read — the
visibility test is what makes that safe: nothing it returns is not already world-readable.

**The suggestive mark (Decision #686).** A picture `files.fn_is_suggestive` marks is `NULL` for a
caller under 18 (`files.fn_withholds_suggestive()`), the same honest absence, so every read that runs
under the viewer's own session withholds it with no change of its own. Any other caller gets
`"suggestive": true` in the reference (present only when marked), so a read shared across viewers or
run as the service role can drop it for a viewer under 18 in its own viewer pass. Not
granted to any client role directly; clients reach it through `get_public_media`, `org.get_party_cards`
and the profile reads. Its Zod mirror is `MediaRefSchema` (`@projective/types/files`).

## 🗂 `files.get_public_media(p_ids uuid[]) → TABLE(id uuid, ref jsonb)`

`STABLE` · `SECURITY DEFINER` · granted to `anon`, `authenticated`, `service_role`. The batch door
for readers that hold file ids rather than a profile — a project roster resolving team and business
marks, for instance. De-duplicates, drops NULLs and reads at most **500** ids per call
(`p_ids[1:500]`); an id that resolves to nothing public comes back with a `NULL` ref, so a caller
can tell "asked and absent" from "never asked". `packages/backend/services/files/public-media.ts`
(`fetchPublicMedia`) is its one caller-side wrapper and never throws — a failed lookup costs
pictures, not the page.

## 🛂 `files.fn_guard_pipeline_columns()`

`RETURNS trigger` · not definer · bound `BEFORE INSERT OR UPDATE ON files.items`
(`trg_files_items_guard_pipeline`).

The row-level policies let an owner write their own rows, and a row-level policy cannot tell a
rename from a forgery: without this an owner could INSERT a row saying `status = 'uploaded'`,
`bucket_id = 'avatars'`, `purpose = 'avatar'` for an object that never went through the quarantine
scan, and every reader that trusts "uploaded" would serve it. So the columns that describe the
**bytes and their processing** belong to the server. It decides by `current_user` — `anon` and
`authenticated` are judged; the service role (the upload pipeline) and definer functions pass.

- **Either operation — the library** (Decision #314): an **archived** team, business or enterprise
  library is read-only, so no row is written into it or out of it (`42501` "an archived library is
  read-only", [`fn_library_archived`](#-filesfn_library_archivedp_owner_type-filesowner_kind-p_owner_entity_id-uuid--boolean),
  closing #306 (h)); and a row's `folder_id`, when set on INSERT or changed with its library on
  UPDATE, must be a live native folder of the row's **own** library (`42501` "a file is filed only
  into a live native folder of its own library", [`fn_folder_in_library`](#-filesfn_folder_in_library--boolean)).
- **INSERT:** a client row must be `purpose = 'library'` with no `derived_from_id`
  (`42501` "renditions are written by the media pipeline only"); a `supabase`-sourced row must
  start `pending_upload` in `quarantine` (`42501` "an upload starts pending in quarantine"); it names
  no promotion target — `target_path` NULL and `target_bucket` NULL or the contact pipeline's
  `'contact'` (`42501` "an upload's destination is the pipeline's to choose"); and a
  client never inserts a **mounted** row — a connector `source`, or any row carrying
  `source_connection_id` / `external_file_id`, is refused (`42501` "a mounted asset is written by
  the connector service only", Decision #313). A **link** starts `link_scan_status = 'pending'` with
  no `link_scanned_at`, `link_favicon_url`, `link_image_url`, `link_title` or `link_description` —
  what the scan
  concluded and read from the page is the scan's to write (`42501` "a link starts pending",
  Decision #314); its synthetic address is fixed at `bucket_id = 'link'`, `storage_path = id::text`
  (`linkStorageAddress`, `@projective/types/files`; `42501` "a link is stored at bucket link under its
  own id", SEC G9), so a forged link cannot claim a `project` path and surface in that project's files — and a non-link row carries no `link_*` column at all (`42501` "only a link
  carries a link facet").
- **UPDATE — the bytes:** a client may not change `status`, `bucket_id`, `storage_path`,
  `target_bucket`, `target_path`, `mime_type`, `size_bytes`, `metadata`, `content_hash`,
  `hash_algo`, `hash_sampled`, `original_name`, `category`, `source`, `purpose` or
  `derived_from_id` (`42501`; the middle three since Decision #314 — what the pipeline derived from
  the bytes is fixed once written).
- **UPDATE — what the server attests** (Decisions #313, #314): nor `link_url`, `link_domain`,
  `link_title`, `link_description`, `link_favicon_url`, `link_image_url`, `link_scan_status`,
  `link_scanned_at`
  (re-pointing a scanned link, calling one `safe`, or rewriting what its page said would launder a
  URL past the scan), `share_slug`, `download_count`, or a mount's `source_connection_id` /
  `external_file_id` / `external_parent_id` / `external_web_url` / `external_etag` — the ids a
  future sync job will act on with a stored credential (`42501`).
- **UPDATE — a mounted row** (Decision #314): it mirrors its provider, so its `display_name`,
  `folder_id`, `visibility`, `owner_type` and `owner_entity_id` are the connector service's
  (`42501` "a mounted asset mirrors its provider"); its owner keeps the star, the archive flag and
  the soft-delete stamp. On a native row the presentational columns — name, folder, visibility,
  star, archive flag, soft-delete stamp — stay editable.

Who writes the guarded columns, which is why the guard can refuse them without breaking a flow
(verified by a 52-case rolled-back probe as real seed members of a live team, 2026-10-21, then by
the real `attachLink` against the shared DB): `attachLink` (`services/files/live-library-writes.ts`)
inserts the link `pending` under the caller's session and the **service role** then writes the
verdict, scan time, favicon, title and description onto that one still-`pending` row;
`original_name` / `category` / `hash_sampled` are declared at the upload INSERT and re-derived only
by the service-role promotion; `download_count` moves only inside `fn_record_download`, called with
the service-role client; nothing writes `files.items.share_slug` at all (share slugs are minted
app-side into `files.share_links.slug`, and `fn_mint_share_slug` has no caller); no mount is written
yet. Every SQL function that writes `files.items` (`org.set_profile_avatar`, `org.save_showcase`,
`comms.set_group_photo`, `ops.discard_contact_attachment`, `ops.fn_claim_stale_contact_attachments`,
`fn_record_download`) is a definer and passes.

The media pipeline that DOES write those columns is `packages/backend/services/media/` (quarantine
claim → magic-byte sniff → decode → WebP tiers → promote), running as the service role; see
[Storage.md](Storage.md#the-upload-pipeline).

---

## 🧭 `files.fn_folder_in_library(…) → boolean`

`(p_folder_id uuid, p_owner_type files.owner_kind, p_owner_entity_id uuid, p_owner_user_id uuid)` ·
`STABLE` · `SQL` · **not** definer · `EXECUTE` to `anon` and `authenticated` (both guards call it as
the client's own role) · Decision #314.

True when `p_folder_id` is a live (`deleted_at IS NULL`), **native** (`source = 'supabase'`) folder
of the named library: same `owner_type`, same `owner_entity_id`, and — for a personal library only —
the same `owner_user_id`. The rule is **library, not creator**: in a team, business or enterprise
library any member's folder qualifies, so members file into each other's folders, while a personal
library is its one owner's. **Native**, because a mounted folder mirrors a provider directory: a
client row filed into it would be a local file posing as the provider's (only the connector service,
as the service role, parents rows under a mount).
INVOKER, so a client only ever matches a folder its own `files.folders` read policy shows it; a
foreign public folder is visible but is another library, and fails.

## 🗂 `files.fn_guard_folder_columns()`

`RETURNS trigger` · not definer · bound `BEFORE INSERT OR UPDATE ON files.folders`
(`trg_files_folders_guard`) · Decision #314.

The folders policies check who writes a row and which library it names, never what it says. Like
the items guard it judges only `anon` / `authenticated`; the service role (a future connector sync)
and definers pass. For a client:

- **Archived library:** as on `files.items`, nothing is written into or out of one.
- **INSERT:** only native folders — `source = 'supabase'` with no `source_connection_id`,
  `external_folder_id` or `external_parent_id` (`42501` "a mounted folder is written by the connector
  service only") — and no `share_slug` (`42501` "a share slug is minted by the server only").
- **UPDATE:** `source`, `source_connection_id`, `external_folder_id`, `external_parent_id` and
  `share_slug` never change (`42501`). A **mounted** folder's `name`, `parent_folder_id`, `path`,
  `visibility` and library are the connector service's (`42501` "a mounted folder mirrors its
  provider").
- **Shape, on INSERT and whenever the parent, path or library changes:** a root folder has
  `path = '{}'`; any other's parent must pass `fn_folder_in_library` (`42501` "a folder sits only
  inside a live native folder of its own library" — which also refuses a deleted or mounted parent);
  a re-parent may
  not land inside the folder's own subtree (`42501` "a folder cannot be moved inside itself"; the
  ancestor walk is a `UNION` recursion, so it terminates even on a pre-existing loop); and `path`
  must equal the parent's `path` plus the parent's `name` (`42501`) — exactly what `createFolder`
  computes, so the breadcrumb trail and `/files/*` addresses are the real ancestry.

A rename of a native folder alone is not a reshape and is allowed; nothing cascades a rename into
descendants' `path` today (no service renames a folder yet).

## 🗄 `files.fn_library_archived(p_owner_type files.owner_kind, p_owner_entity_id uuid) → boolean`

`STABLE` · `SQL` · **definer** · `EXECUTE` to `anon` · `authenticated` · `service_role` ·
Decision #314 (closes #306 (h)).

True when the library is a team, business or enterprise whose `status` is `archived` **and** the
caller is an active member of it (`org.is_active_team_member` · `org.is_active_business_member` ·
`org.is_enterprise_member`); a personal library is never archived. Definer because
`org.business_profiles` has no member read policy; the membership arm means it says nothing about
an entity the caller is not part of — a non-member is refused by `fn_owns_library` regardless. Both
guards call it for the row's new library and, on UPDATE, its old one, so an archived library keeps
its rows readable and accepts no new or changed row from a client.

## 🧱 `files.fn_guard_hard_delete()`

`RETURNS trigger` · not definer · bound `BEFORE DELETE` on `files.items`
(`trg_files_items_guard_delete`) and `files.folders` (`trg_files_folders_guard_delete`) ·
Decision #314.

Nothing in this schema is hard-deleted by the app (root `CLAUDE.md` §5): a delete stamps
`deleted_at`, so a restore, an audit and the quota rollup stay coherent. The owner-only DELETE
policies ("Users can delete own files" / "… folders", `00002011`) would still let a direct PostgREST
call erase a row outright — including a row of an archived library or a mounted row, both of which
the guards above hold read-only. So a client's DELETE raises `42501` "nothing is hard-deleted; a
delete sets deleted_at"; the service role and definer functions pass (`RETURN OLD`). No app path
issues one: no service, route or SQL function hard-deletes either table.

---

## 🏷 `files.fn_owns_library(p_owner_type files.owner_kind, p_owner_entity_id uuid) → boolean`

`STABLE` · `LANGUAGE sql` · not definer. The **write** twin of `fn_can_read`'s ownership arms, called
by the `items` / `folders` INSERT and UPDATE policies' `WITH CHECK`:

| `owner_type`   | Passes when                                                       |
| :------------- | :---------------------------------------------------------------- |
| `user`         | `owner_entity_id IS NULL` (a personal row names no entity)        |
| `team`         | the entity is set and `org.is_active_team_member(entity)`         |
| `business`     | the entity is set and `org.is_active_business_member(entity)`     |
| `enterprise` | the entity is set and `org.is_enterprise_member(entity)`        |

Those policies used to check only `owner_user_id = auth.uid()` — who **created** the row — and never
whether the creator belonged to the library they filed it into. Verified by execution before it was
closed: any signed-in user could plant a link or a folder in another team's library, where every
member would see it as their own team's file. Not definer: the membership helpers already are.

## 🧹 `files.fn_manages_library(p_owner_type files.owner_kind, p_owner_entity_id uuid) → boolean`

`STABLE` · `SECURITY DEFINER` · `EXECUTE` to `authenticated` (**not** `anon`). True when the library
is a team's, business's or enterprise's, the caller is an active owner or admin of it
([`fn_entity_admin`](#-who-else-may-open-a-file-decision-402)), and it is not archived
(`fn_library_archived`). A personal library answers false: its mounts are its owner's own. It
answers only about the caller, so it discloses nothing. The hub asks it once per page, only when
the page holds someone else's mount, to offer "Remove from Library" (`canUnmount`); `unmount_items`
asks it again per row. The owner's ruling 2 on Decision #568: whoever governs a library may take
any member's connected-drive file out of it, so a mount does not outlive the member who added it.

## 🧹 `files.unmount_items(p_ids uuid[]) → SETOF uuid`

`VOLATILE` · `SECURITY DEFINER` · `EXECUTE` to `authenticated` (**not** `anon`). Stamps `deleted_at`
on each named row that is a mount (`source` is neither `supabase` nor `link`), still live, in a
library that is not archived, when the caller either added it and still belongs to that library
(`fn_owns_library`) or governs it (`fn_manages_library`); every other id is skipped, never refused,
so one call carries a mixed selection. Returns the ids it stamped. Nothing reaches the provider: the
row keeps its provider references, usage never counted it, and `claim_purge` never claims it, so
adding the file again revives the same row (Decision #568 (c), ruling 3).

Definer because the `items` UPDATE policy limits a write to the row's owner and an admin is not
one; the conditions above are all it may do (the guard `fn_guard_pipeline_columns` passes a
definer's write, so the door re-checks the archived gate itself). `removeAssets`
(`services/files/live-library-writes.ts`) hands it the named files its own sweep did not take.
Refusals: `42501` signed out; `22023` over 1,000 ids. Probe `mount_unmount.sql` region 6.

## 📏 `files.get_storage_quota(p_owner_type files.owner_kind, p_owner_id uuid) → jsonb`

`STABLE` · `SECURITY DEFINER` · `EXECUTE` to `authenticated`, `service_role` (**not** `anon`).

Everything the storage meter shows, in one round trip:

```json
{ "limit_mib": 153600, "used_bytes": 589012, "item_count": 16,
  "plan_code": "individual_pro", "from_grant": false, "enforced": false }
```

The limit comes from `finance.fn_effective_limit(…, 'storage_megabytes')` (plan × standing × grants,
so the ladder lives in one place) and `limit_mib: null` means unlimited. `used_bytes` is the
`storage_usage` rollup, never a live `sum()`. Definer because the resolver and the plan tables are not
the caller's to read — so it **authorises first**: the caller must be the user, or an active member of
the entity, whose allowance they ask for (`42501` otherwise). An allowance is a fact about someone's
subscription, not public.

## 🧾 `files.fn_record_download(p_item_id, p_actor, p_device, p_via, p_share_slug) → files.download_events`

`VOLATILE` · `SECURITY DEFINER` · `EXECUTE` to **`service_role` only**.

Appends one download and moves the counters it moves, in one transaction:

1. **Settled, live files only.** Anything but `status = 'uploaded'` — `pending_upload`, `scanning`,
   `quarantined`, `error` — or a soft-deleted row is refused with `PB404` **before** any count
   moves, so a refusal never spends a share link's allowance.
2. **A share download is counted against its link first**, by one guarded `UPDATE` that only succeeds
   while the link is unrevoked, unexpired and under its `download_limit` — so a link with one
   download left cannot serve two concurrent requests. The link must also reach the file (the file
   itself, or the folder it sits in). `PS404` otherwise.
3. Bumps `items.download_count` and inserts the ledger row.

`p_actor` is the identity the **session** evidenced, supplied by the server after it has decided the
caller may read the file. "This was downloaded" is a server observation, never a browser's claim — the
table carries no client INSERT policy for the same reason.

---

## 📈 `finance.fn_footprint_usage` — the `storage_megabytes` branch

Lives in
[`00001220_functions_finance_billing_entitlements.sql`](../../../supabase/migrations/00001220_functions_finance_billing_entitlements.sql),
not here, because it belongs to the entitlement resolver. It reads `files.storage_usage` (the
materialised rollup, never a live `sum()` over `files.items` — that is the cost that only appears
once a tenant succeeds) and returns floored mebibytes. `'freelancer'` is folded to `'user'`: a
freelancer's bytes are their user's bytes, and a second quota key for the same human would
double-count.

`fn_effective_limit`, `fn_has_entitlement` and `fn_footprint_remaining` needed **no** edits — they
are already generic over `finance.entitlement_key`.

See also [Policies.md](Policies.md) · [Tables.md](Tables.md) · [Storage.md](Storage.md).
