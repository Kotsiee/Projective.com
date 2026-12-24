# Backend services: checkout, workspaces and settings

The four-step checkout, the team and business console, and the settings engine.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Basket, Checkout & Orders — the four-step flow

The universal basket and the four-step `/checkout` are **three fat services**, all
`services/finance/` and all live, like `/wallet`: the basket, its lines and the checkout session read
and write the RLS-scoped `finance.baskets` / `basket_items` / `saved_cards` / `buyer_details` rows as
the caller, whatever `FINANCE_BACKEND_LIVE` says. What moves money is behind it, through the one
chokepoint (`money-gate.ts`; §Catalogue services, the `WalletBackendService` paragraph): placing an
order, filing an approval request and changing the invoicing terms answer 503 while it is off.

| Half | Client (thin) | Routes (thin) | Service (fat) |
| :-- | :-- | :-- | :-- |
| The basket | `BasketService` | `/api/basket/{index,item,move,promo,lists,owners}` | `BasketBackendService` |
| The flow | `CheckoutService` | `/api/checkout/{session,create,details,approval,order,calendar/[orderId]/[lineId]}` | `CheckoutBackendService` |
| The wallet of cards | `CardsService` | `/api/cards/{index,[id],default}` | `CardsBackendService` |

`approval` is a business checkout's "Request approval" (Decision #243): it files a spend request
bound to the basket through `wallet-actions.fileSpendRequest` → `finance.request_spend_approval` —
the one door `/wallet` files through too — with the amount computed server-side from the named
lines, and answers the fresh session in the page's deep-link scope (`preselect`) with a sentence. A
PC409 that the session does not show as the member's own is another member's request on the shared
basket and answers 409 saying so; a "needs no approval" the session disagrees with answers 409 too.
The spend pre-flight (`live-buyer.spendPositionFor`) reads what the database's gate reads: the
envelope rolled at `resets_at` and the platform threshold behind a wallet's NULL one. Database
refusals at Pay map to blockers in `checkout-refusal.ts`; a business refusal carries its `gate` so
the surface words it from the business refusal map.

Cross-boundary shapes are the Zod SSOT at **`@projective/types/finance`** — `basket.ts` (items,
lists, the `BasketLists` projection), `checkout.ts` (the session context, `CheckoutTotals`,
`CheckoutBlockerCode`, `CreateCheckout`), **`buyer.ts`** (`PostalAddress` · `DeliveryDetails` ·
`PersonalBilling` / `BusinessBilling` · `BillingContext` · `MonthlyInvoicing` · `BuyerDetails` +
the completeness predicates `missingBuyerFields()` / `buyerDetailsComplete()`), and **`order.ts`**
(`Order` · `OrderPage` · `OrderLine` · `FulfilmentKind` + `fulfilmentKindOf()` · `OrderInvoice` ·
`TaxBreakdown` · `CalendarLinks` + `calendarLinksFor()` / `buildIcsCalendar()`).

**Two reads were added for the flow's new steps, and both are projections, not new storage.**

- **Buyer details** — `CheckoutBackendService.details(query)` and `saveDetails(input, query)` over
  `services/finance/buyer-fixtures.ts`. `saveDetails` returns the refreshed **session** alongside the
  saved record, so a save that clears the `missing_details` blocker updates the gate in one round trip
  instead of leaving the client to re-derive it.
- **Orders** — `CheckoutBackendService.order(query)` over `services/finance/order-fixtures.ts`, whose
  `createOrder()` is called from `create()` so `CheckoutResult.orderId` is finally non-null (this is
  what closes §8 Decision #68 flag (g)). The confirmation step is therefore a **GET over the order
  projection, never a re-POST of `create()`** — the idempotency ledger is a process-local `Map` with
  no TTL, so a page that re-charged on refresh would work in dev and double-charge in production.

**The ICS route is the one exception to the JSON envelope.** `/api/checkout/calendar/[orderId]/[lineId]`
returns `text/calendar; charset=utf-8` with a `content-disposition: attachment` filename and
`X-Content-Type-Options: nosniff`; it is reached by a plain anchor `href`/`download`, not through
`apiFetch`. It delegates to the SSOT's `buildIcsCalendar()` — there is no second RFC 5545 builder.

**All money arithmetic stays server-side and single-pathed:** `basketSubtotal` → `applyDiscounts` →
`platformFeeFor` → `checkoutTotals`, executed by the fat service, which wraps integer minor units into
`MoneyView`s the client only renders. No `toFixed`, no `Intl.NumberFormat` and no `reduce`-over-prices
in any island. `create()` is idempotent on its `idempotencyKey` and **re-verifies `expectedCharge`** —
the session's `buyerCharge`, amount and currency: the order total in the listings' own currency, or
its price in the buyer's billing currency, at which `create()` itself locks the conversion quote in the
same request as the charge (Decisions #435, #730: a figure the rate has moved off is refused
`price_changed` naming the new one, and a door that says why it cannot convert `quote_expired`) —
against a freshly computed charge, so a client-supplied figure is never accepted on trust; the display total is
never part of that check, because a rate that moved changes what the buyer reads, not what they pay
(audits/finance.md C8), and a page that sends no `expectedCharge` is refused `price_changed` and told to
reload. Every refusal — a promo beside a ticket, revision, seat or session line (`promo_not_applicable`,
CO8), lines in two currencies, a card the owner does not hold — comes before the processor or an order
door is called; a PC409 `price_changed` / `promo_exhausted` / `payment_in_progress` from a door is its own
blocker, and `payment_in_progress` keeps the page's attempt key (CO11). The voluntary
`processingContributionMinor` is refused above zero on every route until one accepts it.

**No server capability guard**, for the same reason as `/catalogue` and `/files`: the `(dashboard)`
middleware bounces guests, the deferred `finance.*` RLS is the real gate, and a server-side capability
bounce would make half the Dev Context Switcher unreachable (the switcher is a client seam the server
cannot see). The ten checkout dev axes travel as validated `sim*` query params (`BasketSim`, parsed by
`services/finance/basket-query.ts`) and are ignored on the live path.

**Platform fees — one formula per fee, one rounding rule (§8 Decisions #187 and #764, closing #68(b)).**
The rules are `finance-model.md` §1.1, §1.2 and §16.4; every fee truncates, never rounds.

- **The stage commission** is worked out once, at release, by `finance.fn_charge_escrow_fee`: the terms
  from `fn_fee_terms` (the payer's negotiated rate, else `platform_fee_tiers`, else the flat
  `platform_fee_bp`), the position from `finance.client_seller_totals` (what this client had already
  released to this seller in this currency), the amount from `fn_stage_fee_minor`. The pair's row is
  locked first, so two releases of one pair price one after the other; a door that settles several
  tickets locks every pair in one order (`fn_lock_fee_positions`). `escrows.platform_fee_cents` is 0
  until then, so no hold, quote or order line may read it as a fee to come.
- **The client's service fee** is set at the hold (`fn_client_fee_minor` → `escrows.client_fee_cents`)
  and follows the escrow out: `trg_escrow_client_fee_exit` keeps the earned share and returns the rest to
  the payer (`service_fee_refund`). Every funding door, quote and expected amount is the **whole** hold
  (`hold_total_cents` = price + deadline bonus + service fee).
- **The product commission** is `fn_sale_commission_minor` per order line, inside `place_wallet_order`.
- **The mirror.** `packages/types/finance/fee.ts` holds the same figures and formulas (`stageFeeFor`,
  `clientFeeFor`, `saleCommissionFor`, `buyerTotalFor`, `cardChargeFor`), pinned to the seed and to the
  database's vectors by tests. A service or component imports them; it never restates a rate. The buyer's
  side shows the service fee inside its total and no platform commission. `get_purchase_owner` still
  answers `platform_fee_bp`, the headline rate an order is stamped with.
- **What a surface may show.** A pair's released total and its position are the seller's own
  (`finance-model.md` §16.5): a service that reads them for a client-facing payload is a leak.

(Decision #68(a), "`authenticated` has no `USAGE` on
the `finance` schema", is **no longer true**: `00002500` grants it, and the finance policies have been
live since the 2026-09-23 ledger pass — see `database/finance/Policies.md`.)

## Teams & Businesses — the workspace console (live-only)

`/teams` and `/businesses` are **live-only** since 2026-09-28 (root `CLAUDE.md` §8 Decision #61),
like the profile: the fixture corpus (`workspace-fixtures.ts`), its six Dev Context Switcher axes and
the `WORKSPACE_BACKEND_LIVE` gate are gone. The fat `WorkspaceBackendService`
(`@server/services/workspace/`) is async, takes the caller's `ReadActor`, answers a guest `401`, and
reaches the database only through definer RPCs under the caller's JWT
([`../database/org/Functions.md` § The workspace console](../../database/org/Functions.md#-the-workspace-console-00001020),
[`../database/finance/Functions.md` § Workspace money governance](../../database/finance/Functions.md#-workspace-money-governance-00001210-13)).
Every write returns the RE-READ console so an island adopts the server's state. Four rules shape it:

- **One permission engine, two implementations that cannot drift.** The console's authority is
  three layers — a preset role, a custom role, per-member overrides — resolved as
  `role ∪ granted − revoked` over the one enum `org.workspace_capability`. `@projective/types/workspace`
  (`capabilitiesForKind`, `PRESET_GRANTS`, `roleRank`, `effectivePermissions`) decides what the
  console RENDERS; its SQL twin (`org.fn_kind_capabilities` / `fn_preset_capabilities` /
  `fn_preset_rank` / `fn_member_capabilities` / `fn_member_can`) decides what the database ALLOWS.
  `packages/types/workspace/workspace.contract.test.ts` reads the migration and pins the twin to the
  TypeScript (kind subsets, preset bundles, ranks, the reserved-handle list, the enum order). Every
  write RPC gates on a capability, never on a role name, and the hard rules — never your own row,
  only someone you outrank, never grant what you lack, exactly one owner who moves only by transfer —
  are enforced in SQL, with the islands merely echoing them.
- **Money authority is a projection, not a second editor.** `finance.vault_permissions` — what every
  money function enforces — is rewritten from the workspace capabilities by
  `org.fn_sync_vault_permissions` on every membership, role and override change and on every
  team/business wallet insert, and `finance.fn_has_vault_capability` additionally requires CURRENT
  membership. So a removed member cannot keep `withdraw`, and a new entity's owner can spend from
  birth. Deciding an over-limit spend is its own grant (`approve_spend`), because the owner-level
  `manage_members` also carries `withdraw`.
- **Raw facts in, presentation out.** `org.get_workspace_roster` / `get_workspace_detail` return ids,
  file ids, codes and instants; the fat service maps them onto the Zod SSOT once, resolving people
  through `org.get_party_cards` (`profile/party-cards.ts`) and pictures through
  `files.get_public_media` + `core/storage-url.ts`. Balances and ledgers are read under the caller's
  RLS with the wallet surface's own entity projection, never re-derived. The mapping also answers
  each viewer only what is theirs to act on: an activity line that moves money reaches only a
  viewer who may open Finance (`visibleActivity`), and every Draft-First setup step carries
  `actionable` from `canActOnSetupStep` (`@projective/types/workspace`) — the same right that opens
  the step's module, pinned by `module-registry-gates.test.ts`; a team's owner-verification step is
  the exception, actionable only for the owner (the read marks the viewer's own row against
  `owner_user_id`) and linked to their `/settings/verification`, and a `pending` verification is
  actionable for nobody — so the Overview's pure model
  (`features/workspaces/core/overview-model.ts`, Teams C1) never draws a control its viewer cannot
  use. The Overview's setup-hero dismissal lives in localStorage, so an inline pre-paint guard
  (`heroDismissGuard`, allowed by the `'unsafe-inline'` `script-src` in `utils/csp.ts`; a
  nonce-based policy must carry it) hides the band before first paint, and the island's first
  client render reads the same key and carries the same `data-hero-dismissed` mark: the boot module
  renders over the server's DOM and removes every attribute its tree lacks, so a mark set only by a
  pre-paint script is dropped at revive and the band flashes back.
- **A business's Overview and Finance (BU6, Decision #248).** The money band shows exactly when
  `canOpenFinance("business", caps)` holds (`contribute_funds` · `spend_funds` · `manage_finances`) —
  the same predicate the read answers `money_tiles` on (`v_sees_money`) and the Finance module opens
  on — and draws BB9's tiles per wallet currency (Available · Committed · Awaiting approval · Spent
  30d) with one wallet hand-off link; `WorkspaceDetail.finance` has no reader left in the app. The
  business setup steps come from the read's `setup` facts, which for a business add `funded` (any
  `add_funds` ledger row on its wallets — so the step stays done once the wallet is spent) and
  `limits_offered` (NOT `limits_plan_gated`: Business Pro's `pooled_wallet_full`, or the gates off);
  `setupSteps` leaves Set spending rules out without it, so a Business Free business walks invite ·
  KYB · Add money · publish. Add money (`fund`) is actionable for `contribute_funds` (the vault's
  `add_funds`), and the Overview points it at the wallet intent
  (`/wallet?w=business:<id>&do=top_up&back=/businesses/<handle>`). A business's Publish is not
  gated by its earlier steps: since Decision #713 it is, as a team's, the header band's commit on
  its Settings while draft (the Overview's setup step links there), and it publishes through the
  existing door (`POST /api/workspace/update` → `org.set_workspace_status`, `manage_settings`). The Finance module of either kind
  (Decision #722, replacing the business's `BusinessFinanceHead`) is the entity's wallet read
  server-side as the viewer: `consoleFinance` (`workspace-route.tsx`) asks `resolveWalletHome`
  (`wallet-ssr.ts`) for `w=<kind>:<id>` with the console's `?flow=` and `?currency=`, following at
  most one redirect and only to that same wallet, and the `FinanceScreen` island renders it, every
  later read and write through the wallet's own `/api/finance/*` doors (`WalletService`,
  `WalletDialogs`).
- **The acting context is written only by the switch RPCs.** (Its enterprise targets are listed by
  `GET /api/context/enterprises` → `ContextBackendService.enterprises`: owned or ACTIVE-member
  enterprises, archived excluded, filtered explicitly because the `org.enterprises` SELECT
  policy also admits platform admins to every row.) `security.session_context` is
  SELECT-only to clients; `POST /api/context/switch` → `ContextBackendService` calls
  `security.switch_session_context` (freelancer | business), `switch_team_context`,
  `switch_enterprise_context` or `clear_session_context` (back to personal), each of which re-checks
  the membership it names and upserts one slot (`ck_session_context_one_slot` makes a second
  unrepresentable). The access-token hook re-checks that membership at **every mint** and drops a
  stale context to personal — the stored context is a preference, never a grant — and the chrome's
  `role` is `admin` for the owner/admin presets, else `member`. After a switch the caller refreshes
  the session so the new claims are minted. The `/wallet?w=` scope stays a page-local view filter,
  distinct from this switch.
- **Calendar is another domain's read over the console's own facts (Decision #308); a team's
  Catalogue is the catalogue surface itself, scoped to the team (Decision #312).** The `[module]`
  route handler reads the Calendar server-side only for the module that shows one
  (`features/workspaces/core/workspace-ssr.ts`), from the detail it already resolved — never from a
  request. **Calendar** (both kinds): `ScheduleBackendService.entityCalendar({ projectIds, ref, title },
  actor)` reads each of the detail's projects (a team's also its engagements' projects, capped at 40,
  four at a time) through the same `readProjectCalendar` the project calendar uses, AS the viewer —
  so RLS decides which projects, meetings and deadlines exist for them — and folds them in the pure
  `scheduling/entity-calendar.ts` into one `CalendarPage` of the new read-only `entity` scope: events
  de-duplicated by id, each stamped with its `projectId` and linked to its project, `canCreate:
  false`. A project the viewer cannot see is absent; a project whose read fails fails the page (503),
  never a silently partial grid. A write on one of its events (RSVP, reschedule) is addressed to the
  event's own project scope, so the server re-resolves it exactly as on the project calendar.
  **Catalogue** (team only, Decision #312): `/teams/:teamHandle/catalogue`, `…/:slug` and
  `…/:slug/simulate` are static routes that re-export the `/catalogue` controllers. Every catalogue
  read and write scopes and checks ownership by the actor's context (`listing-scope.ts`
  `actingTeam`, `ownership.ts` `ownsListing`), so the team surface re-scopes the actor to the team
  (`teamSellerActor` in `workspace-ssr.ts`: `contextType: "team"`, `contextId` = the team), whatever
  context the session acts in, and only after the detail resolved (membership is the database's
  answer) and the registry lets the viewer open the Catalogue (`publish_listings`). Pages decide this
  through the team console's own `routeConsole` (`features/catalogue/core/seller-scope.ts`
  `routeSellerScope`: a non-canonical handle 308s with the path below the catalogue root kept, a
  withheld module 303s, a non-member 303s to the roster notice); the bands through the request
  memo (`pathSellerScope`); and every `/api/catalogue/*` route through `apiSellerActor`, which honours
  `?team=<handle>` only once `WorkspaceBackendService.detail` answers for the caller and the gate
  holds — a 401 stays a 401 so the client refreshes the session, a missing team and a non-member are
  one 404, a member without `publish_listings` a 403. The client adds `?team=` to every catalogue
  call a team page makes (`features/catalogue/core/api-scope.ts`, read from the tab's address at
  call time, the editor's beacon and the simulation's slot read included). The team is a hint the
  server verifies, never an identity: the token is unchanged, so RLS stays authoritative, and a
  listing write still answers to `catalogue.listings`' policies (an UPDATE only by the listing's
  creator).

Refusals follow one convention: an RPC raises `22023 '<field>: <reason>'`, which the service maps to
a 422 with `fieldErrors[field]`; `42501` → 403, `P0002` → 404, `23505` / `55000` → 409, `23514` →
422, anything else → 500 with a generic sentence (the real error is logged).

## The Settings engine — one taxonomy, two surfaces (Decision #151)

Settings exist in two places that must never disagree: a **contextual modal** any page opens
(`?settings=<section>`, a gear's `openSettings()`), and the **`/settings` console** (a middle-nav
lane + one page per section). Both are drawn from the same three pieces:

- **The registry** — `features/settings/core/settings-registry.ts`, pure and isomorphic: eleven
  sections (`SettingsSectionKey`, owned by `@projective/types/settings`) and every searchable entry
  with its label, keywords, `anchor`, `surface` (`modal` · `page-only` · `status-escalate`) and an
  optional `gate(ctx)` evaluated against the EFFECTIVE context (dev persona axes apply). Search,
  the modal's tree, the lane's tree, the attention marks and the phone drill-down all read it.
- **One read per section** — `resolveSettingsSection` (`core/settings-ssr.ts`) composes the services
  that already own each section's data (`SettingsBackendService` for identity + appearance,
  `EmailsBackendService`, `NotificationCenterBackendService`, `MessagingBackendService`,
  `ProfileBackendService`, `PaymentBackendService`, `IntegrationsBackendService`). The console page is
  server-rendered from it; the modal fetches the same payload from `GET /api/settings/[section]`.
- **One renderer** — `SettingsSectionView` draws a section on either surface. In the modal a
  `page-only` section (Scheduling — the weekly schedule is a matrix) and a `status-escalate` one
  (Verification and Integrations — their actions leave for Stripe or a provider's consent page) show
  their STATUS and one escalation into the console; nothing is ever hidden or disabled there.

**The hub and the account lifecycle (Decision #156).** `/settings` is a hub: an in-page search over
the registry (`searchSettings`, the same rule the lane and the modal filter with); "Needs your
attention"; a profile completeness tracker (the `org.fn_compute_profile_setup_progress` score and ONE
call to action to its suggested step, routed by `features/shell/core/setup-actions.ts`); and every
section as an interactive card that opens it, listing its matching settings as links while searching.
The attention FACTS grew three parts — `profile` (score, pending steps, next action), `billing` (saved
cards expired or expiring this month or next — `cardExpiryCounts` — and the plan's state) and
`security` (sign-in methods, whether another provider can be connected, and any scheduled erasure) —
still read once per request (`attentionFactsFor`) and turned into items by the pure `attentionItems`.
The lane, the hub's cards and the modal's tree all draw the same **dot badge** per section (shape per
tone: a filled dot, a ring, a square), the modal reading the facts from `GET /api/settings/attention`
through the `useAttention` hook. Account composes three new services: `AccountLifecycleBackendService`
(the handle policy, giving up the freelancer profile, deleting the account, cancelling — all over the
`00001060` definers in the caller's JWT, plus `sweepDue` for the scheduler), `IdentitiesBackendService`
(GoTrue identities: the list from `auth.getUser`, provider availability from GoTrue's own
`/auth/v1/settings` cached five minutes, a link as a PKCE `linkIdentity` whose verifier alone leaves as
a cookie and comes back through `/api/auth/callback`, an unlink over REST refused for the email
identity and the last sign-in method; linking needs `[auth] enable_manual_linking = true`) and
`PlanBackendService` (the held plan or the free default, read-only). A fourth, `DataExportBackendService`
(Decision #450), files a request for a copy of the person's own data and mints its download link per
read over the `00001061` definers in the caller's JWT, and its `sweep` is the `account-data-exports`
job: claim, collect 15 domains through `security.collect_data_export`, map each through a pure
collector (`data-export-collectors.ts`) into its versioned `@projective/types/org` schema, ZIP them
(`data-export-archive.ts`, `fflate`) into the service-only `data_exports` bucket, settle, and remove
archives past their 7 days. Language reads and writes the new
`date_format` column in its own statement so an older database degrades to "follow the locale". The
dev `accountLifecycle` axis substitutes the handle policy or the lifecycle answers, and the dev
`erasureCheck` axis how an erasure asks the person to confirm it is them (Decision #743).

**Islands stay dumb.** The modal host and the console islands only `fetch` `/api/*` through
`SettingsService`; every write is an existing or new thin route over a fat service. The modal's
twelve sections are a lazily-imported module (also their stylesheet carrier), so a page that only
renders a gear never ships them. The URL contract (push on open, replace between sections, strip on
close, `fClientNav: false` on every entry) is in `ROUTING.md` §Settings engine.

**Appearance paints from the first byte.** `org.user_preferences` gained `contrast` · `font` · `cvd` ·
`motion` (the theme column already existed). The durable copy is the row; the **`pj.a11y` cookie**
(`utils/a11y-context.ts`, not HttpOnly — it carries no authority) is its per-device mirror, read by
`routes/_middleware.ts` into `ctx.state.a11y` and written by `_app.tsx` onto `<html>`
(`data-contrast` · `data-font` · `data-cvd` · `data-motion` · `data-transparency` from
`ui_settings.reduce_transparency`, Decision #804, plus `dir` — the document direction rides
the same cookie because a mirrored relayout after paint is a full reflow — plus the keyboard half of
`ui_settings`, Decision #371: `data-tooltip-shortcuts="on"`, which `@projective/ui` Tooltip reads before
drawing a shortcut, and `data-shortcuts-off`, the space-separated ids every shortcut listener checks
through `shortcutOn()` at keydown). Only overlays that are ON
become attributes, so the OS `prefers-contrast` / `prefers-reduced-motion` queries still apply under
`standard`. `hydrateConfigFromDom` reads those attributes back into the design-system store, so
hydration never repaints the defaults. A change applies in this order: the store (same frame) → the
cookie → `LocalKeys.A11Y_PREFERENCES` (a pre-paint script restores a cleared cookie from it) →
`PATCH /api/user/preferences`, whose response re-sets the cookie. The appearance columns are read and
written in statements of their own, never beside the display currency, so a database that predates
them degrades Appearance to "this device only" instead of breaking the currency switcher.

**Keyboard.** `/` focuses the modal's settings search and the hub's on the console root, unless the
target is editable; the `/settings` lane's search answers Ctrl/Cmd+Shift+/ like every lane's
(`features/shortcuts/core/shortcut-host.ts`, Decision #418); Enter in the search opens the best
match and moves focus INTO it; the tree is `TreeNav` (one tab stop, arrows, Home/End). `Cmd/Ctrl+K`
is left to the command palette.
