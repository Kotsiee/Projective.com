# Moved and retired documents

Where a document went. Decision rows, commit messages and SQL comments keep the names they were written
with, so look an old name up here.

**To read a document as it was before the 2026-12-15 restructure (Decision #765):**
`git show d684ae86:documentation/<old path>`. A section number cited beside an old audit or prompts file
is that version's.

Comments in `supabase/migrations/` and `supabase/releases/` still use old names on purpose. A comment
inside a function body is part of the function's stored source, so editing one would show as a schema
change against a hosted database.

## 2026-12-15 (Decision #765)

### Split: the name and path stayed, the sections moved into parts

| Document | Parts |
| :-- | :-- |
| `business/PRODUCT_SPEC.md` | `business/product-spec/` |
| `business/finance-model.md` | `business/finance-model/` |
| `architecture/SYSTEM_ARCHITECTURE.md` | `architecture/system-architecture/` |
| `architecture/ROUTING.md` | `architecture/routing/` |
| `design-system/DESIGN_SYSTEM.md` | `design-system/{foundations,principles,components,surfaces,shell}/` |
| `flows/LANDING.md` | `flows/landing/` |

### Renamed, merged or deleted

| Old path | Now |
| :-- | :-- |
| `api/EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md` | `architecture/external-providers.md` (index), with parts in `architecture/external-providers/` |
| `api/README.md` | `README.md` |
| `api/projects-settlement.md` | `architecture/routing/api-projects.md` |
| `architecture/ANTI_PIRACY_ENGINE.md` | `architecture/anti-piracy.md` |
| `architecture/ASSET_DELIVERY_ARCHITECTURE.md` | `architecture/asset-delivery.md` |
| `architecture/COMMS_BUILD_PROMPTS.md` | `build-prompts/comms.md` |
| `architecture/COMMUNICATIONS_ASSETS_SEARCH_AUDIT.md` | `audits/comms.md` |
| `architecture/DEPLOYMENT_RUNBOOK.md` | `architecture/deployment-runbook.md` |
| `architecture/FINANCE_AUDIT.md` | `audits/finance.md` |
| `architecture/FINANCE_BUILD_PROMPTS.md` | `build-prompts/finance.md` |
| `architecture/FOUNDER_QUESTIONNAIRE.md` | `audits/rulings.md` (Parts A–C). Parts D and E → `readiness/counsel-brief.md` |
| `architecture/IDENTITY_AND_WORKSPACES_AUDIT.md` | `audits/identity.md` |
| `architecture/IDENTITY_BUILD_PROMPTS.md` | `build-prompts/identity.md` |
| `architecture/OPTIMIZATION_BUILD_PROMPTS.md` | `build-prompts/optimization.md` |
| `architecture/PLATFORM_MIGRATION_BUILD_PROMPTS.md` | `build-prompts/platform-migration.md`, closed with its last prompt (RT12, Decision #773): `build-prompts/DONE.md`; its rules are in `architecture/SYSTEM_ARCHITECTURE.md` §2 and the root `package.json` `//dependencies` |
| `architecture/PM_BUILD_PROMPTS.md` | `build-prompts/projects.md` |
| `architecture/PROJECTIVE_REDUNDANCY_AND_OPTIMIZATION_AUDIT.md` | `audits/optimization.md` |
| `architecture/PROJECT_MANAGEMENT_COMPLETENESS_AUDIT.md` | `audits/projects.md` |
| `architecture/README.md` | `README.md` |
| `architecture/SCHEDULING_BUILD_PROMPTS.md` | `build-prompts/scheduling.md` |
| `architecture/SCHEDULING_COMPLETENESS_AUDIT.md` | `audits/scheduling.md` |
| `architecture/SECURITY_MODERATION_AND_AI_GAPS.md` | `audits/trust-safety.md` |
| `architecture/SUBSCRIPTIONS_AUDIT.md` | `audits/subscriptions.md` |
| `architecture/SUBSCRIPTIONS_BUILD_PROMPTS.md` | `build-prompts/subscriptions.md` |
| `architecture/TRUST_SAFETY_BUILD_PROMPTS.md` | `build-prompts/trust-safety.md` |
| `business/MARKETING_PLAN.md` | `business/marketing-plan.md` |
| `business/README.md` | `README.md` |
| `business/brain.md` | `business/PRODUCT_SPEC.md` |
| `business/brain2.md` | `architecture/SYSTEM_ARCHITECTURE.md` |
| `business/expense-forecast-2026-12.xlsx` | `business/models/expense-forecast-2026-12.xlsx` |
| `business/pricing-simulation-2026-12.py` | `business/models/pricing-simulation-2026-12.py` |
| `business/pricing-simulation-2026-12.xlsx` | `business/models/pricing-simulation-2026-12.xlsx` |
| `flows/CATALOGUE_REBUILD.md` | `flows/catalogue.md` |
| `flows/ELASTIC_TRIAGE.md` | `flows/elastic-triage.md` |
| `flows/Projects.md` | `flows/project-creation.md` |
| `flows/ServiceCreation.md` | `flows/service-creation.md` |
| `readiness/LEGAL_COMPLIANCE_BUILD_PROMPTS.md` | `build-prompts/legal.md` |
| `readiness/MARKETPLACE_BUILD_PROMPTS.md` | `build-prompts/marketplace.md` |
| `readiness/OPERATIONS_BUILD_PROMPTS.md` | `build-prompts/operations.md` |
| `readiness/PRODUCTION_READINESS.md` | `readiness/production-readiness.md` |
| `readiness/PROJECTS_BUILD_PROMPTS.md` | `build-prompts/projects.md` |
| `readiness/USER_FLOWS.md` | `readiness/user-flows.md` |
| `readiness/manual-qa-index.md` | `readiness/manual-qa.md` |
| `reference/build-prompts.md` | `build-prompts/README.md` |
| `business/features.md`, `business/vision.md`, `business/investor-summary.md`, `business/market-analysis.md` | `business/strategy.md`, one section each |

## Retired earlier

Recover one with `git show <commit>:documentation/<path>`.

| File | Went | Commit |
| :-- | :-- | :-- |
| `readiness/COMMS_DELIVERY_BUILD_PROMPTS.md` | Merged into the comms prompts | `f2e25929` |
| `readiness/MONEY_BUILD_PROMPTS.md` | Merged into the finance prompts | `f2e25929` |
| `readiness/SAFETY_MODERATION_BUILD_PROMPTS.md` | Merged into the trust & safety prompts | `f2e25929` |
| `readiness/SECURITY_ACCESS_BUILD_PROMPTS.md` | Merged into the identity prompts | `f2e25929` |
| `readiness/SECRETS_CONFIG_BUILD_PROMPTS.md`, `readiness/LIVE_DATA_BUILD_PROMPTS.md` | Merged into the operations prompts | `f2e25929` |
| `flows/CATALOGUE_REBUILD_BUILD_PROMPTS.md` | Deleted: C0–C17 all landed (`648e1b99`, `a5004e9d`, `5bff7663`, `d70c417a`) | `f2e25929` |
| `flows/PUBLIC_ROUTES.md`, `flows/PUBLIC_ROUTES_BUILD_PROMPTS.md` | Deleted: P0–P8 (`73550174`) and L0–L6 (`362e0655`) all landed | `f2e25929` |
| `architecture/FINANCE_COMPLETENESS_AUDIT.md`, `architecture/FINANCE_DISCREPANCIES_AND_DECISIONS.md` | Merged into the finance audit | `08296359` |
| `architecture/PROJECT_MANAGEMENT_DECISION_LOG.md` | Merged into the projects audit | `08296359` |
| `architecture/SCHEDULING_DECISIONS_AND_GAPS.md` | Merged into the scheduling audit | `08296359` |
| `architecture/IDENTITY_DECISIONS_AND_GAPS.md` | Merged into the identity audit | `08296359` |
| `architecture/ARCHITECTURAL_DECISIONS_AND_CLARIFICATIONS.md`, `architecture/MODAL_AUDIT.md` | Merged into the optimisation audit | `08296359` |
| `architecture/SAFETY_NODE_SETUP_AND_BUILD_PROMPTS.md` | Merged into the trust & safety prompts | `08296359` |
| `architecture/WAVE1_CLAUDE_MD_PROPOSAL.md` | Deleted: applied to the root `CLAUDE.md` as `f1f10e31` | `08296359` |
| `architecture/MVP_FLOW_AUDIT.md`, `architecture/MVP_FIX_PROMPTS.md`, `architecture/TEAMS_AUDIT.md`, `architecture/TEAMS_BUILD_PROMPTS.md`, `architecture/BUSINESSES_AUDIT.md`, `architecture/BUSINESSES_BUILD_PROMPTS.md`, `architecture/QUERY_OPERATOR_RECOMMENDATIONS.md`, `architecture/READ_API_FINDINGS.md` | Retired in `660c9658`. Code comments still cite the teams and businesses audits (#226, #229) | `660c9658^` |
