# reviews: Tables

The `reviews` schema holds every review anyone writes about anything on the platform, and the ledger
of the one review reminder each person gets per anchor. Migration
[`00000019_tables_reviews.sql`](../../../supabase/migrations/00000019_tables_reviews.sql); indexes
in [`00004014_indexes_reviews.sql`](../../../supabase/migrations/00004014_indexes_reviews.sql). The
Zod row is `EntityReviewRowSchema` in `@projective/types/reviews`.

The schema is exposed to PostgREST so `/view/[id]` and `/@handle/reviews` read reviews as a
signed-out visitor. No client role holds a write privilege on any table here (`00002500`,
`00002520`): every write is a door in
[`00001670_functions_reviews_doors.sql`](../../../supabase/migrations/00001670_functions_reviews_doors.sql)
(Decision #487).

## `reviews.entity_reviews`

| Column                                             | Type                                     | Notes                                                                                                                                                                 |
| :------------------------------------------------- | :--------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                               | uuid PK                                  |                                                                                                                                                                       |
| `target_entity_id`                                 | uuid NOT NULL                            | Polymorphic — no FK; resolved by `target_entity_type`.                                                                                                                |
| `target_entity_type`                               | `reviews.review_target_type`             | `user` · `freelancer` · `business` · `team` · `service_blueprint` · `product` (see below).                                                                            |
| `reviewer_user_id`                                 | uuid → `org.users_public`                | The author.                                                                                                                                                           |
| `reviewer_business_id`                             | uuid → `org.business_profiles`, nullable | The business the author wrote for: a business client is one party (Decision #244 (e), ruled by #487). NULL for a person.                                              |
| `reviewer_team_id`                                 | uuid → `org.teams`, nullable             | The team the author wrote for when a team reviews its client (Decision #486): one party, like a business. At most one of the two party columns is set.              |
| `project_id`                                       | uuid → `projects.projects`, nullable     | **Anchor:** the engagement.                                                                                                                                           |
| `stage_assignment_id`                              | uuid → `projects.stage_assignments`      | The released seat that opened the review before the engagement completed (with `project_id` only).                                                                    |
| `cohort_membership_id`                             | uuid → `projects.cohort_memberships`     | **Anchor:** the attendee's session seat.                                                                                                                              |
| `session_event_id`                                 | uuid → `projects.session_events`         | The completed sitting that opened it (with `cohort_membership_id` only).                                                                                              |
| `order_line_id`                                    | uuid → `finance.order_lines`, nullable   | **Anchor:** the product purchase, written by `submit_review` once the line's entitlement is active and delivered (ruling 5; RV1's product arm).                                                                          |
| `service_blueprint_id`                             | uuid → `marketplace.service_blueprints`  | The listing the engagement was bought from, stamped by the door from the anchor, so the listing reads its provider's reviews without reading the provider's projects. |
| `window_closes_at`                                 | timestamptz NOT NULL                     | 30 days from the anchor's completion: the author edits until then, or until the reply.                                                                                |
| `rating`                                           | numeric(3,2), 1.0–5.0                    | The dialog offers half stars.                                                                                                                                         |
| `title`                                            | text, nullable                           | 1–120 non-blank characters when present.                                                                                                                              |
| `comment`                                          | text NOT NULL                            | At least 100 non-blank characters; the door caps it at 5,000.                                                                                                         |
| `edited_at`                                        | timestamptz                              | The author's last edit.                                                                                                                                               |
| `withdrawn_at`                                     | timestamptz                              | The author withdrew it: kept, gone from every reader and average.                                                                                                     |
| `hidden_at` / `hidden_reason` / `hidden_by`        | timestamptz / text (1–500) / uuid        | An operator hid it (`reviews.hide_review`); `ck_entity_reviews_hidden` pairs the time and the reason.                                                                 |
| `revealed_at`                                      | timestamptz, DEFAULT `now()`             | Double-blind (Decision #486 (A)): NULL while an engagement review waits for the other side's on the same anchor or its window (`reviews.fn_reveal`); a session review is revealed as written. |
| `is_visible`                                       | boolean, GENERATED STORED                | `withdrawn_at IS NULL AND hidden_at IS NULL AND revealed_at IS NOT NULL` — the one predicate every reader, policy and aggregate uses.                                 |
| `reply_comment`                                    | text, 1–1,000 characters                 | The reviewed side's one public reply.                                                                                                                                 |
| `reply_user_id` / `replied_at` / `reply_edited_at` | uuid / timestamptz / timestamptz         | Who replied and when; the reply is editable for 7 days.                                                                                                               |
| `created_at` / `updated_at`                        | timestamptz                              |                                                                                                                                                                       |

Constraints:

- `ck_entity_reviews_one_anchor` — exactly one of `project_id`, `cohort_membership_id`,
  `order_line_id`. The seed obeys it; it is never relaxed for seed data.
- `ck_entity_reviews_seat_on_project`, `ck_entity_reviews_sitting_on_membership` — the seat and the
  sitting only ever sit beside the anchor they belong to.
- `ck_entity_reviews_hidden`, `ck_entity_reviews_reply` — a hidden review has its reason; a reply
  has its author and time, and an edit only follows a reply.
- `ck_entity_reviews_one_party` — a review is a business's or a team's, never both.
- `uq_entity_reviews_one_per_party` (`00004014`) — one review per (anchor, party, target), the party
  being `COALESCE(reviewer_business_id, reviewer_team_id, reviewer_user_id)`. A withdrawn or hidden review still
  counts. It replaces `unique_review_per_project`, whose NULLs were distinct and so bounded nothing
  without a project.

Indexes for the readers (`00004014`): by target and date (visible only), by listing and date
(visible only), by reviewer, by project anchor, by membership anchor, and the blind reviews by
window (`idx_entity_reviews_unrevealed`, the `reviews-reveal` job).

### The target types, and the two reputation tracks

A person is reviewed on TWO tracks under one id, which is why the target type is part of every
aggregate (`reviews.fn_recount_rating` filters on it):

| `target_entity_type` | The reviewee is…            | Written by…                                  | Rating lands on                                                                                                                 |
| :------------------- | :-------------------------- | :------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------ |
| `user`               | a person, **as a client**   | a provider who worked on the engagement      | `org.users_public.rating_*`, and the Client Trust Score                                                                         |
| `business`           | a business, as a client     | a provider who worked on the engagement      | `org.business_profiles.rating_*`, and the Client Trust Score                                                                    |
| `freelancer`         | a person, **as a provider** | the client party of an engagement or session | `org.freelancer_profiles.rating_*`                                                                                              |
| `team`               | a team, as a provider       | the client party of an engagement or session | `org.teams.rating_*`                                                                                                            |
| `service_blueprint`  | a service listing           | no door writes it                            | `marketplace.service_blueprints.rating_*` — recomputed from every visible review carrying the listing in `service_blueprint_id` |
| `product`            | a digital product           | its buyer, once the purchase is delivered    | `catalogue.products.rating_*`                                                                                                   |

A review of a provider bought through a listing targets the PROVIDER and names the listing, so the
provider's profile and the listing's card are two views of the same rows (Decision #487 ruling 1).

The landing page's former testimonials reader (`ExploreBackendService.testimonials`) is dead code
since Decision #349 and reads visible rows only like everything else.

## `reviews.client_trust_scores`

Client Trust Score v1 (Decision #486 (B)), one row per client party, written only by
`reviews.fn_recompute_client_trust`. RLS on; a reader sees a row once `review_count` reaches 3 (the
score is shown from 3 reviews); no client writes it.

| Column                        | Type                                    | Notes                                                                                                                     |
| :---------------------------- | :-------------------------------------- | :------------------------------------------------------------------------------------------------------------------------ |
| `subject_type` / `subject_id` | `user` or `business` / uuid, PK         | The client party: a person, or a business.                                                                                |
| `review_count`                | integer                                 | n: the party's revealed, visible reviews by providers.                                                                    |
| `base`                        | numeric(3,2), 1–5                       | (5·m + Σ ratings) / (5 + n), m being the client track's corpus mean over the same population.                            |
| `lost_disputes`               | integer                                 | Disputes the party opened that were ruled `resolved_release` in the trailing 12 months.                                  |
| `deduction`                   | numeric(3,2), 0–1.5                     | 0.25 per lost dispute (capped at 1.00) + 0.10 per submission the 14-day ghosting sweep approved on the party's engagements (capped at 0.50; #599). |
| `score`                       | numeric(3,2), 1–5                       | max(1.00, base − deduction). Warns below 3.00 from 3 reviews.                                                             |
| `computed_at`                 | timestamptz                             | Recomputed on a reveal, an edit, withdrawal or hiding of a revealed review, a dispute ruling, and daily (`reviews-reveal`). |

## `reviews.client_trust_consents`

The Informed Consent (Decision #486 (C)): a freelancer acknowledged a warned client's score before
applying to, or accepting a hire on, one of its projects. Written only by
`reviews.acknowledge_client_trust`; read by `reviews.fn_assert_client_trust_consent` inside
`projects.apply_to_project`, `projects.redeem_invite_link` and `projects.fn_apply_invitation_decision`.
RLS on, no policy, no client
privilege.

| Column                        | Type                                  | Notes                                     |
| :---------------------------- | :------------------------------------ | :---------------------------------------- |
| `id`                          | uuid PK                               |                                           |
| `user_id`                     | uuid → `org.users_public`             | The freelancer who acknowledged.          |
| `project_id`                  | uuid → `projects.projects`            | The warned client's project.              |
| `subject_type` / `subject_id` | `user` or `business` / uuid           | The client party.                         |
| `score` / `review_count`      | numeric(3,2) / integer                | What the dialog showed.                   |
| `acknowledged_at`             | timestamptz                           |                                           |

`uq_client_trust_consents_once` — one row per (freelancer, project).

## `reviews.review_reminders`

The one `review.reminder` each person gets per anchor (Decision #487 ruling 6), written only by
`reviews.fn_send_review_reminders`. RLS on, no policy, no client privilege.

| Column                 | Type                                 | Notes                 |
| :--------------------- | :----------------------------------- | :-------------------- |
| `id`                   | uuid PK                              |                       |
| `user_id`              | uuid → `org.users_public` (CASCADE)  | Who was asked.        |
| `project_id`           | uuid → `projects.projects`, nullable | An engagement anchor. |
| `cohort_membership_id` | uuid → `projects.cohort_memberships` | A session anchor.     |
| `asked_at`             | timestamptz NOT NULL                 |                       |

`ck_review_reminders_one_anchor` — exactly one anchor; `uq_review_reminders_once` (`00004014`) — one
row per person and anchor. It is never `projects.session_events.review_asked_at`, which is Decision
#383 R6's attendance question and decides when an unanswered sitting becomes a dispute.

## The seat clock

`projects.stage_assignments.ended_at` (`00000015`) is stamped by
`projects.trg_stage_assignment_ended_at` (`00001670`, trigger in `00001850`) when a seat moves into
`completed`, `released` or `cancelled`. An update that leaves the status alone keeps the stamp, so
the project owner's assignment policy cannot backdate it.

## Seed

`supabase/seeds/06_reviews.sql` (`gen/emit-reviews.ts`) writes the 21 service reviews of
`gen/reviews.ts`, each on its anchor: a completed engagement bought from the listing, or a completed
session seat with one completed sitting; two carry the provider's reply. Each of the 14 engagement
reviews is answered by its provider (`PROVIDER_REVIEWS_OF_CLIENTS`, the team's for a team listing),
and the pair is revealed at the later submit (Decision #486). Atlas Labs' five past briefs
(`WARNED_CLIENT`) carry low provider reviews revealed at their windows' close, so its Client Trust
Score warns; the file ends by computing every client party's score through
`reviews.fn_recompute_client_trust`. One more completed
engagement is left unreviewed for the live path. The 16 product reviews (`PRODUCT_REVIEWS`) follow
the finance seed in `supabase/seeds/07_product_reviews.sql` (`emitProductReviews`): each rests on the
order line of its own seeded purchase, placed and first downloaded the day before the review
(`productReviewPurchases`; `07_finance.sql` mints every product line's entitlement), targets the
product and is public at once. A world project's own reviews are emitted only once it is
completed. The generator refuses a self-review, a review of one's own team or product, a review by a persona
under 18, a comment under 100 characters and a reply outside 1–1,000.
