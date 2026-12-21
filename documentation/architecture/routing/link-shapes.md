# Canonical link shapes

The global URL rules: slugs, query state, redirects and who may open what. Read before adding a link, a `?param` or a redirect.

Part of [`ROUTING.md`](../ROUTING.md). Section names never change, so cite `ROUTING.md §<section>`.

## Global routing rules (canonical link shapes)

Two link shapes are **fixed platform-wide**; every route, island, and link builder must emit them.

- **User / entity profiles → `/[handle]`.** All profile links use the shortpath handle namespace
  (`/@handle`), **never** `/profile/[handle]`. This is root `CLAUDE.md` §8 **Decision #3** (the
  `@handle` entity identifier _is_ the route). Builder: `profileHref()`
  (`apps/web/features/projects/core/routing.ts`, mirrored in `explore/core/routing.ts`) — normalises
  a bare or `@`-prefixed handle to `/@handle`.
- **A profile has four sections, and one address each.** `/[handle]` is **Work** (the index),
  then `/[handle]/experience` · `/[handle]/reviews` · `/[handle]/posts`. Builder: `tabHref()`
  (`apps/web/features/profile/core/profile-model.ts`); `reviewsHref()` adds the `#profile-sections`
  anchor so a rating figure lands ON the reviews. The eleven retired segments are not 404s — the
  `[tab]` route 308s each into its consolidated section via the SSOT `LEGACY_TAB_TARGET`
  (`@projective/types/profile`), and `/[handle]/work` 308s to the bare index so one section never has
  two addresses. Do not mint a link to a retired segment; the redirect exists for the links already in
  the world (messages, bookmarks), not for new ones. Two addressable states live INSIDE the sections:
  a seller's Services row sits above the tabs at `#profile-services` (`SERVICES_ANCHOR` — the hero's
  Hire control is a real anchor to it, so it works with JavaScript off), and the Reviews stance filter
  mirrors into `/[handle]/reviews?as=freelancer|client` (`parseReviewStance`; SSR honours it, the
  island keeps it in step with `replaceState`, and anything else reads as "all").
- **The sections switch in place, on the same addresses (Decision #689).** Every section's panel is
  server-rendered on every section address (all but the addressed one `hidden`), and the tab bar
  shows a section by toggling its panel and `pushState`-ing that section's own address. The
  address the bar writes is exactly the one the server answers, so a refresh, a shared link or no
  JavaScript lands on the same section; `popstate` walks the sections in place. No Partials
  (Decision #52). The exceptions are the Settings console (Decision #699), and Wallet, Home and a
  catalogue listing's sub-pages (Decision #704).
- **`/pricing` query (Decision #252; built by SBP S6).** `?plane=individual|team|business` picks the
  audience tab (default: the acting context's audience — team → `team`, business or enterprise →
  `business`, otherwise `individual`); `?cycle=monthly|annual` the billing cycle (`annual` only
  where the audience has annual prices); `?target=<public plan code>` emphasises one plan and
  implies its plane (`/pricing?target=team_pro&cycle=annual` opens the Team tab on Pro Team). One
  Zod `PricingQuerySchema` parses all three; an unknown value is dropped from the address with
  `replaceState`, never answered with an error. `target` points; it never selects or charges. Every
  upgrade prompt builds its link with one helper, `pricingHref(target, cycle?)`: the allowance
  meter and the storage sentences do (SBP S5, Decision #619). `?checkout=success|cancelled` (with
  Stripe's `session_id`) is where Stripe Billing Checkout sends a buyer back (SBP S4, Decision #618):
  the page shows one line saying what happened and drops the marker from the address with the rest;
  it records nothing (the webhook does). A guest's **Choose …** goes to
  `/login?redirectTo=<pricingHref(plan, cycle)>` and comes back to the plan.
- **`/[handle]?add=1` opens a seller's Add-to-project picker on arrival.** A signed-in visitor of a
  freelancer or team profile lands with the hero's Add-to-project popover open — the business bench's
  Add to project (the Talent module's re-hire, Decision #241) links here so there is one picker. The
  marker is an instruction, not page state: `ProfileHero` strips it on read (`replaceState`), and it
  opens nothing for a guest, a restricted account or the owner's preview.
- **The Explore tree has one Back, and it is not `history.back()`.** `/explore` (with its query),
  `/view/[id]` and every page under a `/@handle` form one discovery tree, and the contextual Back
  control on a profile or a listing (`features/explore/islands/ExploreBackNav.island.tsx`) walks a
  **session-scoped stack** of the visitor's own visits to it (`features/explore/core/explore-history.ts`,
  key `SessionKeys.EXPLORE_HISTORY`): the previous page of the tree, **`pathname + search`**, so a
  filtered search comes back with its filters; `/explore` when nothing eligible is beneath, or when
  the page before was outside the tree (an excursion records a BREAK marker, never a cleared stack —
  the browser's own Back may land on the page before the excursion, whose chain is still intact). A
  global tracker island (`_app.tsx`) records every page once; a page that re-writes its own URL in
  place (`/explore` refining a filter, the Reviews stance switch) is re-recorded at `pagehide`.
  Arrivals are told apart by the browser's navigation TYPE: a `back_forward` arrival (or the
  control's own pop, marked in `SessionKeys.EXPLORE_HISTORY_POP`) walks the stack back to the entry;
  a forward link pushes, even to a page visited earlier. The control is a real anchor to the SSR
  fallback (`backHrefFor` — Explore, or the profile a listing sits under) until hydration, so
  middle-click and open-in-new-tab always work; its visible word is always "Back" and the
  destination is its accessible name. When the browser's own previous history entry IS the target
  (the Navigation API says so exactly; the referrer is deliberately NOT used as a proxy, because the
  ticket deep link pushes entries on top of the page it opens on) it leaves through
  `history.back()` and the page returns from the back-forward cache as it was left; otherwise a real
  navigation. Do not mint a second back-link builder: `backHrefFor` is the fallback, the stack is
  the answer.
- **Another entity's profile is Explore's territory in the navigation.** The rail and the phone's
  bottom bar light **Explore** on `/explore`, on `/view/[id]`, and on a `/[handle]` the acting
  context does not own (`features/shell/core/explore-surface.ts` — one predicate for both bars,
  decided on the chrome context's `handle`); the viewer's own profile lights nothing.
- **The engagement has three addresses of its own, and each is a URL** (Decision #144).
  `/projects/:projectSlug` is the **Overview** (the command center for the owner and every
  participant), `/projects/:projectSlug/details` is **Details** (the configuration) and
  `/projects/:projectSlug/preview` is **Preview** (the live public/buyer view). Details and Preview
  are review authority's two modes (the owner or an active client-business member; owner only before
  Decision #163): the `Details ⇄ Preview` control in their middle-nav header band is a
  pair of real `<a href>` anchors carrying `aria-current="page"`, and the active mode is resolved
  **server-side** from the path by `modeOf()` in
  `apps/web/features/projects/core/project-header-slot.tsx` — never from island state, and never from
  a signal. The Overview is not a third mode: its header band links Details and Preview as plain
  links, and its lane entry is the top tier's **Overview** (absent on the owner's draft, whose root
  forwards to Details — but always present, first, on a service, Decision #427). **No lane carries a Details view link — a Task included** (Decision #163
  reverses the Task half of #121's view-link rule): the way into the configuration on every type is
  the lane footer's icon-only **Edit project** control (and the collapsed rail's), drawn for review
  authority only and filled while `/details` is open.

  This is a rule rather than an implementation note, because the alternative is the thing that keeps
  being reached for. A mode held in a signal has no address: it cannot be linked, cannot be opened in
  a second tab, does not survive a reload, and — decisively here — **cannot be guarded**. Preview is
  owner-only and additionally gated on the setup ladder being complete, and both refusals are 303s
  issued in `define.handlers` before the page renders. A tab that only flipped client state would
  leave that gate holding for people who click and not for people who type the URL, which is the
  §3 gate-11 failure the whole surface is built to avoid.

  It also means the band paints correctly in the first byte: the resolver is a pure function of the
  URL plus the acting context, so the right mode is server-rendered with no client-context flash.

- **A project is addressed by its prefixed slug, and by nothing else.** `:projectSlug` in every
  `/projects/**` route is `projects.projects.slug` — a minted, opaque `prj-` address
  (`/projects/prj-yfn996wztc`). The row's **uuid does not route**, and neither does any older
  title-derived form; both 404. The format lives in `@projective/types/slugs` and the projects
  domain's guard over it is `isProjectSlug()`
  (`packages/backend/services/projects/project-identity.ts`).

  This replaces an earlier uuid-first rule (root `CLAUDE.md` §8 **Decision #88**). A title-derived
  slug was not an address — it moved the first time an owner edited the title, and every link built
  on it died at that edit — but a raw uuid says nothing about what it addresses, so a segment pasted
  into the wrong route resolved against the wrong table with no shape to refuse it. A minted slug is
  derived from nothing, so it is immutable across every future edit, and its prefix makes a
  mis-addressed link refusable before it costs a query.

  ⚠️ Resolvers must **test the shape first**. `projects.projects.slug` was once CHECKed as
  `^[a-z0-9-]{1,96}$`, which a lowercase uuid satisfies — so `.eq("slug", "<uuid>")` was a valid
  query matching nothing, forever, with no error to log. The CHECK is now `^prj-[…]{10}$` so the two
  namespaces cannot overlap; a malformed segment is a 404 before a round trip, never a thrown
  `22P02`.

- **A team or business console is addressed by its `@handle`.** `:teamHandle` / `:businessHandle`
  is `org.teams.slug` / `org.business_profiles.slug` — the entity's handle in the ONE namespace it
  shares with people and enterprises (`org.fn_handle_refusal`), so `/teams/north-loop` and
  `/@north-loop` name the same entity — the console and the public storefront: members only and
  capability-gated there; anyone (while it is active and public or unlisted) here, with the
  storefront's "Manage team" / "Manage business" link the one door between them, rendered for an
  `edit_profile` holder (Teams P1, BP1). Builder: `workspaceHref(kind, handle, module?)`
  (`@projective/types/workspace`; the `overview` module is the bare console URL). The row's uuid does
  not route; `org.get_workspace_detail` accepts a uuid only so a WRITE (which knows the id) can re-read
  the console it changed. The plural `/businesses` is canonical (Decision #61). The wallet deep link
  `/wallet?w=team:{id}` is a page-local VIEW filter, not a context switch — the acting context changes
  only through `POST /api/context/switch`.

- **The wallet is four pages over one set of query parameters.** `/wallet` is the overview (the
  command centre, Decision #122); `/wallet/transactions`, `/wallet/analytics` and `/wallet/invoices`
  are pages of their own (Decision #124), every one rendered by the same `WalletHome` island so the
  dialogs the hero opens are hosted wherever the reader is. Their state lives in the query string:
  `?w=scope:id` selects which wallet is shown (a view filter, never a context switch — builders
  `walletHref()` and `walletPageHref()` in `apps/web/features/wallet/core/wallet-model.ts`, which keep
  `w` and `display` on every page link). `w` is `personal` · `aggregate` · `team:<id>` ·
  `business:<id>` · `enterprise:<id>`, and every builder writes it, `w=personal` included: an
  address without `w` shows the acting context's wallet, which in a team or business context is not
  the personal one (`buildWalletQuery`, also for the island's `/api/wallet/*` reads). The hero's
  scope carousel (Decision #438) switches `w` four ways — its `‹` / `›` chevrons (real links), a
  horizontal drag on the balance, ←/→ while focus is in it, and the scope pill's dropdown — and every
  one is a NAVIGATION to `scopeHref` (`apps/web/features/wallet/core/scope-deck.ts`): the same page
  with `w` set to the neighbouring wallet in `scopeDeck` order (personal · the vaults · the rollup
  where offered, wrapping at both ends), `display` kept, `flow` kept unless it is that page's default,
  and `currency` dropped (it narrowed the wallet being left). The page and the lane are both read
  again for the new wallet; the acting context is never touched.
  `?flow=7d|1m|3m|6m|1y|5y|all` is the window on the three pages read over one (overview · analytics
  draw cash flow over it, the ledger lists it; set from the card's own range switch — the cash-flow
  chart's header, the ledger's head (Decision #681); the older names
  `week|month|quarter|year` still resolve; each page omits its OWN default — `1m` for the cash-flow
  pages, `all` for the ledger, `defaultPeriodFor`), and `?display=` the currency the figures are drawn
  in. `?currency=GBP` (Decision #435) narrows the overview, the ledger and the analytics to one of the
  account's currency wallets, its figures stated exactly in that currency unless `?display=` names
  another; the page links keep it (`walletPageHref`'s `currency`), the hero's currency tabs switch it,
  and movements, payouts, funding, methods, invoices and access always read the whole account. A
  lower-case code redirects to its upper-case form, and a currency the account holds no wallet in is
  dropped by a 303 (`walletPageRedirect`'s `scope.currency`), as is any `currency` once `?w=` falls
  back to another wallet. Two intents open the wallet mid-flow
  (`apps/web/features/wallet/core/wallet-intent.ts`, Decision #243): `?do=<action>` opens that
  action's dialog once — only an action the wallet draws for the viewer, offered or locked with its
  reason — and is stripped from the address at once (`replaceState`), so a reload does not reopen it;
  `?back=<path>` is where the movement's done step offers to return, allowlisted by `safeBack` to a
  same-origin `/checkout` path, exactly a business console's Billing module
  `/businesses/<handle>/billing` (Decision #247) or exactly a business console's Overview
  `/businesses/<handle>` (Decision #248) — each optionally with a query or fragment, never a deeper
  path; no scheme, no `//`, no backslash or control character — because it is an open-redirect
  surface; the done step names where it returns (`backLabelFor`: "Back to checkout" · "Back to
  billing" · "Back to overview"). The checkout's tier-1 Add money is
  `/wallet?w=business:<id>&do=top_up&back=<this checkout step>`; Billing's Top up (and an invoice
  review's _Top up the wallet_) is `/wallet?w=business:<id>&do=top_up&back=/businesses/<handle>/billing`;
  the Overview's setup step Add money is `/wallet?w=business:<id>&do=top_up&back=/businesses/<handle>`
  (`addMoneyHrefFor`). Every wallet page parses its query with `parseWalletPageQuery`
  (`@projective/types/finance`; `walletPageRedirect` decides the redirect): an address it must
  correct (an unknown value, a legacy window name, an uppercase id, an unsafe `back`) answers
  **303** to its canonical form, keeping the params it does not name, so the island never repairs
  its own address. A `?w=` the viewer cannot open, or an active context's wallet they no longer can,
  answers **303** to the same page at the wallet the read resolved (their personal wallet), with
  `do` and `back` dropped and `?notice=wallet-unavailable` added (audits/finance.md R5): a wallet is
  never swapped silently under an address that names another. `/api/wallet/*` answers such a read
  for the resolved wallet and says so (`switcher.requested` ≠ `switcher.resolved`), and
  `POST /api/wallet/action` refuses a money action on such a wallet with a 403, so it never runs on
  another one. `/wallet/transactions` also carries its filter bar (Decision #152): `?q=` the search,
  `?dir=in|out` the direction, `?kind=a,b` the line families (`LEDGER_KIND_CHOICES`), each dropped
  at its default (`withLedgerFilters`), so a filtered ledger links and reloads as it was.
  `/wallet/analytics` carries `?source=escrow|direct` (Decision #681): which lines its cash flow
  sums — the escrow holds and releases, or direct sales (`FLOW_FILTER_KINDS`,
  `@projective/types/finance`) — dropped at its default `all`. An unknown value reads as `all`. It
  narrows what moved (the series, the totals, the categories, the project moves) and the analytics
  CSV; standing figures stay whole. The chart's filter writes it with `replaceState`, the window
  switch's links keep it, and the island's `GET /api/wallet/activity` read takes the same `source`.
  It is deliberately not `flow`: that names the window.
  The island adds `?tz=<IANA zone>` to its own `/api/wallet/*` reads (never to a
  page address) so "Today" and a cash-flow day are the reader's calendar; `GET /api/wallet/transactions`
  pages by an opaque keyset `cursor` (`k:…`), and `GET /api/wallet/export` takes the same filters and
  answers a refusal as JSON, never as a file. `GET /api/finance/cards/setup` hands the Add payment
  method dialog the publishable key before any SetupIntent exists (deferred Elements). The
  remaining retired deep pages answer `(dashboard)/wallet/[section].tsx` with a **308**, keeping `w`
  and `display`: `activity` → `/wallet/analytics`, `payouts` · `funding` · `access` →
  `/wallet#upcoming`, `methods` → `/wallet#methods`. Any other `/wallet/<segment>` is a 404.
  `(dashboard)/_layout.tsx` resolves the middle-nav LANE for every wallet page (`walletLaneFor`:
  the four page links — Overview · Transactions · Analytics · Invoices, listed for EVERY wallet, a
  wallet that is not billed reading `/wallet/invoices` as the sentence saying so — then the Pots &
  reserves and Scheduled rails and the verification gate, reading the overview, funding and payouts
  itself in parallel so it paints in the first byte; since Decision #438 it carries no money action
  and its footer only the collapse toggle). It registers no header band and, since Decision #681, no
  footer band either: no `.ui-middle-nav__header` and no wallet footer rig is mounted on `/wallet*`.
  The hero starts below the top bar (#681). Its one selector switches both `w` and the display
  currency, its corner holds only the Settings button, and every money action (Top up · Transfer ·
  Withdraw · More) is in the hero on every page. The window sits in the header of the card that reads
  it — the cash-flow chart's on the overview and analytics, the ledger's on transactions — with the
  CSV download beside it on those last two.
  #681 retires #331's `walletFooterFor` band and the overview's pinned range ruler. Below 767px the
  shell removes the lane, and its page links and gate move to the top of the sheet.
  **The pages swap in place (Decision #708, refining #704).** All four render `WalletBody`: the hero
  and the swap host outside one Partial, `wallet-body`, which holds the sheet; the lane sits
  outside it too. The lane's page links (its rows, the collapsed rail and the phone's strip), the
  overview's "View all" and the cash-flow card's "Analytics" carry `f-client-nav` on the same
  addresses: a refresh, a shared link or no JavaScript gets the whole page from the same controller,
  which never branches on `?fresh-partial=true`. The swap host (`WalletSwap`, on the shared engine)
  owns only one of the four pages with the same `w` and `currency` as the page on screen
  (`walletSwapOwns`, `core/wallet-nav.ts`). An address without `w`, another wallet or currency
  wallet, a retired `[section]` page and anything off the wallet load in full. While any wallet
  dialog is open the engine's hold declines every swap, and Back or Forward reloads the entry. The
  lane's highlight and the hero point at the destination on `pj:wallet-nav-start` and settle on
  `pj:wallet-nav`.

- **A ticket is addressed by `?tkv=<ticket-slug>`, on whatever page the viewer is on.** A ticket
  has no route of its own: its modal (`tkv`, the View Ticket surface) is opened by a QUERY parameter
  carrying `projects.tickets.slug` — a minted `tkt-` address on the same contract as `prj-`/`stg-`
  (Decision #88) — and the ONE owner of that parameter is the global `TicketDeepLinkHost` island
  (`apps/web/features/projects/islands/`), mounted once per shell. Opening a ticket writes the
  parameter (a `pushState` from a URL without one, so Back closes it and Forward reopens it;
  `replaceState` thereafter); closing strips it and preserves every other parameter; `popstate`
  re-syncs the modal to the address bar. The pure rules — the parameter's shape, the exclusion
  policy, the surface registry — live in `apps/web/features/projects/core/ticket-link.ts`.
  A ticket's **Copy link** and **Open in a new tab** (the modal's menu and the board card's) give out
  `?tkv=tkt-…` on the page the reader is on when it is one of the engagement's own (the board in
  its current view, the timeline, the Overview), and otherwise on `/projects/:projectSlug/board`
  where the type has a board and `/projects/:projectSlug` where it does not (`ticketShareHref`,
  Decision #338 ruling P7). The old `?ticket=<uuid>` link is retired: nothing reads it.

  On a page that already holds the ticket (the board, the timeline) the link is handed to that
  page's own modal chain, so an edit lands beside the board; anywhere else the host fetches
  `/api/projects/ticket?slug=` and renders the modal itself. The frames that replace the ticket for a
  moment — a file preview, the asset picker and Buy Now (`buy`) — write no address of their own, so
  `?tkv=` stays while they show and the ticket is what Back and a reload restore (`addressingFrame`,
  `core/ticket-view.ts`). The `fund` frame of Decision #428's stage selector is retired (Decision
  #430): Buy Now itself lists the ticket's stages. Its quote is
  `GET /api/finance/escrow/quote?project=<prj->&ticket=<tkt->` (exactly one of `stage` / `ticket`);
  the payer takes one prepaid stage back from the funding line with `POST /api/finance/escrow/reservation`
  (body `{ project: <prj->, ticket: <tkt->, stageId }`, Decision #556), which writes no URL state;
  the chosen stages travel as `stageIds` (with `replaceStages`) in the body of `POST /api/basket/item`,
  and the session it prices is read narrowed `?ticket_id=<tkt->` — the stage choice itself is never URL
  state, since nothing about a pending purchase is addressable. The parameter is **stripped and nothing
  opens** on the landing/marketing pages (`/`, `/about`, `/help/**`, `/share/**`), the auth screens
  (`/login`, `/join`, `/forgot-password`, `/verify`), exactly `/checkout/details` and
  `/checkout/payment`, for a guest, for a malformed value, and for a ticket the read refuses — which
  answers "not found" and "not yours" with the same words, because the link is pasted from anywhere.

  The landing page, `/features`, mounts no `TicketDeepLinkHost` (Decision #286 (A)), so it strips
  the parameter on the SERVER (`/` stopped when it became the Explore Home in the guest shell,
  Decision #349): the landing route's `GET` calls `tkvRedirect(ctx.url)`
  (`apps/web/features/landing/core/strip-tkv.ts`) before it renders, and answers a URL carrying
  `tkv` (empty, repeated or percent-encoded too) with a bodiless `303 See Other` to the same path and
  query without it: every other parameter kept byte for byte and in order, the `Location` path and
  query only (the browser carries the fragment over) and pinned to one leading slash. Every other
  route keeps the in-browser strip.

- **A view a type does not answer is a `303` to the page it belongs to** (Decision #338, ruling P7;
  audit D11). The lane's view links and the channel header's tabs are drawn from one table,
  `features/projects/core/view-sets.ts` — `LANE_VIEW_MATRIX` per type, `CHANNEL_TAB_MATRIX` per
  type and room (Decision #134) — and the routes behind them answer from the same table
  (`typeAbsentViewRedirect`, `core/task-view-guard.ts`, returned from `define.handlers`, Decision
  #61), so a view the header leaves out is not one a typed URL can open: `/board` sends a Task, a
  one-off or a Session to `/projects/:projectSlug`; a room's `tasks`, `calendar` or `submissions`
  the room's set lacks goes to that room, `/projects/:projectSlug/:channelId` by the ref it was
  addressed with; `/submissions/*` sends a Session to the engagement. `303`, never a cacheable
  `308`: a type can change and bring the view back. It reads the type, never the seat (role gates
  are the read's), and keeps a well-formed `?tkv=` so a ticket link into an absent view still opens
  its ticket where it lands; every other parameter belonged to the view and is dropped. The
  Task-only `/timeline` and `/calendar` guards (`taskAbsentViewRedirect`) stand beside it; a
  pipeline's `/timeline` and a staged engagement's `/calendar` still render although the lane does
  not link them. `GET /api/projects/timeline` answers a Task `404` with `details.code`
  `view_absent`, the API twin of the pages' `303`.

- **The board's view is its address** (Decision #338, ruling P7; audit D13). `/board` and a stage's
  `tasks` carry `?view=kanban|list` (the surface), `?group=stages|statuses` (the project board's
  columns; never on a stage board), `?q=` (the title search, trimmed, at most 120 characters),
  `?sort=updated|priority|title` and `?dir=asc|desc` (only beside a `sort`). One parser,
  `BoardQuerySchema` / `parseBoardQuery` (`@projective/types/projects`), returns
  `{ value, corrected }`; the route reads it server-side and answers **303** to the canonical query
  (`boardQuerySearch`, a fixed order, every param it does not name — `tkv` — kept) when the
  address had to change, so the island never repairs its own address. An explicit default
  (`?view=kanban`) is canonical. The board and its footer rig paint from the server's parse, and
  every switch, keystroke and sort is written back with `history.replaceState` — no reload, no
  history entry — with defaults left off, so an untouched board's URL stays bare. Nothing is
  remembered in `localStorage`: the address is the only state. The priority and assignee filters
  stay in signals.

- **Conversations are addressed by their _entry surface_.** A thread keeps its stable `chatId` — its
  opaque `cht-…` ref (`comms.dm_threads.ref`, Decision #339 ruling N1) — so it stays **one
  continuous record** (`PRODUCT_SPEC.md` §Unified Messaging, Decision #21); only the **base path**
  changes with where it is opened (resolved 2026-07-16, Decisions #22 / #23):

  | Opened from… | Channel kind | URL |
  | :-- | :-- | :-- |
  | **the global `/messages`** | private / group / inquiry message | `/messages/cht-…` |
  | **within a project** | the engagement's **discussion** | `/projects/[project-slug]/discussion` |
  | **within a project** | a **stage** | `/projects/[project-slug]/[stage-slug]` |
  | **within a project** | a team room | `/projects/[project-slug]/[channel-id]` |
  | **within a project** | a DM (the Private Messages group) | `/projects/[project-slug]/cht-…` |

  Every row of a Project Details channel tree (Stages, and — only when the viewer has something in
  them — Teams and Private Messages) routes into the **project namespace** via
  `channelHref(projectSlug, ref)`
  (`apps/web/features/projects/core/chat-context.ts`). The Private Messages group lists the viewer's
  threads, pairs and groups, that hold a message stamped with the project (`dm_messages.project_id`)
  or that a participant brought into it, and that nobody took out since (`comms.project_dm_threads`,
  `fetchProjectDms`; PROJECTS CH3, Decision #560), each by its `cht-` ref, and the destination page
  renders the SAME thread `/messages/cht-…` does — a project DM and the same person's global DM are
  one record. Its **Files** and **Members** tabs (`/projects/[project-slug]/cht-…/files`, `…/members`)
  render the thread's own readers, the ones `/messages/cht-…/files` and `…/members` render (the
  `conversation` scope), not the project's file tree or roster. A `cht-` segment the project does not
  list (a thread the viewer is not in, one never stamped with or brought into this project, or one
  taken out of it) answers a real **404**, never the `room-not-found` flash. A message sent from
  `/projects/[project-slug]/cht-…` is stamped with the project (`projectChatRef`). The Members
  "Message" action opens `/projects/[project-slug]/cht-…`, bringing the pair's DM into the project
  first when it is not there (`POST /api/projects/messages/dm`), and the room header's "Take out of
  this project" lands on `/messages/cht-…`. Fixture DMs keep their `dm-{handle}` ids.

  **A message is addressed by `?m=<messageId>` on its conversation's chat address**
  (Decision #162(G)): `/messages/cht-…?m=<id>` for a DM, `/projects/[project-slug]/[stage-slug]/chat?m=<id>`
  for a stage room (a Task's discussion room by its stage slug), `/projects/[project-slug]/discussion/chat?m=<id>`
  for the project-wide room. A private team or business room, or an extra project-wide room, has no
  slug and keeps its room uuid in that segment — flagged against Decision #88 (#162 flag (h)). A query
  parameter rather than a hash, because the server can read it. `ChatFeed` reads `m` (and the legacy
  `#m-<id>` anchor) once on mount, skips the open-at-bottom scroll, strips the parameter with
  `replaceState` (`fClientNav: false`), then jumps to the message and flashes it; a message beyond
  the feed's page-back budget ends at its "too far back" status (#162 flag (g)). The links are built
  server-side by `dmMessageHref` / `projectMessageHref` (`services/messaging/live-attachment-source.ts`)
  and client-side by `features/projects/core/chat-context.ts`: `conversationMessageHref` for a
  conversation, `channelMessageHref` for a project room (slug paths only — it answers `null` when
  either segment is a uuid, so the client never mints a uuid link the server-built source may still
  carry), `messageAnchorOf` / `withoutMessageAnchor` to read and strip the anchor
  (`MESSAGE_ANCHOR_PARAM = "m"`).

  **The engagement's discussion has a fixed address on every archetype** (Decision #133):
  `/projects/[project-slug]/discussion`, built by `discussionHref`. On a **Task** and a **session** it
  is the lane's top-tier **Discussion** link. On a **staged** engagement — a pipeline or a milestone
  one-off (`isStagedArchetype`) — the lane's expanded top tier draws no Discussion link: the address
  is the **General** row, first in the collapsible **Discussion** group that also holds every stage's
  `#` channel (`/projects/[project-slug]/[stage-slug]`), with the same activity mark; the collapsed
  rail keeps its Discussion icon (Decision #409). The address and the room do not change.
  The word `discussion` (`DISCUSSION_REF`, `@projective/types/projects`) is the polymorphic
  segment's fifth self-describing form; WHICH room it opens is the server's question, answered by one
  rule (`discussionOf` over the projection, `resolveChannelRef`'s discussion arm live, `expandChannelRef`
  in the fixtures): a **Task** binds its root stage's shared `stage_all` room; every other archetype
  binds its project-wide room (`comms.project_channels.visibility = 'project_all'`, no `stage_id`).
  Every read and write beneath it — the feed, the composer, the room's tabs (`/discussion/files`,
  `/discussion/members`, …, served by the `[channelId]` routes) — carries the word, not the room's key.
  `discussion.tsx` serves the bare address and answers `303` to the engagement when it has no
  discussion room. The room's OLD addresses (a Task's `stg-…` slug or room id, a staged engagement's
  project-wide room id) answer `303` to `/discussion` with their tab path and query from
  `[channelId]/_middleware.ts` (`legacyDiscussionRedirect`, `addressesDiscussion`) — `303`, because a
  Task converted into a pipeline makes its stage an ordinary stage again.

  **An engagement's home view is its archetype's** (`engagementHomeHref`, `@projective/types/projects`,
  Decision #409): a pipeline opens on `/projects/[project-slug]/board`, a one-off on `/timeline` (on
  `/details` while its draft setup is incomplete), a session on `/calendar`, and a Task on its root.
  The archetype is read from `format` · `structure_variation` (`engagementArchetype`), never from
  whether the row came from a service blueprint. Add to Projects instantiates pipelines only
  (`marketplace.instantiate_service_blueprint` refuses any other delivery model), so the draft's
  `boardHref` — the listing's Open project — is always the Board; a session or one-off listing goes
  through `/checkout` instead.

  **The second segment is polymorphic, and a stage is the exception that earns it.** A stage is
  addressed by its own immutable `stg-…` slug (`projects.project_stages.slug`, Decision #88), never by
  the id of the room it opens: that room is a `comms.project_channels` uuid, provisioned LAZILY on
  first open, so a link built from it could not be minted before somebody had already been there and
  said nothing about what it addressed once it was. Every other kind still carries its own channel id.
  The two are told apart by SHAPE alone — `isSlug(ref, "stage")` — which costs no query and cannot be
  fooled, because a stage slug is not a legal uuid and a uuid is not a legal slug. Resolution runs
  through the one SSOT helper `findStageChannel` (`@projective/types/projects`), and it matches the
  slug and **nothing else**: a stage's own row id and its room id are internal keys that never appear
  in a path, and accepting them would let an address resolve in the fixtures — where those strings
  coincide — and 404 in production, where they do not.

  The channel view itself is a **nested-route tab set** under `[projectSlug]/[channelId]/`: the pinned
  `ChannelHeader` (`apps/web/features/projects/islands/ChannelHeader.island.tsx`, resolved per route
  by `channelHeaderFor` and mounted by the `(dashboard)` layout into the **middle-nav frame's header
  band** — `MiddleNav`'s `header` slot, flush against the lane) hosts contextual view tabs that each
  map to a segment — `chat` (also the index), `files`, `submissions`, `tasks`, `timeline`, `members`
  and `details`. WHICH of them a room shows is one matrix, `CHANNEL_TAB_MATRIX` in
  `core/channel-view.ts`, keyed by project type and room (Decision #134): a **Task's** and a
  **session's** Discussion show Chat alone; a **one-off's** and a **pipeline's** Discussion show Chat ·
  Files · Members · Details (Details opens the engagement's own configuration — `discussion/details`
  answers `303` to `/projects/[project-slug]/details` for review authority and to the Overview for
  anyone else, Decisions #144 / #163); a **one-off** stage shows Chat · Files · Submissions ·
  Members · Details; a **pipeline** stage adds Tasks · Timeline after Submissions. Team rooms and DMs
  show Chat · Files · Members. On a stage, Submissions/Tasks/Timeline need a reviewer or an assigned
  freelancer and Details needs review authority (`ProjectDetail.viewerCanConfigure`, or a platform
  admin). **A Task has neither
  `timeline` nor `calendar`** (`isTaskProject` — one stage, one ticket, nothing to draw on a time
  axis): both tabs are absent, and all four routes answer `303` from `define.handlers` through the
  one guard `taskAbsentViewRedirect` (`features/projects/core/task-view-guard.ts`) — to the project
  for a project-level view, to the room for a channel-level one — so a tab and the route behind it
  cannot disagree. A Task's single conversation is its stage's room, reached at
  `/projects/[project-slug]/discussion` from the lane's top-tier **Discussion** link rather than
  from a channel tree (Decisions #121 / #133).
  Active-tab state is driven
  purely by the URL segment (`activeTabOf` in `core/channel-view.ts`), so deep-links and refreshes
  land on the right view. The former `/messages/[chatId]?project=…&scope=…` in-project addressing
  **and its "This project ⁄ Full history" scope switch are retired** (Decision #22) — the
  entry-point URL alone carries the project context now.

- **Submissions are a wildcard tree route** (root `CLAUDE.md` §8 **Decision #33**). Unlike the other
  single-segment tabs, `submissions` is a catch-all `[...path]` route in BOTH scopes — channel
  (`projects/[projectSlug]/[channelId]/submissions/[...path].tsx`) and project
  (`projects/[projectSlug]/submissions/[...path].tsx`, a static segment that precedes `[channelId]`,
  so it never shadows a real channel). The trailing `path` is the deliverable-tree node (stage →
  submitter → unit) the interactive breadcrumbs + navigation tree address, so any node
  is a deep-linkable URL and the bare `…/submissions` matches with zero trailing segments (the
  `help/[...path].tsx` precedent).

- **A submission's address is its stage, its submitter's handle and its number** (Decision #338,
  ruling P7; audit D14; Decision #604): `/projects/:projectSlug/submissions/:stg-…/:handle/:number`
  in project scope, `/projects/:projectSlug/:channelId/submissions/:handle/:number` in a stage room
  (the room is the stage). The stage segment is its `stg-…` slug, the submitter's is their
  `@handle` (`org.users_public.username`), and the unit's is its per-stage
  `stage_submissions.number`, assigned at INSERT and kept when a draft is sent; a stage or a
  submitter alone is a node too (`…/submissions/:stg-…`). Where one provider works a stage the tree
  has no submitter level, so a unit sits directly under the stage (`…/:stg-…/:number`). Both routes
  read the trailing segments with ONE parser (`submissionAddressOf`, `core/submissions-ssr.ts`,
  decoding each segment once) and validate them with `SubmissionListParamsSchema` at the trust
  boundary. A uuid segment is a **404** (#88), and so is a segment that names nothing: the read
  resolves the path whole or answers `null` (`resolveSubmissionPath`), and the route's handler
  throws the 404 (#61), never a shorter path. `GET /api/projects/submissions` parses with the same
  schema (400 on a malformed query, the service's 404 on an address that names nothing). The
  review doors take the submission's row id in their bodies (`SubmissionUnit.id`), never a
  segment. A Session's tree is the view-absent `303` above. `activeTabOf` reads only the first segment after the channel
  base, so the header's Submissions tab stays active on deep paths. The footer View Control Rig +
  far-right **Review Submission** trigger is resolved by `submissionsFooterFor` (composed after
  `channelFooterFor` / `filesFooterFor` in the `(dashboard)` layout's single footer slot).

- **A roster's Leave opens on the members page** (Decision #787). `/teams/:teamHandle/members?leave=1`
  and its `/businesses` twin open the leave confirmation on arrival and strip the flag with
  `replaceState`: it is an instruction, so a reload or Back never asks again. The page decides whether
  the reader may leave; the flag grants nothing.
- **The Members tab's sections are a query parameter** (Decision #136). `…/members` is the roster;
  `?view=requests` and `?view=invitations` select the open applications and the sent invitations, on
  the project (`/projects/[projectSlug]/members`) and stage (`…/[channelId]/members`) routes alike.
  The section is resolved **server-side** against what the viewer may see
  (`resolveMemberSection(view, memberSectionsFor(page))` in `features/projects/core/member-sections.ts`,
  called by `MembersView`), so a management section opened by someone who cannot manage lands on
  Members; a tab switch rewrites the address in place (`replaceState`, every other parameter kept)
  rather than navigating. `/messages/[conversationId]/members` offers the roster alone. The footer's
  zoom rig + far-right **Invite** trigger is resolved by `membersFooterFor` (after
  `submissionsFooterFor`) and, on the conversation route, by `conversationFooterFor`. On a stage's
  route (`…/[channelId]/members`) the roster lists only the stage's assignees and its oversight
  roles — an unassigned participant stays on the project's roster alone (Decision #145).

- **The asset hub `/files` is a wildcard tree route too**, and for the same reason: a folder must be
  a URL. `files/index.tsx` **re-exports** `files/[...path].tsx` rather than duplicating it, so
  `/files` and `/files/Brand/Logos` cannot drift in how they resolve. `AssetListPage.readOnly` is a
  fact about the LOCATION (a mounted project channel or a connected drive is browsable in place but
  managed where it lives), distinct from the per-asset `AssetItem.canManage` — the hub withholds the
  write affordances on a read-only location rather than offering them and refusing each attempt. Its
  lane, header band, footer rig and inspector panel are resolved by `filesLaneFor` / `filesHeaderFor` /
  `filesFooterFor` / `filesPanelFor`.
- **Two mounted families share that wildcard (Decision #394).** `/files/drives/{connectionId}` opens a
  connected drive and each further segment is one provider folder id (`driveAddressOf`:
  `packages/types/files/folders.ts`; a connection is a uuid, so a library folder called `drives` keeps
  its own address). `/files/mnt-{projectSlug}` opens an engagement's files, and each further segment is
  a node of its submissions tree. Both read through the domain that owns them and answer read-only. The
  crumb bar's Back and Forward walk this visit's history and never leave `/files`.
- **What an account bought is `/files?source=purchases` (Decision #488).** A page state of the `/files`
  route, not a folder and not an `AssetSource` member (`AssetSource` names where a library file's
  bytes live, `files.file_source`; a purchase is not a storage provider). The handler reads the
  acting account's entitlements server-side (`DeliveryBackendService.purchases`, newest first) and
  renders `PurchasesView` in the library body's box, under the same lane, whose **Purchases** row
  (and the header band's Browse menu below 768px) is the entry. `&entitlement=ent-…` stands the page
  on one purchase (the confirmation's "Open in Purchases" for a bundle); an unrecognised value is
  dropped. `&review=ent-…` opens the review dialog on that purchase (Decision #487, RV1's product
  arm): the product it bought, read by `reviews.get_reviewables` with the entitlement's slug. A
  person's own purchase that is active and delivered at least once links it
  (`purchaseReviewHref`, `@projective/types/catalogue`), and so do its line in `/checkout/orders`
  and a review list's **Edit review** on a product review; closing the dialog drops the parameter
  (`replaceState`), and a value that is not a purchase the viewer reviews for opens nothing. The library-only chrome stands down there: the band keeps only Browse, and no footer rig
  or inspector mounts. Each file's Download is `/api/downloads/[entitlement]/[fileId]`.
- **What other people shared with the viewer is `/files?source=shared` (Decision #570).** Shared with
  me, a page state of the `/files` route like the purchases view (`isSharedView`; the href is
  `sharedWithMeHref()`, `@projective/types/files`). The handler reads
  `FilesBackendService.sharedWithMe` (`files.list_shared_with_me`) server-side and renders
  `SharedWithMe` in the library body's box; it is the lane's Shared tab (Decision #785; the header
  band's Browse menu below 768px). The same chrome stands down as on purchases. Each row opens the
  file at `/inspect/{fileId}`, which answers for whoever may read it.
- **A console drive's mounts are `?path=` states, not routes (Decision #723).** On
  `/teams/:h/files` and `/businesses/:h/files`, `?path=mnt-projects` is Project files (one folder per
  project the entity delivers or commissions), `?path=mnt-projects/mnt-<prj-slug>` one project's
  files read in place, and `?path=mnt-shared` Shared with {entity}. `entityMountOf`
  (`@projective/types/files`) claims exactly those heads; anything deeper or unknown under them is the
  same 404 as a missing folder, and every other `?path=` stays the library's (a library folder named
  exactly `mnt-projects` or `mnt-shared` is shadowed). The `[module]` handler reads them through the
  same `listWorkspace` call as a folder, so the trail, Back / Forward and the facet parameters behave
  as they do in the library; the listing is read-only. A project's own address stays
  `/projects/:slug/files`.
- **A filtered file view is a URL (Decision #363).** The facet filters ride in the query under the
  list API's own names, each a comma list: `?categories=` (`FileCategory`), `?sources=`
  (`AssetSource`), `?visibility=` (`AssetVisibility`) — e.g. `/files/Brand?categories=Image,Video`,
  or beside `?path=` on `/teams/:h/files` and `/businesses/:h/files`. The server reads them for the
  first page (`facetsOfSearch`, `features/files/core/asset-model.ts`), so a shared link paints
  filtered; the body seeds the controls from them on mount and on Back/Forward, and writes them back
  with `replaceState` on every change (a filter is not a place, so it adds no history entry). An
  unrecognised value is dropped, never an error. Folder navigation keeps them; search text (`query`),
  sort and selection are not in the URL.

- **A share link is a capability URL, and `/share/[slug]` is the ONLY route that resolves one.** It
  lives in `(public)`, not `(dashboard)`: the recipient has no account, and a resolver behind a
  sign-in wall resolves nothing. Nothing in the handler reads the session, so a signed-in visitor
  and an anonymous one are treated identically — holding the opaque, server-minted slug is the
  entire test.

  **Every failure is one answer.** `resolveShare` collapses `not_found` · `expired` · `revoked` ·
  `exhausted` · a service failure into a single outcome at the SSR boundary, and the route renders
  the same body with the same words at the same **404** for all of them. A distinguishable failure
  confirms that a slug was real, which is the one bit an enumeration attack is probing for. The
  response carries `X-Robots-Tag: noindex, nofollow` (a share URL gets pasted somewhere public
  eventually) and `Referrer-Policy: no-referrer` (the slug is IN the path, so any `Referer` this
  page emits hands the credential to a third party) — and because of that second header the global
  `routes/_middleware.ts` **defaults** `referrer-policy` rather than setting it, so a route may
  harden it and nothing can silently lower it.

  The optional `?u=` is a **verification hint, not a credential**: an opaque, server-minted
  per-recipient reference used to attribute a download to the copy of the link that was actually
  opened. The slug alone resolves; a missing, stale or fabricated `u` changes nothing about whether
  the file is served. It is never a handle, a user id or an email — a share URL is forwarded and
  pasted into public places, and personal data must not travel in a query string.

- **The checkout is four routes, not four modes of one route.** Each step is its own file under
  `(dashboard)/checkout/`, which is what makes the browser's own Back button work through the flow
  and makes every step a link a buyer can be sent. It is also why the stepper is a row of real
  anchors rather than a controlled widget: the URL is already the state, and a second copy of it in
  a signal is a second thing that can be wrong. Builders: `checkoutStepHref()` / `basketHref()` /
  `checkoutHref()` in `apps/web/features/checkout/core/basket-model.ts` — never a hand-written path.
  The trail rides the middle-nav header band on steps 1 and 4 (`basketHeaderFor`); on the two focus
  steps it is server-rendered into the shell top bar's centre from the URL alone (`checkoutTrailFor`,
  `features/checkout/core/checkout-trail-slot.tsx`, Decision #431), and those steps register no band.

  | Step | File | URL | Chrome (Part D.6) |
  | :-- | :-- | :-- | :-- |
  | 1 | `(dashboard)/checkout/index.tsx` | `/checkout` | `full` — basket + the list explorer in the lane |
  | 2 | `(dashboard)/checkout/details.tsx` | `/checkout/details` | **`focus`** — the step trail in the top bar, no bands |
  | 3 | `(dashboard)/checkout/payment.tsx` | `/checkout/payment` | **`focus`** — the step trail in the top bar, no bands |
  | 4 | `(dashboard)/checkout/confirmation.tsx` | `/checkout/confirmation` | `full` — restored, its job is to send the buyer onward |
  | — | `(dashboard)/checkout/orders.tsx` | `/checkout/orders` | `full` — the confirmation step's chrome; not a step |

  **`/checkout/orders` is every past order (MARKETPLACE CK3, Decision #517).** The acting account's
  order history, newest first, 20 to a page, following the basket's owner switch: `?owner=` scopes it
  exactly as it scopes the basket (a person's own orders, or a team's or business's to a member who may
  see its finances), and is kept in every link as below. It pages by **keyset, never by offset**:
  `?after=` lists the page placed before a boundary, `?before=` the page placed after one. The
  boundary is an opaque token the server mints and alone reads (`order-history.ts`: the order's
  `placed_at`, verbatim, and its id); a token it did not mint reads as the newest page, so a mangled
  link lands somewhere true. Both are one-shot and never carried. Each row opens its receipt,
  `/checkout/confirmation?order=&owner=`, and each line links to its home: a download to the purchases
  view on its purchase (`purchasesHref(ent-…)`), and a delivered one also to its review there
  (`purchaseReviewHref(ent-…)`, the `&review=` state above), a session, block or seat to its session workspace
  (`/projects/prj-…`), an engagement to its project or stage. It is **not a fifth step**:
  `checkoutStepOf` answers `confirmation` for it, so it runs in that step's full chrome, lane and band,
  and the trail gains no entry. It lives under `/checkout` because a new top-level segment needs a
  reserved handle (`org.fn_is_reserved_handle` + `RESERVED_HANDLES`); the confirmation's _Your recent
  orders_ section links to it (_All orders_). `?order=` carries the order's **raw uuid**, which no
  prefixed slug yet replaces (no `fn_slug_guard('ord')`): a Decision #88 gap, PRODUCTION_READINESS
  PRD-J6.

  **`/basket` is retired to a `302`, and the file is kept.** `(dashboard)/basket/index.tsx`
  redirects to `/checkout` **preserving the query string** — `?basket=` and `?owner=` are
  load-bearing, and dropping them lands an entity buyer on their personal basket. It is not deleted
  (root `CLAUDE.md` §5 — nothing is hard-deleted) because the URL is reachable from the
  globally-mounted basket drawer and from persisted client state, so a 404 there is a dead end
  reachable from the header. It is a **302, not a 308**: a permanent redirect is cached by the
  browser indefinitely with no server-side way to invalidate it, and the flow's first step is still
  _called_ "Basket", so the route may legitimately return. `isCheckoutPath()` keeps matching
  `/basket`, so the slot resolvers still claim it during the redirect hop.

  **Query params, all optional.** `?basket=` selects a named basket (a list is a named
  `finance.baskets` row, not a separate table); `?owner=` selects the acting principal's scope
  (`personal` · `team:{id}` · `business:{id}` · `enterprise:{id}`); `?order=` names the order the
  confirmation resolves (absent → the account's most recent); `?project_id=` / `?service_id=` narrow
  the flow to one engagement, and `?ticket_id=` (a `tkt-…` slug, Decision #430) to one ticket's stage
  lines — Buy now's scope on a ticket and its "Review on the full checkout" link; `?edit=1` on Details
  forces the form open; `?display=` names the
  display currency the basket, checkout and cards reads price in (`contextFrom` in `basket-model.ts`
  passes it to `/api/basket|checkout|cards`; `POST /api/basket/promo` counts every attempt that names a code per account and per client address, and past 10 / 20 in 10 minutes answers 429 with `Retry-After`, so codes cannot be enumerated (audits/finance.md CO22, CK2); FDD N27). Dev Context Switcher axes travel as separate
  validated `sim*` params (`simOwnerScope` · `simProviders` · `simWalletCover` · `simCards` ·
  `simDetails` · `simBilling` · `simInvoicing` · `simSpendLimit` · `simFulfilment` ·
  `simConferencing`) and are ignored on the live path. Two axes act on the live path and so are never
  `sim*` params: `checkoutPayment` and `fxCheckout` (Decision #436) travel as the `pj.dev.checkout-payment`
  and `pj.dev.fx-checkout` cookies, honoured in development only, so the session read, the charge and
  `create` all see the same answer. Details' redirect keeps the whole query
  string. Every other link between the steps rebuilds `?basket=`, `?owner=` and the narrowing
  (`?project_id=` · `?service_id=` · `?ticket_id=`) and carries `?display=`, `?pay_in=` and the `sim*`
  axes (`carriedParams` + `withCarry` in `basket-model.ts`, Decision #433). That covers Payment's backward
  `302`, the step trail, _Change Details_ and the save on Details, and closes FDD X23 / N26. One-shot
  params (`?edit=`, `?order=`, `?pay=`, `?attempt=`, `redirect_status`) are never carried.

  **`?pay_in=` is the currency the buyer pays in (Decision #435).** Absent, Payment charges the buyer's
  billing currency through a locked conversion quote whenever the order is priced in another and the
  quote door prices it. `?pay_in=<order currency>` pays the listing's own currency instead. The rail's
  _Pay in {currency} instead_ link (`PayInChoice`, hrefs from `payInHrefs()`) is the only control,
  and it navigates, so the server re-prices. Only the order's currency is ever written. Payment
  answers `302` to the canonical address (`payInRedirect()`) for a lower-case code, the billing
  currency, a currency the order cannot be paid in, or a choice with no conversion on offer. The
  island's re-reads send it as `pay_in`, so a re-read quotes the same way. A shown quote is re-read
  4 minutes before it runs out, and a payment on a quote that has run out is refused `quote_expired`,
  re-read and confirmed again.

  **A backward link to Details appends `?edit=1` (Decision #433).** The trail's completed Details
  step and _Change Details_ on Payment are built by `detailsEditHref()`, so a buyer whose details
  are complete reaches the form instead of being auto-skipped straight back to Payment. Payment's own
  `302` to Details does not append it, because that bounce means the details are incomplete and the
  form will show anyway. Saving on `/checkout/details?edit=1` returns to `/checkout/payment` with the
  carry and without `edit=1`.

  **Who sets `?owner=` / `?basket=`, and where the choice lives (Decision #70(k)).** The basket
  switcher — in the header basket drawer, and in the checkout header band below `--bp-md` where the
  list lane is not rendered — lists every owner the buyer can buy for (`GET /api/basket/owners`). On
  the checkout routes a switch **navigates** to `basketHref(basket, owner)`, so the selection is the
  URL. Everywhere else it is a **per-viewer preference** (`LocalKeys.BASKET_OWNER` + `BASKET_LAST`),
  dropped when the shell's acting context changes or when the remembered owner is no longer one the
  buyer can buy for. `?owner=personal` is kept in links and API calls rather than omitted: an absent
  owner means the acting context's default, which is a team or business whenever the shell acts as
  one. The drawer's **Proceed to Checkout** opens step 1 (`/checkout?basket=&owner=`) and its **View
  all baskets** opens `/checkout?owner=`; only Buy Now's `checkoutHref()` goes straight to
  `/checkout/payment`, because a single purchase has no basket to review.

  **Two redirects govern the Details step, and one predicate governs both.** Details **auto-skips**
  to `/checkout/payment` when `canSkipDetails(session)` holds and `?edit=1` is absent; Payment
  **bounces back** to `/checkout/details` when `buyerDetailsComplete(session.buyer)` does not — a
  buyer who deep links past the form must be sent back, not shown a Pay button the server will
  refuse. Because both directions delegate to the same predicate
  (`@projective/types/finance/checkout`), they cannot disagree and produce a redirect loop.
  `?edit=1` is mandatory rather than polish: without it a buyer whose details are complete can never
  reach the form again, since every route into it redirects away.

  ⚠ **Both redirects are returned from `define.handlers`, never from `define.page`.** A `Response`
  returned from a page component is **dead code** — it is a render function, not a handler; the page
  renders anyway and nothing errors. Root `CLAUDE.md` §8 Decision #61 records a whole surface lost
  to exactly this.
