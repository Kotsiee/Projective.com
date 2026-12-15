# Strategy: vision, market, pitch and rollout

> The commercial case in one place. It sets no rule: mechanics are in
> [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md), every number is in [`finance-model.md`](finance-model.md),
> and the go-to-market plan is [`marketing-plan.md`](marketing-plan.md). A proposal is tested
> against this file (root [`CLAUDE.md`](../../CLAUDE.md), source 3). The market figures are
> external estimates from early 2026 and are not re-checked here.

## Elevator pitch

Projective is a collaborative freelancing marketplace that enables businesses to hire entire
teams—functioning as "micro-agencies"—to deliver projects end-to-end. By replacing fragmented
individual hiring with structured, stage-based team collaboration, we provide the predictability of
an agency with the cost-efficiency of the gig economy.

## Vision

### The Problem: The "Isolation & All-or-Nothing" Trap

Traditional freelance platforms suffer from three structural flaws that Projective is built to
avoid:

- **Freelancer Isolation:** Skilled individuals work in silos, making complex multi-disciplinary
  projects difficult for clients to manage.
- **Negotiation Fatigue:** Constant bidding and scope-creep discussions slow project momentum.
- **Procurement Risk:** Hiring is typically an "all-or-nothing" commitment — if a partnership fails
  early, the business loses significant time and capital.

### Strategic Focus: From Digital to Physical

While the platform starts with digital services (design, dev, marketing), the underlying "Stage &
Team" architecture is industry-agnostic. Future iterations are intended to support location-based
services requiring credentials and certifications, positioning Projective to eventually compete with
legacy directories like the Yellow Pages.

### Philosophy of Trust

Projective acts as a **passive facilitator**, not a quality guarantor. Work quality is the
responsibility of the freelancers and teams themselves; the platform intervenes strictly as a
moderator for disputes and abuse, preserving high autonomy for all participants.

## Market

### Market Opportunity (2026)

The global freelancing market has matured into a **$1.5 trillion economy** (as of 2023 Upwork data),
yet the infrastructure for collaborative work remains broken.

- **The Fragmented Gig Gap**: 2026 enterprises are moving away from managing five separate
  freelancers and toward hiring unified, project-ready units.
- **The "Agency-Builder" Opportunity**: Projective aims to be the primary platform for freelance
  teams to formalize their operations and scale.

### Global Market Landscape (2026)

The freelancing economy is no longer a peripheral workforce; it is the global standard for digital
service delivery.

- **Workforce Scale**: Approximately **1.57 billion people** freelance worldwide, representing
  nearly 47% of the global workforce.
- **Economic Impact**: The online freelance market was valued at approximately **8.5 trillion** in
  2025 and is projected to reach **28.88 trillion by 2033** (CAGR of 16.52%).
- **Platform Revenue**: The specific market for freelance platforms is estimated at **8.9 billion in
  2026**, on a trajectory to hit **22 billion by 2031**.

### Competitive Gaps & Opportunities

While legacy platforms dominate volume, they fail to support the **complex, multi-stage,
collaborative** workflows that modern businesses require.

| Feature | Fiverr | Upwork | Projective (The Gap) |
| :-- | :-- | :-- | :-- |
| **Hiring Unit** | Individual Gigs | Individual Profiles | **Pre-formed Teams (Micro-Agencies)** |
| **Workflow** | Transactional/Task-based | Proposal/Bidding | **Modular Stage-Based Execution** |
| **Collaboration** | Minimal | Juggling/Siloed | **Unified Shared Workspaces** |
| **Pricing** | Fixed per task | Hourly or Fixed | **Predictable Stage-Based Budgets** |

#### Critical Gaps Identified:

- **The "Team-as-a-Service" Absence**: Most platforms are optimized for hiring a single designer or
  a single developer. Projective targets the **collaborative gap** where these individuals work
  together as a cohesive unit.
- **Procurement Friction**: Enterprises in 2026 are increasingly risk-averse, favoring agencies that
  offer **scale and multi-disciplinary services** over fragmented individual talent.
- **Inefficient Mid-Project Transitions**: On current platforms, "firing" a freelancer mid-project
  often results in a total loss of progress. Projective’s **Modular Stage** architecture allows for
  seamless transitions between talent per stage.

### Emerging Trends in 2026

- **Shift to Value-Based Charging**: Market models are moving away from hourly tracking toward
  **outcome-based milestones**.
- **AI as Infrastructure**: 84% of freelancers now integrate AI into their daily operations.
  Projective leverages this through **AI-assisted matching** and **"Income Smoothing"** financial
  tools.
- **Networking Dominance**: 56% of freelancers acquire work through professional networks, a massive
  jump from 2024. Projective formalizes these networks into **Teams**.

### Target Market Verticals

1. **SMEs & Startups**: Need fast, agency-level results without high agency overhead.
2. **Enterprise Departments**: Large firms (Google, Sony) require departmental scoping and scalable,
   repeatable delivery models.
3. **Digital Transformation Projects**: Companies are accelerating AI integration, requiring highly
   skilled, multi-disciplinary technical teams.

## Competitive advantage

- **Collaboration-First Architecture**: While Fiverr focuses on tasks and Upwork on individuals,
  Projective is built for **teams**.
- **Predictable Modular Pricing**: Fixed-stage budgets eliminate the "bidding wars" and endless
  negotiations common on legacy platforms.
- **Operational Transparency**: Built-in shared workspaces with real-time tracking give clients
  agency-level visibility without the agency-level price tag.

## Business model

Our revenue model is designed for long-term scalability and user alignment.

- **Transaction Fees**: The seller pays a commission on every project stage released: 12% of the first
  £1,000 one client releases to them, 10% from £1,000 to £4,000 and 8% above, at least £1. The client pays
  a 3.5% service fee, at most £50 a stage, always inside the price they are shown. Payment-processor fees
  are absorbed by the platform (Decision #531 (A)). The falling rate rewards a client and a team for
  staying together on the platform. See `finance-model.md` §1.1 for the authoritative fee model
  (Decision #764).
- **SaaS Subscriptions**: Premium tiers for freelancer teams (advanced analytics) and enterprises
  (departmental controls).
- **Asset Marketplace**: A flat 8% commission, at least £1, on sales of digital templates, code, and
  design assets.
- **Currency conversion**: 2.5%, only when Projective converts a payment (`finance-model.md` §11; built,
  not switched on). Withdrawals are free above a £50 minimum.

The key metric is total value locked (TVL) in stage escrows.

## Rollout

- **Phase 1 (MVP)**: Core team formation, stage-based hiring, and escrow payments.
- **Phase 2 (Growth)**: AI-driven "Income Smoother" wallet, review systems, and affiliate programs.
- **Phase 3 (Enterprise)**: Departmental scoping, API access, and global search embeddings.

### Feature priority

- **MVP (Alpha):** Core Hiring, Businesses & Teams, Escrow, Stage Rooms, RLS Security.
- **Phase 2:** Marketplace, AI Income Smoothing, Reviews, Disputes.
- **Phase 3+:** Multi-user Business Departments, API Access, Global Search Embeddings.

### Named features not yet in the specification

- **Income Smoothing (Phase 2):** an AI-driven "Income Smoother" wallet that stabilizes freelancer
  payouts across fluctuating earning cycles (see `finance-model.md` §1.4 for the fee mechanics
  already defined for this).
- **Digital Storefront (Phase 2):** freelancers selling templates/code/assets directly from their
  profile with customizable IP licensing — overlaps with `PRODUCT_SPEC.md`'s "Digital Marketplace & IP
  Governance" section but frames it as a profile-level storefront specifically.
- **Multi-Account Switching:** managing multiple Business/brand profiles from a single login via an
  "active profile context" — a UI/session detail not called out in `PRODUCT_SPEC.md`'s Business section.

## Technology

The platform is built on an **Edge-first, Deno-powered architecture** with a Supabase backend and
Rust-based WASM modules for heavy compute. This ensures minimal operational overhead, high security
through Row-Level Security (RLS), and global scalability.
