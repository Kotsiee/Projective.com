# Internationalization, currency and localization

Direction, locale and currency resolution, the interface language and financial idempotency.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Internationalization, Currency & Localization

Projective is a currency-global, locale-aware, bidirectional application. The contract is resolved
from **one source of preference** (`org.user_preferences`) and applied at read time.

### Layout direction (RtL / LtR)

- The app supports **both** left-to-right and right-to-left layouts. Direction is chosen by user
  preference (`org.user_preferences.layout_direction` — `ltr` / `rtl` / `auto`) **independent of
  language**; `auto` falls back to the natural direction of the user's `locale`.
- **Where it is set and painted (Decision #151):** Settings → Language & region saves it
  (`PATCH /api/user/preferences`), applies it on the device at once, and records it in the `pj.a11y`
  cookie, from which `_app.tsx` server-renders `<html dir>` on the next request. **`auto` is resolved
  by the viewer's locale (Decision #156):** `localeDirection` (`@projective/types/org`) reads the
  script — an explicit script subtag wins (`-Arab`, `-Hebr`, `-Thaa` …), otherwise the language
  (`ar`, `he`, `fa`, `ur`, `ps`, `sd`, `ug`, `yi`, `dv`, `ckb` …) — so `a11yRootAttributes` writes
  `dir="rtl"` for a right-to-left locale and nothing for a left-to-right one, and the Language section
  re-applies it the moment the locale changes. See §The Settings engine.
- **Mechanism:** the resolved direction is written as the `dir` attribute on the document root; the
  UI mirrors automatically because the codebase already styles with **CSS logical properties**
  (`inline-size`, `inset-inline`, `margin-inline`, `padding-inline`, `border-inline-*`) rather than
  physical `left`/`right`. Under RtL, sidebars flip to the right, list affordances mirror, and
  scroll/anchor logic follows the writing mode — with **no app-side per-component overrides**.
- **Migration target:** any remaining hardcoded physical-direction rule (`left:`/`right:`/
  `margin-left`/`text-align: left`) is a bug to convert to its logical equivalent. The RtL/LtR
  **token contract** is `DESIGN_SYSTEM.md` §A.6; UI implementation is a later pass (this is the
  contract).

### Locale & currency resolution

- `org.user_preferences.locale` (BCP-47, default `en-GB`) drives language, number/date formatting,
  and the `auto` direction fallback.
- **Money is stored in origin currency, displayed in the viewer's.** Stored/settled amounts are
  never converted. A **presentational currency-conversion service** resolves display figures at read
  time: it reads the viewer's `preferred_display_currency`, applies the **latest**
  `finance.fx_rates` row, and formats to locale — a pure read-model transform that touches no ledger
  row. The rate used at **commit** (settlement) is a separate, snapshotted value (`fx_*` columns)
  and is authoritative for money movement. See `finance-model.md` §11.

#### The implemented pipeline

One engine, one component, one direction. `rate` always converts BASE into QUOTE
(`amount_quote = amount_base × rate`), stated once in `@projective/types/finance/fx.ts` and never
re-derived — a caller that divides by a forward rate and one that multiplies by its inverse disagree
in the last minor unit, and a figure that changes with which direction the caller asked in is worse
than one that is merely stale.

| Layer | Owner | Responsibility |
| :-- | :-- | :-- |
| Rates | `finance.fx_rates` (+ a seeded floor, both directions) | Append-only observations. `FxService` is the only reader, as `anon` (public reference data), in one query through `finance.v_fx_rates_current` (each pair's newest row, FA C20, Decision #588 (a)). It reads only the rows quoted against the platform base (GBP), so the seeded inverse pairs are never read (FA (s)). |
| Engine | `@server/services/finance/FxService.ts` | One GBP-based table, re-based for any other base by one division through the pivot (`rebase`), cached 15 min in **the shared tier** with a per-isolate memory fallback. There are no fixtures: `fx-fixtures.ts` is deleted (FA (s)). `convertAmount()` returns the value **and** its `asOf` snapshot instant. Never throws; an unresolvable pair returns the ORIGIN unchanged. |
| Preference | `org.user_preferences.preferred_display_currency` / `locale` | Stamped into the JWT by `custom_access_token_hook`; a guest's choice rides the `pj.currency` cookie so SSR can read it. The order is GBP-first (`resolveDisplayPreferences`, `utils/currency-resolution.ts`, Decision #674): the account's claim → `pj.currency` → the edge's country header (`x-vercel-ip-country`, `cf-ipcountry`, `x-country-code`; in development the Dev Context Switcher's `requestCountry`, cookie `pj.dev.geo`) → `pj.region` (the country this browser's time zone, then languages, suggested on an earlier visit, written by `CurrencyBridge`, which also re-draws the visit that wrote it) → the first `Accept-Language` tag that names a region (a bare language never picks one, #433) → GBP. The locale is the account's, then `pj.locale`, then `en-GB`. `ctx.state.currency.source` names the step that answered. The footer's `FooterPreferences` writes `pj.currency` / `pj.locale` (and the account when signed in). Sign-up seeds the same hint from `navigator.languages`. `PATCH /api/user/preferences` writes it under RLS. |
| Billing currency | `billingCurrencyOf` · `currencyForCountry` (`@projective/types/finance`) | The currency a buyer is CHARGED in (Decision #435): the billing country's, clamped to the nine settlement currencies, else GBP. Never the display preference (ruling M5 (b)); a conversion quote bridges it to the order's currency (`finance.quote_fx_conversion`). |
| Request scope | `apps/web/utils/currency-context.ts` | Resolves the request's `(currency, locale, table)` and carries it through the whole render via `AsyncLocalStorage`. |
| Presentation | `@projective/ui/display` `MoneyView` | Renders it. Formats with `Intl.NumberFormat` on the viewer's locale; discloses the origin inline when the currencies differ. A charge is `exact`: printed as given, never converted or swept, with what it was listed at as its `reference` (Decision #435). |

**Why `AsyncLocalStorage` and not a context provider or a module signal.** Both alternatives were
tried and measured. A Preact context provider at the document root is **not** visible to a server
component deeper in the page — an island boundary sits between them and island subtrees render in a
pass that does not carry the outer context (an app-side probe beside a price returned `null` while
the same probe directly under the provider returned the real value). A module-level signal is
visible everywhere but is shared across concurrently-rendered requests, so one viewer's currency
could change what another is midway through rendering. `AsyncLocalStorage` is request-scoped and
survives every `await` and every render pass, so it has neither failure. The context provider is
still mounted as the first, portable link in the chain; the ambient resolver is the backstop.

**Switching currency does not reload the page.** A change writes the shared signal store (which
re-renders every figure inside a hydrated island), sweeps every server-rendered `[data-money]` node
in the document from its own immutable origin attributes, persists to `localStorage` + the cookie,
then PATCHes the durable preference and reconciles against what the server actually stored. The
sweep converts from the ORIGIN every time, never from the previous conversion, so flipping
GBP → EUR → GBP returns the exact starting figure rather than one rounding away from it.

### Interface language (`@projective/i18n`)

The words of the interface come from `packages/i18n` (Decision #717). **Not wired yet:** no route,
layout or island reads it, and `_app.tsx` still writes `lang="en"`.

- **Two vocabularies, one preference.** A _dictionary_ locale (`LocaleCode`, 11: `en-GB` · `en-US` ·
  `en-CA` · `fr-FR` · `fr-CA` · `es-ES` · `es-419` · `de-DE` · `it-IT` · `pt-PT` · `ar`) decides the
  words. The stored `locale` above stays a _formatting_ locale, and `dictionaryLocaleFor()` derives
  the dictionary from it (`es-MX` → `es-419`, `pt-BR` → `pt-PT`, `ar-AE` → `ar`, `nl-NL` → `en-GB`).
  Numbers and dates keep the formatting locale. No column is added.
- **Fallback chain.** A regional dictionary falls back to its language's base, and every base falls
  back to `en-GB`: `fr-CA` → `fr-FR` → `en-GB`, `es-419` → `es-ES` → `en-GB`, `en-US` → `en-GB`.
  `resolveCatalog` deep-merges the chain over `en-GB`, which is the schema: a key it lacks is dropped,
  and a plural message is replaced whole, never mixed across languages.
- **Type-safe keys.** `TranslationKey` is every dotted path of `en-GB.json`; a plural key requires a
  numeric `count`. A misspelt key fails `deno task check`.
- **Formatters never write money.** `@projective/i18n` formats numbers, percentages, lists, dates,
  times and relative times, and refuses `style: "currency"`. A price is `MoneyView`'s (above).
  Dates honour the `date_format` override through `formatDateValue`; direction delegates to
  `resolveLayoutDirection` (§Layout direction).
- **Server and client.** `@projective/i18n/dictionaries` (`i18nFor(preferences)`, `catalogFor`) is
  server-side and loads every dictionary. `@projective/i18n` and `@projective/i18n/hooks` load none.
  `useT()` reads a provider, then the host's ambient resolver (server rendering, as the currency
  context does), then the live client signal (`setI18n`), then the page's
  `<script type="application/json" id="pj-i18n">` payload (`I18n#payload`).
- **Development workflow.** Only `en-GB.json` must be complete; every other file is a sparse
  overlay. `deno task i18n:audit` prints each locale's coverage and fails on a structural fault (a
  key `en-GB` lacks, a wrong kind, malformed plural forms, an empty message, a foreign
  `{placeholder}`); `--min <percent>` also fails low coverage.

### Financial idempotency

Every money-mutating operation is idempotent: the service presents an operation key recorded in
`finance.idempotency_keys` (paired with Stripe's `Idempotency-Key`), so a retried request or
redelivered webhook replays the stored result instead of re-executing. This is a hard requirement
for any code path that moves money.

Three key namespaces share the table (Decision #125): a caller's attempt key for a wallet movement
(`transfer:<uid>`, `distribute:<uid>` scopes) or a card payment (`card_payment:<uid>` — the same key
also names the Stripe PaymentIntent, `projective:payment_intent:<payment id>`), and
`stripe:<evt_id>` (scope `stripe.webhook`) for every processed Stripe event, claimed in the same
transaction as the event's effects so a delivery that failed half-way is simply processed again.

**Retention** (audits/finance.md L8): `finance.fn_sweep_idempotency_keys` (pg_cron
`finance-sweep-idempotency-keys`, daily at 04:27) deletes a key 30 days after its `expires_at`. It
never deletes a Stripe event claim: those guard replays and carry the reconciliation outcomes
`finance.v_ops_unledgered_payments` reads, and they follow the webhook delivery ledger's own
retention (`finance-model.md` §17, not built yet).
