# reviews: Functions

**`EXECUTE` is deny by default (Decision #477).** The first region of `00002510` revokes it from
`PUBLIC`, `anon` and `authenticated` on every function here and `00002500` closes the default for
functions created later, so a client role holds only what `00002510` grants by name (its "Reviews"
region). `anon` may execute none of them. The full allowlist, one reason per line, is in
`supabase/probes/function_grants.sql`.

Migrations
[`00001005_functions_reviews.sql`](../../../supabase/migrations/00001005_functions_reviews.sql) (the
rating trigger) and
[`00001670_functions_reviews_doors.sql`](../../../supabase/migrations/00001670_functions_reviews_doors.sql)
(the doors, the reads, the reminder; Decision #487; the provider's side, the double-blind reveal and
the Client Trust Score, Decision #486). Every definer pins `search_path = ''` and schema-qualifies
every name.

## The doors (signed in: `authenticated`)

| Function                                                                                       | What it does                                                                                                                                                                                                          | Refusals (SQLSTATE)                                                                                                                                                                                                                                                                |
| :--------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `submit_review(anchor_kind, anchor_id, target_type, target_id, rating, title, comment) → uuid` | Writes the caller's review of a target on an anchor (`project`, `cohort_membership`, `order_line`), stamps the listing and the 30-day window. On a `project` the client reviews a provider or a provider the client party, and the review is blind until the other side's arrives (then both are revealed and told) or its window closes; a session or product review is revealed and its target told at once. On an `order_line` the purchase's buyer party (`fn_purchase_party`) reviews the `product` it bought, once its entitlement is `active` and delivered; the window runs from `first_delivered_at` (RV1's product arm). | 42501 no JWT · PM403 13–17 · 22023 bounds / unknown kind · PT404 no anchor, or nothing complete for that target (a purchase not yet delivered, a target other than its product) · PT403 not the anchor's party (someone else's purchase) · PT422 oneself, one's own team, business or product · PT410 window closed; a purchase refunded or revoked · PT409 a review by this party exists |
| `edit_review(review, rating, title, comment)`                                                  | The author rewrites it while the window is open and before the reply.                                                                                                                                                 | PT403 not the author · PT404 withdrawn or hidden · PT409 replied · PT410 window closed · 22023                                                                                                                                                                                     |
| `withdraw_review(review)`                                                                      | The author withdraws it (kept, hidden everywhere); a second call is a no-op.                                                                                                                                          | PT403 not the author                                                                                                                                                                                                                                                               |
| `reply_to_review(review, body)`                                                                | The one public reply, by whoever answers for the target.                                                                                                                                                              | PT403 may not answer · PT404 not visible · PT409 already replied · 22023 outside 1–1,000                                                                                                                                                                                           |
| `edit_reply(review, body)`                                                                     | Rewrites the reply for 7 days.                                                                                                                                                                                        | PT403 · PT404 no reply · PT410 after 7 days · 22023                                                                                                                                                                                                                                |
| `hide_review(review, reason)`                                                                  | An operator hides it (kept); a second call keeps the first reason.                                                                                                                                                    | 42501 not an operator (`security.is_admin()`) · 22023 reason outside 1–500 · PT404                                                                                                                                                                                                 |
| `get_reviewables(project_slug) → jsonb`                                                        | What the caller may review on one project: as its client, each provider; as a provider who worked on it, its client party; the provider of each of their session seats; with the party's review (`revealed` false while blind) and the window. Given an `ent-` slug instead, the product a delivered purchase bought, for its buyer party (`open` false once refunded or revoked). `[]` for a 13–17 account or a non-party; NULL for no such project or purchase. | 42501 no JWT                                                                                                                                                                                                                                                                       |
| `get_client_trust_warning(project_slug) → jsonb`                                               | Whether the project's client is warned (Client Trust Score below 3.00 from 3 reviews) and, if so, `score`, `review_count`, `reviews_href` and whether the caller `acknowledged` it. NULL for no such project.       | 42501 no JWT                                                                                                                                                                                                                                                                       |
| `acknowledge_client_trust(project_slug)`                                                       | Logs the caller's Informed Consent once per project, with the score and count shown; a project whose client is not warned logs nothing.                                                                               | 42501 no JWT · PT404 no such project                                                                                                                                                                                                                                               |
| `get_review_actions(ids uuid[]) → jsonb`                                                       | Per visible review: `can_edit`, `can_withdraw`, `can_reply`, `can_edit_reply`, and the author's `edit_href` (`/projects/<slug>?review=<slug>`, or `/files?source=purchases&entitlement=<ent>&review=<ent>` for a product review). `[]` signed out.                                                      | —                                                                                                                                                                                                                                                                                  |

Who may review what (ruling 1): the client party of a completed engagement reviews each provider who
held a seat on it (`accepted`, `completed` or `released`) and the provider of the listing it was
bought from; on a running engagement, a provider whose seat was **released after work began** (they
submitted on its stage). The client party is `COALESCE(client_user_id, owner_user_id)`, and for a
business client also any active member holding `hire`. The attendee of a cohort membership reviews
the session listing's provider once a sitting of the cohort completed, or the membership did. The
window opens at the project's `completed` status-history row, the seat's `ended_at`, or the later of
the cohort's last completed sitting and the seat escrow's release.

A product (RV1's product arm, ruling 5): the buyer party of a purchase reviews the product it bought on
the purchase's `finance.order_lines` row, once its `catalogue.entitlements` row is `active` and has a
`first_delivered_at`; the window opens there. `reviews.fn_purchase_party(holder_type, holder_id,
user)` names the party: the person who holds it, or the holding business for an active member holding
`purchase` (a team's or an enterprise's purchase has no reviewing party yet). The seller (the
product's owner, or a member of the selling team) is refused as a self-review. `fn_target_card`
names a product by its title, with its seller's handle and avatar.

Who reviews the client (Decision #486): a provider who held a seat on the engagement, as above, or
the listing's provider; a team's seat is the team's, written by whoever may answer for the team
(`reviewer_team_id`). The target is the client party: its business (`business`), else the client
person (`user`).

## The double-blind reveal and the Client Trust Score (Decision #486)

- `fn_counterpart(review) → uuid` — the other side's review on the same engagement.
- `fn_reveal(review)` — stamps `revealed_at`, tells the target, and calls `fn_after_review_change`.
- `fn_after_review_change(type, id)` — what a change to a revealed review recomputes for the subject
  it rates only: a client party's Client Trust Score.
- `fn_reveal_due(now) → integer` — the hourly `reviews-reveal` job (`00005060`, :44, service role):
  reveals every blind review whose window closed, then recomputes every score older than a day.
- `fn_recompute_client_trust(type, id, now)` — Client Trust Score v1: (5·m + Σ ratings) / (5 + n)
  over the party's revealed, visible provider reviews, m the client track's corpus mean; less 0.25 per
  dispute the party opened and lost (`resolved_release`) in the 12 months before `now`, capped at
  1.00 (a business's dispute is the one its escrow was funded from, opened by a member); less 0.10 per
  `projects.ticket_history` `auto_approved` row on a ticket of an engagement the party is the client
  of (the 14-day ghosting sweep, #599), capped at 0.50, with no window; floored at 1.00. The
  sweep's approvals reach the score at the daily recompute (`fn_reveal_due`).
- `trg_dispute_client_trust()` — `AFTER UPDATE OF status ON finance.disputes` (`00001800`): a move
  into or out of `resolved_release` recomputes the funding party's score.
- `fn_client_trust_shown(type, id) → jsonb` — the score as readers show it, NULL below 3 reviews
  (`org.get_profile_view`'s business arm).
- `fn_project_client(project)`, `fn_project_trust_warning(project) → jsonb` — a project's client
  party, and its score when it warns.
- `fn_assert_client_trust_consent(project, user)` — PT428 until the caller has acknowledged a warned
  client's score; `projects.apply_to_project`, `projects.redeem_invite_link` and
  `projects.fn_apply_invitation_decision` (an acceptance, so `respond_to_project_invitation`) call it,
  each as its last gate, so an API call cannot skip the dialog's consent.

## The helpers (no client grant; run as their owner inside a door)

`fn_review_window()` (30 days) · `fn_reply_edit_window()` (7 days) · `fn_reminder_lead()` (3 days) ·
`fn_engagement_targets(project, user)` · `fn_client_targets(project, user)` ·
`fn_session_targets(membership, user)` ·
`fn_is_own_target(type, id, user)` · `fn_can_answer(type, id, user)` (the person, or a team or
business member holding `edit_profile` or `publish_listings`) · `fn_answerers(type, id)` ·
`fn_notify_received(review)` (to `/view/<slug>#evp-reviews` for a listing or a product, else
`/@handle/reviews`; a product's notice names the product, "<author> rated <title> N out of 5")
· `fn_check_review_input` · `fn_check_reply` · `fn_authored` · `fn_answerable` · `fn_target_card` ·
`fn_recount_rating`.

## `fn_send_review_reminders(now) → integer` — the daily job (service role)

`reviews-reminders` (`00005060`, 09:21 UTC). Asks each client party, and each attendee, once per
anchor (`reviews.review_reminders`) to review it — the first run at least 3 days after it opened and
before its window closes, while something on it is still unreviewed by that party — with
`review.reminder` linking `/projects/<slug>?review=<slug>`. Never writes `review_asked_at`.

## `projects.trg_stage_assignment_ended_at()` — trigger

`BEFORE INSERT OR UPDATE ON projects.stage_assignments` (`00001850`). Stamps `ended_at` on the move
into an ended status; keeps it when the status is unchanged; only the table owner (the seed) may
supply one on insert.

## `reviews.recalculate_entity_rating()` — trigger

`AFTER INSERT OR UPDATE OR DELETE ON reviews.entity_reviews`, as `trg_update_ratings` (`00001800`).
`SECURITY DEFINER`, `search_path = ''` — a trigger function, never an RPC. It calls
`reviews.fn_recount_rating(type, id)` for the old and the new row's target, and for the listing in
`service_blueprint_id`, counting **visible reviews only** (Decision #487), and writes
`rating_average` (rounded to 2 dp) and `rating_count` onto the target row:

| Target type         | Row updated                                                                  |
| :------------------ | :--------------------------------------------------------------------------- |
| `user`              | `org.users_public`                                                           |
| `freelancer`        | `org.freelancer_profiles`                                                    |
| `business`          | `org.business_profiles`                                                      |
| `team`              | `org.teams`                                                                  |
| `service_blueprint` | `marketplace.service_blueprints` (every visible review carrying the listing) |
| `product`           | `catalogue.products`                                                         |

Two properties were corrected on 2026-09-22 and still hold:

1. **The type filter.** A person is reviewed as a client (`user`) and as a seller (`freelancer`)
   under the same id. Averaging every review with that id folded each track into the other.
2. **`SECURITY DEFINER`.** As the invoker, a review written by a signed-in user fired an UPDATE on
   somebody else's row, which that user's RLS forbids. As a definer it also passes
   `security.fn_guard_derived_columns`, which refuses the same column writes from a client.

## Public copy refused at the floor (`00001895`, T&S P2a, Decision #634)

`trg_entity_reviews_public_copy` (`security.tg_refuse_public_pii`) holds a review's `title` and
`comment` and the reply's `reply_comment` on every write, whichever door (MARKETPLACE RV1's, #487):
a revealed review is read by anyone. `reviewRefusal` answers it on the field (`reply_comment` is the
reply form's `body`). A refusal is `22023` naming the column (DETAIL) with HINT `public_copy`, which
the write service answers as a `422` on that field; the functions are documented in
[security/Functions.md](../security/Functions.md#public-copy-refuses-contact-and-payment-details-00001001-ts-p2a-decision-634).
Probe:
[`supabase/probes/public_copy_refusal.sql`](../../../supabase/probes/public_copy_refusal.sql).
