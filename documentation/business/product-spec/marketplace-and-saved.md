# Digital marketplace, IP governance and Saved

Product sales, licences, IP transfer and the saved lists.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Digital Marketplace & IP Governance

The Projective Marketplace is a repository for templates, artwork, digital assets, and code. It
functions both as an independent storefront for creators and as a secondary lifecycle for
project-derived assets.

### 1. Intellectual Property (IP) Framework

Projective operates on a "Client-First" IP default to protect business interests, with a structured
pathway for shared ownership.

- **Default State (Client-Only):** Upon final escrow release, the Intellectual Property of all
  deliverables is transferred 100% to the Client. The Freelancer retains only the right to display
  the work in their Projective portfolio (unless a Non-Disclosure Agreement is in place).
- **The Shared IP Request:** A Freelancer may request "Marketplace Rights" for assets created during
  a project (§3, the "Request to Sell").
  - **Negotiation:** The Client must explicitly approve this request.
  - **Result:** The grant itself is the record of the Freelancer's right to list and sell the granted
    files (or derivatives) on the Projective Marketplace. A grant may cover only part of the work, so
    it never rewrites the stage's IP mode (Decision #493 (c)). A stage made under **Shared Ownership**
    already gives the Freelancer that right, so its work lists without a grant. **Built** (MARKETPLACE
    SC7).
- **Independent Assets:** Creators may upload and sell assets created entirely outside of a platform
  project. These are 100% owned by the creator.

### 2. Marketplace Sourcing

The marketplace populates from two distinct sources:

1. **Project-Derived Assets:** Assets built during a One-Off Project or Pipeline. These are linked
   to the original project ID for provenance tracking.
2. **Independent Listings:** Assets uploaded directly by a seller (e.g., a UI Kit, a custom font, or
   a Shopify template).

### 3. The "Request to Sell" Workflow

To maintain trust, the transition from "Project Deliverable" to "Marketplace Product" follows a
strict approval gate:

1. **Submission:** Freelancer completes the project/stage work, and the stage is released (paid).
2. **Request:** Freelancer triggers the "Request Marketplace Listing" action ("Requests to sell" on
   the project's Overview): what they want to sell, the delivered files it is made of, the royalty
   they offer the Client and a note. Only the Freelancer (or team) the stage paid may ask, on an
   Exclusive Transfer or Licensed Use stage; a Projective Partner stage can't be sold from yet.
3. **Client Review:** The Client reviews the request. They may grant shared IP for the whole asset
   or specific components (e.g., "You can sell the UI layout, but not the logo"): they grant some or
   all of the files asked for, each named by its fingerprint, and may say the scope in their own
   words. They approve or decline the royalty as offered and never counter. A business decides
   through a member who manages its projects; a 13–17 account can't ask or grant.
4. **Listing:** Once approved, the asset is minted as a **Marketplace Listing** with a cryptographic
   link back to the original project for IP verification: a draft product naming the request (the
   project, the stage and each granted file's SHA-256), which the Freelancer prices and publishes
   through the normal gate, and which can deliver only granted files.

**Built** (MARKETPLACE SC7, Decision #493). ⚖️ A grant is refused until counsel has written the
licence it creates (`sale_grants_enabled`, off): a request can be made, declined or withdrawn, and a
Shared Ownership stage lists at once, but no grant is recorded until then.

### 4. Dispute Resolution & Legal Documentation

Projective acts as the **System of Record** for IP ownership but does not act as a legal arbiter for
off-platform activity.

- **On-Platform Disputes:** Similarity claims are only investigated if a Freelancer lists an asset
  derived from a project they worked on _without_ obtaining Shared IP approval. In these cases,
  Projective may remove the listing and suspend the seller.
- **Off-Platform Sales:** If a Freelancer sells project-derived assets on a third-party site without
  permission, Projective cannot intervene directly.
- **The IP Audit Trail:** Projective provides both Clients and Freelancers with **Verified IP
  Documentation** (timestamps, chat logs, and escrow release records) to be used as evidence in
  external legal proceedings.

### 5. Revenue & Royalties

When a project-derived asset is sold, the marketplace logic can be configured to support:

- **Direct Sale:** Freelancer takes the revenue minus the **marketplace commission**: a flat 8% for every
  seller, at least £1 a sale, which the seller pays (`finance-model.md` §1.2; Decision #764). No Standing
  rung or plan changes it; only a volume contract does. A product sale never charges the buyer a service
  fee: that fee belongs to escrowed work.
  Each seller in a basket pays their own commission, and the seller sees in their wallet the rate their
  next sale pays.
- **Shared Royalty:** A percentage of every sale is automatically routed to the original Client's
  wallet as a "Founding Partner" incentive for allowing the asset to be sold. The rate is the one
  the Freelancer offered and the Client granted: 0–50% of what the seller earns from a sale, after
  the marketplace commission. It reaches the Client's wallet through the same clearing window as
  the seller's share, a refund takes both back, and it stops if the Client's account is erased (the
  seller keeps it). A Shared Ownership asset carries none. `finance-model.md` §16.9. **Built**
  (MARKETPLACE SC7).

### 6. Orders, Refunds & Promo Codes

The commerce rules every order follows (Decision #337, ruling M8):

- **A digital product is not refunded once it has been downloaded,** except for non-delivery or a
  defective file, which the buyer raises as a dispute; that recovery comes first from the seller's
  money still clearing (§Escrow, Wallets & Finance 5).
  - **"Downloaded" means delivered in full** (Decision #393 ruling A8, ruled 2026-11-18 by #488): the
    first time any file of the line has streamed to the buyer to its last byte. Starting a download,
    a partial range or a cut connection is not a delivery. Once an in-app reader exists, opening an
    entitled reader session counts too. **Built** (the fact is recorded on the purchase).
  - **The buyer accepts this before paying.** Whenever a line delivers files, `/checkout/payment`
    shows this notice and an unticked box that must be ticked before Pay, and the tick is recorded
    with the purchase. The words, **pending counsel** (⚖️):
    > **Digital files are non-refundable once downloaded.** You get these files straight after
    > payment. Once a file has finished downloading in full, the order is no longer refundable,
    > unless the file is defective or never arrives.
    >
    > ☐ I want the files now, and I understand I lose the right to a refund once one has downloaded
    > in full.
  - **The refusal itself waits for counsel.** Until the owner turns on the
    `finance.delivered_refund_refusal` flag after counsel signs off, a delivered line is refunded
    like any other; a line paid without the tick is never treated as downloaded. **Built behind the
    flag, off.**
- **A source-code product installs from a private npm registry** (Decision #656). Its buyer, or
  any member of the team or business that bought it, makes a named token on the purchase (shown
  once; at most ten live; each lasts until revoked) and installs `@projective-kits/prd-…` at the
  version they bought, through two `.npmrc` lines the purchases view gives them. The package carries
  a signed licence file naming the purchase. A refunded or withdrawn purchase stops every token, and
  revoking one stops it at once. A kit may check its licence with Projective, and keeps working
  when Projective cannot be reached: the check only decides updates. **Built.**
- **An order is refunded line by line.** When an escrow behind a line is refunded, the line records
  it; a line refunded in full before any delivery began (no sitting held, no work started) is
  **cancelled**, and one refunded in full after is **refunded** (Decision #469). The order is
  cancelled once every line is, and refunded once every line is refunded or cancelled with at least
  one refunded. **Built** (FBP DB19).
- **A buyer may cancel a digital product while its sale is still clearing** (the days its seller's
  money is held): what they paid comes back at once, the seller's earnings from it are taken back,
  and its files stop downloading. **Built** (FBP DB21).
- **After a download, while the sale still clears, a buyer may report a faulty or missing file.**
  The seller's earnings from the sale are held while Projective reviews it. Upheld, what the buyer paid
  comes back to the wallet that paid; dismissed, the seller is paid as usual. A purchase is reported
  once, and a report is never split. Once the sale has cleared, support handles a problem. **Built**
  (FBP DB21).
- **An order's states are the ones it can reach.** An on-account order is **invoiced**; refunds and
  cancellations write **refunded** and **cancelled**; the never-written `processing` and
  `awaiting_payment` states are retired. **Built.**
- **A promo code is recorded on the order,** and by default each account may redeem a code once; a
  code may allow more. A refund does not give the use back. **Built** (FBP DB19).
- **A seller issues promo codes for their own products** (Decision #485): a person for their own
  listings, a team member holding `publish_listings` for the team's, over all of their product
  listings or the ones they choose, from the seller console's Promotions view. The seller funds the
  discount: their commission is taken on what the buyer paid after it. In a mixed basket a seller's
  code discounts only that seller's product lines, and no code ever discounts an escrow line (a
  ticket, a revision, a seat, a session, a One-Off or a Task). A code is never edited; the seller
  archives it and issues another, and an archived code stays listed. Platform-wide codes stay
  operator-only, and the platform funds them: the seller is credited as if the code had not applied.
  The code box is rate-limited, so codes cannot be guessed in bulk. **Built** (MARKETPLACE CK2,
  Decision #536).

The download refusal above waits for counsel. **A refund to the card** is started only by a platform
operator, from `/admin/ledger` (Decision #464 (A)): for a payment that settled without its ledger
credit, or a top-up support agrees to return while its wallet still holds it, after a sign-in in the
last 10 minutes. Who asked and why are recorded before Stripe is asked, and the wallet changes only
when Stripe confirms the refund. A payer withdraws to their bank instead; there is no self-serve
refund to card. **Built** (FBP MR3).

### 7. Asset Protection (Decision #393)

**Delivery is built (phase 0, Decision #488); protection is not.** A buyer receives every file of a
product they paid for, from their purchases (`/files?source=purchases`) and the order confirmation.
These rules come from the owner's brief of 2026-11-06. The design is in
[`architecture/asset-delivery.md`](../../architecture/asset-delivery.md) and
[`architecture/anti-piracy.md`](../../architecture/anti-piracy.md), and the questions they leave open
are that decision's rulings A1 to A11 and B1 to B10.

- **What a buyer pays for is frozen at publish** (ruling A6, ruled 2026-11-18 by #488). Publishing a
  product snapshots the files it delivers into a numbered version; a seller who renames, replaces or
  deletes a library file afterwards cannot change what a buyer already bought. Publishing again with
  different files makes a new version for later buyers; each buyer keeps the version they bought.
  Whether a later version reaches earlier buyers is a later rule. **Built.**
- **A product goes on sale only with a file to deliver** (MK-60, Decision #488 (a)). Its draft must
  attach at least one library file; one that only describes its bundle cannot be published, because
  it would sell a licence with nothing to fetch. **Built** (MARKETPLACE SC4).
- **A purchase's files reach only its holder.** The person who bought, or, for a team, business or
  enterprise purchase, its members while acting as that account; a refunded or withdrawn purchase
  delivers nothing more, though what was already delivered cannot be recalled. **Built.**

- **Protection deters and traces; it never promises prevention.** Anything shown to a person can be
  copied, so no surface tells a seller that a file cannot be copied.
- **Originals stay private on every plan.** A stranger sees a lesser preview, and bytes reach a buyer
  only through the platform, after it confirms the purchase. A sale original is a **third zone**
  (ruling A6): never elevated to Link only or Public by being attached to a product, and copied
  rather than shared (§Assets & Attachments). The bytes reach a buyer only after the purchase is
  confirmed (**built**); the lesser preview is a later phase. A sale original may be up to
  **2 GiB** (ruling A7, Decision #657; in practice 3 bytes less, the most the malware scan reads in
  full): it is uploaded resumably and checked in the background (Decision #659), while every other
  upload keeps the platform-wide 50 MB. A product delivers only files in the
  formats buyers can open safely (images, documents, audio, video, 3D, fonts, and ZIP or TAR
  archives; ASSET §8.3), checked by their bytes when attached and again before publishing; an
  archive may not hide a program, a link or a path out of it, and every file is scanned for malware.
  A refused file is named, with why. **Built** (Decision #658).
- **A copy sold can be traced.** A file delivered to a buyer may carry an invisible fingerprint that
  resolves to the purchase, and buyers are told before they pay.
- **The creator decides how a file is marked.** Heavy, Subtle or Disabled, with adjustable parameters
  for edge cases such as gigapixel artwork or scientific scans, and a preview of the effect on their
  own file before they confirm it. Every seller has these controls.
- **Sales are non-exclusive.** A creator may sell an independent asset elsewhere at the same time.
- **Automated leak monitoring belongs to premium seller plans** (`finance-model.md` §16.8).
- **Monitoring is best-effort.** It reaches as far as public web indices allow. It cannot find every
  copy, and it cannot see private groups, closed networks or the deep web. Sellers are told this
  wherever it is offered.
- **Nothing is taken down without the creator.** A match asks "Is this your listing or an
  unauthorized seller?", and only the creator's confirmation produces a takedown package, which the
  creator sends themselves. Projective stays the system of record (§4 above).

---

## Saved & Favourites (Decision #180)

One saved system, one page. Whatever a person stars, saves or favourites lands on **`/saved`**
(the account menu's **Saved**), and every star / save control on the platform writes the same way:
it changes at once, persists, and — if the platform refuses — changes back and says why.

| What is saved | Where the control lives | Notes |
| :-- | :-- | :-- |
| A service, product or article | The Explore card's star; the listing page's **Save** and **Add to collection…** | A bookmark. |
| A person, team, business or enterprise | The Explore card's star | A bookmark — private. **Following** is separate and public (the profile's Follow); the people someone follows are listed on `/saved` under **People you follow**, and unfollowing there is the same unfollow. |
| A project | The star on `/projects` cards and the project header; **Save project** on its public page | The project's star — the `/projects` **Starred** filter and `/saved` agree. |
| A project room | The channel header's star | The room tree's **Starred** filter reads it (Decision #181). |
| A conversation | The conversation header, row menu and inbox row | The `/messages` **Starred** view reads it. |
| A message | Favourite in the message menu | Private to the person. (Pin is different: it is shared with the whole room.) |
| A file | The star in a file's preview | The **owner's** mark — the star is offered only on files the viewer owns. |

- **Collections.** Saved listings, people and rooms can be filed into **named collections** (one
  collection each, or none); `/saved` can be narrowed to one. Deleting a collection never un-saves
  what is in it. A basket's named lists stay what they are (Decision #70): purchasables waiting to be
  bought, not saves.
- **The page.** Tabs All · Services & products · People · Projects · Messages · Files; newest save
  first; rows are removed in place; nothing is boxed or tagged (DESIGN_SYSTEM §C.1, Saved).
- **Followers / following.** A profile's follower and following counts open the list of the people
  behind them (a person's profile only has a following list — teams, businesses and enterprises do
  not follow). A profile the viewer may not see is left out of every list.
- **What a follower hears** (Decision #494 (C), ruled 2026-11-18). When a listing goes on sale for
  the **first** time, everyone who follows its seller — the person for a personal listing, the team
  for a team's — gets one in-app notice linking to the listing's public page. A day's new listings
  from one seller, a batch included, fold into one notice. A listing that was live before (resumed,
  re-published from draft, restored with its account) is not news, and the person who published it is
  never told. **Built** (MARKETPLACE SC4).
