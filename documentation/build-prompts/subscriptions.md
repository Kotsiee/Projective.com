# Subscriptions build prompts

The plan ladder, `/pricing`, plan checkout and the agency tier. Evidence:
[`audits/subscriptions.md`](../audits/subscriptions.md) (`L*`, `M*`, `G*`, `R*`, `D*`). Rulings:
Decision #252, with #472 for UAT. Numbers: [`finance-model.md`](../business/finance-model.md) §1.3 and
§16. Read [`HEADER.md`](HEADER.md) first.

## Order and waits

**S8**, **X1** and **X2** are runnable now; **Z1** runs last. X1 and X2 specify; they build nothing.

## Track rules

- **The four axes are law.** Execution capacity (no limit for anyone, #769) and Standing are never monetised; proposals are
  never sold à la carte and every tier has a ceiling; a fee flexes only through
  `finance.negotiated_rates`. A prompt that breaks this is wrong, whatever it says.
- `@projective/types/finance` (`plans.ts`, `entitlements.ts`, `plan-gate.ts`) is the source of truth.
- Plan prices are GBP minor units and are never converted at rest. Every figure renders through
  `MoneyView` with its GBP origin; a currency switch re-projects `[data-money]` nodes from their origin,
  never from the last conversion.
- Footprint caps stay fail-open behind `security.platform_params` (`footprint_caps_enforced`,
  `storage_quota_enforced`); the proposal limits refuse since Decision #772. A refusal records `entitlement.denied` from the
  **app** layer, because a `RAISE` rolls the event back.
- A plan-gate refusal is `PK402` → HTTP 402, never 403. `business_plan_gates_enforced` is on since S4
  (#472). Split templates are always enforced; do not make them fail open.
- Plan columns are never boxed cards. "Most popular" is never a Tag. The current plan reads "Your plan"
  as text, never a disabled button.
- Migrations: enums `00000004`, finance tables `00000017`, billing functions `00001220`, Stripe functions
  `00001230`, policies `00002016`, indexes `00004005`, params `00005001`, the plan seed `00005030`, the
  event catalogue `00005050`.

## Prompts

### S8 — Playwright pricing suite

> **Status 2026-11-24:** step 9 (the `test:e2e` task's deleted spec, PRD-K3) landed with
> PROJECTS TK2 (#557); steps 1–8 are open.

```text
PROMPT S8: apps/web/tests/e2e/pricing.spec.ts

ROLE: Test engineer. Needs S6 (done, `24d3da68`) and S4 (done, `86c9048c`) for the checkout steps. Follow the
existing harness: test + t.step from @projective/testing, playwright-core's chromium,
E2E_BASE_URL, a launch config of its own (copy web-catalogue-e2e on a new port), the seeded
persona sign-in by email. Add the file to the test:e2e script in package.json.

STEPS (each a t.step, each at 1440×900, 768×1024 and 390×844):
  1. Guest /pricing: three tabs; Individual default; every price is a [data-money] node with
     data-origin GBP; no filled button in the header band.
  2. Plane switch: click Team → URL ?plane=team, Team columns visible, no network request for the
     catalogue, layout-shift entries sum to 0.
  3. ?target=team_pro&cycle=annual → Team plane, Pro Team emphasised; cycle kept only if an annual
     price exists.
  4. Currency in place: set pj.currency=EUR (or use the wallet's currency control), reload → EUR
     disclosure on every price; switch back to GBP without reload → exact original figures
     (string-equal to step 1).
  5. Signed in as marisdelacroix → "Your plan" on Pro, no button on it.
  6. Accessibility: data-contrast="high" and dark — run axe-core (npm:axe-core, injected) with
     color-contrast enabled; zero violations. data-motion="reduced" → the press transform is none
     (getComputedStyle on a pressed button).
  7. Mobile (390): the matrix is <details> per plan; the switcher band stays below the header while
     scrolling.
  8. (S4 only) Choose Pro as individual_free → Stripe test Checkout URL returned (do not complete a
     real payment; stub at the network layer).

ACCEPTANCE: `npm run test:e2e` runs catalogue + pricing green against a fresh `npm run dev`;
PRD-K3 flips with it.
Screenshots saved under the scratchpad, never committed. Clean up .playwright-mcp/ if created.
```

### X1 — Hierarchical treasury (#252 (d))

> **Status 2026-11-23:** the 🧑 step landed in `94d22e84` (#252 (d) ruled M10 (c) [1]; one
> PRODUCT_SPEC §7 "Agency scale" line); the spec entry, the finance-model.md numbers, the
> decision-row schema sketch and X1-B below are open.

```text
PROMPT X1: Specify, do not build, a nested agency treasury

ROLE: Product + finance architect. Docs only. Evidence: audits/subscriptions.md §2.4.

Ruled (Decision #252 (d) = M10 (c), [1]): per-engagement contribution agreements (TEAMS_AUDIT F12)
on the existing single split rule; no squads as a sub-entity, and no nested_split_rules key.
For it, write the PRODUCT_SPEC.md entry, the finance-model.md numbers, and a schema sketch in a
decision row — the release path's determinism and "every leaf sums to the release" property test
are acceptance criteria of the LATER build prompt, which this prompt writes into this file as X1-B.
An entitlement key, if one is needed at all, is added only in X1-B, never before.
```

### X2 — Agency ingestion (#252 (g))

> **Status 2026-11-23:** the 🧑 step landed in `94d22e84` (#252 (g) ruled S8; PRODUCT_SPEC §7 marks
> it Planned in one line); the spec entry, the `integrations.providers` seed shape and X2-B below
> are open.

```text
PROMPT X2: Specify, do not build, board importers and external mounts

ROLE: Product + integrations architect. Docs only. Evidence: audits/subscriptions.md §2.5.

Ruled (Decision #252 (g) = S8): CSV plus ClickUp first, specified before any build; attachments
mount read-only like cloud-drive files (never counting against storage_megabytes). Specify what
maps to what (board → project, epic/list → stage, issue → ticket, its stage chosen by the
importer, never inferred) and what is NOT imported (money, assignees who are not members, history).
Write the PRODUCT_SPEC.md entry and the integrations.providers seed shape (no schema change — the
connector substrate is generic), then append the build prompt here as X2-B.
```

### Z1 — Subscriptions docs sweep

```text
PROMPT Z1: Subscriptions docs sweep

ROLE: Documentation steward. After S8.
  - Every "Planned" marker for /pricing and /api/finance/plans in ROUTING.md and the PRODUCT_SPEC
    sitemap is gone where the route exists, and remains where it does not.
  - finance-model §1.3 / §16.1 and database/finance/Tables.md §7 agree on every plan, price and
    limit (one table each; rollup, not restatement).
  - audits/subscriptions.md: re-check each "landed, not re-checked" ID against the code. Delete what
    is fixed and add its ID to "Closed"; keep what is open, with an owner.
  - The #252 index line lists what is BUILT and what is STILL OPEN.
```
