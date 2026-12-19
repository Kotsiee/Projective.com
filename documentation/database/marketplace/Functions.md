# marketplace: Functions

**`EXECUTE` is deny by default (Decision #477).** The first region of `00002510` revokes it from
`PUBLIC`, `anon` and `authenticated` on every function here and `00002500` closes the default for
functions created later, so a client role holds only what `00002510` grants by name. `anon` may
execute none of them. The full allowlist, one reason per line, is in
`supabase/probes/function_grants.sql`.

## Service instantiation — [`00001175_functions_marketplace_instantiate.sql`](../../../supabase/migrations/00001175_functions_marketplace_instantiate.sql)

"Add to Projects" on a Pipeline listing (Decision #209). A pipeline is not bought; it is staffed and
then bought against, one ticket at a time (`PRODUCT_SPEC.md` §Creation & Purchasing Gate). So pressing
it copies the seller's blueprint into the buyer's own workspace as a **draft** they can open, read
and fund ticket by ticket. **No money moves, nothing is reserved, and no seat is minted.** A seat
only ever comes from an accepted invitation or application (`PRODUCT_MANAGEMENT.md` §Stage
assignment), so the seller is hired into the draft through the ordinary hire path.

Three doors, all `SECURITY DEFINER`, all signed-in only, and all answering with one projection
(`fn_service_draft_json`). The write, the listing CTA's read and the archive therefore cannot
describe a draft three different ways.

| Function | Security | Does |
| :-- | :-- | :-- |
| `instantiate_service_blueprint(p_actor uuid, p_blueprint_id uuid, p_intake jsonb, p_currency text, p_idempotency_key text, p_title text, p_brief text)` | DEFINER door, `service_role` (T&S SN4, #650 (C)): the buyer's title becomes the engagement's brief, so the project service screens it and calls this for the verified buyer; the body is `fn_instantiate_service_blueprint`. `service_role` holds USAGE on `marketplace` for it (00002500) | In **one transaction** it writes: the project (**owned by the listing's seller** — `freelancer_profile_id`, filed under the listing's `owner_team_id` — with the caller recorded as its client, `client_user_id = auth.uid()`, Decision #427; `format = 'pipeline'`, `status = 'draft'`, `visibility = 'unlisted'`, `source_blueprint_id`, the listing's brief and currency); one stage per `stage_template` entry with the seller's seat and the stage's room (`fn_write_blueprint_stages`, below); **no ticket** — the client creates them (Decision #409, amending #209); the project-wide Discussion room; and the `projects.service_instantiations` request row, its answers reduced by `fn_intake_answers` and the buyer's brief (`p_brief`, trimmed and capped at 8000 characters, NULL when blank — the "Add to projects" dialog's requirements, Decision #520). A ticket the client creates on a stage defaults to its price. A listing whose seller is a minor is refused as unavailable (`P0002`): the seller owns the engagement now, and a minor's project is forced personal. Returns the projection plus `created`. |
| `get_service_draft(p_blueprint_id uuid)` | DEFINER | The **live** draft the caller bought from a listing (`client_user_id = auth.uid()`, no paying business or enterprise — Decision #427), `draft` or `active`, newest first. It returns NULL when there is none. This is what flips the listing's primary control to "Open project →". It uses the same predicate the write dedupes on. |
| `archive_service_draft(p_project_slug text, p_reason text)` | DEFINER | "Remove draft". The instantiated project the caller bought (`client_user_id`, Decision #427) is soft-archived through `projects.set_project_status` (status history and activity written). It is **refused once any stage holds an escrow row**, the sweep's own evidence that money moved. The check and the archive happen in one transaction, after locking the project and its stage rows. Archiving an archived draft returns it unchanged. |
| `fn_service_draft_json(p_project_id uuid)` | DEFINER (internal) | The shared projection: `project_id, slug, title, status, source_blueprint_slug, stage_count, ticket_count, funded_stage_count, currency, created_at, last_activity_at`. `funded_stage_count` counts stages with any escrow row, as `projects.fn_archive_stale_service_drafts` does. No client role may execute it. |
| `fn_plain_text_html(p_text text)` | IMMUTABLE (internal) | The SQL twin of `plainTextToHtml`: it escapes `& < > "`, turns blank lines into paragraphs and keeps single newlines as `<br>`. |
| `fn_blueprint_stage_terms(p_bp marketplace.service_blueprints)` | STABLE SQL (internal) | The stages a blueprint instantiates into, in order: `ord`, the template entry (`stage`), and the terms each stage row is written with, plus `price` — what one ticket running the stage is held at there, from `projects.fn_ticket_stage_price` applied to exactly those terms (Decision #457). For a Pipeline or One-Off it gives one row per `stage_template` entry: `unit_price_cents` is the stage's own price, the same for every ticket in it (Decision #769), else (a Pipeline only) the listing's `ticket_price_cents`, else NULL ("priced on scope", as `/view` shows it, never a guessed zero, so `price` is NULL too). A **Direct Deliverable** (a Task) is one row at the listing's `price_cents`, named and described by its first template entry when there is one. |
| `fn_write_blueprint_stages(p_project_id uuid, p_bp marketplace.service_blueprints, p_terms jsonb)` | INVOKER (internal) | Writes the stages of `p_terms`, else of `fn_blueprint_stage_terms(p_bp)`, into a new engagement and returns their ids in order. `p_terms` is a JSON array of rows in that shape, the seam another terms source writes through. Per stage: the row (its name, else `Stage N` or a Task's `Delivery`; its brief as HTML via `fn_plain_text_html`, a Task's falling back to the listing's; its deliverables as a default checklist and milestone line; its skills as `org.skills` slugs where a label matches; `status = 'assigned'`; its price; its **CREATE category**, the listing's `catalogue.listings.create_category` (the blueprint has none of its own; were two listings ever to publish one blueprint, the published one, then the newest), copied whatever priced the stages, so every caller gets it, as a label of the work and never a price or a weight (#338 P4; #417 (c), SC2); NULL stays NULL); its **start trigger** (below); the seller's `accepted` seat (a freelancer seat, or the team's for a team listing), so the seller claims a funded ticket with no hire step — inserted directly rather than through the hire door, whose overlapping-stage refusal does not apply to a service sold to many buyers at once (Decision #427); and the stage's room. Revision terms arrive through `trg_stage_revision_terms`, which reads `source_blueprint_id`. **Start triggers** (Decision #217), mapped as `stageTriggerToDb` maps them: the first stage, and any stage whose `startTrigger` is `on_project_start`, gets `start_trigger_type = on_project_start` with no dependency; `after_previous` (the default, also for a missing or unknown value) and `fixed_offset` get `dependent_on_stage` with `start_dependency_stage_id` = the previous stage and `start_dependency_lag_days` = `lagDays` (clamped 0–90) for `fixed_offset`, else 0; `chain_reaction` = `chainReaction` (default true). No terms is refused `22023`. |
| `fn_intake_answers(p_fields jsonb, p_intake jsonb)` | IMMUTABLE (internal) | The buyer's answers reduced to the listing's own `intake_fields` ids. A non-object or an answer set over 32 KB is refused `22023`. |
| `fn_intake_answer_count(p_blueprint_id uuid, p_since timestamptz DEFAULT '-infinity')` | STABLE SQL DEFINER (internal) | Decision #780. How many answer sets the blueprint's questions received since `p_since`: quote requests, service instantiations and order lines (`item_id` = the blueprint) whose answers are not `{}`. A definer because those rows are the buyers'; it reveals a count, never a row. `service_role` only (`00002510`); read by `trg_intake_revision` and `catalogue.get_listing_intake_answers`. |
| `fn_intake_fields_at(p_blueprint_id uuid, p_at timestamptz)` | STABLE SQL DEFINER (internal) | Decision #780. The questions in force at `p_at`: the first `intake_revisions` version replaced after it (by `replaced_at`, then `id`), else the live `intake_fields`, else `[]`. `service_role` only; the seller's quote read (`get_quotes_with`) and the session host's answers read (`projects.get_session_answers`) resolve each answer through it. |
| `trg_intake_revision()` | DEFINER trigger, AFTER UPDATE OF `intake_fields` on `service_blueprints` (`trg_service_blueprints_intake_revision`, `00001895`) | Decision #780. When the list changes and someone answered the replaced list since the last kept version, keeps that list as an `intake_revisions` row; otherwise keeps nothing, so an unanswered version is simply overwritten. No role may execute it directly (`00002510`). |
| `fn_scoped_service_price(p_blueprint_id uuid, p_whole boolean)` | STABLE SQL (internal) | What checkout charges for a One-Off or a Task: the first milestone's `price`, or every milestone's when `p_whole` (the buyer's whole-project prepay); a Task's one stage either way. NULL for any other delivery model or when a charged milestone has no price. |
| `fn_scoped_service_client_fee(p_blueprint_id uuid, p_whole boolean)` | STABLE plpgsql (internal) | The client's service fee beside `fn_scoped_service_price` (Decision #764): each funded milestone holds its own escrow, so each is charged on its own price and capped on its own (`finance.fn_client_fee_minor`), and the line's fee is their sum. Never on the deadline bonus. NULL when the price is. |
| `fn_buy_scoped_service(p_blueprint_id uuid, p_brief text, p_answers jsonb, p_target_date date, p_whole boolean, p_idempotency_key text, p_terms jsonb, p_deadline_bonus boolean, p_client_business_id uuid)` | DEFINER (internal) | A One-Off or Task paid at checkout becomes a funded engagement (below); with `p_terms` (a quote offer's, Decision #491), any listing the seller sells; with `p_client_business_id`, the business is its paying client (Decision #751). |

### A One-Off or Task bought at checkout (Decisions #457, #751)

A One-Off or a Task is scoped in the configure dialog and **paid at checkout**, so the payment
creates it already funded. `finance.place_wallet_order` calls `fn_buy_scoped_service` for a
`one_off_service` / `single_service_task` line, as the buyer and inside the order's own transaction,
after checking the line's price against `fn_scoped_service_price`. A refusal rolls the whole order
back: no engagement outlives a failed payment, and no payment outlives a failed engagement. In one
transaction it writes:

1. **The project.** Owned by the listing's seller (filed under `owner_team_id` for a team listing),
   with the buyer as `client_user_id` (Decision #427). A business basket's purchase
   (`p_client_business_id`, Decision #751) also files the business as `client_business_id`: the
   business is the paying client, and the member who bought it is the client person and reviewer.
   Its members read the engagement, its funders (`fn_can_fund_project`: vault `spend` on the business
   wallet in the project's currency) fund the later milestones, and its refunds return to the
   business wallet, as on any business engagement. `format = 'one_off'` with
   `structure_variation` `one_off` (milestones) or `single_task` (a Direct Deliverable),
   `budget_amount_cents` = every stage's price, `source_blueprint_id`, and `allow_deadline_bonuses`
   the buyer's choice at checkout (`p_deadline_bonus`, Decision #468 (B), FBP DB13b), and only beside a
   target date: each milestone's escrow then holds its deadline bonus. A target date alone is still a
   due date: `fn_enforce_ticket_due_date` admits one on a bought One-Off or Task without the terms.
   `marketplace.fn_scoped_service_bonus(blueprint, whole)` is the bonus beside
   `fn_scoped_service_price`: each funded milestone's `projects.fn_deadline_bonus_minor`, floored per
   milestone, and `fn_scoped_service_client_fee` is the service fee beside both, so
   `place_wallet_order`'s One-Off line (metadata `deadlineBonus`) charges exactly the holds.
2. **Its stages, seats and rooms** (`fn_write_blueprint_stages`), then the Discussion room.
3. **The one master ticket** (`fn_enforce_structure_variation`), authored by the buyer. It is titled
   as the listing and takes the brief as its description. It runs every stage in order at that
   stage's own price, and the target date is the final stage's `due_at`. It is created in New and
   unclaimed.
4. **The `projects.service_instantiations` row.**
5. **`projects.fund_ticket` as the buyer.** The first stage is held, which places the ticket there
   prepaid; the seller binds it by claiming. A business purchase is held on the business wallet
   (`payer_business_id`) and passes the spend gate on the basket's cover: `place_wallet_order` has
   already counted the order total against the buyer's envelope once. Under the whole-project prepay every later stage is
   `reserved` and held on arrival (Decision #430). Otherwise each later stage locks when the
   previous one is approved (the Chain Reaction) or waits as Needs funding. Then
   `projects.set_project_status` moves it `draft → active`.

It returns `project_id, project_slug, ticket_id, stage_ids, escrow_id` (the held escrow),
`amount_cents, currency, reserved_stage_ids, intake_answers` (the reduced answers, which the order
line keeps). A buyer may buy the same listing more than once; each
purchase is its own engagement, and `instantiate_service_blueprint`'s live-draft dedupe reads
Pipeline projects only.

| Refusal | SQLSTATE |
| :-- | :-- |
| Not signed in | `28000` |
| Under 18 (`org.fn_assert_adult`) | `PM403` |
| Unknown or unpublished listing, or a minor seller | `P0002` |
| Not a One-Off or Direct Deliverable (checked only without `p_terms`: a quote offer may answer a Pipeline or a group-session listing and is bought as a one-milestone One-Off, Decision #491), an unpriced stage, no brief, a key outside 8–120 characters, malformed or oversized answers | `22023` |
| A target date in the past | `22007` |
| The buyer's own listing, or their team's; a quote offer's terms bought for a business (an offer is made to a person) | `PU422` |
| `p_client_business_id` names a business that is not active | `55000` |
| The buyer is not an active member of that business who may `purchase` | `PK403` (`missing_permission: purchase`) |
| The wallet cannot cover the hold (`fund_ticket`) | `PF402` |

Probes: [`supabase/probes/one_off_checkout.sql`](../../../supabase/probes/one_off_checkout.sql) and,
for a business buyer, [`supabase/probes/business_one_off_checkout.sql`](../../../supabase/probes/business_one_off_checkout.sql).

### Idempotency

All of it runs under one advisory lock per buyer (`pg_advisory_xact_lock`), so two concurrent presses
run one after the other instead of racing.

1. **The request's key.** If `(auth.uid(), p_idempotency_key)` already made a project, that project
   comes back with `created: false`, whatever its status since. A replay returns what the request
   did. The same key naming a different listing is a client bug and is refused (`22023`).
2. **The buyer's live Pipeline draft of this listing** (`get_service_draft`'s predicate, narrowed to
   `format = 'pipeline'`) comes back with `created: false`. While one exists, the listing offers "Open project", so a second
   instantiation could only come from a stale tab.
3. Otherwise it creates. After an archive, a fresh key creates a new draft.

### Caller checks

These are the security of this path, because the functions bypass RLS:

| Refusal | SQLSTATE | HTTP (`instantiateRefusal`) |
| :-- | :-- | :-- |
| Not signed in | `28000` | 401 |
| Under 18 (`org.fn_assert_adult`) | `PM403` | 403 |
| Unknown or unpublished listing | `P0002` | 404 |
| Not a Pipeline, no stages, malformed or oversized intake, bad or reused key | `22023` | 422 |
| The caller's own listing, or their team's | `PU422` | 422 |
| `p_currency` is not the listing's currency | `PC409` | 409 |
| Archive of a funded draft | `23514` | 409 |

`p_currency` NULL means the listing's own currency. A different code is **refused, not
converted**. The seller's prices are a commitment in their currency, and converting them here would
put an FX decision nobody took into an escrow figure (Decision #209 flag). `p_intake` must be a JSON
object of at most 32 KB. It is reduced to the ids the listing's `intake_fields` declares. Required
answers are not enforced here (Decision #209 flag).

`EXECUTE` (`00002510`): the three doors go to `authenticated` and `service_role`. Every internal,
the purchase door included, is `service_role` only. `search_path` is `public, projects, marketplace, org, comms, auth`, the same
path `projects.create_project` uses, because the INSERT triggers it fires inherit it.

**Verified by execution:** `supabase/probes/service_instantiation.sql`. It runs 32 checks in one
rolled-back transaction: every refusal by SQLSTATE, three presses making one project, stage prices,
briefs, checklists and revision terms, one room and no ticket per stage, no seat or escrow,
the stranger and direct-write cases, the funded-archive refusal, and replay after an archive.

## Promoted placements — [`00001176_functions_marketplace_promotions.sql`](../../../supabase/migrations/00001176_functions_marketplace_promotions.sql), [`00001178_functions_marketplace_promotion_delivery.sql`](../../../supabase/migrations/00001178_functions_marketplace_promotion_delivery.sql)

Organic ranking is never for sale: a promotion buys a separately labelled "Promoted" slot outside the
ranked order (Decision #454), and it is measured in counted clicks (Decision #770). The rules are
`PRODUCT_SPEC.md` §Reputation & Discovery 2; every number is a `promo_*` row of
`security.platform_params`, listed in `finance-model.md` §16.10. The money of a bought one is
[`00001280`](../../../supabase/migrations/00001280_functions_finance_promotions.sql)
([finance](../finance/Functions.md#paid-promotions-00001280-decision-770)).

### The seller's doors (`00001176`)

`EXECUTE`: `authenticated`, `service_role`. All are `SECURITY DEFINER`, and act for the listing's **owning
subject**: its team for a team listing, else its person.

| Function | Does |
| :-- | :-- |
| `promote_listing(p_listing uuid, p_surface text, p_funding text DEFAULT 'included', p_clicks integer DEFAULT NULL, p_price_cents bigint DEFAULT NULL)` | Starts a promotion. `included` spends the plan's, else an earned one; `paid` buys `p_clicks` at `p_price_cents` each (the price the seller was shown) and sets the budget aside; `sale_share` runs a product until it is stopped or 28 days pass. It starts to show at once when its niche has room, else it waits. Refusals: `42501` not signed in, not the listing's manager (`catalogue.fn_manages_listing`), or may not spend the team's money · `22023` an unknown surface, funding or number of clicks · `PB404` no such listing · `PM403` under 18 · `PG422` not published · `PF402` not enough Available money · `PK402` neither plan nor Standing gives one (HINT `promoted_placement`) · `PC409` with a HINT: `promotion_live` · `plan_wait` · `earned_used` · `cooldown` (DETAIL when it is free) · `quality` · `surface_off` · `funding_off` · `price_changed`. |
| `stop_listing_promotion(p_listing uuid)` | Stops the listing's waiting, live or paused promotion: `cancelled_at`, never a delete. Stopping has no age gate: it only ever reduces exposure. Refusals: `42501` · `PB404` · `PC409` (HINT `promotion_not_live`). |
| `get_listing_promotion(p_listing uuid)` | What the `/catalogue` Promote control shows: where and how the listing can be promoted, what the next one would spend or why none is free and when, the quality and cooldown gates, the open promotion with what it has delivered, the last finished one, and the seller's promotion on another listing. Refusals: `42501` · `PB404`. |
| `read_promotion_report(p_days integer DEFAULT 28)` (`00001178`) | `/admin/promotions`: slot use, results by tier, uncounted clicks, promotions by state, niches and what was charged. Counts only. `42501` for anyone but `security.is_admin()`. |

### The server's doors (`00001178`)

`EXECUTE`: `service_role` only. The app server decides what to show (`services/promotions/`) and reports
what happened; a browser never calls one.

| Function | Does |
| :-- | :-- |
| `promotion_board()` | Every promotion that may show now with what weighs it, and the dials that choose between them. Cached for seconds. |
| `promotion_viewer_state(p_viewer uuid)` | What one person must not be shown: those at their cap, muted, bought within 30 days, and their own and their teams'. `restricted` for a 13–17 account. |
| `record_promotion_events(p_viewer uuid, p_session text, p_events jsonb)` | The one writer of `promotion_events`, 1 to 20 at a time, from the claims of signed tokens. Decides whether a click counts, meters and prices it, and mutes the listing. Records nothing for a 13–17 account. A malformed batch is refused whole (`22023`). |
| `record_promotion_slots(p_rows jsonb)` | Adds how a batch of slots was used to today's counts. |

### The jobs

| Function | Job | Does |
| :-- | :-- | :-- |
| `fn_admit_promotions(p_niche text DEFAULT NULL)` | `promotions-admit` | Starts waiting promotions, oldest first, where the niche has room. Also run as each one is started. |
| `fn_scan_promotions()` | `promotions-scan` | Pauses a promotion with an abnormal click rate and gives its uncharged clicks back, resumes it a day later, pauses one whose pot shrank, and clears stale `listings.promoted` flags. |
| `fn_roll_up_promotions()` | `promotions-roll-up` | Stops promotions of listings no longer published, rebuilds `promotion_daily`, sweeps old view rows and mutes. |
| `fn_set_promotion_rates(p_day date DEFAULT today)` | `promotions-rate-card` | On a Monday, sets each bought niche's price a click; any other day does nothing. |

### Internal

No client role may run these: `fn_promotion_dial` · `fn_promotion_switch` (a missing row is off) ·
`fn_promotion_niche` · `fn_promotion_reliability` (a newcomer's 0.5 with no Standing row) ·
`fn_promotion_flight` · `fn_promotion_price` · `fn_promotion_state` · `fn_earned_promotions` ·
`fn_open_listing_promotions` · `fn_promotion_allocation` · `fn_promotion_cooldown` ·
`fn_promotion_daily_slots` · `fn_promotion_view` · `fn_attributed_click` (the click a purchase came from) ·
`fn_sale_share_bp` (what that sale pays, or NULL) · `fn_is_promoted_view` (so a page opened from a promoted
card never feeds `search.fn_nearest_for_viewer`).

**Locks.** `catalogue.listings`, then `promoted_placements`; for money, wallet, then pot, then promotion.
A per-subject advisory lock keeps two listings of one seller from both taking the plan's slot.

**Probes:** `promoted_placements.sql` (the doors and who may use them), `promotion_delivery.sql` (what is
shown, counted, muted, paused and admitted, and the report), `promotion_billing.sql` (the pot, the daily
charge, the price, and a pay-when-it-sells sale).

## Quote requests and offers — [`00001177_functions_marketplace_quotes.sql`](../../../supabase/migrations/00001177_functions_marketplace_quotes.sql)

Decision #458. Every door is `SECURITY DEFINER` with `search_path = ''`. Each one locks the request
first, then its offer, and names who may act and from which state. Every refusal is
`Quote refused: <code>` (`23514`), which `QuoteBackendService` maps to a status and a field; the
age gate's `PM403` passes through. No door moves money.

| Door | Who | From | Effect | Notifies |
| :-- | :-- | :-- | :-- | :-- |
| `request_quote(p_blueprint, p_scope, p_budget_cents, p_currency, p_timeline, p_answers = NULL)` | an adult, not the seller or their team, not in a block with the seller (`PB403`, #749) | a published blueprint that is not a group session, no open request of theirs on it | a `sent` request addressed to the blueprint's seller, the buyer's answers to its questions kept (`answers`, Decision #522) | host `quote.requested` |
| `issue_quote(p_counterpart, p_blueprint, p_scope, p_deliverables, p_price_cents, p_turnaround_days, p_expires_in_days = 14)` | an adult seller, on their own published listing (never a group session), to an adult buyer who has written to them in a `dm` / `service_inquiry` thread | — | answers the buyer's open request on the listing (superseding its pending offer), else opens a host-issued request (`origin = 'host'`) born `answered` with this offer (Decision #522) | buyer `quote.offer_received` ("You have a quote") |
| `send_quote_offer(p_request, p_scope, p_deliverables, p_price_cents, p_turnaround_days, p_expires_in_days = 14)` | the host (adult) | `sent` / `answered` | a `pending` offer in the blueprint's currency; the previous `pending` one `withdrawn` + `superseded_by`; the request `answered` | buyer `quote.offer_received` |
| `withdraw_quote_offer(p_offer)` | the host | a `pending` offer | `withdrawn` | buyer `quote.offer_withdrawn` |
| `decline_quote_request(p_request, p_reason)` | the host | `sent` / `answered` | `declined` + reason; a `pending` offer `withdrawn` | buyer `quote.declined` |
| `accept_quote_offer(p_offer, p_deadline_bonus DEFAULT NULL)` | the buyer (adult) | an unexpired `pending` offer on an `answered` request | offer and request `accepted`; ONE `one_off_service` line in the buyer's default personal basket (`metadata.quoteOfferId`, `fundingScope: whole_project`, `deadlineBonus`: the buyer's deadline-bonus choice, #582 (a); NULL keeps a live line's). Idempotent: returns the live line, re-adds a removed one, refuses `already_ordered` once a line was paid for and `offer_expired` once the accepted offer is past `expires_at` (Decision #491) | host `quote.offer_accepted` (first accept only) |
| `decline_quote_offer(p_offer)` | the buyer | an unexpired `pending` offer | `declined`; the request stays `answered` | host `quote.offer_declined` |
| `withdraw_quote_request(p_request)` | the buyer | `sent` / `answered` / unpaid `accepted` | `withdrawn`; a `pending` offer `declined`; the accepted offer's live basket line removed (soft) | host `quote.withdrawn` |

Refusal codes: `not_signed_in`, `quote_not_found` (a stranger and a missing id alike), `not_your_move`,
`not_open`, `listing_unavailable`, `own_listing`, `scope_required`, `budget_invalid`,
`currency_required`, `timeline_too_long`, `already_open`, `too_many_deliverables`,
`deliverable_too_long`, `price_required`, `turnaround_invalid`, `expiry_invalid`, `offer_expired`,
`already_ordered`, `offer_not_accepted`, and since Decision #522 `group_session`, `answers_invalid`,
`buyer_unavailable`, `buyer_restricted`, `not_your_listing`, `no_conversation`, `terms_mismatch`,
`terms_frozen`, `record_kept`, `too_many_cards`.

**The record (Decision #522).** Every offer write goes through `fn_quote_put_offer` (shared by
`send_quote_offer` and `issue_quote`). `fn_quote_terms(offer)` is the offer's canonical terms
(offer, request, listing, seller, buyer, scope, deliverables, price, currency, turnaround, expiry and
issue instants in UTC); `fn_quote_hash(terms)` its hex SHA-256. `trg_quote_offers_stamp` writes
`terms_hash` from the row on insert, after `trg_quote_offers_mask_protected` has masked its scope and
deliverables (a quote is a marketplace pair's words, `comms.fn_pair_mask_scope`; PRD-D21, Decision
#750), so the hash is of the terms as stored. Every door then calls `fn_quote_event(request, offer, kind,
detail)`, which appends one `quote_events` row with the offer's terms and hash and posts a quote card
(`comms.dm_messages` with `quote_event_id`, sent as the mover) into the pair's `dm` /
`service_inquiry` thread, opened if they have none (`fn_quote_thread`; a buyer's first ask opens it as
an inquiry about the listing; a quote on the pair's existing thread re-arms its marketplace window
between unconnected people, T&S P2b). Auto-replies never answer a quote card.

**Reads.** `get_quotes_with(p_counterpart)` returns every request between the caller and one person
in either role, newest first and at most 20. Each entry carries the caller's `role`, `origin`, the
buyer's `answers` and the `intake_fields` to label them (the questions as they were when the request
was sent, `fn_intake_fields_at`, Decision #780), the listing (slug, title,
currency, delivery model, `free_revisions`), `offers_sent`, the current offer (the `pending` or
`accepted` one, else the latest, with `expired` derived: a `pending` offer, or an `accepted` one not
yet paid for, past `expires_at`, Decision #491; and its `terms_hash` with `terms_intact`, the stored
hash compared to the terms re-hashed now), the request's `history` (its last 30 events), the buyer's
live `basket_item_id` and `ordered`. `get_quote_cards(p_events uuid[])` (Decision #522) answers, for
up to 100 event ids the caller is a party to, the move (`kind`, who moved, when), the terms and hash
as they stood, and the offer's and request's state now (`superseded`, `expired`, `ordered`,
`terms_intact`); ids the caller is not a party to are left out. Notices link the host to `/catalogue?view=clients&client=@buyer` and
the buyer to `/messages/dm-host` (`fn_quote_link`).

**Checkout's terms.** `fn_quote_offer_terms(p_offer, p_basket_item)` is internal to
`finance.place_wallet_order`, as the buyer, after that function has checked the same in checkout's
own words (`database/finance/Functions.md`, Decision #491), so these refusals are its backstop. It
refuses unless the offer and its request are `accepted`, the offer is not past `expires_at`
(`offer_expired`), the offer's terms still hash to its `terms_hash` (`terms_mismatch`, Decision #522),
the line is a live line in the caller's personal basket carrying this offer, and no other line has
bought it. It returns
`{offer_id, quote_request_id, blueprint_id, brief, answers, terms_hash, target_date (today + turnaround), price_cents, currency, terms}`.
After the order line is written, `fn_quote_paid(p_offer, p_order_line, p_project, p_escrow)` records
the `paid` event with the engagement it funded.
`terms` is a one-row array in `fn_blueprint_stage_terms`' shape (one Standard, locked stage at the
offer's price, its deliverables the stage checklist), which `fn_buy_scoped_service`'s `p_terms`
writes through.

`EXECUTE` (`00002510`): the eight doors (with `issue_quote`) and the two reads (with
`get_quote_cards`) go to `authenticated` and `service_role`. The helpers (`fn_lock_quote`,
`fn_lock_quote_offer`, `fn_quote_party_name`, `fn_quote_link`, `fn_notify_quote`,
`fn_quote_listing_title`, `fn_quote_basket`, `fn_quote_offer_line`, `fn_quote_terms`, `fn_quote_hash`,
`fn_quote_thread`, `fn_quote_event`, `fn_quote_put_offer`, `fn_quote_paid`) and `fn_quote_offer_terms` go
to `service_role` only; the two trigger functions to nobody.

**Verified by execution:** `supabase/probes/quote_offers.sql`, in one rolled-back transaction. Only
the host answers. A stranger can neither price nor read a request. Revisions supersede. An expired
offer can be neither accepted nor declined. Accepting makes exactly one basket line: idempotent,
re-added after a removal, and a second line written by hand is refused. The terms are read by the
buyer and that line only, and refused once paid for. Every decline and withdrawal is covered, with its
notice and link. Both sides' reads and the pipeline's offer price are checked.
`supabase/probes/quote_evidence.sql` (Decision #522, 47 checks): the stamped hash equals the terms
re-hashed; no role rewrites an offer's terms or hash, deletes an offer or a request, or changes or
appends an event by hand; every move is one event and one card sent as the mover; a stranger reads no
card and a client cannot forge one; `issue_quote` is refused without a conversation and on another's
listing, and otherwise opens a host-issued request born `answered` with its card in the buyer's
thread; the buyer's answers ride the request and the basket line with the accepted hash; a group
session takes no request. `quote_checkout.sql` pays an accepted offer through the new link and event.

## Public copy refused at the floor (`00001895`, T&S P2a, Decision #634)

`trg_service_blueprints_public_copy` (`security.tg_refuse_public_pii`) holds a service's `title`,
`description`, `description_text`, `deliverables`, and every string of its `stage_template`,
`team_roles`, `session_plan` and `intake_fields`, on every write. A refusal is `22023` naming the
column (DETAIL) with HINT `public_copy`, which the write service answers as a `422` on that field;
the functions are documented in
[security/Functions.md](../security/Functions.md#public-copy-refuses-contact-and-payment-details-00001001-ts-p2a-decision-634).
Probe:
[`supabase/probes/public_copy_refusal.sql`](../../../supabase/probes/public_copy_refusal.sql).
