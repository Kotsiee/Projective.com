# API routes: operator

The dispute desk, the reviewer desk, the ledger page and two-step resets.

Part of [`ROUTING.md`](../ROUTING.md). Section names never change, so cite `ROUTING.md §<section>`.

## Operator dispute desk (Decision #212)

`/admin/disputes` (`routes/(dashboard)/admin/disputes.tsx` → `features/admin/routes/DisputeDeskScreen.tsx`)
is the platform operator's dispute queue. It lives under the reserved `admin` segment (`RESERVED_HANDLES`,
`org.fn_is_reserved_handle`), so no handle can shadow it and a bare `/admin` is a 404. **The queue read
is the gate:** `finance.list_disputes_for_review` refuses anyone but `security.is_admin()`
(`ops.admin_users`) and the controller turns that refusal — or no session, or no live database — into a
**404**, so a non-operator never learns the desk exists and never receives a ruling control. A case
is **never a URL**: it opens in a dialog over the queue and is read and ruled through the API by id
(Decision #88 — a uuid does not route, and disputes carry no opaque slug). PRODUCT_SPEC's party-facing
`/disputes` pages remain unbuilt; a party reads their case in the session sidebar, or a ticket's case in
its ticket view (`?tkv=`), where the case dialog is the ticket chain's `dispute` frame: it replaces the
ticket and keeps `?tkv=`, so the case itself has no address of its own (PROJECTS EX2). In development the
Dev Context Switcher's `operatorDesk` axis (`pj.dev.operator`) renders sample cases instead; it grants
nothing.

## Operator reviewer desk (T&S R3, Decision #632)

`/admin/reports` (`routes/(dashboard)/admin/reports.tsx` → `features/admin/routes/ReportsDeskScreen.tsx`)
is the platform operator's review queue for `ops.reports`, under the same reserved `admin` segment.
**The queue read is the gate:** `ops.list_reports_for_review` refuses anyone but `security.is_admin()`
and the controller turns that refusal, no session or no live database into a **404**, exactly as the
dispute desk does. It has no query state: the status tab and the source / detector filters re-read
`GET /api/admin/reports` in place. A report is **never a URL**: it opens in a dialog over the queue and
is read and resolved through the API by id (Decision #88). In development the Dev Context Switcher's
`reportsDesk` axis (`pj.dev.reports`: auto · samples · empty) renders sample reports instead; it
grants nothing.

## Operator ledger page (FBP DB16)

`/admin/ledger` (`routes/(dashboard)/admin/ledger.tsx` → `features/admin/routes/LedgerHealthScreen.tsx`)
is the platform operator's read-only view of whether the books add up (Decision #337, ruling M2 (A)),
under the same reserved `admin` segment; a bare `/admin` stays a 404. It is a list of sections, each
one `LedgerHealthService` read: **Conservation** and **Wallet drift** (`finance.get_ledger_health()`)
**Escrow age** (`finance.read_escrow_age()`, MR7, Decision #473) and **Alerts**
(`ops.read_alert_deliveries()`, MR4, Decision #461), **AML signals** (`finance.read_aml_signals()`,
LG7) and **Unledgered payments** (`finance.read_unledgered_payments()`, MR3, Decision #464). **Every
read is the gate:** each
door refuses anyone but `security.is_admin()` (`ops.admin_users`), and the controller turns that
refusal, no session or no live database into a **404**, exactly as the dispute desk does. It renders
only once a read has answered (which proves the caller an operator); a section whose read failed
otherwise then says so in place, and with no answer at all the page is a 502. It has no query state.
Its one control is the Unledgered payments section's **Refund to card** (and a lookup by payment id or
`pi_…` for a top-up support agrees to return), which opens `CardRefundDialog`: it reads
`GET /api/finance/payments/[id]/refund` and commits `POST` to it (an operator door; 404 for anyone
else, a caller with no session included). The dialog is never a URL: a refund is a commit, not a
place (Decision #88). **Stripe** (`finance.read_stripe_reconciliation()`, MR5, Decision #460) is
the latest external reconciliation per balance currency and its open lines; each line's **Resolve**
opens `ResolveItemDialog`, which commits a note to
`POST /api/finance/reconciliation/items/[id]/resolve` (an operator door; 404 for anyone else) and
moves no money. **Journal** (`finance.get_ledger_health()`'s `journal` key, MR8b, Decision #463,
#607) is the shadow journal tied to the books per currency, its trial balance, the wallets drifting
from their subledger and the last 30 nightly journal checks; it has no control.

## Operator promotions report (Decision #770)

`/admin/promotions` (`routes/(dashboard)/admin/promotions.tsx` →
`features/admin/routes/PromotionReportScreen.tsx`) says how promoted listings are doing: slots filled and
why the rest were empty, what people did, the clicks that did not count and why, promotions by state, and
each category's room and price. Counts only; nobody is named. **The read is the gate:**
`marketplace.read_promotion_report` refuses anyone but `security.is_admin()`, and that refusal is a **404**.
`?days=7|28|90` picks the window (28 when absent or anything else). It writes nothing.

## Operator two-step resets (Decision #612)

`/admin/two-step` (`routes/(dashboard)/admin/two-step.tsx` → `features/admin/routes/TwoStepResetsScreen.tsx`)
lists the open requests of people who lost their authenticator, under the same reserved `admin`
segment. **The read is the gate:** `security.list_mfa_reset_requests` refuses anyone but
`security.is_admin()`, and that refusal, no session or no live database is a **404**, as on the dispute
desk. A request is **never a URL**: its **Reset…** opens a dialog that names the re-verification the
person's account needs (their payout account's KYC when they have a verified one, otherwise the
password and sign-in-address code the request carries), asks the operator to confirm it, and commits
`POST /api/auth/mfa/resets/[userId]`. No query state. In development the `operatorDesk` axis
(`pj.dev.operator`) renders sample requests here too; it grants nothing.

| Path | Method / body | Delegates to |
| :-- | :-- | :-- |
| `/api/finance/cron/stripe-reconcile` | `POST` (`?window_start=&window_end=`, both or neither) | The external reconciliation (job `finance-stripe-reconcile`, daily 04:05 UTC; FBP MR5, #460): `StripeReconciliationService.reconcile` reads the Stripe balance and its balance transactions (read-only), matches them to the ledger and records the run; an explicit window that was recorded replays and adds nothing (409 for one that does not chain). Bearer `FINANCE_CRON_SECRET`; **404** otherwise. |
| `/api/finance/cron/subscription-seats` | `POST` (`?limit=`, 1–200, default 50) | The seat sync (job `finance-subscription-seats`, every 5 minutes; SBP S4, #618 (4)): `seat-sync.ts` reads `finance.claim_subscription_seat_syncs`, sets each subscription's Stripe seat item (added, moved to the plan's seat Price, or removed at zero; prorated) and records the count (`finance.record_subscription_seats`). Bearer `FINANCE_CRON_SECRET`, else 404; 503 while payments are off |
| `/api/finance/reconciliation/items/[id]/resolve` | `POST` `{ note }` | `StripeReconciliationService.resolveItem` → `finance.resolve_stripe_reconciliation_item`: an operator resolves one reconciliation line with a note (who, when, why); moves no money. **404** to anyone but an operator, a caller with no session and an unknown item; 409 once resolved; 422 without a note. |
| `/api/finance/plans` (SBP S3, #252) | `GET · HEAD` `?plane=individual\|team\|business` (optional; an unknown value is ignored, never a 400) | `PricingBackendService.catalogue` → `finance.get_public_plan_catalogue()` (a definer granted to `anon`, since both plan policies are `authenticated`-only), on the anon client for a guest and the caller's JWT otherwise, kept 5 minutes per isolate: `{ ok, catalogue: { planes: [{ plane, audiences: [{ audience, plans: [{ code, label, tier, prices: { monthly?, annual? }, customPriced, includedSeats?, perSeat?, highlights }] }] }] } }`, every figure GBP minor units for `MoneyView` (`PricingCatalogueSchema`). A signed-in caller's answer adds `current` (`PricingBackendService.current`: the plan their acting subject holds, personal, team, business or enterprise; `null` when unreadable). `Cache-Control: public, max-age=300` for a guest, `private, no-store` signed in; `Vary: Cookie`. 503 when the catalogue cannot be read |
| `/api/finance/subscriptions/checkout` (SBP S4, #252 (f)) | `POST` `{ planCode, cycle, subject: { type: personal } \| { type: team\|business\|enterprise, id } }` | `SubscriptionBackendService.startCheckout` → `finance.begin_plan_checkout` (the caller's JWT), a Stripe Customer paired once, a Stripe Billing Checkout Session (card, recurring; the seats past the included ones as a seat Price) → 200 `{ url }` · 401 signed out · 403 cannot bill this subject · 409 already on it, or `change_in_portal` · 422 a plan the subject cannot buy · 503 `not_on_sale` |
| `/api/finance/subscriptions/portal` (SBP S4) | `POST` `{ subject }` | `SubscriptionBackendService.portal` → `finance.plan_billing_customer`, then a Stripe customer-portal session on the subject's audience's configuration (cancel or change plan at the period end, change card) → 200 `{ url }` · 401 · 403 · 409 nothing bought yet |
| `/api/finance/disputes` | `GET` `?status=open\|awaiting_response\|under_review` (optional) | `DisputeBackendService.queue` → `finance.list_disputes_for_review` (operator only, else 403) |
| `/api/finance/disputes/[disputeId]` | `GET` | `DisputeBackendService.get` → `finance.get_dispute` (a party or an operator; 404 otherwise) |
| `/api/legal/notice` (MARKETPLACE SC8, #496) | `POST` `{ listing, notice, captchaToken? }` (strict `CopyrightNoticeInputSchema`) | Open to anyone. `CopyrightBackendService.fileNotice`: a per-client limit (5 an hour; 429), the Turnstile check (action `notice`), the pasted `/view/svc-…` or `/view/prd-…` resolved to a listing on sale (anonymously), then `ops.file_copyright_notice` as the service role: 201 filed · 404 the form is shut, or no listing on sale there · 409 a pending notice from this address about this listing · 422 a field · 429 five a day from this address |
| `/api/reports` (T&S R2, #635) | `POST` `{ subjectType, subjectId, reason }` (strict: any other key, a note included, is 422) | `ReportsBackendService.fileReport` → `ops.file_report` (the service role, after the subject is read under the reporter's own JWT): 201 filed · 401 signed out · 404 a subject the reporter cannot read · 409 they already reported it and it is pending · 429 past the daily cap · 503 the sink is unreachable. Opened by the shared report dialog (`features/reports/`); no page links it |
| `/api/admin/reports` (T&S R3, #632) | `GET` `?status=pending\|actioned\|dismissed&source=&detector=` (all optional; default pending) | `ReviewBackendService.queue` → `ops.list_reports_for_review` (operator only, else 403) |
| `/api/admin/audit-packs` (LEGAL LG5, #646) | `POST` `{ dispute, side, payee?, reason }` (`payee` an @handle, required for a payee's pack) | `AuditPackBackendService.produce` → `projects.produce_audit_pack` (operator only, else 403 `not_operator`; audited with the dispute and the reason); the pack is the operator's, at `/legal/workspace/audit-packs` |
| `/api/admin/reports/[reportId]/subject` | `GET` | `ReviewBackendService.subject` → `ops.read_report_subject` (operator only, audited) |
| `/api/admin/reports/[reportId]/resolve` | `POST` `{ outcome, notes, severity?, days? }` | `ReviewBackendService.resolve` → `ops.resolve_report` (operator only; 409 once resolved; 422 names the refused field). A dismissed copyright claim also lifts the hold it took (MARKETPLACE SC8) |
| `/api/admin/reports/[reportId]/takedown` (MARKETPLACE SC8, #496) | `POST` `{ reason }` | `CopyrightBackendService.takeDown` → `ops.take_down_listing`: the listing a pending copyright claim names is paused and held; its sellers are told the reason, a notice's complainant is emailed, the public catalogue's cache is dropped. 403 not an operator · 404 no such report or listing · 409 decided, or already held · 422 names the field (a claim that is not about a listing, an empty reason) |
| `/api/admin/reports/[reportId]/lift` (MARKETPLACE SC8, #496) | `POST` `{ listingId, notes }` | `CopyrightBackendService.lift` → `ops.lift_listing_takedown`: the hold goes, the listing stays paused for its seller, who is told; a notice's complainant is emailed. 403 · 404 · 409 not held · 422 |
| `/api/finance/disputes/[disputeId]/resolve` | `POST` `{ outcome, payeeShareBp, notes }` | `DisputeBackendService.resolve` → `finance.resolve_dispute` (operator only, else 403) |
| `/api/finance/disputes` | `POST` `{ ticketId, stageId, reason, statement, fileIds? }` | `DisputeBackendService.open` → `finance.open_ticket_dispute` (PROJECTS EX2): either side raises a dispute on a ticket's stage money, held or still clearing. 404 for anyone else; 409 when nothing there can be disputed now or a case stands. Behind the money switch. |
| `/api/finance/disputes/ticket/[ticketId]` | `GET` | `DisputeBackendService.ticketState` → `finance.ticket_dispute_state`: the live case on the ticket and whether the caller may raise one now, for the ticket view's dispute line. 404 for anyone who is neither side. |
| `/api/finance/disputes/[disputeId]/offers` | `POST` `{ payeeShareBp, note? }` | `DisputeBackendService.offer` → `finance.propose_dispute_offer`: a party's offer of the freelancer's share (0–10,000 bp) on a live ticket case. Behind the money switch. |
| `/api/finance/disputes/[disputeId]/offers/[offerId]/accept` | `POST` | `DisputeBackendService.accept` → `finance.accept_dispute_offer`: the other side accepts the standing offer and the case settles on it. Behind the money switch. |
| `/api/finance/disputes/[disputeId]/summary.pdf` | `GET` | `DisputeBackendService.summaryPdf` → `finance.get_dispute` + `finance.get_dispute_vault` (PROJECTS EX3): the case summary PDF (case, timeline, statements, offers, ruling, the Evidence Vault's hash) as a download, for a party or an operator; 404 (JSON) for anyone else. |
| `/api/finance/disputes/[disputeId]/vault` | `GET` | `DisputeBackendService.vault` → `finance.get_dispute_vault` (PROJECTS EX3): a ticket case's Evidence Vault as JSON — the manifest and its SHA-256 for a party, the raw snapshot with its `objectPrefix` for an operator (the desk's "Open the raw snapshot"); 404 otherwise. An operator's read finishes a file copy the raise left pending. |
| `/api/finance/fee-statements/[month]/pdf` | `GET` `?w=personal\|team:{id}` | A wallet owner's monthly platform fee statement, a PDF (LEGAL LG8, Decision #649): each fee with the tax inside it, Projective as the supplier (details pending, not a VAT invoice). `FeeTaxBackendService.statementPdf` → `finance.get_fee_statement` (the owner, a member who may see the team's finances, or an operator); anyone else, a malformed month or wallet, and a month with nothing recorded while `platform_fee_tax_enabled` is off are a 404 JSON refusal |
| `/api/finance/cron/fee-tax` | `POST` (`?limit=`, ≤ 100) | The scheduler's door to `FeeTaxBackendService.sweep` (job `finance-fee-tax`, LEGAL LG8): records the tax inside each requested platform fee through Stripe Tax, tax-inclusive; `skipped: "tax_code_missing"` while `platform_fee_tax_code` is unset. Bearer `FINANCE_CRON_SECRET`; anything else **404** |
| `/api/finance/tax-report` | `GET` `?year=YYYY` | The operator's seller tax-reporting export, `text/csv` (LEGAL LG6, Decision #527): `TaxReportingService.sellerTaxReport` → `finance.read_seller_tax_report`. **404** to anyone but an operator (no session, a member, the seller themself, whatever `year` they send: the door refuses before it reads the year); a year outside 2000–9998 is 400 for an operator. No page links it yet |
| `/api/finance/tax-documents` | `GET` · `POST` `{ fileId }` | The seller's tax documents (LEGAL LG6): `GET` → `finance.list_tax_documents` (their certificates and the clients they may show one to); `POST` → `finance.mark_tax_document` (mark a file they uploaded as their residence certificate, private; 404 not theirs, 400 still uploading) |
| `/api/finance/tax-documents/[fileId]/share` | `POST` `{ projectId \| null }` | `finance.share_tax_document`: show the certificate to that project's client and nobody else, replacing any earlier share; `null` makes it private again (404 not their document, 400 a project they cannot show it to) |
