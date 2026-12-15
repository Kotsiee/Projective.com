# Executive Summary: Projective

## 1. The Elevator Pitch

Projective is a collaborative freelancing marketplace that enables businesses to hire entire
teams—functioning as "micro-agencies"—to deliver projects end-to-end. By replacing fragmented
individual hiring with structured, stage-based team collaboration, we provide the predictability of
an agency with the cost-efficiency of the gig economy.

## 2. Market Opportunity (2026)

The global freelancing market has matured into a **$1.5 trillion economy** (as of 2023 Upwork data),
yet the infrastructure for collaborative work remains broken.

- **The Fragmented Gig Gap**: 2026 enterprises are moving away from managing five separate
  freelancers and toward hiring unified, project-ready units.
- **The "Agency-Builder" Opportunity**: Projective aims to be the primary platform for freelance
  teams to formalize their operations and scale.

## 3. Competitive Advantage

- **Collaboration-First Architecture**: While Fiverr focuses on tasks and Upwork on individuals,
  Projective is built for **teams**.
- **Predictable Modular Pricing**: Fixed-stage budgets eliminate the "bidding wars" and endless
  negotiations common on legacy platforms.
- **Operational Transparency**: Built-in shared workspaces with real-time tracking give clients
  agency-level visibility without the agency-level price tag.

## 4. Monetization & Business Model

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

## 5. Development Roadmap

- **Phase 1 (MVP)**: Core team formation, stage-based hiring, and escrow payments.
- **Phase 2 (Growth)**: AI-driven "Income Smoother" wallet, review systems, and affiliate programs.
- **Phase 3 (Enterprise)**: Departmental scoping, API access, and global search embeddings.

## 6. The Team & Technology

The platform is built on an **Edge-first, Deno-powered architecture** with a Supabase backend and
Rust-based WASM modules for heavy compute. This ensures minimal operational overhead, high security
through Row-Level Security (RLS), and global scalability.

""" text // Financial Snapshot Current Status: MVP under development Burn Rate: Minimal (Open-source
stack / Edge-first) Key Metric: Total Value Locked (TVL) in Stage Escrows """
