# Clients and businesses

The buyer side: businesses, seats and departments.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Clients & Businesses

While an individual can hire freelancers directly, the **Business** entity is designed for
companies that need to coordinate multiple stakeholders, budgets, and projects under a single
umbrella.

#### What is a Projective Business?

A Business is a collaborative shell for project consumers. It acts as the "Employer of Record" for
the platform's workflows, providing a centralised point of management for work requested by various
team members.

- **Who may create a Business:** any adult account — a client, a freelancer (a freelancer is a
  superset of a client) or an operator. A Business is buyer-side: acting as one is always acting as
  a client, whatever else the account does elsewhere — a Business context shows no seller surface
  (Services, Products, Teams), and the person's own persona returns when they switch back. How many
  Businesses an account may own is metered by its personal plan (`finance-model.md` §16.1); joining
  one is never capped (Decision #230 (a)). The navigation offers **Create Business** while that
  allowance has room (never inside an enterprise context), and the **Businesses** entry to anyone
  who may create one, belongs to one, or is acting as one.
- **Draft-First Creation:** Creating a Business is low-friction — the owner supplies only a display
  **Name** and a unique alphanumeric **`@handle`**. The Business is created instantly in a
  **Draft/Unverified** state. The rest is completed afterwards in its console: its name, logo and
  banner on its public profile, edited in place (`/@handle`), member roles on Members and Roles, spending rules
  on Spend, billing and invoicing terms on Billing, and its verification (KYB) on Verification. The
  console's **Overview** walks the setup
  in order (Decision #248): **Invite a colleague** · **Verify the business** (KYB) · **Add money**
  (load the pooled wallet so members can fund work without a card each time — done once money has
  ever been added) · **Set spending rules** (only on a plan that can set them, Business Pro; a
  Business on Business Free walks four steps, never held at 80% by one it could not finish) ·
  **Publish**. Each step offers a control only to a member who may act on it, and the setup band
  carries ONE filled control — the viewer's next step; when that is **Add money**, the act that
  starts a financial flow, it is the tier-1 commit and opens the wallet's top-up. **Publishing is not
  held behind the earlier steps** — KYB waits on reviewers and a top-up on the payment processor —
  save the business profile itself, which must be complete first (Decision #720), so a member who
  may publish (`manage_settings`) publishes a draft from the Overview at any time:
  the band's fill when it is their first open step, a quieter control otherwise. A draft Business
  whose setup band the viewer has hidden states that it can't buy, hire or pay yet, with **Publish**
  and the fact that publishing can't be undone (or, for anyone else, to ask the owner to publish
  it). An **archived** Business shows no setup steps — nothing in its wallet can be spent until it
  is restored, so it is never asked for money — and it **takes no money in**: a top-up, a recurring
  deposit or a member's transfer into its wallet is refused until it is restored, and a card payment
  that completes after it was archived is not added to the wallet but held for the platform to
  refund (or to settle once the Business is restored). A **draft** Business still takes money in — Add money is one of its setup steps (Decision
  #248 (k)). The roster's "% set up" counts the same steps.
- **Visibility:** a Business takes the same visibility a team does — **public**, **unlisted** or
  **invite-only** — and only a public Business is listed in the directory (Decision #230 (h)). Its
  public page (`/@handle`) opens for anyone while the Business is active and public or unlisted (an
  unlisted one by its link only and never listed, as an unlisted person's or team's — ruled by the
  owner 2026-10-17, Decision #244 (a)); while it is a draft, archived or invite-only the page is
  missing to everyone outside it — worded exactly as an unknown handle — and its members see it with
  a note saying why. The note gains a link to the Business's Settings once Settings can publish it
  or change its visibility (Decision #244 (d)). A Business is created draft and **invite-only**, as
  a team is, so publishing alone neither opens its page nor lists it. Its visibility is changed from
  the Business's Settings, which is not built yet (Decision #244 (d), #261 (c)); until it is, a
  published Business stays invite-only.
- **Only a published Business transacts, and it is archived only once nothing is left open.** A
  draft or archived Business cannot create a project, buy, fund escrow, ask for a spend approval,
  hire, pay an invoice or change its invoicing terms (Decision #236; the request, #299 (5)). The
  Owner, or a co-owner holding the archive right, archives it only once no money, work, request or
  debt is still open on it; a refused archive names the first thing left, and the console's header
  withholds Archive while anything is.
  Restoring brings it back **active if it was ever published, otherwise as a draft**, by the team
  rule (Decision #236 (d)). The states and the seven archive blockers are `PRODUCT_MANAGEMENT.md`
  §3.5 (Workspace entity).
- **Unified Management:** Instead of isolated projects, a Business can manage "Sets" of projects,
  allowing for cross-project visibility.
- **Shared Capital (The Business Wallet):** Much like Freelancer Teams, Businesses utilise a shared
  wallet. Funds can be pre-loaded into the vault, allowing individual managers to initiate "Escrow
  Locks" without needing access to a primary corporate credit card for every transaction.
  Per-member spending caps and an approval threshold are **Business Pro** features; a free Business
  has the shared wallet without caps (`finance-model.md` §16.1, Decision #230 (e)). Whoever runs the
  wallet's policy sets, in the Business's Spend module, the threshold, who may approve spending and
  who may add money, and each member's limit — whether they may spend, a ceiling per week, per month
  or in total, and a per-purchase cap — for the members they outrank; the owner always may do
  everything. Changing a member's period keeps what they have already spent in the current one
  (Decision #246).
- **Legal Simplicity:** The Business entity handles the administrative side of hiring, ensuring all
  contracts and invoices are issued to the Business entity rather than individual employees.

#### Hierarchy & Role-Based Permissions

To prevent unauthorized spending and ensure project quality, Businesses utilise a strict hierarchy.
Every member holds one role — a preset, or a custom role the Business writes itself:

| Role | Actions |
| :-- | :-- |
| **Owner** | Everything, including withdrawing from the Business Wallet, archiving the Business, and its billing and business verification. One per Business. |
| **Admin** | Manages the Business Wallet, sets budget caps and invites/removes members — everything but withdrawing, archiving, billing and verification, unless the Owner grants them. |
| **Member** | Contributes to the Business Wallet and sees analytics; anything more comes from a custom role. |

- **Project Manager and Observer are templates, not presets.** The role editor offers them as
  starting points for a custom role: a **Project Manager** creates Projects/Pipelines, approves
  submissions and releases Escrow payments; an **Observer** has view-only access to progress,
  analytics and chat logs and cannot approve payments or change project scope. The plan's manager
  cap counts Admins plus every member whose role may manage projects (`finance-model.md` §16.1,
  Decision #230 (b)). As built (Decision #249): the **Project Manager** template carries exactly the
  remit above — it creates projects, hires and approves the work that releases escrow, and funds
  escrow and buys from the pool within the spending cap set for it — on a Member rank, so an Admin
  can set its limit; managing projects is what takes a manager seat. It manages no members, roles,
  settings or money policy, and the owner ruled it stays so (#249 (a), 2026-10-19). The **Observer**
  template ranks as a Member and carries viewing analytics alone. Either is an ordinary custom role
  once created, editable like any other. The Members view shows the manager headroom ("1 of 2
  managers"), counting open invitations, and says the cap — with who to ask, or that plans can't
  change yet — before an invitation or a role change would pass it.
- **One permission per act.** Every member of a Business sees its projects, reads their details
  and deliverables, and can comment and ask for a free revision. The acts that commit the Business
  each need their own permission: **hiring** (accepting or declining an applicant, inviting,
  assigning work, appointing a project delegate) and **approving work that releases escrow**
  (accepting a submission, approving or force-completing a stage, a Fair Exit) need the hiring
  permission; **creating a project billed to the Business** needs the project permission; **buying
  with the Business Wallet** (the basket, on account) needs the purchasing permission on top of the
  right to spend from the wallet; and **funding escrow** (a stage, a ticket, a paid revision, by
  wallet or by card) needs the right to spend from the wallet — whoever created the project. The
  member who created a project keeps the hiring and approval authority over it. The Owner and Admin
  presets hold all of these; the Member preset holds none, and a custom role grants exactly what it
  lists — a "Finance" role holding only the spend right funds escrow but hires nobody
  (BUSINESSES_AUDIT §4.2, work order BB2).
- **Billing and verification are the Owner's.** Invoices, payment instruments, invoicing terms and
  the Business's verification (KYB) need the billing right, and the Billing and Verification views
  open only to its holders. Only the Owner holds it unless the Owner grants it explicitly to a named
  Admin, after a warning they confirm by typing CONFIRM. The Owner may also grant an Admin their own
  exact permissions — a co-owner in all but name — after an explicit warning of what that Admin can
  then do, confirmed the same way (Decisions #238, #249). The Business
  still has one Owner (Decision #230 (d)). A co-owner holds the three rights the Admin preset lacks —
  withdrawal, billing and archiving; only transferring ownership stays the Owner's. Only the Owner
  grants or takes away any of the three, to anyone: a co-owner or billing Admin cannot pass them on,
  and no custom role carries them. The holder may give a grant up; leaving the Business, being
  removed, or moving off an Admin seat (for billing) ends it; and a transfer of ownership ends every
  such grant, so the new Owner grants afresh (Decision #238).
- **Who sees whose spend envelope.** A member sees their own spending limit and their own spend
  requests. Every member's, and the whole request queue, are seen by those who manage finances or
  approve spend, and by the Owner (Decision #238). The Members view follows the same line: its
  Spending column ("US$500.00 / month" · "No ceiling" · "Spending off") shows only to those who see
  every envelope, and a member's panel shows their envelope with a way to their row on Spend
  (Decision #249). The Businesses roster shows a Business's spend over the last 30 days, per
  currency, only to members who may open its Finance (Decision #245).
- **Contracted project managers (post-MVP).** A Business will be able to hire a freelancer into a
  temporary or contractual project-management role, on Projective and on third-party tools. It is
  out of scope for the MVP — it needs third-party integrations and may need the Business to share
  credentials — and it will join the future tooling for virtual assistants (Decision #230 (b)).

#### Multi-Business Ownership

A single Projective account (User ID) is not tethered to a single Business.

- **Entrepreneurial Flexibility:** A user can own multiple Businesses (e.g., "Main Corp" and "Side
  Venture") and switch between them via the dashboard without re-logging.
- **Cross-Role Participation:** A user can be an **Owner** of Business A while simultaneously being
  a **Member** or **Freelancer** for Business B.

### Business Operations & Analytics

Businesses have access to advanced tools designed to streamline the "Purchasing" side of the
marketplace.

#### Intervaled Invoicing

To satisfy accounting and tax requirements, Businesses can opt into an **Intervaled Invoicing
Model**.

- Instead of hundreds of micro-transactions on a bank statement, Projective generates a single,
  consolidated monthly invoice.
- This invoice lists every Escrow **released** in the period with its deadline bonus, the Business's
  service fee, the seller's commission and tax. The commission is shown as the part of the total the
  platform kept, never added on top (§Escrow, Wallets & Finance — Consolidated Invoice).
- Intervaled invoicing is a **Business Pro** feature (`finance-model.md` §16.1, Decision #230 (e)).

#### Expenditure Analytics

The Business Dashboard provides a "Bird's Eye View" of company-wide spend and project health:

- **Velocity Tracking:** Visualize how quickly tickets are moving through your various Pipelines.
- **Budget Burn-down:** Real-time tracking of how much capital is currently locked in Escrow versus
  what remains in the Business Wallet.
- **Performance Grading:** Data-driven insights into which Freelancers or Teams are delivering the
  highest ROI for the business based on revision counts and deadline adherence.

#### The Bench

A Business's **Talent** view is its bench: every freelancer and team it has hired — at least one
live or completed engagement on a project billed to the business (a stage they hold that is still
being worked, one that was approved or paid, or one whose work had begun when the project
completed; a seat they declined, left or had cancelled, or one on a stage nobody started, does not
count, and an erased account leaves the bench). It shows how many of the business's projects each
worked on, when they last delivered ("Now" while working), and the average rating the business gave
them (reviews its own members wrote on its projects). Only members who may hire (`hire`) see it.
Each row offers **View profile**, **Message** (a team's reaches its owner) and **Add to project** —
the re-hire, which opens that freelancer's or team's own Add-to-project picker. A party whose profile
the viewer cannot open (an invite-only or archived team, a private person) stays on the bench
without a profile link or Add to project, and a viewer is not offered Add to project for a profile
they manage — their own, or a team they own or administer (Decision #230 (i), #241).

#### Workflow Orchestration

A Business can deploy its members across different initiatives:

- **Departmental Isolation:** "Marketing" members only see marketing pipelines, while "Product"
  members see software development timelines.
- **Centralized Oversight:** Owners can see the totality of the company's engagement with the
  marketplace, ensuring no duplicate work is being commissioned across different departments.
