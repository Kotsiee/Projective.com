# projects: Functions

**`EXECUTE` is deny by default (Decision #477).** The first region of `00002510` revokes it from
`PUBLIC`, `anon` and `authenticated` on every function here and `00002500` closes the default for
functions created later, so a client role holds only what `00002510` grants by name. `anon` may
execute only `projects.get_cohort_offer`, `projects.get_stage_display_statuses` (PM-S3), the seven RLS predicates (`has_project_access`,
`has_stage_access`, `can_review_project`, `can_edit_project_details`, `can_manage_project_members`,
`is_cohort_member`, `is_ticket_manager`). The full allowlist, one reason per line, is in
`supabase/probes/function_grants.sql`.

Functions and RPCs for the `projects` schema. Tables: [Tables.md](Tables.md) · Policies:
[Policies.md](Policies.md).

99 functions — every `CREATE FUNCTION projects.*` in `supabase/migrations/` — each with its
signature, security context, `EXECUTE` holders and caller check. Defined in `00001100`–`00001150`;
trigger bindings in `00001800` / `00001820` / `00001850`; explicit grants in `00002510` and beside a
handful of definitions.

**Reading the `EXECUTE` line.** `projects` is **deny-by-default** (`00002510`, its first region): every
function is revoked from `PUBLIC`, `anon` and `authenticated` and granted to `service_role`, and a
client role (`anon`, `authenticated`) holds `EXECUTE` only where it is granted by name — so each
entry names its holders. "Owner only" means no client role and no `service_role`: only a `SECURITY
DEFINER` caller, running as the owner, reaches it. For a trigger function `EXECUTE` is moot: Postgres
refuses to call one outside a trigger (`0A000`). An error marked `P0001` is a bare `RAISE EXCEPTION`
with no `ERRCODE`.

---

## Access predicates

The four `SECURITY DEFINER` helpers every policy and RPC in this domain leans on are tabulated in
[Policies.md](Policies.md#the-predicates-everything-is-built-on): `has_project_access`,
`has_stage_access`, `can_review_project`, `is_protected_phase`.

### `projects.has_project_access(_project_id uuid) → boolean`

Defined in `00001100`. True for, in order: the project's owner (`owner_user_id`) or, on a
seller-owned service, its buyer (`client_user_id`, Decision #427); a freelancer
participant (`project_participants`, `profile_type = 'freelancer'`); the owner of a participating
business (`profile_type = 'business'`); a freelancer holding a stage assignment on the project; an
active member (`org.team_members.status = 'active'`) of a team holding a stage assignment.

**The two assignment arms count only a live assignment** (since 2026-09-28): a row whose
`stage_assignments.status` is `declined`, `cancelled` or `released` no longer grants the engagement
— the same set `comms.can_access_scope` excludes (and `get_viewer_hired_teams` below). Before that
they counted ANY assignment row whatever its status, so a freelancer who turned a stage down, or a
member removed from one (Decision #116), kept reading the project and every surface keyed on this
predicate indefinitely — including every project meeting's room and roster on `scheduling.events`,
while `comms.has_channel_access` already refused them the meeting's own chat room. The two
participant arms carry no status test: a `project_participants` row grants access for as long as it
exists, which is why a whole-project removal deletes it (see `remove_project_member` below).

`SECURITY DEFINER` (plpgsql, not `STABLE`), `search_path = public, projects, org, auth`; `EXECUTE`:
`anon`, `authenticated`, `service_role` (a policy predicate, so it must run as the invoking role). No
caller check of its own — it answers for `auth.uid()`, so a guest gets `false`.

### `projects.can_review_project(_project_id uuid) → boolean`

`00001100` §2. The "client viewer" authority: `COALESCE(p.client_user_id, p.owner_user_id) =
auth.uid() OR (p.client_business_id IS NOT NULL AND org.is_active_business_member(p.client_business_id))`
— the **client person** is the buyer of a seller-owned service (`client_user_id`, Decision #427), else
the owner, so a service's seller can never approve or settle their own work. Deliberately **not** true
for an assignee. It gates reads (`/details`, `/preview`, the client side of
the board — Decision #163), comments and the client-side configuration doors, and is the FIRST check
of every adjudicating door; on a business project the doors that commit the business additionally
ask a capability ([Business authority](#business-authority-one-capability-per-act-bb2)), so a plain
member reads and reviews but cannot hire, release escrow, bill a project to the business or fund it.
BB2 deliberately did not narrow this predicate.
`LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`, `search_path = public, projects, org, auth`; `EXECUTE`:
`anon`, `authenticated`, `service_role` (it is a policy predicate, so it must run as the invoking
role). An unknown id and a guest both answer `false`.

### `projects.can_edit_project_details(_project_id uuid) → boolean`

`00001100` §2 (Decision #427). **The configuring side**: on a seller-owned service (`client_user_id`
set) its owner — the provider — alone; on every other engagement exactly `can_review_project`. The
gate on editing the engagement's own details: the `projects.projects` UPDATE policy, the
`project_stages` and `stage_staffing_roles` write policies, the `project_attachments` writes,
`delete_stage`, `reorder_stages`, `sanitize_single_room_topology`, `create_stage_open_seat`,
`set_member_role` and offering `admin` / `manager`. A service's client reads its details and never
writes them, at the database as in the UI. `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`,
`search_path = public, projects, org, auth`; `EXECUTE`: `anon`, `authenticated`, `service_role` (a
policy predicate). TS mirror: `resolveConfigureAuthority` (`live-support.ts`).

### `projects.can_manage_project_members(_project_id uuid) → boolean`

`00001100` §2 (Decision #145; #427). **Staffing authority**: `can_edit_project_details(_project_id)` —
review authority, or a seller-owned service's provider — or the caller
holds a person-participant row on the project whose `role` is `admin` or `manager` (written by
`set_member_role` or an accepted invitation). The gate on inviting, answering requests, cancelling or
dismissing invitations and managing a stage's invite link, and the SELECT arm on
`project_invitations`, `project_applications`, `project_application_targets` and
`stage_invite_links`. Appointing an admin or manager is NOT covered — each issuing door re-checks
`can_edit_project_details` for those two roles. `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`; `EXECUTE`:
`anon`, `authenticated`, `service_role` (a policy predicate, so it must run as the invoking role).
Unchanged by BB2 (it still answers the SELECT arms); on a business project the staffing WRITE doors
additionally require `hire` or a delegate role through `fn_assert_business_actor(…, 'hire', true)`.

### `projects.is_ticket_manager(_project_id uuid) → boolean`

`00001100` §2 (Decision #294). TRUE when the caller is a **delegated ticket manager**: a
person-participant row on the project with `role IN ('admin', 'manager')` and `can_manage_tickets`,
on a project billed to a business (`client_business_id IS NOT NULL`). The predicate behind the
_Ticket managers compose tickets_ / _edit tickets_ policies; what such a caller may change is narrowed
again by `fn_ticket_immutability_guard`. It is not review authority: it approves, hires, funds and
settles nothing. `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`; `EXECUTE`: `anon`, `authenticated`,
`service_role` (a policy predicate).

### Business authority: one capability per act (BB2)

`00001100` §2b (BUSINESSES_AUDIT BF13–BF15, BF23, §4.2). On a project billed to a business
(`client_business_id`), `can_review_project` admits every active member — right for reads, wrong for
the acts that commit the business. Those ask three predicates, each answering only about
`auth.uid()`; a personal project keeps its owner-only behaviour.

- **`projects.fn_business_actor_can(p_project uuid, p_cap org.workspace_capability) → boolean`** —
  the project's client person (`COALESCE(client_user_id, owner_user_id)`, Decision #427), or the
  project is billed to a business on which the caller holds
  `p_cap` (`org.fn_member_can`: role ∪ granted − revoked). The project's owner keeps the authority
  they created it with whatever they hold on the business. `LANGUAGE sql`, `STABLE`, `SECURITY
  DEFINER`, `search_path = ''`; `EXECUTE`: `authenticated`.
- **`projects.fn_assert_business_actor(p_project uuid, p_cap org.workspace_capability,
  p_allow_delegate boolean DEFAULT false) → void`** — the typed refusal: **`PK403`
  `missing_permission: <cap>`** (HINT names the permission to ask for) and, for `hire`, FIRST
  **`55000 business_not_active:`** when the paying business is not `active`
  (`org.fn_assert_business_active`, BB5) — for everyone, the project's owner included, before the
  capability and delegate tests. A no-op on a personal project
  and for a `NULL` `auth.uid()` (service role, cron, seeds); with `p_allow_delegate` a
  person-participant whose project `role` is `admin` / `manager` passes too (Decision #145). Each
  door calls it AFTER its own authority check, so a stranger still gets that door's wording. plpgsql,
  `STABLE`, `SECURITY DEFINER`, `search_path = ''`; internal (`EXECUTE` revoked from client roles).
- **`projects.fn_can_fund_project(p_project uuid) → boolean`** — the funder predicate. A personal
  project: its client person — its owner, or on a seller-owned service its buyer (`client_user_id`),
  never its seller (Decision #427). Every escrow door's payer wallet follows the same person
  (`fund_stage`, `fund_ticket`, `fund_paid_revision`, the quote, `fn_hold_ticket_escrow`,
  `fn_hold_revision_escrow`, `begin_card_payment`, `place_wallet_order`'s ticket and revision lines).
  A business project: vault `spend` on the business wallet in the project's
  currency (`finance.fn_has_vault_capability`), or `spend_funds` (`org.fn_member_can`) before that
  wallet exists. **Owning a business project is not a licence to spend the business's money** — a
  spend-less project owner is refused. `has_project_access` is not consulted (a read predicate granted
  to `anon` that admits the assignee, and which a spend-only member does not pass). plpgsql (the vault
  helper is created later, in `00001210`), `STABLE`, `SECURITY DEFINER`, `search_path = ''`;
  `EXECUTE`: `authenticated`.

| Door | Business-project requirement | Refusal |
| :-- | :-- | :-- |
| `assign_from_application`, `reject_application`, `invite_to_project`, `invite_by_email`, `act_on_invitation`, `get_stage_invite_link`, `revoke_stage_invite_link` | `hire`, or a delegate (`admin`/`manager` participant) | `PK403 missing_permission: hire`; `55000 business_not_active` (draft / archived business, BB5) |
| Offering `admin`/`manager` (`invite_to_project`, `invite_by_email`), `set_member_role` | `hire` (no delegate) | `PK403 missing_permission: hire`; `55000 business_not_active` (draft / archived business, BB5) |
| `set_stage_assignment_mode`, `assign_ticket_manual`, `auto_assign_round_robin`, `assign_parallel_stream` | `hire` | `PK403 missing_permission: hire`; `55000 business_not_active` (draft / archived business, BB5) |
| `review_submission` with `accept`, `approve_stage`, `force_complete_stage`, `cancel_stage_fair_exit` | `hire` | `PK403 missing_permission: hire`; `55000 business_not_active` (draft / archived business, BB5) |
| Any ticket entering `completed`, or a delete that settles a claimed/funded ticket (`fn_ticket_settlement_guard` — covers `complete_ticket`, `move_ticket`, `delete_ticket` and the table path) | `hire` | `PK403 missing_permission: hire`; `55000 business_not_active` (draft / archived business, BB5) |
| `create_project` with `client_business_id`; re-pointing `client_business_id` (`fn_guard_project_ownership`) | `manage_projects` on that business | `PK403 missing_permission: manage_projects`; `create_project` also `55000 business_not_active` (draft / archived business, BB5) |
| `fund_stage`, `fund_ticket`, `fund_paid_revision` (and their `p_legal` client doors), `get_stage_funding_quote`, `get_ticket_funding_quote`, `finance.begin_card_payment` (`escrow_lock`) | `fn_can_fund_project` | `PK403 not_funder: …` |
| `finance.place_wallet_order`, `finance.place_on_account_order` (business basket) | `purchase` on top of vault `spend` | `PK403 missing_permission: purchase` |

Unchanged: `review_submission` with `request_revision` (moves no money), every read, and
`remove_project_member` (already the project owner's alone, narrower than `hire`). The backend maps
each refusal to a 403 whose `details.reason` is `hire` · `purchase` · `manage_projects` ·
`not_funder` (`packages/backend/core/business-authority.ts`, `@projective/types/workspace`
`BusinessAuthorityReason`); the screens' wording is BU6's. Proven by
`supabase/probes/business_authority.sql` (owner · admin · `member` preset · a custom spend-only role ·
a project owner without `hire`).

### `projects.is_cohort_member(_cohort_id uuid) → boolean`

`00001100` §2. True when the caller holds a `projects.cohort_memberships` row for the cohort. The
member arm of _View cohorts_ and _View session events_. It is `SECURITY DEFINER` to break a policy
cycle: an inline `EXISTS` on `cohort_memberships` re-enters that table's policy, whose owner arm reads
`cohorts`, and Postgres refused every authenticated read of the three tables with "infinite recursion
detected in policy". `LANGUAGE sql`, `STABLE`, `search_path = public, projects, org, auth`; `EXECUTE`:
`anon`, `authenticated`, `service_role` (a policy predicate, so it must run as the invoking role).
Answers only for `auth.uid()`; a guest gets `false`.

### `projects.has_stage_access(p_stage_id uuid) → boolean`

`00001100` (from `0308`). Stage-scoped membership for stage rooms and the _Insert own submissions_
policy: `false` for an unknown stage; else true when `can_review_project(stage's project)`, or the
caller is a freelancer (`freelancer_profile_id = auth.uid()`) or an active member of a team holding an
assignment on **that stage** whose status is not `released` / `cancelled` / `declined`. `STABLE`,
`SECURITY DEFINER`, `search_path = public, projects, org, auth`; `EXECUTE`: `anon`, `authenticated`,
`service_role` (a policy predicate, so it must run as the invoking role).

### `projects.is_protected_phase(p_project_id uuid) → boolean`

`00001100` (from `0311`). `COALESCE((SELECT handover_unlocked_at IS NULL FROM projects.projects WHERE
id = p_project_id), true)` — true until the Projective Unlock, and **true for an unknown id**, so the
PII mask fails closed. `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`, `search_path = public, projects`.
`EXECUTE`: `authenticated`, `service_role` (`00002510`; it discloses one boolean per project id). No
caller check. **The one protected-phase predicate** (SEC L4 (c)): the stage-room mask, the DM mask
(through `projects.fn_dm_engagement_protected`) and the request / invitation / application masks all
read it, and only the Unlock ends the phase — `status` is not part of it, so `cancelled` does not
lift the filter. A cancelled project's DMs lift once the cooling-off has run (T&S P2b, below).

### `projects.get_viewer_hired_teams(p_project_id uuid) → TABLE (team_id uuid, project_stage_id uuid)`

One row per stage of the project held by a team the **caller** is an active member of
(`org.team_members.status = 'active'`), through a live `assignee_type = 'team'` assignment. `SECURITY
DEFINER`, `STABLE`, `search_path = ''`; `EXECUTE`: `authenticated`, `service_role`. Defined in
`00001100`.

It drives the Project Details sidebar's **Teams** group, which renders only for a member of a hired
team. A definer is required because the two facts sit behind policies that never meet for this caller:
`stage_assignments` is readable by the owner (or on an active public project) alone, so a team member
on a private engagement cannot see which team holds a stage, while their own `team_members` rows are
readable to them. It discloses nothing the caller cannot already reach — each row names a team they
belong to and a stage whose talent room `comms.can_access_scope` already admits them to.

"Live" excludes `released`, `cancelled` and `declined`, **exactly** the set `comms.can_access_scope`
excludes, so the group and the room it links to cannot disagree; a completed stage keeps its team.
An unanswered invitation is not an assignment and never appears.
`packages/types/projects/hired-teams.contract.test.ts` fails if the two status lists diverge.

### `projects.get_viewer_stage_seats(p_project_id uuid) → TABLE (project_stage_id uuid, status text, team_id uuid)`

Every seat on the project the **caller** holds, at any status: their own (a `freelancer` seat,
`team_id` NULL) and each seat held by a team they are an active member of (`team_id` set).
`SECURITY DEFINER`, `STABLE`, `search_path = ''`; `EXECUTE`: `authenticated` (`00002510`). Defined
in `00001100`.

It feeds the board's provider filter (`live-board.ts` `viewerStageIds`), which applies
`countsAsOnboarded` to `status`, so a person's seat and a team's answer to one rule. A definer for
`get_viewer_hired_teams`' reason: `stage_assignments` RLS shows a non-owner no seat on a private
engagement, so a team service's members (and the seller who listed it, whose seat is the team's,
Decision #427 (C)) were onboarded to nothing, and a hired freelancer could not read their own seat
(Decision #456). Every row names the caller or a team they belong to. A live (`assigned` /
`accepted`) team row is exactly a seat `fn_holds_live_seat` lets the caller claim on. Probe:
`supabase/probes/viewer_stage_seats.sql`.

---

## A stage's display status (`00001100` §4, PM-S3)

What a stage **says** it is, derived from its work (PRODUCT_MANAGEMENT §3.4; audit X19, DL S3). The
stored `project_stages.status` is the money doors' settlement record, which
`projects.fn_guard_stage_status` keeps from every direct write, and no surface shows it.

### `projects.fn_stage_display_status(p_settlement stage_status, p_children ticket_status[], p_unfunded boolean[], p_disputed boolean, OUT display_status text, OUT blocked boolean)`

The rule, pure: `LANGUAGE sql`, `IMMUTABLE`, `search_path = ''`; owner only. A terminal settlement
wins (`paid` → `completed`, `cancelled` → `cancelled`); else `p_disputed` → `disputed`; else the
children's least-advanced meaningful state: `completed` when every child is `completed` or
`cancelled` and at least one is `completed`, `in_progress` when any is `in_progress`, `in_review`
or `reported_hidden`, then `claimed`, `ready` (`todo`), `backlog`, and `draft` (no child, or every
child cancelled). `blocked` is true on an unsettled stage while a child that is neither `completed`
nor `cancelled` is `reported_hidden` or flagged in `p_unfunded` (its `payment_status` is
`needs_funding`). The reserved stored values (`submitted`, `approved`, `revisions`) are unsettled.
`p_children` and `p_unfunded` pair by position. Mirrored in TypeScript by
`deriveStageDisplayStatus` (`packages/types/projects/stage-status.ts`; Decision #338, ruling P5 (e)):
the truth table in `supabase/probes/stage_display_status.sql` runs through this function, and
`stage-status.test.ts` reads the same rows from that file and runs them through the mirror.

### `projects.get_stage_display_statuses(p_project_ids uuid[]) → TABLE (project_id uuid, stage_id uuid, display_status text, blocked boolean, revisions_open boolean)`

The display status of every stage of the given projects that the caller can read. `SECURITY
DEFINER`, `STABLE`, `search_path = ''`; `EXECUTE`: `anon`, `authenticated` (`00002510`).

A stage's children are the tickets on it now (`current_stage_id`) and the tickets that passed through
it, standing elsewhere now, with a `released` escrow for the stage, which count as `completed` (a
ticket with a base and a revision escrow counts once). `p_disputed` is an open dispute (`open`,
`awaiting_response`, `under_review`) on any escrow of the stage. `revisions_open` is a revision
round on the stage that is `awaiting_payment` or `open` (Decision #167): the lane's "revision
requested" signal. A definer because the children reach past what the caller may read (tickets their
policies hide, and `finance`, which no client role reads); it discloses one word, one flag and that
yes or no per stage, and only for stages the caller can already read: the stages SELECT policies
restated (the owner, `can_edit_project_details`, `has_project_access`, or anyone, a guest included,
on an `active` `public` project). Read by `packages/backend/services/projects/stage-display.ts`
(`fetchStageDisplays`), one call per page whatever the number of projects; a stage it returns no row
for derives by the same rule from the caller's own rows. Probe: `supabase/probes/stage_display_status.sql`.

---

## Creation

### `projects.save_project_brief(p_actor uuid, p_project uuid, p_patch jsonb, p_expected_updated_at timestamptz = NULL) → jsonb {updated_at}`

`SECURITY DEFINER`, `SET search_path = ''`, `service_role` only (T&S SN4; Decisions #621 (C), #650 (B)).
The one writer of a project's brief: `title`, `description`, `description_text` and
`screening_questions`, only the keys present (`22023` for any other). The project service screens the
brief for hate, abuse and threats (Sightengine), then calls this for the verified acting user, who
must be one `projects.can_edit_project_details` admits (else `PW403`, the batch's own). An archived
project is refused (`55000`); a given `p_expected_updated_at` must match the row to the millisecond
(else `PS409`, the stored version in DETAIL, as the write batch's version op). Returns the row's new
`updated_at`. A setup save that also changes other fields calls this first, then
`projects.apply_write_batch` at that version, and calls it again with the old brief if the batch is
refused; the batch itself holds no UPDATE on the four columns (00002520).

### `projects.save_project_terms(p_project_id uuid, p_patch jsonb) → void`

**`SECURITY INVOKER`**, `SET search_path = ''`, `EXECUTE`: `authenticated` (`00002510`); Decision #671.
The one writer of [`projects.project_terms`](Tables.md): which agreement governs the work and any
additional terms. Called as an `rpc` op of `projects.apply_write_batch` when a setup save changes the
contract, so its `INSERT` and `UPDATE` meet the table's own policies and column grants. It checks what
RLS cannot state:

- `p_patch` is a non-empty object naming only `contract_source`, `contract_document_id` and
  `contract_addendum` (else `22023`);
- the caller passes `projects.can_edit_project_details` (else `PW403` `not_written`, the batch's own);
- the project is not archived (`55000`);
- a document is one the caller may read (`files.fn_can_read`, else `42501` "Attach a contract from your
  own files.", so nobody points an engagement at another person's file by its id) and is
  `application/pdf` (else `22023` "Attach your contract as a PDF.").

An upsert, since a project has no row until its first contract save: only the keys present change,
`platform` clears the document in the same statement, a blank addendum is stored NULL, and an addendum
over 4,000 characters is refused `23514` by the table's CHECK. `updated_at` is stamped on every save. Probe:
`supabase/probes/project_terms_contract.sql`.

### `projects.create_project(p_actor uuid, payload jsonb) → jsonb {id, slug}`

**The door since T&S SN4** (#621 (C)): `SECURITY DEFINER`, `service_role` only. The project service
screens the brief, then calls it for the verified owner; it makes them `auth.uid()`
(`security.fn_assume_actor`) and runs the body, `projects.fn_create_project(payload)`, which is what
this section describes.

The one atomic write behind `POST /api/projects/create`. Inserts the project row, its stages, their
staffing roles, the participant record and a readable unique slug in a single transaction.

**Caller.** `insertProject` (`packages/backend/services/projects/live-writes.ts`) sends the Quick-Init
payload built by `createProjectPayload` — title, `format` / `structure_variation`, the optional brief,
`currency`, the `fixed_price` budget pair, and ONE explicit root stage carrying the baseline price —
so the root stage, its room and the Discussion room commit with the row or not at all (Decision #195).
`live-create.test.ts` holds every payload key against the keys this body reads. A payload with no
`currency` takes its owner's (`org.fn_entity_currency`: the team's, business's or enterprise's, else
the caller's confirmed country's; never USD, ruling M5 (b)), and `trg_projects_settlement_currency`
refuses one outside `settlement_currencies` (22023, FINANCE DB9).

**Why an RPC rather than four table writes.** PostgREST gives the application one statement per
round trip and no transaction around them, so a TypeScript create would be four calls with no way to
undo the first three when the fourth is refused — leaving an engagement the client has already
navigated to holding half of what they typed. It also fires `projects.update_entity_project_counts`,
an `AFTER INSERT` trigger that writes `org.users_public` / `org.business_profiles`; that function is
now itself `SECURITY DEFINER` (see [below](#projectsupdate_entity_project_counts--trigger)), so the
bookkeeping no longer depends on being reached from inside this one.

**What DEFINER obliges.** Bypassing RLS means every ownership claim in the payload is checked here
or not at all:

| Field                                                            | Source                      | Note                                                                                                                               |
| :--------------------------------------------------------------- | :-------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- |
| `owner_user_id`                                                  | `auth.uid()`                | **Never** from the payload.                                                                                                        |
| `status`                                                         | hardcoded `draft`           | Not from the payload — it gates the public-footprint trigger and the escrow lifecycle.                                             |
| `visibility`                                                     | hardcoded `unlisted`        | Not from the payload — publishing is a later, deliberate write.                                                                    |
| `client_business_id` / `owner_team_id` / `owner_enterprise_id` | payload, membership-checked | Active membership of that workspace is required; the three are mutually exclusive. Personal scope is the **absence** of all three. A business also needs the caller to hold `manage_projects` on it (`PK403 missing_permission: manage_projects`, BB2) and a published business: `55000 business_not_active` for a draft or archived one (`org.fn_assert_business_active`, BB5). |

**The slug is MINTED, never derived** — not from the title, not from anything. `security.mint_slug`
produces the canonical `prj-` address; the whole point of an opaque slug is that no input exists
which could change it, so a project stays reachable at the same URL through every rename it will
ever have.

A caller-supplied slug is honoured ONLY when it already has the canonical shape, which makes the
call idempotent against a client's own retry. Anything else is discarded rather than normalised:
`ck_projects_slug_shape` would refuse it anyway, and a normalisation that silently produced a
DIFFERENT address from the one requested is worse than ignoring the request.

On `unique_violation` it draws a fresh slug and retries, up to five times — a new sample rather than
a search around a taken address. The retry is on the CONSTRAINT rather than a prior `SELECT`,
because two callers minting in the same instant both see the address free, and it re-raises anything
that is not `projects_slug_key` so a duplicate primary key is not reported as an address problem.

**The NDA pair.** The payload speaks in `projects.nda_mode` — the enum TYPE
`none | platform_standard
| custom` — and the row stores a PAIR: `nda_required` (does one apply) and
`nda_source` (which instrument). **`projects.projects` has no `nda_mode` column and never has.** The
INSERT named one regardless, so every call to this function raised
`42703 column "nda_mode" of relation "projects"
does not exist` — a create that could not work at
all, invisible to a type-checker because the statement is a string, and unreachable from the
application because the app's create path does a direct insert instead.

The mapping is `ndaRequiredFor` / `ndaSourceFor` / `ndaDocumentFor` in `@projective/types/projects`,
and it is cross-checked against this file by `nda.contract.test.ts` — two implementations of one
mapping is what caused the defect, so the test reads the SQL and fails if either side moves:

| `nda_mode`          | `nda_required` | `nda_source` |
| :------------------ | :------------- | :----------- |
| `none`              | `false`        | `platform`   |
| `platform_standard` | `true`         | `platform`   |
| `custom`            | `true`         | `custom`     |

`none` maps to `platform` because the column is `NOT NULL` with two members and `platform` is its
own `DEFAULT` — the value is meaningless while `nda_required` is false, and nothing reads it. When
only the legacy boolean arrives, `true` means `platform_standard`: "an NDA governs this and nobody
said which" is exactly what that member names.

`nda_document_id` is passed through untouched and `ck_projects_nda_document` refuses a
contradiction. That is deliberate and differs from `ndaDocumentFor`, which DROPS the reference —
that is an UPDATE rule, for tidying away a document after a mode change. On create there is no
earlier document, so a payload naming one alongside a mode that forbids it is a caller
contradiction, and refusing it is more honest than storing something other than what was sent.

**The participant row is written only for a business-scoped project**, as
`('business', client_business_id, 'owner')`. `profile_type` is `('freelancer','business')` and has
no member for an individual buyer, and `has_project_access` resolves a personal owner through
`owner_user_id` in its first branch — so a personal project needs no participant row, and writing
one as `freelancer` would be a false claim that also matches nothing (that branch joins
`org.freelancer_profiles`).

**Stage dependencies are stored by id (Decision #593, #344 (d) Option A).** A stage sent as
`dependent_on_stage` with no `start_dependency_stage_id` waits for the stage above it in the payload,
by id; the first stage, with nothing above it, starts with the project. A named predecessor may be a
stage later in the payload, so its stage is written starting with the project and a second pass sets
the trigger type and the id together, for every stage that named one (a caller-minted or a generated
id alike), so `ck_project_stages_dependency_trigger` never sees a waiting stage without its id.
`trg_guard_stage_dependency` refuses a predecessor from another project or a loop (`23514`, DETAIL
`dependency_foreign` / `dependency_cycle`), so the whole create rolls back.

**Each stage's General room is opened in the same transaction**, matching `create_stage`.
`comms.get_stage_channels` provisions rooms lazily on first open and the channel tree is built from
rooms that already exist, so a stage created without one is a stage nobody can navigate to.

**So is the project-wide room** (step 7b — `comms.get_or_create_project_channel(id, NULL,
'Discussion')`, visibility `project_all`; named for the lane view it is, Decision #146): it is what `/projects/[slug]/discussion` opens on every
one-off, pipeline and session, and a project created without it has no Discussion. Opened for a Task
as well, so a Task converted into a pipeline has its room already (Decision #135).

**Every project leaves with at least one stage.** If the payload names none, one implicit `Delivery`
stage is minted carrying the PROJECT's own `description`, `description_text` and IP mode, plus its
`budget_amount_cents` as `unit_price_cents` — but only when `budget_type = 'fixed_price'`, because
an `hourly_cap` is a ceiling on spend and `finance.fn_hold_ticket_escrow` reads that column as an
amount to hold, so copying a cap there would escrow the ceiling as though it were the fee.

This fires for ANY stageless project, not only one that arrived carrying roles. It used to sit
inside the roles branch, where it existed to give `stage_staffing_roles` (which hangs off a stage,
not a project) somewhere to live — so the far commoner case, a project with neither stages nor
roles, landed with no stage at all: nothing for a ticket to sit in, nothing for escrow to price
against, no room in the channel tree, and `projects.set_project_status` refusing to activate it
because it counts stages. It carries the project's own metadata rather than a bare name because this
stage IS the project's single unit of delivery; seeding it empty would ask the owner to retype what
they have just typed. A Direct Deliverable — roles and no stages — still composes exactly as before.

**The NDA pair cannot be stored disagreeing with itself.** `nda_mode` is authoritative when the
caller sends one, and `nda_required` is written as `nda_mode <> 'none'`. When only the legacy
boolean arrives, `true` resolves to `platform_standard` — "an NDA governs this and nobody said
which" is exactly what that member names. `nda_document_id` is passed through untouched, because
`ck_projects_nda_document` is the single authority on whether a document may accompany a mode, and a
second opinion here could only disagree with it.

**Currency is upper-cased, not re-validated.** `ck_projects_currency` owns the shape; case is the
one difference between a code that is right and one that is right in lower case, and normalising it
is ISO 4217's own convention rather than a decision this function takes on the caller's behalf.

**`allow_deadline_bonuses` is passed through unclamped.** The flag arriving on a one-off is a caller
contradiction, and `ck_projects_deadline_bonus_format` refusing it is more honest than this function
quietly dropping what was sent.

**`file_upload_required` defaults `true` HERE as well as on the column.** The RPC always supplies a
value, so the column default alone never reaches the create path; the two have to carry the same
answer or the change is inert.

⚠️ **Every cast out of the payload goes through `NULLIF`, and every list through
`projects.fn_payload_text_array`.** This function is `EXECUTE`-granted to `authenticated`, so its
argument is caller-controlled: `->>` on a key whose value is an empty string hands an enum, numeric,
boolean or timestamp cast a `''` it cannot parse (`22P02`), and a key holding a JSON `null` reaches
`jsonb_array_elements_text` as a scalar (`22023`). Both are crashes a caller reaches directly rather
than refusals, and neither is visible from reading the happy path.

`EXECUTE`: `authenticated`, `service_role`.

`SECURITY DEFINER`, `search_path = public, projects, org, comms, auth`. Refuses a `NULL` `auth.uid()`
first with `28000` (`Not authenticated`), and a blank title with `23514`.

**A linked project** (Decision #678). The payload may carry `source_project_id`, and with it
`source_ticket_id`: the pipeline, and optionally one of its tickets, the new project is born linked
to. The service resolves both from slugs under the creator's JWT before it calls. Step 2b checks the
link with `projects.fn_assert_link_source` after the workspace checks and before the insert. Both
pointers are stored on the row; nothing on the pipeline is written, and its escrow, stages and
`fn_open_due_stages` are untouched. Step 11 writes one `projects.ticket_history` row on the source
ticket, as the creator:

- `action_type 'spawned_project'`;
- `changes = {project_id, format, structure_variation, carried_files}`.

The title is never stored there: a viewer of the ticket who may not read the linked project learns
only that one exists. The minor guard (`trg_projects_personal_guard`) applies as on any create.

**Files carried in** (Decision #679). With `source_ticket_id`, the payload may also carry
`carry_file_ids`: the ticket's files the client ticked in the create modal (`ProjectLinkSource.fileIds`).
Step 10b checks them all before it links any: no more than 10 (`23514`, DETAIL `carry_files`), each a
uuid, each on the source ticket (`projects.ticket_attachments`), each readable by the creator
(`files.fn_can_read`), not deleted and `uploaded`; any failure is `23514`, DETAIL `carry_files`, and the
whole create rolls back. Each file becomes a `projects.project_attachments` row marked
`carried_from_ticket_id` + `carried_by`, which is what opens it to the new project's team (the carried
arm of `files.fn_can_read`): the team sees the ticked files and nothing else of the pipeline's. By
reference, never copied. `carry_file_ids` without a ticket is refused (`carry_files`). The count lands in
the `spawned_project` row as `carried_files`. An entity-owned file, or one stored in a project's own
bucket, carries as a link but does not open for the new team: `files.fn_can_read` answers it before the
carried arm (Decision #679 (E)(a)).

### `projects.fn_assert_link_source(p_source_project uuid, p_source_ticket uuid) → void`

The link's rules, for `fn_create_project` only (Decision #678). `plpgsql`, `STABLE`,
`search_path = ''`; no client grant. A `NULL` pipeline and ticket pass. Each refusal carries DETAIL
`link_source`, which the project service maps onto the `source` field:

| Refused when                                                         | SQLSTATE | Words                                                                     |
| :------------------------------------------------------------------- | :------- | :------------------------------------------------------------------------ |
| A ticket is named without its pipeline                               | `23514`  | "Choose the pipeline this ticket belongs to."                             |
| The pipeline does not exist, or `can_review_project` is false for it | `42501`  | "You can only link a project to a pipeline you manage."                   |
| It is not a pipeline, or is a session                                | `23514`  | "Only a pipeline can have linked projects."                               |
| It is `cancelled` or `archived`                                      | `23514`  | "That pipeline has ended. Link to one that is still running."             |
| The ticket does not exist, or belongs to another project             | `23514`  | "That ticket is not part of this pipeline."                               |
| The ticket is archived                                               | `23514`  | "That ticket was archived. Choose another, or link to the pipeline alone." |

A missing row and one the caller may not review get the same words, so the door cannot be used to
find out which pipelines exist.

### `projects.get_linkable_pipelines() → TABLE (id uuid, slug text, title text, status text, currency text, is_personal boolean, business_name text)`

The pipelines the caller may link a new project to (Decision #678): `format = 'pipeline'`, not a
session, neither `cancelled` nor `archived`, and reviewed by the caller as their own client (a
personal pipeline included) or as an active member of its paying business. Newest activity first,
at most 100. `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`, `search_path = ''`; `EXECUTE`:
`authenticated`. The create modal's link section reads it through `GET /api/projects/link-sources`,
and the door checks the link again.

### `projects.fn_projects_provenance() → trigger`

`trg_projects_provenance` (BEFORE UPDATE OF `source_project_id`, Decision #678). A cleared pipeline
pointer clears the ticket pointer with it. That keeps `ck_projects_source_ticket_project` true when
the pipeline FK's `SET NULL` fires, so a linked project survives its pipeline row. No client grant.

### `projects.fn_payload_text_array(p_value jsonb) → text[]`

Reads a text array out of an untrusted jsonb payload, answering `{}` for everything that is not an
array. `IMMUTABLE`, no security context of its own.

The bare `ARRAY(SELECT jsonb_array_elements_text(x))` idiom it replaces is correct only for an
ABSENT key. One function rather than a `jsonb_typeof` CASE repeated at six call sites, so "how do we
read a list out of a payload" has one answer that cannot drift between the project and its stages.

`LANGUAGE sql`, `SECURITY INVOKER`, no `search_path`; `EXECUTE`: `service_role` only — no client
grant (pure, touches no table; `create_project` reaches it as its owner).

### `projects.update_entity_project_counts() → trigger`

`trg_update_project_counts` — `AFTER INSERT OR UPDATE OF status OR DELETE ON projects.projects`, bound
in `00001800`. Recomputes `total_project_count` / `active_project_count` on the owning
`org.business_profiles` row (when `client_business_id` is set) or on the owner's `org.users_public` row
(using `OLD` on delete). `SECURITY DEFINER`, `search_path = public, projects, org`: as `INVOKER` its
update matched zero rows under the caller's RLS and its cascade into `search.sync_user_to_index()`
raised `42501` on `search.profiles_index`, aborting every app-level project insert. No caller check
(a trigger); `EXECUTE` moot.

---

## Read models

`SECURITY DEFINER` reads behind the dashboard, project header, ticket modal and gauges. Each runs as
the owner, so its body guard is the whole of its authorisation.

### `projects.get_dashboard_projects(p_category text, p_category_id uuid, p_search_query text, p_sort_by text, p_sort_dir text, p_limit int, p_offset int) → TABLE (project_id uuid, title text, status text, owner_name text, owner_avatar jsonb, is_starred boolean, is_archived boolean, has_unread boolean, last_updated_at timestamptz, total_count bigint)`

`00001100` (from `0103`). The one read here that is **`SECURITY INVOKER`** (no `search_path` set), so
every table it reads is filtered by the caller's own RLS on top of its predicate: the project owner,
or a participant (`pp.profile_type = 'freelancer' AND pp.profile_id = auth.uid()`, or a business
participant the caller owns). The `stage_assignments` join is never referenced by the `WHERE`, so an
assignee with no participant row is not listed. `p_category` filters `starred · unread · in-progress ·
completed · archived` (default: not archived), plus `team` / `service` keyed on `p_category_id`.
`EXECUTE`: `service_role` only — no client grant; a `NULL` `auth.uid()` matches nothing.

### `projects.get_project_details(p_project_id uuid) → TABLE (project_id uuid, title text, format text, status text, is_starred boolean, allow_deadline_bonuses boolean, target_project_start_date timestamptz, timeline_preset text, owner jsonb, viewer_context jsonb, stages jsonb)`

`00001100` (from `0116`). `SECURITY DEFINER`, `search_path = public, projects, org, auth`;
`EXECUTE`: `service_role` only — no client grant. Resolves the caller's role first — `owner` (owner,
or owner of the client business), else `collaborator` (a freelancer / owned-business participant, or **any**
`stage_assignments` row for the caller or an active team of theirs — this arm has no status filter,
unlike `has_project_access`) — and raises `Access Denied` (`P0001`) when neither applies.
`viewer_context.permissions` lists `manage_settings` / `manage_members` / `view_financials` for the
owner only.

### `projects.get_project_card_summary(p_project_id uuid) → jsonb`

`00001100` (from `0122`). The Quick Inspector blob: status, currency, stage count, live ticket column
counts, `pending_submissions`, `held_escrows`, `next_milestone_at`. `STABLE`, `SECURITY DEFINER`,
`search_path = public, projects, finance, org, auth`; `EXECUTE`: `service_role` only — no client
grant. Guard: `IF NOT projects.has_project_access(p_project_id)` → `insufficient_privilege` (`42501`); an unknown id
fails that check first, so its `no_data_found` branch is unreachable in practice.

### `projects.get_project_roster(p_project_id uuid) → TABLE (profile_id uuid, name text, avatar jsonb, role text)`

`00001100` (from `0118`). The ticket "Reassign" picker: freelancer participants plus every freelancer
on a stage assignment, de-duplicated. The assignment arm has **no status filter**, so a declined or
released freelancer still appears. `SECURITY DEFINER`, `search_path = public, projects, org, files,
auth`; `EXECUTE`: `service_role` only — no client grant. Guard: `has_project_access(p_project_id)` →
`42501`. Also called
inside `auto_assign_round_robin` / `assign_parallel_stream`, where the same guard applies to their
caller.

### `projects.get_stage_details(p_project_id uuid, p_stage_id uuid) → TABLE (stage_id uuid, project_id uuid, title text, description jsonb, description_text text, sort_order int, status text, ip_mode text, file_upload_required boolean, default_tasks jsonb, skills text[], due_date timestamptz, scheduling jsonb, channel_id uuid, budget jsonb, assignee jsonb, latest_submission jsonb, viewer_context jsonb, assignment_mode text)`

`00001100` (from `0104`). `SECURITY DEFINER`, `search_path = public, projects, org, auth`;
`EXECUTE`: `service_role` only — no client grant. 🚨 **No access check** — moot for clients, because
no client role holds `EXECUTE`. The only refusal is `Stage not found or access denied` (`P0001`) when
the stage is not in the project; a caller who holds a (project, stage) id pair reads the stage's brief, budget rule, assignee name/avatar, latest submission notes and
room id. `viewer_context.role` (`owner` / `assignee` / `viewer`) only shapes the returned permission
flags; it gates nothing.

### `projects.get_ticket_finance(p_ticket_id uuid) → TABLE (total_cost_cents bigint, paid_to_date_cents bigint, locked_escrow_cents bigint, remaining_cents bigint, currency text, installments jsonb)`

`00001120` §2a. The ticket modal's Installment Monitor; each installment is priced by
`fn_ticket_stage_price`, as `finance.fn_hold_ticket_escrow` holds it. A stage prepaid ahead (a
`reserved` escrow, Decision #430) reads `escrowed` and counts in `locked_escrow_cents`, as a held one does.
`SECURITY DEFINER`, `search_path = public, projects, finance, org, auth`; `EXECUTE`: `service_role`
only — no client grant. Unknown ticket → `P0001`; then `has_project_access(ticket's project)` →
`42501`.

### `projects.get_project_prepaid_stages(p_project_id uuid) → TABLE (ticket_id uuid, stage_id uuid)`

`00001120` §2a′ (Decision #556 (b)). Which stages each ticket of a project has prepaid (a
`reserved` escrow, Decision #430), for anyone with access to the project, so the freelancer on a
ticket sees its later stages are paid for ahead. Ids only, never an amount, a payer or a wallet: the
escrow rows stay payer-side under `View escrows`. The board's funding lines
(`ticketBillingFacts` → `FundingStatus.prepaidStageIds`) and the setup stage editor's reserved count
(`StageSetup.prepaidCount`) read it. `STABLE`, `SECURITY DEFINER`, `search_path = ''`; `EXECUTE`:
`authenticated` (`00002510`), never `anon`. No access → `42501`. Probe:
`supabase/probes/stage_funding_prepaid.sql` §9; Zod `PrepaidStageRowSchema`, contract
`packages/types/finance/ticket-prepay.contract.test.ts`.

### `projects.fn_ticket_stage_price(p_required_stages jsonb, p_ticket_price bigint, p_stage projects.project_stages) → bigint`

`00001120` §Intensity pricing (Decision #414). What one ticket costs in one stage — the one price rule
every money path reads (`fn_hold_ticket_escrow`, `fund_ticket`, `fn_stage_funding_need` and so
`fund_stage` and the card intent, `get_stage_finance`, `get_ticket_finance`, `place_wallet_order`'s
ticket lines, the auto-fund queue and drain). The rate is the stage's own `unit_price_cents`:
every stage holds escrow at its own price, and a ticket carries no price of its own (Decision #338
ruling P6; Decision #598), so `p_ticket_price` stays in the signature and is never read; a stage with `intensity_locked` costs that rate; otherwise the stage's
`low_price_cents` / `high_price_cents` answer a Low / High ticket where set, and the rate ×
`fn_intensity_price_multiplier` the rest, rounded. The intensity is the ticket's `required_stages`
element for the stage (absent = `standard`, so every ticket written before it priced as it did).
`NULL` stage row → `NULL`; an unpriced stage → `NULL`, whatever the ticket says. Mirrors
`stageCostCents` (`@projective/types/projects`), pinned to it by one truth table
(`supabase/probes/stage_own_price.sql`, read by `stage-own-price.test.ts`). `IMMUTABLE`, `search_path = ''`; `EXECUTE` revoked from every role
(read inside definer doors only).

### Deadline bonus terms — `projects.fn_ticket_stage_bonus_cutoff(p_ticket_id, p_stage_id) → timestamptz`, `projects.fn_deadline_bonus_minor(p_amount) → bigint`, `projects.fn_ticket_stage_bonus(p_ticket_id, p_stage_id, p_amount) → bigint`

`00001120` (Decision #337, ruling M7 (A); Decisions #468, #572; FBP DB13). The cut-off is 00:00 UTC on
the day after the date the stage is due: its `required_stages[].due_at`, else the ticket's `due_date`;
`NULL` when the project has no `allow_deadline_bonuses` or the stage carries no date. A bought One-Off
or Task has the terms only when its buyer added the bonus at checkout (FBP DB13b, #582), and
`fn_enforce_ticket_due_date` admits its target date without them. The bonus is ⌊amount × `deadline_bonus_bp` / 10000⌋ (`00005001`, 1000), 0 on no
amount; `fn_ticket_stage_bonus` is that bonus when the stage has a cut-off, else 0. Every hold and
quote adds it beside `fn_ticket_stage_price` (`fn_ticket_stage_hold`, below): `fn_hold_ticket_escrow`, `fn_reserve_ticket_stage_escrow`,
`fn_stage_funding_need` (`amount_cents` the whole hold, `bonus_cents` its bonus part),
`get_ticket_funding_quote` (`amount_cents` and `bonus_cents` per stage and for the funding stage),
`fund_ticket`, `place_wallet_order`'s ticket lines, `begin_card_payment`'s ticket intent,
`fund_with_conversion` and the auto-fund queue and drain. `STABLE`, definer, `search_path = ''`;
`EXECUTE` revoked from every role. Probe: `supabase/probes/deadline_bonus.sql`.

### The service fee and the whole hold — `projects.fn_ticket_stage_client_fee(p_ticket_id, p_amount) → bigint`, `projects.fn_ticket_stage_hold(p_ticket_id, p_stage_id, p_amount) → bigint`

`00001120` (Decision #764). The first is the client's service fee on one stage of a ticket priced at
`p_amount` there, in the project's currency (`finance.fn_client_fee_minor`: 3.5%, capped, on the price
and never on the bonus), 0 without a price. The second is everything that stage's hold debits:
`p_amount` + `fn_ticket_stage_bonus` + the service fee, `NULL` without a price. Every quote, gate and
card intent totals it, so the payer is shown what the hold takes. `STABLE`, definer, `search_path = ''`;
`EXECUTE` revoked from every role.

### `projects.fn_ticket_funding_stage(p_ticket_id uuid) → uuid`

`00001120` (Decision #428). The stage a ticket is funded in: the stage it sits in, else — for a ticket
in the stage-less New lane (Decision #421) — the first stage it lists, by its `required_stages`
`order` (ties by list position), and only a stage of its own project. `NULL`: it sits in no stage and
lists none. The one rule `fund_ticket`, `finance.begin_card_payment`'s ticket path,
`finance.place_wallet_order`'s ticket lines and `get_ticket_funding_quote` share; mirrored by
`fundingStageOf` (`@projective/types/finance`) for the basket's line projection. `LANGUAGE sql`,
`STABLE`, `SECURITY DEFINER`, `search_path = ''`; `EXECUTE` revoked from `PUBLIC`, `anon`,
`authenticated` (read inside definer doors only).

### `projects.fn_ticket_stage_fundable(p_ticket_id uuid, p_stage_id uuid) → text`

`00001120` (Decision #430). Whether ONE stage of a ticket can be bought now: `NULL` when it can, else
the refusal its door words — `not_listed` (not one of the ticket's `required_stages`; the stage it is
funded in always counts, a ticket listing none sits somewhere, #421) · `passed` (before the funding
stage in the ticket's order) · `stage_finished` (`approved` / `paid` / `cancelled`) · `prepaid` (a
`reserved` escrow already pays for it) · `held` (it is the funding stage and that is paid:
`payment_status` past `unpaid`/`needs_funding`, or a held base escrow) · `unpriced`
(`fn_ticket_stage_price` ≤ 0). A fundable funding stage is held at payment, a later one reserved. The
ONE rule `fund_ticket`, `get_ticket_funding_quote`, `finance.fn_reserve_ticket_stage_escrow` and
`finance.place_wallet_order`'s ticket lines share; mirrored by `ticketStageRefusal` (live basket) for
the line before Pay. `plpgsql`, `STABLE`, `SECURITY DEFINER`, `search_path = ''`; `EXECUTE` revoked
from `PUBLIC`, `anon`, `authenticated`.

### `projects.fn_intensity_price_multiplier(p_intensity text) → numeric`

`00001120` (Decision #414). The PRICE multiplier: `low` 0.75 · `standard` 1.00 · `high` 1.50
(anything else 1.00) — never the $W_i$ scale (0.5 / 1 / 2). `IMMUTABLE`, `search_path = ''`;
`EXECUTE` revoked from every role.

### `projects.get_ticket_timeline(p_ticket_id uuid) → TABLE (id uuid, action_type text, previous_stage_id uuid, new_stage_id uuid, previous_status text, new_status text, changes jsonb, created_at timestamptz, actor_id uuid, actor_name text, actor_avatar_file_id uuid)`

`00001120` §2b. `projects.ticket_history` newest first with the actor's public name. `SECURITY
DEFINER`, `search_path = public, projects, org, auth`; `EXECUTE`: `service_role` only — no client
grant. Unknown ticket → `P0001`; then `has_project_access` → `42501` — the same scope as the _View ticket history_ policy.

### `projects.get_workload_capacity(p_user_id uuid DEFAULT auth.uid(), p_project_id uuid DEFAULT NULL) → jsonb`

`00001140` §4. The Workload Capacity Gauge: `{user_id, current, cap, ratio, ticket_count,
project_current}` from live claimed / in-progress / in-review / reported-hidden intensity (a suspended
ticket is still held — audit X4, DL W7). `STABLE`, `SECURITY DEFINER`,
`search_path = public, projects, org, security, auth`; `EXECUTE`: `service_role` only — no client
grant, and `00002510` revokes it from `PUBLIC`, `anon` and `authenticated` by name. Returns `NULL`
for a `NULL` user. **No caller check**: `p_user_id` is caller-supplied, so it answers for any user.
That is why no client role may call it; the gauge's client door is the self-reader below.

### `projects.get_my_workload_capacity() → jsonb`

`00001140` §4 (PROJECTS ST4, Decision #550). The Workload Capacity Gauge's one client door: takes no
argument and returns `get_workload_capacity(auth.uid(), NULL)` plus `stages`, an array of
`{stage_id, current}` with the caller's held $W_i$ in each stage (the same four statuses), so Claim
can say before the click that a stage's `max_concurrent_intensity` would be passed. `project_current`
is always `NULL`. `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`, `search_path = ''`; `EXECUTE`:
`authenticated` (not `anon`). Signed in with no subject, it returns `NULL`. Zod:
`WorkloadCapacityRowSchema` (`@projective/types/projects`, checked by `workload.contract.test.ts`);
read by `ProjectWorkloadService.mine` → `GET /api/projects/workload`. Probe:
`supabase/probes/workload_capacity_self.sql`.

### `projects.get_claimable_ticket_ids(p_project_id uuid) → uuid[]`

`00001140` §4 (O·WP6, audit L-06; Decision #338 P5 (e), Q14 option B). The tickets on the project the
caller (`auth.uid()`) may claim now. The board read stamps it on each card as `BoardCard.claimable`
(`live-board.ts` `fetchClaimableTickets`), so the board's Claim and the Overview's tickets to claim
are the door's answer rather than a client re-check of the caps. It asks `claim_ticket`'s own
predicates: `has_project_access`, the routing (an open pull, or a manual stage's pin to the caller,
Decision #547), `fn_holds_live_seat` on the ticket's stage, no live dispute (#549) and no Fair Exit
window still settling (#594). It adds `fn_assert_ticket_assignable`'s Ready (`todo`, the claim pool
PRODUCT_SPEC §The Claim-and-Commit Protocol names; Decision #744), unclaimed and described,
`fn_stage_is_open` (#608, the gate trigger's own predicate), and both caps through
`fn_ticket_capacity_verdict`, the verdict `check_ticket_capacity` returns. The person-wide gates
the door words itself are not asked: age (#190),
payout readiness (#196), the hold (#165) and the IP Transfer Deed. A claim those refuse is still
offered and refused with its own reason. A personal project answers `'{}'`. `plpgsql` (its
dispute and Fair Exit predicates come later in the chain, and a `sql` body is checked at creation),
`STABLE`, `SECURITY DEFINER`, `search_path = ''`, and lock-free: PostgREST runs it read-only, and
the claim asks everything again under its locks. `EXECUTE`: `authenticated` (not `anon`). Signed
out, or without access, it answers `'{}'`. Probe: `supabase/probes/claimable_tickets.sql`, which
checks it against `claim_ticket` across seat × Ready × cap, plus routing, a waiting stage and a
read-only transaction.

---

## Lane activity (`00001145`)

The Project Details lane's per-viewer activity marks (Decision #146). Both RPCs are **`SECURITY
INVOKER`** with `search_path = ''`, so every count is taken under the caller's RLS — that is what splits
the roles. `EXECUTE`: `authenticated`, `service_role` (`00002510`, "lane view activity marks"); each
body also refuses a `NULL` `auth.uid()` with `42501`.

### `projects.get_nav_activity(p_slug text) → jsonb`

`STABLE`. `NULL` when the slug resolves to nothing the caller can read; otherwise one object per lane
view: `overview.changes` (`details` — `projects.updated_at`, non-owners only · `status` —
`project_status_history` by someone else · `stages` — a stage created (non-owners) or completed, or an
owner-visible `project_activity` row on `project_stages`), `discussion.unread` (messages by others in the
discussion room — a Task's root stage room, else the project-wide room — capped at 10),
`board.tone` (`new`: a ticket created by someone else or, for non-owners, a new stage · `moved`: a
`stage_moved`/`status_changed` history row by someone else), `timeline.tone` (`deadline`: an open
stage's `file_due_date` inside 48 h that has entered that window since the last look — ignores the
first-visit floor · `update`: a stage completed/created or a `milestone_confirmed` by someone else),
`files.fresh` (non-owners: the owner attached a file in a readable project room),
`submissions.count` (reviewers: `pending_review` work by others · everyone else: verdicts on their own
submissions; capped at 100) and `members.count` (arrivals; for `can_manage_project_members` also
pending applications, declines and expiries; capped at 100). A view never opened is measured from the
caller's first mark on the engagement, else from now. An archived stage (`archived_at`) is ignored by
the Task discussion-room lookup and the deadline tone (Decision #163).

### `projects.mark_view_seen(p_slug text, p_view text) → timestamptz`

`VOLATILE`. Upserts `projects.view_reads` for `(auth.uid(), project, p_view)` at `now()` and returns it;
`NULL` for an unreadable slug. An unknown view fails the table's CHECK (`23514`).

### `projects.fn_touch_updated_at() → trigger`

`BEFORE UPDATE ON projects.projects` (`trg_projects_touch_updated_at`, `00001820`): `NEW.updated_at :=
now()`. `EXECUTE` moot (a trigger).

---

## Stages

### `projects.create_stage(p_project_id uuid, p_name text, p_description jsonb DEFAULT '{}', p_description_text text DEFAULT '', p_unit_price_cents bigint DEFAULT NULL, p_payload jsonb DEFAULT '{}') → uuid`

Appends a stage to a project and **provisions its channel in the same transaction**. Returns the new
stage id.

**Who authors a stage (Decision #421).** A client-architected project takes stages from review
authority (`projects.can_review_project`: the owner, or an active member of the paying business),
else `42501` "Only the project owner or its client business may add a stage." A service the client
bought (`projects.source_blueprint_id` set) is the seller's template, so only a freelancer holding a
live seat on one of its stages (`projects.fn_holds_live_seat`) adds one, and its client never does —
else `42501` "This project runs on a freelancer's service, so its stages are added by the freelancer
working it." (the app's `canAddStage`, a `403`). The author is given no seat on the new stage — a seat
still comes only from an accepted invitation or application — so the stage's General room is written
here directly rather than through `comms.get_or_create_project_channel`, which checks its caller's
access to the room. **One exception (Decision #427):** a seller-owned service (`client_user_id` set)
seats its PROVIDER on every stage, so the new stage gets the owner's `accepted` freelancer seat (the
owning team's on a team listing) and moves to `assigned`, as the stages the listing brought did.

**`p_payload` carries the stage's optional settings** — `milestone`, `default_tasks`, `skills`,
`seat_limit`, `parallel`, `nda_override`, `allowed_file_categories`, `allowed_file_extensions`, the
timing fields (`start_trigger_type`, `fixed_start_date`, `start_dependency_stage_id`,
`start_dependency_lag_days`, `file_duration_mode`, `file_duration_days`, `file_due_date`),
`hire_trigger_active`, `file_revisions_allowed`, the IP terms and the stage's CREATE category
(`create_category` → `project_stages.create_category`; `''` leaves it untyped, an unknown value is
refused by the `org.create_category` cast with `22P02`) — **in the same shape
`projects.create_project` reads a stage out of**, so the create path and the add-a-stage path cannot
come to disagree about what a field is called.

The board's Create stage popover (Decision #416) sends the stage's name, its baseline rate as
`p_unit_price_cents` and its CREATE category in the bag; on a personal project
`trg_stages_personal_money_guard` still drops the rate. Probe: `supabase/probes/create_stage_terms.sql`.

One jsonb bag rather than a dozen more named parameters: every argument added is another signature
this function can never again be changed without, and the bag keeps the signature stable while the
stage grows. Everything in it is optional — a caller sending `{}` gets exactly the stage the
five-argument form used to build. Where an explicit argument and a bag key both carry a value, **the
explicit argument wins**; it is the more specific statement, and collapsing the five would silently
change what an existing call means.

⚠️ Adding a defaulted parameter changes the signature, and Postgres will **not** `CREATE OR REPLACE`
across one — so this is `DROP FUNCTION IF EXISTS … (uuid, text, jsonb, text, bigint)` + `CREATE`.
Every existing five-argument call still resolves against the new function because `p_payload`
defaults; verified by executing one. `EXECUTE`: `authenticated`, `service_role`, granted by name on
the six-argument signature in `00002510`.

**A dependency must be a stage of THIS project.** Without the check a caller could point the new
stage at a stage id from somebody else's pipeline: the foreign key is satisfied (it names the table,
not the project), the schedule then reads a start trigger it cannot resolve, and the reference
itself discloses that the foreign stage exists. Refused with `check_violation`, DETAIL
`dependency_foreign` (the code `fn_guard_stage_dependency` raises on every other path). **"The stage
above" is stored by id (Decision #593, #344 (d) Option A):** a bag that says `dependent_on_stage`
with no `start_dependency_stage_id` waits for the last live stage (the new one is appended), and
the project's first stage, with nothing above it, starts with the project.

The channel call is not a convenience. `comms.get_stage_channels` provisions a stage's rooms
_lazily_, on first open, and the channel tree the app renders is built from the channels that
already exist — so a stage created without one is a stage nobody can see or navigate to. Opening the
General room here is what makes a newly-created stage reachable the moment it exists.

`sort_order` is `COALESCE(MAX(sort_order) + 1, 0)` over **every** stage of the project, archived ones
included — they keep their slot under `project_stages_project_sort_order_key`. The `COALESCE` covers
the first stage, where `MAX` over an empty set is `NULL` and a bare `+1` would make the whole
expression `NULL` against a `NOT NULL` column.

`SECURITY DEFINER`, `search_path = public, projects, comms, auth`, because it writes through
`comms.project_channels` whose RLS the caller does not otherwise satisfy. **The authority check is
therefore the only thing standing between a signed-in caller and somebody else's pipeline**, and it
is deliberately the first thing the body does — an unauthenticated caller and anyone without
`projects.can_review_project` (the owner, or an active member of the paying client business; owner
only before Decision #163) both get `insufficient_privilege`.

### `projects.reorder_stages(p_project_id uuid, p_ordered_ids uuid[]) → void`

Atomic bulk restamp of stage `sort_order`. Ticket order is independent of stage order, so each
column's internal ticket sequence is preserved automatically.

🚨 **It shipped with no caller check at all.** It is `SECURITY DEFINER`, so the `UPDATE` runs as the
owner and RLS never sees it, and `authenticated` holds `EXECUTE` — so without the check any signed-in
caller who knew a project id and its stage ids could reorder somebody else's pipeline. Stage order is the execution sequence, so that is a change to what gets built when,
not a cosmetic one.

Authority is **review authority** (`projects.can_review_project`; ownership only before
Decision #163), not `has_project_access`: an assigned freelancer legitimately reads the pipeline and
must not be able to rewrite the client's sequencing. `search_path` includes `auth` so `auth.uid()` resolves.

The check is now in place: `SECURITY DEFINER`, `search_path = public, projects, auth`, `EXECUTE`:
`authenticated`, `service_role`; `auth.uid() IS NULL` → `42501`, not `can_review_project(p_project_id)` → `42501`.

**A full permutation only (audit X17).** The project's stages are locked `FOR UPDATE`, then
`p_ordered_ids` must name every live (unarchived) stage of the project exactly once and nothing else —
otherwise `check_violation` "A reorder must list every stage of this project exactly once." (A partial
list used to renumber the named stages from 0 and leave two stages at one position; a foreign id was
skipped silently.) The live stages are permuted **within the slots they already hold** — the i-th id
takes the i-th smallest live `sort_order` — so an archived stage keeps its slot and only rows whose
position actually changes are written. `project_stages_project_sort_order_key` is deferred, so the
loop's intermediate collisions are judged at commit. `trg_stage_reorder_lock` (below) raises if any
stage whose position actually changes has already started.

### `projects.delete_stage(p_project_id uuid, p_stage_id uuid) → jsonb`

`00001130` (PROJECTS ST2, Decision #553; PM-WP4b, Decision #605; the setup form's Remove reaches it
through `DELETE /api/projects/:id/stages/:stageId`). Hard-deletes a stage nobody claimed, funded or
submitted against (`outcome: 'deleted'`), and **archives every other one** (Decision #338 P2 (b)):
`fn_stage_has_history(p_stage_id)` is asked first, and a touched stage goes to
`projects.fn_archive_stage` (below), which settles every ticket on it and stamps `archived_at`
(`outcome: 'archived'`). Until 2026-11-24 it released held escrow to the freelancers, detached the
stage's tickets and only then raised on escrow history; from then until PM-WP4b it refused a touched
stage `55000`. A pristine stage takes its own definition with it, as the sanitizer's delete does: its
empty rooms (participants first), its staffing roles and budget rules; the siblings that waited for it
are re-pointed by `trg_stage_delete_cascade` (Decision #593). Returns `{stage_id, outcome,
tickets_closed, refunded_cents, paid_cents, currency}` (and `windows_opened`, `contest_hours` for an
archive).

`SECURITY DEFINER`, `search_path = ''`; `EXECUTE`: `authenticated` (`00002510`). Guard, in order:
`auth.uid() IS NULL` → `42501`; not `can_edit_project_details(p_project_id)` → `42501`; stage not in
the project → `check_violation` (`23514`); then the archive's own (money on it → review authority and
`hire`; a live dispute → `PD409`; already archived → `55000`). Probes `stage_removal.sql`,
`ticket_archive_and_removal.sql` (G).

### `projects.fn_archive_stage(p_project_id uuid, p_stage_id uuid) → jsonb`

`00001130` (PM-WP4b, Decision #605; PRODUCT_SPEC §Stage Deletion). The archive `delete_stage` gives a
stage with history. Locks the stage, then: every live ticket on it settles and is archived
(`projects.fn_ticket_close_with_history(ticket, 'archive')`: refunded before work started, its Fair
Exit at its floor after, nothing moved for a finished one); a ticket still in New holding escrow funded
for this stage gets it back and stays fundable; the stage id leaves every other live ticket's
`required_stages` ("Dangling Requirements"; a prepayment for it comes back through
`fn_ticket_prepay_sync`, `stage_removed`); the stages that waited for it wait for what it waited for,
or start with the project, as a deleted stage's dependants do (an archived stage never completes); its
rooms get `archived_at`, then the stage does. Its submissions, seats and history stay. Money on the
stage (a held or reserved escrow on its tickets, or funded for it) needs review authority
(`can_review_project`, `42501`) and `fn_assert_business_actor(project, 'hire')`. Internal (`EXECUTE`
owner only, `00002510`).

### `projects.sanitize_single_room_topology(p_project_id uuid) → jsonb`

`00001130` (Decision #163). Called at the end of every live save that leaves the project a Task
(`one_off` + `single_stage` | `single_task`) or a Session, so the engagement presents one shared room.
A **Task** keeps its root stage (lowest `sort_order`, then `created_at`) and retires every other
non-archived stage with its rooms; a **Session** keeps its stages (they are its sessions) and retires
every stage-bound room. The project-wide room is never touched (Decision #135). Retiring is a hard
delete (participants, staffing roles and budget rules cleared first; dependants re-pointed by
`trg_stage_delete_cascade`, Decision #593) only when `fn_stage_has_history` / `fn_room_has_history`
is false; otherwise the row (and a
stage's rooms) gets `archived_at = now()`. Returns `{sanitized: false}` for any other shape, else
`{sanitized, deleted_stages, archived_stages, deleted_rooms, archived_rooms}`; a second call is a
no-op.

`SECURITY DEFINER`, `search_path = public, projects, comms, finance, auth`; `EXECUTE`:
`authenticated`, `service_role`. Guard: `auth.uid() IS NULL` or not `can_review_project(p_project_id)` → `42501`; unknown
project → `P0002`.

### `projects.fn_stage_has_history(p_stage_id uuid) → boolean` / `projects.fn_room_has_history(p_channel_id uuid) → boolean`

`00001130` (Decision #163). The sanitizer's history probes. A room has history when it holds
`comms.project_messages`, `comms.channel_files` (`channel_type = 'project'`) or `scheduling.events`. A
stage has history when any ticket sits in it or requires it, any `ticket_history` row names it, or it
has a submission, assignment, open seat, invitation, invite link, escrow, invoice, basket item, order
line or inbound payment — or any of its rooms has history. Staffing roles and budget rules are
configuration, not history. `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`, `search_path = public`.
**`EXECUTE`: owner only** (`00002510`; no client role and no `service_role`): they answer for any id,
so only the definers that re-ask authority call them, as their owner: the sanitizer, `delete_stage`
and `stage_removability`.

### `projects.fn_ticket_has_history(p_ticket uuid) → boolean`

`00001130` (Decision #338 ruling P2 (b); PM-WP4b, Decision #605). Whether a ticket was ever claimed,
funded or submitted against: `claimed_at` set, a `finance.escrows` row in any status, a
`stage_submissions` row, a `ticket_workload_reports` row, a `ticket_history` row whose `new_status` is
`claimed`, `in_progress`, `in_review` or `completed` (a client's move between New and Ready does not
count), or a `finance.basket_items`, `finance.order_lines` or `finance.inbound_payments` row naming it.
Only a ticket without history is deleted; every other one archives. Stricter for a stage:
`fn_stage_has_history` counts any ticket at all. Its TS mirror is `ticketHasHistory`
(`packages/types/projects/board.ts`), pinned to the same truth table by `ticket-history.test.ts`, which
reads it from `ticket_archive_and_removal.sql`'s parity block. `LANGUAGE sql`, `STABLE`, `SECURITY
DEFINER`, `search_path = ''`; **`EXECUTE`: owner only** (`00002510`): `delete_ticket`,
`fn_ticket_delete_protocol` and `ticket_deletability` ask it.

### `projects.stage_removability(p_project_id uuid) → TABLE (stage_id uuid, removable boolean)`

`00001130` (PROJECTS ST2, Decision #553). One row per live (unarchived) stage of the project:
`removable` is `NOT fn_stage_has_history(stage)`, so it is true exactly when `delete_stage` would
delete the stage. The setup read (`live-writes.ts` `fetchRemovableStages`) carries it as
`StageSetup.removable`, the server DTO flag the form's Remove reads. No rows unless the caller passes
`can_edit_project_details(p_project_id)`, so the history probe answers only for a project the caller
configures. `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`, `search_path = ''`; `EXECUTE`:
`authenticated` (`00002510`, revoked from `public` and `anon`). Probe `stage_removal.sql`.

### `projects.fn_stage_reorder_lock() → trigger`

`trg_stage_reorder_lock` — `BEFORE UPDATE OF sort_order ON projects.project_stages` (`00001850`). When
`sort_order` actually changes, raises (`P0001`) if the stage is past `open` / `assigned`, has any
ticket outside `backlog`, or has any `stage_assignments` row at all. `SECURITY INVOKER`, no
`search_path`; `EXECUTE` moot (a trigger).

### `projects.fn_stage_delete_cascade() → trigger`

`trg_stage_delete_cascade` — `BEFORE DELETE ON projects.project_stages` (`00001850`). **Refuses**
(`42501`, DETAIL `{reason: 'has_history'}`) the DELETE of a stage with history
(`fn_stage_has_history`) for every role, the table owner included: such a stage is archived by
`delete_stage`, never deleted, and nothing here moves money or strands a ticket (audit X16, S5;
PM-WP4b, Decision #605). Otherwise it strips the stage from every ticket's `required_stages`, then
re-points every sibling stage that waited on it
(audit C4) at what the deleted stage itself waited for, so a chain closes over the gap; a dependant
left with nothing to wait for starts with the project, which keeps
`ck_project_stages_dependency_trigger` true (Decision #593). So a direct `DELETE` of a depended-on
stage no longer fails on `project_stages_start_dependency_stage_id_fkey`, and `delete_stage` and
`sanitize_single_room_topology` rely on it rather than detaching dependants themselves. `SECURITY
DEFINER`, `search_path = public, projects, finance, org, auth`; no caller check (a trigger),
`EXECUTE` moot. Reached through `delete_stage`'s pristine branch and the sanitizer's no-history delete:
no stages policy admits a client DELETE any more (`00002011`).

### `projects.fn_guard_stage_dependency() → trigger`

`trg_guard_stage_dependency` — `BEFORE INSERT OR UPDATE OF start_dependency_stage_id, project_id ON
projects.project_stages` (`00001850`; function `00001130`; Decision #593, audit C1, C2). A stage's
predecessor is a stage of the **same project**, and no stage waits for itself, directly or through
other stages. The foreign key names the table, not the project, and before this guard nothing
refused A → B → A however it was written: `create_project`'s payload, a direct UPDATE under the
stages FOR ALL policy, or two setup saves that each look harmless alone. Every stored edge counts,
whatever the stage's `start_trigger_type`, so no edge a later write re-activates can loop. It walks
the edges upstream from the new predecessor with a recursive `UNION` (not `UNION ALL`), which
terminates even over a cycle stored before the guard existed. It takes
`pg_advisory_xact_lock(hashtext('stage_deps:' || project_id))` first, so two transactions adding
opposite edges cannot both pass: the second waits for the first to commit, and its walk sees the
first one's edge (`stage_dependency_race.sql`, which fails with the lock removed). Moving a stage to
another project is refused while a stage of its old project waits for it. Refusals are `23514`:
"That stage is not part of this project." (DETAIL `dependency_foreign`) and "A stage cannot wait for
itself, directly or through another stage." (DETAIL `dependency_cycle`), which the service maps to
`422` under those codes. `SECURITY DEFINER`, `search_path = ''`, so the walk sees every stage of the
project whatever the caller may read; it binds every path, definers included. A trigger: `EXECUTE`
moot. Probes: `stage_dependency_guard.sql`, `stage_dependency_race.sql` (commits; `--disposable`).

### `projects.fn_guard_stage_status() → trigger`

`trg_guard_stage_status` — `BEFORE INSERT OR UPDATE OF status ON projects.project_stages`
(`00001850`; function `00001130`; PM-S3, audit X19). A stage's stored status is the money doors'
alone: the hire doors write `assigned`, `fund_stage` `in_progress`, `approve_stage` (through
`fn_settle_stage`) and `complete_project` `paid`, and the Fair Exit and the project cancel
`cancelled`, every one a `SECURITY DEFINER`. A statement a client role runs (`current_user` `anon`
or `authenticated`, `fn_ticket_immutability_guard`'s idiom) is refused `42501` when an UPDATE
changes the status ("A stage's status is kept by the doors that fund, settle and cancel it, and cannot
be written directly.") or an INSERT names one past `open`; an UPDATE that leaves it as it is passes.
Before it, review authority could write any status under the stages FOR ALL policy, `paid` with
escrow still held included, directly or through `apply_write_batch`. INVOKER, `search_path = ''`:
inside a definer door `current_user` is its owner, so the doors pass; the platform (`postgres`,
`service_role`) is not judged. A trigger: `EXECUTE` moot. Probe: `stage_display_status.sql`.

### `projects.fn_enforce_structure_variation() → trigger`

Two bindings in `00001850`: `trg_enforce_structure_variation_tickets` (`BEFORE INSERT ON
projects.tickets`) and `trg_enforce_structure_variation_stages` (`BEFORE INSERT ON
projects.project_stages`). Caps by `projects.structure_variation`: `one_off` ≤ 1 ticket; `single_task`
≤ 1 stage and ≤ 1 ticket; `single_stage` ≤ 1 stage; `standard` / `NULL` unlimited. Archived stages
(`archived_at`) are not counted (Decision #163). Raises `P0001`.
`SECURITY INVOKER`, no `search_path`, so the counts are taken under the inserting role's RLS.
`EXECUTE` moot (a trigger).

### `projects.fn_enforce_structure_variation_switch() → trigger`

`00001130` (audit F2, DL S6). The same caps, held when the **shape** changes rather than when a row is
added: `trg_enforce_structure_variation_switch` (`00001850`) is a `CONSTRAINT TRIGGER AFTER UPDATE OF
structure_variation ON projects.projects`, `DEFERRABLE INITIALLY DEFERRED`, `WHEN (OLD.structure_variation
IS DISTINCT FROM NEW.structure_variation)` — judged at commit, because a setup save switches the shape
first and retires the extra stages after it (`sanitize_single_room_topology`, through
[`apply_write_batch`](#projectsapply_write_batchp_ops-jsonb--jsonb)) in the same transaction. It
re-reads the row's variation at commit; `standard` passes. Then `one_off` with > 1 ticket, `single_task`
with > 1 live stage or > 1 ticket, `single_stage` with > 1 live stage → `check_violation` (`23514`).
Tickets are never trimmed, so a switch the remaining tickets would break is refused. `SECURITY
DEFINER`, `search_path = public, projects`, so the counts see every row. `EXECUTE` moot (a trigger).
The trigger is dropped and re-created (a constraint trigger cannot be `OR REPLACE`d).

### `projects.fn_stage_window(p_stage_id uuid) → tstzrange`

`00001130` §3. A stage's scheduled `[start, end)`: `fixed_start_date` (else `-infinity`) to
`file_due_date`, else `session_end_date` (else `infinity`). An undated stage is therefore
`[-infinity, infinity)` and overlaps every other window. `LANGUAGE sql`, `STABLE`, `SECURITY
DEFINER`, `search_path = public, projects`; `EXECUTE`: `service_role` only — no client grant; no
caller check (moot for clients; it discloses a stage's dates to a caller holding its id).

### `projects.fn_assignee_slot_conflict(p_stage_id uuid, p_assignee_type assignment_type, p_freelancer_id uuid, p_team_id uuid) → boolean`

`00001130` §4, the double-booking guard `assign_from_application` and `fn_apply_invitation_decision`
use: true when the freelancer /
team holds a live assignment (not `released` / `cancelled` / `declined` / `completed`) on a
**different**, not `cancelled` stage whose `fn_stage_window` overlaps this one's. A cancelled stage
books nobody: cancelling an engagement or ending a stage under Fair Exit keeps its seat as the record
(read access and history read it) but frees its holder for other work. `STABLE`, `SECURITY DEFINER`,
`search_path = public, projects`; `EXECUTE`: `service_role` only — no client grant; no caller check
(moot for clients; an oracle on whether a named person is booked in a window).

---

## The dependency engine (`00001130`, PM-D7b; Decision #338 ruling P3, Decision #608)

A stage that waits for another (`start_trigger_type = dependent_on_stage` naming a predecessor) is
**closed to work until it opens**: staffing (seats, invitations, applications) and prepayment work as
on any stage, but a claim, an assignment and any entry into work are refused. Every other stage is
open: `set_project_status` stamps `opened_at` at publish on each one that waits for nothing, and such
a stage is open with or without the stamp (`create_stage` adds one after publish unstamped, since the
setup save sets a new stage's dependency after creating it). All are `SECURITY DEFINER`,
`search_path = ''`; the internal ones have no `EXECUTE` grant (`00002510`). Probe:
`stage_dependency_engine.sql` (ROLLBACK).

| Function | Kind | What it does |
| :-- | :-- | :-- |
| `projects.fn_stage_is_open(p_stage_id uuid) → boolean` | `LANGUAGE sql`, `STABLE`, internal | True unless the stage is `dependent_on_stage`, names a predecessor and has no `opened_at`. An unknown id reads open. |
| `projects.fn_stage_opens_at(p_stage_id uuid) → timestamptz` | `LANGUAGE sql`, `STABLE`, internal | When a waiting stage is due to open (#608 (a)); `NULL` for a stage that waits for nothing or has opened, and while unknown. A delay of 0 or more: the predecessor's `completed_at` (once `paid`) plus that many days. A negative delay: the earlier of that completion and the predecessor's deadline (`fn_stage_deadline`) less the delay's days, never before its `started_at`; the deadline counts only once the predecessor has started and while it is neither `cancelled` nor archived. |
| `projects.fn_stage_waiting_message(p_stage_id uuid) → text` | `LANGUAGE sql`, `STABLE`, internal | "This stage starts when <predecessor> completes." |
| `projects.fn_guard_stage_open_work() → trigger` | `trg_ticket_stage_open_gate`, `BEFORE INSERT OR UPDATE OF status, current_stage_id ON projects.tickets` (`00001850`) | Refuses a ticket entering `claimed`, `in_progress` or `in_review` on a waiting stage, or moved onto one while in work: `55000`, the stage's sentence, DETAIL `stage_waiting` (the service's `409`). It binds every path: `claim_ticket`, `fn_assign_ticket_core`, `move_ticket`, a direct write and the definer doors. |
| `projects.fn_open_stage(p_stage_id uuid, p_actor uuid, p_at timestamptz, p_reason text) → boolean` | plpgsql, internal | Opens a waiting stage once: locks it, answers `false` for an archived or open one, stamps `opened_at`. With `chain_reaction` on (never on a personal project) it holds escrow for each fundable ticket waiting there with nothing held, through `finance.fn_hold_ticket_escrow` at the stage's own price (a prepayment, payee unbound, when unclaimed: Decision #197); a refused hold (`PF402`) marks it Needs funding (`fn_mark_needs_funding`, DETAIL `trigger: dependency_open`). Off, the tickets stay Draft. A held, assigned ticket in Ready moves to `in_progress` and a held one in Backlog to Ready, each with a `ticket_history` `status_changed` row (`reason: stage_opened`). The stage's seats (its freelancers and each seated team's active members) and the client are told `stage.opened` (`p_reason` `schedule` or `by_hand`). |
| `projects.fn_open_due_dependants(p_stage_id uuid, p_actor uuid) → integer` | plpgsql, internal | Called by `fn_settle_stage` when the stage is paid: opens at once each live dependant of an active project whose opening time has already come (a delay of 0, or a negative delay already past). The rest wait for the sweep. |
| `projects.fn_open_due_stages(p_now timestamptz DEFAULT now(), p_limit integer DEFAULT 200) → integer` | plpgsql, `EXECUTE` `service_role` | The sweep (job `projects-open-due-stages`, every 15 minutes): the due stages of active projects, earliest first, `FOR UPDATE OF ps SKIP LOCKED`, each opened once. A stage that fails is logged (`ops.fn_log_scheduler_event`, `open_failed`) and the rest carry on; a second run opens and holds nothing twice. |
| `projects.open_stage(p_project_id uuid, p_stage_id uuid) → jsonb {opened, opened_at}` | plpgsql, `EXECUTE` `authenticated` | The manual door (#608 (b)): signed in (`42501`), review authority (`can_review_project`, `42501`) and `fn_assert_business_actor(…, 'hire')`; a live stage of the project (`23514`, "That stage is not part of this project.") on an `active` project (`55000`, "A stage opens once the project is live."). Opens it now whatever its predecessor's state, early or after a predecessor that will never complete (ended under Fair Exit, or archived), funded as above. `opened: false` for a stage already open. `POST /api/projects/:id/stages/:stageId/open`. |
| `projects.get_stage_openings(p_project_id uuid) → TABLE (stage_id uuid, waiting boolean, waiting_for uuid, opens_at timestamptz, opened_at timestamptz)` | `LANGUAGE sql`, `STABLE`, `EXECUTE` `authenticated` | Each live stage's opening, for a caller with `has_project_access` (no rows otherwise): whether it waits, the stage it waits for, when it opens once known, when it opened. The board, the stage header and the Timeline read it (`services/projects/stage-openings.ts`); a failed read shows every stage open, and the gate still refuses. |

## Transactional write batch (`00001130`, DL S7)

A setup save and a ticket commit used to be several PostgREST requests (the project row, its status,
visibility, attachments, the stage reconcile through `create_stage` / `delete_stage` /
`reorder_stages`, staffing roles, `sanitize_single_room_topology`; a ticket row then `move_ticket`),
each its own transaction, so a refusal part-way left the earlier writes committed under a form that
said nothing was saved. The services still PLAN those writes as before
(`packages/backend/services/projects/live-writes.ts`, `write-batch.ts`) and send them here as one
ordered list that lands whole or not at all; the project budget roll-up runs after the batch.
Regression probe: `supabase/probes/write_batch_and_stale_moves.sql`.

### `projects.apply_write_batch(p_ops jsonb) → jsonb`

**`SECURITY INVOKER`**, `search_path = public, projects, auth`; `EXECUTE`: `authenticated`
(`00002510`). Every statement runs as the caller under the same RLS and column grants the individual
requests met, and every RPC keeps its own authority check — the batch grants nothing a caller could
not already do one request at a time; it only removes the gaps between them. `auth.uid() IS NULL` →
`42501`; `p_ops` not an array → `invalid_parameter_value`.

`p_ops` is an array of ops, run in order:

| Kind | Shape | Allowlist |
| :--- | :---- | :-------- |
| `update` | `{table, id, patch:{col:value}, field?, ref?}` — by `id`, columns from `jsonb_populate_record` | `projects`, `project_stages`, `stage_staffing_roles`, `tickets` |
| `insert` | `{table, row:{col:value}, field?, ref?}` — stores the new `id` | `stage_staffing_roles`, `project_attachments`, `tickets`, `stage_submissions`, `submission_files` (a saved draft and its file links, PM-WP9) |
| `delete` | `{table, match:{col:value}, expect?, field?}` | `stage_staffing_roles`, `project_attachments` |
| `rpc` | `{fn, args:{…}, field?, ref?}` | `set_project_status`, `create_stage`, `delete_stage`, `reorder_stages`, `sanitize_single_room_topology`, `move_ticket` (with `p_expected_updated_at`), `save_project_terms` (the contract, Decision #671), `change_ticket_attachments` (a ticket's files, saved with the ticket, Decision #679) |
| `version` | `{id, expected, field?}` — `id` is a project | `projects` only |

`version` is a setup save's optimistic-concurrency check (ST1). It reads the project row
`FOR UPDATE` under the caller's RLS and compares its `updated_at` with `expected`, the version the
caller's copy was read at, truncated to milliseconds on both sides because the version crosses JSON.
A mismatch raises SQLSTATE **`PS409`** "This project changed somewhere else. Your last change was not
saved." with the current `updated_at` as its DETAIL. A row the caller may not update raises
`not_written`, so a stranger learns no version. On a match it touches the row (the
`trg_projects_touch_updated_at` trigger stamps `now()`), so a save that writes only stages or roles
still advances the version. The service plans it first, so a stale save is refused before any other
op runs, and the row lock serialises two concurrent saves.

Any other table or function → `42501`; an unknown kind or an empty `patch` / `row` / `match` →
`invalid_parameter_value`. Before each op runs, every value of the exact shape `{"$ref": name}` is
replaced (`fn_batch_resolve`) by what an earlier op stored under `ref`, so a stage created in the batch
can be patched, given roles and ordered in the same batch. An `UPDATE` that touches no row (RLS
filtered it, or the id names nothing), an `INSERT` that writes none, and a `DELETE` marked `expect`
that removes none raise SQLSTATE **`PW403`** `not_written`. Any failure is re-raised with its own
code, message and detail and `HINT field:<field>`, so the service attributes it to the form section
the op came from. Returns `{"refs": {name: value}}`.

### `projects.fn_batch_resolve(p_value jsonb, p_refs jsonb) → jsonb`

The batch's reference binder. Walks objects and arrays and replaces every single-key `{"$ref": name}`
with `p_refs -> name`; an unknown name → `invalid_parameter_value` "Write batch: unknown reference …".
Pure: `IMMUTABLE`, `SECURITY INVOKER`, `search_path = ''`. `EXECUTE`: `authenticated` (`00002510`),
because the invoker batch calls it as the caller.

---

## Tickets

### The named ticket-status sets (`00001110`, O·WP5b; Decision #338, ruling P5 (e))

Three `IMMUTABLE` `LANGUAGE sql` predicates over `public.ticket_status`, the one SQL list of each set.
`packages/types/projects/work-status.ts` and `board.ts` hold their TypeScript twins.

- **`projects.fn_is_work_status(p_status public.ticket_status) → boolean`**: `claimed` ·
  `in_progress` · `in_review` (`WORK_STATUSES`). Read by `fn_ticket_escrow_sync`'s work-start and
  claim gates (Decisions #165, #466) and by `fn_ticket_insert_work_gate`.
- **`projects.fn_is_work_locked_status(p_status public.ticket_status) → boolean`**: `claimed` ·
  `in_progress`, somebody working the ticket right now (`WORK_LOCKED_STATUSES`, `ticketWorkLocked`).
  Read by `fn_assert_ticket_move` (the client's move waits for the hand-back, #94),
  `fn_enforce_ticket_checkout_desc`, `fn_open_workload_report` and `file_workload_report` (#290).
- **`projects.fn_is_held_status(p_status public.ticket_status) → boolean`**: in work plus
  `reported_hidden` (`HELD_TICKET_STATUSES`), what a person holds. Every $W_i$ sum in `00001140`
  reads it: `check_ticket_capacity`, `fn_sync_workload_intensity`, `get_workload_capacity`,
  `get_my_workload_capacity`, `auto_assign_round_robin` and `assign_parallel_stream`.

A NULL status answers NULL, as the inline `IN (…)` lists they replaced did, so `NOT fn_is_…(OLD.status)`
keeps its shape. They carry no `SET` clause on purpose: the planner inlines an `IMMUTABLE` SQL
invoker without one, so `WHERE projects.fn_is_held_status(t.status)` is planned as the list itself and
keeps any index on `tickets.status`. Every name in them is schema-qualified. `EXECUTE`:
`authenticated`, `service_role` (INVOKER triggers and `file_workload_report` read them); not `anon`.

Still listed inline, because they are other sets: the assignee's columns (`todo` · `claimed` ·
`in_progress` · `in_review`, `ASSIGNEE_MOVE_STATUSES`) and the door-only statuses, which are PM-WP6's
move matrix (probe `ticket_move_matrix.sql`); and the open-to-hand-out pair `backlog` · `todo` in
`fn_assert_ticket_assignable` and the two routers. Outside `00001110` / `00001140` the three sets are
still restated inline (`00001020`, `00001030`, `00001100`, `00001120`, `00001130`, `00001150`,
`00001210`, `00001260`, `00001400`, `00003001`).

Probe: [`supabase/probes/work_status_parity.sql`](../../../supabase/probes/work_status_parity.sql)
holds the one truth table (every status × the three sets) and checks the predicates against it, their
NULL answer, the nesting work-locked ⊂ in work ⊂ held, that they inline, and who executes them.
`packages/types/projects/work-status.parity.test.ts` reads the same rows and checks the TypeScript
sets, so a status added to one side only fails one of the two.

### `projects.move_ticket(p_ticket_id uuid, p_to_status ticket_status, p_to_stage_id uuid DEFAULT NULL, p_sort_order integer DEFAULT NULL, p_expected_updated_at timestamptz DEFAULT NULL, p_clear_stage boolean DEFAULT false) → jsonb`

The guarded column transition the board calls. Returns the updated ticket row as `jsonb`. A move that
names no stage keeps the ticket in the one it has; `p_clear_stage` is the board's New lane, the
stage-less backlog (Decision #421). It writes one `ticket_history` row (`stage_moved` when the stage
changes, else `status_changed`) only when the status or the stage changes: the ticket save path
re-asserts the lane on every edit, and a move to where the ticket already is records nothing. The five-argument form is dropped by name in the migration and
every existing call resolves against this one. A ticket with a live dispute does not move (`PD409`, after the access check;
`finance.fn_ticket_has_live_dispute`, PROJECTS EX2, Decision #549), and `fn_ticket_immutability_guard` refuses a client
statement that would change its status or stage the same way.

| Guard               | Rule                                                    |
| :------------------ | :------------------------------------------------------ |
| Any transition      | `projects.has_project_access(project)`                  |
| Stale board         | when `p_expected_updated_at` is given, it must equal the row's `updated_at` to the millisecond, else `PS409` (DL S8) |
| → `completed`       | **additionally** `projects.can_review_project(project)` |
| Cross-project stage | `p_to_stage_id` must belong to the ticket's project.    |
| `p_clear_stage`     | only with `p_to_status = 'backlog'`, else `23514` "Only the New backlog takes a ticket out of its stage." Checked after the move authority below, it is open only to a ticket nobody has claimed or delivered against — no assignee, no `claimed_at`, no submission — else `23514` "Only a ticket nobody has claimed goes back to New." (the app's `ticketLeavesStage`, a `422`). Funding is no bar: a fully paid ticket stays paid in New and a per-stage one reads unpaid there |
| → `claimed` / `in_progress` / `in_review` from outside work | an escrow must be held — the no-hold-no-work gate in `trg_ticket_escrow_sync` raises `PF402` (Decision #165) — and somebody must hold the ticket: a ticket with no assignee raises `PF402` "A freelancer starts this ticket by claiming it." (`reason: 'unclaimed'`, Decision #466; the app's `UNCLAIMED_WORK_MESSAGE`, a `422`). The claim is the way into work |
| Another stage, on a claimed ticket | **additionally** `projects.can_review_project(project)` — refused `42501` by `trg_ticket_immutability_guard`, because the hold is priced from the current stage (Decision #291) |
| Any move of a claimed ticket | `projects.fn_assert_ticket_move` (below, Decision #293): only its assignee or review authority; the assignee only between `todo` / `in_progress` / `in_review` (and out of `claimed`); review authority not while it is `claimed` / `in_progress` (#94); nobody into `claimed`, `cancelled` or `reported_hidden` |
| A stage the ticket does not list | `p_to_stage_id` other than the stage it sits in must appear in its `required_stages`, else `23514` "This ticket doesn't include this stage." (Decision #428; the app's `ticketIncludesStage` / `STAGE_NOT_INCLUDED_MESSAGE`, a `422`). A ticket listing none goes anywhere. Asked AFTER the write so every authority refusal above — the function's and the ticket guards' — answers first; the refusal rolls the write back |

⚠️ **`status` is a money-moving column.** `trg_ticket_escrow_sync` releases escrow on entering
`completed` and holds it on claim, which is why only the client/owner may drop a card into Done — a
freelancer must not be able to self-confirm delivery. The same rule holds on the table path, where
`trg_ticket_authority_guard` enforces it (see [Escrow settlement doors](#escrow-settlement-doors)).

`p_sort_order` carries the card's new position within its destination lane and is **defaulted**, so
the three-argument call sites that predate it keep resolving to this same function. It is honoured
**only** for a move into `backlog`: `projects.fn_ticket_ordering_guard` RAISES on any `sort_order`
change outside that lane, because every other column is ordered by `updated_at` rather than by hand,
so forwarding a position there would turn an ordinary drag into an error the board cannot explain.

`p_expected_updated_at` (DL S8) is the ticket's `updated_at` as the mover's board last read it. When
it is given and the row has changed since, the move is refused with SQLSTATE `PS409` "This ticket
changed since your board loaded it. Refresh and try again." — a drag on a stale board must not
silently overwrite a move made elsewhere. Compared after the access check (a stranger learns nothing
about when the row changed) and truncated to milliseconds, because the board carries the timestamp
through JSON. `NULL` keeps last-writer-wins for callers that hold no reading of the row. Adding it
changed the signature, so the `00002510` grant names the five-argument form.

Every move writes a `projects.ticket_history` row, which is why that table has no client write
policy (see [Policies.md](Policies.md)).

`SECURITY DEFINER`, `search_path = public, projects, finance, org, auth`; `EXECUTE`: `authenticated`,
`service_role`. The ticket row is read `FOR UPDATE`, so the move is judged on the row it writes.
Refusals: unknown ticket `no_data_found` (`P0002`); the authority guards `insufficient_privilege`
(`42501`); a stale `p_expected_updated_at` `PS409`; a foreign stage `check_violation` (`23514`);
entering work with no held escrow `PF402` ("Needs funding — …", from the trigger).

### `projects.fn_assert_ticket_move(p_project_id uuid, p_assignee_id uuid, p_from_status ticket_status, p_to_status ticket_status, p_from_stage uuid, p_to_stage uuid) → void`

`00001110`. Who may move a ticket, claimed or not (Decision #293; Decision #338, rulings P5 (a), (b); Decision #596 (a); PM-WP6). Returns when the
move is allowed and raises `42501` otherwise. Called by `move_ticket`, which is a definer that RLS
never sees, and by `fn_ticket_immutability_guard` for a statement PostgREST runs directly.

| Caller | Allowed | Refusal |
| :----- | :------ | :------ |
| Anyone gated, first (PM-WP5a, DL §3 W6) | no move **out of** `reported_hidden`, to another column or stage, for the assignee and review authority alike: a suspended ticket leaves Hidden when the client answers its report (`answer_workload_report`), when the report lapses or is dismissed, or when the client settles it through a money door, and each closes the report | "Answer the workload report (raise its W_i) or settle the ticket." |
| A ticket nobody has claimed (`p_assignee_id` NULL) | review authority (`can_review_project`) or a delegated ticket manager (`is_ticket_manager`) moves it anywhere, and only review authority into `completed`; entering work still takes a claim (the `PF402` gate) | "Only the client moves a ticket nobody has claimed yet." · "Only the client confirms a ticket Done." |
| Neither the assignee nor the client side that manages the project (another freelancer, a business member without `manage_projects`, a ticket manager) | nothing | "Only the client's project managers or the freelancer working this ticket may move it." |
| Anyone but the client side, on a claimed ticket | no stage change: the stage is part of its terms (#291, #596 (a)) | "Only the client's project managers move a claimed ticket to another stage." |
| Anyone gated | never **into** `claimed`, `cancelled` or `reported_hidden`. A claim enters `claimed`, the stage's cancellation (`cancel_stage_fair_exit`) enters `cancelled` and a workload report enters `reported_hidden`. | "A ticket enters that state by a claim, its stage's cancellation or a workload report, never by a move." |
| The assignee | from `todo` / `claimed` / `in_progress` / `in_review` to `todo` / `in_progress` / `in_review`. A stage change is then the stage rule's to refuse (#291). | "You move your ticket between To do, In progress and In review; any other move is the client's." |
| The client side that manages the project (`fn_business_actor_can(…, 'manage_projects')`: the owner or client person, or a member of the paying business holding `manage_projects`) | any move except from `claimed` / `in_progress`: status or stage (#94) | "A freelancer is working this ticket — it can be moved once the work is handed back." |

Why `claimed` is closed: a move into it restamps `claimed_at` (`fn_ticket_claim_before`), and
`fn_release_expired_claims` refunds an expired claim's escrow to the client in full when the claim
held it (a prepaid one is re-armed, Decision #516). Verified by execution
against the earlier definitions: the client moved a ticket handed back for review to `claimed`, and the
sweep refunded the whole 800,000 hold to the client, so the freelancer was paid nothing for delivered work.

Not gated: an unchanged status and stage, one person on both sides (the assignee who also holds
`manage_projects`) except out of Hidden, `security.is_admin()`, a `NULL` `auth.uid()`. The Hidden
refusal runs before the payee and client-side rules. The whole rule is status × stage × role: its truth
table is `supabase/probes/ticket_move_matrix.sql` (1,536 cells), which `ticketMoveAllowed`
(`packages/types/projects/board.ts`) is held to by `board.matrix.test.ts`, and the board stamps each
card's `canMove` / `moveTargets` from it (PM-WP6). A move used to lift the suspension and leave the report
open. The reporting assignee is also refused by the suspension guard (#290).
`SECURITY INVOKER`, `STABLE`, `search_path = public, projects, security, auth`; `EXECUTE`:
`authenticated`, because the INVOKER trigger calls it as that role. It writes nothing. Regression
probes: `supabase/probes/ticket_move_authority.sql`, `ticket_move_matrix.sql`.

### `projects.propose_ticket_due_date(p_ticket_id uuid, p_stage_id uuid, p_due_date date, p_note text DEFAULT NULL) → jsonb`

`00001120`. A claimed ticket's date changes by agreement (Decision #338, ruling P5 (c); Decision #596
(b), (c); PM-WP6): one side proposes. The caller is the assignee or the client side that manages the
project (`fn_business_actor_can(…, 'manage_projects')`), never one person on both sides (they edit the
date directly). The ticket is claimed work (To do, Claimed, In progress or In review with an assignee)
with no proposal waiting, on a project whose finance settings carry due dates. `p_stage_id` names the
stage whose `required_stages[].due_at` moves, and must be NULL on a ticket dated only as a whole (whose
`due_date` moves). `p_due_date` is today or later (UTC) and not the date it already has; `p_note` at
most 500 characters. Writes the `due_date_proposed*` columns, a `due_date_proposed` history row, and
`ticket.due_date_proposed` to the other side (`projects.fn_ticket_client_movers`, or the assignee).
Returns `{ticket_id, stage_id, from, to, note, proposed_by, side}`. Refuses `42501` (not a side),
`55000` (not claimed work, both sides, no due dates), `PS409` (one waits), `PD409` (live dispute),
`22023` (the date or the stage), `P0002` (unknown or unreadable ticket). `SECURITY DEFINER`,
`search_path = ''`; `EXECUTE`: `authenticated`. Probe: `ticket_due_date_agreement.sql`.

### `projects.answer_ticket_due_date(p_ticket_id uuid, p_accept boolean) → jsonb`

`00001120`. The other side answers the waiting proposal: the client side that manages the project
answers its freelancer, the freelancer answers the client; the proposer never does. Accepting writes
the date — the proposed stage's `required_stages[].due_at`, or the ticket's `due_date` — under the
transaction-local `projects.due_date_agreement` setting, the one write `fn_ticket_immutability_guard`'s
claimed-terms freeze admits; the ticket's own date stays derived (`fn_enforce_ticket_due_date`), and each
held escrow on that stage (every one, on a whole-dated ticket) is re-judged by
`finance.fn_stamp_bonus_deadline` (#572 (c), #578 flag (b)). Declining moves nothing. Either clears the
proposal, writes a `due_date_agreed` / `due_date_declined` history row and tells the proposer
(`ticket.due_date_answered`). Refuses `42501` (not the other side), `55000` (nothing waits, or the
stage left the ticket), `PD409`, `P0002`. `SECURITY DEFINER`, `search_path = ''`; `EXECUTE`:
`authenticated`.

### `projects.fn_ticket_client_movers(p_ticket_id uuid) → uuid[]`

`00001120`. The client side that may move a claimed ticket and answer its freelancer's proposal: the
owner or client person and every active member of the paying business holding `manage_projects`, never
the assignee. Internal (no client role executes it).

### `projects.claim_ticket(p_ticket_id uuid, p_assignee_id uuid, p_legal jsonb DEFAULT NULL, p_estimated_delivery_at timestamptz DEFAULT NULL) → uuid`

`00001120` (reworked in `0310`). Self-claim only. Guards, in order: `auth.uid() IS NULL` → `42501`
("Sign in to claim a ticket."); `p_assignee_id` ≠ `auth.uid()` → `42501` (pinning someone else is
`assign_ticket_manual`); an estimate not after now → `22023` "Your expected delivery date has to be
after you claim the ticket." (PM-WP5b, Decision #597 (B)); unknown ticket → `no_data_found` (`P0002`); not
`has_project_access(ticket's project)` → `42501`; a live dispute on the ticket (`finance.fn_ticket_has_live_dispute`, PROJECTS EX2, Decision #549) → `PD409`; the ticket's stage not in `open_pull` assignment
mode (a ticket with no stage counts as `open_pull`) → `check_violation`, except on a `manual` stage
for the freelancer the ticket is pinned to (`tickets.pinned_assignee_id`), whose claim is the
acceptance of the pin (Decision #547); the caller holds no live
seat on the ticket's stage ([`fn_holds_live_seat`](#projectsfn_holds_live_seatp_stage_id-uuid-p_user_id-uuid--boolean))
or the ticket has no stage → `42501` "You are not hired on this ticket's stage, so you cannot claim it." (Decision #338
(i): project access alone let a freelancer seated on one stage hold the client's money for work on
another). Then delegates to
`fn_assign_ticket_core(p_ticket_id, p_assignee_id, true)` and returns its answer: the held escrow's id,
or `NULL` when the hold was **refused** — the claim did not happen and the ticket is now
`needs_funding` (Decision #165). A claim that held an escrow on a non-personal project then asks for
the IP Transfer Deed once per version (`org.fn_require_legal_acceptance('ip-transfer-deed', p_legal)`,
Decision #534): until the caller has accepted the version in effect it refuses `PN409`
`legal_acceptance_required` with DETAIL `{document, version}` and the claim unwinds whole; `p_legal`
(`{"ip-transfer-deed": "1.0"}`, the version the dialog showed) records the acceptance inside the claim.
Every other refusal is said first, and a refused hold asks nothing. When the claim happened,
`p_estimated_delivery_at` is written to `tickets.estimated_delivery_at`: the claimant's estimate,
shown to the client and read by the Reliability Index's estimate accuracy (PM-WP5b). `SECURITY DEFINER`,
`search_path = public, projects, finance, org, security, auth`; `EXECUTE`: `authenticated`,
`service_role`.

A signed-in caller cannot attach another person to a ticket — and so cannot hold the client's escrow
against them; `supabase/probes/function_grants.sql` is the regression check.

**App caller:** `POST /api/projects/ticket/claim` `{ projectId, ticketId }` (`ClaimTicketSchema`) →
`ProjectBackendService.claimTicket` → `live-claim.ts` `claimTicketRow`, in the caller's JWT with
`p_assignee_id` always the session's own user. The board's **Claim** control and a provider's drag of
an unclaimed card into In Progress both land here — never on `move_ticket`, which sets no assignee and
so always meets `PF402` from the escrow sync. `claimRefusal` words each refusal: `NULL` → 402
`needs_funding`; `PK403 payout_not_ready` → 403 with the payout gate's `details` (fix link for
`self`); `PM403` → the age gate's 403; a cap breach → 409 `over_capacity` in the database's own
sentence; a lost race → 409 `already_claimed`; no description → 422; not `open_pull` → 422; no seat
→ 403 `not_permitted` in the database's sentence; a ticket not open to claim → `refusalFrom`'s answer.
`supabase/probes/claim_seat_and_price_lock.sql` is the regression check for the seat and status rules.

### `projects.fn_holds_live_seat(p_stage_id uuid, p_user_id uuid) → boolean`

`00001130`. The roster rule behind both the self-claim (`claim_ticket`) and the owner's pin
(`assign_ticket_manual`): true when `p_user_id` holds a `stage_assignments` row on `p_stage_id` in
`assigned` / `accepted` — their own (`assignee_type = 'freelancer'`) or a team's they are an `active`
`org.team_members` member of. A released, completed or unfunded seat is not one; a `NULL` stage or
user is `false`. `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`, `search_path = ''`; no caller check
(called by the two definer doors). Regression probes: `claim_seat_and_price_lock.sql`,
`seat_lock_and_capacity.sql`.

**Ticket triggers** (`00001110`, bound in `00001850`). The settlement guard is under
[Escrow settlement doors](#escrow-settlement-doors). The rest below are all `FOR EACH ROW` on
`projects.tickets`, `EXECUTE` moot (triggers), with no caller check unless stated.

### `projects.fn_enforce_ticket_due_date() → trigger`

`trg_enforce_ticket_due_date` — `BEFORE INSERT OR UPDATE OF due_date, required_stages`. When any
`required_stages` element carries a `due_at`, sets `due_date` to the latest of them (midnight UTC;
a `due_at` that is not a date raises `22007`) — Decision #414. Then refuses (`P0001`) a `due_date`
that is set or moves unless the project's `allow_deadline_bonuses` is true or the project is a bought
One-Off or Task (`source_blueprint_id` set, `format = 'one_off'`), whose target date stands with or
without a bonus (Decisions #457, #468 (B); FBP DB13b); an update that leaves the date where it was
passes. `SECURITY INVOKER`.

### `projects.fn_ticket_touch_updated_at() → trigger`

`trg_ticket_touch_updated_at` — `BEFORE UPDATE`. Sets `updated_at = now()`, which orders every
non-backlog column. `SECURITY INVOKER`.

### `projects.fn_enforce_ticket_checkout_desc() → trigger`

`trg_enforce_ticket_checkout_desc` — `BEFORE UPDATE`. On entering checkout (`payment_status`
`unpaid` / `needs_funding` → `escrow_funded`, or `status` into `claimed` / `in_progress`) refuses (`P0001`) a ticket whose
`text_description` is blank **and** whose `description` is `NULL` / `{}`. `SECURITY INVOKER`.

### `projects.fn_ticket_ordering_guard() → trigger`

`trg_ticket_ordering_guard` — `BEFORE UPDATE OF sort_order`. Refuses (`P0001`) a `sort_order` change
on any ticket whose `NEW.status` is not `backlog`. `SECURITY INVOKER`.

### `projects.fn_ticket_immutability_guard() → trigger`

`trg_ticket_immutability_guard` — `BEFORE INSERT OR UPDATE`. A claimed ticket's terms bind both
parties (Decision #291): what the client's wallet is held for is not the payee's to rewrite, and
what the freelancer agreed to deliver is not the client's.

| Rule | Who it binds | Refusal |
| :--- | :----------- | :------ |
| Once `OLD.current_assignee_id` is set, `title`, `description`, `text_description`, `unit_price_cents`, `required_stages` and `workload_intensity` do not change | Every signed-in caller, **the assignee included** | Client side `P0001` "…its content is locked to the client."; the assignee `42501` "You claimed this ticket on its client's terms…" |
| Once claimed, `current_stage_id` moves only with `projects.can_review_project` | The assignee, and another freelancer on the project, on every path — `move_ticket` included | `42501` "Only the client moves a claimed ticket to another stage." |
| A claimed ticket's `status` / `current_stage_id` move by `projects.fn_assert_ticket_move` (under [Tickets](#tickets), Decision #293). A change of assignee is not a move. | A statement run as `anon` / `authenticated`. `move_ticket` applies the same rule itself. | `42501`, the predicate's sentences |
| A statement never names or moves an `estimated_delivery_at` (PM-WP5b, Decision #597 (B)): only `claim_ticket` writes it, at the claim; it is cleared only with its holder | A statement run as `anon` / `authenticated` | `42501` "A ticket's expected delivery date is its freelancer's, given when they claim it; it can't be written here." |
| A statement never names or moves a `pinned_assignee_id` (Decision #547); it may clear one, and a ticket that leaves its stage, by any path, is unpinned before the other rules run | A statement run as `anon` / `authenticated` (the clearing: every path) | `42501` "A ticket is assigned to a freelancer through the board, not written to somebody directly." |
| A statement never names or swaps a `current_assignee_id` — an `INSERT` with one, or an `UPDATE` that sets or changes it; clearing it (the owner's removal) stays a direct statement. Work is handed out only through `fn_assign_ticket_core`'s doors, which ask for the seat, the caps, the age and payout gates and the routing mode; a swap would also leave the held escrow bound to the previous payee (Decision #338 (i)) | A statement run as `anon` / `authenticated` | `42501` "A ticket is claimed or assigned through the board, not written to somebody directly." |
| An `INSERT` that names a `current_assignee_id` needs `projects.can_review_project` (the definer doors' backstop; a direct statement already met the row above) | Every signed-in caller | `42501` "A ticket is written by its client; a freelancer claims it." |
| `payment_status` and `total_amount_paid` do not change; an `INSERT` starts them `unpaid` / `0` | A statement run as `anon` / `authenticated` | `42501` |
| A ticket manager's statement changes only the composer's columns (`title`, `description`, `text_description`, `current_stage_id`, `owner_user_id`, `priority`, `workload_intensity`, `required_stages`, `tasks`, `due_date`, `unit_price_cents`, `sort_order`); its `INSERT` starts unclaimed in `backlog` | A statement run as `anon` / `authenticated` by neither the owner nor the ticket's assignee — admitted only by the _Ticket managers_ policies (Decision #294) | `42501` "You may edit a ticket's content for the client, not its assignee, status or payment." / "A ticket you write for the client starts unclaimed in the backlog…" |

Why each is money: `finance.fn_hold_ticket_escrow` holds `COALESCE(unit_price_cents, current
stage's price)`, and approving a stage holds the next required one at once (the Chain Reaction,
Decision #210), so an assignee who could edit the price chose the figure the client's wallet was
held at next. Verified by execution: a tenfold edit, then the client's approval, held 8,000,000 for
an 800,000 stage. The stage pointer decides which stage's price is held and where the chain counts
the next installment from; `required_stages` decides how many installments there are. The
`projects` schema is exposed and _Manage tickets_ admits a self-assigned `INSERT`, which let the
payee write a ticket at its own price into the client's project. `finance.fn_auto_fund_drain` holds
any `needs_funding` ticket on a from-wallet business project, so a client statement that flips
`payment_status` started a hold nobody asked for.

Exempt: one person on both sides (the assignee who also holds `can_review_project`, as on a personal
project), `security.is_admin()`, and a `NULL` `auth.uid()` (the platform, cron, seed). The
bookkeeping rule judges only a client role's own statement: **`SECURITY INVOKER` on purpose**, so
inside a definer door — the claim's hold, a release, the chain — `current_user` is the door's owner
and the escrow functions that keep those columns pass. A statement that restates the current value
(PostgREST patching a whole row back) passes, because nothing moved.

**Delegated ticket managers (Decision #294).** A ticket's content is the client's; a freelancer
writes it only as a project manager the business client explicitly let manage tickets
([`projects.set_ticket_manager`](#projectsset_ticket_managerp_project_id-uuid-p_participant_id-uuid-p_allowed-boolean--jsonb)).
Such a manager acts for the client and is bound like the client: once a ticket is claimed its terms
are frozen (`P0001`) and its stage moves only with review authority. On an unclaimed ticket they
change the composer's columns and nothing else — an assignee is a hire, a status a move, the claim
and workload-report markers and the payment bookkeeping a settlement, each with its own door — and
they delete nothing (no policy admits it). A manager who is also a ticket's assignee is held to that
ticket as its payee. Regression probe: `supabase/probes/ticket_managers.sql`.

The workload-report window turns the `workload_intensity` rule round (Decision #290): while
`OLD.status = 'reported_hidden'` the assignee can change neither `status` nor `workload_intensity`
(`42501`, checked before the admin exemption), and the client may **raise** `workload_intensity` —
the answer to the report (`fn_adjust_workload_report`). Regression probe:
`supabase/probes/ticket_terms_payee_lock.sql`. `search_path = public, projects, security, auth`.

### `projects.fn_guard_ticket_route() → trigger`

`trg_ticket_route_guard` — `BEFORE INSERT OR UPDATE OF required_stages, current_stage_id, project_id
ON projects.tickets` (`00001850`; function `00001110`; Decision #593, audit C5, S11). A ticket's route
stays in its project: `required_stages` is jsonb and `current_stage_id`'s foreign key names the table,
not the project, and the Chain Reaction follows the route wherever it points, so the next hold would
have been priced and placed against somebody else's stage. A route a write sets must be an array of
objects, each naming a stage of the ticket's own project **once**, at an integer `order` no other
element shares (what "the next stage by order" needs to be one stage). Every stage the write brings
onto the route, and a current stage it moves the ticket to, must be **live** (`archived_at IS NULL`); a
stage the route already named may have been archived since and stays, so retiring a stage never
makes the tickets that passed through it unwritable. Each half is judged only when the write changes
it (or the ticket's project), so a move never trips over a route it did not touch. Refusal: `23514`
"That stage is not part of this project.", DETAIL `route_foreign` (the service's `422` code). Named
to sort after `trg_ticket_immutability_guard`, so a claimed ticket is refused for its lock first.
`SECURITY DEFINER`, `search_path = ''`, so the check sees every stage whatever the caller may read;
it binds every path, definers included. A trigger: `EXECUTE` moot. Probe:
`stage_dependency_guard.sql` §E.

### `projects.fn_ticket_claim_before() → trigger`

`trg_ticket_claim_before` — `BEFORE UPDATE OF current_assignee_id, status`. Stamps `claimed_at` on a
claim (assignee set from `NULL`, or status into `claimed`); a change of holder clears
`estimated_delivery_at` (`claim_ticket` writes the new claimant's after the claim, PM-WP5b); on an
assignee being cleared, resets `status = 'backlog'` and `claimed_at = NULL`. `SECURITY INVOKER`.

### `projects.fn_ticket_escrow_sync() → trigger`

`trg_ticket_escrow_sync` — `AFTER UPDATE OF current_assignee_id, status`. Claim with an assignee →
`finance.fn_hold_ticket_escrow`, whose refusal (`PF402`) aborts the claim; status into `completed` →
`finance.fn_release_ticket_escrow`, unless a live Fair Exit window owns it (#594); **assignee cleared
while a bound escrow no live window owns is still held → `55000`** "Settle this ticket first: remove
its freelancer or end it under Fair Exit" (DETAIL `{reason: 'settle_first'}`): nothing pays a removed
freelancer in full (PM-WP4b, Decision #605). Every door settles before it clears the assignee — a
removal and a deletion through `fn_ticket_close_with_history`, the claim TTL by refunding or
re-arming — so only a write that skipped them (an owner's direct UPDATE) meets the refusal. An escrow
the removing door left unbound stays held on its prepaid clock (Decision #516), and one a live window
owns is the window's. **The work-start gate (Decision #165):** entering `claimed` / `in_progress` / `in_review`
from any other status without a `held` escrow raises `PF402` "Needs funding — …" (`DETAIL`
`{state: 'needs_funding', reason: 'not_held'}`). **The claim gate (Decision #466):** the same entry
with no assignee raises `PF402` "A freelancer starts this ticket by claiming it." (`DETAIL`
`{state: 'awaiting_claim', reason: 'unclaimed'}`), so a funded ticket nobody holds (prepaid, no
payee) can't be moved into work: only a claim or an assignment starts it, and that binds the payee.
`fn_ticket_insert_work_gate` (below) is the INSERT twin of both gates, with the same code. On the trigger so `claim_ticket`, the routing RPCs,
`move_ticket` and a direct row write all meet it; moves between work states (a revision's
`in_review → in_progress`) are not an entry and are not gated. `SECURITY DEFINER`,
`search_path = public, projects, finance, org, auth`. Money-moving: on the table path its authority
is the _Manage tickets_ policy plus `trg_ticket_authority_guard`.

### `projects.fn_ticket_insert_work_gate() → trigger`

`trg_ticket_insert_work_gate` — `BEFORE INSERT` (FCA N6, FBP DB14). **No ticket is born in work:**
the escrow sync judges entry into work on UPDATE, and an INSERT has no status to enter from, so a row
written straight into `claimed` / `in_progress` / `in_review` would skip the work-start gate, the claim
gate and `fn_assign_ticket_core`'s payout-ready check. No escrow can be held for a ticket that does not
exist yet, so on a project that carries money such a row is always refused with the UPDATE gates'
own code: `PF402` "A freelancer starts this ticket by claiming it." (`DETAIL` `{state:
'awaiting_claim', reason: 'unclaimed'}`) when nobody holds it, else `PF402` "Needs funding — …"
(`DETAIL` `{state: 'needs_funding', reason: 'not_held'}`). **No role is exempt** (the service role,
a migration, a seed and a definer door included): a ticket that has to be in work is inserted out of
work and moved in by UPDATE, so the existing gates run (`supabase/seeds/07_finance.sql` moves the
seed's in-work tickets that way, after their escrows). A personal project carries no money (Decision
#192) and is passed, as the UPDATE gates pass it. **Nor is a ticket born finished or suspended**
(Decision #574, ruling (d)): `completed` is reached through the client's approval and `reported_hidden`
through a workload report, so a row written straight into either is refused `42501` ("A ticket is
completed by its client's approval and suspended by a workload report, never written that way.", the
code `fn_assert_ticket_move` gives a move into a door-owned state), on the same terms: every role,
personal projects passed; the seed writes its completed tickets To do and completes them by UPDATE
after their escrows. `cancelled` is not gated. Named to sort after `trg_ticket_immutability_guard`,
so a client statement that names an assignee is still refused there first (`42501`). `SECURITY
DEFINER`, `search_path = ''`; `EXECUTE` moot (a trigger). Probe: `supabase/probes/ticket_insert_gate.sql`.

### `projects.fn_ticket_prepay_sync() → trigger`

`trg_ticket_prepay_sync` — `AFTER UPDATE OF current_stage_id, required_stages, status` (Decision
#430), named to fire after `trg_ticket_escrow_sync`. A ticket entering `completed` or `cancelled`
gives back every stage it prepaid and never reached (`finance.fn_refund_ticket_reservations`, reason
`ticket_completed` / `ticket_cancelled`); a `required_stages` edit gives back the reservation of each
stage it drops (`stage_removed`); a ticket sent back to New (`current_stage_id` cleared) gives back
every reservation (`sent_to_new`, Decision #556 (e)); a `required_stages` edit on a ticket in New
that leaves a prepaid stage as the stage it is funded in (`fn_ticket_funding_stage`) gives that one
back (`funding_stage_reserved`), since a funding stage is held, never reserved; a `current_stage_id`
change into a stage holds the reservation of the stage it arrives in
(`finance.fn_activate_ticket_reservation`) at the amount it was bought at, never re-priced (Decision
#556 (c)) — so the Chain Reaction, a move and a funding placement all hold what was prepaid
there. A personal project is skipped. `SECURITY DEFINER`,
`search_path = public, projects, finance, org, auth`; `EXECUTE` revoked from every client role.

### `projects.fn_ticket_delete_protocol() → trigger`

`trg_ticket_delete_protocol` — `BEFORE DELETE`. The backstop behind `delete_ticket` (PM-WP4b, Decision
#605): a DELETE of a ticket with history (`fn_ticket_has_history`) raises `42501` "…archive it instead
(delete_ticket)" for every role, the table owner and the service role included; a ticket without history
holds no escrow row of any kind, so its delete moves nothing. Nothing here pays anyone any more. The
seeds load with `session_replication_role = replica`, where no trigger fires. `SECURITY DEFINER`,
`search_path = ''`; the tickets policies carry no DELETE, so only a definer reaches it.

### A ticket's files (`00001125`, Decision #679)

`projects.ticket_attachments` holds a ticket's own files: the client side's references, and the approved
deliverables of a linked project copied back. Two `SECURITY DEFINER` doors write it, one predicate reads
it, and one trigger keeps the ticket's count. None of it touches escrow, stage status or
`fn_open_due_stages`.

| Function | Kind | Behaviour |
| :------- | :--- | :-------- |
| `projects.fn_can_read_ticket_files(p_ticket_id uuid) → boolean` | sql, `STABLE`, `SECURITY DEFINER`, `search_path = ''`; `EXECUTE` `authenticated` | Whether `auth.uid()` is a party to the ticket: its assignee, the project's owner or client, review authority (`can_review_project`), or anyone with `has_project_access` while the ticket is not suspended in a workload-report window (`reported_hidden` with `hidden_until` ahead). The SELECT policy on `ticket_attachments` and the ticket arm of `files.fn_can_read` both call it, so a reader who sees a link can open its file. **No public-listing arm**: a stranger may read a public listing's tickets, never their files. |
| `projects.fn_ticket_attachment_count() → trigger` | plpgsql, `SECURITY DEFINER`, `search_path = ''`; no client `EXECUTE` | `trg_ticket_attachment_count`, AFTER INSERT OR DELETE on `ticket_attachments`: recounts `tickets.attachment_count` from the rows (`LEAST(count, 32767)`), so a cascade from a purged file never leaves it drifting. |
| `projects.change_ticket_attachments(p_ticket_id uuid, p_attach uuid[] DEFAULT '{}', p_detach uuid[] DEFAULT '{}') → integer` | plpgsql, `SECURITY DEFINER`, `search_path = ''`; `EXECUTE` `authenticated`; a write-batch `rpc` op | The client side attaches and detaches reference files, saved with the ticket (the board's commit sends the diff, `ticketAttachmentChange`). An empty change is a no-op that checks nothing. Otherwise: `28000` signed out; `no_data_found` for a ticket that does not exist; `42501` DETAIL `ticket_files` unless the caller has review authority or is a ticket manager (`is_ticket_manager`) — a freelancer's files go through Submissions; `55000` DETAIL `ticket_files` on an archived ticket or project. Each file to attach must exist, be readable by the caller (`files.fn_can_read`), not deleted, and `uploaded`: else `23514` with a jsonb DETAIL `{code: file_unknown \| file_unsettled, …}`. More than 50 files after the change is `23514`. Detaching deletes the link only. Writes `attachment_added` / `attachment_removed` history rows (`{count, file_ids}`) for what actually changed; returns the ticket's new file count. Not locked by a claim: Decision #291 freezes the ticket's terms, not its reference files. |
| `projects.copy_deliverables_to_source(p_submission_id uuid) → integer` | plpgsql, `SECURITY DEFINER`, `search_path = ''`; `EXECUTE` `authenticated` | The client's explicit copy-back. `28000` signed out; `42501` DETAIL `copy_back` unless the caller reviews the submission's project; `23514` unless the submission is `accepted`; `23514` if the project has no `source_ticket_id` ("not spun off from a ticket"); `42501` unless the caller also reviews the pipeline; `55000` if the ticket or pipeline is archived; `23514` past 50 files. Links each of the submission's files to the source ticket as `origin = 'deliverable'` with `source_submission_id`, `added_by` = the caller, skipping files already there. One `deliverables_copied` history row (`{project_id, submission_id, count}`) when anything was copied; returns the number newly copied (0 on a second press, with no history row). Never called by the approval: approving a stage copies nothing, and copying releases nothing. |

### `projects.fn_ticket_review_submission() → trigger`

`trg_ticket_review_submission` — `AFTER UPDATE OF status ON projects.tickets`, bound in `00001820`
(defined in `00001120`). On the transition **into** `in_review`, files a `pending_review`
`stage_submissions` row for the current stage attributed to `current_assignee_id` (numbered at insert
by `trg_assign_submission_number`), unless one is already pending (the idempotency pair of `submit_deliverable`); skips with a log line when there is no
stage or assignee.

On the transition **out of** `in_review` (DL S4) it closes every submission on the ticket still
`pending_review`: `accepted` when the ticket went to `completed` (the client confirmed the delivery),
else `revisions_requested`, stamping `reviewed_by = auth.uid()` / `reviewed_at = now()` where unset.
The verdict doors (`review_submission`, the paid-revision funding) settle their submission before
they move the ticket, so what is still pending here was left behind by a move, `complete_ticket` or a
stage settlement — and would otherwise sit in the explorer and `get_project_card_summary
.pending_submissions` as "awaiting review" forever. `SECURITY DEFINER`, `search_path = public,
projects, org, auth`.

---

## Escrow settlement doors

Every `projects` entry point that pays out, refunds or settles escrow (`finance.fn_release_ticket_escrow`,
`fn_refund_ticket_escrow`, `fn_fair_exit_release`). All are `SECURITY DEFINER`, so RLS never sees
the money move: **the guard inside the body and the `EXECUTE` grant are the only authorisation**.
Grants are in `00002510` ("escrow settlement doors").

| Function                                                                         | Defined    | Settles                                                        | `EXECUTE`                        | Body guard                                                   |
| :------------------------------------------------------------------------------- | :--------- | :------------------------------------------------------------- | :------------------------------- | :----------------------------------------------------------- |
| `projects.complete_ticket(p_ticket_id uuid) → void`                              | `00001120` | Ticket → `completed`; releases all its held escrow             | `authenticated`                  | signed in + `can_review_project`                             |
| `projects.delete_ticket(p_ticket_id uuid) → jsonb`                               | `00001120` | Hard-deletes a ticket without history (no money moves); **archives** every other after settling it (`fn_ticket_close_with_history(…, 'archive')`: refunded before work started, its Fair Exit floor after). Returns `{outcome: deleted \| archived, settlement, refunded_cents, paid_cents, currency, floor_tier, ends_at}`. Product caller: the board's and the ticket view's Delete / Archive (`/api/projects/ticket/delete`, Decision #605) | `authenticated`                  | signed in + `can_review_project`; `hire` when money moves; a live dispute `PD409`; already archived `55000` |
| `projects.force_complete_stage(p_ticket_id uuid) → uuid`                         | `00001130` | Releases the current installment, advances to the next live stage of the ticket's project and holds it (the Chain Reaction, when the next stage's `chain_reaction` is on); a freelancer with no live seat or no room there leaves it unassigned and claimable (Decision #593) | `authenticated`                  | signed in + `can_review_project`                             |
| `projects.approve_stage(p_project_id uuid, p_stage_id uuid) → jsonb`             | `00001150` | Completes every hired ticket still holding escrow on the stage (via `fn_settle_ticket_stage`), releasing it; refunds a still-unclaimed prepaid ticket without completing it; stage → `paid` (#194, #213); the last one lifts the handover and completes the engagement (`fn_complete_project`, #546). Returns `released_count` / `refunded_count` (tickets), `total_paid_cents`, `fee_cents`, `refunded_cents`, `splits` | `authenticated`                  | signed in + `can_review_project`; stage ∈ project; stage row locked and unsettled (#188) |
| `projects.cancel_stage_fair_exit(p_project_id uuid, p_stage_id uuid, p_tier integer) → jsonb` | `00001150` | Ends the stage at the higher of the tier (0/25/50/75/100 %) and each ticket's floor (`fn_fair_exit_floor`): each held escrow waits out its contest window, then settles (`fn_settle_fair_exit_windows`); a prepaid escrow nobody claimed back whole at once; stage → `cancelled`; the tickets left on it → `cancelled`; both sides notified (#198, PM-WP4a, #594) | `authenticated`        | signed in + `can_review_project` + `hire`; stage ∈ project; stage row locked and unsettled (#188) |
| `projects.cancel_ticket_fair_exit(p_ticket_id uuid, p_tier integer) → jsonb` | `00001150` | Ends ONE ticket the same way (`fn_ticket_fair_exit_settle(…, 'cancel')`): its escrow held in a contest window, the ticket → `cancelled`, its stage left open (#338 ruling P2 (a)) | `authenticated`        | signed in + `can_review_project` + `hire`; ticket row locked, open, on a stage, holding escrow, with no live window (`55000`) |
| `projects.cancel_project(p_project_id uuid, p_tiers jsonb, p_reason text) → jsonb` (and its bought-service wrapper `cancel_service`) | `00001150` | Any engagement, through `fn_settle_project_escrow`: unclaimed escrow back whole, each stage holding claimed work through `fn_fair_exit_end_stage` at the higher of its tier and each floor, held in contest windows (#594 ruling 2), reservations refunded, project → `cancelled`; an open dispute refuses it (`PD409`) (#456, #467; § Cancelling an engagement) | `authenticated`        | signed in + `can_review_project`; project row locked; not blocked (no open dispute, no sitting escrow, no stage mid-payment); a tier for every stage holding claimed work |
| `projects.fn_settle_fair_exit_windows(p_now timestamptz DEFAULT now(), p_limit integer DEFAULT 200) → integer` | `00001150` | **Settles** every ticket whose Fair Exit windows closed uncontested, at their tier (a refund at 0) | **`service_role`** only | none — a cron job (`projects-settle-fair-exit-windows`, every 15 min) |
| `projects.move_ticket(…)` (→ `completed`)                                        | `00001120` | Via `trg_ticket_escrow_sync`                                   | `authenticated`, `service_role`  | `has_project_access`, plus `can_review_project` for Done; a claimed ticket from `claimed` / `in_progress` not even then (#94, `fn_assert_ticket_move`, #293) |
| `projects.delete_stage(p_project_id uuid, p_stage_id uuid) → jsonb`              | `00001130` | Deletes a pristine stage; **archives** a touched one, settling every ticket on it (`fn_archive_stage`, Decision #605) | `authenticated`                  | signed in + `can_edit_project_details` (ST2, Decision #553); money on it → `can_review_project` + `hire` |
| `projects.stage_removability(p_project_id uuid) → TABLE (stage_id, removable)`   | `00001130` | Reads which stages `delete_stage` would delete                 | `authenticated`                  | `can_edit_project_details`, else no rows (ST2)              |
| `projects.remove_project_member(…)`                                              | `00001130` | Via `release_ticket_to_backlog`: each held ticket refunded before work started or ended at its Fair Exit floor after, then back to New (Decision #605) | `authenticated`, `service_role`  | project owner (`fn_member_removal_target`); `hire` when money moves |
| `projects.release_ticket_to_backlog(p_ticket_id uuid) → jsonb`                   | `00001120` | `fn_ticket_close_with_history(p_ticket_id, 'repool')`         | **none** (owner-only, internal)  | none — reachable only through `remove_project_member`        |
| `projects.fn_release_expired_claims(p_now timestamptz DEFAULT now(), p_limit integer DEFAULT 200) → integer` | `00001140` | **Refunds** or **re-arms** every claim older than the TTL | **`service_role`** only | none — a cron job |

**The claim TTL (Decision #516, PM-WP1).** `fn_release_expired_claims` releases every ticket still
`claimed` after `claim_ttl_minutes` (`security.platform_params`, default 1440; never below 1) measured
from `p_now`, oldest claim first, at most `p_limit` a run. Candidates are locked `FOR UPDATE OF t SKIP
LOCKED`: a ticket another transaction holds (its assignee starting it, a claim, a second sweep) is
skipped rather than waited on, and the `claimed` predicate is re-checked on the locked row, so a
started ticket is never touched (DL S2; a re-read under the lock that no longer matches is logged
`changed_under_lock`). The ticket's base held escrow decides the release. **Prepaid** — created before
the claim's own transaction, `escrows.created_at < tickets.claimed_at` (a hold the claim made shares its
transaction's `now()`): re-armed — `payee_type` / `payee_id` set NULL and `expires_at = p_now +
finance.fn_prepaid_escrow_ttl_hours(project)` (120h service, 168h client project), its `reserved`
later stages kept, the ticket back to `todo`, still `escrow_funded`, for the next claim, and the
client told (`ticket.claim_expired`). **Otherwise**: `finance.fn_refund_ticket_escrow` then
`finance.fn_refund_ticket_reservations(ticket, NULL, 'claim_ttl_expired')`, the ticket back to
`backlog` / `refunded` (fundable again, Decision #605), and the client told (`escrow.refunded`). The escrow is settled before the
assignee is cleared (`fn_ticket_escrow_sync`'s removal branch releases only a still-bound escrow).
Each release writes one `ticket_history` row — `action_type` `claim_expired`, `previous_status`
`claimed`, `new_status` `backlog` or `todo`, the stage on both sides, `actor_id` the lapsed claimant,
`changes` `{claimed_at, ttl_minutes, escrow_id, prepaid, refunded_cents, prepaid_stages_refunded,
currency, expires_at, ttl_hours}` — and tells the claimant (`ticket.claim_expired`). A ticket whose
release raises is rolled back alone, raises a WARNING and writes an `ops.log_entries` row
(`ops.fn_log_scheduler_event`, `scheduler:projects-release-expired-claims:release_failed`, with the
ticket and the SQLSTATE); the run goes on. Returns how many tickets it released; a second run returns
0. Job `projects-release-expired-claims`, `3,18,33,48 * * * *` (`00005060`). `SECURITY DEFINER`,
`search_path = public, projects, finance, security, org, auth`. Probes:
`supabase/probes/claim_ttl_sweep.sql`, `claim_ttl_sweep_race.sql` (committing).

**Fair Exit — the floor, the quote, the previews, the doors and the contest window (Decisions #198,
#594; PM-WP4a).** A client who ends work early pays at least what it has earned (Decision #338, ruling
P1). `projects.fn_fair_exit_floor(p_ticket_id uuid, p_stage_id uuid) → TABLE (floor_tier integer, basis
text)` (`00001150`, internal) is the ONE place the floor is derived: with the stage clock
(`project_stages.started_at`, stamped once by `fn_stamp_stage_started`) and a deadline (the ticket's own
`due_date`, else `projects.fn_stage_deadline`: `file_due_date`, or `started_at + file_duration_days` for
`relative_duration`, none for `no_due_date`), the elapsed share clamped to [0, 1] gives 0 (`elapsed_under_25`),
50 (`elapsed_mid`, 25–75 % inclusive) or 100 (`elapsed_over_75`), and a submission awaiting review
(`final_submission`) or accepted (`accepted_submission`) gives 100; without one, an accepted submission
gives 100, one on file (`pending_review` / `revisions_requested`, `submission_on_file`) 50, none
(`nothing_delivered`) 0 — a draft never counts. A held escrow nobody claimed is `unclaimed_prepaid` (0).
Every door reads it before it closes anything. `projects.fn_fair_exit_quote_for(p_stage_id, p_ticket_id,
p_tier, p_claimed_only) → jsonb` (internal; `fn_fair_exit_quote` and `fn_fair_exit_quote_scoped` are its
wrappers) reads — without moving anything — what an exit at `p_tier` settles: every escrow still held on
the tickets holding escrow on the stage (or on one ticket), each split by `finance.fn_escrow_split_quote` at
`GREATEST(p_tier, floor)`, a prepaid ticket refunded whole, a ticket a live window already owns left out:
`{ tier, ticket_count, raised_count, held_cents, prepaid_cents, freelancer_paid_cents, fee_cents,
service_fee_cents, client_refunded_cents }`. `fee_cents` is the seller's commission on the released share;
`service_fee_cents` the part of the client's service fee that does not come back, the rest of it being in
`client_refunded_cents` (Decision #764). If the same client releases other work to the same seller before
the window closes, the commission can only come out lower. `fn_fair_exit_floors(p_stage_id, p_ticket_id, p_claimed_only) → jsonb` lists
`{ ticket_id, ticket_title, floor_tier, basis }`, and `fn_fair_exit_lowest_floor(jsonb)` its lowest claimed
floor.
`projects.preview_stage_fair_exit(p_project_id uuid, p_stage_id uuid) → jsonb` (`authenticated`; signed in
+ `can_review_project`, `42501` otherwise; `P0002` outside the project) answers `{ stage_id, stage_name,
stage_status, currency, exitable, blocked, held_cents, tickets_to_cancel, floors, lowest_floor,
contest_hours, tiers }`, `tiers` the quote at 0, 25, 50, 75 and 100; `blocked` is `settled` or
`nothing_held`. `projects.preview_ticket_fair_exit(p_ticket_id uuid) → jsonb` (`authenticated`, the same
authority) answers `{ ticket_id, ticket_title, stage_id, stage_name, currency, exitable, blocked,
held_cents, floor_tier, basis, lowest_floor, contest_hours, tiers }`, `blocked` one of `settled` ·
`window_open` · `no_stage` · `nothing_held` · `dispute`.
**The doors.** Tiers are `{0, 25, 50, 75, 100}`; anything else is `22023`. `projects.fn_fair_exit_end_stage(
p_project_id, p_stage_id, p_tier, p_kind) → jsonb` (internal) is the stage body that `cancel_stage_fair_exit`
(`hire` + review authority) and the project cancel share: it locks the stage (unsettled only, `55000`),
then the tickets holding escrow on it in id order, skips a ticket a live window owns, and ends each through
`projects.fn_fair_exit_open_ticket(p_ticket_id, p_stage_id, p_tier, p_kind) → jsonb` (internal): a prepaid
escrow nobody claimed is refunded whole at once (`finance.fn_refund_ticket_escrow`); otherwise each held
escrow of the ticket gets one `projects.fair_exit_windows` row (`tier` = GREATEST(the pick, the floor),
`ends_at` = now + `fair_exit_contest_hours`, 48) and STAYS held, an open dispute refusing it (`PD409`). The
stage then lands `cancelled`, every ticket still standing on it `cancelled` (a `ticket_history` row with
`reason fair_exit`, `tier`, `settle_tier`, `exit_kind`), and a paid round `awaiting_payment` moot; each
payee is told the tier THEIR ticket settles at and when its window closes (`stage_cancelled`), the owner
and the reviewer the tier and the floors. It reports `{ tier, cancelled_count, tickets_cancelled,
freelancer_paid_cents, fee_cents, client_refunded_cents, refunded_now_cents, windows_opened, settles_at,
floors, currency, stage_status }`, the figures what the windows will settle.
`projects.fn_ticket_fair_exit_settle(p_ticket uuid, p_tier integer, p_then text) → jsonb` (internal) ends
ONE ticket on its current stage (ruling P2 (a)): it locks the ticket, refuses (`55000`) one that is
completed or cancelled, on no stage, already windowed or holding nothing, ends it through
`fn_fair_exit_open_ticket`, cancels its paid rounds `awaiting_payment`, writes a `fair_exit` history row
(the client person standing in for the platform), then closes it as `p_then` says: `cancel` → `cancelled`,
assignee kept; `repool` → back to the backlog, unassigned (for a removal, PM-WP4b; the window keeps the
escrow sync from refusing it); `archive` → cancelled and archived (`projects.fn_archive_ticket`, for a
deletion or a stage's archive, Decision #605), the window still settling its money. It returns
the window's figures plus `paid_cents` and `refunded_cents`. `projects.cancel_ticket_fair_exit(p_ticket_id
uuid, p_tier integer) → jsonb` (`authenticated`; review authority + `hire`) runs it with `cancel` and tells
the payee and the assignee (`ticket.fair_exit`), the owner and the reviewer.
**The contest window (Decision #594).** `projects.fn_settle_fair_exit_windows(p_now, p_limit) → integer`
(`service_role`, job `projects-settle-fair-exit-windows`, every 15 minutes) settles every ticket whose
windows closed uncontested, oldest first, locked `FOR UPDATE SKIP LOCKED`, a refusal rolled back alone
and logged (`ops.fn_log_scheduler_event`): `projects.fn_settle_fair_exit_ticket(p_ticket_id, p_now)`
(internal) closes by fact any window whose escrow left `held` on another path, refuses (`55000`
`fair_exit_mixed`) a ticket holding escrow outside its windows, then refunds the escrow whole at tier 0
(`finance.fn_refund_ticket_escrow`) or splits it at the window's tier (`finance.fn_fair_exit_release`;
a held bonus back fee-free by `finance.tg_escrow_bonus_exit`), marks the windows `settled` (`window`)
and tells both sides (`fair_exit.settled`). `projects.contest_fair_exit(p_window_id uuid, p_statement
text, p_file_ids uuid[] DEFAULT '{}') → jsonb` (`authenticated`) is the payee's: the escrow's freelancer
or an active member of its team (`finance.fn_ticket_escrow_side`; anyone else `P0002`), inside the window
(`PS409` after it, or when already contested or settled). It checks the statement
(`finance.fn_assert_dispute_statement`) and opens a ticket dispute on the window's escrows through
PROJECTS EX2's own body (`finance.fn_raise_ticket_dispute`: `ticket_escrow`, the payee as claimant,
`awaiting_response` with the 48-hour respondent deadline, the Evidence Vault frozen), and every open window
of the ticket becomes `contested`; only the ruling or an accepted offer settles it
(`finance.fn_settle_ticket_dispute` marks its windows `settled`, `dispute`).
`projects.ticket_fair_exit_state(p_ticket_id uuid) → jsonb` (`authenticated`) is the reader: the ticket's
newest window for the payee side or the client side (NULL for anyone else): `{ window_id, ticket_id,
stage_id, exit_kind, status, tier, chosen_tier, floor_tier, basis, opened_at, ends_at, dispute_id, side,
can_contest, currency, freelancer_paid_cents, fee_cents, client_refunded_cents }`. While a window is live
its money is the window's alone: `claim_ticket` refuses the ticket (`55000`), `fn_ticket_escrow_sync`
pays out neither on `completed` nor on a removal, `fn_settle_ticket_stage` and `fn_settle_stage`
(approval) skip it, and the project cancel (`fn_project_held_tickets`, `fn_project_cancel_blocked`,
`set_project_status`) counts it as settled (`fn_escrow_in_fair_exit_window`,
`fn_ticket_has_live_fair_exit_window`). Probes: `supabase/probes/fair_exit_floor.sql`,
`fair_exit_settlement.sql`, `brief_cancel.sql`.

**Authority is review authority, never project access.** `has_project_access` is true for the
assignee — the payee — so every door that settles money asks `projects.can_review_project` (the
owner, or an active member of the paying client business). Until 2026-10-05 `complete_ticket` and
`delete_ticket` had no caller check at all, `approve_stage` / `force_complete_stage` /
`cancel_stage_fair_exit` checked only `has_project_access`, and all five carried the default
`PUBLIC` `EXECUTE` — with `anon` holding `USAGE` on `projects` (Decision #85(e)), anyone with a
ticket id could release its escrow, and a freelancer could approve their own stage.

`force_complete_stage` is the Chain Reaction (Decision #210, PRODUCT_MANAGEMENT §3.6). After releasing
the current installment it reads the NEXT stage's `project_stages.chain_reaction`. On (the default) it
moves the ticket there `in_progress` and holds that stage's escrow through `fn_hold_ticket_escrow` in a
subtransaction, from the paying wallet's live balance: when that hold is refused (`PF402`, Decision
#165) the approval still stands and the installment already earned is still released, but the ticket
waits in the next stage as `todo`, `needs_funding` (`fn_mark_needs_funding`, its DETAIL tagged
`trigger: chain_reaction`), instead of `in_progress` on unheld money. Off, it moves the ticket there
`todo` / `unpaid` (Draft) without a hold, for `fund_ticket` / `fund_stage` to fund later. A next
stage the client prepaid (a `reserved` escrow, Decision #430) takes the On path whatever
`chain_reaction` says: arriving there holds its reservation (`trg_ticket_prepay_sync`) with no second
debit, so the hold below finds it held. Each outcome writes one `ticket_history` row — `chain_held` ·
`chain_needs_funding` · `chain_off` — and a wait (refused or off) tells the assignee
`ticket.awaiting_funding`. Probes: `supabase/probes/chain_reaction.sql`, `stage_prepay.sql`.

**The door and its body (PM-GH1, Decision #599).** `force_complete_stage` is a door over
`projects.fn_complete_ticket_stage(p_ticket_id uuid, p_actor uuid) → uuid` (`00001130`, `SECURITY
DEFINER`, `search_path = ''`, internal: no `EXECUTE` grant, `service_role` included). The door keeps
every guard (signed in, the ticket locked, `can_review_project`, `fn_assert_business_actor(…, 'hire')`)
and passes `auth.uid()`; the body checks no authority and writes `p_actor` to the history row, the
client person standing in when there is none. `fn_settle_ticket_stage` calls the body directly, so the
ghosting auto-approve, which acts as the platform with no `auth.uid()`, completes a stage and runs the
Chain Reaction exactly as a reviewer's Accept does.

**The next stage, and who carries on there (Decision #593; PM §0.5 #9).** The next stage is the next
**live** stage of the ticket's own project on its route (`required_stages` by `order`), so a stage
archived since, or one a route planted before `trg_ticket_route_guard` named in another project, is
passed over. The same freelancer carries on there only when they could claim it there: a live seat on
that stage (`fn_holds_live_seat`), and room for the ticket's $W_i$ under their global cap
(`check_ticket_capacity`'s verdict, which also takes its per-user lock) and that stage's
`max_concurrent_intensity`, summed over the same held statuses. Both are judged **before** the ticket
moves, so a prepaid stage is never bound to someone who cannot work it. When either fails, the ticket
enters the next stage **unassigned, in Ready** (`todo`), open to claim: with the Chain Reaction on its
escrow is held as a prepayment for whoever claims it (Decision #197, `payee_id` NULL), or it is Needs
funding; off, it waits unfunded (`unpaid`). The history row keeps its outcome name and carries
`changes.unassigned` (`no_seat` · `capacity`) and `changes.previous_assignee_id`; the freelancer and
the client are told (`ticket.chain_unassigned`), and nobody is told `ticket.awaiting_funding`. A
personal project (its owner's alone, no money) is not asked. Probe: `stage_dependency_guard.sql` §F.

**A next stage that is still waiting (PM-D7b, Decision #608).** When the next stage waits for its
predecessor (`fn_stage_is_open` false), the ticket arrives in Ready (`todo`) with nothing held, its
freelancer kept when they could carry on there and unassigned otherwise, and the history row is
`chain_waiting`; nobody is told `ticket.awaiting_funding`. Its work starts, funded under the Chain
Reaction, when the stage opens (`fn_open_stage`, § The dependency engine).

**Settlement completes the ticket (Decision #194).** `approve_stage` and an acceptance (a reviewer's
`review_submission('accept')`, or the ghosting auto-approve, both through `fn_accept_submission`)
settle each ticket through `projects.fn_settle_ticket_stage(p_ticket_id, p_stage_id, p_reason) → uuid[]`:
it locks the ticket, snapshots its held escrows and, when the ticket stands on that stage, calls
`fn_complete_ticket_stage` (`force_complete_stage`'s body) — on the final required stage that is the
`completed` status write, so the settlement guard and `trg_ticket_escrow_sync` release the escrow and
`payment_status` lands `released`. It writes a `ticket_history` row (`changes.reason`) and, on
completion, a `milestone_confirmed` activity row, with `auth.uid()` as the actor or, for the platform,
the client person; releases anything from the snapshot still held directly, and
returns only the escrows this call released — which is what `approve_stage` sums into
`total_paid_cents` / `fee_cents` / `splits`. A whole-stage settlement locks every ticket, then every
client-and-seller pair (`finance.fn_lock_fee_positions`), so two stages paying the same seller settle one
after the other. **The client's own Approve (Decision #764).** `approve_stage`, `review_submission`
(accept), `complete_ticket` and `force_complete_stage` open `finance.fn_open_client_approval` around the
release, so it clears in the payee's Standing days (7 / 7 / 5 / 4 / 3); the ghosting auto-approve and every
sweep keep 7. `projects.fn_notify_payees(...)` notifies each
individual payee and every `finance.payout_splits` recipient once. Both are internal (no `EXECUTE`
grant). `approve_stage` also notifies the project owner and, when another client member approved,
that approver; the stage's assignees are read BEFORE settlement, since a Pipeline ticket advances to
its next stage when this one completes (Decision #213).

**Unbound prepaid escrow is not work (Decision #213).** A ticket whose held escrow on the stage has no
payee (prepaid, nobody claimed it — Decision #197) is not settled through `fn_settle_ticket_stage`:
`approve_stage` refunds it with `finance.fn_refund_ticket_escrow` and leaves the ticket's status where
it stands (`payment_status` → `unpaid`). With no bound escrow on the stage at all — held or released —
nobody was hired, and the approval is refused before anything moves. `released_count` counts the
tickets this call paid, `refunded_count` / `refunded_cents` the ones it refunded; the owner's
"Stage settled" notification carries both.

`approve_stage`'s handover check (the last settled stage completes the project) ignores archived
stages (`archived_at`, Decision #163), so a retired stage never holds the handover open. Once no
stage is unsettled it lifts the protected phase, tells everyone who took part (message senders, the
owner, the client person and every live or completed seat holder, team members included) with
`project_handover`, and then calls `projects.fn_complete_project` (EX1, Decision #546), which
completes the engagement when every ticket has ended too: quietly when the handover notice has just
gone out, with `project.completed` for a reopened engagement whose handover was already lifted. An
acceptance alone (`review_submission`) never completes one, because the stage it settles stays
unsettled until it is approved (Decision #569 (a)). The ghosting auto-approve settles the stage itself
once nobody's work is left on it, through the same body, which is what completes a ghosted engagement
(Decision #599 (a)).

**The door and its body (Decision #599 (a)).** `approve_stage` is a door over
`projects.fn_settle_stage(p_project_id uuid, p_stage_id uuid, p_actor uuid, p_auto boolean DEFAULT
false) → jsonb` (`00001150`, `SECURITY DEFINER`, `search_path = ''`, internal). The door keeps every
guard (signed in, `can_review_project`, `fn_assert_business_actor(…, 'hire')`) and passes
`auth.uid()`; the body checks none and uses `p_actor` wherever the door used the caller (the client
side's notice, `fn_complete_project`'s actor). With `p_auto` the client's notice says the stage was
settled automatically and a `stage_settled` activity row (`automatic`, the client person standing in)
records it. `projects.fn_settle_stage_if_finished(p_stage_id uuid) → boolean` (internal) locks the
stage and settles it through the body only when it is live and unsettled, no open ticket stands on it
or is routed through it (`required_stages`), nothing on it is held or reserved, and a bound escrow on it
was released; otherwise it does nothing. Once the stage is `paid`, the body opens each dependant whose
opening time has come (`fn_open_due_dependants`, PM-D7b); the sweep opens the rest when they fall due.

**Refusals** — authority refusals are `42501` (`insufficient_privilege`); the rest carry a specific
`SQLSTATE` so the fat service can map them to an HTTP status rather than a generic 502:

| Caller                                     | Result                                                                                      |
| :----------------------------------------- | :------------------------------------------------------------------------------------------ |
| `anon`                                     | `permission denied for function …` — the grant refuses before the body runs.                |
| `authenticated` with no `sub`              | `Sign in to …` — the body's own `auth.uid() IS NULL` check (defence in depth behind the grant). |
| Signed in, no review authority (assignee)  | `Only the client/owner may …`                                                               |
| Unknown ticket id                          | `no_data_found` (`P0002`). `delete_ticket` used to return silently; it now refuses.         |
| Stage not in the project (`approve_stage`, `cancel_stage_fair_exit`, also `fund_stage` / `get_stage_finance`) | `no_data_found` (`P0002`). |
| Nothing ever funded on the stage (none held, none released — a stage its acceptances already paid settles, #194); `fund_stage` on a stage not `open` / `assigned` / `in_progress` (#197) | `object_not_in_prerequisite_state` (`55000`). |
| `approve_stage` on a stage with no bound escrow — only prepaid escrow nobody has claimed (#213) | `object_not_in_prerequisite_state` (`55000`) — "Nobody has been hired on this stage …". |
| Stage already settled — `approve_stage` on a stage not `open` / `assigned` / `in_progress` / `submitted` / `revisions` / `approved`; `cancel_stage_fair_exit` on one not in that set less `approved` (Decision #188) | `object_not_in_prerequisite_state` (`55000`) — "This stage is already paid / cancelled …". |
| `cancel_stage_fair_exit` tier not 25/50/75 | `invalid_parameter_value` (`22023`).                                                         |

**Exactly once under concurrency (Decision #188).** `approve_stage` and `cancel_stage_fair_exit`
take the stage row `FOR UPDATE` before anything settles and refuse a stage that is no longer
unsettled, so a second approval, a second cancellation, or an approval racing a cancellation waits on
the lock, then finds the stage `paid` / `cancelled` and is refused (`55000`) without moving money.
Underneath, every release, refund and fair-exit split locks the ticket and its held escrow rows and
flips each one only while it is still `held` (`database/finance/Functions.md`), which also covers
the ticket-keyed doors racing a stage door. Lock order is stage → ticket → escrow → wallet. Before
#188 neither door locked or checked the stage, so any stage with held escrow could be approved — even
one already `paid` or `cancelled` — and two concurrent approvals both paid the payee.

The three ticket-keyed doors take the ticket row `FOR UPDATE` before the check, so the authority
decision and the release see the same row. `cancel_stage_fair_exit` also refuses a `NULL` tier.

**Why not `service_role`.** Each door attributes its decision to `auth.uid()` and refuses without
one, so a service-role grant could only ever produce a refusal. A backend that needs to settle on a
user's behalf calls with that user's JWT. The sweep is the opposite case: it acts as the platform,
and its `p_now` is caller-supplied — with `PUBLIC` `EXECUTE` anybody could pass a far-future instant
and refund and evict every claimed ticket on the platform.

### `projects.fn_ticket_settlement_guard() → trigger`

`trg_ticket_authority_guard` — `BEFORE UPDATE OF status OR DELETE ON projects.tickets`, defined in
`00001110`, bound in `00001850`. The RPC guards above are worthless on their own: the _Manage
tickets_ policy lets the **assignee** update and delete their own ticket, and
`trg_ticket_escrow_sync` / `trg_ticket_delete_protocol` release escrow on entering `completed` and on
delete — so one `PATCH` or `DELETE` against `/rest/v1/tickets` released the assignee's own escrow
without touching any RPC. The guard refuses (`42501`) entering `completed` and any delete unless the
caller passes `can_review_project`; on a business project, entering `completed` and a delete that
settles a claimed or funded ticket also need `hire` (`fn_assert_business_actor`, `PK403
missing_permission: hire`, BB2) — so every completion path, RPC or table, answers to one rule. Ordinary assignee moves (`in_progress`, `in_review`, …) are
untouched. A `NULL` `auth.uid()` — service role, cron, migrations, seeds — is not gated. Named to sort
before `trg_ticket_claim_before` and `trg_ticket_delete_protocol`, so it reads the caller's own
`NEW.status` and refuses before any escrow trigger runs. No role holds `EXECUTE` on it.

**Verification.** `supabase/probes/escrow_settlement_authority.sql` — one transaction ending in
`ROLLBACK`, fixtures discovered from the seed. It asserts every refusal above for `anon`, a
subject-less `authenticated` caller and the assignee (including the direct `UPDATE`/`DELETE`), that
the escrow is still held afterwards, that the assignee's ordinary status move still works, and that
the owner's `approve_stage` and `complete_ticket` succeed and actually release the escrow.
`supabase/probes/escrow_release_concurrency.sql` (Decision #188) races two real sessions on one stage
— approve × 2, cancel × 2, cancel vs approve both ways — plus the finance functions on one ticket,
asserts the second adds no ledger row, and that both doors refuse a `paid` / `cancelled` stage. It
commits, so it runs against a disposable copy of the database (recipe in its header).

---

## The signed transfer record (`00001180`, LEGAL LG4, Decision #643)

A ticket escrow whose money has finally cleared to its payee gets one signed transfer record
(`projects.ip_transfer_deeds`, Tables.md; rulings #530 (a)–(g)). The database decides when and what; the
app (`IpTransferDeedBackendService`, the `legal-issue-deeds` job) hashes the stored bytes and signs.
Every function is a definer with `search_path = ''`.

| Function | Who | What |
| :------- | :-- | :--- |
| `projects.fn_ip_deed_escrow_final(p_escrow uuid) → boolean` | internal | Whether the escrow finally released: a ticket escrow, `released`, payee bound; not settled through Fair Exit's split (no `fair_exit_refund` credit, no Fair Exit window that did not close by fact, no `fair_exit_release` clearing reason, no `resolved_split` / `resolved_refund` ruling on its ticket's stage since it was funded); none of its clearing rows `pending` or `on_hold`; none ever recovered by a lost dispute (`hold_chargeback_id` or `hold_dispute_id` with `recovered_cents` > 0; a won one counts); and it paid something out. PL/pgSQL, because `finance.fn_is_income_reason` is created later. |
| `projects.fn_record_ip_transfer_request(p_escrow uuid, p_reason text DEFAULT NULL, p_release uuid DEFAULT NULL) → void` | internal | Records the escrow's request when it finally released, once (`ON CONFLICT (escrow_id) DO NOTHING`). Called by `finance.fn_mature_pending_releases` for each row it closes and by `finance.fn_wallet_credit_pending`'s zero-day branch for each credit, one PERFORM each; a NULL escrow (an order) and a Fair Exit clearing reason return at once. A team release is recorded by the row that clears last. Moves no money. |
| `projects.fn_ip_deed_party(p_kind text, p_id uuid) → jsonb` | internal | One party as a record names it: kind, id, handle, name (a business's legal name too). |
| `projects.fn_ip_deed_facts(p_deed uuid) → jsonb` | internal | What a record states: the project, stage and ticket (id, slug, title or name), the escrow (id, currency, amount, released and cleared), both parties, the effective IP setting and portfolio right now, the deed version in effect, the assignor's acceptance by reference, and the accepted submissions' files with where their bytes are stored. |
| `projects.claim_ip_transfer_requests(p_limit integer DEFAULT 10) → jsonb` | `service_role` | Claims up to 50 requests, oldest first, `FOR UPDATE SKIP LOCKED`, each leased 15 minutes, and answers their facts with the attempt number. A request whose escrow no longer reads as finally released is withdrawn here (`not_finally_released`), never handed out. |
| `projects.issue_ip_transfer_deed(p_deed uuid, p_payload text, p_sha256 text, p_signature text, p_key_id text, p_public_key text) → jsonb` | `service_role` | Issues a record once. Refuses, writing nothing, unless the request is still `requested`, the escrow still finally released, `p_sha256` is the SHA-256 of `p_payload`, and the payload names exactly the database's facts (slug, key id, escrow, project, stage, ticket, parties, IP setting, deed version, acceptances, the delivered files each with a 64-hex hash when stored), with `issuedAt` in the last 15 minutes: answers `{issued: false, reason}` (`not_found` · `not_requested` · `not_finally_released` · `hash_mismatch` · `payload_unreadable` · `facts_changed` · `manifest_mismatch`). Then it tells both parties (`ip_transfer.issued`: the person on each side, or the members of the paid team or paying business holding `manage_projects`; never a 13–17 account). |
| `projects.fail_ip_transfer_deed(p_deed uuid, p_error text) → void` | `service_role` | A failed attempt: keeps the error and backs the request off 5 minutes doubling per attempt, at most 12 hours. Nothing partial is ever written. |
| `projects.fn_ip_deed_reader(p_assignor_user uuid, p_assignor_team uuid, p_assignee_user uuid, p_assignee_business uuid) → boolean` | `authenticated` (the policy) | Whether the caller is a party: the paid or paying person, or a member of the paid team or paying business holding `manage_projects`; never a 13–17 account (`org.fn_is_minor`). |
| `projects.verify_ip_transfer_deed(p_slug text, p_sha256 text) → jsonb` | `anon`, `authenticated` | The public check (#530 (e)): `{valid: true, issuedAt}` for an issued record with that slug and payload hash (case-insensitive), else `{valid: false}`. Names no party, project or file. |
| `projects.list_ip_deed_keys() → jsonb` | `anon`, `authenticated` | Every public key a record, or an audit pack's manifest (LG5), was signed with: key id, key, first and last use. `/api/legal/transfer-keys` adds the key in use now. |
| `projects.trg_ip_transfer_deeds_guard() → trigger` | trigger | The table's guard (`00001820`): DELETE and TRUNCATE refused; an issued or withdrawn row never changes; a request's subject columns never change (`55000`). |

Probe: [`supabase/probes/ip_transfer_deeds.sql`](../../../supabase/probes/ip_transfer_deeds.sql).

## A project's audit pack (`00001181`, LEGAL LG5, Decisions #530 (B), #646)

`projects.audit_packs` (Tables.md), on the data export's pattern (#450). Who gets which pack is decided
here, part by part, never by the job: the client party gets the whole project, with every invoice that
carries a line for one of its escrows, whole; a payee gets their own records, their own acceptances,
the NDA and their own clearing rows, never an invoice, an escrow list, a receipt or another payee's row.

| Function | Who | What it does |
| :-- | :-- | :-- |
| `projects.fn_audit_pack_client(p_project uuid, p_user uuid) → boolean` | internal | The client party: `COALESCE(client_user_id, owner_user_id)` (#427), or a member holding `manage_projects` (LG4's capability, #643 (E)) in the client business or in a business that paid one of the project's escrows. |
| `projects.fn_audit_pack_wallets(p_user uuid) → setof uuid` | internal | The wallets whose clearing rows are p_user's own payouts: their personal wallets, and the vault of each team in which they hold `manage_projects`. |
| `projects.fn_audit_pack_payee(p_project uuid, p_user uuid) → boolean` | internal | Paid on the project: an escrow names them (or a team they manage) as payee, or a clearing row credits a wallet of theirs (a member's share, a finder's fee). |
| `projects.fn_audit_pack_reader(p_pack uuid, p_user uuid) → boolean` | internal | May still download it: its requester, still the party it was filed as (an operator's pack: still an operator), never a 13–17 account. |
| `projects.fn_audit_pack_state(p_user uuid) → jsonb` | internal | `{minor, projects: [{slug, title, sides, open, next_request_at}], packs: [...], sign_in_fresh, account_closing}`. A 13–17 account is offered nothing; a ready pack past its expiry reads `expired`. |
| `projects.fn_fail_audit_pack(p_pack uuid, p_reason text) → void` | internal | Fails an open pack, tells the requester (`audit_pack.failed`, unless `account_erased`) and audits `legal.audit_pack_failed`. |
| `projects.get_audit_packs() → jsonb` | `authenticated` | The caller's state. |
| `projects.request_audit_pack(p_project text, p_side text) → jsonb` | `authenticated` | Files a `pending` pack for the project (its `prj-` slug) and audits `legal.audit_pack_requested`; refuses, in this order, `side_invalid`, `minor_refused` (13–17), `not_party` (one answer for no such project and not that side of it), `account_closing`, `already_pending` (one open per project), `rate_limited` (one a day per project, DETAIL the next moment; a failed one not counted) and `reauth_required` (no sign-in in the last 10 minutes). Under the account-lifecycle lock. |
| `projects.get_audit_pack_download(p_pack text) → jsonb` | `authenticated` | The caller's ready, unexpired pack by slug (`storage_path`, `byte_size`, …) while `fn_audit_pack_reader` holds; NULL for every other case. |
| `projects.produce_audit_pack(p_dispute uuid, p_side text, p_payee text, p_reason text) → jsonb` | `authenticated` (operators) | An operator's pack for a dispute: `security.is_admin()` else `not_operator`; the dispute names the project through its escrow, stage or ticket (`dispute_unknown` otherwise); a payee's pack names the payee by @handle (`not_party` unless they are one); a reason (`reason_required`); one open per operator and project; a fresh sign-in. Audits `legal.audit_pack_produced` with the dispute, side, payee and reason. |
| `projects.claim_audit_packs(p_limit int) → jsonb` | `service_role` | Claims pending packs and builds stuck over 30 minutes, oldest first, `SKIP LOCKED`; one past three attempts fails. |
| `projects.collect_audit_pack(p_pack uuid, p_part text) → jsonb` | `service_role` | One part of a building pack, by its side: `project`, `records` (issued, as signed), `agreements` (acceptances by person), `invoices` (whole, `on_project` marking the project's lines; never a draft), `escrows` (each with `platformFeeCents`, the commission kept after any given back, and `clientFeeCents`, the client's service fee held with it, Decision #764), `receipts` (the escrow-lock card payments) and `payouts` (the payee's own clearing rows). `'[]'` for a part the side may not hold. |
| `projects.complete_audit_pack(p_pack uuid, p_path text, p_bytes bigint, p_file_count int, p_manifest_sha256 text, p_key_id text, p_public_key text) → boolean` | `service_role` | Settles a built pack at its own path for 7 days and tells the requester (`audit_pack.ready`); false once it is no longer building, so the job removes its upload. |
| `projects.release_audit_pack(p_pack uuid, p_reason text) → text` | `service_role` | Hands a claim back: `build_failed` with attempts left → `pending`; otherwise fails. |
| `projects.due_audit_pack_expiries(p_limit int) → jsonb` / `projects.expire_audit_pack(p_pack uuid) → boolean` | `service_role` | Ready packs past their expiry; marks one `expired` once its archive is removed. |

Probe: [`supabase/probes/audit_packs.sql`](../../../supabase/probes/audit_packs.sql).

## Assignment routing & workload (`00001140`)

How a freelancer comes to hold a ticket, the concurrency caps that bound it, and the workload-report
loop. Every function here is `SECURITY DEFINER` except `file_workload_report`; each entry names its
`EXECUTE` holders (`fn_release_expired_claims` is under
[Escrow settlement doors](#escrow-settlement-doors)).

### `projects.fn_ticket_capacity_verdict(p_ticket_id uuid, p_user_id uuid) → jsonb`

`00001140` §4 (O·WP6). The cap arithmetic behind both the claim and the board, in one place: the
verdict `check_ticket_capacity` documents below, read under the caller's snapshot and locking
nothing. `NULL` for an unknown ticket. `check_ticket_capacity` takes its locks and then returns
this. `get_claimable_ticket_ids` asks it per candidate without them. Its refusal sentences are the
ones `claimCapacityVerdict` repeats (`workload.contract.test.ts`). `STABLE`, `SECURITY DEFINER`,
`search_path = ''`; `EXECUTE`: `service_role` only, revoked from `PUBLIC`, `anon` and
`authenticated` by name in `00002510`. **No caller check**: it answers for any user it is handed.

### `projects.check_ticket_capacity(p_ticket_id uuid, p_user_id uuid) → jsonb`

`00001140` §4. The concurrency-cap verdict `{allowed, scope, reason, ticket_intensity,
global_current, global_projected, global_cap, stage_current, stage_projected, stage_cap}`: the user's
held (claimed / in-progress / in-review / reported-hidden) intensity excluding this ticket, plus this
ticket's, against `org.freelancer_profiles.max_workload_intensity` (default `security.platform_params
.global_workload_cap_default`, else `10`) and the stage's `max_concurrent_intensity`. A breach of the
first reports `scope: 'global'`, of the second `scope: 'stage'` (was `'project'`). Unknown ticket →
`P0001`.

**`reported_hidden` counts (audit X4, DL W7).** A suspended ticket is still the reporter's — payee,
escrow and all — so leaving it out let a freelancer free their own capacity by filing a workload
report and claim more during the window. Every $W_i$ sum in `00001140` reads the same predicate,
`projects.fn_is_held_status` (O·WP5b): the profile counter (`fn_sync_workload_intensity`), the gauge
(`get_workload_capacity`), the routing load (`auto_assign_round_robin` / `assign_parallel_stream`).
The workspace and team roster sums (`00001020`), the business view (`00003001`) and the team search
row (`00001400`) still list the same four statuses inline.

**Serialised per user.** `VOLATILE` (was `STABLE`): it takes `pg_advisory_xact_lock` on
`'projects.check_ticket_capacity:' || p_user_id` before summing, then locks the user's other held
tickets `FOR UPDATE`, so two claims by one person on different tickets cannot both read the same
pre-claim sum and together break the cap — the second waits for the first to commit and sums the
ticket it took. The advisory lock covers a user who holds nothing yet, which a row lock alone could
not. After the locks it returns `fn_ticket_capacity_verdict` (O·WP6), a new statement and so a fresh
snapshot. The sums and sentences live there, shared with the board's claimable read.
`search_path = ''`; `EXECUTE`: `service_role` only — no client grant. **No caller check** — moot for clients, because no client role holds
`EXECUTE`; a caller can evaluate any user against any ticket.

### The earning gate on the staffing doors (Decision #196)

Every door that lands a gig calls `finance.fn_assert_payout_ready` (`database/finance/Functions.md`):
`apply_to_seat` and `apply_to_project` (the person, or the team's shareholders), `redeem_invite_link`,
`assign_from_application` (re-checked at acceptance), `fn_apply_invitation_decision` (accepting a
`freelancer`-role invitation; a manager's and any decline are not gated) and
`fn_assign_ticket_core`. The core asks `projects.fn_ticket_assignee_payout_ready(ticket, assignee)`
→ boolean first: true when a team holds the ticket's stage (an `accepted` team assignment — the
escrow's payee is then the team, cleared when it was seated), else `fn_freelancer_payout_ready`.
`auto_assign_round_robin` and `assign_parallel_stream` use the same predicate to SKIP an unready
roster member rather than fail the run. The predicate has no client grant.

### `projects.fn_assign_ticket_core(p_ticket_id uuid, p_assignee_id uuid, p_enforce_capacity boolean DEFAULT true) → uuid`

**Age gate:** an assignee under 18 is refused `PM403` (`org.fn_assert_adult`, Decision #190), so no self-claim, manual
pin or routed assignment seats a minor on paid work.

`00001140` §5. The one path that attaches an assignee. Its preconditions are
[`fn_assert_ticket_assignable`](#projectsfn_assert_ticket_assignablep_ticket_id-uuid-p_assignee_id-uuid--void),
which the pin asks too (Decision #547): it locks the ticket `FOR UPDATE`; refuses
(`P0001`) an unknown, already-claimed or description-less (`description` `NULL` / `{}`) ticket, and
(`check_violation`, "This ticket is not open to claim.") one whose `status` is not `todo` — only
Ready work is handed out (Decision #744): not New, where a removal or a claim that lapsed unfunded
returns a ticket unfunded, and from which funding promotes it to Ready; when
`p_enforce_capacity`, refuses a failed `check_ticket_capacity` verdict with `check_violation`; sets
`current_assignee_id`, `claimed_at`, `status = 'claimed'` and clears `pinned_assignee_id` (a claim
consumes a pin, Decision #547; the trigger holds the escrow) and returns the
held escrow's id. **No hold, no work (Decision #165):** the assignment runs in a subtransaction; when the
hold refuses (`PF402`) it is rolled back, `fn_mark_needs_funding` records the ticket as Needs funding
and notifies the client, and the core returns `NULL` — a refusal cannot be both recorded and raised in
one transaction, so `NULL` is the refusal, and a pin stays for the next try. `search_path = ''`. `EXECUTE`: `service_role` only — no client role may call it, because it trusts its assignee
argument.

🚨 **No caller check** — moot for clients, because no client role holds `EXECUTE`. It is an internal
primitive (`claim_ticket`, `assign_ticket_manual`, `auto_assign_round_robin`, `assign_parallel_stream`
call it after their own checks, and the policies file names it as a `ticket_history` writer); called
directly it takes any ticket and any assignee — on **any** stage, bypassing `claim_ticket`'s
`open_pull` test too — and `p_enforce_capacity = false` skips the cap. The claim holds the client's
escrow.

### `projects.fn_mark_needs_funding(p_ticket_id uuid, p_detail jsonb) → void`

`00001140` §5 (Decision #165). Sets `payment_status = 'needs_funding'` on a ticket that is `unpaid`,
`needs_funding` or `partially_released` (held, released or refunded tickets keep theirs), and sends the
project owner `escrow.needs_funding` with the hold's `PF402` `DETAIL` (`reason`, `amount_minor`,
`currency`) as its payload and a `?tkv=` link to the ticket. Called by `fn_assign_ticket_core` and
`force_complete_stage`. `SECURITY DEFINER`, `search_path = public, projects, comms, auth`; `EXECUTE`:
owner only (`00002510`; reached from its definer callers) — callable, anyone could mark any unfunded
ticket and notify its owner at will.

### `projects.set_stage_assignment_mode(p_stage_id uuid, p_mode text) → void`

`00001140` §6 (Decision #547). Review authority routes a stage. Unknown stage → `P0001`; guard
`projects.can_review_project(stage's project)` → `insufficient_privilege` (`42501`); on a business
project `fn_assert_business_actor(…, 'hire')` → `PK403`. `round_robin` and `parallel_stream` are
Planned (Decision #338, ruling P3) and refused `feature_not_supported` (`0A000`); any other bad value
raises `22P02` from the enum cast. Sets `project_stages.assignment_mode`; leaving `manual` clears
`pinned_assignee_id` on the stage's tickets. `search_path = ''`; `EXECUTE`: `authenticated`.

### `projects.assign_ticket_manual(p_ticket_id uuid, p_assignee_id uuid) → void`

`00001140` §6, manual mode (Decision #547, option B): review authority PINS a Ready ticket to a
freelancer, who then accepts it by claiming it or declines. The pin binds nothing: no escrow, no claim
window, no $W_i$. Unknown ticket → `P0001`; guard `can_review_project(ticket's project)` → `42501`;
`fn_assert_business_actor(…, 'hire')`; the ticket's stage not `manual` → `check_violation` "Only a
ticket on a stage set to manual assignment can be assigned to someone."; the assignee holds no live
seat on the stage ([`fn_holds_live_seat`](#projectsfn_holds_live_seatp_stage_id-uuid-p_user_id-uuid--boolean))
→ `check_violation` "That person is not hired on this ticket's stage, so it cannot be assigned to
them." (skipped on a personal project); then
[`fn_assert_ticket_assignable`](#projectsfn_assert_ticket_assignablep_ticket_id-uuid-p_assignee_id-uuid--void)
(Ready, unclaimed, described, adult, payable) and `check_ticket_capacity`, refused `check_violation`
in the client's words ("This ticket (intensity …) would put them at … against their stage|global cap
of …"). Sets `tickets.pinned_assignee_id` (a later pin moves it) and tells the assignee
(`ticket.assigned`, a `?tkv=` link). `search_path = ''`; `EXECUTE`: `authenticated`.

### `projects.decline_ticket_pin(p_ticket_id uuid) → void`

`00001140` §6 (Decision #547). The pinned freelancer turns a pin down. Locks the ticket; unknown →
`P0002`; a caller who is not `pinned_assignee_id` → `42501` "Only the freelancer this ticket is
assigned to can decline it." Clears the pin (nothing was held, so nothing else moves) and tells the
client person (`ticket.pin_declined`). `search_path = ''`; `EXECUTE`: `authenticated`.

### `projects.fn_assert_ticket_assignable(p_ticket_id uuid, p_assignee_id uuid) → void`

`00001140` §5 (Decision #547). The preconditions every route to work shares, asked by
`fn_assign_ticket_core` and by the pin: locks the ticket `FOR UPDATE`; unknown → `P0001`; already
held → "Ticket has already been claimed."; not Ready (`todo`, Decision #744) → `check_violation`
"This ticket is not open to claim."; no description → `P0001`; off a personal project, `org.fn_assert_adult` and
the payout gate (`fn_ticket_assignee_payout_ready`, else `finance.fn_assert_payout_ready`).
Capacity is each caller's. `search_path = ''`; no client grant.

### `projects.auto_assign_round_robin(p_stage_id uuid) → jsonb`

`00001140` §6. Assigns the stage's next ready ticket (unassigned, Ready (`todo`), described; by
`sort_order` then `created_at`, `needs_funding` tickets last so an unfunded one doesn't stall the queue)
to the `get_project_roster` member with the lowest live intensity who passes `check_ticket_capacity`.
Returns `{assigned, ticket_id, assignee_id}`, `{assigned: false, reason}`, or — when the hold was refused
— `{assigned: false, ticket_id, needs_funding: true, reason}`. Unknown stage → `P0001`; guard `can_review_project` → `42501`. Because it reads the roster
through `get_project_roster`, a caller must **also** pass `has_project_access` — a client-business
member who is not the business's owner passes the first check and is refused (`42501`) by the second.
`EXECUTE`: `service_role` only — no client grant.

### `projects.assign_parallel_stream(p_stage_id uuid) → integer`

`00001140` §6. Fans every ready ticket in the stage across the roster, each to the lowest-loaded
member with capacity; tickets nobody can take stay in the pool, as does a ticket whose hold is refused
(now `needs_funding` — no other member would change that). Returns the count assigned. Same
guards as `auto_assign_round_robin` (`can_review_project`, then `get_project_roster`'s
`has_project_access`). `EXECUTE`: `service_role` only — no client grant.

### `projects.fn_sync_workload_intensity() → trigger`

`trg_sync_workload_intensity` — `AFTER INSERT OR DELETE OR UPDATE OF current_assignee_id, status,
workload_intensity ON projects.tickets` (`00001850`). Recomputes
`org.freelancer_profiles.current_workload_intensity` (rounded sum over `claimed` / `in_progress` /
`in_review` / `reported_hidden` tickets) for the old and new assignee,
then re-sums the search row of every team either holder is an active member of
(`search.fn_refresh_team_workload`, Decision #235 — [search/Functions.md](../search/Functions.md)).
`search_path = public, projects, org`; `EXECUTE` moot (a trigger).

### `projects.file_workload_report(p_ticket_id uuid, p_reason text, p_reported_intensity numeric DEFAULT NULL) → uuid`

`00001140` §8. **`SECURITY INVOKER`** (`search_path = ''`): the freelancer's report (PRODUCT_SPEC
§Dispute Mechanism: Workload Intensity Reporting 1; PM-WP5a, DL §3 W1). Inserts a
`ticket_workload_reports` row with `reporter_user_id = auth.uid()`, the ticket's current W_i as
`claimed_intensity` and the trimmed reason, so the authority is the _File workload report_ policy
(reporter is self **and** the ticket's current assignee). Each refusal is worded first: signed out or
not the assignee → `42501`; a blank reason or one over 2,000 characters, or a suggested W_i not above
the current one or past `99.99` → `22023`; an open report already on the ticket, or a ticket not
under way (`claimed` / `in_progress`) → `55000`. The insert fires `trg_open_workload_report`.
`EXECUTE`: `authenticated` (`00002510`, named; not `anon`). Probe:
`supabase/probes/workload_report_lifecycle.sql` regions 1–3.

### `projects.answer_workload_report(p_report_id uuid, p_new_intensity numeric) → jsonb`

`00001140` §8, `SECURITY DEFINER`, `search_path = ''`: the client's answer (PRODUCT_SPEC §Dispute
Mechanism 2; PM-WP5a, DL §3 W5). **Any** of the client's reviewers — review authority,
`projects.can_review_project`, so a paying business's other members as well as its owner — raises the
suspended ticket's W_i above its current value. A definer because the _Manage tickets_ policy lets
only the client person `UPDATE` a ticket. Locks the ticket, then the report (the sweep's order), and
refuses: signed out, no review authority, or the reporter or assignee answering → `42501`; an unknown
report → `P0002`; a report no longer `open` on its suspended ticket → `55000`; a W_i not above the
current one or past `99.99` → `22023`. The raise goes through the ticket's own row, so
`fn_adjust_workload_report` resolves the report `adjusted`, resumes the work and tells the reporter;
`fn_ticket_immutability_guard` admits exactly that edit for the client side. Returns `{report_id,
ticket_id, report_status, ticket_status, workload_intensity}`. `EXECUTE`: `authenticated`. Probe:
`workload_report_lifecycle.sql` regions 6 and 11.

### `projects.fn_open_workload_report() → trigger`

`trg_open_workload_report` — `AFTER INSERT ON projects.ticket_workload_reports` (`00001850`). The
Frozen rule (Decision #290): **suspends** the ticket and moves no money. It refuses
(`object_not_in_prerequisite_state`) unless the ticket is under way (`claimed` / `in_progress`),
then sets `status = 'reported_hidden'`, `hidden_until = now() + workload_report_window_hours`
(default 48) and `workload_report_id`, stamps the same `hidden_until` on the report (the clock the
expiry sweep reads), and tells the answerers (`workload_report.filed`, `fn_notify_workload_report`).
One open report per ticket is also `uq_workload_reports_open` (W10). The assignee and the held escrow
are untouched. It used to clear the assignee instead, which cascaded through
`fn_ticket_escrow_sync`'s removal branch and **released the held escrow to the reporter** — a payout
the freelancer could trigger alone with one INSERT (probe: `supabase/probes/workload_report_suspension.sql`).
`search_path = ''`; `EXECUTE` moot (a trigger).

### `projects.fn_resume_reported_ticket(p_ticket_id uuid, p_report_id uuid) → void`

`00001140`, internal (Decision #290). Ends one report's suspension: if the ticket is still
`reported_hidden` on that report it returns to `in_progress` when its escrow is still held or the
project is personal (no money, #192), and otherwise to `todo` (PRD-G11, #519 (b)): unhidden, its
assignee kept, waiting for its hold like any unfunded ticket (no hold, no work, #165). Before PM-WP5a
such a ticket stayed `reported_hidden` after every way out. In every case its `hidden_until` is lifted.
A ticket the client settled meanwhile keeps the status that settlement gave it; a ticket now suspended
on a later report is not touched. The TS mirror is `resumedTicketStatus` (`@projective/types/projects`,
under `workload-report.contract.test.ts`). `search_path = ''`; `EXECUTE`: `service_role` only.

### `projects.fn_adjust_workload_report() → trigger`

`trg_adjust_workload_report` — `AFTER UPDATE OF workload_intensity ON projects.tickets` (`00001850`).
The client's answer to a report (`PRODUCT_SPEC.md` §Workload Intensity Reporting, step 2): when a
`reported_hidden` ticket's `workload_intensity` is raised, the open report becomes `adjusted`
(`resolved_at = now()`), `fn_resume_reported_ticket` puts the work back at the new W_i, and the
reporter is told (`workload_report.answered`). Only the client side can make that raise —
`fn_ticket_immutability_guard` refuses it to the reporter — through the client person's own statement
or `answer_workload_report`. `search_path = ''`; `EXECUTE` moot (a trigger).

### `projects.fn_close_settled_report() → trigger`

`trg_close_settled_workload_report` — `AFTER UPDATE ON projects.tickets`, `WHEN (OLD.status =
'reported_hidden' AND NEW.status IS DISTINCT FROM OLD.status)` (`00001850`; PM-WP5a, DL §3 W4). A
settlement closes the report: the ticket's open report becomes `acknowledged` (`resolved_at = now()`),
"closed because the ticket was settled; nobody is penalised". One trigger covers every settlement path:
an approval (`completed`, or `in_progress` on the next stage under the Chain Reaction), a Fair Exit
(`cancelled`), a removal (`backlog`) and a deletion's archive (`cancelled`), PM-WP4b's
`fn_ticket_close_with_history` among them. A plain `AFTER UPDATE` with a `WHEN`, not `UPDATE OF
status`: a removal clears the assignee and `fn_ticket_claim_before` moves the status, which a
column-list trigger would not see. The report's own resolutions (adjusted, lapsed, dismissed) close it
before they resume the ticket, so it never closes one twice. `search_path = ''`; `EXECUTE`: revoked
from every role (a trigger). Probe: `workload_report_lifecycle.sql` regions 8–9.

### `projects.fn_charge_workload_penalty(p_subject_type text, p_subject_id uuid, p_penalty_type text, p_report_id uuid, p_dial text, p_reason text, p_now timestamptz DEFAULT now()) → uuid`

`00001140` §0, internal (Decision #597 (A)). Writes one workload-report `security.penalties` row: its
severity the named dial's (`client_no_adjust_penalty` 2, `reporter_no_response_penalty` 1,
`freelancer_bad_faith_penalty` 3, on the 0–10 scale), lapsing `workload_report_penalty_days` (90) after
`p_now`. The `security.penalties` trigger does the rest (T&S R5, Decision #629): a `trust_score`
penalty moves the Standing of a subject that holds a Standing row (`user`, `freelancer`, `team`), a
`discovery_rank` one the Explore rank only. A business holds no Standing: its penalty reaches only
`org.business_profiles.system_penalty_score`, which nothing reads yet (#597 flag (a)). `search_path = ''`; `EXECUTE`: revoked from every role.

### `projects.fn_workload_reporter_subject(p_user_id uuid) → text` · `projects.fn_workload_report_answerers(p_ticket_id uuid) → uuid[]` · `projects.fn_notify_workload_report(p_report_id uuid, p_kind text) → void`

`00001140` §0, internal. A reporter is penalised as the freelancer they work as, else as a person (the
no-show rule). The answerers — the people a report's notices reach on the client side — are the client
person (a seller-owned service's buyer, else the owner) and, on a business project, every active
member of the paying business holding `hire` (the set `fn_submission_approvers` reminds), never the
ticket's assignee; any reviewer may answer. The notifier sends `workload_report.filed` to the
answerers, `workload_report.answered` to the reporter and `workload_report.lapsed` to both, each
linking the ticket on its board (`?tkv=`). `search_path = ''`; `EXECUTE`: revoked from every role.

### `projects.fn_resolve_expired_workload_reports(p_now timestamptz DEFAULT now(), p_limit integer DEFAULT 200) → integer`

`00001140` §1b, the expiry sweep (Decision #519, OPS3; PM-WP5a). Candidates are the `open` reports
whose `hidden_until` ≤ `p_now`, oldest window first, at most `p_limit` (a NULL or non-positive limit
means 200, at least 1). Each ticket is locked before its report, both `SKIP LOCKED` — the order a
client's W_i raise takes them in (the ticket UPDATE, then `fn_adjust_workload_report`) — so a report
someone is answering is skipped rather than waited on, and the report is re-checked `open` and lapsed
on the locked row. Under the lock:

- **The ticket was settled while the report was open** — it has left `reported_hidden`, or its
  `workload_report_id` names a later report: the report closes `acknowledged` (`resolved_at =
  p_now`), "closed because the ticket was settled; nobody is penalised" (DL §3 W4 / W10). No penalty
  is written and the ticket is not touched. Since PM-WP5a a settlement closes its report at once
  (`fn_close_settled_report`) and `uq_workload_reports_open` allows one open report per ticket, so this
  branch meets only a report left open before that trigger existed.
- **Otherwise** the report closes `expired_penalized` (`resolved_at = p_now`), the suspended ticket
  resumes at its reported W_i (`fn_resume_reported_ticket`), and **both sides** are penalised (DL §3
  W3; PRODUCT_SPEC §Dispute Mechanism 3): the client business or person on `trust_score` at
  `client_no_adjust_penalty` (2) and the reporter on `trust_score` at `reporter_no_response_penalty`
  (1; `trust_score` since Decision #629, so it reaches the Reliability Index as step 3 says), each
  through `fn_charge_workload_penalty` (lapsing in 90 days, Standing refreshed). Both are told
  (`workload_report.lapsed`).

A report that changed under the lock is left as it is, with a WARNING and an `ops.log_entries` row
(`scheduler:projects-resolve-workload-reports:changed_under_lock`); a report whose close fails is
rolled back alone and logged (`…:resolve_failed`, level `error`), and the run goes on. Returns how
many reports it closed, either way; a second run returns 0. Every argument has a default, so the job
calls it bare. `search_path = ''`; `EXECUTE`: `service_role` only (`00002510`, named; no client
grant). **No caller check** — moot for clients, because no client role holds `EXECUTE`. **Job:**
`projects-resolve-workload-reports`, `6,21,36,51 * * * *` (`00005060`). Probes:
`supabase/probes/workload_report_suspension.sql` regions 5 and 9–12, `workload_report_lifecycle.sql`
regions 7 and 11.

### `projects.fn_flag_bad_faith_report(p_report_id uuid) → void`

`00001140` (from `0007`), the audit outcome (PRODUCT_SPEC §Dispute Mechanism 4): marks the report
`dismissed_bad_faith`, resumes the suspended ticket at the W_i it was reported at
(`fn_resume_reported_ticket`; its hold never left, Decision #290), and charges the **reporter** a
`discovery_rank` penalty at `freelancer_bad_faith_penalty` (3, Decision #597 (A)) through
`fn_charge_workload_penalty`, lapsing like every workload-report penalty. `search_path = ''`;
`EXECUTE`: `service_role` only (revoked from `authenticated` by name in `00002510`) until PROJECTS
EX4 builds the moderator's verdict and its appeal (#552).

🚨 **No caller check** — moot for clients, because no client role holds `EXECUTE`. A caller who holds
a report id can dismiss it and penalise the freelancer who filed it. It is an admin/audit action with
no admin test.

---

## Deliverables

### The review door — `submit_deliverable` · `send_submission_draft`

The only two ways a submission reaches `pending_review` (there is no client `UPDATE` on
`stage_submissions` — [Policies.md](Policies.md)). Both run the same three internal steps, so a sent
draft and a fresh submission leave identical state; `00001150` region 4, probe
`supabase/probes/submission_door.sql`.

**`projects.submit_deliverable(...) → jsonb`** — files a new submission. Full signature:
`submit_deliverable(p_ticket_id uuid, p_stage_id uuid, p_title text, p_description jsonb DEFAULT '{}',
p_checked_item_ids jsonb DEFAULT '[]', p_file_ids uuid[] DEFAULT '{}') → jsonb`. Inserts a
`pending_review` row (numbered at insert by the trigger below; an untitled one is renamed
`New Submission #<number>`), then the three steps.

**`projects.send_submission_draft(p_submission_id uuid, p_checked_item_ids jsonb DEFAULT NULL,
p_file_ids uuid[] DEFAULT '{}') → jsonb`** — sends a draft. Locks the row; it must be the caller's own
and still `draft`, else `PC409` "That draft can no longer be submitted." (missing, foreign and already
sent read the same). Sets `pending_review` and **keeps the number the draft was given at insert**
(its address; only a draft older than numbering at insert takes the next one,
`fn_next_submission_number`), replaces `checked_item_ids` unless `NULL`, links `p_file_ids` (the
files staged since the draft was saved), then the three steps.

**Numbering at insert** (PM-WP9; Decision #338, ruling P7; audit D14). Every submission is numbered
when it is inserted, drafts included, because the number is its address
(`/submissions/stg-…/<handle>/<number>`):

- **`projects.fn_assign_submission_number() → trigger`** — `trg_assign_submission_number`, `BEFORE
  INSERT ON projects.stage_submissions` (bound in `00001820`). Sets `NEW.number` from
  `fn_next_submission_number`, ignoring a number the inserter names; only a session with no user (the
  seeds) keeps one it names, and the UNIQUE (`project_stage_id`, `number`) still refuses a collision.
  `SECURITY DEFINER`, `search_path = ''`, because the MAX must count rows the inserter cannot read
  (another person's draft). Not a client door: no `EXECUTE` grant.
- **`projects.fn_next_submission_number(p_stage_id uuid) → integer`** — takes
  `pg_advisory_xact_lock(hashtext('submission_number:' || p_stage_id))` and returns `MAX(number) + 1`
  on the stage. `VOLATILE`, so the MAX takes a fresh snapshot after waiting on the lock: a second insert
  on the stage waits for the first to commit and reads its number (probe
  `submission_number_concurrency.sql`, the `--disposable` pass). `SECURITY DEFINER`,
  `search_path = ''`; internal (no grant). A gap left by an abandoned draft is allowed.

**`projects.fn_shares_submitter_team(p_stage_id uuid, p_submitter uuid) → boolean`** — whether the
caller and `p_submitter` are both active members of a team holding a live seat (`assigned` ·
`accepted`) on the stage. The draft arm of "View submissions" (a draft's readers, ruling P5 (d)) and
the team arm of "Insert own submissions" ask it ([Policies.md](Policies.md#projectsstage_submissions)).
`LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`, `search_path = ''`; answers only about `auth.uid()`;
`EXECUTE`: `authenticated` (`00002510`). Probe `submission_draft_privacy.sql`.

Both: `SECURITY DEFINER`, `search_path = public, projects, org, files, auth`; `EXECUTE`:
`authenticated`, `service_role`; return the `fn_serialize_submission` shape. Idempotent with
`projects.fn_ticket_review_submission`, the trigger that auto-files a ledger row when a card is dragged
into Review: the submission is `pending_review` before the ticket flips, so the trigger no-ops.

The internal steps (`EXECUTE`: owner only):

- **`fn_assert_can_submit(p_ticket_id, p_stage_id) → uuid`** — locks the ticket; unknown ticket
  `P0002`; no project access `42501`; stage outside the project `23514`; ticket not in that stage
  (`current_stage_id`) `23514` "That ticket is not part of this stage."; caller neither the ticket's
  `current_assignee_id` nor an active member (`org.is_active_team_member`) of the stage's accepted team
  assignment (the payee `fn_hold_ticket_escrow` resolves) `42501` "Only the ticket's assignee can
  submit work on it." The client/owner is refused here: project access is not enough.
- **`fn_link_submission_files(p_submission_id, p_file_ids) → integer`** — checks every new id **and**
  every file the submission already links (a draft's earlier attachments). A missing or soft-deleted
  `files.items` row raises `PU422` (`DETAIL.code = 'file_unknown'`); a file neither `owner_user_id =
  auth.uid()` nor team-owned by a team the caller is active in raises `PU422` (`file_foreign`, the
  message names the file). Nothing is skipped. New ids are linked once each; returns the linked count.
- **`fn_enter_review(p_submission_id) → void`** — resolves every `open` revision round on the ticket
  (`status = 'resolved'`, `resolved_at`), writes the newest round's `submission_id` into the
  submission's `revision_of` (Decision #167), and moves the ticket to `in_review` unless it is
  `completed`/`cancelled`. Leaving `in_progress` without a held escrow raises `PF402` from
  `trg_ticket_escrow_sync` (#165); the whole call rolls back.

### Paid revisions — `request_paid_revision` · `fund_paid_revision` · `fn_notify_revision` · `fn_stage_revision_terms`

Decision #167 (lifecycle `PRODUCT_MANAGEMENT.md` §3.7), all in `00001150` except the trigger
function (`00001130`).

- **`request_paid_revision(p_submission_id uuid, p_feedback jsonb DEFAULT NULL) → jsonb`** — the
  review's "Buy a revision". Locks the submission; reviewer guard (`can_review_project`, `42501`)
  before the state checks; not `pending_review` `55000`; a free round still left `PC409`; a stage
  whose `extra_revision_price_cents` is `NULL` `PU422`. Raises (or, per submission, refreshes) one
  round `awaiting_payment` with `price_cents` snapshotted. Returns `{revision_id, price_minor,
  currency, title, stage_id, ticket_id}`. Sends nothing back. `EXECUTE`: `authenticated`,
  `service_role`.
- **`fund_paid_revision(p_revision_id uuid) → jsonb`** — run by `finance.place_wallet_order` for a
  `paid_revision` line, by `finance.settle_card_payment` for a card payment naming the round, and
  directly by the review's "Pay from wallet" (Decision #199) — always as the payer. The funder
  predicate `projects.fn_can_fund_project` (`PK403 not_funder`, BB2); round not
  `awaiting_payment` or submission already decided `PC409`; not a `paid_revision`, or its
  `price_cents` no longer the stage's `extra_revision_price_cents`, `PC409` (raise it again). A
  business payer then passes `finance.fn_assert_business_spend(…, 'revisions', round)` as the funder
  (BB3) on the round's price and its service fee, and the hold finds the spend covered. Holds the round's escrow
  (`finance.fn_hold_revision_escrow`, `PF402` + `DETAIL` like #165), then opens the round: submission
  `revisions_requested` (feedback = the round's reason), ticket `in_review → in_progress`, a
  `submission_reviewed` activity row, `fn_notify_revision`. A refused hold rolls everything back.
  Returns `{revision_id, escrow_id, status: 'open'}`. `EXECUTE`: `authenticated`, `service_role`.
- **`fn_notify_revision(p_revision_id uuid) → void`** — `submission.revision_requested` to the
  submitter ("Paid revision, funded, you can start." on a paid round) and `ticket.revision_requested`
  to the ticket's assignee when that is someone else. Internal (`EXECUTE`: owner only).
- **`fn_stage_revision_terms() → trigger`** (`trg_stage_revision_terms`, `00001850`) — on a project
  with a `source_blueprint_id`, INSERT copies `free_revisions` / `extra_revision_price_cents` from the
  blueprint (else its newest published listing; once either is declared, free defaults to 0 and price
  to the stage's `unit_price_cents`; neither → `NULL`, unlimited); UPDATE keeps the old values.
- **`fn_stage_intensity_terms() → trigger`** (`trg_stage_intensity_terms`, `00001850`; Decision #417)
  — guards a stage's `default_intensity`, `intensity_locked`, `low_price_cents` and
  `high_price_cents`. INVOKER, judging only a statement run as `anon` / `authenticated` (inside a
  SECURITY DEFINER door `current_user` is its owner, so `marketplace.instantiate_service_blueprint`,
  which writes them, passes). A client UPDATE that moves any of the four on a project with a
  `source_blueprint_id` is refused `42501`; elsewhere a client may set `default_intensity`, but an
  INSERT or UPDATE that locks a stage or gives it a tier price is refused `42501`. An UPDATE leaving
  all four untouched (a rename) passes. `EXECUTE`: nobody (a trigger function). Probe:
  `supabase/probes/stage_intensity_terms.sql`.
  Owner-authored stages pass through. `EXECUTE` moot (a trigger).

### `projects.review_submission(...)` / `projects.fund_stage(...)`

**Age gate:** `fund_stage`, `fund_ticket` and `fund_paid_revision` first refuse a caller under 18
(`PM403`) (`org.fn_assert_adult`, Decision #190).

**The client's doors ask for the Escrow Terms (Decision #534, LG3).** A client calls
`fund_stage(p_project_id, p_stage_id, p_expected_minor bigint, p_legal jsonb)`, `fund_ticket(p_project_id, p_ticket_id,
p_stage_ids, p_legal jsonb)` and `fund_paid_revision(p_revision_id, p_legal jsonb)` (`00001150`, region
"LG3"; `SECURITY DEFINER`, `search_path = ''`; `EXECUTE` `authenticated`). Each funds through the
internal door of the same name and then `PERFORM`s `org.fn_require_legal_acceptance('escrow-terms',
p_legal)`, so the internal door's refusals come first and an unaccepted version (`PN409`
`legal_acceptance_required`, DETAIL `{document, version}`) unwinds the funding whole. The internal
`fund_stage(uuid, uuid, bigint)`, `fund_ticket(uuid, uuid, uuid[])` and `fund_paid_revision(uuid)` are no
client's (`REVOKE`d from `authenticated`): checkout (`finance.place_wallet_order`, a bought service's
instantiation), `finance.settle_card_payment` and `finance.fund_with_conversion` call them, so a payer
is asked where they act, never mid-checkout or mid-settlement.

Client-side adjudication and funding (`approve_stage`, which pays out, is under
[Escrow settlement doors](#escrow-settlement-doors)). `review_submission` is guarded by
`can_review_project` (and, for `accept` on a business project, `hire` — BB2), locks the submission row, and refuses anything not `pending_review` with
`55000` (`object_not_in_prerequisite_state`) — a reviewer can read an unsent `draft` under RLS, and
re-reviewing a decided one would rewrite the decision. The status check runs after the RBAC check,
so a non-reviewer learns nothing about the submission. `fund_stage` asks the funder predicate
`projects.fn_can_fund_project` (BB2): vault `spend` on the paying business's wallet, or — with no
client business — that the caller is the owner paying as an individual. It no longer asks
`has_project_access`, which a spend-only business member does not pass and a hired freelancer does
([finance/Functions.md](../finance/Functions.md#stage-level-wrappers-in-projects-invoke-this-engine--migration-0305)).

Signatures: `review_submission(p_submission_id uuid, p_decision text, p_feedback jsonb DEFAULT NULL) →
jsonb` and `fund_stage(p_project_id uuid, p_stage_id uuid, p_expected_minor bigint) → jsonb`. Both `SECURITY DEFINER`;
`EXECUTE`: `authenticated`, `service_role`. `review_submission` (`search_path = public, projects, org, auth`): unknown
submission `P0002`, non-reviewer `42501`, not `pending_review` `55000`, decision other than `accept` /
`request_revision` `23514`, a stage already `paid` / `cancelled` `55000` (the stage row is locked for
either verdict, #194); a revision request also files a `stage_revision_requests` row and moves the
ticket back to `in_progress`; an acceptance is `projects.fn_accept_submission(p_submission_id, false,
p_feedback)`, the Accept body the ghosting auto-approve shares
([below](#the-ghosting-auto-approve--fn_auto_approve_stale_submissions)): it settles the ticket through
`fn_settle_ticket_stage` (completed, escrow released), notifies the submitter and every payee
(`submission.accepted`), and the door adds `released_count` to the returned submission. **Revision allotment (Decision #167):** a `request_revision` locks the
stage row and is free while `file_revisions_allowed` is `NULL`, `revisions_used < file_revisions_allowed`
or `extra_revision_price_cents = 0` — then it increments `revisions_used`, links the round to the
submission (`submission_id`) and calls `fn_notify_revision`. Past the allotment it raises **`PR402`**
before writing anything, `DETAIL` = `{code: 'paid_revision_required', price_minor, currency, used,
allowed}`. Either verdict cancels a round still `awaiting_payment` on the submission. `fund_stage` (`search_path = public, projects, finance, comms, org,
auth`): payer refusal `PK403 not_funder`; foreign stage `P0002`; stage not `open`, `assigned` or `in_progress`
`55000` (Decision #197); any ticket with no price, or one under the smallest stage price
(`below_minimum`, Decision #764), `PC409` before anything moves; **the figure the
payer confirmed (FCA N8, FBP DB14):** `p_expected_minor` is required (no default; `NULL` refuses
`22023 expectedAmountMinor:`) and is compared, once the tickets are locked, with what they need
(`fn_stage_funding_need`'s `amount_cents`); a ticket added or re-priced since the quote refuses
`PC409` `price_changed: …` (`DETAIL` `{reason: 'price_changed', amount_minor, expected_minor,
currency}`) before the spend gate counts or anything is held (a stage with nothing left to fund
falls through to the nothing-fundable refusal below). The wallet's Fund passes the quote it showed,
`finance.settle_card_payment` the amount the payment was taken for (or its conversion's `to_minor`)
and `finance.fund_with_conversion` its quote's `to_minor`; an individual
owner's wallet short of the stage total `PF402`; a business payer passes
`finance.fn_assert_business_spend` once for the stage total as the funder (ref `project_stages`,
BB3) — `55000 business_not_active` (draft or archived), `PK403 kyb_required:`, `PA403 over_limit:` /
`needs_approval:` (an approval bound to the stage carries it) — whose cover lets each ticket's hold
through without counting again, and `fn_close_spend_cover` closes it after the holds; any ticket's
own hold refusal (`PF402`, Decision #165) aborts the whole stage; nothing fundable `PC409`. Fundable means in the stage, `unpaid` or
`needs_funding`, not `completed`/`cancelled`/`reported_hidden`, **claimed or not** — priced by
`projects.fn_stage_funding_need`, the definition `finance.begin_card_payment` charges by. A ticket
nobody has claimed is held PREPAID (no payee, its refund clock running — Decision #428) and bound at
its claim. Every funded ticket still in New (`backlog`) is promoted to Ready (`todo`), one
`ticket_history` `status_changed` row each (`changes.reason = 'funded'`, Decision #428), so it reaches
the stage's freelancers' boards. On success an `assigned` stage
moves to `in_progress` (an open or in-progress stage keeps its status) and the answer carries
`awaiting_claim_count`; each hold notifies its assignee and the
client itself (`escrow.funded`), so `fund_stage` sends no `stage_funded` of its own. **Concurrency
(Decision #189):** the fundable tickets are locked `FOR UPDATE` in id order before any hold or the
individual's wallet check, and only that locked set is held. A second `fund_stage` (or a `fund_ticket`)
on the same tickets waits, re-reads them as `escrow_funded` once the first commits, and holds nothing
(`PC409`, nothing fundable). Ticket locks are always taken before a hold touches the payer's wallet row,
so the doors never deadlock on each other. `finance.uq_escrows_ticket_base_held` is the backstop.

### The ghosting auto-approve — `fn_auto_approve_stale_submissions`

A silent client cannot hold money forever (PM-GH1; Decision #337 ruling P3 D-9 (a), Decision #599;
PRODUCT_SPEC §Escrow, the No Forever-Escrow Guarantee). All in `00001150`; `SECURITY DEFINER`,
`search_path = ''`.

- **The clock.** A submission is approved automatically `submission_auto_approve_days` (14) after it
  was SENT: `COALESCE(sent_at, created_at)`, the rule DB13 set for the deadline bonus (a row sent
  before `sent_at` existed reads its `created_at`). `projects.fn_submission_auto_approve_days() →
  integer` and `projects.fn_submission_reminder_days() → integer[]` read the dials (`00005001`),
  falling back to 14 and `[7, 13]`; both are mirrored in `@projective/types`
  (`SUBMISSION_AUTO_APPROVE_DAYS`, `SUBMISSION_REMINDER_DAYS`) under
  `submission-auto-approve.contract.test.ts`. `fn_serialize_submission` returns `autoApproveAt` (sent +
  the window) while the row is `pending_review`; the explorer's read computes the same instant in TS.
- **The reminders.** `projects.tg_submission_review_clock()` (`trg_submission_review_clock`, `AFTER
  INSERT OR UPDATE OF status ON projects.stage_submissions`, `00001820`): a row entering
  `pending_review`, by whichever door sent it, runs `projects.fn_arm_submission_reminders(p_submission_id)
  → integer`, which queues `submission.awaiting_review` through `comms.fn_enqueue` for each of
  `projects.fn_submission_approvers(p_submission_id) → uuid[]` (the client person, and on a business
  project every active member of the paying business holding `hire`; never the sender) on each
  reminder day, at the send time plus that many days (a day already past is skipped), deduped
  `submission:<id>:auto_approve:<day>:<user>` — the queue's live dedupe index is global, so the key
  carries the recipient. A row leaving `pending_review` (a verdict, a funded paid round, a move out of
  review, a stage settled or exited, a dispute's ruling, the auto-approve) cancels every reminder still
  queued for it (`comms.fn_cancel_queued` on the entity).
- **`projects.fn_accept_submission(p_submission_id uuid, p_auto boolean, p_feedback jsonb DEFAULT NULL) →
  uuid[]`** — the Accept body, shared with `review_submission`. It assumes its caller's checks (the
  submission and stage locked, `pending_review`, the stage unsettled, the authority) and returns the
  escrows it released. It sets `accepted` (`reviewed_by` = the reviewer, or NULL with `p_auto`), cancels a
  round still `awaiting_payment`, settles through `fn_settle_ticket_stage` (reason
  `submission_accepted` / `submission_auto_approved`), and writes a `submission_reviewed` activity row
  (`automatic`). With `p_auto` it also writes a `ticket_history` `auto_approved` row (`changes`:
  `submission_id`, `sent_at`, `after_days`, `released_count`; the client person as actor) and tells
  everyone it paid, the sender and every approver `submission.auto_approved`. Internal (`REVOKE`d from
  every role, `service_role` included).
- **`projects.fn_auto_approve_stale_submissions(p_now timestamptz DEFAULT now(), p_limit integer DEFAULT
  100) → integer`** — the sweep. Candidates: `pending_review` rows sent at least the window before
  `p_now` whose ticket is `in_review` on that stage with a bound, held escrow, locked `FOR UPDATE SKIP
  LOCKED`, oldest first with those under an open dispute last, at most `p_limit`. Each is checked again
  under its ticket's and stage's locks (else `changed_under_lock`, logged); one whose escrow is disputed
  (`finance.fn_escrow_has_open_dispute`) is left to the dispute and logged once a day
  (`open_dispute:<id>`); the rest go through `fn_accept_submission(…, true)` as the platform (no
  `auth.uid()`, which `fn_assert_business_actor` and the ticket guards treat as the platform), then
  `fn_settle_stage_if_finished(<stage>)` (its own subtransaction: a failure there is logged
  `stage_settle_failed` and leaves the acceptance standing) and `fn_complete_project(<project>, NULL,
  'Approved automatically')`. A refusal inside rolls that row back
  alone and is logged (`PD409` / `PF402` `warn`, anything else `error`), every log an `ops.log_entries`
  row through `ops.fn_log_scheduler_event`; the sweep never raises. Returns how many it approved; a
  second run returns 0. `EXECUTE`: `service_role` only (`p_now` is caller-supplied, so a client grant
  would let anybody release every escrow in review). Job `projects-auto-approve-submissions`
  (`00005060`), hourly at :26. Probe: `supabase/probes/ghosting_auto_approve.sql`.

### `projects.fund_ticket(p_project_id uuid, p_ticket_id uuid, p_stage_ids uuid[] DEFAULT NULL)` → jsonb (Decisions #166, #430)

Funds ONE ticket — the single-ticket Buy Now and a basket ticket line — in the stages the payer
chose: `p_stage_ids`, absent or empty for the stage it is funded in (`fn_ticket_funding_stage`:
where it sits, else a New ticket's first listed stage — Decision #428). The same funder predicate as
`fund_stage` (`PK403 not_funder`), then in order: ticket not in the project `P0002`; no description
`PU422`; finished (`completed`/`cancelled`/`reported_hidden`) `PC409` (Decision #428, as
`fn_stage_funding_need` already excluded); no stage to fund it in `PC409`; then each chosen stage, once,
through `fn_ticket_stage_fundable` — `held` "is already paid for" · `prepaid` "That stage … is already
paid for" · `passed` "has already moved past that stage" · `stage_finished` · `unpriced` (the funding
stage keeps its older sentences) · `not_listed` "doesn't run through that stage", each `PC409`, and a
stage priced under the smallest stage price (£5) `PC409 below_minimum` (Decision #764), so one
refused stage refuses the whole call. The **whole selection**, each stage's whole hold, is then checked once: an individual
owner's wallet short of its sum `PF402`; a business payer passes
`finance.fn_assert_business_spend(…, total, 'tickets', ticket)` as the funder, counting its envelope and
judging its threshold on the sum (BB3 — inside a basket the basket's cover passes it). A ticket nobody
has claimed is held PREPAID and bound at its claim (Decision #197; before it, `PU422` "Nobody can be
paid … yet"). **The funding stage**, when chosen, is held: a stage-less ticket is placed in it and a
`backlog` one becomes Ready (`todo`) first — one `ticket_history` row (`stage_moved` from no stage,
else `status_changed`; `changes.reason = 'funded'`) — and a refused hold rolls the placement back with
it; then exactly one `finance.fn_hold_ticket_escrow`, which draws on the gate's count. **Each later
stage** chosen is prepaid (Decision #430): `finance.fn_reserve_ticket_stage_escrow`, a `reserved`
escrow held when the ticket gets there; a concurrent reservation of it → `PC409`. Choosing only later
stages leaves the ticket where it is (a New ticket stays in New). **The stage's status is not moved**
— its other tickets are still unfunded, so it stays partially funded; `fund_stage` remains the
whole-stage action. Returns `{ticket_id, escrow_id (the hold, else the first reservation), stage_id
(the funding stage), amount_cents (the sum), currency, held, reserved_stage_ids, prepaid, placed,
status}`. `SECURITY DEFINER` (`search_path = public, projects, finance, comms, org, auth`), `EXECUTE`:
`authenticated`, `service_role` (`00002510`). Probe: `supabase/probes/stage_prepay.sql`.

### `projects.refund_ticket_stage_reservation(p_ticket_id uuid, p_stage_id uuid)` → jsonb (Decision #556 (d))

`00001150`. The payer takes ONE prepaid stage of a ticket back while the ticket has not reached it:
signed out `42501`; the ticket row is locked (`FOR UPDATE`, so no arrival races the refund); unknown
ticket `P0002`; not a funder (`fn_can_fund_project`) `PK403 not_funder`; no `reserved` escrow for that
stage (never prepaid, held on arrival, or already refunded) `PF409`, so a replay returns nothing
twice. Otherwise `finance.fn_refund_ticket_reservations(ticket, stage, 'refunded_by_payer')` returns
it whole, its service fee included, to the paying wallet in the same transaction, logged `prepaid_stage_refunded`.
Returns `{ticket_id, stage_id, amount_cents, currency}`. `SECURITY DEFINER`, `search_path = ''`;
`EXECUTE`: `authenticated` (`00002510`), never `anon`. Route `POST /api/finance/escrow/reservation`
(`StageFundingBackendService.refundReservation`, behind the money switch). Probe:
`supabase/probes/stage_funding_prepaid.sql` §11.

### `projects.fn_stage_funding_need(p_stage_id uuid)` → jsonb (Decision #197)

What funding a stage takes: `{ticket_count, unpriced_count, amount_cents}` over every ticket in the
stage that is `unpaid`/`needs_funding`, not `completed`/`cancelled`/`reported_hidden`, with no held
base escrow and no reservation on that stage (Decision #430) — claimed or not — at its price in the stage, `fn_ticket_stage_price` (the rate at the
ticket's intensity there, Decision #414); `amount_cents` sums the priced ones' whole holds, what the
client pays, with `bonus_cents` and `client_fee_cents` the bonuses and service fees inside it and
`lowest_price_cents` the cheapest priced ticket, held against the smallest stage price (Decision #764). THE definition `fund_stage` holds by and
`finance.begin_card_payment` charges by, so a card payment can never settle into a stage that then
refuses it. `SQL STABLE SECURITY DEFINER`, `search_path = ''`; internal (`EXECUTE` revoked from
`PUBLIC`, `anon`, `authenticated`).

### `projects.get_stage_funding_quote(p_project_id uuid, p_stage_id uuid)` → jsonb (Decision #197)

The payer's read before funding a stage (the wallet's Fund a stage, the board's Fund stage via
`GET /api/finance/escrow/quote`): `fn_stage_funding_need` plus `{stage_id, stage_name, stage_status,
fundable (open · assigned · in_progress), currency, payer_scope ('business' | 'personal'), payer_id,
wallet_balance_cents, min_stage_price_cents, min_card_payment_cents}` (the last two Decision #764). `fund_stage`'s funder predicate (`PK403 not_funder`, BB2); a foreign stage `P0002`.
Read-only; the doors re-check everything. `STABLE SECURITY DEFINER`; `EXECUTE`: `authenticated`.
Called as the payer by `finance.place_wallet_order` (a ticket line) and `finance.settle_card_payment` (a card lock
naming a ticket). Proven by `supabase/probes/single_ticket_purchase.sql`.

### `projects.get_ticket_funding_quote(p_project_id uuid, p_ticket_id uuid)` → jsonb (Decision #428)

The payer's read before funding ONE ticket (Buy now's and Add to basket's stage pickers, `GET /api/finance/escrow/quote?ticket=`):
`{project_id, ticket_id, ticket_slug, ticket_title, funding_stage_id, funding_stage_name, amount_cents,
client_fee_cents, min_stage_price_cents, min_card_payment_cents, currency, blocked, stages, engagement
('service' | 'project'), ttl_hours, prepaid, payer_scope, payer_id,
wallet_balance_cents}`. `stages` is every stage the ticket lists, in its own order, each `{stage_id,
name, order, stage_status, amount_cents (the whole hold there, fn_ticket_stage_hold, NULL unpriced),
price_cents, bonus_cents, client_fee_cents, phase, fundable}` with `phase` `now` (its funding stage, unpaid) · `funded` (that stage, held) · `done` (before
it) · `later` (after it, unpaid — prepaid if chosen, else held by the Chain Reaction on arrival, #210)
· `prepaid` (a `reserved` escrow pays for it, Decision #430); a ticket sitting in a stage it does not
list (#421) carries that stage first. `fundable` is `fn_ticket_stage_fundable`'s NULL while no
ticket gate stands. Any fundable stage can be bought: the funding stage is held, a later one
reserved, and one held base escrow per ticket (#189) is unchanged. `blocked` says why NOTHING can be
bought: `fund_ticket`'s ticket gates (`description` · `finished` · `no_stage`), else, with no
fundable stage, `stage_finished` (the funding stage has finished) · `unpriced` · `paid`; `NULL`
while any stage can be bought. `ttl_hours` is `finance.fn_prepaid_escrow_ttl_hours`; `prepaid` is whether the hold would
have no payee (`finance.fn_ticket_payee` of the funding stage and the assignee), i.e. whether the
refund clock would run. `fund_stage`'s funder predicate (`PK403 not_funder`); a foreign ticket `P0002`.
Read-only. `STABLE SECURITY DEFINER`; `EXECUTE`: `authenticated`. Proven by
`supabase/probes/prepaid_escrow_ttl.sql` and `stage_prepay.sql`.

### `projects.fn_serialize_submission(p_submission_id uuid) → jsonb`

`00001150` §2. The shared submission shape (title, description, checked items, status, author,
feedback, `revisionOf`, files with name / MIME / size). `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`,
`search_path = public, projects, org, files, auth`; `EXECUTE`: `service_role` only — no client grant.
**No caller check** — moot for clients, because no client role holds `EXECUTE`; a caller holding a
submission id reads it, bypassing _View submissions_.

### `projects.get_stage_submissions(p_project_id uuid, p_stage_id uuid) → jsonb`

`00001150` §3. Every submission on the stage, newest first, as `fn_serialize_submission` rows.
`STABLE`, `SECURITY DEFINER`, `search_path = public, projects, org, files, auth`; `EXECUTE`:
`service_role` only — no client grant. Guard: `has_project_access(p_project_id)` → `42501`; the stage
is filtered to that project in the `WHERE`, so a foreign stage reads as empty.

### `projects.get_stage_finance(p_project_id uuid, p_stage_id uuid) → jsonb`

`00001150`, the Finance tab: stage status, currency, the `accepted` assignment, escrowed / released /
fee totals from `finance.escrows`, the stage's tickets with price and payment status, team payout
splits, and `fundable`. The figures are the work's money: released is the share that went to the payee
plus a paid bonus less the commission kept (`platform_fee_cents − commission_returned_cents`), and the
client's service fee is in neither (Decision #764). `SECURITY DEFINER`, `search_path = public, projects, finance, org`;
`EXECUTE`: `service_role` only — no client grant. Guard: `has_project_access(p_project_id)` → `42501`
(so an assignee reads the splits too); foreign stage → `P0002`.

---

## Lifecycle

### `projects.set_project_status(p_project_id uuid, p_to_status project_status, p_reason text DEFAULT NULL) → project_status`

The review-authority state machine (Decision #163). `draft|on_hold → active` needs a title and ≥1
non-archived stage;
`active|on_hold →
completed` needs every ticket terminal **and** no escrow still held, and is written by
`projects.fn_complete_project` (§ Completing and reopening an engagement), which also asks that every
live stage is paid or cancelled (`23514` "a stage is still open" otherwise); terminal
states are immutable. Writes `projects.project_status_history` and `projects.project_activity`.
Publishing (`draft → active`) settles the staged seats: every `stage_assignments` row at
`pending_funding` becomes `assigned` and an `open` stage holding one becomes `assigned` — except on a
blueprint-instantiated draft (`source_blueprint_id` set), whose seats stay parked until funded
(Decision #139). It also stamps `opened_at` on every live stage that waits for nothing (PM-D7b); a
stage that waits for another opens through the dependency engine.

**Who may transition (Decisions #427, #456).** Review authority drives every transition, and only it.
A seller-owned service's provider configures the engagement but no longer sets its status: #427 let
`can_edit_project_details` publish and hold it, and #456 retired that arm, because a bought service is
a private engagement whose status follows its money (`draft → active` at its first held escrow,
`fn_activate_funded_service` below; cancelled through `cancel_project`). Completing, cancelling and
archiving stay the client's, whose money the escrow holds.

**Every engagement settles before it ends (Decisions #456, #467).** On every project kind — a
client's brief, a bought service, a One-Off or Task — `cancelled` and `archived` are refused while
any escrow on its stages is `held` or `reserved`: `PF409`, HINT `cancel`, DETAIL
`{ reason: "escrow_held", held, to_status }`, "This project still holds escrow. Use Cancel project,
which settles the escrow first." (the noun is `service` on a bought service). So Cancelled and
Archived always mean settled. An engagement holding nothing still cancels or is archived here (an
unfunded draft's Remove draft included). #456 ruled it for services (`55000`, HINT `cancel_service`);
#467 (owner ruling A on PRD-F22) made it every kind's and gave it its own code.

### Cancelling an engagement (Decisions #456, #467)

One settle-first door for every project kind: a client's brief, a bought service (`client_user_id`
set, #427), a One-Off or Task. All in `00001150`; grants in `00002510`. Ledger lines are existing
reasons only (`escrow_refund`, `fair_exit_release`, `fair_exit_refund`), so no new money term enters
the ledger; the conservation of each settlement is asserted in `brief_cancel.sql` until FBP DB16's
`conservation_identity.sql` exists.

- `projects.fn_project_held_tickets(p_project_id uuid) → TABLE (ticket_id, stage_id, stage_name,
  sort_order, stage_status, claimed, held_cents)` — internal, no grant (was `fn_service_held_tickets`).
  One row per (ticket, stage) holding `held` escrow. **`claimed` is the ticket having an assignee**,
  not its escrow having a payee: since #466 a payee binds only at the claim, on every kind (#428), so
  the two agree, but the assignee is what the work gate reads. An unclaimed ticket earned nothing.
- `projects.fn_project_cancel_blocked(p_project_id uuid) → text` — internal, no grant. Why the
  engagement cannot be cancelled now, or NULL, in the order the door checks: `ended` (completed /
  cancelled / archived), `dispute` (an open dispute on a held or reserved escrow,
  `finance.fn_escrow_has_open_dispute`), `sittings` (a held or reserved escrow with no ticket — a
  session's per-sitting money, which settles through each sitting, #211), `settling` (a stage
  holding claimed work is outside the unsettled set — approved, not yet paid).
- `projects.fn_fair_exit_quote_scoped(p_stage_id uuid, p_tier integer, p_claimed_only boolean) →
  jsonb` — internal, no grant. The Fair Exit quote itself; `fn_fair_exit_quote(stage, tier)` is now
  `fn_fair_exit_quote_scoped(stage, tier, false)`, unchanged for its callers. `p_claimed_only`
  narrows the stage's held tickets to those with an assignee: what `cancel_stage_fair_exit` settles
  once `fn_settle_project_escrow` has refunded the rest.
- `projects.preview_project_cancel(p_project_id uuid) → jsonb` — `authenticated`; signed in, then
  `can_review_project` (`42501`, a provider included). Moves nothing.
  `{ project_id, kind, status, currency, cancellable, blocked, returned_cents, tickets_to_cancel,
  stages }`: `kind` is `service` when `client_user_id` is set, else `project`; `returned_cents` is
  every unclaimed ticket's held escrow plus every ticket's `reserved` escrow, each the whole hold, its
  service fee included; `stages` lists each
  stage holding claimed work with three `fn_fair_exit_quote_scoped(…, true)` quotes (25, 50, 75);
  `blocked` is `fn_project_cancel_blocked`'s answer.
- `projects.fn_settle_project_escrow(p_project_id uuid, p_tiers jsonb DEFAULT '{}') → jsonb` —
  internal, no grant: **the settle-first helper** (#467), the only place a cancellation's money is
  written. The caller has checked review authority and holds the project row's lock. Checked before
  anything moves: `p_tiers` an object (`22023`); not blocked — `ended` `55000`, `dispute` through
  `finance.fn_assert_no_open_dispute` (`PD409 dispute_open`, FBP DB3: the ruling settles that money,
  the cancel never settles around it), `sittings` `PF409` HINT `sittings`, `settling` `55000`; and a
  tier of 25, 50 or 75 for every stage holding claimed work, keyed by its uuid (`22023`, DETAIL
  `{ reason: "tier_required", stages: [{ stage_id, stage_name }] }`). Then, in order: each unclaimed
  ticket's held escrow back whole (`finance.fn_refund_ticket_escrow`); each stage holding claimed
  work ended through `cancel_stage_fair_exit` at its tier (its own locks, `hire` capability on a
  business brief, notices to the payees); every `reserved` escrow refunded
  (`finance.fn_refund_ticket_reservations`); every ticket not `completed` / `cancelled` closed
  `cancelled` with a `ticket_history` row; every unsettled stage `cancelled`; a revision round
  `awaiting_payment` `cancelled`. The history reason is `service_cancelled` on a bought service and
  `project_cancelled` otherwise. Returns `{ currency, stages, freelancer_paid_cents, fee_cents,
  client_refunded_cents, tickets_cancelled }`. The three figures add up to everything that was held and
  reserved, less the part of the client's service fee that a Fair Exit keeps (`service_fee_cents` on each
  stage's quote, Decision #764). It does not change the project's status.
- `projects.cancel_project(p_project_id uuid, p_tiers jsonb DEFAULT '{}', p_reason text DEFAULT NULL)
  → jsonb` — `authenticated`: **the door** for every kind. Signed in, `can_review_project`
  (`42501`), the project row `FOR UPDATE`, a terminal status refused `55000`; then
  `fn_settle_project_escrow`; then `set_project_status(…, 'cancelled', p_reason or "Cancelled by the
  client")`, whose guard re-checks that nothing is held or reserved, so a hold that slipped past
  aborts the whole cancellation. The other side is told (`project_cancelled`): a bought service's
  seller, or every person holding a live seat on a brief (a freelancer seat, or an active member of a
  team seat). Seats are kept, so both sides keep the history. Returns the helper's figures plus
  `{ project_id, kind, status }`.
- `projects.preview_service_cancel(p_project_id uuid) → jsonb` and
  `projects.cancel_service(p_project_id uuid, p_tiers jsonb DEFAULT '{}', p_reason text DEFAULT NULL)
  → jsonb` — `authenticated`, kept for their callers (#456): the same guards, then a bought service
  (`22023` otherwise), then `preview_project_cancel` / `cancel_project`.
- `projects.fn_activate_funded_service() → trigger` — `trg_escrows_activate_funded_service`,
  `AFTER
  INSERT OR UPDATE OF status ON finance.escrows WHEN (NEW.status = 'held' AND NEW.project_stage_id IS
  NOT NULL)` (`00001830`). Moves a bought **Pipeline** service `draft → active` at its first held
  escrow, writing the status-history and activity rows `set_project_status` writes (reason "First stage
  funded", actor the funder or, for an automatic hold, the client person). A One-Off or Task bought at
  checkout activates itself (`marketplace.fn_buy_scoped_service`, #457). `SECURITY DEFINER`, `search_path
  = public, projects`.
- `projects.fn_guard_escrow_on_ended_project() → trigger` — `trg_escrows_ended_project_guard` (were
  `fn_guard_escrow_on_ended_service` / `trg_escrows_ended_service_guard`), `BEFORE INSERT ON
  finance.escrows WHEN (NEW.status IN ('held', 'reserved') AND NEW.project_stage_id IS NOT NULL)`
  (`00001830`). Refuses (`55000`) new escrow on an engagement of any kind that is `cancelled` or
  `archived` (#467), or `completed` ("Reopen it to fund more work on it", EX1, Decision #546): a
  completed engagement is extended by `projects.reopen_project` first (PRODUCT_SPEC §Extension
  Logic).
  `SECURITY DEFINER`, `search_path = public, projects`.

Probes: `supabase/probes/brief_cancel.sql` (a brief: archive and cancel refused while money is held,
the preview, every refusal, an open dispute `PD409`, sitting escrow `PF409`, archive once settled,
the settlement, per-escrow conservation from the ledger, the ended guard) and
`supabase/probes/service_cancel.sql` (a bought service: activation, every refusal, the settlement,
conservation, the ended guard).

### `projects.fn_project_shape_lock() → trigger`

`trg_project_shape_lock` — `BEFORE UPDATE OF format, structure_variation ON projects.projects`, fired
only when either value actually changes. Refuses (`check_violation`) once any `stage_assignments` row
on the project has a status other than `declined` / `pending_funding` — the same deny-list as
`ONBOARDED_ASSIGNMENT_EXCLUDED` in `packages/types/projects/setup.ts`. The database backstop of
Decision #89's shape lock (Decision #139).

### `projects.fn_stage_price_lock() → trigger` · `projects.fn_project_price_lock() → trigger`

The money half of the shape lock (PRODUCT_SPEC §Post-Onboarding Immutability; Decision #338 (j)), on
the same deny-list. `00001130`, bound in `00001850` / `00001820`; `SECURITY DEFINER`,
`search_path = public, projects`; `EXECUTE` moot (triggers). The setup service refuses first
(`lockedStagePriceIds` / `projectPriceLocked`, `live-writes.ts`); these hold every other write path.

- `trg_stage_price_lock` — `BEFORE UPDATE OF unit_price_cents ON projects.project_stages`, fired only
  when the price changes. A staged run refuses once **that stage** has an onboarded seat; a flat
  engagement (`single_task`, `single_stage`) refuses once **any** stage of the project has one, since
  its root stage is the engagement. `check_violation`, "Ticket price is locked — a freelancer has been
  onboarded onto this stage." (or "…onto this project." on a flat engagement).
- `trg_project_price_lock` — `BEFORE UPDATE OF budget_amount_cents ON projects.projects`, fired only
  when the budget changes. Only a Task (`single_task`) prices on the project row; it refuses once any
  stage of the project has an onboarded seat. A milestone run's budget is the rolled-up sum the service
  rewrites, so it is not locked here.

`supabase/probes/claim_seat_and_price_lock.sql` is the regression check.

### `projects.fn_stage_assignment_lock_guard() → trigger`

The seat half of the three locks above (audit X8). Each asks "has a seat been taken?" over
`stage_assignments`, which only its definer doors write (no client role may since ST5 —
[Policies.md](Policies.md)); without this, a door flipping a taken seat back, re-pointing it or
deleting it would lift the shape and price locks. `trg_stage_assignment_lock_guard` —
`BEFORE UPDATE OR DELETE ON projects.stage_assignments` (`00001850`). A seat whose `OLD.status` is
`declined` / `pending_funding` (never taken) passes untouched. A taken seat: a `DELETE` →
`check_violation` "A seat a freelancer has taken cannot be deleted; release it instead."; an
`UPDATE` to `declined` / `pending_funding` → `check_violation` "A seat a freelancer has taken cannot
be returned to …"; a change of `project_stage_id`, `assignee_type`, `freelancer_profile_id` or
`team_id` → `check_violation` "A seat a freelancer has taken stays on its stage and with its holder."
So a taken seat only moves forward through the taken states (`assigned` → `accepted` → `completed` /
`released` / `cancelled`). No caller is exempt — no RPC un-takes a seat. `SECURITY INVOKER`,
`search_path = public, projects`; `EXECUTE` moot (a trigger). Regression probe:
`supabase/probes/seat_lock_and_capacity.sql`.

### `projects.fn_guard_project_ownership() → trigger`

`trg_guard_project_ownership` — `BEFORE UPDATE OF owner_user_id, client_business_id ON
projects.projects`, fired only when either value actually changes; bound in `00001820`, defined in
`00001130` (Decision #163). Review authority may update the project row, but reassigning the owner or
the paying business stays the owner's alone: a signed-in caller other than `OLD.owner_user_id` is
refused (`insufficient_privilege`). Pointing the project at a business (a new non-null
`client_business_id`) needs `manage_projects` on it, the same gate as `create_project` (`PK403
missing_permission: manage_projects`, BB2). A `NULL` `auth.uid()` (service role, seeds) passes.
`SECURITY DEFINER` (to ask `org.fn_member_can`, which no client role may call), `search_path = ''`;
`EXECUTE` moot (a trigger).

`set_project_status` is `SECURITY DEFINER`, `search_path = public, projects, finance, org, auth`,
`EXECUTE`: `authenticated`, `service_role`. Guard: unknown project `P0002`, then a `NULL` actor or not
`can_review_project(p_project_id)` → `insufficient_privilege` (`42501`) — the owner or the client
business (owner only before Decision #163). Every
transition refusal is `check_violation` (`23514`), except a bought service's cancel or archive while
escrow is held (`55000`, Decision #456); `archived` is reachable from any non-terminal state and is
itself terminal. `fn_project_shape_lock` is `SECURITY DEFINER`, `search_path = public,
projects`, bound in `00001820`; `EXECUTE` moot (a trigger).

### Completing and reopening an engagement (EX1, Decision #546)

`completed` is written by one function and reached two ways (owner ruling 1): on its own, inside the
door that settles an engagement's last money, and by the client. It is terminal for money: the
ended-engagement escrow guard refuses a completed engagement, and extending one starts with
`reopen_project` (owner ruling 2). In `00001100` §3b, except `approve_stage`'s call, the escrow guard
and the handover trigger in `00001150`; grants in `00002510`. No money moves in any of them.
Probe: `supabase/probes/project_completion.sql`.

- `projects.fn_project_complete_blocked(p_project_id uuid) → text` — internal, no grant. Why the
  client cannot complete now, or NULL, in the order the door checks: `ended` (completed / cancelled /
  archived), `draft`, `sessions` (a session engagement, whose seats complete on their own, MK-58),
  then `fn_project_cancel_blocked`'s `dispute` · `sittings` · `settling`, then `held` (any escrow
  `held` or `reserved`). `STABLE`, `SECURITY DEFINER`, `search_path = ''`.
- `projects.fn_complete_project(p_project_id uuid, p_actor uuid, p_reason text, p_notify boolean
  DEFAULT true) → boolean` — internal, no grant: **the one writer of `completed`**. Locks the project
  row and completes it only when it is `active` or `on_hold`, every ticket is `completed` or
  `cancelled`, nothing is `held` or `reserved`, and every live stage is `paid` or `cancelled` (the last
  keeps a brief whose later stages are not staffed yet from completing, and unlocking its handover,
  when an early stage's last ticket is accepted); otherwise it returns false and writes nothing.
  Writes the status, a `project_status_history` row and a `project_status_changed` activity row
  (`automatic: true` when no one acted, with the client person standing in as the actor, as in
  `fn_activate_funded_service`), and — unless `p_notify` is false — `project.completed` to every live
  or completed seat holder (team members included), the owner and the client person, the actor
  excepted. Callers: `projects.approve_stage` once no stage is unsettled (quiet, `p_notify` false,
  because its `project_handover` notice already says the engagement is complete), `complete_project`,
  `set_project_status(…, 'completed')`, and the ghosting auto-approve after each acceptance (`p_actor`
  NULL, reason "Approved automatically"; Decision #599), which completes it once the stage it just
  settled was the last (`fn_settle_stage_if_finished`, #599 (a)). `SECURITY DEFINER`, `search_path = ''`.
- `projects.can_complete_project(p_project_id uuid) → boolean` — `authenticated`. Signed in,
  `can_review_project`, and `fn_project_complete_blocked` NULL: the project detail read's
  `viewerCanComplete`, so the lane offers Complete only when the door would take it. `STABLE`,
  `SECURITY DEFINER`, `search_path = ''`.
- `projects.preview_project_complete(p_project_id uuid) → jsonb` — `authenticated`; signed in, then
  `can_review_project` (`42501`, a provider included). Moves nothing. `{ project_id, kind, status,
  completable, blocked, tickets_to_close, stages_to_close }`.
- `projects.complete_project(p_project_id uuid, p_reason text DEFAULT NULL) → jsonb` —
  `authenticated`. Signed in and `can_review_project` (`42501`), then the project row's lock and the
  blocks re-checked: `dispute` through `finance.fn_assert_no_open_dispute` (`PD409`), `held` and
  `sittings` `PF409` (HINT `held` / `sittings`, DETAIL `{ reason }`), `ended` · `draft` · `sessions` ·
  `settling` `55000`. Then every open ticket closes as `cancelled` (a `ticket_history` row, reason
  `project_completed`), every open live stage closes `paid` when it has a released escrow and
  `cancelled` otherwise, a revision round `awaiting_payment` is `cancelled`, and `fn_complete_project`
  completes it (reason `p_reason`, else "Completed by the client"). `{ project_id, kind, status:
  'completed', tickets_closed, stages_closed }`. `SECURITY DEFINER`, `search_path = ''`.
- `projects.reopen_project(p_project_id uuid, p_reason text DEFAULT NULL) → jsonb` — `authenticated`.
  Signed in and `can_review_project` (`42501`); anything but `completed` `55000`. `completed →
  active`, with a history row and an activity row (reason `p_reason`, else "Reopened by the client to
  extend it"). Seats, stages, reviews and `handover_unlocked_at` stay. Its review offer closes while it
  is active (`reviews.fn_engagement_targets` reads a completed engagement) and opens again from the
  next completion. `{ project_id, kind, status: 'active' }`. `SECURITY DEFINER`, `search_path = ''`.

### `projects.tg_project_handover_on_complete() → trigger`

`trg_project_handover_on_complete` — `BEFORE UPDATE OF status ON projects.projects WHEN (NEW.status =
'completed')`, bound in `00001820`, defined in `00001150`. Stamps `handover_unlocked_at = now()` if
unset, so a project completed by `projects.fn_complete_project` (from any door) lifts the protected
phase just as `approve_stage`'s last release does. `SECURITY INVOKER`, `search_path = ''` (EX1: a
trigger with none ran on its caller's path, so the unqualified `project_status` broke every
`search_path = ''` door that completes); `EXECUTE` moot (a trigger).

### `projects.fn_check_public_project_footprint() → trigger`

`trg_check_public_project_footprint` — `BEFORE INSERT OR UPDATE OF status, visibility ON
projects.projects`, bound in `00001820`, defined in `00001140`. Only a row **becoming** `active` +
`public` takes a slot: the limit is `finance.fn_effective_limit` on `business_public_projects` (client
business) or `active_public_projects` (owner), usage `finance.fn_footprint_usage`. At the limit it
emits `entitlement.denied` and refuses with `check_violation` **only** when
`security.platform_params.footprint_caps_enforced` is true. `SECURITY DEFINER`, `search_path =
projects, finance, security, analytics, public`; `EXECUTE` moot (a trigger).

---

## Service instantiation

### `projects.fn_archive_stale_service_drafts(p_now timestamptz DEFAULT now()) → integer`

Soft-archives instantiated pipeline drafts that nobody funded. Returns how many it archived.

Scope is three predicates, each load-bearing:

- `source_blueprint_id IS NOT NULL` — only drafts created by "Add to Projects" are in reach. A
  project somebody built by hand is theirs, however long it sits.
- `status = 'draft'` — anything that has moved on has left the sweep by definition.
- no `finance.escrows` row against any of its stages — funding does not POSTPONE the deadline, it
  REMOVES it. A pipeline somebody has paid into is an engagement, and no amount of later idleness
  makes it an abandoned draft again. The escrow record is used as the evidence rather than a status
  flag, because it is what a dispute would actually be resolved against.

The window is `security.platform_params.service_draft_idle_days` (seeded `30`), not a literal, and
it is **mirrored by `DRAFT_IDLE_DAYS` in `@projective/types/services`** — which the interface reads
to tell the buyer when their draft expires. The two must agree or the interface promises a date the
job does not honour.

Nothing is deleted. `status` becomes `archived` and `archived_at` is stamped; the project, its
stages and their history stay (root `CLAUDE.md` §7).

`SECURITY DEFINER`, `search_path = ''`, every reference schema-qualified. Scheduled daily at 03:10
UTC as `archive-stale-service-drafts`, a row of the job registry (`ops.scheduled_jobs`, `00005060`;
Decision #203); `deno task cron:run archive-stale-service-drafts` runs it by hand. `EXECUTE`:
`service_role` only — no client grant.

🚨 **No caller check** — moot for clients, because no client role holds `EXECUTE`. `p_now` is
caller-supplied, so a caller can pass a far-future instant and soft-archive every un-funded
instantiated draft on the platform in one call — the same class as `fn_release_expired_claims`.

⚠️ **It has an application-side twin.** `ProjectBackendService.sweepStaleDrafts` implements the same
rule in TypeScript, because with `PROJECTS_BACKEND_LIVE` off there is no database to run the job and
a rule that only exists on the path nobody exercises is a rule nobody has tested. Both call the
SSOT's own `draftIsStale`, and `packages/types/services/pipeline_test.ts` pins the predicate so the
pair cannot drift into different definitions of "stale".

## Invitations

The client-led half of `PRODUCT_SPEC.md` §The Hiring Process ("The Outbound Invitation"), landed
2026-09-21 in `00001130_functions_projects_stages.sql` §10. Four DEFINER functions, one transaction
each, so an invitation and the notification that announces it — or an acceptance and the participant
row it grants — cannot exist without each other. Authorisation is made explicitly inside each body
(DEFINER bypasses RLS). Issuing is **staffing authority** (`can_manage_project_members`, Decision
#145) — the owner, the client business, or an appointed admin or manager — while offering the
`admin` or `manager` role stays `can_review_project`. The `Owner manages invitations` policy still
admits direct writes from the owner alone; a delegate reaches every act through these doors.

### `projects.invite_to_project(p_project_id uuid, p_stage_id uuid, p_target_user_id uuid, p_role text, p_message text DEFAULT '', p_offer_price_cents bigint DEFAULT NULL, p_answers jsonb DEFAULT '{}') → uuid`

Issues ONE identity-addressed invitation (one row, one stage — `NULL` for a whole-project offer) as
the project's staffing authority, and emits `stage.invite` to the invitee through `comms.fn_notify`
in the same transaction. Refuses, in the database's own words: a caller without staffing authority
(`insufficient_privilege`), a delegate offering `admin`/`manager` (`insufficient_privilege`), a closed
project, the caller or the owner as the invitee, an invitee in a block with the caller or the project's owner (`PB403`,
Decision #749), a role the accept path cannot grant, a stage of another project,
a seat the person already holds, and the **48-day re-invitation cooldown** (`check_violation`, naming
the date it lifts in the message and the exact instant in `DETAIL = 'reopens_at=<ISO-8601 UTC>'`, which
the fat service returns as `details.reopensAt` on its 422). A duplicate open seat is re-raised from
`uq_project_invitations_open_seat` as a readable `unique_violation`. The intro (`p_message`) is stored
through `comms.mask_pii` while the project is in its protected phase, so the contact filter cannot be
skipped by putting a phone number in an invitation; the fat service then posts the same intro into the
pair's DM through `comms.send_request_message` (Decision #128).

`placeholder` is DERIVED — `status = 'draft'`, or no figure anywhere (`COALESCE(p_offer_price_cents,
stage unit price | project budget)`) — never accepted from a caller. `token` is minted
(`gen_random_bytes(32)`), `expires_at = now() + 14 days`. Records `invitation_sent` on
`project_activity`.

Why an RPC and not an owner-RLS INSERT from the fat service: `comms.fn_notify` is EXECUTE-granted to
`service_role` only, so a DEFINER body is the only place an application write can route through the
notification ROUTER — the one implementation of the recipient's channel, quiet-hours, mute and digest
preferences. The notification's deep link is the inviter's DM (`/messages/dm-{username}`), where the
invitee can answer today; the catalog's `/projects/{context_id}` template would mint a uuid address
the router no longer serves (Decision #88). `EXECUTE`: `authenticated`, `service_role`.

### `projects.invite_by_email(p_project_id uuid, p_stage_id uuid, p_email text, p_role text) → uuid`

`00001135_functions_projects_membership.sql` (Decision #141). The email-addressed twin of
`invite_to_project`, behind the Members tab's Invite modal (`POST /api/projects/[id]/invites`).
Staffing authority, with `admin`/`manager` offers reserved to review authority; refuses a closed project, a role outside `admin · manager · freelancer · member · guest`, a
malformed address (`check_violation`), and a stage of another project. Stores `lower(btrim(email))`
in `target_email` and **never resolves it to `target_user_id`**: the roster re-reads the queue, so a
resolved row would tell the inviter whose account owns the address (the rule
`org.invite_workspace_member` follows). One open offer per (project, stage, address) through
`uq_project_invitations_open_email`, re-raised as a readable `unique_violation`. `placeholder` is
derived as `invite_to_project` derives it. Records `invitation_sent` on `project_activity` and
`project.member_invited` on `security.audit_logs`. The holder of a **verified** matching
`org.user_emails` address (never the caller) is sent `stage.invite` through `comms.fn_notify` in the
same transaction, linked to the invitation's own `/invite/<token>`; nothing about whether anyone
matched reaches the caller. Any other address is queued one row in `projects.invitation_mail` (PROJECTS
NO1, Decision #566) while `project_invite_mail_enabled` is on (seeded on, #753), unless
`comms.fn_invite_mail_blocked` holds the address (a hard bounce, a stop or a wrong-recipient report,
a calendar guest opt-out) or the same (project, address) was queued a mail in the last 14 days. `search_path = ''`.
Refuses a NULL `auth.uid()` first; `EXECUTE`: `authenticated`, `service_role`.

### `projects.email_invitation(p_token text) → jsonb`

`00001135` §2b (PROJECTS NO1, Decision #566). The `/invite/<token>` landing read for a project
invitation, signed-in callers only (`42501` for a NULL `auth.uid()`). An unknown token answers
`{"state":"invalid"}`. The row is the caller's when `target_user_id` is theirs, or when it is
email-addressed and they hold `target_email` **verified** (the invitee SELECT policy's rule); never
the inviter's. Anyone else reads `not_yours` with the project's title, the inviter's name and a masked
`address_hint` (`j•••@example.com`), nothing to act on. The addressee reads `open` · `accepted` ·
`declined` · `expired` (a pending row past `expires_at` too) · `withdrawn` (revoked), with
`project_slug`, `project_title`, `stage_name`, `inviter_name`, `role` and `expires_at`. STABLE
definer, `search_path = ''`; `EXECUTE`: `authenticated` only.

### `projects.answer_email_invitation(p_token text, p_accept boolean) → jsonb`

`00001135` §2b (PROJECTS NO1, Decision #566). The addressee accepts or declines by the link
(`POST /api/projects/invites/email`). `42501` for a NULL `auth.uid()` or anyone but the addressee
(the rule above), `22023` for a NULL answer, `P0002` for an unknown token. An open email-addressed row
is first **bound** to the caller (`target_user_id` set, `target_email` cleared, as
`ck_project_invitations_addressee` requires one; a second open offer to the same seat re-raised
`unique_violation`) and the binding audited (`project.invitation_claimed`). Then
`fn_apply_invitation_decision` answers it with every gate it holds, so a second answer is refused
`23514` as there. Returns that function's jsonb. Definer, `search_path = ''`; `EXECUTE`:
`authenticated` only.

### `projects.claim_invitation_mail(p_limit integer DEFAULT 25) → TABLE (mail_id, email, token, project_title, stage_name, inviter_name, role, expires_at)`

`00001135` §2b (PROJECTS NO1, Decision #566). The sender's claim (`EmailInvitationService.sendDue`).
Answers nothing while `project_invite_mail_enabled` is off, and what waits stays queued. Otherwise
leases up to `p_limit` unsent, unfailed rows of `projects.invitation_mail` (`FOR UPDATE SKIP LOCKED`;
a claim older than five minutes is taken again; `attempts + 1`) and deletes, unsent, any whose
invitation is no longer an open offer to an address (cancelled, answered, lapsed, bound to an account)
or whose address is now blocked (`comms.fn_invite_mail_blocked`, #753). `mail_id` is what the mail's
links sign. Every text an inviter wrote passes `scheduling.fn_guest_safe_text`.
Definer, `search_path = ''`; `EXECUTE`: `service_role` only.

### `projects.finish_invitation_mail(p_mail uuid, p_sent boolean) → void`

`00001135` §2b (PROJECTS NO1, Decision #566). Records a claimed mail `sent_at`, or `failed_at` once
its fifth attempt is refused. Definer, `search_path = ''`; `EXECUTE`: `service_role` only.

### `projects.act_on_invitation_mail(p_mail uuid, p_action text) → text`

`00001135` §2b (PJ-17, Decision #753). One press of an invitation email's signed link, signed out,
behind `InviteMailLinkService` (`/mail/stop`, `/mail/wrong-recipient`, `/api/comms/invite-mail`),
which has already verified the link's HMAC; the link names the queue row, never the address.
`stop`: the address goes on `comms.invite_mail_opt_outs`, and every unsent invitation mail to it,
in any project, is dropped; the invitation stands. `wrong_recipient`: the same, and this project's
open offers to the address are withdrawn (`revoked`) and marked `wrong_recipient_at` (the reported
row too, if it had already lapsed or been withdrawn), and the inviter gets
`invitation.wrong_recipient` once (in-app and email, linked to the project's Members). Answers
`done`; `taken`, changing nothing, once an account holds the invitation (no address is left on it);
`gone` for an unknown or unsent row. `22023` for any other action. Idempotent: a second press
changes nothing and tells nobody again. Locks the invitation `FOR UPDATE`. Definer,
`search_path = ''`; `EXECUTE`: `service_role` only. Probe: `invitation_email.sql` region 8b.

### `projects.set_member_role(p_project_id uuid, p_participant_id uuid, p_role text) → jsonb`

`00001135_functions_projects_membership.sql` (Decision #141). The Members tab's Change role
(`PATCH /api/projects/[id]/members/[memberId]/role`). Gated on **review authority**
(`can_review_project` — the owner or an active client-business member; else `insufficient_privilege`).
Locks the participant row; refuses a closed project, a role outside the five grantable ones, a row of
another project, an entity participant, and the caller's own row (`check_violation`). Stores
`freelancer` as `'assignee'` — the vocabulary `fn_apply_invitation_decision` writes — and every other
role verbatim. Idempotent (an unchanged role returns `changed: false` and writes nothing). Writes
`security.audit_logs` (`project.member_role_changed`, `{project_id, member_user_id, from, to}`) and
`project_activity` (`member_role_changed`) in the same transaction. **A role is a permission label
only** — no seat, ticket or escrow moves (that is `remove_project_member`). A seat leaving
`admin` / `manager` loses its `can_manage_tickets` grant in the same write (Decision #294; the audit
metadata carries `ticket_grant_ended`). Returns `{participant_id, role, changed}`. Refuses a NULL
`auth.uid()` first; `EXECUTE`: `authenticated`, `service_role`.

### `projects.set_ticket_manager(p_project_id uuid, p_participant_id uuid, p_allowed boolean) → jsonb`

`00001135` §1b (Decision #294). The business client's explicit grant to a delegated project manager
to compose and edit tickets on its behalf — the Members tab's "Let manage tickets" / "Stop managing
tickets" (`PATCH /api/projects/[id]/members/[memberId]/tickets`). Gated like appointing the delegate:
**review authority** (`insufficient_privilege`) and, on a business project, the `hire` capability
(`fn_assert_business_actor`, `PK403`). Refuses (`check_violation`) a project with no client business
("Only a business client delegates its tickets…"), a closed project, a row of another project, the
caller's own row, and a grant to anything but a `freelancer` person seat holding `admin` / `manager`.
Locks the participant row; idempotent (`changed: false`). Writes `security.audit_logs`
(`project.ticket_manager_changed`, `{project_id, member_user_id, can_manage_tickets}`) and
`project_activity` (`ticket_manager_changed`) in the same transaction. Returns
`{participant_id, can_manage_tickets, changed}`. What the grant reaches is
`fn_ticket_immutability_guard`'s rule. Refuses a NULL `auth.uid()` first; `EXECUTE`:
`authenticated`, `service_role`.

### `projects.fn_apply_invitation_decision(p_invitation_id uuid, p_accept boolean, p_actor uuid) → jsonb`

**The one implementation of an invitation's answer.** Locks the row; refuses anything not `pending`
(and marks a lapsed `expires_at` as `expired` before refusing); refuses an email-addressed row (those
are answered by their link: `answer_email_invitation` binds the row to its addressee first, #566). A **decline** stamps `declined_at`, logs `invitation_declined` and
notifies the inviter (`invitation.declined`). An **accept** stamps `accepted_at`, enrols the invitee
as a `project_participants` row (`role = 'assignee'` for a freelancer — the staffing RPC's own
vocabulary — else the invitation's role verbatim), takes the stage seat for a freelancer invited to a
stage (`stage_assignments`, `status = 'pending_funding'` while the project is a draft — publishing
promotes it — else `assigned`; refuses a person with no `org.freelancer_profiles` row). Taking a seat
holds the same per-candidate advisory lock as `assign_from_application` (`freelancer:{uid}`), so an
invitation and an application, or two invitations, accepted at once are serialised; a new seat on a
stage whose window overlaps another live assignment (`fn_assignee_slot_conflict`) is refused
`exclusion_violation`. It then moves an
`open` stage to `assigned` on a live project, logs `invitation_accepted`, and notifies the inviter (`invitation.accepted`) with the
slug-addressed `/projects/{slug}/members`. A whole-project freelancer invitation (`project_stage_id` NULL) takes the
project's only stage when it has exactly one (a Task, a flat one-off) and no seat otherwise — a
freelancer is never seated on every stage (Decision #139). Returns `{id, status, participant_id, assignment_id}`.

**No client grant** (`EXECUTE` → `service_role` only). `p_actor` is who the decision is recorded AS;
the caller has already established who may make it. Two doors reach it: the invitee's wrapper below,
and — in DEVELOPMENT only — the fat service's `decideInvite`, through the service-role client, after
the row has been read back under the caller's RLS as its inviter. That is what lets the Dev Tools
Invites window force an answer that writes exactly the rows a real answer writes.

### `projects.respond_to_project_invitation(p_invitation_id uuid, p_accept boolean) → jsonb`

The invitee's own door: the row must be addressed to `auth.uid()` (`insufficient_privilege`
otherwise); an acceptance on a warned client's project is `PT428` until the invitee has acknowledged
its Client Trust Score (`reviews.fn_assert_client_trust_consent`, Decision #486 (C)); delegates to
`fn_apply_invitation_decision`. `EXECUTE`: `authenticated`, `service_role`.
Reached by
`POST /api/projects/invites/respond` — the conversation context panel's Accept request / Decline,
which answers every invitation of one request together (Decision #128).

### `projects.remove_project_member(p_project_id uuid, p_participant_id uuid, p_stage_id uuid DEFAULT NULL) → jsonb`

The client removes a hired freelancer from ONE stage (`p_stage_id`) or from the whole project
(`NULL`). Owner-only; refuses a non-freelancer participant (a business participant is the paying
side). Applies `PRODUCT_SPEC.md` §Freelancer Removal Mid-Ticket: every ticket the person holds within
the scope — `claimed`, `in_progress`, `in_review`, or `reported_hidden` (suspended by their workload
report, still theirs and still held — Decision #290) — goes through `projects.release_ticket_to_backlog`
(Decision #605: refunded to the client in full if its work had not started, ended under its own Fair
Exit at its floor if it had, then back to New; nothing pays the freelancer in full; a live dispute on
any of them refuses the removal `PD409`, and settling a business's money needs `hire`), their held `stage_assignments` in scope become
`released`, the accepted invitations the removal undoes gain `dismissed_at` (their acceptance kept as
history), and a whole-project removal deletes the `project_participants` row — which the
participant arms of `has_project_access` read with no status test, so deleting it is what withdraws
access. (The released assignments stopped granting access on their own on 2026-09-28; a
stage-scoped removal leaves the participant row, and with it project access.) Logs
`member_removed` / `member_unassigned`. Returns the counts it APPLIED (`claimed_tickets`,
`submitted_tickets`, `started_stages`), each ticket's outcome (`tickets`, the shape the preview reads)
and the totals (`refunded_cents`, `paid_cents`), so the confirmation the client saw can be read back
against what happened. Its authority is `fn_member_removal_target`'s. `EXECUTE`: `authenticated`,
`service_role`.

### `projects.preview_remove_project_member(p_project_id uuid, p_participant_id uuid, p_stage_id uuid DEFAULT NULL) → jsonb`

`00001130` (PM-WP4b, Decision #605). What the removal would do, read before the client confirms
(RemoveMemberDialog): `{participant_id, removed_from, tickets: [{slug, title, ticket_id, outcome,
status, floor_tier, basis, held_cents, refunded_cents, paid_cents, prepaid_cents, currency, …}],
refunded_cents, paid_cents, currency, contest_hours, blocked}`, each ticket's row being
`fn_ticket_exit_plan`'s; `blocked` when one is in a dispute. Same authority as the door
(`projects.fn_member_removal_target`, an internal `STABLE` check returning the person and the stages in
scope, with the door's refusals). `STABLE`, `SECURITY DEFINER`, `search_path = ''`; `EXECUTE`:
`authenticated` (`00002510`).

## Removal and deletion follow the work (`00001120`, PM-WP4b, Decision #605)

One plan for every way a ticket leaves its freelancer or the board (Decision #338, ruling P2 (a)), so a
removal, a deletion and a stage's archive cannot settle the same ticket two ways.

- **`projects.fn_ticket_exit_plan(p_ticket_id uuid) → jsonb`** (`STABLE`, internal): what leaving would
  do to the ticket's money, without moving anything. `outcome` is `dispute` (a live dispute), `settled`
  (completed or cancelled), `window_open` (a live Fair Exit window owns its money), `nothing_held`,
  `refund` (`backlog` · `todo` · `claimed`, or no stage: every held escrow back in full) or `fair_exit`
  (`in_progress` · `in_review` · `reported_hidden`: the ticket's own Fair Exit at its floor, from
  `fn_fair_exit_floor` and `fn_fair_exit_quote_for(stage, ticket, 0, false)`), with `held_cents`,
  `refunded_cents`, `paid_cents`, `prepaid_cents` (reserved later stages), `floor_tier`, `basis`,
  `currency` and `contest_hours`. Held and prepaid amounts are whole holds, the client's service fee
  included (Decision #764). The removal preview and every door read it.
- **`projects.fn_ticket_close_with_history(p_ticket uuid, p_then text) → jsonb`** (internal): locks the
  ticket, refuses an archived one (`55000`) or a live dispute (`PD409`), then applies the plan: a
  `fair_exit` ticket through `projects.fn_ticket_fair_exit_settle(ticket, 0, p_then)` (tier 0 raised to
  the floor; its 48-hour window, #594); a `refund` or `nothing_held` one through
  `finance.fn_refund_ticket_escrow` and `finance.fn_refund_ticket_reservations` (reason
  `ticket_archived` or `member_removed`); then `p_then`: `archive` → `projects.fn_archive_ticket`;
  `repool` → the assignee cleared (`trg_ticket_claim_before` sends it to New) and a `member_removed`
  history row. Returns the plan with what moved.
- **`projects.fn_archive_ticket(p_ticket uuid, p_actor uuid, p_changes jsonb DEFAULT '{}') → void`**
  (internal, idempotent): `cancelled` (a completed ticket stays `completed`), `hidden_until` cleared,
  `archived_at = now()`, one `archived` history row. Moves no money itself; entering `cancelled` gives
  back the later stages it prepaid (`fn_ticket_prepay_sync`). The one writer of `archived_at`.
- **`projects.ticket_deletability(p_project_id uuid) → TABLE (ticket_id uuid, deletable boolean)`**: one
  row per live ticket, `deletable = NOT fn_ticket_has_history(ticket)`, for a project the caller reviews
  (`can_review_project`), else no rows. The live board stamps `BoardCard.deletable` from it, and both
  menus read Delete or Archive from that flag. `plpgsql` (it calls a function defined in `00001130`),
  `STABLE`, `SECURITY DEFINER`, `search_path = ''`; `EXECUTE`: `authenticated`.
- **`projects.fn_payment_status_fundable(p_status public.payment_status) → boolean`** (`00001110`,
  `IMMUTABLE`): `unpaid`, `needs_funding`, `refunded` or `partially_released` (S13, ruling P2 (c)). Every
  funding door (`fn_stage_funding_need`, `fund_stage`'s lock set, `fn_ticket_stage_fundable`,
  `get_stage_finance`) and `fn_enforce_ticket_checkout_desc` ask it beside "no held escrow", so a
  re-pooled ticket is funded again whatever its payment history; only `escrow_funded` and `released` are
  not. `EXECUTE`: `authenticated`, `service_role` (an INVOKER trigger calls it).

`fn_ticket_immutability_guard` refuses (`42501`) any client statement that writes `archived_at` or
touches an archived ticket. `finance.fn_refund_ticket_escrow` now writes `payment_status = 'refunded'`
when it refunded something and nothing stays held (it used to write `unpaid`), as the lost-chargeback
branch of `finance.record_dispute_closed` does (S13). Probe `ticket_archive_and_removal.sql`.

## Applications (`00001130` §6b / §11, Decision #128)

The freelancer-led half of `PRODUCT_SPEC.md` §The Hiring Process ("The Inbound Request").

### `projects.apply_to_project(p_project text, p_stage text, p_role_id uuid DEFAULT NULL, p_message text DEFAULT NULL, p_team_id uuid DEFAULT NULL) → jsonb`

**Age gate:** a signed-in caller under 18 is refused `PM403` before anything else (`org.fn_assert_adult`, Decision #190).

`SECURITY DEFINER`, `EXECUTE`: `authenticated`, `service_role`. The caller applies to one stage (slug or id) of a
project (slug or id), naming a staffing role where the stage lists them — as themselves, or with
`p_team_id` on a TEAM's behalf (`applicant_type = 'team'`, the team as `applicant_profile_id`, so
acceptance seats the team; Decision #154(D)). Refuses, in the database's
own words: no caller (`insufficient_privilege`), a note over the hire-message limit (`22023`), an
unknown project (`no_data_found`), the owner's own project, a project that is not `active` and
`public`/`unlisted`, a warned client's project before the caller acknowledged its Client Trust Score
(`PT428`, `reviews.fn_assert_client_trust_consent`, Decision #486 (C)), a caller with no freelancer
profile (personal applications), a stage of another
project or one not taking applications, a role not open to applications (all `check_violation`), a
person (or team) already on the stage, and a second pending application for the same target from the
same applicant (`unique_violation`). A team application first passes
`projects.fn_assert_team_can_apply` (below: `bind_seat`, an `active` team, two active members,
payout-ready shareholders), then needs a project the team does not own (`check_violation`). The duplicate and already-on-stage checks are applicant-aware, so a lead may
hold one pending application as themselves and one for the team. Inserts the
`project_applications` row (`pending`) with its `project_application_targets` row, the cover note
masked while the project is protected, logs `application_submitted` on `project_activity` (with
`team_id`), and notifies the owner (`application.received`, titled with the team's name for a team,
deep-linked to the applicant's DM). The insert fires `trg_meter_application_allowance`, which spends
one `weekly_proposals` unit (and one buffer token) from the applicant's allowance. Returns
`{ id, projectId, projectSlug, ownerUserId, stageId, roleId, applicantType, teamId, status, message }`;
the fat service then posts the note through `comms.send_request_message` into the owner's Requests.
The app runs the allowance's pre-flight gate before calling it (`ProjectBackendService.apply`).

### `projects.withdraw_application(p_application_id uuid) → jsonb`

`00001130` §6c, `SECURITY DEFINER`; `EXECUTE`: `authenticated`, `service_role` (`00002510`). The
applicant takes a pending proposal back — the only way an application becomes
`withdrawn`. Locks the row, then refuses: no caller (`insufficient_privilege`), an unknown id
(`no_data_found`), a caller who neither filed it nor holds `bind_seat` on the applying team
(`insufficient_privilege`), anything not `pending` (`check_violation`). Sets `withdrawn`, which
`trg_refund_withdrawn_application` turns into a refund of one WEEKLY proposal unit in the same
transaction; the anti-burst buffer token is deliberately not returned (Decision #154(E)). Logs
`application_withdrawn` on `project_activity` and notifies the project owner
(`application.withdrawn`, titled with the team's name for a team, deep-linked to the conversation with
the applicant). Returns `{ id, status: 'withdrawn', refunded: 1 }`.

### `projects.list_my_applications(p_project text DEFAULT NULL, p_team uuid DEFAULT NULL) → jsonb`

`00001130` §6d, `SECURITY DEFINER`, `STABLE`; `EXECUTE`: `authenticated`, `service_role`. The
proposals the caller
has sent — every application they filed, plus those filed for a team they are an active member of —
newest first (at most 200), as a JSON array of `{ id, status, applicantType, teamId, teamName,
canWithdraw, projectSlug, projectTitle, stageSlug, stageName, roleTitle, createdAt }`. The rows are
scoped to the caller; the names are read with the definer's rights, so a project that has since gone
private still shows the title the caller applied to. `p_project` (slug or uuid) narrows to one
project — the listing page's "have I applied here?". `p_team` narrows to the applications filed for
that team, whoever filed them — the team console's Projects → Proposals view (Teams C5); it only
narrows the caller's rows, never widens them, and applies before the 200-row cap, so a member's own
proposals cannot push the team's out (`supabase/probes/team_proposals_filter.sql`). Backs
`GET /api/projects/applications/mine`.

### `projects.assign_from_application(p_application_id uuid) → jsonb`

**Age gate:** after the staffing-authority check, an applicant under 18 is refused `PM403`
(`org.fn_assert_adult`, Decision #190).

The managing side confirms an applicant's seat — whatever the application targeted (a stage, a role,
an open seat, or a stage through its invite link). Gated on **staffing authority** —
`projects.can_manage_project_members(project)` (Decision #145), else `insufficient_privilege`; an
unknown id is `no_data_found`; anything not `pending` is a
`check_violation` naming its status. A candidate already on the stage is `unique_violation`, one
booked on an overlapping stage (`fn_assignee_slot_conflict`) `exclusion_violation`; accepts of one
candidate are serialised by an advisory lock. A freelancer is also enrolled as a `project_participants`
row (`role = 'assignee'`). `SECURITY DEFINER`, `search_path = public, projects, comms, org, auth`;
`EXECUTE`: `authenticated`, `service_role` (`00002510`). Takes the seat as a `stage_assignments` row
(`assigned`), marks the application
`accepted`, and — for a seat — fills it and marks that seat's other pending applications `rejected`,
telling each (`application.declined`, payload `reason: 'seat_filled'`, deep-linked to their
conversation with the owner); moves an `open` stage to `assigned`, and notifies the applicant
(`application.accepted`, deep-linked to `/projects/{slug}`). The client lands on funding next — the
seat is real once its escrow is.

**Seat concurrency.** Locks are taken seat row → application row → candidate advisory lock, so every
accept of one seat queues on the seat row before it holds an application row (no deadlock against the
winner's auto-reject). The seat moves `open → filled` only `WHERE status = 'open'`, with a row-count
check. A seat already filled — including the loser of a two-candidate race, whose application the
winner auto-rejected — is refused `unique_violation` with DETAIL `reason=seat_filled` ("This seat has
already been filled."), which the fat service returns as a 409; a `closed` seat is `check_violation`.
Pinned by `supabase/probes/seat_fill_concurrency.sql`.

### `projects.reject_application(p_application_id uuid) → jsonb`

`00001130` §7b, `SECURITY DEFINER`; `EXECUTE`: `authenticated`, `service_role` (`00002510`). The
managing side declines an applicant — the Members tab's Requests section. Locks the
application row first (so a concurrent accept and decline cannot both land), then refuses: an unknown
id (`no_data_found`), a caller without staffing authority (`can_manage_project_members`,
`insufficient_privilege`), anything not
`pending` (`check_violation`, naming its status). Marks the application `rejected` — the same status a
filled seat gives its other applicants, so "declined" and "not selected" are one state to the
applicant — logs `application_rejected` on `project_activity`, and notifies the applicant
(`application.declined`, deep-linked to their conversation with the owner). Nothing else moves: no
assignment existed, so nothing is released. Returns `fn_serialize_application`.

## Invitation records & stage invite links (`00001135` §3–§4, Decision #145)

### `projects.act_on_invitation(p_invitation_id uuid, p_action text) → jsonb`

The managing side's two acts on an invitation record: `cancel` (`pending → revoked`, no cooldown) and
`dismiss` (`dismissed_at` on a non-pending record, idempotent). Locks the row; a record the caller
cannot manage (`can_manage_project_members`) is `no_data_found` like an unknown id, so a stranger
learns nothing; the wrong act for the status is `check_violation`; an unknown action `22023`. Records
`project.invitation_revoked` / `project.invitation_dismissed` on `security.audit_logs`. A door rather
than a direct UPDATE because a delegate holding UPDATE on the row could rewrite its role or token.
`SECURITY DEFINER`; `EXECUTE`: `authenticated`, `service_role`. Returns `{id, action, changed}`.

### `projects.fn_invite_link_state(p_link projects.stage_invite_links, p_actor uuid) → text`

The ONE rule for what a stage invite link means to a person, read by both doors below:
`revoked` (not active) · `closed` (project archived/cancelled/completed, or stage
approved/paid/cancelled) · `manager` (owner, or a participant admin/manager) · `member` (a live
freelancer assignment on the stage) · `invited` (an open identity-addressed invitation to the stage)
· `requested` (a pending application targeting the stage) · `no_profile` (no
`org.freelancer_profiles` row) · `open`. `STABLE`, `SECURITY DEFINER`; **`EXECUTE`: owner only**
(no client role and no `service_role`; reached from the two doors below as their owner).

### `projects.get_stage_invite_link(p_stage_id uuid, p_rotate boolean DEFAULT false) → jsonb`

The stage's active link, minted on first use (18 random bytes as unpadded base64url); `p_rotate`
revokes the active row (`revoked_at`, `revoked_by`) and mints a replacement in the same transaction.
Staffing authority, else `insufficient_privilege`; a closed project or finished stage is
`check_violation`. A concurrent first mint that loses `uq_stage_invite_links_active` re-reads the
winner. Records `project.invite_link_created` / `project.invite_link_revoked` on
`security.audit_logs`. Returns `{id, token, stageId, createdAt}`. `EXECUTE`: `authenticated`,
`service_role`.

### `projects.revoke_stage_invite_link(p_stage_id uuid) → boolean`

Turns the stage's active link off; `true` when one was active, `false` when there was nothing to
revoke (not an error). Staffing authority. Audited as above. `EXECUTE`: `authenticated`,
`service_role`.

### `projects.resolve_invite_link(p_token text) → jsonb`

The landing page's read: `{state, projectSlug, projectTitle, stageSlug, stageName, sharedByName,
sharedByHandle}` for the signed-in caller (`fn_invite_link_state`); an unknown token answers
`{"state":"invalid"}` only. Refuses a NULL `auth.uid()` (`42501`). `STABLE`, `SECURITY DEFINER`;
`EXECUTE`: `authenticated`, `service_role`.

### `projects.redeem_invite_link(p_token text, p_message text DEFAULT NULL) → jsonb`

The holder asks to join (after the Informed Consent on a warned client's project, `PT428` until then,
Decision #486 (C)): a `pending` `project_applications` row with `invite_link_id`, a `stage`
target, `application_submitted` on `project_activity` (payload carries `invite_link_id`), and
`application.received` to the owner — the same request `apply_to_project` files, answered by
`assign_from_application` / `reject_application`. Unlike `apply_to_project` it does not require a
public listing or an open hire trigger: the link is the managers' own invitation to ask. An advisory
lock per (stage, caller) makes a double press one request. Every state but `open` is refused with
its sentence and `DETAIL = 'state=<state>'` (`unique_violation` for manager/member/invited/requested,
`check_violation` otherwise); an unknown token is `no_data_found`; the note is masked during the
protected phase and capped at 4,000 characters. Seats nobody. `EXECUTE`: `authenticated`,
`service_role`.

### `projects.get_engagement_context(p_counterpart uuid) → jsonb`

`SECURITY DEFINER`, `EXECUTE`: `authenticated`, `service_role`. The conversation context panel's one
read: between
the caller and one counterpart, every invitation (bar revoked ones) and application (bar withdrawn
ones) in either direction, ten each, newest first, with the project's title, slug and visibility, the stage, role, offer and status, the
intro or cover note, the brief, the target's intake answers and the assignment state; the milestones
of the projects involved; and the counterpart's Standing (`org.fn_standing_level`) when they sell.
It reads ONLY rows the caller is a party to — the inviter or invitee, the applicant or the owner.

### `projects.fn_engaged_projects(p_user_id uuid) → TABLE (project_id uuid)`

`00001100`. Every project a user is engaged in — owner, participant, an active member (or the owner)
of the client business through `project_participants` or `projects.client_business_id` (SEC L4 (a)),
live assignee or team member, pending/accepted invitee or applicant. Read by the DM contact filter
(`comms.fn_dm_protected_project`, and through it `comms.fn_dm_is_protected`), the marketplace
window's early close and the cooling-off pairing (T&S P2b). **`EXECUTE`: owner only** — no client
role and no `service_role`.

### `projects.tg_mask_invitation_message()` — trigger

`00001135`, SEC L6. `trg_project_invitations_mask_message` (`00001820`), `BEFORE INSERT OR UPDATE OF
message, answers ON projects.project_invitations`, `SECURITY DEFINER`, `search_path = ''`. Masks the
note, and every string of the answers the inviter wrote to the invitee's intake, as the project's
surfaces are (`comms.fn_surface_mask_scope`: every category while
`projects.is_protected_phase(project_id)`, the financial ones in every other phase; PRD-D21, Decision
#750). `invite_to_project` already masked
the intro, but the "Owner manages invitations" `FOR ALL` policy let the owner write the row directly
and skip that door; this is the floor every path meets. Masking a masked note changes nothing, so
the door's pass and this one compose.

🚨 **`projects.release_ticket_to_backlog(uuid)` had the default `PUBLIC` EXECUTE and no caller check
of its own** — any signed-in caller who knew a ticket id could release its escrow and un-claim it (the
`reorder_stages` class, Decision #84). It had no application caller. `EXECUTE`: owner only
(`00002510`; no client role and no `service_role`); `remove_project_member` still reaches it because a
DEFINER function executes as its owner.

## Open seats & staffing (`00001130` §5–§8, `00001140` §7)

The posted-seat half of staffing (US-006), its serializers, and the proposal-allowance meter. All
`SECURITY DEFINER`; none has a client grant — `EXECUTE` is `service_role` only, or moot for the
triggers.

### `projects.create_stage_open_seat(p_stage_id uuid, p_description text, p_budget_min_cents bigint DEFAULT NULL, p_budget_max_cents bigint DEFAULT NULL, p_require_proposals boolean DEFAULT true, p_skill_ids uuid[] DEFAULT '{}') → jsonb`

`00001130` §5. Inserts a `stage_open_seats` row (`description_of_need` defaults to `Open seat`) and a
`stage_open_seat_skills` row per skill id that exists in `org.skills`; returns `fn_serialize_seat`.
`search_path = public, projects, org, auth`. Unknown stage → `no_data_found`; guard
`can_review_project(stage's project)` → `insufficient_privilege`; min > max budget →
`check_violation`. It is the only writer of `stage_open_seat_skills`, which has no client write policy.
`EXECUTE`: `service_role` only — no client grant.

### `projects.fn_assert_team_can_apply(p_team_id uuid) → void`

`00001130` §5b, `SECURITY DEFINER`, `STABLE`, `search_path = ''`; no `EXECUTE` for any role
(`00002510` — a step of the two apply doors, never a door). The one team gate `apply_to_seat` and
`apply_to_project` run (Decision #228 (E)). Refuses, in this order: the caller does not hold
`bind_seat` (`org.is_team_lead`) → `insufficient_privilege` "Only a team member who can commit the
team to work may apply on its behalf."; the team is not `active` (draft or archived) →
`check_violation` `team_not_active: only a published team can apply — publish it in Settings`; fewer
than two `active` `org.team_members` → `check_violation` "Teams must have at least 2 members before
applying to client projects."; a shareholder not payout-ready → `PK403 payout_not_ready`
(`finance.fn_assert_payout_ready('team', …)`, Decision #196). `finance.get_proposal_allowance`
reports the same facts (`can_bind_seat`, `team_status`, `team_member_count`) so the app refuses first;
`ProjectBackendService` maps a `team_not_active:` refusal onto the pre-flight's `422`
(`errors.allowance`, `details.blockReason`). Pinned by `supabase/probes/team_apply_gates.sql`.

### `projects.apply_to_seat(p_seat_id uuid, p_applicant_type text, p_applicant_profile_id uuid, p_message text DEFAULT NULL) → jsonb`

**Blocks (Decision #749):** a caller in a block with the seat's project owner or client is refused
`PB403` (`apply`). `apply_to_project` refuses the same way, after its own-project check.

`00001130` §6. Files a `pending` `project_applications` row (`applicant_user_id = auth.uid()`) with a
`seat` target; returns `fn_serialize_application`. `search_path = public, projects, org, auth`.
Refusals, in order: `auth.uid() IS NULL` → `insufficient_privilege`; type not `freelancer` / `team` →
`check_violation`; unknown seat → `no_data_found`; seat not `open` → `check_violation`; a team
application that fails `projects.fn_assert_team_can_apply(p_applicant_profile_id)` (below — the same
gate as `apply_to_project`, so a draft, archived or one-member team is refused here too, per
Decision #228 (E)), or a freelancer application whose `p_applicant_profile_id <> auth.uid()` →
`insufficient_privilege` (a freelancer then needs to be payout-ready, `PK403`); a duplicate pending
application → `unique_violation`. Unlike `apply_to_project` it does **not** check that the
project is `active` and discoverable, that the caller is not its owner, or that they have a freelancer
profile, and it neither masks the note in the protected phase nor notifies the owner. Fires
`trg_meter_application_allowance`. `EXECUTE`: `service_role` only — no client grant.

### `projects.fn_serialize_seat(p_seat_id uuid) → jsonb`

`00001130` §8. A seat's description, budget range, `requireProposals`, status, filled assignment,
required skills and pending-application count. `LANGUAGE sql`, `STABLE`, `search_path = public,
projects, org`; `EXECUTE`: `service_role` only — no client grant. **No caller check** — moot for
clients, because no client role holds `EXECUTE`; it reads any seat by id, bypassing _View seats public
or own_.

### `projects.fn_serialize_application(p_application_id uuid) → jsonb`

`00001130` §8. An application's project, seat, applicant type / profile / user / display name,
`message` and status — the return shape of `apply_to_seat`, `assign_from_application` and
`reject_application`. `LANGUAGE sql`, `STABLE`, `search_path = public, projects, org`; `EXECUTE`:
`service_role` only — no client grant. **No caller check** — moot for clients, because no client role
holds `EXECUTE`; a caller holding an application id reads the applicant and their cover note,
bypassing _View own or owned applications_.

### `projects.get_stage_staffing(p_project_id uuid, p_stage_id uuid) → jsonb`

`00001130` §8. `{seats: [seat + applications[]], assignments: [...]}` for one stage. `STABLE`,
`search_path = public, projects, org, auth`; `EXECUTE`: `service_role` only — no client grant. Guard:
`has_project_access(p_project_id)` → `insufficient_privilege`. ⚠️ It never checks that `p_stage_id`
belongs to `p_project_id` — moot for clients, because no client role holds `EXECUTE`; a caller with
access to any one project can read another project's seats, applicants (with cover notes) and
assignments by pairing their own project id with a foreign stage id. `get_stage_submissions` and
`get_stage_finance` both make that check.

### `projects.fn_meter_application_allowance() → trigger`

`trg_meter_application_allowance` — `AFTER INSERT ON projects.project_applications`, bound in
`00001820`. Spends one `weekly_proposals` unit (`finance.fn_consume_allowance`) from the applicant —
the team when `applicant_type = 'team'`, else the user. When the allowance is exhausted it emits
`entitlement.denied` and refuses with `check_violation` **only** when
`security.platform_params.proposal_allowance_enforced` is true. `search_path = projects, finance,
security, analytics, public`; `EXECUTE` moot (a trigger).

### `projects.fn_refund_withdrawn_application() → trigger`

`trg_refund_withdrawn_application` — `AFTER UPDATE OF status ON projects.project_applications`, bound
in `00001820`. On the transition into `withdrawn`, returns the unit (`finance.fn_refund_allowance`).
`search_path = projects, finance, public`; `EXECUTE` moot (a trigger).

## Personal projects and under-18 accounts (`00001130`, Decisions #192, #208)

Any account may choose a personal project: `projects.create_project` reads `payload.is_personal`
(default `false`), and the guard below forces it for a minor whatever is sent. `projects.reserve_seat`
asserts an adult (`PM403`) before holding a session seat.

A restricted (13–17) account creates projects only as **personal** management tools — one person, no
money, never listed — and never joins anybody else's. Every rule is a table trigger (bound in
`00001820`), because the app writes these tables directly under RLS and an owner holds `FOR ALL`
policies on most of them. All are `SECURITY DEFINER`, `search_path = ''`, and granted to no client.

| Function | Bound as | Rule |
| :------- | :------- | :--- |
| `projects.fn_is_personal_project(p_project uuid) → boolean` | — | `projects.is_personal` for the id, `false` for none. |
| `projects.trg_projects_personal_guard()` | `trg_projects_personal_guard` BEFORE INSERT OR UPDATE on `projects.projects` | On insert, `is_personal := is_personal OR org.fn_is_minor(owner_user_id)`; afterwards it cannot change (`PM403`), and a non-personal project cannot be handed to a minor (`PM403`). A personal project refuses a client business, owning team or enterprise (`PM403`) and is coerced to `visibility` = `publish_visibility` = `invite_only`, `session_kind = 'none'`, no budget, no auto-fund, no deadline bonuses. |
| `projects.trg_stages_personal_money_guard()` | BEFORE INSERT OR UPDATE on `project_stages` | On a personal project: `unit_price_cents` and `extra_revision_price_cents` are `NULL`, `hire_trigger_active` is false. |
| `projects.trg_tickets_personal_guard()` | BEFORE INSERT OR UPDATE on `tickets` | On a personal project: `unit_price_cents` is `NULL`, and only the owner may be `current_assignee_id` (`PM403`). |
| `projects.trg_personal_project_closed()` | BEFORE INSERT on `project_participants`, `stage_assignments`, `stage_open_seats`, `stage_staffing_roles`, `stage_budget_rules`, `maintenance_contracts`, `stage_invite_links`, `project_applications`, `project_invitations`, `cohorts` | Refuses any row on a personal project (`PM403`) — nobody joins it and nothing is sold on it. Resolves the project from `project_id` or `project_stage_id`. |
| `projects.trg_project_joiner_adult(column)` | BEFORE INSERT on `project_applications` (`applicant_user_id`), `project_participants` (`profile_id`), `stage_assignments` (`freelancer_profile_id`); BEFORE INSERT OR UPDATE OF `target_user_id` on `project_invitations` | Refuses a row that would seat a minor in a project (`PM403`) — every join path (apply, apply to a seat, an invite link, an invitation and its acceptance, an assignment) and a direct table write alike. |

Work on a personal project moves without money: `projects.fn_ticket_escrow_sync` and
`fn_ticket_delete_protocol` (`00001110`) return at once for it, so entering `claimed` /
`in_progress` / `in_review` needs no held escrow and completing or deleting releases nothing, and
`fn_assign_ticket_core` skips its `org.fn_assert_adult` check there (only the owner can hold the
ticket anyway). The reads stamp it for the workspace: `ProjectDetail.personal`,
`ProjectSetup.personal` (the form drops Budget, Roles and Terms & visibility, and the ladder its
pricing, roles, rules and publish rungs), `ProjectWorkspace.personal` and `BoardCard.personal`
(`funding` is `null`, no Finances tab). Probe: `supabase/probes/personal_projects.sql`.

## Sessions — no-show claims (`00001155` §9 / §13, Decision #212)

| Function | Door | What it does |
| :-- | :-- | :-- |
| `projects.fn_session_presence(event) → jsonb` | internal | The 15-minute rule, and what the sweep and the dispute audit turn on: `pending` · `untracked` · `successful` · `provider_no_show` · `attendee_no_show`. A `join_click` in the window plus a stamped read of the provider's record is a no-show with no record of the attendee in the room, so a knock or a lobby costs them nothing (Decision #383, ruling R5). In any room that does not register people, so the host decides who enters, a host in the room, nobody seated in the window and a `join_click` in it reads `untracked`: held and asked about, never released as an attendee no-show (Decision #392). Probe: `supabase/probes/paid_rooms.sql`. |
| `projects.fn_seated_on(event, user) → boolean` | internal | Whether a person holds a seat on THIS sitting: an uncancelled membership, or a cancelled block's sitting whose escrow is still held for them (audit S-09). The claim, join-link and presence predicates ask this. |
| `projects.set_sitting_link(event, url) → void` | `authenticated` (the sitting's host) | A link the host adds to a sitting with no room (Decision #383, rulings R2 and R7). The room becomes `custom`, and nothing reports from it, so the sitting reads `untracked` and its payout holds for review. |
| `projects.answer_session_review(event, happened) → jsonb` | `authenticated` (the attendee with money held on it) | Decision #383, ruling R6. On a completed sitting reading `untracked`: a yes writes a `confirmed` attendance row, which the sweep releases on, so the door moves no money; a no is `claim_session_no_show`. A host's own word is not evidence. |
| `projects.claim_session_no_show(event, reason) → jsonb` | `authenticated` (a seated attendee) | Once the sitting has started, opens a `finance.disputes` row on the escrow that pays for THIS sitting (its own per-sitting escrow, else the seat's whole-cohort escrow) naming `session_event_id`, tells the owner (`dispute.opened`) and runs `finance.fn_advance_dispute` — after the sitting has ended the attendance audit rules at once. Idempotent: a live claim on the escrow, or a settled one on the same sitting, is returned; `uq_disputes_escrow_live` makes racing claims one. Returns `{dispute_id, escrow_id, status}`. The lifecycle and its doors are `database/finance/Functions.md` § Platform disputes. |
| `projects.get_session_workspace(project) → jsonb` (reschedule key) | `authenticated` | `reschedule` describes the next sitting's open round: `mode`, `status`, `opened_by_host`, `votes` cast and `voters`. `voters` counts what `eligibleVoterCount` counts: every live seat with an account except the host's, optional seats included (Decision #343, ruling C6 D5; pinned by `coordination.contract.test.ts`). |
| `projects.get_session_workspace(project) → jsonb` (cancel, terms, sittings) | `authenticated` | `membership` is the caller's active seat whose sitting comes next (a buyer with several bookings of one listing sees the soonest; then the latest joined); `join` is `session_join_link`, where a seat claimed through a seat link is funded by its sharer's escrow while it is active (Decision #522); `membership.cancel` is `fn_cancel_preview` for the caller's own seat (what its Cancel states before the press, audit S-22); `terms` adds `late_booking_grace_minutes` and `pending_release_days` beside the other session windows; `sittings` (each with its `cohort_id`) feeds the provider's Sessions list; the service fee is `membership.escrow.client_fee_minor` on the caller's seat and `seat_client_fee_minor` beside `seat_price_minor` (Decision #764). Zod `SessionWorkspaceSchema` (`membership.cancel`, `terms`, `sittings`). |
| `projects.get_session_workspace(project) → jsonb` (seat price) | `authenticated` | `seat_price_minor` is one seat's price as `finance.place_wallet_order` charges it: the listing's price per session; per hour (SC10, Decision #642), its `session_count` sittings at their own lengths, each rounded down, summed (`fn_sittings_price`); `null` for a per-hour listing that states no `session_minutes`. The workspace multiplies it by a held seat's seats for the figure still to fund. |
| `projects.get_session_workspace(project) → jsonb` (dispute keys) | `authenticated` | `membership.escrow.claim_open` reads `finance.fn_escrow_has_open_dispute`; `disputes` lists the claims the caller is party to (their own; every claim on the engagement for the host) — `id`, `status`, `session_event_id`, `respond_by`, `opened_at`, `resolved_at`, `mine`; `claimable_sitting_id` is the latest started sitting an attendee may report now (its escrow held, no claim on it) — exactly what the claim would accept. |

## Sessions — 1-1 settlement (`00001155`, Decision #211)

A 1-1 session is a cohort of ONE seat, so it reuses the cohort machinery; its one difference is that
it holds **one escrow per sitting** (`finance.escrows.session_event_id`). Probe:
`supabase/probes/session_settlement.sql`. **The service fee (Decision #764):** every seat, sitting and
paid call holds the client's service fee beside its price, each charged and capped on its own
(`projects.fn_sittings_client_fee(rate, unit, minutes, plan, count, currency)` sums a block's, for the
order and the booking card); one priced under the smallest stage price is refused (`PC409
below_minimum`). A session pays itself out on a timer, so its payout always clears in the platform's 7
days.

| Function | Door | What it does |
| :-- | :-- | :-- |
| `projects.fn_session_intake_answers(blueprint uuid, answers jsonb) → jsonb` | Internal — only `finance.place_wallet_order` (a seat, session or block line's `metadata.answers`). REVOKEd from every role. | The buyer's answers to the listing's own intake as the order line keeps them (Decision #453): `NULL` → `{}`; not an object or over 32 KB → `22023`; otherwise only the keys the listing's `intake_fields[].id` declares — the rule `marketplace.instantiate_service_blueprint` holds a pipeline request's answers to. Required questions are the fat service's (`intakeRefusal`), run before the basket line is written. Probe `supabase/probes/session_intake_order_line.sql`. |
| `projects.fn_book_session_slot(blueprint, buyer, payer_type, payer_id, unit_amount, sittings, currency, starts_at, order_line_id, later_starts timestamptz[]) → jsonb` | Internal — only `finance.place_wallet_order` (a `service_session` line, `sittings = 1`; a `set_session` line, `sittings = session_count`, `later_starts` from the line's `metadata.laterStarts`). REVOKEd from every role. | Asserts the buyer is an adult (`org.fn_assert_adult`, `PM403`) and that the provider can be paid — the listing's owner, a team listing every shareholder (`finance.fn_assert_seller_payout_ready`: `PK403` `payout_not_ready:`, HINT `seller`, DETAIL empty; Decision #337, ruling M4, the backstop to the publish gate for a provider whose readiness lapsed), refuses more chosen times than the block holds (`22023`) and chosen times that overlap or run backwards (`PC409`, Decision #411), finds or makes the listing's session engagement (`fn_session_engagement_for`), re-tests the first slot and every chosen later one against the provider's schedule under a row lock — inside their working hours (`scheduling.fn_band_covers` with the blueprint: the listing's compiled availability preset, else the weekly bands, Decision #217) and free on `scheduling.fn_slot_is_free` (events, requested or confirmed discovery calls, blackouts, with the schedule's buffers — the slot grid's own rule; before 2026-10-30 calls were not tested, audit S-06), each else `PS409` — seats the buyer on a one-seat `active` cohort, writes the sittings (the first at the picked time, then each chosen later time, and every sitting left for later a week after the one before — all confirmed except those pencilled in; each titled from the listing's `session_plan` when the seller named it, and each running its own length, `projects.fn_sitting_minutes`, SC10), holds one escrow per sitting from the paying wallet at that sitting's own price (`projects.fn_sitting_price` on `unit_amount`, the listing's price per sitting or, `pricing_unit = 'per_hour'`, its hourly rate; a sitting that prices to zero is `PS501`), mirrors each sitting onto the provider's calendar (`scheduling.events.source_session_event_id`, host + client on the roster), and on a block opens a round-0 `counterparty` / `collecting` reschedule round on every provisional (pencilled-in) sitting, due `set_session_schedule_hours` (72) after payment and never later than `session_cancel_notice_hours` before it. Notifies `session.booked` and, on a block, `session.scheduling_requested` to both. Refusals roll the order back: `22023` · `PU422` · `PF402` · `PC409` (time passed / listing gone) · `PM403` (a minor buyer) · `PS409` (outside the provider's hours, or taken). |
| `projects.fn_sitting_price(rate bigint, unit text, minutes integer) → bigint` | Internal (`fn_book_session_slot`, via `fn_sittings_price` `finance.place_wallet_order`); IMMUTABLE, no client grant | One sitting's price (SC10, Decision #642): `per_hour` ⌊rate × minutes ÷ 60⌋, floored per sitting; else the rate. Mirrored exactly by `sittingPriceMinor` (`@projective/types/catalogue`). |
| `projects.fn_sitting_minutes(plan jsonb, index integer, default integer) → integer` | Internal; IMMUTABLE | Sitting `index`'s length (0-based): its `session_plan` entry's `durationMinutes`, else `default` (the listing's `session_minutes`). `sittingMinutes` mirrors it. |
| `projects.fn_sittings_price(rate, unit, minutes, plan, count) → bigint` | Internal (`finance.place_wallet_order`: a per-hour 1-1, block or seat line; `get_session_workspace`'s seat price); IMMUTABLE | The listing's first `count` sittings at their own prices, summed. Per session it is `rate × count`, the figure checkout always charged. A sitting with no length (a per-hour listing that states no `session_minutes`) prices to NULL and drops out of the sum, so every caller refuses (`PS501`) or nulls that case first (Decision #642). |
| `projects.fn_session_engagement_for(blueprint, kind DEFAULT 'normal') → (o_project_id, o_stage_id)` | Internal | ONE engagement per listing and kind (`format = 'session'`, `session_kind` = `normal` for a 1-1, made on its first booking, or `group`, made by the first `open_cohort`; `unlisted`, `active`, one "Sessions" stage), under an advisory lock keyed to the listing that its caller then holds. `22023` for any other kind. |
| `projects.fn_session_host_schedule(project) → uuid` | Internal | The team's schedule for a team-owned engagement, else the owner's (freelancer first); `NULL` when none is published. |
| `projects.fn_settle_membership_state(membership, now)` | Internal (also called by the dispute settlement) | Ends an `active` seat once nothing is left held on it: `completed` if any of its escrows was released, else `cancelled`. |
| `projects.fn_cancel_terms(membership, sitting, held_at, by_host, now = now()) → text` | Internal (`cancel_cohort_membership`, `fn_cancel_preview`) | What cancelling ONE escrow of a seat now would do (Decision #343, ruling C2 (b)): `started` (a 1-1 sitting under way — not cancellable) · `provider` (the provider cancels) · `notice` (more than `session_cancel_notice_hours` before the start, or no sitting yet) · `grace` (held inside the notice and cancelled within `session_late_booking_grace_minutes` (60) of the hold, before the start) · `provider_moved` (a host-proposed move of the sitting — of any of the cohort's, for a seat before its first sitting — decided inside the money window, still standing, its new start ahead, that this attendee neither voted for nor confirmed: `event_reschedules.decided_at` / `decided_by_user_id`) · `dissent_exit` (a group seat whose cohort has started, with such a carried move still ahead whenever it was decided: `cancel_cohort_membership` splits the escrow by `finance.fn_split_seat_escrow` at `fn_dissent_exit_bp`, refunding the sittings not yet held, Decision #344 (f), Option A) · `forfeit`. `sitting` is the escrow's own sitting (1-1) or `NULL` (a group seat, judged against the cohort's first sitting). Probe `session_windows.sql`. |
| `projects.fn_dissent_exit_bp(cohort, now = now()) → integer` | Internal (`cancel_cohort_membership`) | The provider's share of a started cohort's seat on the dissent exit: the cohort's sittings already started over all of them (`scheduled` · `completed`), in basis points, floored and kept in 1..9999 for `fn_split_seat_escrow`. |
| `projects.fn_cancel_preview(membership, by_host, now = now()) → jsonb` | Internal (`get_session_workspace`) | `{terms, grace_ends_at}` for a whole active seat, from `fn_cancel_terms` over its held escrows: `refund` · `grace` · `provider_moved` · `dissent_exit` · `forfeit` · `partial` · `nothing` (every sitting started) · `returned` (a seat claimed through a seat link, at any time: nothing was paid, and giving it up hands it back to the member who shared it, Decision #522 (e)). Any other seat with no held escrow is judged from its `joined_at`. Zod `SeatCancelPreviewSchema`. |
| `projects.cancel_cohort_membership(membership) → jsonb` | `authenticated` (attendee or host) | PRODUCT_SPEC §Session-Based C. Each held escrow goes by `fn_cancel_terms`: a cohort seat's one escrow against the cohort's first sitting; a 1-1 seat's escrows **per sitting** against each one's own start — host cancel refunds every sitting not yet started, the client's refunds those more than the notice away, those inside it within the late-booking grace, and those a provider's move inside the money window left them, and forfeits the rest. A forfeit of an escrow with an open dispute is refused (`PD409 dispute_open`, `finance.fn_assert_no_open_dispute`, audits/finance.md L9): the ruling settles it. A started sitting is left to settle. Cancelled sittings become `cancelled_by_freelancer` / `cancelled_by_client`, leave the calendar, have their open round withdrawn; the one-seat cohort is cancelled. A claimed seat (a seat link) is `returned`: no money moves, and `tg_cohort_sponsored_seats` gives the seat back to its sharer (Decision #522 (e)). Returns `{outcome: refunded \| forfeited \| partial \| returned, amount_minor, refunded_minor, forfeited_minor, currency}`; `PS409` when every sitting has started. |
| `finance.auto_release_session_escrow(now) → jsonb` | pg_cron (`auto-release-session-escrow`), `service_role` | Holds a sitting with no evidence instead of releasing it (ruling C5 (a)): it asks the attendee once when the review window ends (`session.review_requested`, `review_asked_at`), and after `session_review_hold_days` of silence opens a case with that attendee as nominal claimant. Completes ended sittings; refunds the escrow behind any tracked sitting with a provider no-show, at any age; releases each escrow with no open dispute (`finance.fn_escrow_has_open_dispute`) `session_payout_hours` after its sitting — a 1-1 sitting's own end, a cohort seat's last sitting. Last, completes each cohort whose run is over (`fn_complete_cohorts`, below). Returns what it moved, `completed_cohorts` among the counts. |
| `projects.fn_complete_cohorts(now = now()) → integer` | Internal (the sweep's last step); `service_role` only | A cohort's run is over (MK-58, Decision #752; closes #498 flag (a)): `enrolling` / `active → completed` once at least one of its sittings was **held** (`completed`, ended by `now`) and none is still `scheduled`. A sitting in progress is still `scheduled`, and so is one a reschedule **moved**, so the cohort waits for its new end. A **cancelled** sitting counts for neither side; a cohort whose every sitting was cancelled is cancelled by the door that cancelled them. A **held** escrow or an open **dispute** holds nothing back: they settle the seat, not the run, and a disputed seat stays `active` until its case resolves. Idempotent: only an `enrolling` or `active` cohort changes, and none reopens. Returns how many it completed. Probe: `supabase/probes/cohort_complete.sql`. |
| `projects.fn_lapse_session_handshakes(now) → jsonb` | pg_cron (`session-scheduling-handshakes`), `service_role` | Reminds a provider once (`session.scheduling_reminder`) 24h before their booking's earliest open deadline, then lapses each open `counterparty` round on a scheduled sitting past `resolves_at` through `scheduling.close_reschedule_round` — the pencilled-in time stands — and tells both people (`session.scheduling_lapsed`). Returns `{reminded, lapsed}`. |
| `projects.trg_sitting_follows_calendar()` | AFTER UPDATE OF `starts_at`, `ends_at` on `scheduling.events` (`00001860`) | A sitting's calendar mirror that moved (a round carried) moves the `scheduled` sitting with it — the join window, presence rule and payout clock read the sitting. |
| `projects.trg_session_handshake_closed()` | AFTER UPDATE OF `status` on `scheduling.event_reschedules`, entering `resolved` / `lapsed` | Confirms a provisional (`tentative`) sitting mirror and the client's pending RSVP on it. |

## Sessions — group sittings (`00001155` §4c, audit D0 / S-05)

No client role writes `projects.session_events`, `cohorts` or `cohort_memberships` (`00002520`): the
payout sweep releases a held escrow on a sitting's `status` and `end_time`, so a writable sitting was
a way to be paid for one that never happened (S-01). These two definers are the provider's only way to
add or rename a sitting. Neither touches a sitting's status, rooms or money. Probe:
`supabase/probes/group_sitting_doors.sql`.

**A group sitting moves by its cohort's vote.** Its calendar mirror is seated with the provider
(`host`) and every seat-holder (`participant`, `accepted`), kept by `fn_sync_sitting_mirrors` through
`trg_cohort_seat_mirrors`, so each of them sees it on their calendar and holds a ballot. A cohort seat
is refunded or forfeited against the cohort's FIRST sitting (`cancel_cohort_membership`). Ruling D2
decides every money-bearing vote at least `session_cancel_notice_hours` before both times
(`scheduling.fn_vote_deadline`), which protects a seat that can still be cancelled; once a cohort has
held its first sitting, a seat-holder who did not back a carried host-proposed move takes the dissent
exit (`fn_cancel_terms` `dissent_exit`, Decision #344 (f), Option A). A 1-1 sitting is agreed 1-on-1
(`counterparty`), since its one client is the only person a move affects: `trg_sitting_round_guard`
refuses a vote on one, for the service role too. A paid consultation's sitting is a 1-1 the same way.

| Function | Door | What it does |
| :-- | :-- | :-- |
| `projects.schedule_sitting(cohort uuid, title text, starts_at timestamptz, ends_at timestamptz) → jsonb` | `authenticated` (the cohort's host, `fn_is_session_host`) | Adds a sitting to a **group** cohort (`session_kind = 'group'`), under the cohort's row lock and then the provider's schedule lock. Writes the sitting and its mirror on the provider's calendar (`fn_session_host_schedule`; `kind = 'session'`, `confirmed`, `project_id` = the engagement, `capacity` = `max_seats`, `attendee_count` = paid seats, seated with the provider and the cohort's seat-holders), so it blocks their free/busy, the discovery-call gate and the 1-1 booking gate. Refusals: `42501` signed out or not the host · `PM403` under 18 · `22023` an empty title or one over 200 characters, no span, a span over 24 hours, a start that has passed · `P0002` no cohort · `PU422` a 1-1 engagement's cohort (its sittings are the ones the client bought) · `PS409` the cohort or its engagement has ended, the time is not free (`scheduling.fn_slot_is_free`, through `fn_write_group_sitting`), the sitting would start before the cohort's `enrolment_closes_at` (Decision #498), or a seat is taken (`fn_cohort_seats_taken` > 0: paid, or held while its buyer pays) and the sitting would start before the cohort's first sitting, or, with no sitting yet, inside `session_cancel_notice_hours`. Returns `{sitting_id, slug, calendar_event_id, title, starts_at, ends_at}`. |
| `projects.retitle_sitting(sitting uuid, title text) → jsonb` | `authenticated` (the sitting's host) | Renames a sitting, 1-1 or group, and its calendar mirror. Nothing else changes. Refusals: `42501` · `22023` title · `P0002`. Returns the same shape. |
| `projects.fn_sync_sitting_mirrors(cohort uuid)` | Internal (`trg_cohort_seat_mirrors`, `schedule_sitting`, `open_cohort`, `fn_confirm_seat`, `cancel_cohort_membership` on a cohort seat) | On a **group** cohort only: sets `attendee_count` on every mirror of its sittings to its paid seats (non-cancelled memberships), and keeps each mirror's `event_attendees` equal to the provider plus every seat-holder — a new seat is seated (or restored), an ended one archived, never deleted. A 1-1 mirror is seated by `fn_book_session_slot`. |
| `projects.tg_cohort_seat_mirrors()` | AFTER INSERT OR UPDATE OF `status`, `seats`, `user_id` on `projects.cohort_memberships` (`00001820`, `trg_cohort_seat_mirrors`) | Calls `fn_sync_sitting_mirrors` for the seat's cohort, however the seat arrived or ended (a paid seat, a claimed link, a cancel, the sweep). |
| `projects.trg_sitting_round_guard()` | BEFORE INSERT OR UPDATE OF `event_id`, `mode` on `scheduling.event_reschedules` (`00001860`) | Refuses (`55000`) a vote on a 1-1 sitting's mirror (`session_kind = 'normal'`: `counterparty` only). A group sitting's mirror takes a round of either mode (Decision #344 (f), ruled). Any other event passes. |

Zod: `ScheduleSittingInputSchema`, `RetitleSittingInputSchema` and `SittingWriteSchema`
(`@projective/types/projects`, `sessions.ts`). `sessions.contract.test.ts` pins the 200-character
and 24-hour limits to the SQL. `SessionBackendService.scheduleSitting` / `retitleSitting` call them
behind `POST /api/sessions/cohorts/[cohortId]/sittings` and `POST /api/sessions/sittings/[eventId]/title`;
the provider's session sidebar lists their sittings with Rename and, on a group session, Add a session
(`SessionSittings`).

## Sessions — paid consultations (`00001155` §4e; SCH-WP6, Decision #343, ruling C1, Option C)

A paid discovery call is paid at request and held on the host's ONE hidden **Consultations**
engagement (`session_kind = 'consultation'`), a 1-1 rail, so once agreed it settles exactly as a 1-1
sitting does: the payout sweep, the money windows, the evidence rules and the no-show claim, unchanged.
Probes: `supabase/probes/paid_consultation.sql` (rolled back) and `paid_consultation_race.sql`
(commits; `--disposable`).

| Function | Door | What it does |
| :-- | :-- | :-- |
| `projects.fn_consultation_engagement_for(schedule uuid, currency text) → (o_project_id, o_stage_id)` | Internal (`fn_book_consultation`) | Finds or makes the host's ONE Consultations engagement and its stage, under an advisory lock per schedule, as `fn_session_engagement_for` is per listing: a person's schedule (`user`, `freelancer`) makes it the person's, a team's the team's (its payout goes to the team). A business or enterprise calendar is refused `paid_not_offered`; a schedule with no host `calls_not_offered`. |
| `projects.fn_book_consultation(schedule, requester, payer_type, payer_id, amount, currency, starts_at, ends_at, order_line_id, agenda?, timezone?, provider_slug?, blueprint?) → jsonb` | Internal (`finance.place_wallet_order`'s `discovery_call` line) | Checks the payer (`PU422`), the price (`PF402`), the requester's age and the host's payout readiness (`finance.fn_assert_seller_payout_ready`, `PK403`); under the schedule's lock runs the request gate (`scheduling.fn_call_request_refusal`); seats the requester on a one-seat cohort with ONE sitting and ONE escrow debited from the paying wallet; only then writes the call (`scheduling.fn_insert_call_request`) naming the sitting and the escrow (`ck_call_paid_has_sitting`: a CHECK cannot be deferred); and mirrors the sitting onto the host's calendar, which the call names (`event_id`), so the calendar draws it once, as the call. `auto_confirm` still applies: born `confirmed` with the money held, or `proposed` waiting for the host. Returns the call, project, stage, cohort, membership, sitting, mirror and escrow ids. |
| `projects.fn_unwind_consultation(call uuid) → bigint` | Internal (`scheduling.trg_paid_call_settles`) | A paid call declined, expired or withdrawn before it was agreed: refunds its held escrow in full (`finance.fn_refund_seat_escrow`, which records the refund on the order line, FBP DB19) and ends its sitting, mirror, open rounds, seat and cohort; records `refund_amount_minor` on the call. Idempotent. |
| `projects.trg_call_follows_sitting()` | AFTER UPDATE OF `status`, `start_time`, `end_time` on `projects.session_events` (`00001820`) | A paid call follows its sitting: when the sweep ends it, `no_show` naming the absent side where the room's record says so (`fn_session_presence`: a provider no-show on a tracked room, an attendee no-show) or a no-show claim on it was decided for the attendee (`resolved_refund`), else `completed`; cancelled by either party → `cancelled`; moved (a round carried) → the agreed call moves with it. Every write is guarded on the call's own state. |

## Sessions — the host's read of the answers (`00001155` §13b, MK-55, Decision #752)

What each booking answered to the listing's own questions (Decision #453), for the engagement's host. The
answers live on the buyer's order line, which RLS keeps the buyer's alone, so the host reads them through
this definer and never the table. Probe: `supabase/probes/session_answers_host.sql`.

| Function | Door | What it does |
| :-- | :-- | :-- |
| `projects.get_session_answers(project) → jsonb` | `authenticated` (the host, `fn_is_session_host`: the owner, or an active member of the owning team) | `NULL` for anyone else, a former member included, and for an engagement that is not a session. Otherwise `{questions, bookings}`: the listing's `intake_fields`, and one entry per `active` or `completed` seat in booking order: `membership_id`, `cohort_id`, `name` (`marketplace.fn_quote_party_name`), `handle`, `seats`, `status`, `booked_at`, `sponsor_membership_id`, `withheld` and `answers`. The answers are the order line's, masked in the host's projection as Tier 2 masks text one side writes for the other (`comms.fn_surface_mask_scope` for that buyer, through `fn_host_session_answers`; Decision #742). A seat claimed through a link has no answers of its own (its buyer's cover it), and a holder who reads as under 18 (`org.fn_is_minor`, failing closed) is `withheld`, with none. Read by `SessionBackendService.workspace` into `SessionWorkspace.bookings`, where a file answer becomes an inspector link only through the host's own read (`intakeFileHrefs`; the grant is `files.fn_answer_files_trigger`'s, #639). |
| `projects.fn_host_session_answers(fields, answers, scope) → jsonb` | Internal; no role executes it | One booking's answers as the host reads them: numbers, booleans and nulls pass; a choice question keeps only values among the listing's own options; a file question keeps each file's id (uuid-shaped, else `null`) and its name through `comms.fn_mask_file_name`; anything else goes through `comms.fn_mask_jsonb`. |

## Sessions — seat links (`00001155` §16, Decision #522)

A buyer of several seats keeps one and hands the rest out through one link. A claim moves one seat from
the buyer's membership to a new one-seat membership sponsored by it, so occupancy never changes and
nothing is charged. Refusals are `Seat refused: <code>` (`23514`): `not_signed_in` · `not_found` ·
`nothing_to_share` · `started` · `revoked` · `ended` · `own` (the buyer or the host) · `seated` · `full`;
the email door adds `mail_off` · `bad_address` · `own_address` · `mail_cap`. Probe:
`supabase/probes/quote_evidence.sql` §7; the email, `supabase/probes/seat_link_mail.sql`.

| Function | Door | What it does |
| :-- | :-- | :-- |
| `projects.get_my_cohort_seats(cohort) → jsonb` | `authenticated` | The caller's active seat or `NULL`: `membership_id`, `seats`, `sponsored`, `can_share` (a paid membership of more than one seat on a cohort that still takes claims), `can_email` (`can_share`, and invitation mail's switch `project_invite_mail_enabled` is on), who `claimed` the shared seats, and the open link's `code`. Read into `ServiceBookingOffer.seat`. |
| `projects.share_cohort_seats(membership) → jsonb` | `authenticated` | Opens (or returns) the link of the caller's own paid membership of 2+ seats on a claimable cohort: `{code, seats_left}`. |
| `projects.revoke_cohort_seat_link(membership) → jsonb` | `authenticated` | Closes the caller's open link; claimed seats stay. |
| `projects.get_cohort_seat_invite(code) → jsonb` | `authenticated` | What a link offers the person holding it: `state` (`open` · `revoked` · `full` · `started` · `ended` · `host` · `own` · `seated`), `seats_left`, the cohort, its first start, the sharer, the listing and the engagement. `NULL` for a code that names nothing. |
| `projects.claim_cohort_seat(code) → jsonb` | `authenticated` (adult) | Locks the link and the buyer's membership (first come first served), refuses as above, moves one seat, seats the claimer sponsored by the buyer (re-activating an earlier row of theirs), and tells the buyer (`session.seat_claimed`). |
| `projects.mail_cohort_seat_link(membership, email) → jsonb` | `authenticated` (adult; `POST /api/services/seats` `email`, behind the Hire flow's ten in ten minutes) | Sends the caller's link to one address (MK-61, Decision #752), opening it if it is not open. Refuses `mail_off` while ⚖️ `project_invite_mail_enabled`, the switch every invitation email shares, is off (seeded on, #753), `bad_address`, `own_address` (one of the caller's own), and `mail_cap` once ten addresses have been sent this link. Audits `session.seat_link_mailed` without the address. An address sent this cohort's link in the last 14 days, or one invitation mail may not reach (`comms.fn_invite_mail_blocked`: a hard bounce, PJ-17's stop or wrong-recipient report, a calendar guest's opt-out; Decision #753), is skipped; one a verified account holds is told in-app (`session.seat_offered`, linking `/invite/<code>`) unless that person hosts the session, holds a seat on the cohort or reads as under 18, who is told nothing; any other address is queued one mail (`projects.cohort_seat_mail`). Answers `{code, seats_left}` alike whatever became of the address. |
| `projects.claim_seat_link_mail(limit = 25) → TABLE (mail_id, email, code, sponsor_name, cohort_name, listing_title, first_start)` | `service_role` (`SeatLinkMailService.sendDue`, job `projects-invitation-mail`) | Nothing while the switch is off, and what waits stays queued. Otherwise leases up to `limit` waiting mails (`FOR UPDATE SKIP LOCKED`; a claim older than five minutes is taken again; `attempts + 1`) and drops, unsent and with its address cleared, any whose link can no longer take a claim (turned off, the buyer's seat ended or down to their own, the first sitting started) or whose address is now suppressed. Every name a person wrote passes `scheduling.fn_guest_safe_text`. |
| `projects.finish_seat_link_mail(mail, sent) → void` | `service_role` | Records a claimed mail `sent_at`, or `failed_at` once its fifth attempt is refused, and clears its address. |
| `projects.act_on_seat_link_mail(mail, action) → text` | `service_role` (`InviteMailLinkService`, behind `/mail/stop`, `/mail/wrong-recipient` and `/api/comms/invite-mail`) | One press of a sent seat-link mail's signed link (Decision #753's footer; #752 (G)). `stop` puts the address's hash on `comms.invite_mail_opt_outs` (`seat_share`, through `comms.fn_record_invite_mail_opt_out_hash`, since the row keeps only the hash once sent) and drops every seat-link mail still waiting for it, leaving the link open; `wrong_recipient` does the same, turns the buyer's link off if it is still open and tells the buyer once (`session.seat_link_wrong_recipient`, linking the engagement). Answers `done`, or `gone` for an unknown, unsent or in-app row; never `taken`. `22023` for any other action. Idempotent: a second press changes nothing and tells nobody. |
| `projects.fn_seat_mail_enabled() → boolean` | Internal; no role executes it | The ⚖️ switch every invitation email shares, `project_invite_mail_enabled` (seeded on, #753), `false` when absent. |
| `projects.fn_cohort_claimable(cohort)` · `fn_cohort_first_start(cohort)` · `fn_seat_code()` | Internal | A cohort takes claims while `enrolling` or `active` and before its first sitting; the link code generator. |
| `projects.tg_cohort_sponsored_seats()` | Trigger | When a buyer's membership leaves `active`, the seats they gave away follow it (same status) and their link closes; a claimed seat given up on its own returns to the buyer. |

`fn_confirm_seat`'s upsert clears `sponsor_membership_id` when a former claimer pays for their own seats.

## Sessions — cohort waitlist (`00001155` §1 / §15, Decision #455)

A group-session listing's queue (`projects.waitlists`) is served first in, first out. When the
listing's enrolling cohort has a seat nobody holds, the job invites the next person: their invite is
an ordinary one-seat `projects.cohort_seat_holds` row lasting `waitlist_invite_hold_hours` (48), so it
blocks everyone else through the same occupancy count `reserve_seat` reads. Until the job reaches a
freed seat, the **queue fence** keeps it from anyone outside the queue. The lifecycle is
`PRODUCT_MANAGEMENT.md` §3.5 (Cohort waitlist place). Probe: `supabase/probes/waitlist_invite.sql`.

| Function | Door | What it does |
| :-- | :-- | :-- |
| `projects.fn_cohort_seats_owed(cohort, user) → integer` | Internal | The fence: of the seats nobody holds (`max_seats − fn_cohort_seats_taken`), one per person `waiting` ahead of `user` on the cohort's listing (everyone waiting for a buyer outside the queue). An invited seat is a hold, so it is counted as taken, never here. |
| `projects.get_cohort_offer(blueprint) → jsonb` | `anon`, `authenticated` | Its `taken` now adds `fn_cohort_seats_owed`, so the public count shows the queue's seats as taken. A queued buyer's own figure is `get_waitlist_place.seats_open`. On `rolling_templates` (SC11) it answers the earliest chain with a seat to sell, not merely the earliest, and `chains`: every enrolling chain soonest first with `{cohort_id, first_start, remaining, sittings[]}` (empty on a fixed listing). `fn_waitlist_cohort` likewise invites into the earliest chain with a free seat. |
| `projects.reserve_seat(cohort, seats) → jsonb` | `authenticated` | Refuses what the fence keeps (`PS409` `full`, "held for the people on its waitlist", `remaining` net of it), and renews a live hold with `GREATEST(expires_at, now + seat_hold_minutes)`, so reserving never shortens an invite's 48-hour hold. Refuses a seat from a host who cannot be paid — the cohort's engagement owner, a team every shareholder — `PK403` `payout_not_ready:`, HINT `seller`, DETAIL empty (`finance.fn_assert_seller_payout_ready`; Decision #337, ruling M4), right after the own-session check. |
| `projects.fn_confirm_seat(…) → uuid` | Internal (`finance.place_wallet_order`) | A lapsed hold is honoured only if the seat is free once the fence is counted; on success the buyer's place on the listing's waitlist, in any state but `converted`, becomes `converted` (`resolved_at`). The seat escrow's payee must be payable first (`PK403` `payout_not_ready:`, HINT `seller`, Decision #337 ruling M4), so a host whose readiness lapsed after the hold seats nobody and the order rolls back. |
| `projects.fn_waitlist_cohort(blueprint) → uuid` | Internal | The cohort a listing's waitlist seats into: `get_cohort_offer`'s choice (the enrolling cohort with the soonest first sitting) on a **published** blueprint only. |
| `projects.join_waitlist(blueprint) → jsonb` | `authenticated` | Joins a published `group_session` listing's queue, or answers the place already held (`already: true`); an `expired` place re-queues at the back (fresh `queued_at`, invite fields cleared). Refusals: `42501` · `PM403` under 18 · `P0002` not a published listing · `PU422` not a group session, or the caller's own listing (theirs, or an active team's of theirs). Returns `{status, already}`. |
| `projects.get_waitlist_place(blueprint) → jsonb` | `authenticated` | The caller's own place or `NULL`: `status` as it stands (an invite whose hold lapsed reads `expired` before the job writes it), `position` (1-based among the waiting), `hold_expires_at`, `seats_open` (what they could hold on the enrolling cohort now, the fence counted) and `invite_hold_hours`. |
| `projects.get_listing_waitlist(listing, limit) → jsonb` | `authenticated` (whoever `catalogue.fn_manages_listing` admits: the owner, or a `publish_listings` holder on the owning team) | `{counts: {waiting, invited, expired, converted}, entries[]}` — the invited, then the queue in order (`position`), then the converted and expired, newest first; each by handle (`user_id`, `handle`, `status`, `position`, `queued_at`, `invited_at`, `invite_expires_at`, `resolved_at`). `limit` clamped 1–500. `P0002` for anyone else. |
| `projects.fn_waitlist_dispatch(now) → jsonb` | pg_cron (`cohort-waitlist-invites`, every minute); REVOKEd from every role | First every `invited` place whose hold is no longer live: a converted hold makes it `converted`, any other lapse makes it `expired`, releases the hold and tells the buyer (`waitlist.invite_expired`). Then, per listing with people waiting, under the cohort row lock `reserve_seat` takes: one invite per free seat in queue order — a one-seat hold to `now + waitlist_invite_hold_hours`, the place `invited`, an in-app `waitlist.invited` linking to `/view/<slug>` that expires with the hold. Someone already seated converts; someone holding a live seat is passed over (already served); a lapsed hold locked by a payment in flight stops that listing for the run, keeping the order. Returns `{expired, invited}`. |

Zod: `ViewerWaitlistPlaceSchema`, `ListingWaitlistSchema` (`@projective/types/projects`,
`sessions.ts`). Readers: `SessionBackendService.joinWaitlist` / `.waitlistPlace` (the `/view`
offer, `BookingBackendService`) and `CatalogueClientsBackendService.waitlist` (the workspace's
Clients tab, `GET /api/catalogue/waitlist`).

## Sessions — opening and cancelling a group cohort (`00001155` §4d, Decision #498)

A group-session listing sells seats only on its `enrolling` cohort (`get_cohort_offer`), so until its
seller opens one the listing is waitlist-only. Owner rulings (2026-11-18): the seller sets the
capacity, the first sitting, how the listing's `session_count` sittings repeat, an enrolment close at
or before the first sitting and an optional minimum; the seller may cancel any time before the first
sitting, refunding every seat in full; a cancelled cohort's queue keeps its order; every enrolment
closes by the first sitting (`allow_continuous_enrollment` has no effect yet). One cohort takes
bookings per listing at a time (#455 (e)), checked under the listing's engagement lock. Lifecycle:
`PRODUCT_MANAGEMENT.md` §3.5 (Group cohort). Probe: `supabase/probes/cohort_open.sql`.

| Function | Door | What it does |
| :-- | :-- | :-- |
| `projects.open_cohort(listing uuid, first_start timestamptz, cadence text, later_starts timestamptz[], max_seats integer, min_seats integer, enrolment_closes_at timestamptz, name text) → jsonb` | `authenticated` (`catalogue.fn_manages_listing`: the owner, or a `publish_listings` holder on the team) | Opens a cohort on a `group_session` listing: finds or makes the listing's group engagement (`fn_session_engagement_for(blueprint, 'group')`, which holds the listing's lock), refuses a second cohort taking bookings, writes the cohort (`enrolling`, `max_seats` defaulting to `max_seats_per_cohort`, `min_seats`, `enrolment_closes_at` defaulting to the first start, `cadence`, `opened_by`) and its `COALESCE(session_count, 1)` sittings, each of its own length on a per-hour listing (`projects.fn_sitting_minutes`, SC10), else of `session_minutes` (60 by default), through `fn_write_group_sitting` — the first at `first_start`, the rest a week or two apart at the same wall-clock time in the provider's schedule zone, or at `later_starts` for `fixed` — titled from the session plan, then syncs the mirrors. The waitlist job's next tick invites the queue. Refusals: `42501` signed out · `PM403` under 18 · `P0002` not a listing the caller manages · `PU422` not a group session, archived, or on rolling weekly templates (SC11) · `22023` seats outside 1–500, a minimum outside 1–`max_seats`, a first start that has passed, a close that has passed or is after the first start (or not before it, with a minimum), a cadence that does not fit the sitting count, `fixed` dates not numbering the later sittings, sittings out of order or overlapping · `PS409` a cohort already taking bookings, a sitting not free on the calendar. Returns `{cohort_id, name, status, max_seats, min_seats, enrolment_closes_at, cadence, project_slug, sittings[]}`. |
| `projects.cancel_cohort(cohort uuid) → jsonb` | `authenticated` (whoever manages the cohort's listing) | Under the cohort's row lock: `cancelled` with `cancelled_at` and `cancel_reason` (`under_filled` when the close passed below `min_seats`, else `provider`); every held seat escrow refunded in full (`finance.fn_refund_seat_escrow` → `fn_refund_escrow_to_payer`, so through `fn_wallet_credit`); seats `cancelled` with their queued reminders; each refunded buyer's place that their purchase converted back to `waiting` at its original `queued_at`; invited places on the cohort back to `waiting` and every live hold released; sittings `cancelled_by_freelancer`, mirrors `cancelled`, sitting notices cancelled (`fn_cancel_cohort_sittings`); `session.cancelled` to each seat-holder and `waitlist.cohort_cancelled` to everyone still waiting. Refusals: `42501` · `P0002` · `PU422` a 1-1 booking's cohort · `PS409` ended, or its first sitting has started. Returns `{cohort_id, status, reason, seats_refunded, refunded_minor, currency, places_restored, waitlist_told}`. |
| `projects.get_listing_cohorts(listing uuid) → jsonb` | `authenticated` (`catalogue.fn_manages_listing`) | The seller's read: `{session_count, session_minutes, cohort_size, schedule_mode, weekly_templates, timezone, horizon_weeks, cohorts[]}` (the four schedule keys SC11's) — enrolling and running cohorts first, then the last 90 days' cancelled and completed (at most 20), each with its terms, `seats_paid`, live `seats_held`, `first_start`, `last_end`, sittings, `phase` (`enrolling` · `closed` · `running` · `cancelled` · `completed`), `under_filled`, `can_cancel` and `generated` (a chain the templates opened). A generated chain cancelled empty at its close is not listed. Refusals: `P0002` · `PU422` not a group session. |
| `projects.fn_close_cohort_enrolment(now) → integer` | Internal (called first by `fn_waitlist_dispatch`); REVOKEd from every role | Every `enrolling` cohort whose close has passed becomes `active` (`FOR UPDATE SKIP LOCKED`): its live holds released, its invites back to `waiting` in place (the cohort closed under them, so they do not expire), and `session.cohort_under_filled` to the seller when it closed below `min_seats`, linking to the listing's Availability section. A generated chain (`chain_start` set) that closed with no paid seat is instead cancelled quietly: `under_filled`, its sittings and mirrors cancelled, nobody told (SC11). Returns how many closed. |
| `projects.save_group_schedule(listing uuid, mode text, templates jsonb) → jsonb` | `authenticated` (`catalogue.fn_manages_listing`) | The seller's door for a Group Session's cohort schedule (SC11): writes `group_schedule_mode` and `session_template_rules.weekly` (stored whole) under the blueprint's row lock, then on `rolling_templates` opens the published listing's chains at once (`fn_open_template_cohorts(now, 1, blueprint)`). Cohorts already open are left alone in either mode. Refusals: `42501` · `PM403` · `P0002` · `PU422` not a group session, or archived · `22023` an unknown mode (DETAIL `mode`), a week `fn_weekly_templates_refusal` refuses, or a rolling week with fewer templates than `session_count` (DETAIL `templates`). Returns `{mode, weekly_templates, opened}`. |
| `projects.fn_open_template_cohorts(now DEFAULT now(), limit DEFAULT 200, blueprint DEFAULT NULL) → integer` | Internal (job `cohort-template-chains`, every 15 minutes; `save_group_schedule`); REVOKEd from every role | The rolling generator (SC11). For each published, unarchived `rolling_templates` group session (`FOR UPDATE SKIP LOCKED`) whose templates number its sittings and pass `fn_weekly_templates_refusal`: every occurrence of template 1 after `now` and within `rolling_horizon_weeks` (4) with no chain yet (`uq_cohorts_chain_start`, a cancelled chain included) opens an `enrolling` cohort of `max_seats_per_cohort`, `enrolment_closes_at` = `chain_start` = session 1, `cadence` `fixed`, with its sittings through `fn_write_group_sitting` (`fn_template_chain`, titled from the plan). A chain one of whose sittings is not free on the calendar (`PS409`) is rolled back whole and skipped. Returns how many it opened. |
| `projects.fn_template_chain(first timestamptz, templates jsonb, tz text, lengths integer[]) → timestamptz[]` | Internal; REVOKEd from every role | The chain rule (SC11): session 1 at `first`, session k at the next occurrence of template k at or after session k-1 ends, in wall-clock time in `tz` (a clock change keeps local time). |
| `projects.fn_weekly_templates_refusal(templates jsonb, lengths integer[]) → text` | Internal; REVOKEd from every role | Why a week of templates cannot run, or NULL: not a list, over 52, an entry without an ISO weekday 1–7 and a `startMinute` 0–1439, or two templates whose weekly spans overlap (around the week's wrap). Mirrored by `weeklyTemplatesProblem` (`@projective/types/projects`). |
| `projects.fn_sitting_lengths(blueprint, n) → integer[]` · `projects.fn_blueprint_timezone(blueprint uuid) → text` · `projects.fn_cancel_cohort_sittings(cohort uuid) → void` | Internal; REVOKEd from every role | Each of the first `n` sittings' minutes (`fn_sitting_minutes` on each: a plan entry's `durationMinutes`, else `session_minutes`, else 60; Decision #642); the provider's calendar zone (team schedule, else the seller's, else `UTC`); a cancelled cohort's sittings, mirrors and queued notices ended (`cancel_cohort` and the quiet close share it). |
| `projects.fn_write_group_sitting(cohort, title, starts_at, ends_at) → jsonb` | Internal (`schedule_sitting`, `open_cohort`); REVOKEd from every role | The one sitting writer for a group cohort: re-tests the time against the provider's calendar under its schedule lock (`scheduling.fn_slot_is_free`), writes the sitting and its roster-less `confirmed` mirror (`capacity` = `max_seats`). The caller authorises, locks the cohort and syncs the mirrors. |

What changed elsewhere for the close: `get_cohort_offer` and `fn_waitlist_cohort` skip a cohort past
its close and the offer now carries `min_seats`, `enrolment_closes_at` and `cadence`; `reserve_seat`
refuses one (`PS409` `closed`) and caps a hold at the close; `fn_confirm_seat` refuses a payment that
lands after it (`PS409`, the order rolls back); `fn_waitlist_dispatch` runs the sweep first, caps an
invite's hold at the close and returns `{closed, expired, invited}`; `schedule_sitting` refuses a
sitting before the close (`PS409`). Zod: `CohortRowSchema`, `CohortStatusSchema`, `OpenCohortInputSchema`,
`ListingCohortsSchema`, `CohortCancellationSchema` (`sessions.ts`). Readers:
`CatalogueCohortsBackendService` (`/api/catalogue/cohorts`, the Availability section's `CohortsBlock`).

## Sessions — plan files revealed by policy (`00001155` §17, MARKETPLACE SC12, Decision #638)

A session plan's files reach a seat by their reveal policy, judged here at request time and never in
the browser. A seat reads the frozen `catalogue.session_plan_versions` row newest when it was
confirmed (a claimed seat its sponsor's); a plan entry's position k is the cohort's k-th sitting by
start time, the order a booking titled them. A file is closed, revealed or not, once the escrow that
paid for its sitting (a 1-1 sitting's own, or a group seat's one, `session_event_id` NULL) reads
`refunded`, which only a refund in full writes (a split dispute leaves `released`, #638 (3)).

| Function | Callers | Behaviour |
| :------- | :------ | :-------- |
| `projects.fn_seat_plan_version(membership uuid) → uuid` | Internal; REVOKEd from every role | The version a seat reads: the newest with `published_at` at or before the seat's (or its sponsor's) `joined_at`. NULL when none was frozen by then. |
| `projects.fn_session_file_states(project uuid, user uuid, now timestamptz) → table` | Internal; REVOKEd from every role | One row per seat and manifest entry of a person's seats on the engagement: the file, its sitting (event, title, start, end), `refunded`, `open` (on_booking · start ≤ now · end ≤ now · a reveal row, and never when refunded) and `opens_at` for a timed one. The one reading behind the three doors below. |
| `projects.fn_session_file_visible(project uuid, file uuid, now timestamptz DEFAULT now()) → boolean` | `authenticated` | The door: whether the caller may read the file at `now`. False for a stranger, the host (their library holds it), a file outside their version and a signed-out caller. |
| `projects.session_file_location(project uuid, file uuid) → jsonb` | `authenticated` | The stream route's gate: `{ versionId, blueprintId, ready, file: { fileId, name, extension, bytes, mime } }` for an open file, else NULL. No storage address. |
| `projects.session_files(project uuid) → jsonb` | `authenticated` | The sidebar's list: a seat-holder's `{ role: attendee, files: [{ fileId, name, extension, bytes, mime, position, sessionTitle, revealPolicy, open, opensAt, refunded }] }`, the host's `{ role: host, sittings: [{ eventId, title, startsAt, position, manualFiles, revealedAt }] }` (sittings holding a Manual file in some seat's version), NULL for anyone else. |
| `projects.reveal_session_files(event uuid) → jsonb` | `authenticated` (the sitting's host, `fn_is_session_host`) | Reveal now: writes the sitting's `session_file_reveals` row once and tells each attendee it opens a file for (`session.files_revealed`, schedule, in-app and email, one per reveal, linking `/projects/<slug>`); a second press answers `already: true` and tells no one. Refusals: `42501` · `P0002` · `22023` (DETAIL `manual`) no Manual file at that sitting. Returns `{ event_id, already, notified, files, revealed_at }`. |

Probe: `supabase/probes/session_files.sql` (each policy on its own clock, the host-only reveal and its
one notice, version 2 not reaching a version-1 seat, a cancel across the notice line closing only the
refunded sittings' files).

## Public copy refused at the floor (`00001895`, T&S P2a, Decision #634)

`trg_projects_public_copy` (`security.tg_refuse_public_pii`) holds a brief's `title`, `description`,
`description_text` and `screening_questions` on every write, drafts and private briefs included: an
invitee reads a brief before any engagement, and a draft is one click from public. Since PRD-D21
(Decision #750 (C)) the rest of a brief is held the same way: a stage's `name`, `description`,
`description_text`, `milestone`, `default_tasks` and `skills` (`trg_project_stages_public_copy`), a
staffing role's `role_title`, `additional_instructions` and `skills`, an open seat's
`description_of_need`, a budget rule's `notes`, a cohort's `name`, and a curriculum module's and
lesson's `title` and `summary`. `marketplace.fn_write_blueprint_stages` masks the stage text it copies
from a priced quote or a service first, so the floor never stops a paid order. The setup writer
answers it through `refusalFrom` (`services/projects/live-writes.ts`), even when
`projects.apply_write_batch` re-raises it under its own HINT. A refusal is `22023` naming the column
(DETAIL) with HINT `public_copy`, which the write service answers as a `422` on that field; the
functions are documented in
[security/Functions.md](../security/Functions.md#public-copy-refuses-contact-and-payment-details-00001001-ts-p2a-decision-634).
Probe:
[`supabase/probes/public_copy_refusal.sql`](../../../supabase/probes/public_copy_refusal.sql).

## Protected surfaces masked inside the phase (`00001820` / `00001850`, T&S P2c, Decision #742)

While a project is protected (`projects.is_protected_phase`, never a personal project), what one side
writes for the other is masked as its stage rooms' messages are, and queued for Tier 3; in every other
phase its financial details are still masked, as the rooms' are (Decision #742 (a)). Both by
`comms.tg_mask_protected_surface` ([comms/Functions.md](../comms/Functions.md), §Protected surfaces):

- `trg_ticket_mask_protected` (`00001850`), `BEFORE INSERT OR UPDATE OF title, description,
  text_description, tasks, due_date_proposed_note` on `tickets`. A checklist keeps its ids, ticks and
  the people it names.
- `trg_submission_mask_protected` (`00001820`), `BEFORE INSERT OR UPDATE OF title, notes, description,
  feedback` on `stage_submissions`, named to fire after `trg_assign_submission_number`.
- `trg_revision_request_mask_protected` (`00001820`), `BEFORE INSERT OR UPDATE OF reason` on
  `stage_revision_requests`.
- `trg_session_event_mask_protected` (`00001820`), `BEFORE INSERT OR UPDATE OF title` on
  `session_events`: a cohort sitting's title, which its calendar entry mirrors.
- Since PRD-D21 (Decision #750), the text around the work, masked and not queued:
  `trg_workload_report_mask_protected` (`00001850`, `reason` on `ticket_workload_reports`),
  `trg_status_history_mask_protected` (`reason` on `project_status_history`),
  `trg_project_terms_mask_protected` (`contract_addendum` on `project_terms`),
  `trg_service_instantiation_mask_protected` (`brief` and every string of `intake_answers` on
  `service_instantiations`), `trg_application_mask_protected` (`message` on `project_applications`,
  under every door, `apply_to_seat` included) and the invitation's note and answers (above), each in
  `00001820` unless named.
- `trg_ticket_attachments_enqueue_tier3` (`00001850`) and `trg_submission_files_enqueue_tier3`
  (`00001820`), `AFTER INSERT`: a file put on a ticket or a submission of a protected project is
  queued for its name (`comms.tg_enqueue_tier3_file`). The other side reads that name masked
  (`comms.attachment_names`); the owner's library row keeps it.

Each surface's write service refuses what Tier 2 would mask first (Tier 1, `comms.fn_write_mask_scope`,
a `422` naming the field). Probe:
[`supabase/probes/protected_surfaces.sql`](../../../supabase/probes/protected_surfaces.sql).

## The protected phase's cooling-off (`00001100` / `00001895`, T&S P2b, Decision #636)

PRODUCT_SPEC §Messaging 1, ruling T1 (#340) and Decision #622 (B): when an application, an
invitation or an engagement ends without the work going ahead, the conversation between its parties
stays protected for `protected_cooling_off_days` (30) from the instant it ended, then lifts. The
comms side is `comms.fn_dm_cooling_off` and `comms.fn_dm_is_protected`
([comms/Functions.md](../comms/Functions.md)).

- `projects.fn_cooling_off_days() → integer` — `security.platform_params`
  `protected_cooling_off_days` (`00005001`, 30); 30 when it is missing, not a whole number, or out
  of 1..9999.
- `projects.fn_cooling_off_projects(p_user_id) → TABLE (project_id uuid)` — the projects a person's
  request on ended without the work going ahead inside the cooling-off: an invitation to them
  declined (`declined_at`), withdrawn by its inviter (`revoked_at`) or expired (`expires_at`), and
  an application of theirs rejected or withdrawn (`decided_at`).
- `projects.fn_dm_engagement_protected(p_project_id) → boolean` — a project is still a protected
  engagement for its parties' direct messages: `projects.is_protected_phase`, except that a
  cancelled project lifts once the cooling-off has run from its last move to `cancelled` in
  `projects.project_status_history`. A cancelled project with no such row stays protected, so a
  missing instant fails toward masking. Replaces Wave 0's indefinite hold on a cancelled project's
  DMs (SEC L4 (c)); its stage rooms keep `is_protected_phase`.
- `projects.tg_stamp_request_decision()` — `trg_project_applications_decided` and
  `trg_project_invitations_revoked` (`00001895`), `BEFORE INSERT OR UPDATE`: an application's
  `decided_at` is set when it leaves `pending` (and cleared if it returns), an invitation's
  `revoked_at` when its inviter withdraws it. A row inserted already decided keeps a supplied
  instant, else its `updated_at` (an application) or `created_at` (an invitation). A status change
  always restamps; an edit that leaves the status alone cannot move the instant from a client role.
  Not a definer.

All are internal: no client role executes them. Probe:
[`supabase/probes/protected_scope.sql`](../../../supabase/probes/protected_scope.sql).
