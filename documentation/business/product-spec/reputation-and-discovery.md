# Reputation and discovery

Reviews, Standing, ranking and the Discovery Score.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Reputation & Discovery

Projective is a meritocracy. Discovery is driven by a combination of verified performance data,
current availability, and mutual trust. We prioritize actual output over "Pay-to-Win" mechanics,
ensuring that the best-performing and most available freelancers are always surfaced to the right
clients.

### 1. The Reliability Index ($R_i$)

Instead of a binary star rating, Projective calculates a multi-dimensional **Reliability Index**.
This score is derived from hard data captured by the `ResourceAllocation` engine.

#### Performance Metrics

- **Velocity:** Measured by the average time taken to move a ticket from `Claimed` to `Complete`
  relative to the days promised for it.
- **Accuracy:** The ratio of **Initial Approvals** vs. **Revision Requests**. High accuracy
  indicates a freelancer who understands requirements the first time.
- **Retention:** The "LTV" of a freelancer-client relationship. It tracks how many clients return
  for a second project or add additional tickets to an existing pipeline.
- **Estimate accuracy:** how long a freelancer says a piece of work will take, against how long it
  actually takes.
- **Deadline adherence:** the deadline a client asked for, against when the work was delivered.
- **Load resilience:** how far a freelancer's delivery slows when several projects run at once.

The last three are the platform's measure of how efficiently someone works, built from delivery data
rather than from any category or self-declared figure. A freelancer may give an optional delivery
date when they claim a ticket: the client sees it, and it is fixed once given. Deadline adherence is
the on-time delivery the index scores, read from when the work was first sent (how, below). Until someone has delivered enough work of their own, each of the three reads
the platform baseline (the typical figure of those who have), so a newcomer starts mid-field rather
than at zero. The index refreshes within minutes of a ticket settling, never inside the settlement
itself (Decisions #338 ruling P4, #597, #609; the weights, the minimum history and the baseline are in
`finance-model.md` §16.3).

#### How lateness, dropped work and age are scored (Decision #767)

- **Lateness is graded, not pass or fail.** Work sent by the end of its due day (UTC) earns full
  credit. Late work earns 1 ÷ (1 + days late ÷ √days promised), so both the share of the promise and
  the days themselves matter: a day late on a one-day job earns 50%, a day late on a one-week job 73%,
  a week late on a one-week job 27%.
- **The due day is the agreed one.** It is the stage's own date on the ticket, else the ticket's, else
  the stage's deadline; a date already past when the work was taken counts neither way, and days the
  client has the project on hold are added to it. Work with no due date counts neither way. Time spent
  in review, and changes the client asks for, never make work late.
- **Overdue work not yet sent counts as late at once,** and for less each day until it is sent. It
  does not while the project is on hold, the stage has not opened, or a dispute is open.
- **Each stage of a ticket is one delivery,** credited to whoever was paid for it (through a team, to
  whoever sent it).
- **Dropped work** is work a client ended once it was overdue with nothing sent, unless it went to a
  dispute. A claim that lapsed before work started counts a quarter as much. A cancellation before the
  due day has passed counts neither way.
- **Older work counts for less.** In on-time delivery and completion a past job counts half as much at
  six months before the provider's latest delivery, a quarter at a year, and never less than that. Age
  runs from the latest delivery, not from today: taking a break changes nothing, and an old late job
  fades only as more work is delivered.
- **How much work someone holds is not scored,** only whether it arrives on time.

**Where a seller sees it.** The top of `/home` shows the index as a progress ring and a percentage, for
the person or the team they act as; pressing it opens one bar per part with how much it counts, what the
next rung still needs, and a link to `/help/reliability-index`. It reads "New" until the first completed
stage. Public profiles show the rung, never the percentage; their on-time figure stays the plain share of
work sent on time.

> **The "Architect" Tier:** Freelancers who consistently manage multi-person Stages with high
> Velocity and Accuracy earn the "Architect" designation. This unlocks the ability to lead
> Team-based projects and architect Stage templates for the Marketplace.

### 2. Dynamic Search & Availability Boost

Search ranks on quality, gives newcomers a fair start against entrenched sellers, and, once a client
says when they need the work, on who is likely to have it ready by then.

- **Needed within (Decision #769).** A client can say how soon they need the work: 1, 2 or 3 days, a
  week, two weeks or a month. Every seller stays in the results. Those likely to deliver after that date
  move down, by how many days late they would be, and their card says so: "Likely 20 Dec, 3 days after
  your date". Below is how the date is predicted. **With no date given, how busy someone is changes
  nothing**: it never moves their place and is never shown.
- **The Fighting Chance:** Newer or less experienced freelancers with a clean (even if short) track
  record receive a "Discovery Boost." Those with a verified portfolio also get a starter boost until their
  first few reviews, shared out in turns (below, Decision #772).
- **Recommender Logic:** For freelancers browsing the "Explore" page, the system utilises their
  project history and "Saved" preferences to surface Pipelines and One-Offs that match their
  demonstrated skill set. _How a save weighs in the ranking is not yet specified, so the saved
  signal does not feed Explore ranking yet — Decision #180 flag (c)._
- **Your own context, once you are signed in.** When a signed-in person has at least five interest
  events in the last 90 days (the items they opened or clicked through to), what they lean toward
  re-ranks their own Home rails ("Because you viewed", "Picked for you"), the order of Home's
  sections and Recommended lists, and an Explore browse with no words in the Recommended order. It
  weighs a quarter against the marketplace's own order and only re-ranks: nothing is added or
  dropped, and an item it knows nothing about keeps its place, so the Discovery Boost and the
  Standing multiplier still decide who a newcomer is shown beside. A typed search keeps its meaning
  blend alone, a guest's order and every promoted slot are never touched, recent interest counts
  more than old, and a person's own listings, profile, teams and projects never come back to them
  (Decision #585; the weight and thresholds are in `finance-model.md` §16.7).
- **Efficiency weighs heavily.** The Reliability Index's efficiency measures (§1) are as large a factor
  in ranking as reviews (Decision #338, ruling P4). A newcomer without enough delivery history sits at the
  platform's baseline, mid-field, never last; a team is judged by its active members; a trust
  penalty still outweighs the widest efficiency gap (Decisions #587, #615; the weights are in
  `finance-model.md` §16.7).
- **Words first, when you search (Best match).** A typed search is ordered by how well each result
  matches the words typed, blended with its quality score; browsing with no words keeps the quality
  order ("Recommended"), and a reader can still pick Recommended, Top rated, Price or Newest. A word
  counts most in a title, then in the skills and category, then in the description, then in the
  seller's name; the words in the order typed count extra; a word found only inside another word
  counts for nothing, and repeating a word buys nothing. A result whose title is exactly what was
  typed comes first, even after the re-rank by meaning below, unless the seller would miss the client's
  date. Between results that match about equally, the quality score decides, so the Discovery Boost still
  applies, and a far better-reviewed result can still pass a slightly better match. Nothing paid moves it
  (Decision #459; the weight and the word rules are in `finance-model.md` §16.7).
- **Meaning, not only words.** A typed search is re-ranked by meaning: each result's place in the
  order is blended with how close it is in meaning to the search, a match below a similarity floor
  gains nothing, and a few close matches the words alone missed join the results if they pass the
  same filters. If the meaning service fails, the search falls back to the plain order (Decision
  #339, ruling N4; the weight, the floor and the number of extras are in `finance-model.md` §16.7).

How these apply (Decision #178; the concrete dials are in `finance-model.md` §16.7):

- **One score, every surface.** Every "recommended" order — the Explore Home's lists, a recommended
  search — ranks by one quality score: the reviews that speak for the item (a seller's delivery
  reviews; for a project, its client's), pulled toward the marketplace average until there are
  enough of them to speak for themselves, so a newcomer starts at the average and never at zero;
  review volume with diminishing returns; the Reliability Index's efficiency measures; the
  Discovery Boost; the Standing rung's discovery weighting; and any active discovery-rank penalty,
  which a rung never offsets. Payment never moves it, and verification does in one case only: the
  starter boost below.
- **The Discovery Boost is earned, never sold.** It goes to a seller who is new or still on the first
  Standing rung, and carries no penalty and no rating below the clean bar. No plan buys it.
- **The starter boost is for newcomers who show their work** (Decision #772). A person who earns the
  Discovery Boost gets more on top while two things hold: they have passed the identity check, and their
  profile shows at least three public portfolio pieces. An unverified or empty profile gets only the
  Discovery Boost. It shrinks with each review and ends at the fifth, counted across everything they sell.
  It proves who they are, not that the work is theirs, so reports and takedowns still matter. A team has
  no portfolio, so it never gets it.
- **Newcomers take turns.** Every few hours the starter boost is dealt again, so each of them has some turns
  near the top and some lower down, the same on average. Everybody sees the same order until the next turn.
  Nobody else's place is dealt, and the Discovery Boost itself never changes between turns.
- **Organic ranking is never for sale; a promotion is a labelled slot beside it** (Decision #454).
  Paid visibility never reorders results, never adds a listing to the organic list, and never marks a
  listing's own card. A promoted listing appears in a separate slot at a fixed position — the head of an
  Explore rail, or before a services or products results feed — marked "Promoted", and keeps its organic
  place, unmarked. A page opened from a promoted card is left out of what later ranks that person's
  organic results.
- **What a promoted slot may show** (Decision #770). On a search, in this order: a listing that matches
  it; else one from the same category that is close to it, which says "Related to your search" beside
  its label; else nothing, and the slot takes no room. A search with nothing close to show has no slot
  at all. On the Explore home, only a listing close to what a signed-in adult has been looking at, which
  says so, and which they can turn off in Settings. Every promotion names why it is there and has a
  **Hide** control.
- **Nobody under 18 is ever shown a promotion** (the Children's Code), and the server decides that before
  it reads one. A crawler is shown none either.
- **A person is not chased.** One promoted listing is shown to one person a few times a week at most, not
  again soon after they click it or buy it, and not for 90 days after they hide it. One seller never
  holds two slots on a rail, and nobody is shown their own.
- **A promotion is measured in clicks that count**, not in days (Decision #770). It runs until its clicks
  are delivered, for four weeks at most. A click counts once per person a week, from a signed-in adult
  who is not the seller or on their team. Sellers with a seat in the same category share the slots by
  relevance, reliability and who is furthest behind, never by who paid more. A seller whose Reliability
  Index is too low cannot promote, and one category never takes more promotions than its visitors can
  serve: the rest wait their turn and lose nothing by waiting.
- **Where promotions come from.** A plan gives one at a time. **Standing earns them too** (Decision #764):
  a Trusted, Expert or Elite seller gets one, two or three each calendar quarter, on any plan, beside the
  plan's own. Buying clicks, and paying a higher commission only on a sale a promotion led to, are built and
  switched off: they open when the marketplace is busy enough to deliver what they sell. All four carry
  the same label and follow the same rules. The numbers are in `finance-model.md` §16.10.
- **Personal rails.** A signed-in person's Explore Home adds "Because you viewed …" — relatives of
  something they recently opened, or, without such history, picks matched to what they have been
  exploring and else to their stated skills and interests: briefs for someone who takes work, what
  to hire or buy for anyone else — and "Saved". Everyone sees "Trending": what several people opened
  or saved this week, shown only once enough distinct people agree that no one's history can be
  inferred, and otherwise "New on Projective". A rail with nothing honest to show is not shown, the
  personal rails never recommend a person's own work back to them, and their own visits never count
  toward Trending.
- **A viewing history is private.** It is recorded only for a signed-in person, read only by them,
  and never shown to anyone else; Trending is an aggregate over at least three people.

#### Predicting a delivery date (Decision #769)

A client who needs a logo in two days should meet people who can do it in two days first, without losing
sight of the one whose work they love and who could do it in five. So nothing is hidden: the date only
orders.

**What it is made of.** All of it is measured, and none of it is a figure a seller types in about how
busy they are:

- **The work in hand.** Each open job counts the days left to its due day, and never more than it was
  promised. A job with no due day counts as 5 days from its start. An overdue one counts as many days
  again as it is late, up to the whole job. Work waiting for the client's review, and projects on hold,
  count nothing.
- **How fast they get through it.** The promised days they delivered against the days they spent, over
  their last 20 dated deliveries. Two jobs done side by side share their days, so someone who carries
  several at once and still sends them on time gets through their list faster.
- **How long a job really takes them** against what they promised, over the same deliveries.
- **The job asked for.** The service's own delivery time, or a pipeline's stages added up; a week when it
  states none. A profile is dated on its shortest service.

The likely date is the later of two answers: this job at their usual speed, or this job taken after the
work they already hold. Someone with fewer than 5 dated deliveries is taken to deliver as promised, so a
newcomer with a clear desk is dated well. Products arrive at once and sessions happen at their booked
time, so neither is dated.

**What late costs.** A late result keeps part of its score: the later it would be, and the tighter the
client's date, the less. On a two-day date, one day late keeps 85% and three days late 55%; on a
month's date, one day late keeps 96%. It never keeps less than 20%, so a strong seller moves down and
stays in reach. Someone who would be on time keeps everything; being early earns nothing extra. A client
who sorts by price, rating or newest gets exactly that order, and the cards still say who would be late.

#### Discovery Score (Decisions #670, #675)

A seller's setup and discovery standing is **one earned number from 0 to 100**, the Discovery
Score, read the way a credit score is: it says how ready a solo freelancer or a team (a
micro-agency) is to be found and hired, and what would raise it. It replaced the setup checklist,
Discovery Readiness and the account popover's profile-setup ring for every seller (Decision #675). A
buyer-only account has no score and keeps its setup checklist (Decision #155).

**Four tiers.** 0–49 _Foundation_ · 50–74 _Emerging_ · 75–89 _Established_ · 90–100 _Top Tier_.
Points are whole numbers.

**Four phases, met in order (Decision #690).** The score has two halves: setup (0–40) and growth
(40–100). The owner meets them as four phases in sequence: 1 _Account_, 2 _Profile & trust_ and
3 _Go live_ make up setup, and 4 _Optimization_ is growth. A phase orders and reveals the steps; it
never changes what a step earns.

- **Phase 1 — Account (+5).** Verify the email and the account details (full name and date of
  birth). Sign-up normally completes it, so the full breakdown shows it as done, below the open
  phases.
- **Phase 2 — Profile & trust (+22), a freelancer's first open phase.**
  - Complete the profile (+10): a photo, headline, story, catalogue skills and published working
    hours, two points each. The step is earned and shown as five parts in one expandable row
    (Decision #687). The photo part counts the picture the person is shown with: an uploaded photo,
    or their sign-in provider's picture (Google) wherever the profile draws it (Decision #687 (h)).
    The account ring's photo step reads the same rule, so the two never disagree.
  - Verify their identity (+6): the ID check in Settings › Verification.
  - Add a payout account (+6): the account escrow pays their earnings into. The identity check and
    the payout account together open the marketplace gate below. Each has its own row and its own
    link, where one combined 12-point step used to be.
- **Phase 3 — Go live (+13): the first offers** (Decision #689), three rows of their own: publish a
  service (+5), publish a digital product (+4), send a proposal (+4).
  - **Any one of them completes setup.** Each earns its own points whenever it is done, so the ones
    a seller skips stay open as extra points, and setup's 40 is reached only by doing all three.
  - **Phase 3 stays out of sight until every Phase 2 step is done**, so a new seller meets one short
    list at a time. An offer published before then still earns its points: the phase hides the
    row, not the points.
- **A team starts at Phase 2.** Complete the team profile (+8, 2 a part: the team photo, a
  headline, the team's story and two showcase pieces); seat two members who passed the earning gate,
  in different roles (+12); agree the stage-payout split (+4). Its Phase 3: publish the team (+3), and
  publish a team service or product, or send a team proposal (+13) (Decisions #689 (b), #719).

**Phase 4 — Optimization (40–100): four factors.**

- Catalogue and offerings (up to +20): up to four live listings, shown work, cover images and
  rated services.
- Ratings and buyer reviews (up to +18): a 4.8★ average (Bayesian, so three reviews cannot fake
  it), ten reviews and repeat buyers.
- Standing and delivery (up to +14): the Standing score, deadline and estimate accuracy once
  Standing has enough history, and completed stages.
- Search and responsiveness (up to +8): catalogue skills, availability and replying within a day.

**Phase 4 counts only once setup is complete**: every required step done, and any one of the first
offers. A seller who undoes a step (or their only first offer) drops back into setup. A finished
setup scores from 31 (one first proposal or product) to 40 (all three first offers), still
_Foundation_: growth points carry a seller into _Emerging_, and a first offer they had skipped still
adds its points when they do it.

**The gate stays binary beside the score.** A freelancer is marketplace-eligible once their
identity is verified and a verified payout account is in place (the step that awards Phase 1's
largest points and says it unlocks Explore), they are not set to unavailable or hidden, and their
profile is public. A team is eligible while it is active and public and at least two of its active
members pass that gate themselves. Points never open the gate.

**Explore.** A seller stands on the Explore Home's curated people rails ("Freelancers to watch out
for", its team shelves and the people it recommends from them) when they pass the gate **and** score
at least 50, the _Emerging_ floor: a complete setup plus growth points that reach it (ten after a
full 40-point setup, more after a lighter one). The bar is the platform
parameter `discovery_rail_min_score`. Nothing else changes: a rail's order is still the one quality
score above. Category browse, search, the personal rails, Trending and a direct link show a seller
below the bar exactly as before. The score never moves a rank (Decision #670 (A)).

**Earned only (zero pay-to-win).** No plan, entitlement, subscription, wallet balance, payment or
promotion earns a point, opens the gate or hides the score. Every seller sees their score and its
insights for free, on every plan.

**Where it shows.** The score is private to its owner. Home's Overview opens with it: during setup,
the score, its tier, a two-segment bar marking 40, and the setup steps as rows the seller can press.
After setup it is a compact _Momentum & score insights_ strip: the score, the week's change and the
three actions that would add the most points, and the link to how the score is counted. A
team console's Overview carries the same card for the members who edit the team's profile. No public
card, profile or Explore surface ever shows a score.

**The strip has two parts (Decision #690).** Wherever the score is drawn on one line (Home, the
seller's own profile and the Settings header), it is two controls side by side behind one hairline:

- **The score**: its ring, "Discovery Score · 17 / 100" and the phase the seller is in ("Phase 2").
  Pressing it opens a small panel beside it, without dimming the page, that lists the current
  phase's open steps. A composite step opens into its parts. An expand control in the panel's corner
  opens the full breakdown.
- **The next step**: the one thing to do next on the page the strip sits on. On the seller's own
  profile it is the next profile part to fill; in Settings, the identity check or the payout account;
  anywhere else, the current phase's first open step. It is always one part with its points ("Next:
  Add skills · +2 pts"), never a five-part step.

**One breakdown, opened in place (Decisions #687, #690).** The full breakdown is a centred modal,
680px wide, that any page can open without leaving it.

- The account popover's row ("Discovery Score · 17 / 100") opens it wherever the seller is: on
  Explore, in the wallet or on a profile. So does the strip panel's expand control.
- It shows the four phases in order, each marked done, current or locked with a one-line note ("2 of
  3 done", "Opens after Phase 2"), then the steps.
- It names what the next threshold unlocks: setup's 40 starts growth points, and the rails' 50 puts
  the seller on Explore.
- Its footer links to **How scoring & optimization work** (`/help/discovery-score`, Decision #716),
  opened in a new tab: what each phase and growth are worth, when growth counts, the rails' bar, the
  earned-only rule, what each growth factor earns and the habits that keep a score high. A team's
  modal links to the guide's `#teams` section and a business's to `#businesses`. There is no
  inline disclosure any more.
- A composite step opens into its parts, each linking straight to the editor that completes it.
- Every step and every part wears its own symbol in a small round well: a picture for the photo or
  logo, a shield for identity or KYB, a wallet for payouts or funding, a person joining for an
  invite, a pie for the team's payout split, a clock for working hours. A done step keeps its symbol,
  dimmed, with a small check in the brand colour and the points it earned at the row's end
  (Decision #716).

**Every step lands on its field (Decision #690).** Pressing a step, a part or the strip's next step
goes to the place that completes it, on this page or another. The field it names briefly lights up
in the brand colour (about 1.4 seconds, a ring and a faint wash) and takes the keyboard focus, so
the seller types straight into it. A reader who has asked for reduced motion gets the focus without
the light.

**Open steps first, done steps last (Decision #689).** The modal lists what is still to do at the
top: the required steps, then the first offers under "Any one of these finishes setup" (or "Extra
points" once setup is complete). The steps already done sit at the bottom under a muted "Completed"
divider, dimmed and inert: they show what was earned and open nothing. Phase 1, normally complete
from sign-up, is there. Every open row is one control, pressed anywhere along its width; no row
carries a second button inside it.

**A gain is acknowledged once.** When a saved edit raises the score, the seller sees one toast with
the points and what earned them ("+2 pts · Skills added"). Two moments take their own words:
finishing setup ("Setup complete") and reaching the rails ("You're on Explore"). A drop, or a score
that did not move, says nothing.

**Finishing Phase 2 is a moment of its own (Decision #690).**

- When a freelancer completes their last Profile & trust step, a small centred dialog opens in
  place of the toast: a brief burst of brand-colour sparks, "Phase 2 complete · Phase 3 unlocked",
  and one choice, **Profile visibility**.
- The choice is a three-way switch, Public · Unlisted · Private, with a `?` that defines each:
  - **Public**: listed in Explore and search; anyone can open it.
  - **Unlisted**: hidden from Explore and search; anyone with the link can open it.
  - **Private**: only the owner can see it.
- It starts on **Public**, the setting the marketplace gate needs. An account under 18 cannot be
  Public (Decision #208), so for them it starts on Unlisted and Public is not offered.
- "Save and continue" saves the choice and refreshes the score. "Not now" leaves the profile as it
  is.
- The dialog appears once, on the moment Phase 2 completes, never again after. A team has no such
  moment.
- The same `?` and the same three definitions sit beside the visibility setting in the Profile
  settings, so the words never differ.

**The owner's own profile.** Above the page sits the owner's row (§The Public Profile): the way back, the
score's strip, Preview and Settings. An empty Story, Skills, Working hours, Portfolio or Services
block becomes an invitation to fill it, naming the exact points it is worth when a step pays for it.
Visitors never see an empty block or an invitation.

The score is recomputed when the facts it reads change, and daily for the time-based ones. A daily
history, kept for 35 days, gives the week's change. The weights, the tiers, the bar and the history
window are in `finance-model.md` §16.7.

### 3. Reciprocal Reviews

Trust is a two-way street. Projective enforces a review system that protects both the workforce and
the purchasers.

#### Governance Rules

- **Atomic Reviews:** A Project/Service must be completed, or a freelancer must have exited the
  engagement, before a review can be submitted. Ruled concretely (Decision #487): the client party of
  a **completed engagement** reviews each provider who held a seat on it, and the provider of the
  listing it was bought from; on an engagement still running, a provider whose seat was **released
  after work began** (they had submitted work). The attendee of a **completed sitting**, or of a
  completed cohort membership, reviews the session's provider. A review of a provider bought through a
  listing shows on that listing and on the provider's profile — the same review, read twice.
- **No self-reviews, no minors:** nobody reviews themselves, their own team or their own business,
  and a 13–17 account never writes a review.
- **The window and edits:** a review can be written for **30 days** from its anchor's completion. Its
  author may edit it until the window closes or the reviewed side replies, whichever comes first, and
  may withdraw it at any time: a withdrawn review is hidden everywhere and kept, never deleted, and
  the party does not get a second one on that engagement. An operator may hide a review (kept, with
  a reason). A hidden or withdrawn review leaves every reader and every average.
- **The reply:** the reviewed side posts **one public reply** under each review — the freelancer, or
  the team's or business's owner or a member holding its profile or listing capability. It is 1–1,000
  characters and editable for **7 days**. A review is at least 100 characters.
- **Entity Consolidation:** A **Business** counts as a single entity. Individual members within a
  business cannot spam reviews; only one aggregate review per business-freelancer engagement is
  permitted. Ruled (Decision #487, closing #244 (e)): **one review per (anchor, reviewing party,
  target)** — a business client is one party however many of its members took part, and any of its
  members holding hiring authority on the engagement may write it.
- **Products:** a product's buyer reviews the product once the purchase has been delivered at least
  once and is still active (Decision #487 ruling 5, built by RV1's product arm on CK1's delivery
  record). The window runs 30 days from that first download; edits, the seller's one reply and one
  review per purchase follow the rules above. A refunded or revoked purchase opens no review; nobody
  reviews their own product; a business's purchase is one party, written for by a member allowed to
  buy for it. A product review is public as it is written and moves the product's average. The buyer
  reaches it from the purchase in Purchases and from its line in the order history.
- **One reminder:** each client party and attendee is asked once per engagement or session to review
  it, three days after it completed.
- **Reciprocity:** Freelancers and Teams provide ratings for Clients and Businesses. These ratings
  contribute to the **Client Trust Score**. Ruled (Decision #486): each provider who worked on an
  engagement (the same seats that open the client's review of them, and the listing's provider)
  reviews the client party back on the same anchor, within the same window; a team reviews as one
  party, like a business.
- **Double-blind:** on an engagement, each side's review is read by its author alone until the other
  side's review of them on the same anchor arrives, or the 30-day window closes; until then it is in
  no reader, no average and no score, and it tells nobody. The second submit reveals the pair at once,
  and the target is told at reveal. A session seat or a product purchase is reviewed one way and is
  public as it is written.

#### The Client Trust Score

One score per client party, a person or a business (Decision #486 (B), (D)). Over the party's
revealed, visible reviews by providers, it is the Bayesian mean with a cold-start prior of 5
pseudo-reviews at the client track's mean (finance-model §16.7), less a named deduction for each
dispute the party opened and lost in the last 12 months and for each submission approved
automatically because the party left it unreviewed for 14 days (ghosting, Decision #599), floored at
1.00. It is recomputed on every reveal, edit, withdrawal or hiding of a revealed review, every dispute
ruling, and daily, and shown, as plain
text, only once 3 reviews stand behind it; below that a profile says how many reviews it has. The
numbers are in finance-model §16.7.

#### The Warning System

If a Client or Business falls below a critical Trust threshold (a shown score under **3.00**):

1. **Search Penalty:** Their project posts are de-ranked on the Explore page.
2. **Safety Guard:** When a freelancer attempts to join a low-rated project, the UI triggers warning
   modal.
3. **Informed Consent:** The freelancer must acknowledge the low rating and review the client's
   history before the system allows them to submit a proposal or accept a hire. The acknowledgement is
   recorded once per freelancer and project, with the score shown, and the proposal, invite-link and
   hire doors refuse without it, so no request can skip the dialog.

### 4. Discovery for Services

Services (Sessions, Templates, and Productized Pipelines) are ranked using the same **Reliability
Index**.

- **Session Attendance:** For Session Services, the "Reliability Index" is heavily weighted by the
  **Digital Handshake** data (No-show rates).
- **Marketplace Feedback:** For templates and digital assets, ranking is driven by "Utility Scores"
  (successful downloads and positive usage signals from clients who implemented the asset).**

### 5. Standing, Mastery & Progression

**Standing** is the client-facing rung of the Reliability Index — the same score, discretised into a
five-step ladder (New → Established → Trusted → Expert → Elite) so that both a freelancer and a
prospective client can read it at a glance. It does not replace $R_i$; it is $R_i$ made legible.

#### The governing rule of gamification

> **Every reward must map to something a client independently values. Reputation is the currency, not
> points.**

Projective is moving real money through escrow, and clients are paying for professionalism. The
moment progression feels like an arcade, it cheapens what the client is buying and invites gaming.
Held to that rule, progression stops being a bolt-on feature and becomes the platform's competitive
position: incumbents rank by who earned most or paid most; Projective ranks by who is **reliable and
available**.

#### What a rung unlocks

Standing carries real capacity, not cosmetics: a larger published-listing allowance, a weekly
proposal bonus, a higher discovery weighting, and, from Trusted up, faster clearing of work the client
approved and earned promoted placements. It never lowers a fee (Decision #764). No plan buys faster
clearing or an earned placement, and neither changes how much work a freelancer may hold.
There are therefore **two paths up the same mountain — earn it, or accelerate it with a
subscription — and they stack.** A high-standing free user is rewarded rather than starved, and a
paid plan reads as an accelerant rather than a gate.

#### What moves a rung

Stage completion, on-time delivery, the reviews clients wrote (the client track alone, Decision #489:
it moves the moment a review is revealed, edited, withdrawn or hidden, and counts nothing until the
first one), a low dispute rate (counted from the first escrow), and tenure — each offset by active
penalties. Lateness and dropped work are graded, and older work counts for less (§1, Decision #767). A perfect record
reaches the top rung. **Never raw earnings and never raw proposal counts.** Ranking by spend or by volume is the
pay-to-win trap the ladder exists to avoid. A volume floor also applies at each rung, so a single
flawless engagement cannot vault a newcomer to the top.

**Work done through a team counts towards that floor** (Decision #772). A completed stage counts for the
person who delivered work on it, whether the seat was theirs or their team's, and once either way. They
keep it if they leave the team. It is the count alone: a team's disputes, dispute-free record and reviews stay with the team, and a member's
stay with the member (Decision #489).

#### CREATE mastery

Because every stage is typed against the CREATE framework, a freelancer's specialisation is
**derived** from what they have actually delivered rather than self-declared — the share of their
delivered tickets in each category, which surfaces as "Create specialist", "Advise specialist", and feeds discovery
matching so Create-heavy stages route to proven Create deliverers. No competing marketplace can
compute this, because none have the stage taxonomy.

#### Streaks, milestones and designations

Streaks track **delivered quality** — on-time delivery, fast response, dispute-free runs — and are
visible to clients because they are things a client cares about. Milestones (first payout, first
five-star, a returning client) are light celebratory garnish. A **designation** such as _Architect_
carries real capability: leading multi-person, team-based stages and authoring Marketplace stage
templates.

Deliberately absent: login and attendance streaks, vanity points detached from client value, and
public earnings leaderboards. The first is hostile to freelancer wellbeing, the second cheapens the
signal, and the third drives race-to-the-bottom pricing.

#### Trust signals and verification crests (Decision #155)

A seller's delivery record also earns **trust signals** — short claims a client can check, such as
_Fast replies_, _On schedule_, _Dispute-free_, _Long-term partner_, _Rated 4.8+_ or _Architect_.
There are six dimensions (communication · turnaround · delivery integrity · client retention ·
review sentiment · mastery) of three tiers each, every threshold read from the platform's own
records and protected by a volume floor; a seller holds at most one signal per dimension (its
highest tier) and a public profile shows the **top three**, highest tier first. They are recomputed
with Standing, never awarded by hand, never purchasable, and never shown for a buyer. They render as
one line of plain text with an explanation on demand — never as badges (the rule above).

**Verification is shown as a crest beside the name, one per authority:** _Identity verified_ (a
government ID check), _Payout verified_ (identity AND a verified payout account — the
No-Forever-Escrow pair, so escrow can always be released to them) and, on a business or
enterprise profile, _Corporate verified_ (KYB). The crest shows the STRONGEST authority behind the
profile and moves the moment the provider's verdict lands. A verification landing or profile setup
reaching 100% is congratulated in place — a brief animation and one notification that says only
what the milestone unlocks — never a blocking screen and never a claim the platform does not honour
(discovery weight comes from Standing alone). Verification decides two things in discovery. With a verified
payout account it is part of the curated people rails' gate (§2, Discovery Score, Decisions #670, #675),
which never moves a rank. With three public portfolio pieces it opens the starter boost, until a
newcomer's fifth review (§2, Decision #772).

**Profile setup progress** is a buyer's setup rule (Decision #155): computed in one place on the
server, it is the account details, a confirmed email and chosen skills or interests (the 40% a
finished sign-up reads), then a profile photo (an upload, or the sign-in picture the profile shows,
Decision #687 (h)), a headline and story, and published working hours (20% each). It drives a buyer's account-popover ring and Home's "Get set up". A seller's setup and
discovery are one rule instead, the **Discovery Score** (§2, Decision #675): the popover's ring runs
to its 40-point setup mark, and its row replaces the setup nudge.

#### Buyers are not gamified

Clients, businesses and enterprises carry the **Client Trust Score** and verification badges, not a
Standing rung. Buyers want efficiency and trust, not quests; over-gamifying that side makes serious
clients leave. A business profile, and a person's whom no provider-side review rates, shows its
**Client Trust Score** with how many freelancer reviews stand behind it, once there are 3; below that
it shows how many there are and that the score appears from 3. A business shows no Standing block
(Decisions #244, #486, #644).

(Rung thresholds, the score weighting, the listing, proposal, clearing and placement ladder and the
interaction with subscriptions are all in `finance-model.md` §16.3.)
