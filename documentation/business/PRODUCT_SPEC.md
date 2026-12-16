# Product Specification — Projective

> **Canonical business/product source of truth**, and the **absolute, overriding authority** for all
> business logic, workflows, escrow, hiring, stage lifecycles, the sitemap and visual identity. **This
> file is the index**; the rules are in the parts below, and a citation such as
> `PRODUCT_SPEC.md §Reputation & Discovery` resolves through the table. Its technical counterpart is
> [`SYSTEM_ARCHITECTURE.md`](../architecture/SYSTEM_ARCHITECTURE.md). If any other document conflicts
> with this specification on a business rule, **the specification wins.** Governance: root
> [`CLAUDE.md`](../../CLAUDE.md), folder [`CLAUDE.md`](CLAUDE.md) and
> [`documentation/CLAUDE.md`](../CLAUDE.md).

App Name: Projective

Projective is a collaborative freelancing marketplace that enables businesses to hire entire
teams—functioning as "micro-agencies"—to deliver projects end-to-end. By replacing fragmented
individual hiring with structured, stage-based team collaboration, we provide the predictability of
an agency with the cost-efficiency of the gig economy.

## Section map

| Section | File | Read it when you touch |
| :-- | :-- | :-- |
| Stage-Based Projects · Project Creation · Stage Management | [projects](product-spec/projects.md) | a project, a stage, the CREATE framework |
| Resource Allocation & Ticketing | [ticketing](product-spec/ticketing.md) | a ticket, its price, claiming, a pipeline |
| Freelancers & Teams | [teams](product-spec/teams.md) | teams, roles, splits |
| Clients & Businesses | [clients-and-businesses](product-spec/clients-and-businesses.md) | businesses, seats |
| Projects & Services · The Entity View | [services-and-listing-page](product-spec/services-and-listing-page.md) | a listing, `/view/:id`, `/catalogue` |
| The Public Profile | [public-profile](product-spec/public-profile.md) | `/@handle` |
| Messaging, Collaboration & Connections | [messaging](product-spec/messaging.md) | chat, channels, calls, connections |
| Escrow, Wallets & Finance | [finance](product-spec/finance.md), then [`finance-model.md`](finance-model.md) for every number | money |
| The Hiring Process | [hiring](product-spec/hiring.md) | proposals, invitations, quotes |
| Digital Marketplace & IP Governance · Saved & Favourites | [marketplace-and-saved](product-spec/marketplace-and-saved.md) | products, licences, IP, `/saved` |
| Reputation & Discovery | [reputation-and-discovery](product-spec/reputation-and-discovery.md) | reviews, Standing, ranking |
| Dispute Resolution · Identity, Taxes & Compliance · Screen Sharing & Privacy Mode | [trust-and-compliance](product-spec/trust-and-compliance.md) | disputes, verification, tax, screen share |
| Account Creation, Age Guardrails & Onboarding · Settings | [accounts-and-settings](product-spec/accounts-and-settings.md) | sign-up, onboarding, `/settings` |
| Assets & Attachments | [files](product-spec/files.md) | `/files`, uploads |
| Sitemap and Route Overview | [sitemap](product-spec/sitemap.md) | any new page |
| Tech Stack · Architectural Strategy · Libraries · Directory & Project Structure · Visual Identity | [tech-and-visual-identity](product-spec/tech-and-visual-identity.md) | the stack, folders, brand |

Satellites: [`finance-model.md`](finance-model.md) (every fee, split and time window),
[`strategy.md`](strategy.md) (vision, market, pitch, rollout) and
[`marketing-plan.md`](marketing-plan.md).
