# Projective documentation

Projective is a freelancing marketplace where a business hires a person, a team or a whole
"micro-agency" for stage-based projects paid through escrow.

**Big documents are an index plus parts.** `PRODUCT_SPEC.md`, `finance-model.md`,
`SYSTEM_ARCHITECTURE.md`, `ROUTING.md`, `external-providers.md`, `DESIGN_SYSTEM.md` and `LANDING.md`
are short index pages. Each says which part holds which section. Open the index, then only the part you
need. Section numbers did not change when the files were split, so "DESIGN_SYSTEM §B.8" still resolves
through the index.

## What wins when two documents disagree

1. [`business/PRODUCT_SPEC.md`](business/PRODUCT_SPEC.md) on business rules. Its numbers are in
   [`business/finance-model.md`](business/finance-model.md).
2. [`architecture/SYSTEM_ARCHITECTURE.md`](architecture/SYSTEM_ARCHITECTURE.md) on technical rules.
3. [`design-system/DESIGN_SYSTEM.md`](design-system/DESIGN_SYSTEM.md) on tokens, components and the
   shell.
4. [`PRODUCT_MANAGEMENT.md`](PRODUCT_MANAGEMENT.md) on statuses and lifecycles.

Everything else fills a gap or records evidence. A part has the authority of its index.

## Where to look

| You want | Read |
| :-- | :-- |
| A business rule, a persona's workflow, the sitemap | [`business/PRODUCT_SPEC.md`](business/PRODUCT_SPEC.md) |
| A fee, a split, a payout window, a plan price | [`business/finance-model.md`](business/finance-model.md) |
| The pitch, the market, the rollout phases | [`business/strategy.md`](business/strategy.md) |
| The go-to-market plan | [`business/marketing-plan.md`](business/marketing-plan.md) |
| The pricing and expense spreadsheets | `business/models/` |
| A service, a job, caching, security, an env key | [`architecture/SYSTEM_ARCHITECTURE.md`](architecture/SYSTEM_ARCHITECTURE.md) |
| A page URL, a link shape, an API route | [`architecture/ROUTING.md`](architecture/ROUTING.md) |
| Stripe, the safety node, connectors, email, push, storage | [`architecture/external-providers.md`](architecture/external-providers.md) |
| Bringing up, releasing or rolling back an environment | [`architecture/deployment-runbook.md`](architecture/deployment-runbook.md) |
| Buyer downloads and anti-piracy (proposed, Decision #393) | [`architecture/asset-delivery.md`](architecture/asset-delivery.md), [`architecture/anti-piracy.md`](architecture/anti-piracy.md) |
| A token, a component, a surface's layout, the shell | [`design-system/DESIGN_SYSTEM.md`](design-system/DESIGN_SYSTEM.md) |
| A table, a policy, a database function | [`database/README.md`](database/README.md) |
| How creating a project or a service works | [`flows/project-creation.md`](flows/project-creation.md), [`flows/service-creation.md`](flows/service-creation.md) |
| The seller's `/catalogue` | [`flows/catalogue.md`](flows/catalogue.md) |
| The landing page | [`flows/LANDING.md`](flows/LANDING.md) |
| Filter drawers and elastic triage | [`flows/elastic-triage.md`](flows/elastic-triage.md) |
| What blocks a launch | [`readiness/production-readiness.md`](readiness/production-readiness.md) |
| Whether a user flow works end to end | [`readiness/user-flows.md`](readiness/user-flows.md) |
| A manual test to walk | [`readiness/manual-qa.md`](readiness/manual-qa.md) |
| What counsel must answer | [`readiness/counsel-brief.md`](readiness/counsel-brief.md) |
| What an audit found and is still open | [`audits/README.md`](audits/README.md) |
| The next piece of work to run | [`build-prompts/README.md`](build-prompts/README.md) |
| Why something is the way it is | [`reference/decisions/README.md`](reference/decisions/README.md) |
| The merge gates and the PR checklist | [`reference/guardrails.md`](reference/guardrails.md), [`reference/pr-checklist.md`](reference/pr-checklist.md) |
| A document whose old name you were given | [`reference/moved-docs.md`](reference/moved-docs.md) |

## Adding or changing a document

The rules are in [`CLAUDE.md`](CLAUDE.md). In short: put a rule in the document that owns it, link
instead of restating, and keep history in git rather than in the file.
