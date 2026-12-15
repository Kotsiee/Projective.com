# Accounts, onboarding and settings

Sign-up, age guardrails, onboarding and settings.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Account Creation, Age Guardrails & Onboarding

_Added 2026-07-13 (see root `CLAUDE.md` §8, decisions 5–7). Governs `/join`, `/login`,
`/forgot-password`, and `/verify`._

### Authentication surfaces

MVP auth is **Google OAuth + email/password** (per `SYSTEM_ARCHITECTURE.md` §Authentication). The
password sign-in asks for **one identifier — an email or a `@handle` username** — plus the
password, and never says which half was wrong. **Keep me signed in** (on by default) keeps the
session on this device for 30 days between visits. Unticked, the session ends when the browser is
closed (Decision #201). Canonical routes: **`/join`** (account creation),
`/login`, `/forgot-password`, `/verify` (6-digit
email code — the `CodeField` OTP pattern). Email confirmation still ultimately rides on GoTrue's
single-use token; the 6-digit entry is the in-app confirmation surface. The email's link opens
`/verify/confirm`, which spends the token only when the reader presses **Confirm my email**, so a
mail scanner that opens links before the reader does cannot use it up (Decision #445). `/verify`
also notices a confirmation made through the email's link, but only for the account this browser
just created or signed in to, and it never reveals whether some other address has an account
(Decision #185). If the link was confirmed in this browser, the page continues in. If it was
confirmed on another device, the page says "Email confirmed" and asks the reader to sign in here.

**Enterprise SSO is Planned, and hidden until it works** (Decision #336, ruling S7). `/login` shows
no SSO path while no identity provider can answer it. The roadmap is verified company domains first,
then SAML through the platform's auth provider, then seats granted on a member's first sign-in — on
Enterprise plans only; this sits alongside the roadmap's Microsoft/GitHub/Apple SSO in
`SYSTEM_ARCHITECTURE.md` §Authentication. Alerting a domain's existing
colleagues when someone signs up with it is off, and will return only for DNS-verified domains with
free-mail domains excluded — **Planned** (ruling S7 (a)).

**Two-step verification.** Anyone may turn on an authenticator-app code, from Settings → Account
(Decision #336, ruling I3). Once it is on, signing in asks for the code after the password, or after
Google, before anything else opens (Decision #612 (C)). Turning it on signs out every other device
that signed in without a code. An account holds up to five authenticators.
While it has only one, Settings suggests a backup, such as a password manager or a second device, so a
lost phone is not a lock-out. Removing an authenticator asks for a code first.

**A lost authenticator** (Decision #612 (A)). A person who has lost every authenticator asks for a
reset: they confirm their password and a code emailed to their sign-in address. A Projective operator
then re-verifies them and turns two-step verification off. A person with a verified payout account is
re-verified against that account's identity check. The person gets a notice, and can add an
authenticator again. After a reset, withdrawals wait 72 hours, whether or not the Safety Hold's
switch is on, because a reset obtained by deception is an account-takeover path (Decision #612 (B)).

**The sensitive actions.** A withdrawal, a change of payout account, an ownership transfer, a
co-owner grant, an erasure and a change of sign-in address ask for a code from the authenticator
app, given in the last 10 minutes; one code covers every such action in that time. Being signed in
with a code days ago is not enough (Decision #729 (A)). The same actions check that the session has
not been signed out elsewhere, since a signed-out session could otherwise act for up to an hour; a
session signed out on another device is refused within 30 seconds (ruling I3; the sign-in address
added by Decision #451). Someone without an authenticator turns two-step verification on before a
withdrawal, a payout-account change, an ownership transfer or a co-owner grant. They can still erase
their account or move their sign-in address after entering their current password (Decision #729
(B)). An erasure asks for it beside the typed CONFIRM. An account that only signs in with Google
signs in with Google again instead, from the same dialog, with the Google account it uses here.
Either counts only if it was made in the last 10 minutes, so a session left signed in on another
device cannot erase the account (Decision #743).

### Onboarding step sequence (single-screen, non-scrolling wizard)

`/join` is a fixed, viewport-height (no-scroll) two-column experience: a deep-primary **illustrative
sidebar** — a single large SVG scene that adapts to the active step and expressive imaginative step
titles (never a literal "Step 1.2") — beside a stepped form, whose one progress track sits directly
above the step (Decision #664). Choice-only steps
**auto-advance** the instant a card is pressed (no "Next" click) — the already-picked card too, so a
reader who stepped Back goes on by pressing their choice again — and the first step opens
**neutral** (neither account type pre-selected). Back, Continue and "Already have an account? Sign
in" hold the same place on every step; only the step's own content may scroll, and only on a screen
too short for it (Decision #663). An optional step offers "Skip for now" directly beneath it.

**Account paths diverge on the first choice.** An **Individual** is asked **1.2** Client or
Freelancer _(required)_. An **Enterprise is a buyer/client by definition** — it registers to hire,
**not to provide services** — so it **skips 1.2 entirely** and never sees the Freelancer-only skills
step.

Step slots: **Step 1** account type (Individual / Enterprise) · **1.2** Client or Freelancer
_(Individual only; required)_ · **1.3** Purpose _(Individual: optional interest tags, max 5;
Enterprise: scale — employees + industry + **website / corporate domain**)_ · **1.4** Skills &
interests _(Individual: optional, max 5, **shown only when Freelancer**; Enterprise: structure —
address + departments)_ · **1.5** identity _(Individual: first/last/username; Enterprise:
legal/brand name, handle, CRN)_ · **1.6** credentials _(Individual: email, DoB, password;
Enterprise: the owning admin's first and last name and DoB, corporate email, phone, admin
password)_. Every natural person, an enterprise's owner included, has a profile with a date of birth
(Decision #336, ruling I2). An owner whose account predates this step has none, so at their next
sign-in they are asked for their name and date of birth before they can use the app, and their
profile is created private, as a new owner's is. An owner who gives a date of birth under 18 there
is refused as at sign-up. Their account holds the enterprise, so it is never deleted: it stays
without a profile, so it cannot act, and a person is flagged to follow up. **Password setup is
skipped entirely for OAuth/SSO signups.** Individuals may reach for **Google OAuth at any step** —
authenticating mid-flow pre-fills their identity and returns them to the flow rather than bypassing
it: to the same step, with the hire/work choice and the tags they had chosen (nothing about the
person is kept across the round trip; Google supplies the name and email).

**Terms acceptance (Decision #446).** The final step of every path carries an unticked box: "I
agree to the Terms of Service and the Acceptable Use Policy, and I have read the Privacy Policy".
Each document is linked and opens in a new tab. That step is individual 1.6, enterprise 1.6, an
OAuth sign-up's 1.5, or a profile-less owner's completion. The account cannot be created until the
box is ticked.

The record is written in the same transaction that creates the profile. It holds:

- the Terms and Acceptable Use versions **accepted**;
- the Privacy Policy version **shown** (a privacy notice informs, and its lawful basis is not
  consent);
- where it was given and when;
- for an enterprise owner, the enterprise they accepted for.

It never holds the IP address or the browser. The versions are the ones in effect that day; a
client cannot name its own. An under-13 attempt records nothing. A new version of the Terms or the
Acceptable Use Policy may be marked **material**. Once it takes effect, a signed-in person who has
accepted only an older version, or none, must accept it on `/join?complete=terms` before using the
app again. Any other new version applies through the Terms' continued-use clause. Acceptance records
are kept for the life of the account plus 6 years (`finance-model.md` §17).

The optional Purpose/Skills tags are chosen in three stacked parts (Decision #664): the chosen tags
as removable chips; one short row of suggestions, ranked by the earlier answers — the hire/work
choice ranks the purposes, the chosen purposes seed the skills — and by what pairs with the tags
already chosen, which narrows to the matches while the reader types; and a field for typing only,
which adds the reader's own words. Capped at **5** per cluster.

### Return-path redirection (`redirectTo`)

Every auth surface carries a **`redirectTo`** query parameter — the in-app path the user was on
before entering the flow. After a successful join/login **and** verification, the user is returned
to that exact path — except that a sign-up begun on the front page (`/`) or the explore landing
(`/explore`, whatever its query) lands on `/home`, the command center, since a new account has
nowhere it was heading (Decision #664). A deeper page is kept. `redirectTo` is untrusted input and is sanitised to a **same-origin absolute
path** before use (open-redirect guard). The dashboard auth-guard bounce populates it (renamed from
`redirect` → `redirectTo`, 2026-07-13, for one consistent contract).

### Google OAuth pre-fill

If a Google sign-in succeeds but no Projective profile exists yet, the OAuth callback routes the
user to **`/join`** with their Google **first name, last name, email, and profile picture**
pre-filled. Pre-filled avatar URLs are host-allowlisted (provider CDNs + the media fallback
registry); names/email are length-clamped.

**Google One Tap (Decision #665).** A signed-out guest who is already signed in to Google in their
browser is offered Google's one-tap prompt on `/login` ("Sign in with Google") and `/join` ("Sign up
with Google"). Taking it is the same Google sign-in, so it lands the same way: a returning account
goes back to the page it came from, and a new identity finishes on `/join` with the same pre-fill
(read from the verified Google session, never from the address). On `/join` the reader's place is
kept, as with the mid-flow Google button. The prompt is never shown to a signed-in person, to someone
finishing the owner or updated-terms step, to an enterprise sign-up (on `/login`, while the
Enterprise SSO entry is open), or under the under-13 lock, and is absent wherever Google sign-in is
not configured. Every credential is checked on the server before any account is touched.

### Age guardrails (Date of Birth)

The age policy (Decision #208) follows COPPA (16 C.F.R. § 312), the UK Data Protection Act 2018 and
the ICO Age Appropriate Design Code ("Children's Code"), EU GDPR Article 8, minors' contract law (UK
Minors' Contracts Act 1987, the US infancy doctrine — a minor's contracts are voidable) and the
Stripe Connect terms (an account holder must be 18 or over). Individual sign-up collects **Date of
Birth**, and the join form, the API and the database all enforce:

```
[ 0 -------- 12 ] | [ 13 -------- 15 ] | [ 16 -------- 17 ] | [ 18+ ]
    Under 13      |  Mid-minor tier    |  Upper-minor tier  |  Adult
    (Blocked)     |       (Restricted — one rule set)       |  (Full)
```

| Age | State | In one line |
| :-- | :-- | :-- |
| **< 13** (up to 12 years 364 days) | **Blocked** | No account, and nothing about the attempt is kept. |
| **13 – 17** | **Restricted** | Explore and build a private profile; no money, selling, workspaces or strangers. |
| **≥ 18** | **Full** | Unrestricted, subject to the ordinary KYC / KYB gates. |

(`MIN_AGE = 13`, `ADULT_AGE = 18`.) The mid-minor (13–15) and upper-minor (16–17) tiers are a
classification only: the platform applies one restricted rule set to both, and the EU's national
digital-consent ages (13 to 16) are not applied separately — a minor's data is processed on a basis
other than consent, under one global rule, and nobody under 16 receives marketing email or
non-essential cookies (Decision #336, ruling I4). Under 16 the notification router gives the
Marketing category no channel whatever the person's switches say, the newsletter refuses a signed-in
account and any address its holder has verified, Settings shows one sentence in place of the
Marketing switches, and every cookie is strictly necessary or a preference (a new non-essential one
must check the age band first). A 13th or 18th birthday changes the state automatically, and a 16th
lifts the Marketing bar the same way. None of this adds a column to the work/delivery
status machine in `PRODUCT_MANAGEMENT.md`.

**Birthdays turn over on the person's own date.** An age is whole years counted on today's date in
the person's time zone — the zone their browser reports at sign-up, stored as the profile's time
zone (UTC when unknown). Every layer applies that one rule, so a birthday unlocks at the same moment
everywhere. A 29 February birthday turns over on 1 March in a common year.

#### Under 13 — Blocked

1. **No registration.** The date of birth is refused before anything is written: no profile, no email
   confirmation, no account. A Google sign-up already holds an identity when `/join` asks for the date
   of birth, so that identity is deleted, with its email and sessions.
2. **No retention.** The refused date of birth, the IP address and the contact details are neither
   stored nor logged.
3. **No retry.** The browser session is locked once an under-13 date of birth is submitted: the join
   page shows only the minimum-age message, and the server refuses every further sign-up from that
   session, individual or enterprise, so stepping back and changing the birth year does not reopen
   the form.

#### 13 – 17 — Restricted

The `restricted` state is **re-derived server-side from the stored date of birth** at every check —
never accepted from a request body, never stored as a flag — and lifts on the 18th birthday.

1. **No commercial transactions.** No buying services, funding stages, locking escrow, claiming paid
   tickets, selling, publishing listings, or booking calls or session seats.
2. **No payout account, no wallet.** No Stripe Connect payout account, no linked bank or card details,
   no withdrawals, no wallet. A restricted account never **creates or joins a Team, Business or
   Enterprise** (each holds a pooled wallet and signs for work).
3. **High-privacy defaults (Children's Code).** No profiling or behavioural tracking — no viewing
   history, no interest events, no personalised discovery, and searches are logged anonymously. The
   profile's location and local time are never shown to anyone else. No published working hours,
   availability or discovery calls; a personal calendar stays available.
4. **Direct-message shielding.** Direct messages only between people who **follow each other**; an
   unfollow ends the conversation. (Project workspaces are the other permitted context, and a minor is
   never on anyone else's project.)
5. **Portfolio drafting only.** The profile is **unlisted or private, never public** in the directory.
   A restricted account may build its profile and portfolio, browse Explore and read articles, and
   create **personal projects** (below).
6. **Hidden, not refused.** Anything it cannot use is left out of the interface rather than shown and
   refused: Wallet, Businesses, the basket and checkout, the Catalogue (and creating services or
   products), Teams, Analytics, Become a Freelancer, Settings → Billing, Verification & payouts and
   Scheduling & calls, the IP workspace (`/legal/workspace`, Decision #270), Home's Analytics, and
   every invitation link — to a stage, a seat, a team or a business, none of which it may join
   (Decision #633 (a)). A typed or stale link to one of these goes to Home. Every menu that offers to
   create or switch — the header's Create menu, Home's, the account switcher, the checkout's Add
   Business — reads one rule, so none offers what another withholds: a restricted account is offered
   Create Project (its projects are personal, and private, by default) and nothing else. Where a listing or project
   page would offer Buy, Book, Hire or Apply, one line explains that buying services and selling work
   unlock on the 18th birthday; Settings → Account names it a "Limited account". Choosing "I want to
   work" at sign-up starts the account as a client.
7. **Never shown explicit or suggestive media.** Every picture and video in a conversation a minor is
   part of is screened before it is delivered, whoever sends it, and explicit or suggestive media is
   never delivered there (§Messaging 1.C, Decision #684). Public pictures and videos are screened at
   publication for everyone (T&S SN3): explicit media never publishes, and suggestive media (a
   swimwear listing, a lingerie portfolio) publishes **marked**, with everything cut from it
   (Decision #686). A marked picture is never shown to a signed-in person who is not provably 18 by
   their stored date of birth, re-derived on every request and failing closed: not in Explore or its
   cards, not on a profile (avatar, banner, showcase, portfolio), not in a listing's gallery, an
   article's cover, a review's byline or the media proxy. It draws the absence a missing picture
   already draws (initials, the banner, no slide). A signed-out visitor has no date of birth and is
   shown it. A restricted account cannot publish suggestive media: the publication is refused and a
   child-safety finding is filed.

#### 18 and over — Full

1. **Contracts.** Commissions work, hires, executes stage agreements and signs IP transfer deeds.
2. **Marketplace and payouts.** Buys, sells, operates an individual vault and opens Team or Business
   pooled wallets, subject to Level 2 KYC / Level 3 KYB verification.

**Personal projects — every account.** Anyone can create a project as a **personal** management tool,
and every project a restricted account creates is one:

- Owned by one person, never public or listed (and never under a business, team or enterprise),
  with stages, tickets, a board, files and a timeline but **no money at all** — no prices, budget,
  funding, escrow, payments or paid revisions. Work moves across the board without a hold.
- **Nobody joins it:** no members, invitations, invite links, open seats, staffing roles, applications
  or hiring, and its workspace shows none of those controls (no Members or Preview, no pricing, terms
  or visibility, no Publish). Never published, it is labelled **Personal** rather than Draft.
- A project stays personal for life — a minor's after their 18th birthday too; a new project is
  started to hire.

**Legal responsibility for minors — the proxy model (built behind a switch that stays off).** A
13–17-year-old may contribute within a Business, at a member's seat with no right to move, commit
or bill money, once this is switched on. Then an **adult aged 18
or over** — the age of majority across the US, UK and EU, not a higher threshold — must hold the
verified Business vault, execute the stage contracts and assume full legal, contractual and
IP-indemnification liability; the minor never holds money. A Team seat stays closed to a minor even
then: Teams are the freelancer side, and nobody under 18 holds a freelancer persona, so team work
waits for counsel to design it (Decision #611). **Raw guardian IDs are never stored
for child freelancing** unless the platform is operating an enterprise entity proxy (data
minimisation, GDPR Art. 5(1)(c)). The model is built (IDENTITY MIN2), but its switch
(`org.minor_workspace_proxy`) stays off until counsel approves it; until then the database refuses
every minor as a member of a Team, Business or Enterprise (the owner's decision, 2026-10-13;
Decision #336, ruling I4, pending counsel).

### Individual onboarding — "quick to onboard, slow to set up"

Deliberately lean (consistent with the low-friction, Draft-First creation philosophy for Teams and
Businesses). Collected at signup **only**:

- **Intent:** Client ("I want to hire") or Freelancer ("I want to work"). This seeds the initial
  active session context **only** — personas remain **additive** (§Additive, Unlockable Personas): a
  Client can unlock a Freelancer profile later via `/become-partner`, and vice-versa.
- **Credentials:** Email, Password (+ confirm).
- **Profile basics:** First name, Last name, Username (`@handle`), Date of Birth.

Everything else (photo, headline, story, skills, professional details) is completed later inside the
app shell — the UI states this explicitly.

### Enterprise onboarding — comprehensive, multi-step

Business/enterprise signup is the deliberate opposite: a structured wizard. Collected at signup:

- **Company & identity:** Legal company name; Trading / brand name (if different); Company
  Registration Number (CRN) / Tax ID (EIN, VAT, …).
- **Administrative & contact:** Primary corporate email (billing/legal notices); Corporate phone;
  Registered business address (street, city, postcode/ZIP, country).
- **Scale & structure:** Estimated employees (tiers **1–50 / 51–200 / 201–500 / 500+**); Primary
  industry / sector.
- **Initial IAM:** Initial **departments** (expandable top-level list); initial **admin/stakeholder
  invites** (repeatable Name · Email · base permission tier).
- **Admin login:** the owning admin's name, date of birth and password (signs in with the corporate
  email); the owner is a person with their own profile (Decision #336, ruling I2). Their personal
  `@handle` is derived from their name (they can change it later), their profile starts private, and
  the account opens in the enterprise's context. The owner must be 18 or over: under 13 is refused
  and locks the browser session as on the individual path, and 13–17 is refused.

> The enterprise is still created in a **Draft/Unverified** state; full KYB (registration
> documents, UBO) remains deferred to verification Level 3 before a Business Wallet opens. This
> onboarding **gathers** the identity/scale/IAM baselines up front; it does not itself complete KYB.
>
> **After creation (Decision #150):** the enterprise's `@handle` shares one namespace with
> people, teams and businesses, so it is refused at creation if any of them holds it. Its owner and
> admins may edit the trading name, contact details, address, scale, industry, departments,
> purpose, billing email and default currency; the **legal identity** — legal name, registration
> number and corporate email — is the **owner's** alone to change, and is **frozen** once KYB is
> under way or complete, because an identity that could be edited after verification would verify
> nothing. Every edit is recorded in the audit log.

## Settings

_Added 2026-10-07 (root `CLAUDE.md` §8 Decision #151)._ A person reaches every setting two ways, and
the two always agree: in place, from wherever they are — a gear in the inbox, the calendar or the
wallet opens **Settings as a window** over the page, on the section that gear is about — and on the
full **Settings console** (`/settings`), one page per section. One search finds a setting in either.

- **What a section is.** Account (legal name, date of birth, `@handle`, freelancer or client, email
  addresses, password, connected sign-in accounts, deleting the account — Decision #156) ·
  Profile (who can find you, local time and city on your page, photo zoom) · Workspaces (who you are
  acting as; your teams, businesses and enterprises) · Language & region (number and date format,
  display currency, text direction) · Appearance (theme, high contrast, a dyslexia-friendly font, a
  colour-vision adjustment, reduced motion) · Notifications · Messaging (message alerts and the chat
  sound, away replies; read receipts and the typing indicator are stored but not offered until presence
  exists, **Planned** with the streamed connection) · Scheduling & calls (working hours, discovery calls, courtesy-call
  length, weekly cap and cooldown, buffers and notice) · Billing (the plan, saved cards) ·
  Verification & payouts · Integrations.
- **Nothing is hidden in the window.** A setting too large for it (the weekly schedule) or one that
  must leave Projective to be changed (an identity check with Stripe, a provider's consent page)
  shows its current state there and one clear way into the console.
- **The front page (Decision #156).** `/settings` opens with a search over every setting, then what
  needs attention, then how complete the person's profile is — a bar and ONE call to action to the
  next step — and then every section as a card that opens it. While searching, the cards narrow to
  the matching sections and list the matching settings, each a link straight to it.
- **Attention.** The front page lists only what stands between the person and earning, paying or
  keeping their account: an identity check to start or retry, a missing payout bank account, a
  business awaiting verification, a connection that stopped syncing, an email address not yet
  confirmed, a profile step left, a saved card that has expired (or expires this month or next), a
  plan whose payment failed, a single way of signing in when another could be added, and a scheduled
  deletion — most urgent first, each with its one action. A section with something listed carries a
  dot in the menu beside it, on the console and in the window alike; its shape, not only its colour,
  says how urgent.
- **Changing your handle.** A person may change their `@handle` twice within three days — enough to
  fix a typo — and after the second change it is locked for 90 days. Settings says before each change
  how many are left and, once locked, the date it unlocks. A handle given up is held for its previous
  owner for 90 days: nobody else can take it, and they may take it back.
- **Freelancer or client.** A client becomes a freelancer through the standard onboarding. A freelancer
  can switch to client only, behind a confirmation that spells out the consequence and asks them to
  type CONFIRM: they stop selling at once, their own listings are taken down, and the freelancer
  profile is permanently erased after **90 days**. Reviews, Standing and money records are kept —
  other people and the regulator rely on them. Becoming a freelancer again inside the 90 days restores
  everything. A freelancer who wants the seller data gone rather than kept can instead ask to **erase
  their freelancer data**: the same confirmation, the same consequences, but done within **30 days**,
  and they can cancel until then. Either way they leave their team seats at once (a team needs a
  freelancer), and Settings lists them before the confirmation. It cannot be done while money is held in
  escrow for them, while they hold live work, while their wallet still holds money or while they own a
  team. Settings states each window from the
  platform settings, never a fixed number (Decision #620).
- **Deleting an account.** Behind the same typed confirmation, a person may delete their account:
  their profile is hidden at once and their personal data is erased after **30 days**, during which
  they can cancel from Settings. It cannot be done while money is held, work is live, a wallet holds
  money, a project they own is running or they own a team, business or enterprise. Erasure
  anonymises; records of money that moved are kept anonymised for the retention period
  (§Security — Retention Policies).
- **Downloading your data.** Anyone, minors included, can ask for a copy of everything their account
  holds from Settings → Account → Download your data (GDPR Art. 15 access and Art. 20 portability;
  Decision #450). It is prepared in the background as a ZIP of machine-readable JSON, one file per
  part, and announced in-app (and by email once notification email is live); it can be downloaded
  for **7 days**, through a link minted each time it is opened, then it is deleted. A person may have
  one copy being prepared at a time and ask at most once a day (a copy that failed does not count),
  must have signed in within the last **10 minutes** — so a stolen session cannot take a copy — and
  cannot ask while their account's deletion is scheduled. The copy holds: their identity and
  profile, email addresses and preferences; the projects they hold (as owner or as the client) and
  what they did in other people's projects; the messages **they sent** and the details of each
  conversation they are in, other people named only by @handle — never anyone else's messages;
  their own wallets' ledgers, the invoices they issued, their statements and orders; reviews they
  wrote and those about them or their listings, never who wrote one; saved items, calendar entries
  and invitation answers, notifications, searches and recent views; and their sign-ins, sessions and
  account activity. Their files are listed with size and checksum and a link that opens each once
  they are signed in; the files themselves are not inside the copy. Secrets (tokens, passcodes,
  payment references) are never included. Deleting the account deletes any copy waiting.
- **Connected accounts.** A person can sign in with Google, Apple, Facebook, LinkedIn, Microsoft or
  Amazon as well as, or instead of, their email and password — where that provider is switched on.
  One that is not shows "Not available yet", never a button that does nothing. A sign-in method can be
  disconnected only while another remains; the email sign-in is managed under Email addresses.
- **Plans.** Billing shows the plan the person holds (the free plan every account has, unless they
  subscribe), its renewal, and the individual plans side by side. Changing plans is not available yet,
  and the page says so.
- **Dates and direction.** Dates follow the person's language until they choose a format (DD/MM/YYYY ·
  MM/DD/YYYY · YYYY-MM-DD); a chosen format stays when the language changes. With text direction on
  Automatic, a right-to-left language (Arabic, Hebrew, Urdu …) lays every page out right to left.
- **Away replies.** A person can answer, automatically: the first message of a conversation, a message
  containing a keyword, a service inquiry, a product inquiry or a project invitation — or any message
  while they are away (notifications paused), busy (in a call or event), out of hours (outside their
  published working hours) or on holiday (between dates they set). A rule can be limited to dates; each
  answers a conversation at most once a day, and an automatic reply never accepts a request on the
  person's behalf. These statuses are worked out from what the person already keeps — there is no
  status to set by hand.
- **Email addresses.** A person holds up to five: the address they sign in with plus others. An added
  address counts only once confirmed through a link mailed to it — one use, for that account, within
  24 hours. Only a confirmed address can become the **primary** (where Projective writes to them), and
  only a confirmed address unlocks invitations sent to it. The sign-in address and the primary cannot
  be removed from Settings.
- **Moving the sign-in address** (Decision #451). A person can sign in with any of their confirmed
  addresses instead, from that address's "Use to sign in". They prove it is them first: their
  current password, and a code from their authenticator given in the last 10 minutes as well if
  they use one (Decision #729). An account that only signs in with Google sets a password first, from Password. The
  move signs every other device out, tells the account in-app (a required notice), and emails the
  old address. The old address stays on the account as an ordinary confirmed address, which can then
  be removed unless it is also the primary; the person can move the primary in the same step. Two
  moves are allowed in any three days. An account scheduled for deletion cannot move it. If the
  address is already another account's sign-in, the refusal says only that the move could not be
  made and to contact support; it never says the address is taken.
- **Accessibility follows the person, and applies at once.** Appearance choices take effect on the
  device the moment they are made, are remembered on that device from the very first screen of the
  next visit, and are saved to the account so another device can adopt them. "Off" never overrides
  the device: with high contrast or reduced motion off, the device's own setting still applies.
- **Required alerts cannot be switched off.** Money movement, account security and system notices
  are shown as locked, always-on rows ("Required for financial and account security") — never as
  switches that look as though they could stop them (§Notifications — what we tell you, and what
  you can turn off).
- **A new account starts where the person is.** Signing up takes the browser's language and region
  as the account's locale, its time zone for notifications, and that region's display currency —
  each only when Projective offers it, otherwise English (United Kingdom), UTC and pounds sterling.
  An enterprise owner's account starts the same way. All of it is changeable in Settings.
- **Display currency is presentation only** (§Global Multi-Currency & Localized Money): it changes
  how prices read, never what is charged or paid.
- **Screen sharing mode** (Decision #297, built). It is the thirteenth section,
  **Privacy & screen sharing**, holding the one per-device switch that hides money, personal
  details and client identities while the screen is shown to others. It is also in the account
  menu and on Ctrl/⌘ + Shift + S. The behaviour is in §Screen Sharing & Privacy Mode.
