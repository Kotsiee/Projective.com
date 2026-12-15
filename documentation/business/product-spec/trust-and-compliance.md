# Disputes, identity, compliance and privacy mode

Dispute resolution, verification, tax, regulatory duties and screen sharing.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Dispute Resolution

While Projective's Stage-based architecture and "Digital Handshakes" minimize friction, disputes can
occur. Our resolution process is designed to be data-driven, objective, and prioritized toward
mutual agreement.

> **As built (Decisions #531 (B), #548, #549; PROJECTS EX2, 2026-11-24).** A session's dispute is a
> no-show claim, or a sitting with no attendance record: §3's attendance audit decides what it can,
> and the rest goes to the other side for 48 hours and then to an operator, who releases, refunds or
> splits the escrow (`00001260_functions_finance_disputes.sql`). **Stage work** can be disputed by
> either side: the client or the freelancer raises a dispute on a ticket's money on one stage, while
> it is held (the work submitted for review) or within the pending window after approval, which
> freezes the earnings still clearing. That window is 7 days, or 5, 4 or 3 when the client approved the
> work of a Trusted, Expert or Elite seller (§Escrow, Wallets & Finance 5), and the client's time to
> dispute is the same. Phase 1 is the built 48-hour respondent deadline (#548 ruling
> 4): inside it, and until a ruling, either side offers the freelancer's share as a percentage, and
> the other side accepting it settles the case at once through Fair Exit's arithmetic; otherwise the
> respondent's statement, an escalation or the deadline sends it to a Projective auditor (Phase 2),
> who releases, refunds or splits. While a dispute stands the ticket neither moves nor is claimed, and
> the board shows it Disputed (#549). A freelancer may also contest a Fair Exit's tier inside its
> 48-hour contest window (§Stage Management 5), which opens the same case on the money the window
> holds, the freelancer as the claimant (Decisions #594, #602). A ruling on money already released
> takes back what the
> freelancer is no longer due from their clearing earnings and returns it to the client with the
> commission and the client's service fee on it. The Evidence Vault of §1 is built for a ticket dispute (PROJECTS EX3; #548
> (6)): the raise itself freezes, in the same transaction, a manifest of the ticket's and stage's terms
> as they stood, the contested escrows, the ticket's history, every submission on the stage with its
> files (each by its stored hash), and the messages of the stage's rooms (each one's current text, a
> deleted one's empty, and since Decision #562 its edit and delete trail: each replaced text by
> when, by whom and the SHA-256 of its words, which only operators read). The manifest's SHA-256 is
> fixed with it, and the files' bytes
> are copied into a private store no client can reach. The parties read the manifest and its hash, a
> Projective auditor the raw snapshot; nothing purges it (⚖️ retention is counsel's, audits/rulings.md
> E2.5). The Dispute Summary PDF of §5 (the case, its timeline, statements, offers, ruling and the
> vault's hash) downloads from the case for either party or an auditor at any point, not only after a
> ruling. The board, session presence metadata and Business/Team channels are not in the vault yet.

### 1. The Evidence Vault (Immutable Audit)

The moment a formal dispute is raised, the `DisputeService` creates an **Evidence Vault**. This is a
point-in-time, immutable snapshot of the project’s state, ensuring that neither party can "clean up"
or delete evidence after a dispute has begun.

The Vault captures:

- **The Board:** All internal tasks, their completion status, and who checked them off.
- **Communications:** Full chat logs from General, Stage, and relevant Business/Team channels.
- **Files:** The exact versions of files submitted for the disputed stage.
- **Metadata:** IP addresses, timestamps for "Digital Handshakes" (sessions), and browser metadata
  for presence verification.

### 2. The Resolution Lifecycle

We utilise a tiered escalation model to reduce the need for platform intervention and speed up
capital recovery.

#### Phase 1: Mutual Resolution (The "Refund Offer")

Before an auditor is assigned, the system forces a 48-hour "Cooling Off" period where the parties
must attempt a manual settlement.

- **The Tool:** A specialised interface where the Client can request a partial refund (e.g., "Give
  me back 50% of the Escrow") or the Freelancer can offer a partial release.
- **The Outcome:** If both parties agree to a percentage, the `EscrowService` executes the split
  immediately and closes the dispute.

#### Phase 2: Platform Intervention (The "Audit")

If no agreement is reached in Phase 1, either party can escalate the case to a **Projective
Auditor**.

- **Audit Process:** A neutral third party reviews the Evidence Vault against the original **Stage
  Requirements** and **CREATE Framework** objectives.
- **Decision:** The Auditor has the authority to release the funds to the freelancer, refund them to
  the client, or execute a split they deem fair based on the proof of work.

### 3. Session-Specific Disputes (No-Show Claims)

For Session-Based Services, disputes are largely automated through our conferencing integrations.

- **The Attendance Audit:** If a client claims a "No-Show," the system automatically
  cross-references the Zoom/Meet/Teams attendance logs in the Evidence Vault.
- **Deterministic Ruling:**
  - If the logs show the Freelancer was not in the room within the first 15 minutes while the
    attendee came (the 15-minute rule and the no-show evidence of §Session-Based B, Decision #383
    ruling R5): **Instant Refund.**
  - If the logs show both in the room for >80% of the duration: **Claim Dismissed.** Exactly 80% is
    not enough (Decision #343, ruling C5 (b)), and the figure is time actually in the room, not the
    span from first join to last leave (Decision #383 (b)).
  - If the logs are ambiguous: **Escalated to Manual Audit.** A presence matched only by the email a
    provider reported counts as ambiguous (ruling C4 (b)), and a sitting with no logs at all is held
    for review instead of being released (ruling C5 (a)).

### 4. Reputation Impact

Disputes have a significant weight on the **Reliability Index ($R_i$)**.

- **The "Strike" System:** Frequent disputes, even those resolved in the freelancer's favor, will
  trigger a "Quality Audit" of the freelancer's services.
- **Bad-Faith Reporting:** If a client is found to be abusing the dispute system to avoid payment
  (demonstrated by a pattern of "No-Show" claims that are proven false by API logs), their **Client
  Trust Score** is severely penalized: each dispute they opened and lost costs it the deduction in
  finance-model §16.7 (Decision #486 (D): one score per client party, a person or a business).

### 5. Finality & The Legal Shield

Once an Auditor makes a final ruling, the Escrow is released, and the transaction is considered
closed on the platform.

- **Post-Resolution:** Users are provided with a "Dispute Summary PDF" containing the Evidence Vault
  hash. This document can be used as the definitive record if either party chooses to pursue the
  matter in a local court of law.

---

## Identity, Taxes & Compliance

To operate as a high-trust global marketplace, Projective implements a rigorous compliance layer.
This ensures that every participant is verified, every transaction is reported correctly to tax
authorities, and the platform remains protected against financial crime.

### 1. Identity Verification (KYC & KYB)

Projective uses a tiered verification system to balance ease of onboarding with enterprise-grade
security.

- **Level 1: Basic (Individual):** Email and Phone verification. Allows for limited project
  participation and small-cap Escrow locks.
- **Level 2: Verified (Freelancer/Client):** Requires Government ID and biometric "liveness" checks
  (via Stripe Identity). Necessary for significant payouts and appearing in the "Explore" rankings.
- **Level 3: Business (KYB):** Requires corporate registration documents and "Ultimate Beneficial
  Owner" (UBO) verification. Necessary to **spend from** a Business Wallet — buy, fund escrow,
  transfer out, pay an invoice, withdraw — and to pay on account under **Intervaled Invoicing**.
  Adding money needs none: a Business has its wallet from creation, and a draft or unverified one
  takes top-ups (Decision #248 (k)).

> **Where each gate applies (refinement, 2026-07-23 — logged in root `CLAUDE.md` §8):** Level-2
> verification is a **freelancer onboarding gate** (an earner is verified _before_ landing a gig,
> not only at payout time), and **individual clients are exempt** — buying is tap-and-pay, requiring
> no ID and no wallet (§Escrow, Wallets & Finance #5). Level-3 KYB is required to **operate** a
> pooled Business Wallet. This narrows the former "Freelancer/Client" Level-2 label to the earner.
> Concrete gate + predicates: `finance-model.md` §10.

### 2. Tax Reporting & Documents (Stripe first — Decision #527, ruling A)

Projective keeps the ledger a tax authority may ask about and does not file tax forms itself. What
Stripe collects and files stays Stripe's; the platform account is GB (#423), on Connect Express over
Accounts v2 (#125). ⚖️ Which seller-reporting duties Projective has, and in which jurisdictions, is
counsel's (#527 (A)); this section describes what is built, not that it meets them.

- **Stripe's forms:** any tax form Stripe makes available for a seller's payout account is in their
  Stripe Express dashboard; Settings → Verification & payouts → **Tax documents** points there.
  Stripe issues no 1099 itself for this account set-up (the platform collects the fees), so any US
  1099 duty would be Projective's, filed through Stripe's 1099 tool. **Not built:** 1099-K / 1099-NEC
  generation and W-9 / W-8 collection (Stripe's collection is a US-business preview and is not on
  Accounts v2); both wait for counsel and Stripe (#527 flags (a), (b), (d)).
- **Seller reporting dataset (UK platform-operator rules, EU DAC7):** an operator exports, per seller,
  currency and calendar quarter, what the ledger credited them, the platform fees attributed to it,
  the number of paid activities, the country their profile states, and the payout-account reference
  to the identity and tax number Stripe holds (`GET /api/finance/tax-report?year=`). A person files
  it, through Stripe's Platform tax reporting (a private preview that takes these totals) or with
  counsel. Kept for the window in `finance-model.md` §17.
- **Tax at checkout (Decision #490). Built, Not switched on:** ⚖️ `tax_collection_enabled` stays off
  until the owner and counsel rule, and while it is off no order is taxed. The rule, once on: the
  platform collects tax only where it is the supplier — digital products (`tax_collected_kinds`) —
  through Stripe Tax, added on top of the price (the seller's price and net never move). Checkout
  shows the tax line with its jurisdiction and rate from the payment step on, recalculated when the
  buyer's billing details change; every service and session line says its seller is responsible for
  any tax on their work. The order, each taxed line and the monthly invoice record the tax; a refund
  gives it back. `finance-model.md` §9.1 is the mechanism.
- **Reverse Charge Mechanism:** a business buyer may give a VAT ID on `/checkout/details`; Stripe Tax
  applies reverse charge to a business in another VAT jurisdiction, and the order records the VAT ID.
  Built with tax at checkout, **Not switched on** (Decision #490). The typed ID is passed to Stripe as
  given: Projective makes no VIES check of its own before the calculation.
- **Tax on the platform's own fees (Decisions #626, #649). Built, Not switched on:** ⚖️
  `platform_fee_tax_enabled` stays off until counsel and an accountant rule on the place of supply,
  the registrations and the reverse charge (E2.23). The rule, once on: the fees are **tax-inclusive**.
  The stage commission (charged to the payee) and the marketplace commission (charged to the
  seller) stay the figures they are, and where Projective must charge tax on one, the tax sits inside
  it. The client service fee (charged to the client) requests no tax yet: how it is taxed is a question
  for the accountant (Decision #764). No payout, preview or claim changes; Projective keeps less. Each
  fee records the tax Stripe Tax
  returns for its customer's billing address (a business's VAT ID gives a reverse charge), and a fee
  given back gives its tax back. A payee or seller gets a monthly fee statement on Wallet's "Invoices &
  statements" page, listing each fee and the tax inside it. Projective's supplier details are pending
  (LG1 (b)), so the statement is not yet a VAT invoice. `finance-model.md` §9.2 is the mechanism.
- **Tax Residence Certificates:** a seller uploads their certificate in Tax documents. It is private
  to them until they show it to the client of one of their projects, one client at a time, and they
  can make it private again whenever they like. It is content-checked and malware-scanned like
  every upload.

### 3. Anti-Money Laundering (AML) & Fraud Detection

The money doors themselves record what they see as monitoring signals, which a platform operator
reads beside the ledger (Decision #529). A signal is a fact, never a finding about a person: the person
never sees it, and nothing acts on it except the Safety Hold below.

- **Suspicious Pattern Detection:** Automated flags for "Round-Tripping" (where a user hires
  themselves to move money) and "Rapid Churn" (large deposits followed by immediate withdrawal
  requests). **Built:** a round trip is recorded when an escrow is funded and when it is released, if
  one person is on both sides: the same account pays and is paid, or the person holds a seat on the
  paying business or the paid team. A withdrawal is rapid churn when it, and the card money the person
  put in shortly before, both reach the churn dial. **Not built:** hiring yourself through a _second_
  account, which needs a card or bank fingerprint the platform does not store (Decision #529 (d);
  PRODUCTION_READINESS PRD-M9).
- **Sanctions Screening:** All users are screened against global watchlists (OFAC, etc.) during
  Level 2 and Level 3 verification.
- **The "Safety Hold":** New accounts or high-risk transactions may be subject to a 72-hour security
  hold before funds can be withdrawn from the platform. **Built behind a switch that is off** (⚖️,
  `aml_safety_hold_enabled`; the owner turns it on after counsel). When on, a withdrawal waits 72 hours
  after a sign-in change (Decision #451 (c)), after the card money behind rapid churn, after a round
  trip, or, for a new account, after any card payment. The withdrawal is refused with the time the
  person can try again, in plain words; no money moves and the escrow holding period is untouched. The
  dials are in `finance-model.md` §13.1. Separately from that switch, a withdrawal also waits 72 hours
  after an operator resets the person's two-step verification (§Authentication, a lost
  authenticator; Decision #612 (B)). That wait is live whatever the switch says: it guards against an
  account takeover, not money laundering (IDENTITY MFA3, `mfa_reset_hold_hours`).
- **Posture: not AML-obliged, AML-ready.** Projective operates as a platform that is not obliged
  under anti-money-laundering law, but it captures from day one the records an obliged platform
  would need — customer due-diligence and KYC references and the monitoring signals above — and
  keeps them for the AML period. The monitoring signals are **built** and kept for the AML period
  (`finance-model.md` §17). The programme around them (a reporting officer's role, a
  suspicious-activity review queue, regulator registration, reporting exports) exists but stays
  switched off, ready if a court or regulator rules that Projective is obliged (Decision #336,
  ruling I1, pending counsel). **The programme half is not built yet** (Identity X2, Decision #529
  (a)).

### 4. Legal Handover & IP Documents

Compliance doesn't end with money; it extends to the **Chain of Title** for Intellectual Property.

- **The IP Transfer Deed and its signed record (Decisions #530, #643):** once a ticket escrow's money
  has **finally cleared** to its payee (when its clearing window matures, or at once when the window is
  0 days), Projective issues one cryptographically signed **transfer record** for that escrow: the
  delivered files of the accepted submission, each stored file with the SHA-256 of its bytes read on
  the server, the project, stage and ticket, both parties (the maker, a person or a team; the payer, a
  person or a business), the project's effective IP setting and portfolio right at that moment, the
  deed version in effect and the maker's acceptance by reference. It is RFC 8785 canonical JSON signed
  with the platform's Ed25519 key, a permanent record of the IP handover. No record issues for money
  that went back: a refund, a lost dispute, or a Fair Exit or split ruling (what happens to the IP
  there is counsel's, ⚖️ readiness/counsel-brief.md E2.18). Its parties keep it in the IP workspace
  (`/legal/workspace/transfers`, with its PDF and signed JSON); anyone can check a record's address and
  hash at `/legal/verify`, which says only whether Projective issued it and when, and names no party.
  Every reader-facing word says **Transfer record** until counsel rules on "deed" (⚖️ E2.17). A 13–17
  account never reads one.
- **When each party accepts (Decision #534):** a maker accepts the IP Transfer Deed on their **first
  paid claim** (a claim that holds escrow, on any project but a personal one), and a payer accepts the
  Escrow Terms on their **first funding** (a stage, a ticket or a paid revision round, from a wallet,
  in their own currency or by card). Each is asked **once per version**: a dialog names the version in
  effect beside an unticked box, and the claim or funding goes ahead only once it is ticked, recorded
  as part of that claim or funding. A new version asks again at the next commit. A 13–17 account is
  never asked (it cannot transact, Decision #190), and checkout does not ask yet. Whether this click
  is the assignor's signature an assignment needs is counsel's (⚖️, readiness/counsel-brief.md E2.16).
- **Verified Audit Trail:** In the event of a dispute or an acquisition, Projective can provide an
  "Audit Pack," which includes all contracts, invoices, and transfer records in a single,
  verified bundle (LEGAL LG5, Decisions #530 (B), #646). A party requests one for a project at
  `/legal/workspace/audit-packs`, and it is ready to download for 7 days, usually within minutes. **Who
  gets which pack:** the **client party** (the client, or a member of the paying business who manages
  its projects) gets the whole project: every transfer record, every party's acceptances of the
  platform's documents, the NDA, every invoice that carries a line for the project's escrows (whole: a
  consolidated invoice spans many projects, and is never cut), the escrows and the card payments that
  funded them. A **payee** gets only their own: the transfer records they made (in person, or for a team
  whose projects they manage), the documents they accepted, the NDA, and a statement of their own
  payouts on the project, never a client invoice or another payee's payout (a team member's pack holds
  their own share, not the others'). An **operator** may produce either for a dispute, and that is
  recorded with the dispute and the reason. A pack holds a manifest of every file with its SHA-256,
  signed with the key that signs the transfer records, so anyone holding it can check it without asking
  Projective. A 13–17 account requests none; one a day per project, after a recent sign-in. The
  project's IP setting is stated as it is now; each transfer record states the setting as at its issue,
  and earlier changes to the setting are not stored.

### 5. Data Privacy & The "Vault"

Projective treats sensitive identity data with "Zero-Trust" principles.

- **PII Encryption:** Sensitive data (SSNs, Passport numbers) are never stored in plain text. We
  utilise **Supabase Vault** and AES-256 encryption at the application layer.
- **Retention Policies:** We strictly adhere to GDPR/CCPA "Right to be Forgotten" protocols, while
  maintaining the minimum data required by financial regulators. Each class of record is kept for
  the longest period any obligation could require; every period is a platform setting with a
  per-country override, and the periods are in `finance-model.md` (retention) (Decision #336, ruling
  I1, pending counsel).
- **A copy on request is self-serve.** A person downloads a copy of their own data from Settings →
  Account; nobody has to ask support (§Settings — Downloading your data; Decision #450).
- **Erasure keeps only a legal-hold record.** When an account is erased, the platform keeps a
  minimal, encrypted identity record (legal name, date of birth, country, payout-account and
  verification references), linked to the money records it must retain, readable only by the
  platform's own service, and destroyed once every period it serves has ended: the hold's own, and the
  money, seller-tax and dispute periods where they apply, each read with the person's country
  (Decision #336, ruling I1 (a); the periods in `finance-model.md` §17). A person with no money or
  verification records leaves no such record.
- **Two windows.** A freelancer who switches to a client-only account keeps their freelancer profile
  for 90 days in case they come back; an explicit erasure request always completes within 30 days, on
  every path, an explicit erasure of a seller's data included. Both windows are platform settings with
  a per-country override, and a missing or broken one falls back to 30 days, never longer (ruling
  I1 (b); the settings in `finance-model.md` §17; Decision #620).
- **Seats are left at once.** Scheduling an erasure leaves every team, business and enterprise seat
  immediately, and the person's stake is redistributed by each team's split rule (ruling I1 (c)). A
  switch to client, or an explicit erasure of a seller's data, leaves the team seats only, since a team
  seat needs the freelancer persona, and a team owner hands the team over or archives it first. A
  cancelled erasure does not give a seat back (Decision #610 (A); Decision #623).
- **Erasure reaches every personal row.** An erasure deletes or blanks everything that is the
  person's own and kept for no obligation: profile content, saved lists and settings, messages and
  their earlier versions, files and their stored bytes, connections, community posts, the newsletter
  and sign-in credentials. What a record class must keep (money, disputes and their evidence, consent,
  security logs, moderation records) stays whole, linked only to an anonymous tombstone, and other
  people's evidence (reviews, Standing, the work they did together) names the person only by that
  tombstone (Decision #336, ruling I1; Decision #616).
- **Search forgets too.** Erasure removes the person's search vectors, search history and affinity
  data (ruling I1 (d)).
- **Backups.** Erased data survives only in encrypted backups until they expire (at most 30 days);
  backups are never used for ordinary access, and any restore re-applies every erasure, from a log
  holding no personal data, before the system goes live (ruling I1, pending counsel). A copy of that
  log is kept outside the platform's database, so a restore cannot lose it (Decision #610 (B)).

**Built** (Decision #336, ruling I1): the legal-hold record and its purge, and the backup statement's
erasure log, its copy outside the database and the restore replay (Decision #631; the runbook is
`SYSTEM_ARCHITECTURE.md` §Backups, restores and the erasure replay). Seats are left at scheduling
(Decision #623). The two windows and every retention period are built as platform settings, with the
explicit erasure of a seller's data inside 30 days (Decision #620). The values, the hold's contents
and the 30-day backup ceiling stay pending counsel, and the copy outside the database waits for its
bucket to be configured.

## Screen Sharing & Privacy Mode

_Specified 2026-10-19 (root `CLAUDE.md` §8, Decision #297); built 2026-12-11 (ST3–ST5). Technical contract:
`SYSTEM_ARCHITECTURE.md` §3 and §State Hydration. Visual contract: `DESIGN_SYSTEM.md` §B.14._

**The problem.** People show Projective to an audience more and more. Freelancers stream their
work on YouTube, TikTok and Twitch. Teams demo progress on live client calls. Agencies record
walkthroughs for prospects. Each time, the screen shows things the audience should never see:
the wallet balance, a rate quoted to another client, a teammate's payout split, a client's legal
name under NDA, an email address, a phone number, an identity document or a meeting link. Today
the only defence is to hope nobody notices. One leaked figure can cost a freelancer their pricing
power. One leaked client name can breach a contract.

**The promise.** One switch, **Screen sharing mode**, makes every Projective page safe to show.
While it is on, sensitive things are hidden wherever they appear, from the very first frame of
every page, in every open tab. The page keeps its layout, so the person can still navigate, demo
and work with no extra steps.

**Who it is for, and how they use it.**
- **The creator.** A freelancer streams a build session on YouTube or a time-lapse on TikTok. They
  turn the mode on before going live. The board, files and messages stay usable on camera. Money,
  contact details and client identities never reach the stream.
- **The live client call.** A team lead shares the project board with one client on a call. Other
  clients' names, the team's internal payout splits and the lead's wallet stay hidden. The
  micro-agency's internal economics stay internal, which is the trust a team needs before it lets
  a client watch it work.
- **The forgotten stream.** Someone is already sharing when they realise. **Ctrl + Shift + S**
  (**⌘ + Shift + S** on a Mac) turns the mode on at once, even while typing in a field. No menu
  needs to be opened first.

**Where the switch lives.**
- **Settings → Privacy & screen sharing.** The setting, with a plain description of what it hides.
- **The account menu** (the avatar menu in the top bar), next to the theme control. One press
  turns the mode on or off, and the row shows the keyboard shortcut.
- **The keyboard shortcut** above.
- **While the mode is on**, the top bar shows a small "eye-off" mark. It is the reminder that the
  mode is on, and pressing it turns the mode off. Nobody should wonder later why their balance
  shows dots.

**What is hidden.** There are four treatments, chosen by how much harm the leak would do:

| Treatment | What it covers | What the audience sees |
| :-- | :-- | :-- |
| **Masked** | Exact money: balances, wallet and ledger figures, transaction amounts, hourly and stage rates, platform fees, payout splits, bank details. | The currency symbol and a fixed run of dots (`£••••••`). The run never grows or shrinks, so its length gives no clue to the amount. |
| **Redacted** | Personal and highly sensitive details: email addresses, phone numbers, postal addresses, identity and business-verification documents, dispute statements. | A solid block the size of the field. Nothing underneath can be read, selected or copied. |
| **Blurred** | Visual context with little harm in it: file thumbnails, submission cover images, portfolio media, partner banners. | A heavy blur that keeps the page's look without the detail. |
| **Removed** | Things that must never appear at all: client legal names in project headers, meeting links in the calendar, API keys, webhook URLs, developer tokens. | Nothing. Where a sentence needs a subject, "the client" stands in. A Join button stays and still works; only the link text is gone. |

**The rules.**
- **It is per device, not per account.** The mode belongs to the screen being shared, so it is
  remembered on this device (across visits and every tab) and never synced to the person's other
  devices. Nothing about it is saved to the account.
- **It is about what is shown, not what is allowed.** The mode hides things from a viewer of the
  screen. It never changes what the person can do, what anyone else can see, what is charged or
  what is paid. Paying, withdrawing and approving all work normally. Amounts typed into a money
  field are masked too. The person must still be able to check an amount before committing money,
  so a money field and every payment confirmation carry a press-and-hold **Show** control. It
  reveals the figure only while it is held.
- **It cannot be weaker than the person expects.** Every page must apply it from the first frame,
  including standalone pages such as the file inspector. A page that flashes a real balance
  before hiding it is a defect, not a cosmetic issue.
- **A file the person opens on purpose is shown.** Thumbnails and covers are blurred because they
  appear incidentally. A file opened deliberately in the inspector is shown, because demoing it is
  usually the point. Identity documents and dispute evidence are the exception and stay redacted.
- **Secrets cannot be revealed while it is on.** A "Reveal" or "Copy" control for an API key, a
  webhook URL or a token is disabled, with the reason given beside it.

**Feature boundaries (what it does not do).**
- **It cannot detect that the screen is being shared.** No browser tells a web page that, so the
  mode never switches itself on. The shortcut is the fast path.
- **It does not cover the operating system's notifications.** A desktop notification is drawn by
  the operating system, outside the page. The Settings description recommends the system's own
  "do not disturb while sharing" option, which macOS and Windows provide.
- **It does not hide message text.** Conversations stay readable, otherwise a demo of the
  workspace would be pointless. Contact details inside messages are already masked during the
  protected phase (§Messaging, Decision #147). After that it is the person's own judgment.
- **It is not a security control.** It protects the frame on screen. It does not protect data
  that a technical viewer could pull from the browser's developer tools or the network. Secrets
  are the exception: they are removed from the page entirely.

**Why it matters commercially.** Creator-led acquisition is the cheapest growth channel a
freelancing platform has. Every "build with me" stream recorded inside Projective advertises the
stage board, the escrow and the team workspace to the audience most likely to adopt them. Without
the mode, the platform's most-shown screens (wallet, payouts, pricing) are the ones a creator cannot
afford to show. For teams, hiding internal splits during client calls protects the operational
transparency the Micro-Agency thesis sells. The client sees the work, never the margin. Trust in
the money surfaces is what keeps funds in stage escrow. Discord's Streamer Mode shows that
streamers expect this feature. We know of no platform-wide equivalent on Fiverr or Upwork; check
that claim before it appears in any marketing copy.
