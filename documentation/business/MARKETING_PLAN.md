# Marketing Plan: Prelaunch → Launch → Evergreen

> **Status: proposal for owner sign-off (drafted 2026-12-11).** This is a supplementary doc, like
> [`investor-summary.md`](investor-summary.md). It sets no business rule. Every product fact below
> links to the doc that owns it. Where this plan disagrees with
> [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md), [`finance-model.md`](finance-model.md) or a ruled decision,
> the source wins and this plan is wrong. Where the plan needs something new (the Founding
> programme's perks, a newsletter topic), §9 names the decision and the doc it must land in before
> anything ships.

**What this plan does.** It turns Projective's real rules into a founder-led narrative. It runs that
narrative through one weekly flagship piece, cut down for five platforms, across three phases:

| Phase                      | When                       | Job                                                                 | North star                     |
| :------------------------- | :------------------------- | :------------------------------------------------------------------ | :----------------------------- |
| **1. Prelaunch Movement**  | Weeks 1–12                 | Build the category ("micro-agency") and form the Founding Teams     | Founding Teams verified        |
| **2. Launch & TOFU**       | Months 1–3 after launch    | Teach freelancing from zero, and convert learners into teams        | Stages funded by new accounts  |
| **3. Evergreen CREATE OS** | Month 3 onward             | Own the craft of each CREATE category; compound search and trust   | Content-sourced funded stages  |

---

## 1. Rules every piece of content follows

Our story is that Projective runs on rules people can read. If our marketing overclaims, that story
falls apart. The landing track already paid to find which sentences are true. This plan reuses
that work and does not start again.

### 1.1 The claims gate

Every product sentence in public content must pass **the landing's claims rule (Decision #281)**:
a video line, a caption, a thread post or a carousel slide. The sentence is **shipped and true
today**, or it is **a live figure above its publishing threshold**, or it is labelled **"Coming
soon"**. Each flagship episode carries a claims sheet (§5.6). Its rows point at
[`../flows/LANDING.md`](../flows/LANDING.md) §5 or at the spec section that proves them.

- **Live figures come only from the public metrics** (Decision #277). These are money protected,
  stages delivered and median hours from funding to approval, via `GET /api/public/metrics`. Each
  figure is hidden below `public_metrics_min_n` (default 10). Amounts print as floors ("At least
  …"), never rounded up. Before the threshold is met we publish no numbers at all, and we never
  publish an estimate.
- **Two fees, always said with who pays each** (Decision #764,
  [`finance-model.md`](finance-model.md) §1.1). The team pays a commission when a stage is paid out: 12%
  of the first £1,000 one client pays it, 10% from £1,000 to £4,000, 8% above, at least £1. The client
  pays a 3.5% service fee, at most £50 a stage, and it is always inside the price they see. Never print a
  price to a buyer without it. Card processing is absorbed by Projective (Decision #531 (A)), and a full
  refund gives the service fee back too. Public copy never says the stage fees are **"flat"**: they fall
  in steps, and a contract can agree another rate (#281 (j)). Product sales are different. The seller pays
  8%, at least £1, whatever their Standing, and the buyer pays no service fee
  ([`finance-model.md`](finance-model.md) §1.2).
- **A team's total with one client is that team's figure.** No post, case study or screenshot shows a
  client's side what they have paid a seller in total, or a seller's place in the steps
  ([`finance-model.md`](finance-model.md) §16.5).
- **Competitor claims need a sourced, dated citation.** This is an owner ruling under #281. Without
  one, describe the *mechanism* we designed against (hourly billing, pay-to-apply, bought rank) and
  do not name a brand or a figure.
- **Testimonials are real and consented, never seeded** (#281 decision (h)).
- **We promise the rules, not the work.** Projective is "a passive facilitator, not a quality
  guarantor" ([`vision.md`](vision.md)). No content implies that Projective guarantees an outcome.

### 1.2 Vocabulary: two registers

Decision #283 bans some words from the landing's page copy. The investor narrative uses some of
those same words. This plan resolves the overlap with two registers. **The narrative register** is
the founder's voice in video essays, threads and LinkedIn. **The product register** covers
Projective's own pages and any caption that describes what the product does.

| Term                                | Narrative register                                    | Product register                                             | Why                                                                                                                          |
| :---------------------------------- | :---------------------------------------------------- | :----------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------- |
| micro-agency                        | ✅ The category word                                  | "ready-made team"                                            | Investor and market docs name the category; #283 (D) bans it in landing copy                                                 |
| squad                               | ❌ "team"                                             | ❌ "team"                                                    | **Team** is the stored product object. A viewer who searches for "squad" finds nothing. #283 (D)                              |
| escrow                              | "payment protection (escrow)" on first use            | "payment protection"; "escrow" only in FAQ/meta (#283 (C))   | Plain language at a reading age of 12–14                                                                                     |
| No hold, no work                    | ✅ As a slogan (it is Decision #165's own name)       | "Work only starts once it's paid for."                       | Same rule in two registers                                                                                                   |
| release (money)                     | "the team is paid"                                    | "the team is paid"                                           | #283 (D)                                                                                                                     |
| Fair Exit, Standing                 | ✅                                                    | ✅                                                           | Feature names are kept (#283 (A))                                                                                            |
| CREATE                              | ✅ Defined on first use (Phase 3 series, `/articles`) | Never on `/` or `/features` (#283 (D))                       | The ban covers the landing pages only                                                                                        |
| KYC / KYB                           | "identity and payout checks by Stripe"                | "Stripe checks a person's photo ID and bank details"         | #283 glossary correction                                                                                                     |
| deed                                | "transfer record"                                     | "transfer record"                                            | Held until counsel rules (⚖️ E2.17, [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §Legal Handover & IP Documents)                      |

### 1.3 Claims we never make, in any register

The full list with code evidence is [`../flows/LANDING.md`](../flows/LANDING.md) §5.1. These are
the ones this narrative will be most tempted by:

| Never say                                                   | Why it is false or unprovable                                                                                                                                  |
| :---------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Only paid when you approve" / "held until you approve"     | Money can also leave escrow through Fair Exit, removal of a freelancer, dispute rulings, session auto-release and the 14-day silent-client approval            |
| "Is my money safe? Yes."                                    | The rules hold, but no unconditional guarantee exists. Say what the rules do                                                                                   |
| "No bidding"                                                | Freelancers do send proposals (Decision #154). Say instead that proposals are metered and can never be bought in bulk                                          |
| "Teams that already work together"                          | Nothing checks shared history. A team formed yesterday qualifies                                                                                               |
| "One team for the whole job"                                | A team applies to a **stage** and holds only the stages it is accepted on                                                                                      |
| "Never overloaded"                                          | Capacity is checked when work is claimed or assigned, not when someone is seated on a stage, and sessions do not count (Decision #214)                         |
| "Everyone who gets paid is ID-verified"                     | Product sales and bookings can credit an unverified seller's wallet. *Withdrawal* is what is gated                                                             |
| "Instant payouts", "AI Income Smoother"                     | Both **Planned** ([`finance-model.md`](finance-model.md) §1.4)                                                                                                 |
| "Certified human" / "AI-free" / "100% human-made"           | Nothing on the platform verifies it, and Projective uses AI in its own infrastructure (§4.2)                                                                   |
| A competitor's fee or take rate                             | Only with a sourced, dated citation (#281)                                                                                                                     |

---

## 2. Positioning

### 2.1 Positioning statements

**For clients.** For businesses that need more than one skill to ship a result, Projective is the
marketplace where you hire a ready-made team and pay one stage at a time. Task marketplaces are
built around individuals, hourly billing and bought visibility. On Projective, every stage is priced
before it starts and paid for before work begins. Its money moves by rules both sides can read
before they agree.

**For freelancers.** For freelancers tired of competing alone, Projective is where you form a team
without forming a company. You get paid by rules you can read before you start. And you build a
reputation and a rank that no one can buy.

### 2.2 What we stand against, and the rule that answers it

These are the five contrasts in the brief, each tied to the mechanism that makes it true. Use the
**safe public line** column verbatim or close to it.

| What broke                                            | What Projective does                                                                                                                                                                                                                                        | Source                                                                                      | Safe public line                                                                                     |
| :---------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------- |
| **Solo isolation**: five strangers per project        | Teams need no incorporation and no joint bank account. A team applies as one unit (two active members minimum). Pay splits automatically into each member's agreed share, and any rounding dust stays in the team vault. The team builds one shared reputation. | [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §The "Virtual Agency" Concept                          | "One team, not five strangers."                                                                      |
| **Hourly tracking** and open-ended bills              | Every stage has a negotiated **Hard Budget**, and sessions have a fixed price. Profiles carry no hourly rate. A session sold by the hour is priced per scheduled sitting, never by a timesheet. Execution capacity is never sold.                           | `PRODUCT_SPEC.md` §The Negotiation Logic; [`finance-model.md`](finance-model.md) §1.1, §16.5 | "A fixed price per stage, agreed before work starts."                                                |
| **"Forever-escrow"**: money nobody can get out        | The **No Forever-Escrow Guarantee**: identity and a verified payout account are required *before* taking paid project work, joining a team or withdrawing (Decision #196). A submission the client ignores is approved automatically after 14 days, with reminders at 7 and 13 (Decision #599). | `PRODUCT_SPEC.md` §Escrow, Wallets & Finance 5                                              | "If a client goes silent, the work is approved after 14 days, with reminders on day 7 and day 13."   |
| **All-or-nothing risk** on both sides                 | **No hold, no work** (Decision #165): nobody starts until the stage's money is held. **Fair Exit** pays for work under way at a tier derived from progress. The client may raise the tier, never lower it, and the team has 48 hours to contest (Decision #594). | `PRODUCT_SPEC.md` §Ending a Stage Early; [`finance-model.md`](finance-model.md) §3          | "Work only starts once it's paid for. If it stops, Fair Exit decides the least the team has earned." |
| **High fees**                                         | The team pays 12% on the first £1,000 from a client, then 10%, then 8% above £4,000. The client pays a 3.5% service fee, at most £50 a stage, inside the price shown. Card processing is absorbed. A full refund returns the service fee. No plan buys a lower fee. | [`finance-model.md`](finance-model.md) §1.1, §16.4                                          | "The longer you work together, the less the team pays. You pay the price you see, fee included."     |
| **Opaque pay-to-win ranking**                         | **Standing** is earned from delivery data and never bought. Raw earnings and proposal counts never count. There are no public earnings leaderboards. Promoted placement is a separately labelled "Promoted" slot, never rank (Decision #454).               | `PRODUCT_SPEC.md` §Standing, Mastery & Progression; [`finance-model.md`](finance-model.md) §16.3, §16.5 | "Rank is earned. Paid placement is labelled, and it never changes your rank."                        |
| **Proposal spam**                                     | Proposals are metered (Free 50 a week, Pro 150), refunded when withdrawn, and **never sold à la carte**                                                                                                                                                     | [`finance-model.md`](finance-model.md) §16.2                                                | "You can't buy your way to the top of a shortlist."                                                  |

### 2.3 Message house

**Umbrella:** *Work, rehumanized: teams you can hire, rules you can read, reputation you can't buy.*

| Pillar                                   | Claim                                                         | Proof points (all shipped; check the claims sheet before use)                                                                                                                                             |
| :--------------------------------------- | :------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Money moves by rules, not goodwill** | Both sides know, before they agree, how money gets in and out | No hold, no work · Fair Exit floor and 48-hour contest window · 14-day silent-client approval · 7-day clearing (3 to 5 days for higher Standing when the client approves), then withdrawal (minimum about £50, no fee) · full refunds back to the wallet, service fee included · processing absorbed |
| **B. Teams are first-class**             | A team is a business without the paperwork                    | No incorporation · one application as one unit · automatic splits · team vault · one public page with its own Standing · Invite by `@handle` or email                                                       |
| **C. Reputation is earned, never bought** | Rank tracks reliability and availability, not spend           | Standing inputs (completion, on-time delivery, client reviews, dispute-free rate, workload reliability, tenure) · volume floors per rung · Discovery Boost for available newcomers · workload-aware ranking |

### 2.4 Who we are talking to

| Audience                               | Phase | What they need to hear                                         | Hard limits                                                        |
| :------------------------------------- | :---- | :------------------------------------------------------------- | :----------------------------------------------------------------- |
| **Freelancers who already collaborate** (designer + developer, video + copy) | 1–3 | "Make it official without a company; get paid without chasing" | 18+ to join or earn through a team ([`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §Age guardrails)    |
| **Solo freelancers curious about agencies** | 1–2 | "You don't need to found an agency. You need a team and rules" | Same                                                               |
| **SME and startup buyers** needing several skills | 2–3 | "Hire one team, pay one stage at a time"                      | Clients need no ID to hire. A business needs KYB to spend from a pooled wallet |
| **Enterprise procurement**             | Later | Not targeted                                                   | Not until an enterprise can go active (LANDING §5.1 "Built for enterprise buyers") |
| **Under-16s** (common on TikTok/Reels) | —     | Never targeted with sign-up CTAs                               | Nobody under 16 receives Marketing on any channel (PRD-C20)        |

---

## 3. Founder-led narrative engineering

### 3.1 The spine (five beats every flagship episode can sit on)

This plan **does not invent the founder's biography.** `/about` leaves out its founders band until
real founders are supplied (Decision #279 (K)). The same rule binds video. The `[FOUNDER INPUT]`
lines below must be filled in by the founder before Arc 1 is scripted.

1. **The wound.** A specific moment where the gig system failed the founder or someone close to
   them. `[FOUNDER INPUT: the scene, the money at stake, what it cost]`.
2. **The diagnosis.** This was a design problem, not a people problem. Marketplaces were built for
   isolated transactions, which produced the three flaws in [`vision.md`](vision.md): freelancer
   isolation, negotiation fatigue and all-or-nothing procurement risk.
3. **The architecture.** Each rule is an answer to a failure: pillars A–C (§2.3). The founder
   explains the *trade-off* each rule cost, not only its benefit.
4. **The stakes.** AI turns isolated tasks into commodities. Work that cannot be commoditised needs
   a unit of trust bigger than one person and smaller than an agency (§4).
5. **The invitation.** Form one of the Founding Teams (§6.1). `[FOUNDER INPUT: why now, why
   personally]`.

### 3.2 Three on-camera roles

| Role            | What the founder does                                                      | Source material                                                                                                                  |
| :-------------- | :------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- |
| **The Architect** | Explains one rule and what it cost to choose it                           | The decision log ([`../reference/decisions/README.md`](../reference/decisions/README.md))                                       |
| **The Builder** | Shows real progress: what shipped this week and what is still missing       | `/changelog` (Decision #278), [`../readiness/PRODUCTION_READINESS.md`](../readiness/PRODUCTION_READINESS.md), `/feedback` roadmap |
| **The Witness** | Hands the camera to Founding Teams and their real work                      | The Human-Built Proof challenge (§4.5), with consent                                                                             |

Using the readiness tracker on camera is a deliberate trust move. "Here is what is still missing
before launch" is a sentence competitors cannot say, and it keeps prelaunch content honest about
what is shipped versus Coming soon.

### 3.3 Decision Diaries: a recurring format the repo already wrote

Every row of the decision log is a story with built-in tension: the context, the options, the
ruling and its consequence. Seed list:

| Episode hook                                                         | Decision                        |
| :------------------------------------------------------------------- | :------------------------------ |
| "Why nobody on Projective can start work on an unpaid stage"         | #165 No hold, no work           |
| "We check freelancers *before* they take paid work. Here's what it costs us." | #196 payout-ready before paid work |
| "What happens when a client just disappears"                         | #599 14-day silent-client approval |
| "Ending a project halfway, fairly"                                   | #338 P1, #594 Fair Exit floor and 48-hour window |
| "We pay the card fees. Here's why."                                  | #531 (A) processing absorbed    |
| "You can buy a promoted slot. You can't buy rank."                   | #454 promoted ≠ rank            |
| "Why we'll never sell proposal credits"                              | [`finance-model.md`](finance-model.md) §16.2 |
| "No leaderboards, no login streaks: designing against the arcade"    | [`finance-model.md`](finance-model.md) §16.5 |
| "Stay with a client and the fee falls: 12%, 10%, 8%."                | #764, [`finance-model.md`](finance-model.md) §1.1, §16.4 |
| "A team can't go public without showing its work"                    | #720 (two showcase pieces to publish) |

---

## 4. The "Rehumanizing Work" storyline

### 4.1 Thesis

AI commoditises the *isolated task*: one logo, one function, one blog post. Three things stay scarce
and get more valuable: **judgment** (choosing what to build), **taste** (knowing when it's good),
and **accountability for the edge cases**. A fourth thing is something one person cannot supply:
**chemistry across disciplines**, which shows in the handoffs between design, build, copy and test.

The unit that sells all four is a small team with skin in the game. On Projective that skin is
literal. Work starts only once the stage's money is held. Its Standing records on-time
delivery and its dispute-free rate. Its public page carries one reputation for the whole team.

### 4.2 The honesty guardrail on AI

Projective is **not anti-AI**, and this storyline must never imply otherwise:

- Projective uses AI in its own infrastructure. Discovery can rank with Voyage AI embeddings (wired,
  gated off by default; Decision #179,
  [`../api/EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md`](../api/EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md)
  §5).
- Our own market thesis is that AI is infrastructure: most freelancers already use it
  ([`market-analysis.md`](market-analysis.md) §3).
- **The stance:** *AI is a tool. Accountability is human.* We mock lazy work, never the people who
  use AI. We never claim the platform is or verifies "AI-free".
- **Our own production follows the same line.** We use no AI-generated faces, voices or
  testimonials. AI tools for transcription, captions and research are fine, and our About page says
  so.

### 4.3 Essay concepts (flagship video essays)

Each essay uses the §5.5 script template. Product mentions stay within 30% of the runtime.

| #  | Title                                           | Thesis in one sentence                                                                                   | Product bridge (≤30%)                                                              |
| :- | :---------------------------------------------- | :------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- |
| E1 | **AI Ate the Task. It Can't Eat the Outcome.**  | Clients never wanted tasks. They wanted outcomes, and outcomes span disciplines.                         | Stages, not gigs: one team carries a stage from Ready to Completed                 |
| E2 | **Taste Is a Team Sport**                       | Quality is lost in handoffs, and a team that owns the handoffs owns the quality                          | Team splits and one shared reputation make handoffs everyone's problem            |
| E3 | **Who Do You Blame When the Model Is Wrong?**   | Accountability needs someone with something to lose                                                      | Escrow held before work; Standing counts on-time delivery and the dispute-free rate |
| E4 | **The Edge-Case Economy**                       | AI handles the median case. Clients pay for the edge cases.                                              | The Test category: validation as a paid, named stage                               |
| E5 | **Slop Is a Pricing Problem**                   | Race-to-the-bottom pricing makes slop rational, so change the incentives and quality follows             | Per-stage prices agreed upfront; no earnings leaderboards; rank never bought       |
| E6 | **The Last Mile Is Human**                      | Handover (teaching, documenting, transferring ownership) is where trust is won or lost                   | The Empower category; transfer records issued once the money clears                |

### 4.4 Side-by-side format: "Same Brief, Two Builds"

These are AI-vs-team comparison videos. The format earns trust only if it is fair. If it is
rigged, the internet will prove it.

**Rules.** Publish the brief in full. The AI build is done by a competent operator in good faith,
and every prompt is disclosed. The team build is documented end to end. Judging is blind, by named
practitioners who are not Projective staff. Both outputs are published in full. **Where AI wins,
say so.** That sentence is the most credible one in the series. Never name or disparage an AI vendor.

**Angles.** A landing page (design + copy + build). A brand identity system. An onboarding email
sequence. A bug bash on a demo app (Test). A product explainer script. A handover pack: docs and a
recorded walkthrough (Empower).

### 4.5 The "Human-Built Proof" prelaunch challenge

**What it is.** A public, three-week challenge for would-be Founding Teams. A team of 2–5 people
takes one published brief, ships it, and documents the human decisions behind it: the decision log,
rejected directions, critique notes and handoff notes.

**Why it's built this way.**

- **It produces exactly what a team needs to go live.** A Team publishes only with a complete
  profile: photo, headline, story and **two showcase pieces** (Decision #720). The challenge entry
  becomes those showcase pieces.
- **It forces team formation against a deadline,** which is the hardest step in the founding funnel
  (§6.1).
- **It supplies Arc 4's content** with real work from real teams (the Witness role).

**Rules.**

| Rule                                             | Reason                                                                                                         |
| :----------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| Every member is 18 or older                      | Joining teams is adult-only ([`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §Age guardrails)                             |
| AI tools are allowed and must be disclosed       | The proof is *judgment*, not abstinence (§4.2)                                                                 |
| The brief is fictional; entrants keep their IP   | No client and no money, so no escrow and no implied engagement                                                 |
| Recognition: no badge, no Standing, no rank      | Trust signals are earned and never awarded by hand; verification crests show only an authority's check (Decision #155) |
| Prizes are limited to the §6.1 "allowed" perks; any cash prize needs counsel | Prize-promotion law varies by country                                                       |

**Judging rubric (100).** Problem framing 25 · craft 25 · cross-disciplinary integration 20 ·
decision trail 20 · handover quality 10.

**Timeline.** The brief is published in **W8**, entries close at the end of **W10**, and results
air in **W11**.

---

## 5. The "Anchor & Atomize" distribution engine

### 5.1 Cadence

- **One flagship per week:** a YouTube video essay or build documentary, 8–15 minutes.
- **At most one second high-effort piece per week,** built from scratch: a long-form written
  essay, a flagship X thread, or a LinkedIn carousel with original diagrams.
- **Everything else is cut from the flagship,** plus native raw founder reflections, which are low
  production by design. No daily posting quotas.

### 5.2 Weekly production workflow (a one-week buffer)

Flagship N+1 is produced while flagship N is being distributed. A missed day never misses a publish.

| Day     | Produce (flagship N+1)                                                       | Distribute (flagship N)                                                    |
| :------ | :--------------------------------------------------------------------------- | :------------------------------------------------------------------------- |
| **Mon** | Research; one-sentence thesis; claims sheet started (§5.6)                   | TikTok/Reels cut #2 · LinkedIn carousel                                     |
| **Tue** | Script (§5.5) · shot list · screen captures from the real build              | X thread (the engineering or design trade-off)                              |
| **Wed** | Film the founder on camera (A-roll) · batch 2–3 raw founder verticals        | Facebook group seeding (1–2 groups) · TikTok/Reels native reflection        |
| **Thu** | Edit to picture lock · 3 title + thumbnail pairs · **claims gate sign-off**  | **Publish flagship N on YouTube** + one Short + community post              |
| **Fri** | Captions, chapters, end screen                                               | Newsletter digest (general list) · LinkedIn founder post · TikTok/Reels cut #1 |
| **Sat** | —                                                                            | X single posts (queued)                                                     |
| **Sun** | —                                                                            | 30-minute metrics review (§8.4)                                             |

**Time budget (estimate).** About 25–30 hours a week for a solo founder. About 15 hours of founder
time with a part-time editor, who takes the Thursday and Friday edit and every cut-down. Hire the
editor before Arc 2. The edit is the first thing to slip.

### 5.3 Repurposing matrix (per flagship)

| Platform              | Role                                         | Assets per flagship                                                                  | Format rules                                                                                 | CTA                                                          | Primary KPI                                   |
| :-------------------- | :------------------------------------------- | :----------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------- | :----------------------------------------------------------- | :-------------------------------------------- |
| **YouTube**           | Depth and trust; the archive                  | 1 flagship (8–15 min) · 1 Short · 1 community post                                    | Chapters; the thesis said aloud before 1:15; product ≤ 30% of runtime                        | Founding list (Phase 1) · `/join` (Phase 2+)                 | Average % viewed; 30-second retention          |
| **TikTok & Reels**    | Reach; the founder's face and voice          | 4 verticals, 45–75 s: 2 cut from the flagship, 2 native raw reflections              | Hook on screen in the first 2 s; captions burned in; one idea per video; no link in the voiceover | Profile link → founding list                                  | Average watch %; shares per 1k views          |
| **X**                 | Credibility with builders                    | 1 thread (6–10 posts) on an engineering or design trade-off · 3 single posts          | Diagrams over screenshots; name the decision number; end on the open question                | `/changelog` · `/feedback`                                   | Bookmarks per 1k impressions; builder replies |
| **LinkedIn**          | Trust with buyers and agency owners          | 1 carousel (8–10 slides) · 1 founder text post                                       | Slide 1 is the claim; one proof per slide; last slide is a single CTA                        | Founding list (teams) · "Hiring a team?" interest (buyers)   | Comments from buyers and agency owners; DMs   |
| **Facebook**          | Seeding into niche builder and agency groups | 1–2 group posts                                                                      | Native text that brings value first; follow each group's link rules; disclose who we are     | The discussion itself → newsletter                           | Approved posts; comments per post; removals = 0 |
| **Newsletter** (`general`) | Owned audience                          | 1 weekly digest                                                                      | Double opt-in, list by list ([`PRODUCT_SPEC.md`](PRODUCT_SPEC.md), "The newsletter is double opt-in") | Founding topic (§6.1)                                         | Confirmed subscribers; click rate             |
| **`/articles`** (Phase 2+) | Search                                  | 1 article per flagship                                                               | One canonical address per article (Decision #271); links to the matching `/help` article     | `/join`                                                      | Organic sessions; article → `/join`           |

### 5.4 Platform playbooks

- **YouTube.** Titles state a tension, never a feature ("What happens when a client disappears?",
  not "Introducing auto-approval"). Thumbnails show one face and at most three words. Every Arc's
  first episode carries a pinned comment linking the arc playlist.
- **TikTok & Reels.** The raw reflections are the reason people follow, so do not over-produce
  them. One take, natural light, one sentence of tension, one sentence of conviction. Never put a
  sign-up CTA in a video built for broad reach (an under-16 audience; §2.4).
- **X.** Write for builders. Show the SQL-level reasoning in plain words. Each thread maps to one
  decision. Reply to every substantive question within 24 hours. Replies are the distribution.
- **LinkedIn.** Agency owners and buyers want risk removed. Lead with the money rules (pillar A),
  then teams (pillar B). The founder posts as a person. A company page alone is not enough.
- **Facebook groups.** Read each group's rules first. Post at most once per group every two weeks.
  Lead with a useful artefact, such as a stage-pricing worksheet or a scope checklist. Answer in the
  thread. A removed post is a signal to stop, not to repost.

### 5.5 Templates

**Flagship script (12-minute reference).**

| Time        | Beat                                   | Rule                                                                                       |
| :---------- | :------------------------------------- | :----------------------------------------------------------------------------------------- |
| 0:00–0:30   | **Cold open**: a concrete scene        | A person, a moment, money at stake. No logo, no "in this video"                            |
| 0:30–1:15   | **Promise and stakes**                 | Say the thesis sentence aloud                                                              |
| 1:15–3:30   | **Act 1, the system**                  | Diagnose the incentive, not a villain                                                      |
| 3:30–7:30   | **Act 2, the mechanism**               | One rule, the trade-off it cost, and one honest limit                                      |
| 7:30–10:30  | **Act 3, the human proof**             | A real team, a real artefact, or the build itself                                          |
| 10:30–12:00 | **Resolution and invitation**          | One CTA, said once                                                                         |

**Short-form hooks** (each example is true today; re-check the claims sheet before use):

| Pattern                  | Example                                                                                                       |
| :----------------------- | :------------------------------------------------------------------------------------------------------------ |
| **Rule reveal**          | "On Projective, nobody can start work until the stage is paid for. That protects the freelancer *and* the client." |
| **The feared question**  | "What happens if your client just… disappears? Here, the work is approved after 14 days."                     |
| **Trade-off confession** | "We decided to pay the card fees ourselves. Here's why."                                                      |
| **Inversion**            | "Freelancers don't need more clients. They need fewer strangers."                                             |
| **Earned, not bought**   | "You can pay for a promoted slot. You can't pay for rank. Here's the difference."                             |
| **Raw reflection**       | "`[FOUNDER INPUT]` I almost quit building this the week we…"                                                  |

**X thread.** (1) The decision as a question. (2) The naive answer and why it fails. (3–6) The
options we weighed. (7) The ruling. (8) What it cost us. (9) What's still open. (10) A link to the
changelog or the feedback board.

**LinkedIn carousel.** (1) The claim. (2) The buyer's fear. (3–7) One rule per slide, each with a
one-line proof. (8) What we don't promise. (9) Who it's for. (10) One CTA.

**Facebook seeding post.** Start with the problem in the group's own language. Give the useful
artefact in full. Add one line saying who we are and that we are building Projective. Ask a
question back. No link unless the group allows one.

### 5.6 The claims sheet (one per flagship; the publish gate)

| Column            | Content                                                                         |
| :---------------- | :------------------------------------------------------------------------------ |
| Line              | The exact sentence, with its timestamp or slide number                          |
| Register          | Narrative · product                                                             |
| Proof             | A `LANDING.md` §5 claim ID, or the spec/finance section that proves it          |
| Status            | Shipped · live figure (threshold met) · Coming soon                             |
| Competitor source | URL + access date, or "none, so the line is cut"                                |
| Consent           | For any real person or team shown                                               |

The flagship does not publish until every row is filled in. This mirrors how the landing's L6
launch gate walks its claims table.

---

## 6. Phased roadmap

### 6.1 Phase 1: Prelaunch Movement (Weeks 1–12)

**Start gate.** Content can start now. The Founding capture opens once the owner rules on §9 items
1–4, and the capture mechanism (below) is live.

#### The Founding Micro-Agencies programme

**Definition.** A **Founding Team** is a Projective Team that, inside the founding window,
reaches every state any team must reach. It is **published** with **at least two active members**,
and **everyone with a share of its earnings is payout-ready**: identity checked and payout account
verified by Stripe (Decision #196). Founding adds no exception to any rule.

**The funnel, and where each stage is measured.**

| # | Stage                        | Definition                                                                         | Measured in                                          |
| :- | :--------------------------- | :--------------------------------------------------------------------------------- | :--------------------------------------------------- |
| 1 | Subscriber                   | Confirmed on the founding list (double opt-in)                                     | Newsletter (option A below)                          |
| 2 | Team intent                  | Answered "I have a team" (captain) or "I need a team" (seat-seeker), with a discipline | Intent form                                       |
| 3 | Matched                      | A seat-seeker introduced to a captain                                              | Team Formation Sessions log                          |
| 4 | **Team formed**              | A Team exists on Projective with a second **active** member                        | App data (needs UAT access or launch, §9 item 3)     |
| 5 | **Founding Team verified**   | Published, ≥ 2 active members, every share-holder payout-ready                     | App data                                             |

**The team-formation mechanic (the brief's "squad formation").**

1. **Captains and seats.** Each sign-up picks a side, so the list doubles as a matchmaking pool.
   Disciplines map to CREATE categories, so a captain building a Create-heavy team can find a Test
   specialist.
2. **Team Formation Sessions.** A weekly live stream (YouTube Live or X Spaces). Seat-seekers pitch
   for 60 seconds and captains recruit live. It is content and matchmaking in one hour.
3. **The challenge as a deadline.** Human-Built Proof (§4.5) gives formation a date.
4. **The product does the rest.** Once a team has app access, its own Overview setup band takes
   over: invite a second member, set the split, complete the profile, verify the owner, publish
   ([`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §The "Virtual Agency" Concept). No parallel process.

**Scarcity, honestly.** Cap the Founding Teams at a number the owner sets from **real onboarding
capacity**. The proposal is 100. Close the window on a public date. Never show a fake counter.
Show the live count only once it reaches 10, the same minimum the public metrics use.

**Perks: what founding can and cannot buy.**

| ✅ Allowed                                                                                                                                       | ❌ Never                                                                                                                                          |
| :---------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- |
| A time-boxed **Pro Team comp** through `finance.entitlement_grants`, which can only *raise* a limit ([`../database/finance/Tables.md`](../database/finance/Tables.md)) | A lower fee. No plan or perk buys one; only an admin-approved volume contract does ([`finance-model.md`](finance-model.md) §16.4)                 |
| A founder office-hours call                                                                                                                      | Standing points or a rung (earned only, §16.3)                                                                                                   |
| A feature in an Arc 4 episode or LinkedIn post, with consent                                                                                     | Discovery rank or Discovery Score points (earned-only; `/help/discovery-score`)                                                                  |
| Early roadmap voice on `/feedback`                                                                                                               | A "Founding" badge on the profile: trust signals are never awarded by hand (Decision #155), and non-actionable metadata is never a tag (root `CLAUDE.md` §3.7) |

Name the programme **"Founding Micro-Agencies"** in narrative and **"Founding Teams"** on
Projective's own pages. Do **not** reuse "Founding Partner": that term already names the client's
shared royalty on a project-derived product ([`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §Revenue &
Royalties).

**The capture mechanism.**

- **Option A (recommended): a `founding` newsletter topic.** It reuses the double opt-in, the
  provider sync and the one-click unsubscribe that already exist. Today the topics are
  `{general, changelog}` and the capture sources are `footer · landing · explore · changelog`
  ([`../database/community/Tables.md`](../database/community/Tables.md)). Adding a topic and a
  source is a schema change: edit the migration in place, plus the Zod `NEWSLETTER_TOPICS` and
  `NewsletterSource`, plus the community docs, all in one change. The newsletter row holds an
  address and its topics only. **Keep it that way.** Intent answers (funnel stage 2) belong
  in a separate form, not on that row. This depends on **PRD-E11** and **PRD-E14** closing: a real
  issue sent from a hosted environment ([`../readiness/PRODUCTION_READINESS.md`](../readiness/PRODUCTION_READINESS.md)).
- **Option B: an external form tool.** It is faster, but it adds a new processor of personal data,
  which needs a privacy-notice update, and it collects consent outside the double opt-in. Use it
  only if A cannot ship before W4.
- **Either way:** the form says the programme is 18+. Nobody under 16 is ever mailed (PRD-C20).

#### The four narrative arcs (3 weeks each)

| Arc                                       | Weeks | Objective                                                         | Emotional job                  | Rules on screen                                                   | Founding milestone                               |
| :---------------------------------------- | :---- | :---------------------------------------------------------------- | :----------------------------- | :---------------------------------------------------------------- | :----------------------------------------------- |
| **1. The Broken System**                  | 1–3   | Name the enemy: isolation, all-or-nothing risk, bought rank       | "It's not you. It's the design." | None yet: diagnosis only (vision.md's three flaws)                | Newsletter `general` list open                    |
| **2. Designing the Solution**             | 4–6   | Show the architecture: pillars A–C                                | Relief, then curiosity         | No hold, no work · Fair Exit · No Forever-Escrow · Standing        | Founding list opens (W4)                          |
| **3. Building in the Trenches**           | 7–9   | Prove it's real: the build, the decisions, the gaps               | Trust through transparency     | Decision Diaries · readiness tracker · the Rehumanizing essay      | Human-Built Proof opens (W8); first Team Formation Session |
| **4. Founding Cohort & Scarcity**         | 10–12 | Convert: form teams, verify, close the window                     | Belonging, urgency             | Teams setup band · payout-ready gate · Pro Team comp              | Window closes (end of W12)                        |

### 6.2 Phase 2: Launch and top-of-funnel acquisition (Months 1–3 after launch)

**Start gate.** Public launch is the owner's call against the Production tier of
[`../readiness/PRODUCTION_READINESS.md`](../readiness/PRODUCTION_READINESS.md). The escrow-terms
link appears only once a lawyer has reviewed the terms (LANDING §4.6). Claims follow §1.1 from day
one.

**Launch week (Week 0).** Founding Teams' public pages go live. A "Doors open" flagship features
three Founding Teams and their challenge work. A LinkedIn buyer post states "Hire a team, pay one
stage at a time". Live figures appear only once they clear the threshold.

#### "Zero to Independent: How to Become a Freelancer in Any Niche"

There are 12 modules plus an orientation, one a week: a flagship video, an `/articles` piece and a
carousel. Teaching is **80% mastery and 20% product** (more general than Phase 3's 70/30, because
this is top of funnel).

| #  | Module (video + article)                          | Search intent it answers                    | Mastery lesson (80%)                                                    | Product bridge (20%)                                                                                                    |
| :- | :------------------------------------------------ | :------------------------------------------ | :---------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------- |
| 0  | **The Independent's Map**                         | how to become a freelancer                  | You sell outcomes, not hours                                            | Stage-based work, explained                                                                                             |
| 1  | **Pick a Niche by Problem, Not Skill**            | how to choose a freelance niche             | Problem × buyer × frequency                                             | The CREATE categories as a map of what clients buy                                                                      |
| 2  | **Package an Outcome**                            | productised service examples                | Four shapes of work                                                     | The four service types: Deliverable · One-Off · Pipeline · Session ([`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §Projects & Services) |
| 3  | **Price the Stage, Not the Hour**                 | how to price freelance projects             | Anchors, ranges, counter-offers                                         | Soft Budget (the anchor) vs Hard Budget (the contract); intensity pricing Low 0.75× / Standard 1× / High 1.5× (Decision #414) |
| 4  | **Proof of Work Before Your First Client**        | freelance portfolio with no clients         | Spec work, case-study structure                                         | Showcase pieces; portfolio display rights under the client-first IP default                                             |
| 5  | **A Profile That Converts**                       | freelance profile tips                      | Headline, story and proof order                                         | The go-live baseline: photo, headline, story, ≥ 3 skills                                                                |
| 6  | **Get Verified Before You Need It**               | is it safe to freelance online              | Why verification protects the earner                                    | Stripe checks ID and bank details before paid project work, joining a team or withdrawing (No Forever-Escrow)           |
| 7  | **Your First Client: The Discovery Call**         | how to get your first freelance client      | Qualifying, listening, the next step                                    | Courtesy calls (free) vs paid consultations                                                                             |
| 8  | **Scope Protection I: Lock the Terms**            | freelance scope creep                       | Acceptance criteria and revision limits                                 | Price and project type freeze once someone is onboarded; free revision rounds, then paid ones (Decision #167)           |
| 9  | **Scope Protection II: When the Work Grows**      | client keeps adding work                    | Change requests and saying no                                           | Workload Intensity reporting; Fair Exit as your floor                                                                   |
| 10 | **Get Paid Without Chasing**                      | freelance payment protection                | Deposits, milestones, payment terms                                     | Work starts once it's paid for; 7-day clearing; 14-day silent-client approval                                           |
| 11 | **From Solo to Team**                             | how to start a freelance agency             | Partners, roles, splits, conflict                                       | Teams with no incorporation; split templates; the team vault; the two-member rule                                      |
| 12 | **Reputation That Compounds**                     | how to get more freelance clients           | Reliability beats virality                                              | Standing inputs; trust signals; CREATE mastery                                                                          |

**A parallel buyer track (LinkedIn-led).** "Hire a team, not five strangers" case studies. Use only
real, consented engagements, with figures from the public metrics.

### 6.3 Phase 3: The Evergreen CREATE Operating System (Month 3 onward)

**The 70/30 rule.** 70% is pure mastery, useful to someone who will never use Projective. 30% is how
Projective puts it into practice, with each rule marked **Built** or **Planned**. Each category runs
for two weeks: one flagship video essay, two long SEO articles and one carousel. Six categories make
a 12-week season. Season 2 goes one sub-discipline deeper per episode.

**The thread that ties the season together: CREATE mastery.** Every stage is typed by CREATE
category. A freelancer's specialisation (for example, "Create specialist" or "Advise specialist") is
**derived from what they have delivered**, not self-declared, and it feeds discovery matching
([`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §CREATE mastery). Per the spec, no competing marketplace can
compute this, because none has the stage taxonomy. Workload Intensity takes no CREATE-category
weight (Decision #338 P4). Never imply that one category "counts more".

| Category    | Definition (verbatim, [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §The CREATE Framework)                                  | 70%: mastery syllabus                                                                                    | 30%: how Projective puts it into practice                                                                                                                                                                                       | Flagship title                                   |
| :---------- | :----------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------ |
| **Create**  | Asset generation and production (e.g., UI Design, Code Implementation, Copywriting).                               | Briefs that de-risk; drafts and critique loops; craft systems (design systems, style guides); definition of done | **Built:** deliverable stages (a checklist plus files or proof of action); submit → review → accept or request a revision; price frozen per staffed stage; Fair Exit floor; client-first IP with Request to Sell and a shared royalty of 0–50% | *"Done Is a Contract, Not a Feeling"*            |
| **Run**     | Operational and maintenance activities (e.g., Server Management, Social Media Posting, Ad Monitoring).             | Runbooks, SLAs, cadence, reporting that clients read                                                     | **Built:** Pipelines (the "Engine"); claim-and-commit; the Chain Reaction locks the next stage's escrow on approval; workload caps. **Planned:** maintenance cycles with 48-hour negative confirmation ([`finance-model.md`](finance-model.md) §4) | *"Boring Is a Feature: The Craft of Running Things"* |
| **Educate** | Structured knowledge transfer (e.g., Programming Tutoring, Language Lessons).                                      | Curriculum design, cohorts vs 1-to-1, measuring learning                                                 | **Built:** sessions at a fixed price (no negotiation); group cohorts whose waitlist is served in order (Decision #455); per-sitting pricing; 24-hour cancellation notice; 24-hour review window; no-show claims                  | *"Teaching Is the Most Leveraged Freelance Skill"* |
| **Advise**  | Strategic consulting and high-level guidance (e.g., Architecture Review, Business Strategy).                       | Diagnosis before prescription; writing recommendations; pricing advice                                   | **Built:** free courtesy calls (a light no-show penalty) vs paid consultations held in escrow; 1-to-1 sittings                                                                                                                  | *"Advice Is a Product. Package It Like One."*     |
| **Test**    | Validation and quality assurance (e.g., Bug Hunting, Security Audits, User Testing).                               | Test plans, severity, reproducibility, reporting to non-experts                                          | **Built:** proof-of-action evidence (a screenshot or a "Task Complete" confirmation); the client's accept-or-revise gate. **Planned:** maintenance-cycle payouts for ongoing testing ([`finance-model.md`](finance-model.md) §4) | *"The Edge-Case Economy"* (E4)                    |
| **Empower** | Final handover and client enablement (e.g., Team Onboarding, Documentation Delivery).                              | Documentation that gets read; training the client's team; leaving well                                    | **Built:** a signed transfer record for each escrow once its money clears, checkable at `/legal/verify` (#643); a project's audit pack of agreements, invoices and transfer records (#646) | *"The Last Mile Is Human"* (E6)                   |

---

## 7. The 12-week prelaunch editorial calendar

Flagships publish on Thursday (§5.2). The flagship for W(n) is produced in W(n−1). Week 0 (before
W1) produces W1's flagship and the channel setup.

| Wk | Arc | Flagship (YouTube)                                                   | TikTok / Reels angles                                                          | X thread                                                       | LinkedIn                                                        | Facebook seeding                                   | Founding milestone                                         | CTA                     |
| :- | :-- | :------------------------------------------------------------------- | :------------------------------------------------------------------------------ | :------------------------------------------------------------- | :-------------------------------------------------------------- | :------------------------------------------------- | :--------------------------------------------------------- | :---------------------- |
| 1  | 1   | **The Gig Economy Optimised the Wrong Thing** (the founder's wound + diagnosis) | "Five strangers, one project" · founder reflection: why I started        | Why marketplaces reward isolation (the incentive model)        | Carousel: the three structural flaws                            | Agency-owner groups: "What broke your last multi-freelancer project?" | Channel and `general` newsletter open              | Newsletter              |
| 2  | 1   | **Who Holds the Money?** (the escrow problem both sides fear)        | "The client's fear vs the freelancer's fear" · "Paying up front for the whole job" | The two-sided trust problem in payments                     | Buyer post: the hidden cost of all-or-nothing hiring            | Freelancer finance groups: a payment-terms checklist | —                                                         | Newsletter              |
| 3  | 1   | **Pay-to-Win: When Rank Became Ad Spend**                            | "Who's at the top of the list, and why?" · founder reflection                   | Ranking by spend vs ranking by reliability                     | Carousel: what a shortlist should measure                       | Builder groups: "How do you pick a freelancer?"    | Intent form drafted (§9 item 4)                            | Newsletter              |
| 4  | 2   | **One Team, Not Five Strangers** (the micro-agency)                  | "A company without the paperwork" · "How a split works to the penny"            | Designing team payouts: splits, vault, rounding dust           | Agency-owner post: formalise without incorporating              | Collaborating-freelancer groups                    | **Founding list opens**                                    | Founding list           |
| 5  | 2   | **No Hold, No Work, and a Fair Way Out**                             | "Work starts once it's paid for" · "Ending a project halfway, fairly"           | Decision Diary: #165 + #594 (the 48-hour contest window)       | Carousel: how money moves, stage by stage                       | Client-side groups: a stage-funding explainer      | First 10 team intents → show the count (threshold met)     | Founding list           |
| 6  | 2   | **Reputation You Can't Buy**                                         | "You can buy a slot, not a rank" · "Why we killed leaderboards"                 | Standing: inputs, volume floors, why earnings don't count      | Buyer post: reading reliability, not reviews alone              | Freelancer groups: the reliability habits list     | Team Formation Session #1 (pilot)                          | Founding list           |
| 7  | 3   | **The Decisions Behind the Money** (Decision Diaries compilation)    | "We pay the card fees" · "What if the client disappears?"                       | #531 (A) absorbing processing: the cost and the reason         | Carousel: five rules we chose that cost us money                | Builder groups: an open-build update                | Team Formation Session #2                                  | Founding list           |
| 8  | 3   | **Rehumanizing Work: What AI Can't Be Accountable For** (E1 + E3)    | "AI ate the task" · first "Same Brief, Two Builds" teaser                       | Where AI wins, where teams win: an honest scorecard            | Buyer post: accountability is a team property                   | Agency groups: the challenge announcement           | **Human-Built Proof opens**                                | Challenge entry         |
| 9  | 3   | **Building a Marketplace in Public** (build doc: changelog + readiness tracker) | "What's still missing before launch" · founder reflection: the hardest week | The readiness scoreboard as a product practice                 | Founder post: shipping honestly                                 | Builder groups: the build doc                       | Team Formation Session #3; challenge midpoint               | Challenge / founding list |
| 10 | 4   | **The Founding Micro-Agencies** (programme reveal: rules, perks, cap) | "What founding gets you, and what it never will" · captain/seat explainer      | Why founding can't buy fee, rank or Standing                   | Carousel: the founding programme in 8 slides                    | Collaborating-freelancer groups                    | Challenge entries close (end of W10)                       | Founding list           |
| 11 | 4   | **Human-Built Proof: The Results** (the Witness episode)             | One vertical per finalist team (consented)                                      | Judging rubric and what the decision trails showed             | Team showcases, tagged with consent                             | Each finalist's own communities                    | Finalists start team setup (with app access, §9 item 3)    | Founding list           |
| 12 | 4   | **Doors Close: The First Founding Teams**                            | "Last call" · founder reflection: what the 12 weeks taught me                   | Retrospective: what the funnel data says                       | Buyer post: meet the teams launching first                      | Thank-you posts with results                       | **Window closes**; Founding Teams verified count published (if ≥ 10) | Launch-day list        |

---

## 8. Measurement

### 8.1 North stars

| Phase | North star                     | Definition                                                                                                                              | Why                                                                                                   |
| :---- | :----------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- |
| 1     | **Founding Teams verified**    | Teams published in the window with ≥ 2 active members, every share-holder payout-ready                                                  | It is supply the platform can actually seat. A waitlist count is not                                  |
| 2     | **Stages funded by new accounts** | Stages whose escrow is held, where the payer's account is younger than 90 days                                                       | This leads the investor key metric, value held in stage escrow ([`investor-summary.md`](investor-summary.md)) |
| 3     | **Content-sourced funded stages** | Funded stages whose payer or payee first arrived from an `/articles` page or a tagged campaign                                       | It proves the evergreen system compounds                                                              |

### 8.2 KPIs and starting targets

The targets are **starting hypotheses with no repo source.** Re-fit them at W4 and W8 against
actuals. The definitions are not hypotheses: keep them fixed so the trend means something.

| Phase | KPI                                         | Definition                                                                 | Starting target                         |
| :---- | :------------------------------------------ | :------------------------------------------------------------------------- | :-------------------------------------- |
| 1     | Founding list (confirmed)                   | Confirmed `founding` subscribers                                           | 1,500 by W12                            |
| 1     | Team intent rate                            | Intents ÷ confirmed subscribers                                            | ≥ 25%                                   |
| 1     | **Team formation rate**                     | Teams formed (stage 4) ÷ team intents                                      | ≥ 30%                                   |
| 1     | **Verification conversion**                 | Founding Teams verified (stage 5) ÷ teams formed                           | ≥ 60%                                   |
| 1     | Time to verified                            | Median days from formed to verified                                        | ≤ 10 days                               |
| 1     | Challenge entries                           | Complete Human-Built Proof entries                                         | ≥ 40 teams                              |
| 1–3   | YouTube average % viewed                    | Per flagship, after 7 days                                                 | ≥ 45%                                   |
| 1–3   | YouTube 30-second retention                 | Audience still watching at 0:30                                            | ≥ 70%                                   |
| 1–3   | Short-form average watch %                  | TikTok/Reels, per vertical                                                 | ≥ 60%                                   |
| 1–3   | X bookmarks per 1k impressions              | Per thread                                                                 | ≥ 8                                     |
| 1–3   | LinkedIn qualified comments                 | Comments from buyers or agency owners, per carousel                        | ≥ 10                                    |
| 1–3   | Facebook removal rate                       | Removed posts ÷ posts                                                      | 0                                       |
| 2     | Article → `/join` conversion                | Sign-ups ÷ article sessions                                                | ≥ 2%                                    |
| 2     | Go-live rate                                | New freelancers reaching the go-live baseline within 14 days ÷ new freelancers | ≥ 40%                               |
| 2     | Median funding → approval                   | From the public metrics (rounded up to the hour)                           | Track only                              |
| 3     | CREATE series organic sessions              | Monthly, all CREATE articles                                               | +15% month on month for the first season |

### 8.3 Attribution

- **UTM convention:**
  `utm_source={yt|tt|ig|x|li|fb|nl}&utm_medium={flagship|short|thread|carousel|group|digest}&utm_campaign=p{phase}-w{nn}&utm_content={asset-id}`.
  UTMs carry no personal data.
- **Gap:** a newsletter row records only the *page* of first capture (`source`), not the campaign.
  Campaign attribution needs a small work order that records the UTM set on the capture event in
  `analytics.events`. Until that ships, the founding form asks "Where did you hear about us?" (one
  optional choice).

### 8.4 Review rhythm and rules for changing course

- **Weekly (Sunday, 30 min):** the flagship's 7-day numbers, cut-down performance and funnel steps.
  Write down one decision.
- **Change a format** if it misses its retention floor on three flagships in a row.
- **Halve a platform's effort** if its CTA clicks per 1k impressions trail the median platform by 3×
  for four weeks.
- **At W4 and W8:** re-fit the targets (§8.2); re-check every Arc 3–4 claim against the readiness
  tracker.

---

## 9. Decisions the owner needs to make

| # | Decision                                         | Options                                                                                                   | Recommendation                                                        | Lands in, if adopted                                                                                                   |
| :- | :----------------------------------------------- | :-------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------- |
| 1 | Vocabulary registers (§1.2)                      | (a) "micro-agency" in narrative only, "team" everywhere for "squad" · (b) use the brief's "squad" too      | (a): it keeps #283 intact and every video consistent with the product | This doc only                                                                                                          |
| 2 | Founding programme: cap, window, perk            | Cap 50 / 100 / 250 · comp length 6 / 12 months                                                            | 100 teams; a 12-month Pro Team comp via `entitlement_grants`          | [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) (Freelancers & Teams) + [`finance-model.md`](finance-model.md) §16. A perk is a business rule |
| 3 | Is the founding cohort the UAT cohort?           | Yes: founding teams are the external beta · No: they wait for public launch                               | Yes. Stages 4–5 of the funnel need app access before launch           | [`../readiness/PRODUCTION_READINESS.md`](../readiness/PRODUCTION_READINESS.md) UAT rows                                |
| 4 | Capture mechanism                                | A: `founding` newsletter topic · B: external form                                                         | A, if PRD-E11/E14 close by W4; B as the fallback                      | A: community migration + Zod + `database/community/` in one change                                                     |
| 5 | Human-Built Proof terms and prizes               | Perks only · perks + cash                                                                                 | Perks only for the first run                                          | Counsel, if cash                                                                                                       |
| 6 | Founder story inputs and on-camera presence      | —                                                                                                         | Needed before W1 scripting                                            | §3.1 `[FOUNDER INPUT]` lines                                                                                           |
| 7 | Competitor citations                             | Source and date each one · describe mechanisms only                                                       | Mechanisms only, until a sourced claims sheet exists                  | §5.6 claims sheets                                                                                                     |

---

## 10. Risks and compliance

- **Endorsements.** Founding Teams or creators who promote Projective in exchange for a perk must
  disclose it (`#ad` or the platform's paid-partnership label). A comped plan counts as payment.
- **Minors.** Sign-up CTAs never appear in content built for under-16 reach. The founding form and
  the challenge are 18+ (§2.4).
- **Overclaim drift.** The biggest risk is a true-sounding line that the code does not back. The
  claims sheet (§5.6) is the control. Re-walk it whenever a related decision lands.
- **Founder burnout.** One flagship a week with a one-week buffer is the ceiling. If the buffer is
  used up twice in an arc, drop the second high-effort piece, not the flagship.
- **Group-seeding backlash.** The value-first rule and the once-per-two-weeks limit (§5.4) hold. A
  removal stops posting in that group.

---

## 11. Source map

| This plan                         | Source of truth                                                                                                                                                                      |
| :-------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claims, vocabulary (§1)           | [`../flows/LANDING.md`](../flows/LANDING.md) §4–§5.1 · Decisions #277, #281, #283 ([`../reference/decisions/README.md`](../reference/decisions/README.md))                              |
| Fee and commission (§1.1, §2.2)   | [`finance-model.md`](finance-model.md) §1.1, §1.2, §16.4 · Decision #531 (A)                                                                                                         |
| Escrow rules (§2.2, §2.3)         | [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §Escrow, Wallets & Finance 2 and 5 · §Ending a Stage Early (Fair Exit) · [`finance-model.md`](finance-model.md) §3                               |
| Teams (§2, §6.1)                  | [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §The "Virtual Agency" Concept · Decisions #196, #228, #720                                                                                      |
| Standing and discovery (§2, §6.3) | [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §Reputation & Discovery, §Standing, Mastery & Progression · [`finance-model.md`](finance-model.md) §16.2, §16.3, §16.5, §16.7                    |
| CREATE (§6.3)                     | [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §The CREATE Framework, §CREATE mastery · [`finance-model.md`](finance-model.md) §2, §4                                                           |
| Plans and perks (§6.1)            | [`finance-model.md`](finance-model.md) §1.3, §16 · [`../database/finance/Tables.md`](../database/finance/Tables.md) (`entitlement_grants`)                                             |
| Newsletter and capture (§6.1)     | [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) (the newsletter is double opt-in, Decision #480) · [`../database/community/Tables.md`](../database/community/Tables.md) · PRD-E11, PRD-E14, PRD-C20 |
| Positioning and market (§2)       | [`vision.md`](vision.md) · [`investor-summary.md`](investor-summary.md) · [`market-analysis.md`](market-analysis.md)                                                                 |
| Launch gates (§6.2)               | [`../readiness/PRODUCTION_READINESS.md`](../readiness/PRODUCTION_READINESS.md) · [`../readiness/USER_FLOWS.md`](../readiness/USER_FLOWS.md)                                         |
