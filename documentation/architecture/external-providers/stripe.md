# Stripe: financial and identity rails

Role, wiring, setup and runtime behaviour.

Part of [`external-providers.md`](../external-providers.md). Section numbers never change, so cite `external-providers.md §<n>`. The status marks (Shipped, Wired, Stub, Planned, Proposed) are defined there.

## 4. Financial and identity rails: Stripe

**Authority:** `SYSTEM_ARCHITECTURE.md` §Integration Blueprints 1, 1.1, 1.2 and 1.3; Decisions #125,
#126, #186, #191, #200 and #202; [`finance-model.md`](../../business/finance-model.md) for fees and
thresholds. This section covers operations. It does not restate the money rules.

### 4.1 Architectural role and wiring

Stripe is the fiat rail. **Projective is the ledger of record** (`finance.transactions`, append-only
for every role). The pattern is **Separate Charges & Transfers** on an **Accounts v2** platform:
connected accounts are `dashboard: "express"` with the **recipient** configuration, and the platform
is the fees and losses collector.

| Concern | File |
| :-- | :-- |
| Lazy client, key-shape validation, live-key boot guard, signature check | `packages/backend/core/stripe.ts` (`STRIPE_API_VERSION = "2026-08-26.dahlia"`, `npm:stripe@22`, `assertStripeKeyAllowed` called from `apps/web/server.ts`) |
| Object builders (PaymentIntent, Transfer, v2 Account, AccountLink, Identity session) | `packages/backend/services/finance/stripe-rails.ts` |
| Orchestration | `services/finance/PaymentBackendService.ts` · `live-payments.ts` |
| Webhooks | `services/finance/stripe-webhook.ts` ← `apps/web/routes/api/finance/webhooks/{stripe,stripe-v2}.ts` |
| Sweeps | `payout-sweep.ts` · `scheduled-deposits.ts` ← `/api/finance/cron/{payouts,deposits}` |
| Browser | `apps/web/features/payments/core/stripe-js.ts` (Stripe.js loaded on demand) · CSP in `apps/web/utils/csp.ts` |
| Zod SSOT | `@projective/types/finance` (`payments.ts`) |
| Database doors | `00001230`, `00001240` → [`database/finance/Functions.md`](../../database/finance/Functions.md) |
| Proof | `npm run smoke:stripe` · `supabase/probes/{ledger_immutability,pending_window,identity_payout_doors}.sql` |

### 4.2 Data contract

Projective stores **only opaque processor references**. Every money-moving call is keyed twice: by a
`finance.idempotency_keys` row, and by Stripe's own `Idempotency-Key`, which is derived from that
row.

| Table · column | Holds | Shape |
| :-- | :-- | :-- |
| `finance.inbound_payments.provider_ref` | PaymentIntent id | `pi_XXXX-XXXX` |
| `finance.processor_customers.customer_ref` | Customer id | `cus_XXXX-XXXX` |
| `finance.saved_cards.stripe_payment_method_id` | PaymentMethod id (never a PAN, expiry or CVC) | `pm_XXXX-XXXX` |
| `finance.payment_methods.external_ref` | Funding PaymentMethod, or Connect external account id | `pm_…` / `ba_…` |
| `finance.verification_cases.provider_ref` | Identity VerificationSession id, or a Connect account id | `vs_…` / `acct_…` |
| `finance.payouts.provider_ref` · `bank_payout_ref` | Transfer id · the connected account's Payout id | `tr_…` · `po_…` |
| `finance.chargebacks.provider_ref` | Dispute id | `du_…` / `dp_…` |
| `finance.idempotency_keys` | `stripe:<evt>` event claims and request keys | text |
| `org.freelancer_profiles.kyc_*` · `org.business_profiles.kyb_*` | Verdict **caches**, written only by processor doors | status + timestamps |

**Encryption.** None of these columns is a secret, so none is enveloped. Their protection is RLS
plus processor-only write doors (`apply_identity_event`, `sync_payout_account`, …). **Excluded by
rule:** any card data (PCI scope stays with Stripe Elements), any identity document or biometric,
and any bank number.

### 4.3 Setup runbook

**A. Environments.**

- Use one **Stripe sandbox** per non-production environment (`stripe sandbox create`) and live mode
  for production only.
- Never share a sandbox between staging and a developer machine: webhook destinations are
  per-account.
- Store test keys only in `.env.local` (Decision #125 (i)).

**B. Connect platform profile** (Dashboard → Connect → Settings):

1. Platform profile: **marketplace**, funds flow **Separate charges and transfers**, connected
   account type **Express**. Accounts v2 are created by API with `dashboard: "express"`,
   `configuration.recipient` requesting `stripe_balance.stripe_transfers`, and
   `defaults.responsibilities.{fees_collector,losses_collector} = "application"`. Never use the v1
   `type: "express"`.
2. Branding (name, icon, brand colour) for hosted onboarding and the Express dashboard.
3. Connected-account payouts: **automatic**. The bank-payout reconciliation reads balance
   transactions with the `payout` filter, which covers automatic payouts only (Decision #202).
4. Supported countries, matching `finance-model.md`'s launch markets.
5. The support email, phone and statement descriptor that Express onboarding shows.

**C. Identity** (Dashboard → Identity): activate it (an application review). Configure the session
builder (`identitySessionParams` in `stripe-rails.ts`) for **document + matching selfie with live
capture** (Level 2 liveness, `PRODUCT_SPEC.md` §Identity Verification). Set the shortest
verification-data retention that compliance allows. Stripe holds the images and Projective never
does.

**D. A restricted API key** (`rk_…`; Dashboard → Developers → API keys → Create restricted key). The
permissions below are derived from the SDK calls in `services/finance/*`. Grant nothing else.

| Resource | Access | Used by |
| :-- | :-- | :-- |
| PaymentIntents | Write | `paymentIntents.create` / `retrieve` (escrow, top-up, checkout, recurring) |
| SetupIntents | Write | `setupIntents.create` / `retrieve` (save a card) |
| Customers | Write | `customers.create` |
| PaymentMethods | Read | `paymentMethods.retrieve` |
| Transfers | Write | `transfers.create` / `list` (payouts, the stale sweep) |
| Balance transactions | Read | `balanceTransactions.list` with `Stripe-Account` (bank payout resolution) |
| Identity verification sessions | Write | `identity.verificationSessions.create` |
| Accounts (v2) and Account Links | Write | `v2.core.accounts.create` / `retrieve` · `v2.core.accountLinks.create` |
| Connect (act on connected accounts) | As required by the balance-transaction read | `Stripe-Account` header calls |

**E. Event destinations.** Three destinations, each pinned to API version `2026-08-26.dahlia`:

| # | Destination | Events from | URL | Events | Secret → env |
| :-- | :-- | :-- | :-- | :-- | :-- |
| 1 | Snapshot: account | Your account | `{APP_URL}/api/finance/webhooks/stripe` | exactly `HANDLED_STRIPE_EVENTS` (`packages/types/finance/payments.ts`) | `STRIPE_WEBHOOK_SECRET` |
| 2 | Snapshot: Connect | Connected accounts | the same URL (it verifies against either secret) | `account.updated` and the `payout.*` events of that list | `STRIPE_CONNECT_WEBHOOK_SECRET` |
| 3 | Thin events (v2) | Your account | `{APP_URL}/api/finance/webhooks/stripe-v2` | exactly `HANDLED_STRIPE_THIN_EVENTS` | `STRIPE_THIN_WEBHOOK_SECRET` |

The lists are not restated here. `npm run stripe:preflight` prints them and checks a hosted
account against them: one destination per row, or rows 1 and 2 as one destination with events from
both (`SYSTEM_ARCHITECTURE.md` §1.4, Decision #476).

**F. Payment method domains and the express-pay proof (CK6).** Apple Pay, Google Pay, Link and
PayPal appear in the checkout's Express Checkout Element only on a **registered payment method
domain**, in test mode as in live. Register every host that serves `/checkout/payment`: the apex,
`www` and every staging host (each subdomain separately). Checkout charges on the **platform**
account (Separate Charges & Transfers, Decision #125), so no domain is registered per connected
account. Stripe performs Apple's merchant validation itself, so there is no Apple Merchant ID or
CSR.

1. **Name the hosts.** Set `STRIPE_PAYMENT_METHOD_DOMAINS` to a comma-separated list. Unset, the
   task reads the host of `APP_URL`. Stripe cannot verify `localhost`, `*.localhost`, `*.test` or an
   IP: to test from a developer machine, use an HTTPS tunnel host.
2. **Dry run:** `npm run stripe:domains`. It lists each host, whether Stripe holds it, and each
   wallet's status (`active` / `inactive`, with Stripe's own `error_message`). It makes GET requests
   only and prints no key.
3. **Register (test mode):** `npm run stripe:domains -- --apply`. This registers a missing host and
   re-validates one whose wallet is inactive. It never re-enables a domain someone disabled, never
   deletes one, and a second run changes nothing. The task refuses a live key everywhere.
4. **Register (live), before go-live:** in the Dashboard (Settings → Payment method domains), add
   the same hosts. Stripe registers live domains in test mode too.
5. **Apple Pay's association file, only if Stripe asks.** The current API verifies Apple Pay
   without one. If a host's Apple Pay status stays `inactive` and its message asks for the file:
   1. Set `STRIPE_APPLE_PAY_DOMAIN_ASSOCIATION` to the body Stripe gives.
   2. Check that `/.well-known/apple-developer-merchantid-domain-association` answers it as
      `text/plain` with no redirect. It answers 404 while the key is unset.
   3. Run `--apply` again to re-validate.
6. **Prove each wallet on a hosted test-mode deployment** (`FINANCE_BACKEND_LIVE=true`, test keys,
   the event destinations of row E pointed at that host). Use a real card in each device wallet:
   Stripe returns a test token for it and charges nothing.
   - **iPhone, Safari, Apple Pay:** buy a product line at `/checkout/payment`. The page lands on
     `/checkout/confirmation?order=…` once, and the order appears in recent orders.
   - **Android, Chrome, Google Pay:** the same purchase, the same landing.
   - **PayPal** (offered only where the account and currency allow it): a desktop browser. Approve
     on Stripe's test page; the browser returns to `/checkout/payment` and lands on the confirmation
     once. Locally the same journey is
     `E2E_STRIPE_PAYPAL=1 npx vitest run --mode e2e apps/web/tests/e2e/express-return.spec.ts`, with `stripe listen`
     forwarding to the webhook route. The suite's stubbed journeys prove the return's race without a
     key.
7. **Record each run** as a row of the table below (date, host, device and browser, wallet, order
   id, result, who ran it). USER_FLOWS MK-23 flips to ✅ once each of the three wallets has a passing
   row on a hosted domain.

| Date | Host | Device · browser | Wallet | Order | Result | By |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| — | — | — | — | — | — | — |

**G. Platform balance.** Transfers need **available** platform balance (`SYSTEM_ARCHITECTURE.md`
§1.3, step 5). Set the platform's own payout schedule to **manual** (Settings → Payouts; Decision
#476 (a), ruled 2026-11-18). An automatic schedule pays out the whole available balance, and that
balance holds escrow longer than any settlement delay, so it would starve a later Transfer. Retained
fees are paid out by hand. `npm run stripe:preflight` fails any other schedule.

**H. Runtime.**

1. Set `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, the three webhook secrets and
   `FINANCE_BACKEND_LIVE=true`.
2. Set `DENO_ENV=production` before a live key. The server refuses to boot otherwise.
3. Provision the Vault secrets `CRON_APP_URL` and `FINANCE_CRON_SECRET`, so that
   `finance-sweep-stale-payouts` and `finance-recurring-deposits` run (§9.3).

**I. Verification.**

1. Run the manual checklist in `SYSTEM_ARCHITECTURE.md` §1.3 against the sandbox.
2. In live mode, run one end-to-end path: a team-owned card funds a stage, a team member's real
   connected account approves and withdraws, then refund it. Record the run in the decision log.

### 4.4 Identity (Level 2) and KYB (Level 3)

- **Level 2.** `POST /api/finance/identity/session` → `begin_identity_verification` (refused after
  `identity_sessions_per_day`) → a Stripe VerificationSession → the client secret goes to Stripe.js
  → the webhook runs `apply_identity_event` → the `kyc_status` / `kyc_verified_at` / `payout_ready`
  cache. A verified case never regresses.
- **Level 3.** `POST /api/finance/verify/kyb` → `startKybOnboarding` → Connect onboarding for the
  business → `account.updated` → `org.business_profiles.kyb_*`. KYB gates **spending** from a
  Business Wallet, never top-ups (Decision #248 (k)).
- **Sanctions screening (PRODUCT_SPEC §AML).** Stripe Identity verifies a document and a face. **It
  is not a sanctions screen.** Screening happens in Stripe's **Connect** onboarding. The
  payout-ready gate (`finance.fn_freelancer_payout_ready`) requires **both** a verified Identity
  case **and** a verified payout account, so every earner and every KYB'd business passes Stripe's
  Connect screening. Individual clients are exempt by rule. This control belongs to Stripe. If
  enterprise buyers need Projective-side screening evidence, a dedicated screening vendor is a
  Growth decision.

### 4.5 Development and production fallbacks

| Condition | Behaviour |
| :-- | :-- |
| `FINANCE_BACKEND_LIVE=false` | `/wallet` answers deterministic fixtures and an in-module store. Nothing calls Stripe |
| Gate on, key absent, malformed or `XXXX-XXXX` | 503, "payments are not connected here" |
| A live key (`sk_live_` / `rk_live_`) with `DENO_ENV` ≠ `production` | The server refuses to boot |
| `STRIPE_API_BASE` set, a **test** key, not production | Requests go to **stripe-mock**. stripe-mock has no `/v2/core/accounts`, so the smoke records Connect through the database doors |
| `stripe listen` | One `whsec_` per session. Put the same value in `STRIPE_WEBHOOK_SECRET` and `STRIPE_THIN_WEBHOOK_SECRET` |
| Development earning gate | Dev Context Switcher → Money → Earning gate → `POST /api/finance/verify/force` (404 unless `DENO_ENV=development`). It writes synthetic `vs_dev_…` / `evt_dev_…` / `acct_DEV…`, which withdrawals refuse |
| A test-mode event on a live deployment, or the reverse | Acknowledged and ignored |

```bash
docker run -d --name stripe-mock -p 12111:12111 stripe/stripe-mock
npm run smoke:stripe
stripe listen --forward-to localhost:3000/api/finance/webhooks/stripe --forward-thin-to localhost:3000/api/finance/webhooks/stripe-v2 --thin-events "v2.core.account[configuration.recipient].capability_status_updated,v2.core.account.updated"
```
