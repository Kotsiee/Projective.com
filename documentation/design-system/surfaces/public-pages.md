# Public pages

Pricing, the footer, help, articles, contact, legal, about, changelog and the feedback board.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## Off-system app components — deliberately not on this roster

`LandingShell`, the `DemoStage` (with `DemoStageHeader` / `DemoStageView`, its `DemoHost` island and
the lazily loaded demos — `BoardDemo` with `BoardPicture` / `BoardTicket`, `PaymentsDemo` with
`PaymentsPicture`, `BookingDemo` with `BookingPicture`, `TeamPayDemo` with `TeamPayPicture`), the
`LazyChatHost` island, `PaymentProtection`, `Pricing` (with `PricingSection` /
`PricingCalculatorView` and its `PricingCalculator` island), `Faq`, `FinalCta` (with `HeroCtas`),
and L5's `/features` — the one landing page since Decision #349 retired `/`'s (`LandingBackground` /
`BackgroundFallback`, `LandingHero`, `HeroTheatre`, `MoneyFlowStage`, `LandingPageView`,
`WhyDifferent`, `WaysToWork`, `LiveNumbers` and `ForTeams` are deleted, and the `HeroSearch` island
with `HeroSearchForm` and `CategorySheet` since Decision #358) — `FeaturesPage` (the page
controller) over `FeaturesPageView`, `FeatureIndex` (with `ChapterNav`, `FeatureChapterSection`,
`FeatureRow` / `ComingSoonRow` and `ChapterStill`) and the `FeatureDemoDialog` island, which shares
the demos' loader (`components/demos/demo-modules.ts`) and `useReducedMotion` with the stage's
`DemoHost` — live in `apps/web/features/landing/**` under the #280 exemption, outside
`@projective/ui`; Part E, "Off-system surfaces", documents them, and gate 5 is answered there
(Decisions #286 (B), #287, #288, #301). The retired marketing landing components (`Hero`,
`HowItWorks`, the landing-only cards…) were app components too and were never roster entries.

## The `/pricing` composites

_feature components, SBP S6, Decisions #619, #674._

`PlaneSwitcher`
(`features/pricing/islands/`) is the page's header band (`pricingHeaderFor`): the audience
`TabMenu` (Individual · Team / Agency · Business / Enterprise, tablist mode, one `aria-controls`
panel) and, while the plane has an annual price, the cycle `SelectButton` (links before
hydration), whose Annual segment names the plane's saving from the plans' own prices, rounded down
("Annual · save 36%", "save up to N%" when plans differ). It holds no figure and no purchase
control, and it acts on the server-rendered page by writing `data-plane` / `data-cycle` on its
root (§3.11), and `data-currency` when the display currency store changes. `PricingHero`
(`components/`) opens the page: the one `<h1>` ("More room to grow. The same fees on every
plan."), the lede and the return notice, in a **contained** region — `--radius-container-lg`,
`overflow: hidden`, a solid `--surface-1` ground under an opaque radial brand wash, a
stroke-weight top edge in a `--tint-heavy` brand mix, and the khatam weave (`hero-weave.ts`) masked
into the top-right corner. `PlanColumn` (`components/`) is one plan, unboxed (§B.9), its five
rows a subgrid of the plane's list so they line up across it: the name in the section-header
register (a "Recommended" eyebrow in `--primary-ink` above the emphasised plan's), the price in the
display register through `MoneyView hideOrigin` at `--fw-medium` (both cycles in one grid cell),
a "Billed at £12.99 GBP" meta line under a converted estimate (an exact `MoneyView`, the code
named once, so en-AU reads "Billed at GBP 12.99"; hidden by
`.pricing[data-currency="GBP"]`), the annual saving, the seat price, at most one commit, then up to
three headline figures (`--text-xl` `--fw-semibold` tabular, `--primary-ink` on a paid tier, the
free plan's figure beside it) over a hairline, and the perks as a check-list (`Icon` `check`), read
as "Everything in Free, plus" when true. The held plan reads "Your plan" as text. The emphasised
plan is the one contained column: `--radius-container-lg`, `overflow: hidden`, a linear brand
wash into `--surface-1` and a `calc(var(--icon-stroke) * 1px)` `--primary` edge. Both washes start
at the page's `--pricing-wash`: `--tint-soft` in light, where `--primary-ink` must still clear 4.5:1
over it (4.61:1; the 12% `--primary-tint` measured 4.36:1 under the eyebrow), `--primary-tint` in dark.
**Decision #674 AMENDS, for these two regions only**, §B.9 (static content unboxed) and the "full
borders only on interactive elements" gate, after #669's contained banners: every stop is an opaque
mix of theme tokens, and high contrast (both channels) and forced colours drop the washes and the
weave and keep the solid ground. `PricingPrinciples` (`components/`) is the "What no plan buys"
trust band between the plans and the comparison: one solid `--surface-1` region, four unboxed
promises (an `Icon`, a heading, one sentence) in four columns from a desktop-wide page and two from
a tablet-wide one, and the product-commission line (the same rate whatever the plan or the Standing,
Decision #764) with its help link. `PlanMatrix` (`components/`, with the
`PlanMatrixTable` island) is the comparison: the `DataTable` from `--bp-md` with no sort, filter or
resize controls, and one `<details>` per plan below it. `PlanCommit` (`islands/`, SBP S4) is a
column's one live commit: **Choose …** (the tier-1 accent pill on the emphasised plan, Decision
#619 (a); tier-4 `neutral` outlined elsewhere) opens Stripe Billing Checkout, **Change plan** and **Manage plan** (`neutral` outlined)
the customer portal; it shows `loading` while it runs and a refusal's sentence beneath it
(`--danger`, `role="alert"`). A guest's **Choose …** is a `Button` link to sign in, in the same two tiers. Back from
Stripe, one `InlineNotice` under the lede says what happened. Feature components, not
`@projective/ui` roster entries, until a second surface needs them.

## The document page and the SEO head

_`features/marketing/components/`, PUBLIC_ROUTES P0, Decision #273._

`DocumentPage` is a whole editorial document in one component — reading progress, `DocumentHeader`,
the "On this page" table of contents and the body, every heading anchored once — that the legal,
help, changelog and article readers render; `DocumentPageView` is the same composite with its islands
injected (`STATIC_DOCUMENT_ISLANDS` in a render test). Neither renders a `<main>` (the shell's) or any
SEO: a route sets `applyPageMeta(...)`, which `_app` writes into `<head>` through **`PageMetaTags`**
(the one canonical link, alternates, robots, Open Graph, the Twitter card), and renders
**`JsonLd`** beside the page (a server `<script type="application/ld+json">` plus the
`SchemaInjector` island's live copy). No visual surface of their own.

## `PublicFooter` + `FooterLinkGroups`

_`features/marketing/`, Decisions #13 / #279 / #352._

The public footer: one row of five lanes on one solid tonal step off the canvas (`--surface-1` under
a single `--hairline` at its top edge; no other rule, box or overlay). Lane 1 is the brand — the 7:2
lockup (Decision #668), tagline, copyright (the year rendered per request) and, under it,
`FooterPreferences` (Decision #674): one `role="group"` of two `size="sm"` controls on `--surface-2`
panels — a `Select` of languages (English (UK), the default, and English (US); a reader's own
non-English locale is kept in the list) and a `CurrencySelect` of the display currencies. A currency
applies at once to every figure on the page (the display currency store and `CurrencyBridge`'s
sweep) and is kept in `pj.currency`, and on the account when signed in; a language writes
`pj.locale` (and the account) and reloads, because dates and numbers are drawn on the server. Lanes
2–4 are the three quick-link stacks, `FooterLinkGroups`' `<details>` (open columns from `--bp-md`,
accordions below it): **For talent & teams** (Find projects · Become a partner · Showcase your
services · Sell your products · Start a team), **For clients** (Hire ready-made teams · Browse
services · Post a project · Safe & easy payments · Features · Pricing → `/features#pricing`) and
**Company & legal** (About · Articles · Help centre · Contact · Terms, Privacy, Cookie Policy and
the escrow terms, titled from the legal library · All legal documents). Lane 5 is the newsletter
capture with the social row under it. The capture (`NewsletterForm`) is one pill command field —
44px, `--surface-2` (the `--lp-field` hook), `--hairline-strong-color` border, `--radius-full` —
with a 36px `--primary` circular submit that presses at `--btn-press-scale-icon`; its focus is the
form-control family's `--fld-focus-bd` border and `--fld-focus-glow` (the one indicator `global.css`
keeps), and its outcome — a retry warning in `--danger` or the success line — is one always-rendered
`role="status"` line at a reserved two-line height, so nothing moves when it speaks. Its Turnstile
check (action `newsletter`, #480) arms on the first focus inside the form and stays concealed, out
of layout; only when Cloudflare asks for a click does its frame open between the field and the
status line. The social row is five 32px `--radius-full` targets with 18px brand marks
(`brand-marks.tsx`: X · LinkedIn · YouTube · Instagram · TikTok), `--text-secondary` at rest,
`--on-surface` on a `--surface-2` lift on hover, each `target="_blank" rel="noopener noreferrer"`
with a "Follow Projective on …" name. Below 900px the lanes stack in one column and the field holds
a 26rem measure. An action's label leads to where it is taken (Showcase / Sell → the seller
console's create flow, Post a project → `/projects?create=1`, Start a team → `/teams/create`), never
to a browse page or to `/join`. Every destination is `core/footer-links.ts`, whose test resolves
each href against the route tree, the help content and the legal slugs. There is no status line
(nothing measures the platform's health). It is always a sibling of `<main>` on a guest page, so it
is the page's `contentinfo` landmark (`GuestShell`, Part D). Token-only, strict BEM (`lp-footer*`,
`styles/footer.css`).

## The help centre

_`features/help/`, P2 — `/help`, `/help/:category`, `/help/:category/:article`._

`HelpSearch` (island) is the omnibar: a real `<form role="search" method="get" action="/help">` bar
(`.hc-omni`, `hero` on the hub · `compact` in the top bar of a category or an article) — one
hairline contour on a solid `--surface-1`, stepping to `--hairline-strong` on hover and focus, a `/`
`Kbd` hint (hidden on touch, and `aria-hidden`: the field carries `aria-keyshortcuts="/"` and
`aria-haspopup="dialog"`, since it opens one) and a ghost icon-only submit with `aria-label` +
`Tooltip`; the compact field keeps the 16px mobile floor on a touch phone (field.css). Typing,
clicking the field, Enter or `/` anywhere on the page (`isFocusSearchShortcut`, never from a field
or behind a modal) opens a `Dialog` (`.hc-palette`; `position="top"`, so a bottom sheet below
`--bp-md`; `--overlay-w-lg` × a FIXED `--overlay-h-md`, so results scroll inside it and typing never
moves the panel — the scroller is the listbox itself (`.hc-palette__list`, the body a column it
shrinks into), so the region that scrolls is the combobox's own popup, reached row by row with ↑ /
↓, and the status line stays put above it (Decision #279); enter `--dur-medium` on
`--ease-emphasized`, exit `--dur-fast` on `--ease-exit`, `transform: none` under both reduced-motion
channels). Its header is the combobox (`aria-activedescendant`, `aria-expanded`, `aria-controls`)
and a ghost **Close**; its body one `listbox` of `group`s per category, each hit a `HelpHit` option
(title + a two-line snippet, the active row a solid `--surface-2`, a matched word `<mark>` in
`--fw-semibold` with a 2px `--primary` underline — no fill, so it reads on every ground and
overlay); ↑ / ↓ / Home / End wrap, Enter opens, Escape closes; an empty field lists the last eight
searches (`localStorage`, try/catch, a ghost **Clear** above the listbox — a listbox holds options
only) else the common questions; a polite status line counts the results, or says the search failed
— the body then holds only a tier-4 `neutral` outlined **Try again** (no listbox, so the combobox is
collapsed); the footer lists the keys (hidden on touch). The overlay is addressable — `?q=` written
with `replaceState` while open, opened by a page requested with it, removed on close — and without
JavaScript the hub renders the same `HelpHit`s as a server list (kept under the overlay that opens
on its query, removed when it closes, so waking up never shifts the page). `HelpfulnessPrompt`
(island) is "Was this helpful?": plain text and two tier-4 `neutral` outlined buttons; **No** opens
an optional 280-character `Textarea` with a characters-left count, a ghost **Skip** and a tier-3
**Send** last (§B.8.6); while an answer is on its way the form that sent it stays mounted, its
controls `aria-disabled` (never `disabled`, which drops focus) and the pressed one `aria-busy`; a
note that fails keeps its text and shows the error in its own form; an answer becomes one quiet
thank-you line in a polite live region — no toast — and focus moves to the block's heading; without
JavaScript it is a form whose post returns a 303 to the block. `HelpStillStuck` is the hub and
category pages' closing band: a solid `--surface-1` region holding controls, tier-3 **Contact
support** last and, signed in, tier-4 **How disputes work** (it opens the article; it becomes
**Raise a dispute** when a member dispute route exists, Decision #275 (a)). The hub's "Start here by
role" is four text lists under `--text-xs` caps labels (never cards), one column, then 2 × 2, then
four across, stepped on the `hc` frame container; its Topics are link rows on `--bg` with a
`--surface-1` hover, one `--icon-md` glyph, a `--surface-2` article-count pill (a count, §B.11.3)
and one hairline between rows; its FAQ native `<details>`. A category is a list of heading links
with their summaries and a Meta read time; an article is P0's `DocumentPage` under a `Breadcrumb`
trail and the compact search (a bar on the document frame's geometry — the reading column, plus the
TOC rail and its gap from 1024px of frame — so it lines up with the article), followed by the
helpfulness block, related articles and a previous / next pager. Section headings sit at the reading
family's h2 (`--text-xl`, `--fw-medium`). The three pages are `HelpHubPage`, `HelpCategoryPage` and
`HelpArticlePage` (`features/help/{hub,category,article}/components/`), each server-rendered around
the two islands. Styles `features/help/styles/help.css` (`hc-*`), carried by both islands — with the
Breadcrumb's sheet, which has no island of its own.

## Articles

**Articles — `ArticleTile` · `ArticleTopicFilter` · `ArticlePagination` · `ArticleByline` · `ArticleCta` · `ArticleMeta` · `ArticleMediaFade` (`features/articles/`, Decision #271).**
Projective's own articles on `/articles` and `/articles/[slug]`, composed by the two page views
`ArticlesIndexView` and `ArticleReaderView`. **`ArticleMeta`** is a tile's facts line (below). Every component is server-rendered;
the `ArticleMediaFade` island renders nothing and carries `articles.css` (block `artl-`; `art-` is the
member-article view's) plus the Button sheet onto every state of both routes, and fades lazy images in
at `--dur-medium` — only under no-preference motion in both channels, never the eagerly loaded lead or
cover, and nothing is hidden without JavaScript. **`ArticleTile`** is an interactive media card
(§B.9.5): solid `--surface-1`, `--card-radius-media`, resting `--elevation-low`, no border, the §A.3
card rhythm tokens, media at `--card-media-ratio` on a `--surface-2` ground with intrinsic
`width`/`height`; one stretched title link is its only control (hover raises `--elevation-medium` and
zooms the media by `--card-media-zoom`; a press compresses by `--btn-press-scale`; both reduced-motion
channels set `transform: none`; keyboard focus underlines the title in `--primary` — no ring). Variants
`lead` (beside its picture from 1024px of the `artl-index` container; stacked below, where its text
column would be ~280px), `feature`, `grid` and `compact` (the reader's related rows). A tile's cover
is decoration (`alt=""`) — the title link names the card; the reader's cover keeps its description.
Its eyebrow is the primary topic in the section register and its facts — byline · reading time ·
date — one Meta-register line with `aria-hidden` middots (§B.11.2), never chips; each middot closes
the fact before it, so a wrapped line never starts with a separator. **`ArticleTopicFilter`** is a control group of real links (`?topic=`, any-of, back to page 1):
pill chips with a full `--hairline-strong` border, the chosen ones `aria-current="true"` on a solid
`--surface-2` step with an `--on-surface` border and a check glyph, so the state never rides on hue;
counts in `tabular-nums`. **`ArticlePagination`** is Previous · "Page n of m" · Next as tier-4 neutral
outlined links that keep the filter; an unusable neighbour is omitted, not disabled. The reader is
P0's `DocumentPage` with the `ui-doc--article` frame: **`ArticleByline`** is the article's unboxed
`<address>` (picture, name — a link only when the author has a page — and role; the role's weight
is explicit, so the dyslexic overlay's bold `address` never makes it heavier than the name, and the
end-of-article `artl-byline--lg` sets the name at `--text-base`, never smaller than the bio under
it); **`ArticleCta`** is the article's one call to action, an `<aside>` on a solid `--surface-1`
step after ~60% of the body holding the region's only filled button (tier 3 brand primary; a guest
is sent to `/join`, a signed-in reader into the product), which re-asserts the Button's press
transition over the prose link rule and is not printed (`data-print="hide"`). The index frame (`artl-index`) is a named inline-size container — features
two-up from 768px, the grid two-up from 480px and three-up from 1024px — and static content on it
(the header, the summary, section labels, the empty state) is never boxed. The `ui-doc--article` variant also sets a
quotation as a pull quote in the display register (sans, `--text-xl`, `--fw-light` so it never reads
as a same-size section heading, on the prose's one `--hairline`). P0's `DocumentHeader` facts are
no longer flex containers, which had dropped the space between a date's prefix and the date; the
integrated rule is the help centre's (`.ui-doc-header__meta-item` is `display: inline-block` and
positioned for its hung separator).

## `ContactIntake` + `ContactRail` + `AttachmentDropzone`

_`features/contact/`, Decision #276._

The `/contact` page: a page header (eyebrow · display `<h1>` · lede at `--measure`), then a split
canvas — the intake column 3 : the rail 2 from 60rem of PAGE (a container query on `.ctc`, never the
viewport — 60rem of the guest shell's content box lands at about a `--bp-lg` viewport), stacked
below that with the rail moved under the form, never copied. **`ContactIntake`** (island, the
carrier of `contact.css` for the whole page) is the intent switcher — `SelectButton` with
descriptions and `hrefFor`, two segments a row on a narrow column and four from 40rem of column —
over one `<form method="post" action="/api/contact">` whose four intents are four `<fieldset>`s with
legends (**`IntentFieldsets`**; the support form's Topic select is the help centre's categories in
hub order, titled as the help centre titles them, then "Something else" — `contactSupportTopics`,
read by the page from `HelpBackendService`, Decision #279); on the split canvas they share ONE grid
cell, so the column is as tall as the tallest and switching moves nothing, while stacked (below
60rem) the inactive three leave the flow (absolute, clipped to the active one's box) so the rail
follows the active form's Send button with no reserved band — a resize the reader's own switch
causes, not layout shift. The inactive three are `disabled`, `inert` and `aria-hidden`, and the pair
cross-fades on `--dur-fast` (opacity, with a delayed `visibility` step on the way out; a cut under
both reduced-motion channels). Labels sit above fields through `FormControl`, hints are
`--text-secondary`, and an error is inline and `aria-describedby`; a signed-in reader's name and
address open pre-filled (editable); a submission is pre-checked against the shared Zod schema and
the first invalid field takes focus. A refusal of the whole request (a rate limit, the intake
unavailable, files still checking) is a danger `Message` directly above the active form's actions,
where the sender is looking, announcing itself (`role="alert"`) and not repeated to the live region;
only a no-JavaScript refusal, which the page opens on, sits at the top of the form. The outcome
replaces the form: `ContactReceiptPanel` (a plain `div` — the intake region already takes its
heading as its name) — a success mark, the heading in the display register (`--text-2xl` ·
`--fw-medium`, sentence case, the focus target) over two section-header eyebrows, the reference in
`--font-mono` with a Copy control that really copies (a success is said through the live region),
the intent's next steps, and Send another (neutral outlined) beside Browse the help centre (a
`link`-variant anchor; no fill competes once the request is in) — announced through the intake's
polite live region independently of any motion. Each form's submit is the column's one filled
primary; the sales form's Book a discovery call is `neutral` `outlined` (tier 4), sized to its label
and top-aligned with Send, and, while no Projective sales profile exists, `aria-disabled` with its
reason as visible text (gate 11). Routing notes (sign in to pick an engagement; a session's no-show
claim; responsible disclosure) are one glyph and one or two sentences, unboxed. The anonymous box is
a `Checkbox` (a real input, so a report can be anonymous without JavaScript — CSS hides the name and
email while it is ticked); hydrated, ticking it removes those fields and says so through the live
region. A `ToggleSwitch` would not do: its `role="switch"` button needs a script to turn.
**`AttachmentDropzone`** composes the package `FileUpload` (drag-and-drop plus click) with this
surface's rows: the bucket's limits printed above the zone, then per file its name, size and state
in the meta register — Uploading with a determinate `ProgressBar`, Checking the file (the pipeline's
`scanning`), Ready, or Not attached with the reason; rows are spaced by a gap, not boxed — and an
icon-only Remove with its file name in the label and a `Tooltip`. Remove works at every step but the
brief check: while a file uploads it cancels the PUT, and once the server knows the file it takes it
back there (row and bytes go); during the check it stays focusable, `aria-disabled`, with the reason
in its name and tooltip. The zone is named `Attach files (optional)` and described by the limits
line. A guest sees why attachments need an account instead. **`ContactRail`** (server component,
zero JavaScript) is the page's one tonal region — a solid `--surface-1` at `--radius-xl`, no border,
no shadow, nothing boxed inside it — with three groups separated by spacing and ONE hairline: who
you're contacting (the brand `Logo` and the entity facts as a `dl`, `XXXX-XXXX` in `--font-mono`
until supplied; the mark carries intrinsic `width`/`height` so it never paints rail-wide before its
CSS lands), when you'll hear back (one reply target per intent), and answers without waiting
(`/help`, `/legal`). No status line: no health endpoint exists to read one from.

## Legal

_`features/legal/`, Decision #270._

The public legal hub and documents compose the editorial layer above and add no `@projective/ui`
export. `LegalHubView` (`/legal`): the display title, a reading-face lead, the library's
`LegalDraftNotice`, then the documents in two groups (section-header labels) as a plain
hairline-free list — each row its title as a `--text-lg` / `--fw-medium` heading whose link is
stretched over the row, a one-line summary and ONE Meta-register facts line (version · effective ·
updated · Draft — each fact opens with its middot inside a clipping wrapper, so a line that wraps
never starts with a separator), a `--surface-1` tint on hover and on the link's `:focus-visible`,
**never cards or chips** — and a "Questions" side note beside the list from `--bp-lg` of its own
width. `LegalDocumentViewComponent` (`/legal/:slug`): `DocumentLayout` with `ui-doc--clauses`, the
"Legal documents" rail (every document as an `href` entry, the open one expanded into its numbered
clauses), each clause opening with its "Plain-English summary". `LegalDraftNotice`: the "Draft —
pending legal review" required disclosure (§B.11.3) — `role="note"` named by its title, one solid
`--warning`-tinted step, no border, printed. A dated fact (`Effective 17 October 2026`) is P0's
`DocumentDate` straight into the facts: both facts lines keep each fact's content in flow (the
frame's `.ui-doc-header__meta-item`, the hub's `inline-block` `lgl-facts__item`), so the prefix
keeps its space — the `LegalDate` wrapper that worked around the old inline-flex item is retired
(Decision #279). `LegalCompareBody` (`?compare=`): each changed, added or removed clause in full
with a 2px `--info` gutter bar and a "Changed in version X" Meta line that describes its diff group
(`aria-describedby`); `<ins>` / `<del>` words on a solid tint of `--success` / `--danger` over the
page AND an underline / strike, with visually hidden "Added:" / "Removed:" (a small gap before an
insertion only where it starts a new word); a table drawn as the document's own `ui-prose__table`
(caption, column and row headers), diffed cell by cell; a unit that did not change word by word in
its authored form, links kept; every run of unchanged clauses folded behind a native `<details>`
("Show n unchanged clauses" / "Hide …"; a fold still closed at print time is left off the paper).
The island `LegalVersionControls` (the meta rail, `data-print="hide"`): a `<form method="get">` of
two native `RadioGroup`s (Version · Compare with — the latter only versions older than the one
picked) with a tier-4 submit, so it works without JavaScript; Download PDF (a tier-4 `ui-button`
link — the Button's anchor form draws no underline) and Print (tier 4, offered once hydrated; it
opens every fold before printing). The hub's sheet rides the zero-UI `LegalStyleAnchor` island.
Below the frame's meta-rail width the controls render after the body, so each version's "What
changed" notice under the header also links "Compare with version X". Classes `lgl-*`, token-only
(`styles/legal.css`).

## The `/about` page

_`features/marketing/about/`, PUBLIC_ROUTES P4, Decision #277._

`AboutView` composes the page — its bands, in order — from three app-level pieces, on one editorial
column (`--measure-wide` display, `--measure` prose) of full-bleed bands in SOLID alternating tones
(`--bg` / `--surface-1`, each band publishing its ground as `--abt-ground`; the founders band is
drawn only once real founders exist — an empty `ABOUT_FOUNDERS` draws none, never stock portraits,
and the bands after it re-pair their tones so two of one tone never meet, Decision #279), no cards,
a named inline-size container (`abt`) answering every breakpoint. **`AboutMetrics`** — the live
metrics row: one unboxed tile per published figure (section-caps label · the figure at `--text-3xl`
/ `--fw-medium` / `tabular-nums`, an abbreviated money figure carrying its exact words for assistive
technology · one `--text-sm` meta sentence · `As of <time>` in `--font-mono` `--text-2xs`), one
column below 768px of frame (a block hairline between tiles) and two a row from it (an inline
hairline between the pair, rows separated by spacing alone), so a display money figure never breaks
mid-number; a figure below the threshold has NO tile and one sentence names what is withheld; a
failed read says so and shows none. Feature-local rather than `StatTile` because it needs the
timestamp slot and must render under `deno test` (`StatTile` imports its sheet). **`TourFigure`** —
the walkthrough diagram: inline SVG in tokens only (`fill` / `stroke` set by class, `--icon-stroke`
with `vector-effect: non-scaling-stroke`; labels a step up the scale, `--text-base` places and
`--text-md` numerals, because the viewBox is drawn smaller than itself, so they render at 11px or
more), eight numbered nodes on a rail, the money's place bracketed (in the muted ink, ≥ 3:1) and
named beneath, a token moved by `transform` alone (`--dur-medium` / `--ease-standard`; colour on the
theme clock, `--dur-slow`); two layouts of one drawing — a row of eight from 768px of frame
(`--bp-md`), two rows of four with a U-turn below, capped at `--measure-narrow` — exactly one
displayed; `role="img"` named by its `<title>` and described by its `<desc>` (`aria-describedby`).
**`DeliveryTour`** (island, the page's only one and its stylesheet carrier) — the WAI-ARIA tabs
pattern over that diagram: eight real buttons (roving tabindex, arrows wrap, Home / End, automatic
activation; a reserved transparent 2px block-end bar recoloured `--primary` when selected, each
label set twice in one cell, the copy at the selected weight, so selection re-wraps nothing; press
`scale()` removed under both reduced-motion channels) controlling one explanation panel ("Where the
money is" + two lines; all eight stacked in one grid cell, only the selected one visible, so the
panel never changes height under autoplay), a visually hidden ordered list as the text equivalent,
and a ghost Play / Pause / Replay control. Autoplay is one pass, only under no-preference motion on
BOTH channels, only once 35% of it is on screen, never in a hidden tab; a pointer resting on it
holds it, keyboard focus or a picked step stops it for good (the WAI-ARIA carousel rule), and under
reduced motion there is no autoplay and no control. The closing band's actions are native links in
the Button class set: the neutral outlined escape first, the one filled `--primary` commitment last
(§B.8.6).

## Changelog

_`features/changelog/`, PUBLIC_ROUTES P5, Decision #278._

The public release feed,
composed on the editorial reading family. **`ui-doc--feed`** — a new `DocumentLayout` variant in
`document-layout.css`'s Variants region: from `--bp-md` of frame the reading column widens by a
dated gutter (`--doc-feed-gutter`, 8.5rem) and `--space-6`, so an entry's body still reads at
`--measure`. **`ChangelogFeedView`** (`/changelog`: `DocumentHeader` with the display title, the
standfirst and a Meta-register facts line — count · latest version · `Updated <time>` — and, in its
slot, the subscribe row: a tier-4 neutral outlined **RSS feed** link beside `NewsletterForm
topic="changelog" source="changelog"`, the field's `--lp-*` hooks pointed at solid tones; then
`CategoryFilters`, the timeline and `FeedPager`). **`CategoryFilters`** (a `<nav>` of real links —
"All releases" plus a chip per category that has releases or is selected; each toggles its category
on page 1, several may be on; solid `--surface-1` fill, the selected chip the inverted
`--on-surface` / `--surface` pair Explore's chip bar uses, with `aria-current="true"` and the count
in tabular figures and in its name). **`ReleaseEntry`** (one `<li>` of the `<ol
class="chl-timeline">` holding an `<article>` named by its `h2` `AnchorHeading` — `#v0-12-0`, a link
to itself — at the document family's h2 step: `--text-xl` / `--fw-medium`; a gutter of `<time
datetime>` (short month, `23 Sept 2026`, `nowrap`, so it fits under every font overlay) and the
version as a small solid-fill link to the release page, both `--font-mono` and spaced as text,
sticky at `--doc-sticky-top` from 768px of frame, its dot riding ONE `--hairline` spine —
`--primary` for the newest release, which also says "Latest" in words, `--text-secondary` for the
rest; the categories as inline meta text with a TRAILING `::after` middot (a wrapped line never
opens on a dot), never chips; the summary in the reading face; the body through `ContentRenderer`
against ONE page-wide anchor registry; entries `--space-7` apart). **`ReleaseGallery`** (a
responsive grid of 16:10 `--card-media-ratio` tiles, each a real link to its picture carrying
`data-chl-image="<anchor>:<n>"`, intrinsic `width`/`height`, every picture lazy (a gallery follows
its release's whole body), a required caption under the tile that also describes the link; hover the
card family's `--card-media-zoom` inside the tile's corner, press `--btn-press-scale`, both removed
under either reduced-motion channel). **`FeedPager`** (Newer / Older releases as tier-4 links with
`rel`, "Page n of m" between, rendered only for links that exist, above one `--hairline`).
**`ChangelogReleaseView`** (`/changelog/[version]`: breadcrumb, `DocumentHeader` with "Released
<time>" · version · categories — the date and the version figure in `.chl-mono`, the words around
them in the sans face — the body and gallery in a `<section>` under a visually hidden `h2` so the
body's `h3`s never skip a level, and a footer of previous / next release rows beside "All releases":
one column below `--bp-md` of frame, older left and newer right from it, each row's hover tint hung
into the margin so the text lines up with the hairline and the button). **`ChangelogNoticeView`**
(the 404 and 503 states in the same frame, one `<h1>`, one way out). The island
**`ChangelogLightbox`** is the one owner of `?image=` and the CSS carrier of every changelog page
(it imports `changelog.css` and the button sheet, and mounts even on a page with no pictures); it
draws the app's one media lightbox, `MediaLightbox` (Decision #184), which gains an optional caption
for it. Press feedback is `transform` only and removed under both reduced-motion channels; every
step is a container query on the `ui-doc` frame.

## Feedback board

_`features/feedback/`, Decision #272._

One body, `FeedbackBoard`, renders both
`/feedback` (the `FeedbackPage` island) and the `?feedback=open` drawer (`FeedbackDrawer`, the
overlay family's right `Drawer` at `--drawer-w`, imported on first use by the `FeedbackHost` island
the public, profile and dashboard layouts mount; entering at `--dur-medium` / `--ease-emphasized`,
leaving at `--dur-fast` /
`--ease-exit`). The board's header is the display title (page only) with its lede and **Suggest an
idea** — the region's one filled primary (tier 3), a sign-in link for a guest; then a `TabMenu`
tablist (All · Under review · Planned · In progress · Shipped, roving tabindex) whose counts are
`--surface-2` count chips, and a Top / New `SelectButton`. On the page the All tab is the roadmap —
three solid `--surface-1` columns (Planned · In progress · Shipped) from 1024px of frame, stacked
below it — and never the drag-surface `kanban` package; in the drawer it is one list. Components:
**`VoteButton`** (a stacked `chevron-up` over a `tabular-nums` count that reserves `3ch`; a
`<button aria-pressed>` named "Upvote <title>, n votes", pressed = the brand pair with a
border-channel hover, §B.12.4; press = `scale(var(--btn-press-scale-icon))` only, `transform: none`
under both reduced-motion channels; a guest gets the same face as a sign-in link; a shipped idea
gets a borderless count, not a control), **`IdeaRow`** (unboxed — one hairline between rows, never a
card, since the drawer is an elevated panel, §B.9.2: the vote control, the title as the link that
opens the idea, a one-line reason, and one meta line — the lifecycle `Tag` (subtle, rounded:
Under review `secondary` · Planned `info` · In progress `primary` · Shipped `success`; only on a
mixed list — a roadmap column or a single-status tab already names it), then category · age as
inline middot text, each dot closing the item before it so a wrapped line never starts with one; a
refused vote's reason inline as an alert; on the page the row's `id` is its slug, the
`/feedback#<slug>` anchor the JSON-LD lists), **`IdeaDetail`** (the idea with a large `VoteButton`
and its inline refusal, an
`<address>` byline with `UserAvatar`, the team's response behind one inline-start hairline, the
status history with `--font-mono` dates, related ideas), **`IdeaComposeForm`** + **`ComposeActions`**
(title ≤ 90 with a live `tabular-nums` count, category `Select`, "What problem does this solve?",
optional details, an "Already suggested?" list whose action button reads **Vote for this instead**
/ **Remove my vote** — an action, not a toggle, so no `aria-pressed`; `aria-disabled` while in
flight — with each refusal inline, and votes announced by the FORM's own live region, since on the
page the form's Dialog makes the board inert; the contact-detail hint as you type;
the commit pinned in the drawer's or dialog's footer) and **`SentFlourish`** (the owner's "whoosh":
the `send` glyph flies off the success mark once — transform and opacity only, never overshooting,
not rendered under either reduced-motion channel; the success itself is announced by the form's own
polite live region, present before the send, and focus moves to the success heading).
Votes are optimistic through `core/vote-store.ts`; a vote that lands is announced in a polite
region, a refusal once, by its inline alert. Loading placeholders are `role="status"` regions with a
visually hidden "Loading…" (the `Skeleton`s stay `aria-hidden`).
