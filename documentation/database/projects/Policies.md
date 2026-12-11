# projects: Policies

RLS policies for the `projects` schema. Tables: [Tables.md](Tables.md) · Functions:
[Functions.md](Functions.md).

Declared in `00002001_policies_enable_rls.sql` (the `ENABLE ROW LEVEL SECURITY` statements) and
`00002011_policies_projects.sql` (the policies themselves).

**All 29 `projects` tables have RLS enabled and at least one policy — 61 policies in total**, every one
in `00002011` (no other migration creates or drops a `projects` policy). Privileges sit underneath:
`00002500` grants `ALL` (minus `TRUNCATE`) on every table to `authenticated`, and `00002520` grants
`anon` `SELECT` on six only — `projects`, `project_stages`, `stage_staffing_roles`,
`stage_open_seats`, `stage_open_seat_skills`, `project_required_skills`. So a `TO public` policy on
any other table admits a guest in name only: `anon` is refused by privilege before RLS runs. Roles
below are `public` unless stated.

---

## The predicates everything is built on

Four `SECURITY DEFINER` helpers carry almost every decision in this schema, so the definition of
"involved" lives in one place rather than being restated in thirty policies. They are
`SECURITY
DEFINER` for the usual reason: a policy that re-enters another policy is at best a
performance cliff and at worst a recursion error.

| Function                            | True when                                                                                                          |
| :---------------------------------- | :----------------------------------------------------------------------------------------------------------------- |
| `projects.has_project_access(uuid)` | Owner · freelancer participant · business participant · stage assignee · active member of an assigned team. An assignment counts only while it is not `declined` / `cancelled` / `released` (since 2026-09-28 — [Functions.md](Functions.md#access-predicates)). |
| `projects.has_stage_access(uuid)`   | The paying side (owner / active client-business member), or live talent assigned to **that stage**.                |
| `projects.can_review_project(uuid)` | Owner, or an active member of the paying client business. The "client viewer" authority.                           |
| `projects.can_manage_project_members(uuid)` | `can_review_project`, or a person-participant whose role is `admin` / `manager`. **Staffing authority** — invitations, requests and invite links (Decision #145). |
| `projects.is_protected_phase(uuid)` | The project is before its Projective Unlock. Defaults **true** for an unknown id, so the PII filter fails to mask. |

---

## ⚠️ Five holes this domain's policies close

`projects.ticket_history`, `projects.user_preferences`, `projects.project_required_skills` and
`projects.project_invitations` were defined in `00000015` and **never named in `00002001`**, so RLS
was OFF on all four — while `00002500` grants
`ALL ON ALL TABLES IN SCHEMA projects TO
authenticated`. RLS off plus a blanket grant is not weak
protection, it is none, and each one cost something different:

- **`ticket_history`** — the ticket audit log was forgeable and erasable by anyone with an account.
  An audit trail anyone can edit is worse than none, because it is still believed.
- **`user_preferences`** — every user's starred / archived / last-viewed state was world-readable
  and world-writable.
- **`project_required_skills`** — the staffing requirement list, editable by anyone on any project.
  It is what proposals are matched and filtered on, so an outside edit changes who a project appears
  to want.
- **`project_invitations`** — exposed `token`, which that table's own comment calls the capability.
  Whoever reads it can accept, so this was direct project-access **escalation**, not a disclosure.

The fifth, **`projects.project_attachments`**, WAS named in `00002001` and still had no policy —
which fails the opposite way and is why it went unnoticed for longer. Nothing leaked, because
nothing could be read: default-deny on a table only a `SECURITY DEFINER` function writes meant
`projects.create_project` faithfully stored every brief, reference and mood board a client attached
to a new engagement, and then nobody — not the owner, not a participant, not the uploader — could
ever read one back. The attachment step of the create wizard was a control that rendered, accepted
files, reported success and reached nothing (root `CLAUDE.md` §3 gate 11), with no error anywhere to
say so.

That is the shape of every hole in this section and the reason none of them announced themselves: a
default-deny `SELECT` returns **`200 []`**, never an error. It is indistinguishable from an empty
account.

Same class as the five `comms` tables closed in Decision #83. `TRUNCATE` is revoked from
`authenticated` for the whole schema alongside them (`00002500`): `GRANT ALL` includes it and
`TRUNCATE` is not row-level, so a caller who cannot `SELECT` one row of the audit log could
otherwise discard the table.

---

## Core project surface

### `projects.projects`

| Policy                                 | Command  | Rule                                                                       |
| :------------------------------------- | :------- | :------------------------------------------------------------------------- |
| _Users can view own projects_          | `SELECT` | `auth.uid() = owner_user_id AND session_kind <> 'consultation'`            |
| _Reviewers can view their projects_    | `SELECT` | `projects.can_review_project(id) AND session_kind <> 'consultation'`       |
| _Public can view active published…_    | `SELECT` | `status = 'active' AND visibility = 'public'`                              |
| _Participants can view their…_         | `SELECT` | `projects.has_project_access(id) AND session_kind <> 'consultation'`       |
| ~~_Users can create projects_~~        | `INSERT` | **Gone (T&S SN4, #621 (C)).** No client inserts a project: `projects.create_project` is the project service's definer. A client also holds no UPDATE on the brief (`title`, `description`, `description_text`, `screening_questions`): the service screens it and writes it through `projects.save_project_brief`. Every other column keeps a column-level UPDATE grant under the policy below (00002520) |
| _Reviewers can update their projects_  | `UPDATE` | `USING` **and** `WITH CHECK` both `projects.can_edit_project_details(id)` — review authority, except on a seller-owned service, whose provider alone configures it and whose client only reads it (Decision #427) |
_Participants can view their projects_ and _Reviewers can view their projects_ are `TO
authenticated`; the other four are `TO public`. **No DELETE policy** (Decision #338 ruling P2 (b);
Decision #605): a project is never deleted; `status = 'archived'` is its soft delete, so a client
DELETE matches no row.

A host's **Consultations** engagement (`session_kind = 'consultation'`, SCH-WP6) is no one's project:
none of the three owner, reviewer or participant arms admits it, and it is never `public`, so it is in
no list, count, search or detail read made as a person, its host's own included. The doors and reads
its money uses are definers (`fn_book_consultation`, the payout sweep, the dispute flow), which this
does not touch. Probe: `supabase/probes/paid_consultation.sql` §7.

**Review authority configures the engagement (Decision #163).** The `UPDATE` policy (previously
_Users can update own projects_, owner only) and the reviewer `SELECT` arm admit
`projects.can_review_project` — the owner, or an active member of the paying client business, who may
be on no stage and hold no participant row, so `has_project_access` does not admit them. Reassigning
`owner_user_id` or `client_business_id` stays the owner's alone: a row policy sees only the
post-image, so `trg_guard_project_ownership`
([Functions.md](Functions.md#projectsfn_guard_project_ownership--trigger)) refuses it for anybody
else.

⚠️ **A missing `WITH CHECK` on an `UPDATE` policy is NOT a hole by itself.** Postgres uses the
policy's `USING` expression as its `WITH CHECK` when none is written, so
`USING (auth.uid() = owner_user_id)` (the owner-only form before Decision #163) alone already refused
`UPDATE projects.projects SET owner_user_id = <someone else>`. Verified by reconstructing the
`USING`-only form and attempting exactly that:

```
ERROR:  new row violates row-level security policy for table "projects"
```

The arm is written out because a reader should not have to know that defaulting rule to see that the
post-image is constrained — but it changed no behaviour.

This matters for the nine remaining `USING`-only `FOR ALL` policies in this schema
(`project_stages`, `stage_staffing_roles`, `stage_open_seats`, `cohorts`, `cohort_memberships`,
`session_events`, `maintenance_contracts`, `stage_budget_rules` — `project_application_targets` and
`stage_revision_requests` have only a `SELECT` policy; the SQL comment's "twelve" counts the first,
and the second had a `FOR ALL` until 2026-10-10; the `USING`-only `UPDATE` _Manage waitlists_ was
removed by Decision #455, and the `FOR ALL` policies on `stage_assignments` and
`project_participants` by ST5, Decision #554): **do not treat them as open on the strength of a
missing `WITH CHECK`.** Each may still deserve a NARROWER post-image predicate than its `USING` —
that is a per-table judgement about which columns a caller may move a row across — but the default
is a mirror, not an absence.

⚠️ The same claim appears at `00002011:524` for `files.items` (Decision #67) and reads as false for
the same reason. It is another pass's record and is flagged here rather than rewritten; the
`WITH CHECK` it added is still correct and still worth keeping, because repointing
`bucket_id`/`storage_path` genuinely does need a post-image predicate — only the "donation" half of
its rationale is wrong.

⚠️ **_Participants can view their projects_ is the arm the read API depends on.** Until it existed
the only two SELECT paths were "I own it" and "it is active AND public", so a freelancer hired onto
a private project could not read the project row at all, and every dependent read (detail, board,
members, files, submissions) inherited the hole because each resolves the project first.

⚠️ The policies are **OR-ed**, and one of them is `"Public can view active published projects"`. RLS
answers _"may I see this"_, not _"am I working on this"_ — so a feed that means the latter must
scope on involvement itself rather than leaning on RLS (Decision #82).

### `projects.project_stages`

`SELECT` for the owner, for a publicly-visible active project, or via
`projects.has_project_access(project_id)`. `SELECT`, `INSERT` and `UPDATE` for the configuring side
(the owner, or an active member of the paying client business; owner only before Decision #163) — no
`DELETE` (Decision #605): a stage leaves through `projects.delete_stage`, which deletes an untouched one
and archives every other after settling its tickets.

| Policy                                      | Command  | Rule                                                              |
| :------------------------------------------ | :------- | :---------------------------------------------------------------- |
| _Users can view stages of visible projects_ | `SELECT` | Project owner, or project `status = 'active' AND visibility = 'public'`. |
| _Participants can view stages_              | `SELECT` | `projects.has_project_access(project_stages.project_id)`          |
| _Users can view stages of own projects_     | `SELECT` | `projects.can_edit_project_details(project_id)`. A service's client reads its stages through the two above and writes none (Decision #427). |
| _Users can add stages to own projects_      | `INSERT` | `WITH CHECK` `projects.can_edit_project_details(project_id)`. |
| _Users can edit stages of own projects_     | `UPDATE` | `projects.can_edit_project_details(project_id)` (`USING`, reused as the check). It never reaches `status`: see below. |

These three were one _Users can manage stages of own projects_ `FOR ALL` policy until Decision #605
took its `DELETE` away (a direct DELETE ran `fn_stage_delete_cascade`'s 100 % release, audit X16); a
stage with history is refused even to the table owner (`trg_stage_delete_cascade`, `42501`).

An archived stage (`archived_at`, Decision #163) is still readable under these policies — it is
history; the product reads filter it ([Tables.md](Tables.md)).

**The `status` column is not the policy's to grant** (PM-S3; audit X19). The INSERT and UPDATE policies
keep every other column, but a stage's stored status is the money doors' settlement record:
`trg_guard_stage_status` (`projects.fn_guard_stage_status`, [Functions.md](Functions.md)) refuses
`42501` a client statement that changes it or inserts a stage past `open`, and only the SECURITY
DEFINER doors that staff, fund, settle and cancel a stage write it. What a stage shows is derived from
its work (`projects.get_stage_display_statuses`), which answers only for the stages these SELECT
policies let the caller read.

No policy admits a direct `DELETE` (Decision #605): a stage leaves through `projects.delete_stage`,
which deletes one without history and archives any other after settling its tickets. Its trigger
`trg_stage_delete_cascade` moves no money and refuses a stage with history
([Functions.md](Functions.md#projectsfn_stage_delete_cascade--trigger)).

---

## Execution & deliverables

### `projects.tickets`

| Policy           | Command  | Rule                                                                                         |
| :--------------- | :------- | :------------------------------------------------------------------------------------------- |
| _View tickets_   | `SELECT` | Assignee · owner · review authority (`can_review_project`, PM-WP5a) · project access or public-active — the latter two minus `reported_hidden`. |
| _Manage tickets_ | `SELECT` | `current_assignee_id = auth.uid()` or the project's client person (`COALESCE(client_user_id, owner_user_id)` — a seller-owned service's buyer, never its seller, Decision #427). |
| _Create tickets_ | `INSERT` | The same, as `WITH CHECK`. |
| _Edit tickets_   | `UPDATE` | The same, on **both** arms. |
| _Ticket managers compose tickets_ | `INSERT` (`authenticated`) | `projects.is_ticket_manager(project_id)` (Decision #294). |
| _Ticket managers edit tickets_ | `UPDATE` (`authenticated`) | `projects.is_ticket_manager(project_id)`, on **both** arms. |

The two _Ticket managers_ policies admit a delegated project manager the business client explicitly
let manage tickets (`projects.set_ticket_manager`). **No tickets policy carries DELETE** (Decision #605;
the three above were one _Manage tickets_ `FOR ALL` policy until then): a ticket leaves the board only
through `projects.delete_ticket`, which deletes one without history and archives every other after
settling its money, and `trg_ticket_delete_protocol` refuses (`42501`) a DELETE of a ticket with history
for every role. `fn_ticket_immutability_guard` narrows what such a
statement may change — the composer's columns of an unclaimed ticket, an INSERT unclaimed in
`backlog` — so the policy grants the row, not the act.

A ticket suspended inside an active workload-report window (`status = 'reported_hidden'` and
`hidden_until > now()`) stays visible to its assignee, the owner and the client's review authority
(`projects.can_review_project`: the client person and the paying business's active members), and is
hidden from everyone else. Review authority's arm is PM-WP5a's (DL §3 W5): any of the client's
reviewers may answer a report (`projects.answer_workload_report`), so each must see the ticket it
answers; before it only the owner could. Filing a report is what writes that status (Decision #290),
so the arm is live. Column-level immutability once claimed is enforced by `projects.fn_ticket_immutability_guard`,
not by a policy — for the assignee as much as the owner (Decision #291): the policy admits the
payee to `UPDATE` their claimed ticket and to `INSERT` one naming themselves, and the guard refuses
them the price, the stage sequence, the stage pointer, the content, the payment bookkeeping and a
self-assigned insert.

🚨 **_Manage tickets_ admits the assignee to `UPDATE` and `DELETE`, and both are money-moving.**
Entering `status = 'completed'` fires `trg_ticket_escrow_sync` and a delete fires
`trg_ticket_delete_protocol`; each releases the ticket's held escrow to its payee. So the policy alone
let an assignee pay themselves with one `PATCH`/`DELETE` and no RPC. A policy cannot express "this
column may not move to this value", so the rule lives in `trg_ticket_authority_guard`
(`projects.fn_ticket_settlement_guard`, [Functions.md](Functions.md#escrow-settlement-doors)): entering
`completed`, or deleting, requires `projects.can_review_project`; a `NULL` `auth.uid()` (service role,
cron) is not gated. The assignee cannot clear their own `current_assignee_id` either — the policy's
`WITH CHECK` refuses the post-image (verified by execution) — so the unassign-release arm of
`trg_ticket_escrow_sync` is reachable only through definer paths: the owner's removal of a member
pays through it, and the claim-TTL sweep refunds or unbinds first, so it finds nothing bound held (Decision #516). A workload report took it too until Decision #290: the assignee's own INSERT under
_File workload report_ cleared the assignee and paid them the held escrow; filing now suspends the
ticket instead (`supabase/probes/workload_report_suspension.sql`).

The RPC doors that settle escrow (`complete_ticket`, `delete_ticket`, `force_complete_stage`,
`approve_stage`, `cancel_stage_fair_exit`) are `SECURITY DEFINER` and bypass this policy entirely;
their authority is their own body guard plus an `authenticated`-only `EXECUTE` grant
([Functions.md](Functions.md#escrow-settlement-doors)).

### `projects.stage_submissions`

| Policy                   | Command  | Rule                                                                              |
| :----------------------- | :------- | :-------------------------------------------------------------------------------- |
| _View submissions_       | `SELECT` | The submitter · a **draft** also its submitter's team on the stage (`projects.fn_shares_submitter_team(project_stage_id, submitted_by)`) · a **sent** row (`status <> 'draft'`) also project access · project owner · active client-business member. |
| _Insert own submissions_ | `INSERT` | `submitted_by = auth.uid()` **AND** `projects.has_stage_access(project_stage_id)` **AND** `status = 'draft'` **AND** `sent_at IS NULL` **AND** no review fields (`reviewed_by`, `reviewed_at`, `feedback`, `revision_of` all `NULL`) **AND** the ticket's `current_stage_id = project_stage_id` with the caller its `current_assignee_id` or `fn_shares_submitter_team(project_stage_id, auth.uid())` |

**A draft is its submitter's** (Decision #338, ruling P5 (d); audit D10; PM-WP9). Until it is sent,
only the submitter and the active members of the team whose live seat (`assigned` · `accepted`) on
the stage the submitter works under read it; the client, a client-business member and another
freelancer on the project read only sent rows. Realtime applies this SELECT policy to the
`supabase_realtime` feed (`00002600`), and _View submission files_ reads its parent submission through
it, so a draft's files are private with it. The explorer's read asks for the same rows
(`live-submissions.ts`, `submissionVisibleTo`). `projects.fn_shares_submitter_team` is
`SECURITY DEFINER`, `search_path = ''`, answers only about `auth.uid()`, and is granted to
`authenticated` (`00002510`), since a policy runs as the invoking role. The `INSERT` arms are backlog
item 8: a row is filed only on its ticket's own stage, by the ticket's assignee or their team there —
the rule `projects.fn_assert_can_submit` applies when it is sent.

There is no client `UPDATE` and no client `DELETE`. The `INSERT` policy is how a freelancer saves a
`draft`, and only a draft: a row inserted already `pending_review`, or carrying its own `sent_at`, is
refused, because the ghosting auto-approve pays a submission out 14 days after `sent_at` (PM-GH1,
Decision #599) and such a row would let its sender backdate that clock. Sending it is
`projects.send_submission_draft`, which stamps `sent_at`, moves the ticket, resolves revision
rounds and validates files in one transaction (the review door,
[Functions.md](Functions.md#the-review-door--submit_deliverable--send_submission_draft)). The retired
_Submit own draft submissions_ `UPDATE` policy flipped `status` alone and left all three undone. The
verdict (`accepted` / `revisions_requested`) belongs to `projects.review_submission` alone.

⚠️ **The stage-access arm is load-bearing.** `submitted_by = auth.uid()` proves only that the row is
not being attributed to somebody else; it says nothing about _where_ the row lands, so any
authenticated caller could file a deliverable against any stage id they had ever seen. A submission
is not inert — it appears in the client's review queue and `projects.review_submission` drives stage
approval from there. Stage ids leak legitimately (a freelancer released from a stage keeps every id
they worked with), so unguessability was never the protection.

### `projects.submission_files`

| Policy                            | Command  | Rule                                                         |
| :-------------------------------- | :------- | :----------------------------------------------------------- |
| _View submission files_           | `SELECT` | Submitter · project access · owner · client-business member. |
| _Attach files to own submissions_ | `INSERT` | Parent is the caller's own `draft` (`submitted_by`).         |
| _Detach files from own…_          | `DELETE` | Same predicate.                                              |

A sent submission's file set is the evidence under review, so neither write reaches it: files added at
send time go through the review door, which validates each one. Before the `draft` arm, the author could
attach an unvalidated (even foreign) file to, or strip one from, a `pending_review` or approved
submission directly.

This table had `SELECT` and nothing else, so a submission could be read with its files and never
created with them — the write path existed only inside `projects.submit_deliverable`'s definer
context. Authority is the **parent submission's author**, not project access: a deliverable is a
claim about what one person delivered, so letting a third party attach to it would let them alter
the evidence a client reviews and a dispute is settled against. The policy does not check who owns the
`files.items` row, so a draft can hold a foreign file; the review door re-checks every linked file when
the draft is sent and refuses it (`PU422 file_foreign`). `DELETE` removes only the **link**;
the `files.items` row is untouched and stays in the submitter's library, so this is not the hard
deletion root `CLAUDE.md` §7 forbids.

---

## Audit log, preferences, requirements, invitations

### `projects.ticket_history` — readable by the project, written by nobody

`SELECT` where the ticket's project passes `projects.has_project_access`. **No `INSERT`, `UPDATE` or
`DELETE` policy, deliberately.**

Every row is written by a `SECURITY DEFINER` RPC, which bypasses RLS, so the table stays fully
writable by the paths that are supposed to write it. A client write path could only ever be a
forgery route: _"this ticket was moved to Done by X"_ is a server observation, not a claim a browser
gets to make, and being able to delete the entry recording what really happened is worse, because
the timeline is read as evidence. Same discipline as `comms.notifications` (Decision #57) and
`files.download_events`.

Scoped to the ticket's **project** rather than to the actor: a timeline showing a reader only their
own moves would misrepresent the history it is drawn as.

### `projects.ticket_attachments` — read by the ticket's parties, written by two doors (Decision #679)

| Policy                             | Command                       | Rule                                                   |
| :--------------------------------- | :---------------------------- | :----------------------------------------------------- |
| _Ticket parties view ticket files_ | `SELECT` (`TO authenticated`) | `projects.fn_can_read_ticket_files(ticket_id)`         |

No `INSERT`, `UPDATE` or `DELETE` policy, and the table grant is `SELECT` only (`00002520`): the rows are
written by `projects.change_ticket_attachments` and `projects.copy_deliverables_to_source`, which check
the file, the caller's read of it and the ticket's state before they link anything. A client write could
otherwise hang a file it cannot read on a ticket, and the ticket arm of `files.fn_can_read` would then
open that file to the ticket's parties.

The read is narrower than the ticket's own: the ticket's assignee, the project's owner or client, review
authority, or anyone with project access while the ticket is not suspended in a workload-report window.
There is **no public-listing arm**: a stranger who may read a public listing's tickets never reads their
files. The same predicate opens the file behind the row (`files.fn_can_read`), so a reader who sees a link
can open it, and one who cannot does not learn it exists.

### `projects.user_preferences`

`FOR ALL` on `user_id = auth.uid()`, with **both** arms written out. `FOR ALL` applies a single
expression to `USING` and `WITH CHECK` only when both are present; with `USING` alone a caller could
take their own row and rewrite `user_id` to somebody else's in the same statement, silently starring
a project on another account.

### `projects.view_reads`

_Manage own lane read marks_ — `FOR ALL` with `USING (user_id = auth.uid())` and `WITH CHECK (user_id =
auth.uid() AND projects.has_project_access(project_id))`: a read mark is a fact about the caller's own
attention, and one cannot be planted on an engagement the caller cannot open (Decision #146).

### `projects.project_required_skills`

| Policy                          | Command  | Rule                                      |
| :------------------------------ | :------- | :---------------------------------------- |
| _View required skills_          | `SELECT` | `projects.has_project_access(project_id)` |
| _Owner manages required skills_ | `ALL`    | Project owner, on both arms.              |
| _Public projects advertise their required skills_ | `SELECT` (`TO anon, authenticated`) | Project `status = 'active' AND visibility = 'public'`. |

The first two are `TO authenticated`. The third is the guest-facing half: an open project's
requirement list is what it is recruiting for, while a draft's stays as private as the draft.

### `projects.project_invitations`

| Policy                                 | Command  | Rule                                                                                                            |
| :------------------------------------- | :------- | :-------------------------------------------------------------------------------------------------------------- |
| _View invitations as owner or invitee_ | `SELECT` | `can_manage_project_members(project_id)` (Decision #145), **or** `target_user_id = auth.uid()`, **or** `target_email` matches one of the caller's own **verified** `org.user_emails` rows (`verified_at IS NOT NULL`, case-insensitive). |
| _Owner manages invitations_            | `ALL`    | Project owner on both arms, and `inviter_user_id = auth.uid()` on the check. A delegate writes only through the definer doors (`invite_to_project`, `invite_by_email`, `act_on_invitation`), which cannot be used to rewrite a row's role or token. |

🚨 **Never a blanket read.** `token` is the capability: whoever holds the value can accept and be
granted the role the row names. RLS is row-level, so a policy that admits a row admits its token,
and there is no column-level fallback while `00002500` grants the whole table to `authenticated`. A
permissive `SELECT` here is not a disclosure of who was invited, it is a grant of project access to
everyone with an account.

Two readers, and only two: the project's staffing authority, and the invitee. An EMAIL-addressed invitee may have had no account at invite time, so
that identity join goes through `org.user_emails`. Its own-rows-only policy does **not** protect this
join: `org.user_emails` has a client `INSERT` policy, so any caller can add an arbitrary address to
their own row, and without the `verified_at IS NOT NULL` arm asserting the invited address was enough
to read `token`. Only a verified address matches. An
IDENTITY-addressed invitee (a hire from a profile, Decision #108) reads their own row through
`target_user_id = auth.uid()` with no join at all — and only their own, because that column is a
FK the owner wrote, not a value the reader can assert. Verified by execution: the invitee sees
exactly their identity-addressed rows and not the project's email-addressed ones; a stranger sees
zero. Compared case-insensitively, because an email address is: an invitation that silently fails
to match its own recipient is indistinguishable from one that was never sent.

### `projects.stage_invite_links`

| Policy                             | Command  | Rule                                         |
| :--------------------------------- | :------- | :------------------------------------------- |
| _Managers view stage invite links_ | `SELECT` | `can_manage_project_members(project_id)`.    |

The token is the capability to ASK to join a stage — redeeming it files a request and seats nobody —
so it is still never a blanket read. No write policy: minting, resetting, revoking and redeeming are
the definer doors in `00001135` §4 (Decision #145).

### `projects.invitation_mail`

RLS on (`00002001`), **no policy at all** and no client grant (`00002520` revokes the schema default from
`anon` and `authenticated`; PROJECTS NO1, Decision #566): `projects.invite_by_email`
writes it and the service role's `claim_invitation_mail` / `finish_invitation_mail` read and settle it,
all definers. A client role reads zero rows. The queue names an invitation and copies neither its
address nor its token.

### `projects.cohort_seat_mail`

RLS on (`00002001`), **no policy at all** and no client privilege (`00002520` revokes every one from
`anon` and `authenticated`; MK-61, Decision #752): `projects.mail_cohort_seat_link` writes it and the
service role's `claim_seat_link_mail` / `finish_seat_link_mail` read and settle it, all definers. A client
role reads zero rows. The queue keeps an address only while its mail waits.

### `projects.service_instantiations`

| Policy                                     | Command  | Rule                          |
| :----------------------------------------- | :------- | :---------------------------- |
| _Owners view their service instantiations_ | `SELECT` | `owner_user_id = auth.uid()` — the buyer who made the request. |
| _Engagement owners view their service requests_ | `SELECT` | The owner of the project the request made — its seller (Decision #427), whose brief the intake answers are; closes #209 flag (c). |

The idempotency key and the intake answers are the buyer's alone; the seller does not read them
here (Decision #209 flag). No write policy: the only writer is
`marketplace.instantiate_service_blueprint` (`00001175`). Verified by execution
(`supabase/probes/service_instantiation.sql`): the buyer reads exactly their row, a stranger reads
none, and a direct `INSERT` is refused.

---

## Staffing, applications, sessions

| Table                                     | Read                                                     | Write                                       |
| :---------------------------------------- | :------------------------------------------------------- | :------------------------------------------ |
| `projects.stage_assignments`              | Owner, public-active project, or `can_review_project` (Decision #163). | Definer doors only (no write policy and no client write grant, `00002520`; ST5, Decision #554): `assign_from_application`, `fn_apply_invitation_decision`, `create_stage`, `set_project_status`, `remove_project_member` and the instantiation writer. `trg_stage_assignment_lock_guard` binds them too: a taken seat cannot be deleted, un-taken or re-pointed. |
| `projects.stage_open_seats`               | Owner, or public-active project.                         | Owner (`FOR ALL`).                          |
| `projects.stage_open_seat_skills`         | Project access, or any `active` project.                 | Definer RPCs only.                          |
| `projects.stage_staffing_roles`           | Owner, or public-active project.                         | `can_review_project` (`FOR ALL`, Decision #163). |
| `projects.stage_budget_rules`             | Owner, or public-active project.                         | Owner (`FOR ALL`).                          |
| `projects.project_participants`           | Self (own `profile_id`, Decision #296 (D)), owner, or public-active project. | Definer doors only (no write policy and no client write grant, `00002520`; ST5, Decision #554): `create_project`, `assign_from_application`, `fn_apply_invitation_decision`, `set_member_role`, `set_ticket_manager`, `remove_project_member`. |
| `projects.project_applications`           | The applicant, or `can_manage_project_members`.          | Definer RPCs only.                          |
| `projects.project_application_targets`    | Follows the parent application.                          | Definer RPCs only.                          |
| `projects.stage_revision_requests`        | Requester, review authority (`can_review_project`), the ticket's assignee, or the submitter of the work it was raised on (Decision #167). | Definer RPCs only (`review_submission`, `request_paid_revision`, `fund_paid_revision`, `submit_deliverable`). |
| `projects.ticket_workload_reports`        | Reporter, project owner, or project access.              | `INSERT` by the assignee only.              |
| `projects.project_activity`               | Project owner.                                           | `INSERT` as self.                           |
| `projects.project_status_history`         | Actor, project access, owner, or client-business member. | Definer RPCs only.                          |
| `projects.cohorts`                        | Member (`is_cohort_member(cohorts.id)`), owner, or a project with `visibility = 'public'` (any status). | Definer RPCs only (no client write grant, `00002520`). |
| `projects.cohort_memberships`             | Self, or the cohort's project owner.                     | Definer RPCs only (no client write grant, `00002520`). |
| `projects.session_events`                 | Member of **this row's** cohort (`is_cohort_member(session_events.cohort_id)`), or project owner. | Definer RPCs only (no client write grant, `00002520`): the payout sweep releases on a sitting's `status` and `end_time`, so an owner able to write one could be paid for a session that never happened (2026-10-29). A provider adds a group sitting through `projects.schedule_sitting` and renames one through `projects.retitle_sitting` ([Functions.md](Functions.md) § Sessions — group sittings); neither changes a status or a room. |
| `projects.session_attendance`             | Self, or project owner.                                  | Definer only (`scheduling.record_presence`); no client `INSERT`. |
| `projects.session_file_reveals`           | None (RLS on, no policy; no client privilege, 00002520). Read through `projects.session_files` and the file door. | Definer only (`projects.reveal_session_files`, SC12, Decision #638). |
| `projects.waitlists`                      | Self, or the blueprint's freelancer.                     | Definer RPCs only for `INSERT` / `UPDATE` (no policy and no client grant, `00002520`; Decision #455): the queue is first in, first out by `queued_at`, so a writable place could jump it or invite itself. `projects.join_waitlist` joins and rejoins, the invite job invites and expires, `fn_confirm_seat` converts ([Functions.md](Functions.md) § Sessions — cohort waitlist). A buyer may `DELETE` their own place while it holds no seat (`waiting` / `expired`). The seller's full queue is `projects.get_listing_waitlist`, which also admits a team's `publish_listings` holders. |
| `projects.maintenance_contracts`          | Freelancer or project owner (`FOR ALL`).                 | Same.                                       |
| `projects.project_attachments`            | `has_project_access` or `can_review_project`.            | `can_review_project` `INSERT` / `DELETE`; no `UPDATE`. |
| `projects.project_terms`                  | `has_project_access`, `can_review_project`, `can_edit_project_details`, or a pending applicant. No `anon`. | `can_edit_project_details` `INSERT` / `UPDATE` (through `save_project_terms`); no `DELETE`. |

Policy names, in table order: _View assignments_; _View seats public or own_ / _Manage seats own_;
_View seat skills_; _View roles public or own_ / _Manage roles own_; _View budget rules_ / _Owner
manage budget rules_; _View participants_; _View own or owned applications_; _View application
targets_; _View revisions_; _View workload reports_ / _File workload report_; _Project owner can
view activity_ / _Users can insert their own activity_; _View project status history_; _View
cohorts_; _View cohort memberships_; _View session events_; _View own attendance_; _View waitlists_
/ _Leave waitlist_ (`DELETE`, a place holding no seat); _Users can view/manage own contracts_; and
the three attachment policies below. The public-active read arms are
`status = 'active' AND visibility =
'public'`; _View seat skills_ is wider — project access **or any
`active` project** whatever its visibility. _View assignments_ gained its review-authority arm so
the setup write path's onboarding lock sees the seats that freeze prices (Decision #163). Until ST5
(Decision #554), _Owner manage assignments_ and _Owner manage participants_ were `FOR ALL` on tables
`00002500` grants in full, so the owner could insert any freelancer's seat at any status, or a
participant row, without that person's acceptance (Decision #139), and could flip, re-point or
delete a seat. Both policies are gone and `00002520` takes `INSERT` / `UPDATE` / `DELETE` back from
the client roles; probe `seat_insert_consent.sql`. `trg_stage_assignment_lock_guard` (BEFORE UPDATE
OR DELETE, [Functions.md](Functions.md#projectsfn_stage_assignment_lock_guard--trigger)) still
refuses the un-taking writes for every door (audit X8), and `ck_stage_assignments_status` bounds the
vocabulary. `project_activity`'s `INSERT` checks only `auth.uid() = actor_user_id`, with no project
predicate (see Findings).

### `projects.project_attachments`

| Policy                              | Command                       | Rule                                                                         |
| :---------------------------------- | :---------------------------- | :--------------------------------------------------------------------------- |
| _View project attachments_          | `SELECT` (`TO authenticated`) | `projects.has_project_access(project_id) OR projects.can_review_project(project_id)` |
| _Owner attaches project references_ | `INSERT` (`TO authenticated`) | `WITH CHECK` `projects.can_edit_project_details(project_id)` (Decision #427) |
| _Owner detaches project references_ | `DELETE` (`TO authenticated`) | `projects.can_edit_project_details(project_id)` (Decision #427)              |

**Carried files (Decision #679).** The client's `INSERT` grant covers `(project_id, attachment_id)` only,
and `trg_project_attachments_derived` refuses a client write of `carried_from_ticket_id` or `carried_by`:
those two marks open the file to the project's team (the carried arm of `files.fn_can_read`), so only
`projects.create_project` (step 10b) sets them, after checking the file is on the source ticket and the
creator can read it.

Scoped to project access rather than to the uploader, because an attachment is project context — it
is what the brief refers to — and a freelancer who cannot open the reference a stage description
cites has the stage and not the work. The join row carries nothing beyond the pair, and
`files.items` keeps its own policy, so this admits the **relationship** while the file's own rules
still decide whether the bytes can be fetched.

Writes are the **client side's** alone — review authority, the owner or an active member of the
paying business (owner only before Decision #163; the policy names are unchanged) — and narrower
than the read: a participant adds to the work through
`stage_submissions`, where a deliverable is versioned and reviewed, not to the client's brief. Split
into `INSERT` and `DELETE` because every column is part of the primary key, so there is no `UPDATE` to
grant. Detaching removes only the link; the `files.items` row stays in the owner's library.
`projects.create_project` still writes the initial set under `SECURITY DEFINER`. (This section
previously said the table was `SELECT`-only with writes through definer RPCs; `00002011` now carries
the two owner write policies above.)

### `projects.project_terms`

| Policy                                         | Command                       | Rule                                                                                                                                                                  |
| :--------------------------------------------- | :---------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| _Parties and applicants view engagement terms_ | `SELECT` (`TO authenticated`) | `has_project_access(project_id) OR can_review_project(project_id) OR can_edit_project_details(project_id)`, or the caller has a `pending` application on the project |
| _Owner sets engagement terms_                  | `INSERT` (`TO authenticated`) | `WITH CHECK` `can_edit_project_details(project_id)`                                                                                                                   |
| _Owner changes engagement terms_               | `UPDATE` (`TO authenticated`) | `USING` and `WITH CHECK` `can_edit_project_details(project_id)`                                                                                                       |

These policies are why the table exists (Decision #671): the project row is readable by `anon` for an
active public listing, and the agreement the parties chose is not. No `TO public` policy and no `anon`
grant (`00002520` revokes all, then grants `authenticated` `SELECT`, `INSERT` on the four written
columns and `UPDATE` on all but `project_id`). An applicant reads the terms while their application is
`pending`, because applying is agreeing to work under them; a withdrawn or rejected applicant no longer
can. Writes come from the configuring side through `projects.save_project_terms`, an INVOKER upsert
that needs both write arms. No `DELETE` policy or grant: a project's terms change and are never
removed. As with attachments, admitting the row never admits the file: the custom contract's bytes
follow `files.fn_can_read`, so a participant who can read the row may still be refused the PDF
(Decision #671 flag). Probe: `supabase/probes/project_terms_contract.sql`.

---

## Known gaps (surface, do not silently resolve)

- ~~**`anon` has no `USAGE` on schema `projects`**~~ — resolved: `00002500` grants it (Decision
  #85(e)) so the nine `FOR SELECT TO public` policies reach guests. Functions are deny-by-default:
  `00002510` revokes `EXECUTE` from `PUBLIC` and `anon` on the whole schema, and a client role
  reaches a function only where it is granted by name (the RLS predicates to `anon` and
  `authenticated`, the app's doors to `authenticated`). A new `SECURITY DEFINER` door still refuses
  a `NULL` `auth.uid()` itself and needs its own `GRANT` before any client can call it.
- Several older `FOR ALL` policies carry a `USING` clause and **no `WITH CHECK`**
  (`stage_budget_rules`, `stage_open_seats`, `stage_staffing_roles`, `project_stages`,
  `maintenance_contracts`). As the `projects.projects` note above verifies, Postgres reuses `USING`
  as the post-image check, so an `UPDATE` cannot move a row out of the tenancy `USING` validated —
  these are not open. Each may still deserve a narrower post-image predicate, and needs its own read
  before being tightened, because that predicate is not always simply the pre-image one.
- `projects.stage_submissions.status` is nullable `text` with a NULL-tolerant CHECK, and the DB
  spelling is plural `revisions_requested` against the Zod singular. `live-support.ts` reconciles it
  — use `toSubmissionStatus`, never a cast.

---

## Findings

Audit of 2026-10-05 against the working tree. Reported here; **no SQL was changed**.

**RLS coverage — clean.** Every one of the 28 tables has `ENABLE ROW LEVEL SECURITY` in `00002001`
and at least one policy in `00002011`; none is RLS-off and none is RLS-on with zero policies.

| Table                         | Policies | Table                       | Policies |
| :---------------------------- | -------: | :-------------------------- | -------: |
| `projects`                    |        6 | `stage_submissions`         |        3 |
| `project_stages`              |        3 | `submission_files`          |        3 |
| `tickets`                     |        2 | `ticket_history`            |        1 |
| `ticket_workload_reports`     |        2 | `user_preferences`          |        1 |
| `project_required_skills`     |        3 | `project_invitations`       |        2 |
| `project_attachments`         |        3 | `project_participants`      |        2 |
| `stage_assignments`           |        2 | `stage_open_seats`          |        2 |
| `stage_open_seat_skills`      |        1 | `stage_staffing_roles`      |        2 |
| `stage_budget_rules`          |        2 | `stage_revision_requests`   |        2 |
| `project_applications`        |        1 | `project_application_targets` |      1 |
| `project_activity`            |        2 | `project_status_history`    |        1 |
| `cohorts`                     |        1 | `cohort_memberships`        |        1 |
| `session_events`              |        1 | `session_attendance`        |        1 |
| `waitlists`                   |        4 | `maintenance_contracts`     |        1 |
| `stage_invite_links`          |        1 | `view_reads`                |        1 |

Tables whose only writes are definer functions (no client write policy, by design): `ticket_history`,
`project_applications`, `project_application_targets`, `stage_open_seat_skills`,
`project_status_history`, `stage_invite_links`, `session_attendance`. `invitation_mail`, `cohort_seat_mail` (MK-61,
Decision #752) and `fair_exit_windows` (PM-WP4a, Decision #594) have no policy of any kind, read or write, and no client grant (`00002520`): both
sides read a Fair Exit window through `projects.ticket_fair_exit_state`, and only the projects definers write it.

`ip_transfer_deeds` (LEGAL LG4, Decision #643) has one policy, `Parties read their issued transfer records`
(SELECT, `authenticated`): an issued record whose parties include the caller, through
`projects.fn_ip_deed_reader` (the paid or paying person, or a manager of the paid team or the paying
business, `manage_projects`; never a 13–17 account). A request still being issued, or a withdrawn one, is
read by nobody. No write policy and no client write grant: only the projects definers write it
(`00001180`). `00002520` takes back the schema's default grant and grants `authenticated` SELECT on every
column but the issue job's bookkeeping (`attempts`, `claimed_until`, `last_error`, `withdrawn_*`,
`requested_at`, `pending_release_id`).


`audit_packs` (LEGAL LG5, Decision #646) has RLS on and **no policy at all**, and `00002520` takes back
the default grant from `anon` and `authenticated`: no client reads or writes it by any path. A person
reads their own packs through `projects.get_audit_packs` and downloads one through
`projects.get_audit_pack_download`, both definers that resolve them from `auth.uid()`.
**Policy defects.**

1. ~~🚨 **_View session events_ is open to any cohort member on the platform.**~~ — resolved
   2026-10-10 (see the note after this list). Its member arm is
   `EXISTS (SELECT 1 FROM projects.cohort_memberships cm WHERE cm.cohort_id = cohort_id AND cm.user_id =
   auth.uid())`. `cohort_memberships` has its own `cohort_id` column, so the unqualified `cohort_id`
   binds to `cm.cohort_id` and the join is a tautology: a caller with **any** cohort membership reads
   **every** `session_events` row, `host_join_url` and `attendee_join_url` included. Needs
   `cm.cohort_id = session_events.cohort_id`.
2. ~~**_View cohorts_' member arm can never match.**~~ — resolved 2026-10-10 (member arm only;
   the public arm's missing `status` test stands). `cm.cohort_id = id` binds `id` to `cm.id`. Fails
   closed (members just cannot see their cohort unless the project is public or theirs) — the
   opposite failure of #1, same cause. Its public arm checks `visibility = 'public'` with no `status`
   test, unlike every other public arm in the schema.
3. **_Users can insert their own activity_ has no project predicate.** `WITH CHECK (auth.uid() =
   actor_user_id)` lets any signed-in caller write `project_activity` rows into **any** project's feed
   under their own name. The owner reads that feed.
4. The public-project read arms on `stage_assignments`, `stage_budget_rules`, `project_participants`,
   `tickets` and `cohorts` never reach a guest: `anon` holds `SELECT` on
   only six tables (top of this page). Not a hole — but the policy text overstates who can read.

**Fix of 2026-10-10** (`00001100`, `00002011` edited in place):

- #1 and #2 shared a cause: an unqualified column inside the `EXISTS` bound to `cm`, not the outer
  row. On a live database neither was reachable: `cohorts` → `cohort_memberships` (owner arm) →
  `cohorts` was a policy cycle, so every authenticated read of `cohorts`, `cohort_memberships` and
  `session_events` failed with "infinite recursion detected in policy". The silent `null` from
  `live-members.ts` `fetchSessionSeats` came from this. Both member arms now call
  `projects.is_cohort_member(<table>.cohort id)`, a `SECURITY DEFINER` predicate with a qualified
  argument. That removes the cycle and the misbinding together.
- _Log own attendance_ was dropped. It let a caller insert attendance for any event. Attendance is
  written only by the `scheduling.record_presence` definer door, which checks membership and the
  event window.
- _Manage own revisions_ (`FOR ALL`) became _Request own revisions_: `INSERT TO authenticated` as
  self, with `can_review_project` on the stage's project. Reads stay with _View revisions_. Updates and
  deletes go through the definer RPCs (`00001150`). **Superseded 2026-10-12** (below).
- A sweep of all eleven `0000201x`/`00002020` policy files re-bound every subquery column against the
  deparsed `pg_policies` text. No other unqualified reference binds to an inner alias.
- **Verification.** `supabase/probes/cohort_session_isolation.sql` is one rolled-back transaction.
  It builds two cohorts with one member each and asserts that a member of cohort A cannot read cohort
  B or its events, can read their own, cannot insert attendance, cannot raise a revision without
  review authority, and cannot update or delete their own revision. If the original
  _View session events_ text is restored, the probe fails with `FAIL member of cohort A reads cohort
  B's session event`.

**Fix of 2026-10-12** (`00002011`, `00001150` edited in place): _Request own revisions_ was
dropped. Its `WITH CHECK` tested only the requester and review authority, so a reviewer could insert
a `paid_revision` round `awaiting_payment` at any `price_cents` (the basket charges the round's
stored price) or an `open` free round past the stage's allotment. Every round is now raised by a
definer RPC, and `fund_paid_revision` refuses a round whose price is not the stage's
`extra_revision_price_cents`. Verified by `supabase/probes/paid_revisions.sql` region 3b.

~~**Functions callable by `anon` that write data**~~ — resolved 2026-10-13 (see the fix note below).
They had default `PUBLIC` `EXECUTE`, were `SECURITY DEFINER` and had no `auth.uid()` test (details
in [Functions.md](Functions.md)):

- ~~🚨 `projects.fn_assign_ticket_core(uuid, uuid, boolean)` and
  `projects.claim_ticket(uuid, uuid)`~~ — attached **any** user to an unclaimed ticket (the core on
  any stage, `claim_ticket` on `open_pull` stages) and held the client's escrow against them;
  `p_enforce_capacity = false` skipped the cap.
- ~~🚨 `projects.fn_flag_bad_faith_report(uuid)`~~ — dismisses a workload report and writes a
  `security.penalties` row against its reporter.
- ~~🚨 `projects.fn_archive_stale_service_drafts(timestamptz)`~~ — caller-supplied `p_now`; a
  far-future value soft-archives every un-funded instantiated draft platform-wide.
- ~~`projects.fn_resolve_expired_workload_reports(timestamptz, integer)`~~ — runs the expiry sweep
  (writes penalties). Since OPS3 (Decision #519) its `p_now` is caller-supplied, so a far-future value
  would close every open report; it is named service-role-only in `00002510`.

~~**Functions with no caller check that `authenticated` (and `anon`) can call**~~ — resolved
2026-10-13 for every client role, except `is_protected_phase`, which `authenticated` still holds.
These are reads that bypass the table policies by id:

- `projects.get_stage_details(uuid, uuid)` — a stage's brief, budget, assignee and latest submission
  notes for any (project, stage) pair.
- `projects.get_stage_staffing(uuid, uuid)` checks access to `p_project_id` but never that
  `p_stage_id` is in it. The body defect stands for whoever is granted it next.
- `projects.fn_serialize_submission`, `fn_serialize_application`, `fn_serialize_seat` — any row by
  id.
- `projects.get_workload_capacity`, `check_ticket_capacity` — any user's workload figures.
- `projects.fn_stage_window`, `fn_assignee_slot_conflict` — low-value oracles; `is_protected_phase`
  (one boolean per project id) is now `authenticated` only.

**Fix of 2026-10-13** (`00002510`, `00001120` edited in place): `projects` is deny-by-default.
`EXECUTE` is revoked from `PUBLIC` and `anon` on every function, `service_role` keeps them all, and
`authenticated` is granted the RLS predicates plus the doors the app calls by name. That includes
the guarded definers listed here before (`create_stage`, `delete_stage`, `reorder_stages`,
`move_ticket`, `set_project_status`, `fund_stage`, `submit_deliverable`, `review_submission`,
`assign_from_application`) and the two assignment doors, `claim_ticket` and `assign_ticket_manual`.
Everything above, along with the unwired routing RPCs, read models, `create_stage_open_seat` and
`apply_to_seat`, is now `service_role` only. A function gets a client grant when the app first calls
it. `claim_ticket` is a self-claim: a signed-in caller who is the assignee and has project access
(`42501` otherwise). Verified by `supabase/probes/function_grants.sql`.

`move_ticket`'s grant names its five-argument signature `(uuid, ticket_status, uuid, integer,
timestamptz)` since `p_expected_updated_at` was added (DL S8). The transactional write batch (DL S7)
adds two `authenticated` grants: `apply_write_batch(jsonb)` — `SECURITY INVOKER`, so every statement
meets the caller's own RLS and grants and every RPC it calls is one of the doors above — and its pure
reference resolver `fn_batch_resolve(jsonb, jsonb)`, which the invoker batch calls as the caller.
