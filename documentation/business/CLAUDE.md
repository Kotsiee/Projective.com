# Local Context: documentation/business/

[`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) and its parts in `product-spec/` are the absolute source of truth for
the platform's **business logic**. Its technical counterpart is
[`../architecture/SYSTEM_ARCHITECTURE.md`](../architecture/SYSTEM_ARCHITECTURE.md). Everything else here is
subordinate: [`finance-model.md`](finance-model.md) (with `finance-model/`) holds the numbers,
[`strategy.md`](strategy.md) the vision, market, pitch and rollout, [`marketing-plan.md`](marketing-plan.md)
the go-to-market plan, and `models/` the spreadsheets behind the prices.

## Before adding or editing a file here

- **A rule the whole platform follows belongs in `PRODUCT_SPEC.md`**, in the part that owns its topic, not
  in a new file only some future agent might read.
- **A concrete number** (a fee, a split, a time window) belongs in `finance-model.md`'s part, with a link
  from the rule. Never invent a new file for it.
- **Fees (Model 1B-A, ruled 2026-12-15, Decision #764):** the seller pays **12%** of the first £1,000
  one client releases to them, **10%** to £4,000 and **8%** above, at least £1 a stage; the client pays
  a **3.5%** service fee on each stage, at most £50, always shown inside the price; a product sale pays
  a flat **8%**. Neither Standing nor a plan lowers a fee. Stripe's processing fees are absorbed by the
  platform, never passed through (Decision #531 (A)). `finance-model.md` §1 is canonical for every
  figure and currency; never write "5%" or "nothing added" in new content.
- **Any business rule change lands here in the same change**: ticket and stage lifecycles, escrow
  triggers, payout logic, permissions, anything a client or freelancer would notice. A rule that exists
  only in code, a chat message or a commit description is not documented. This applies whether the change
  was asked for or found as a side effect of other work.

See [`../CLAUDE.md`](../CLAUDE.md) for the documentation-wide guardrails.
