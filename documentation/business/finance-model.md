# Finance Model: Fees, Payouts & Wallet Architecture

> **✅ Canonical since 2026-12-15 (Decision #764, "Model 1B-A"):** the seller pays a **stage
> commission of 12%, then 10%, then 8%** of what one client releases to them, and the client pays a
> **3.5% service fee**, at most £50 a stage and always inside the price they are shown. It replaces
> the flat 5% of 2026-07-12. Products pay a flat **8%**. The dials are `security.platform_params`
> rows (`platform_fee_tiers`, `client_fee_bp` and the others in §13), applied by the `finance.*`
> functions §1.1 names and mirrored by `packages/types/finance/fee.ts`. **Stripe processing costs are
> absorbed by Projective** (ruled 2026-11-23, Decision #531 (A)): they are never charged to a payer or
> a payee by payment method. No processing contribution is offered at checkout.
>
> **Every fee truncates to the minor unit, never rounds** (§16.4). Figures below are GBP; the other
> currencies are in §13.

**This file is the index.** Every figure is in the parts below.

| § | Section | File |
| :-- | :-- | :-- |
| 1 | Revenue streams: stage commission, client service fee, marketplace commission, tiers, entity limits, hiring gates | [fees-and-exits](finance-model/fees-and-exits.md) |
| 2, 3, 4, 5 | Payout triggers · the Fair Exit (25/50/75) · session and maintenance exits · team smart splits | [fees-and-exits](finance-model/fees-and-exits.md) |
| 6, 7, 8 | The multi-wallet architecture · the financial state machine · edge cases | [wallets-and-money-movement](finance-model/wallets-and-money-movement.md) |
| 9, 10 | Stripe and tax handling · KYC / KYB gating | [stripe-tax-and-records](finance-model/stripe-tax-and-records.md) |
| 11, 12, 13, 14 | Multi-currency and FX · payment methods · money-movement rules and the Safety Hold · vault permissions and caps | [wallets-and-money-movement](finance-model/wallets-and-money-movement.md) |
| 15, 17 | Invoicing, statements, refunds, reconciliation · record retention and erasure windows | [stripe-tax-and-records](finance-model/stripe-tax-and-records.md) |
| 16 | Subscriptions, entitlements, proposal allowances, Standing, storage, ranking dials (§16.7), asset protection, promoted placements (§16.10) | [subscriptions-and-standing](finance-model/subscriptions-and-standing.md) |
