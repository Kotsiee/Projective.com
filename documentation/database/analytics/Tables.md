# analytics Schema: Tables

The `analytics` schema is the platform's **event substrate** and its pre-calculated daily rollups.
It was scaffolded by `0001_init_schemas.sql` and stayed empty until migration
`20260724110000_analytics_event_substrate.sql`, which landed it as the measurement layer beneath the
subscription / Standing / allowance systems.

Zod SSOT: **`@projective/types/analytics`** (`packages/types/analytics/events.ts`).

> **Why it exists.** Every allowance magnitude, entitlement cap and Standing threshold in the
> subscription system is an explicitly **tunable dial**, not a law — 15 proposals/week, the
> 2-per-10h cycle, the listing ladder, the rung thresholds. Those dials can only be re-fitted if the
> platform records what actually happened. Allowance grants and consumption, entitlement denials,
> rung transitions and achievement awards therefore all write here.

---

## 🗂 `analytics.event_catalogue`

The documented event vocabulary. Event **names stay `text`** (a new event must not require an enum
migration mid-feature) but every name the platform emits is registered here.

| Column          | Type                       | Notes                                                |
| :-------------- | :------------------------- | :--------------------------------------------------- |
| `name`          | text                       | PK. Dotted convention, e.g. `allowance.consumed`.    |
| `domain`        | text                       | `billing` / `standing` / `allowance` / `projects` /… |
| `description`   | text                       | What the event means.                                |
| `subject_kinds` | `analytics.subject_kind[]` | Which subjects this event may be attributed to.      |
| `property_keys` | text[]                     | Documented keys expected inside `events.properties`. |
| `is_active`     | boolean                    | Default `true`.                                      |

Seeded (`00005050_seed_reference_data.sql`) with the 15 events of the billing / allowance / standing
systems (see [Functions.md](Functions.md) for the emit contract), the `storage.*` / `link.*` asset
events, and the four **`discovery.*`** events: `discovery.search`, `discovery.impression`,
`discovery.click` and `discovery.rail_depth` (domain `discovery`). The discovery rows document a
stream that is **not** written to `analytics.events`: queries land in `search.query_logs` and the
rest in `search.interest_events` (see [../search/Tables.md](../search/Tables.md)), because they are
mostly anonymous and `fn_emit` is executable by `authenticated` only. They are the vocabulary those
tables roll up under and the typed `discovery.*` members of `KnownAnalyticsEvent`.

---

## 📈 `analytics.events`

The append-only substrate. **Append-only by discipline** — there is no `UPDATE`/`DELETE` policy, and
the only write path is `analytics.fn_emit`.

| Column          | Type                     | Notes                                                                           |
| :-------------- | :----------------------- | :------------------------------------------------------------------------------ |
| `id`            | uuid                     | PK.                                                                             |
| `occurred_at`   | timestamptz              | Default `now()`.                                                                |
| `name`          | text                     | Registered in `event_catalogue` by convention (drift is reported, not blocked). |
| `domain`        | text                     | Resolved from the catalogue when omitted; default `platform`.                   |
| `subject_kind`  | `analytics.subject_kind` | The entity the event is **about**.                                              |
| `subject_id`    | uuid                     | `NULL` only when `subject_kind = 'platform'` (CHECK-enforced).                  |
| `actor_user_id` | uuid                     | FK → `auth.users.id` (SET NULL). The user who **caused** it.                    |
| `project_id`    | uuid                     | FK → `projects.projects.id` (SET NULL). Optional project scope.                 |
| `value`         | numeric(18,4)            | Numeric payload lifted out of `properties` so rollups skip JSON extraction.     |
| `properties`    | jsonb                    | Default `{}`.                                                                   |

**Indexes:** BRIN on `occurred_at` (naturally correlated with physical order), btree on
`(subject_kind, subject_id, occurred_at DESC)` and `(name, occurred_at DESC)`, and a partial index
on `actor_user_id`.

> **Scale-out (deferred, deliberate):** monthly `RANGE` partitioning is the documented next step. It
> is a physical restructuring rather than an additive change, so it is left to a dedicated
> migration with human sign-off.

---

## 📊 `analytics.daily_rollups`

One row per `(day, metric, subject)`. A new breakdown never needs a new column — it goes in
`dimensions`.

| Column         | Type                     | Notes                                                                   |
| :------------- | :----------------------- | :---------------------------------------------------------------------- |
| `id`           | uuid                     | PK.                                                                     |
| `day`          | date                     | Rollup day.                                                             |
| `metric`       | text                     | e.g. `proposals.consumed`, `entitlement.denials`.                       |
| `subject_kind` | `analytics.subject_kind` | —                                                                       |
| `subject_id`   | uuid                     | Nullable (platform-wide rollups).                                       |
| `dimensions`   | jsonb                    | Optional breakdown (plan code, entitlement key, rung, CREATE category). |
| `value`        | numeric(18,4)            | The aggregate.                                                          |
| `sample_count` | integer                  | Rows behind the aggregate.                                              |
| `computed_at`  | timestamptz              | When the row was last written; a rollup re-run restamps it.             |
| UNIQUE         | —                        | `(day, metric, subject_kind, subject_id, dimensions)`.                  |

**Rollups are now written** for listings (Decision #217, C5). `analytics.fn_rollup_listings(day)`
([Functions.md](Functions.md)) writes one UTC day as `subject_kind = 'listing'` rows, run daily at
02:10 UTC by the job `analytics-listing-rollups` for the day before. `value` is the figure and
`sample_count` the rows or people behind it. Zod: `ListingRollupMetric` and
`LISTING_ROLLUP_DIMENSIONS` (`packages/types/analytics/events.ts`).

| Metric                      | `dimensions`  | Value                                                                                      |
| :-------------------------- | :------------ | :----------------------------------------------------------------------------------------- |
| `listing.impressions`       | —             | `search.interest_events` impressions of the listing's blueprint or product.                |
| `listing.clicks`            | —             | Its clicks.                                                                                |
| `listing.views`             | —             | Distinct sessions with a `view` event (kept by `search.trg_interest_events_view`: never the seller's own, at most one per visitor per 30 minutes). Summed over all days, it is `catalogue.listings.view_count`. |
| `listing.checkout_starts`   | —             | `finance.basket_items` added for it.                                                       |
| `listing.orders`            | —             | Distinct `confirmed` / `invoiced` orders placed that day with a line for it.               |
| `listing.gross_minor`       | `{currency}`  | Those lines' gross, in minor units, one row per currency.                                  |
| `listing.bookings`          | —             | Cohort memberships joined (session seats booked).                                          |
| `listing.booking_slot`      | `{dow, hour}` | Sittings held, by weekday (0 = Sunday) and hour in the seller's timezone.                  |
| `listing.query_impressions` | `{q}`         | Impressions per normalised search query, written only from **5 or more** sessions.         |
| `listing.query_clicks`      | `{q}`         | Clicks for the same queries.                                                               |
| `listing.cancellations`     | —             | Refunded or cancelled non-session lines (by the order's last change) + sittings cancelled. |

Nothing buyer-level is stored: a keyword under the 5-session threshold is never written (#217 flag
k), and the 20-denominator rate rule is applied where rates are derived (`rateOrNull`).

---

## 👁 `analytics.v_unregistered_events`

A catalogue-drift monitor: event names present in `events` but absent from `event_catalogue`, with
occurrence counts and last-seen timestamps. `service_role` only.

---

## 🏷 Enum

```sql
CREATE TYPE analytics.subject_kind AS ENUM (
    'user', 'freelancer', 'business', 'team', 'enterprise',
    'project', 'stage', 'ticket', 'listing', 'platform'
);
```
