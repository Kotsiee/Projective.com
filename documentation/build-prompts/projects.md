# Projects build prompts

Projects, stages, tickets, disputes, files, calendar and the live-provider proof. Evidence:
[`audits/projects.md`](../audits/projects.md) (PMA; the design log's `S*`, `C*`, `W*`, `D*`). Rulings:
Decision #338, and #337 for the ghosting auto-approve. Readiness: USER_FLOWS PJ. Read
[`HEADER.md`](HEADER.md) first.

This file merged two on 2026-12-15: the `PM-*` prompts (stage guards, money exits, workload, board) and
the `PJ` readiness prompts (`ST`, `TK`, `EX`, `CH`, `NO`, `FL`, `LP`).

## Order and waits

| Prompt | Lane | Waits for |
| :-- | :-- | :-- |
| **EX4** | SQL, the second slot | Nothing: every wait has landed (#606, #625, #632) |
| **FL2** step 5 | Human | The owner: the live Drive round trip on their account |
| **LP1** | Human | A public HTTPS origin (OPERATIONS OPS7's staging, or a tunnel), and the accounts it lists |
| **PM-Z1** | Docs | Nothing |
| **PJZ** | Docs, last | Every prompt above |

A file that holds money (`00001200`, `00001210`, `00001240`, `00000017`) takes a turn in the finance SQL
lane ([`finance.md`](finance.md)).

## Stops

- 🧑 **LP1:** one owner-present sitting on the Zoom, Microsoft and Google accounts.
- **For counsel** (built, nothing purged until answered): keeping a message's original after its author
  deletes it for everyone (CH1, #562), and the Evidence Vault's retention and the weight of its
  summary PDF (EX3, #558).

## Track rules

- Every escrow moves through its finance door (`fn_hold_ticket_escrow`, `fn_release_ticket_escrow`,
  `fn_refund_ticket_escrow`, `fn_fair_exit_release`). No hold, no work (#165). Released and Refunded are
  reached exactly once per escrow (#188): lock the escrow, and flip it only while it is still held. The
  fee falls on the earned share only.
- **Authority lives in the SQL door** (`can_review_project`, `is_ticket_manager`,
  `fn_assert_business_actor`, `fn_assert_ticket_move`, `fn_holds_live_seat`); the service mirrors it only
  to decide what to offer. Pure rules are mirrored in TS under a parity test; state-dependent rules
  reach the client as server DTO flags; never a permissive client on a money path (#338 P5 (e); #341
  (n)).
- The stub path uses the same pure predicates as the live one (`stub-parity.test.ts`).
- **The one hard delete:** a ticket or stage never claimed, funded or submitted against (#338 P2 (b)).
  Everything else archives.
- A redirect comes from `define.handlers`; a `Response` returned from a page component is dead code
  (#61).
- Read [`project-creation.md`](../flows/project-creation.md) and PRODUCT_MANAGEMENT §3.4–§3.8 before any
  lifecycle change.
- Log one decision row for the work, as [`marketplace.md`](marketplace.md) describes.

## Readiness rows

| Row | Now · Crit · Gate | Work order | Flips when |
| :-- | :-- | :-- | :-- |
| PJ-44 | 🟡 · High · UAT | LP1 | The three audit outcomes are recorded on live Zoom, Teams and Meet |
| PJ-46 | 🟡 · Normal · UAT | EX4 | EX4 lands |
| PJ-60, PJ-71, PJ-72 | 🟡 · UAT | COMMS CD2 | A hosted send of each is recorded |
| PJ-61 | 🟡 · Normal · PROD | COMMS NT5, CD2 | SMS runs behind its configuration, with hosted VAPID keys |
| PJ-65 | 🟡 · Normal · UAT | FL2 step 5 | The live Drive round trip is recorded |
| PJ-76, PJ-77 | 🟡 · UAT | LP1 | Each provider is proved live |
| PJ-14, PJ-74 | ⏸ | — | Planned (#338 P3); ruled out (#343 C7 (a), #413) |

## Roadmap, with no prompt

- **Round Robin and Parallel Stream** (ruling P3: Planned). Open Pull and manual assignment ship (#547).
  When the Agency tier needs team fairness: grant `auto_assign_round_robin` and `assign_parallel_stream`
  (each already checks `can_review_project`), lift `set_stage_assignment_mode`'s
  `feature_not_supported` refusal, add them to `ShippingAssignmentMode` and the inspector's Routing
  control with their Dev axis, and lift the spec's Planned markers.
- **The Global Workload Kanban** (ruling P3: Planned): a read-only board over `check_ticket_capacity`'s
  sums and `get_workload_capacity`, on `@projective/ui/kanban`.
- **Kanban column windowing** (DL D8): keep the DOM and measure first. Window inside
  `@projective/ui/kanban` once a column passes the threshold, so every board inherits it.
- **The project-manager freelancer** (ruling P5 (b)): a Planned persona, not yet specified. It joins the
  client side of the move rule through an explicit permission, with its Dev axis.
- **The `fixed_date` and `on_hire_confirmed` start triggers** drive nothing (#617). A prompt takes them
  only on the owner's word.
- **The Reliability Index's other inputs** (completion, reviews, dispute-free rate, $W_i$ reliability,
  tenure) are written only by the seeds.

## Prompts

### EX4 — A moderator's workload verdict can be appealed once

Closes PJ-46 (🟡 → ✅); PM-WP4a's contest has landed (#602).

**Status (2026-11-24, #552):** stop 20 is ruled: the moderator's bad-faith flag only, once, within 7
days, to a different operator. Nothing is built yet; every wait has landed (T&S R3, #632; R4, #625; PM-WP5a, #606). Premises
corrected below: the flag writes a `discovery_rank` penalty, so a successful appeal restores the
Explore rank through R4's `fn_reverse_penalty` and leaves Standing alone, and the cites moved. #552
(a) is ruled (2026-11-25): a client's keep penalises nobody and refers the report to a moderator.

```text
PROMPT EX4: A freelancer can appeal a moderator's bad-faith verdict on a workload report once,
to a different operator, and a successful appeal reverses its penalty

ROLE: Full-stack engineer. Queue S (T&S R3, #632, R4, #625, PM-WP5a, #606, and R1 have landed).

CONTEXT (verified at e1ff027b, cites re-checked at 2a143020; re-check every line):
  - This is W8 (audits/projects.md, design log W8), with no
    prompt. projects.fn_flag_bad_faith_report (00001140:7) is ungranted, so no moderator can
    call it. /admin/disputes reads finance.disputes only.
  - A workload report moves no money (#290, PRODUCT_SPEC.md:3133-3155), so its contest is an
    appeal against a penalty, not a finance.disputes row. Its home is ops.reports (T&S R1, landed; subject type workload_report), R3's
    /admin/reports desk and R4's penalty writer (#533, #625, #632).

RULED (#552): only the moderator's bad-faith flag is appealable (the lapse penalty is
mechanical); once, within 7 days of the flag, to a different operator. The flag writes a
discovery_rank penalty (source_type workload_report, 00001140:29-35), so a successful appeal
reverses it through R4's security.fn_reverse_penalty and restores the Explore rank. Standing is
untouched: Standing counts trust_score penalties only (R5, #629).
RULED (#552 (a)): the client's "keep" answer (PM-WP5a hands it here; §Dispute Mechanism 4)
penalises nobody. It closes the report 'acknowledged' with no W_i change, resumes the work, and
refers the report to a moderator; only the moderator's bad-faith flag cuts the rank.

STEPS:
  1. Red first: a probe in which a moderator flags a report and nothing can appeal it.
  2. The moderator door: fn_flag_bad_faith_report reached only through an ops definer that
     checks ops.admin_users. Beside it, the client's keep (#552 (a)): a review-authority door
     that closes the open report 'acknowledged', resumes the work at the original W_i and
     files the ops.reports referral; the moderator's flag then moves it to dismissed_bad_faith.
  3. The appeal: an ops.reports subject for a workload report, with a CHECK that the deciding
     operator is not the one who flagged it. A freelancer control on the verdict notice, and a
     desk view.
  4. The reversal through R4; notifications both ways.

ACCEPTANCE: the probe is green (a keep penalises nobody and queues a referral; appeal once; a
second refused; the same operator refused; the penalty reversed); live as the seeded freelancer
and two operators; screenshots.

SAME CHANGE: PRODUCT_SPEC.md §Dispute Mechanism 4; PRODUCT_MANAGEMENT.md §3.5's Workload report
row (clear EX4's Not built yet); documentation/database/{ops,projects}/*; Zod; the decision row
(W8 closed).
```

Readiness: **PJ-46** → ✅ (PM-WP4a's contest landed, #602).

### FL2 — Importing from a connected drive works, and each connector is proved or ruled

Closes PJ-65 (🟡 → ✅) once you have walked it.

**Status (2026-11-25, #568):** steps 1–4 landed. A Drive file is added to the library as a reference
("Add to Library", a service-role mount, one row per object per connection); the tree's children page
by cursor and a drive's search is Drive's own; S3 connects on its credential form
(`fn_open_s3_connection` / `fn_store_s3_connection`, probe `s3_connection.sql`). Stop 28 is ruled
(#568): one Google client, two connections; Google Drive and S3 ship for UAT, and Dropbox, OneDrive
and Frame.io are Planned. **2026-12-11 (#568 (b), (c), (i)):** Add to Library asks for the folder
when the library has one; the library lists an added file where it was filed (it showed nowhere
before); and the person who added it can take it out again with Remove from Library, which leaves
the file in Drive and touches no quota (walked on a seeded mount at 1440 and 390). By the owner's
ruling, a workspace's owners and admins may take out a file any member added, and nobody may in an
archived workspace (`files.unmount_items`; probe-proven, and walked as a team admin on a seeded
fixture mount). Step 5 is left,
and it needs you; it now also walks the folder choice.

```text
PROMPT FL2 (step 5 of 5): the live Drive round trip, with the owner present

ROLE: Full-stack engineer, with the owner. App lane.

CONTEXT (verified at #568):
  - IntegrationsBackendService.importAsset mounts through mountAsset (live-library-writes.ts);
    the hub's drive files carry "Add to Library". Everything was exercised against faked Google
    answers only (#394 (c)).
  - #568's flags (b) and (c) are closed and (i) is fixed (2026-12-11): Add to Library opens the
    folder chooser when the library has a folder, the library lists the mount where it was filed,
    and its adder can remove it (the file stays in Drive).

STEPS:
  5. With me present: the live Drive round trip on my account (consent, browse, import into a
     library folder made first, open from that folder), recorded like #386 with no secret printed.

ACCEPTANCE: the live round trip is recorded; a screenshot of Add to Library and of the mounted
file in the library.
```

Readiness: **PJ-65** → ✅ once Drive import is walked live (the rest are ruled Planned, #568).
Otherwise 🟡, naming what is left.

### LP1 — Zoom, Teams, Meet and Microsoft calendar, run on your accounts

Closes PJ-44, PJ-76 and PJ-77 (each 🟡 → ✅ per provider proved). The Calls & sessions work orders
(MK-49, MK-52) cite this run rather than writing their own.

```text
PROMPT LP1: Prove the rooms, the presence reads, the no-show audit and Microsoft calendar sync
on real provider accounts, with me signing in and you reading the results

ROLE: Integration engineer. Human lane: I am present for every sign-in. You never sign in to a
provider account, never type a secret, and never print one (.env.local values are quoted; check
key shapes in a script, not in your output).

CONTEXT (verified at e1ff027b; re-check every line):
  - Built and probed locally only (#392: "Not run on live provider accounts"):
    rooms/adapters.ts (Zoom past_meetings participants :233, Meet conferenceRecords :345, Teams
    attendanceReports :453); the canonical webhook /api/integrations/webhooks/[provider].ts
    (/api/sessions/webhooks/:provider is a legacy alias); the no-show route
    routes/api/sessions/sittings/[eventId]/no-show.ts → finance-dispute-sweep (00005060:30-32);
    integrations-presence-reconcile (:283) feeds presence; fn_dispute_attendance_audit
    (00001260:146). USER_FLOWS PJ-77 names the legacy alias as its entry; Meet is unproven too
    (#386).
  - #386 proved Google on my account (consent, a busy read of 373 spans, one mirrored copy). Not
    proved: Microsoft or Zoom consent, a real Meet room, Teams.
  - Graph subscriptions (channels.ts:88) and Google watch channels (:65) need a public HTTPS
    notification URL. OPS6 (#512, build-prompts/operations.md) describes the hosted origin and
    lists the OAuth redirect URIs and these provider notification endpoints (its step 5 (d)).
  - architecture/external-providers.md §7.4 (:1333+), §7.5 (:1397+), §7.7
    (:162) hold each provider's setup.

PREREQUISITES (mine; list what is missing before you start, then stop until I have them):
  - A public HTTPS origin: staging per OPS7 (architecture/deployment-runbook.md), or a tunnel to the dev server.
  - Zoom: a General app (ZOOM_CLIENT_ID / ZOOM_CLIENT_SECRET) with the granular scopes, including
    meeting:write:batch_registrants; an Event Subscription to
    {APP_URL}/api/integrations/webhooks/zoom with ZOOM_WEBHOOK_SECRET and URL validation; a
    licensed (Pro) host and a Basic host.
  - Microsoft: a work or school M365 tenant with Teams (personal accounts are out, #383 R4); an
    Entra app with a redirect URI per environment and the delegated permissions §7.4 names
    (OnlineMeetings.ReadWrite among them); MICROSOFT_INTEGRATION_CLIENT_ID / _SECRET / _TENANT.
  - Google: the meetings.space.* scopes on the account #386 used.
  - INTEGRATIONS_BACKEND_LIVE on in that environment only.

RUN (record each as evidence: what was done, the result, redacted payloads, screenshots):
  1. Preflight: the env shape check, deploy:check on a hosted env file, and every webhook URL
     reachable from outside.
  2. Microsoft calendar (PJ-76): consent; a busy read; mirroring out to the Projective calendar;
     a change notification arriving; disconnect revoking it.
  3. Teams (PJ-77): a room for a seeded sitting; the lobby; two people join; the attendance read.
  4. Zoom (PJ-77): on the licensed host, registrants approved at first join and presence read; on
     the Basic host, the participant read refused, so a no-show claim holds.
  5. Meet (PJ-77): a RESTRICTED room; join; conferenceRecords read.
  6. The no-show audit (PJ-44) on live data: one refund, one dismissal and one ambiguous case.
  7. Anything that fails is a bug: fix it in this session if it is small; otherwise stop and
     write it up as a new USER_FLOWS row.

ACCEPTANCE: each step's evidence is in a decision row like #386's; every probe stays green.

SAME CHANGE: architecture/external-providers.md (what was proved);
build-prompts/scheduling.md's "Still open" list; the decision row (#386 and #392 updated).
```

Readiness: **PJ-76** (Microsoft), **PJ-77** (each provider), **PJ-44** (the three outcomes), each →
✅ only for what was run. Correct PJ-77's entry route.

### PM-Z1 — Projects docs sweep

```text
PROMPT PM-Z1: Projects documentation sweep

ROLE: Documentation steward.

FILES: documentation/database/projects/*; the projects, ticketing and finance parts of
business/product-spec/; finance-model §3, §8 and §16.3; PRODUCT_MANAGEMENT.md (§3.4-§3.8, §5.4);
flows/project-creation.md (§4, §7); ROUTING.md; architecture/system-architecture/scheduled-jobs.md;
audits/projects.md; the #338 decision row (each flag Resolved with its prompt, or Open with an
owner).

STEPS:
  1. Rollup, not restatement (documentation/CLAUDE.md rule 2).
  2. audits/projects.md: re-check each "landed, not re-checked" ID against the code. Delete what is
     fixed and add its ID to "Closed"; keep what is open, with an owner.
  3. Measure the largest seeded Kanban column and record it beside DL D8's windowing threshold.

ACCEPTANCE: grep -rn "Not built yet" documentation/ | grep "338" lists only rulings still open, each
with its owner; every Planned marker in this file's roadmap stays; every function and trigger the PM
prompts named (DONE.md) appears in database/projects/Functions.md; the audit has no unchecked ID.

READINESS: none of its own; PJZ does the PJ rows.
```

### PJZ — The rows, the work orders and the specs agree with the code

```text
PROMPT PJZ: The PJ readiness rows, this file and the specs agree with the code

ROLE: Documentation engineer. App lane, last.

STEPS:
  1. Re-check every row of USER_FLOWS §PJ (PJ-01 to PJ-78) against main: the status, the
     "What's missing" text and every file:line. Rows whose note is stale but whose status is
     right get their text fixed here. Known on 2026-11-19: PJ-15, PJ-69 and PJ-71 say "in-app
     only" or "Push and email not sent (#390)", but email and push are dispatched locally through
     NT2–NT4 (ee275e93, 153f20d9, 322c4dc9), the hosted send is CD2's, and #390 (g) was closed by
     #391; PJ-57 files Tier 3 under PRD-D7 and D8, but Tier 3 is PRD-D13; PJ-59's note should say
     email and push dispatch locally and the drawer polls (#173).
  2. Check this file's "Readiness rows" table against git log.
  3. If PM-Z1 has not run, do its PJ half here and say so.

SAME CHANGE: docs only.
```

Moves: the notes named in step 1; the scoreboard as it then stands.
