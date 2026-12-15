# Cards and metadata

When a card is allowed, and why metadata is never a chip.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## B.9 Card Usage Policy (merge gate)

§B.4 says do not box non-interactive content. The card is the component most likely to break that
rule, because reaching for a card _feels_ like structure while actually being the absence of it — it
is the tool you use when you have not decided what the hierarchy is. This section is §B.4 applied to
the one component that most tempts you out of it.

**B.9.1 A card is warranted only when the content is a discrete, addressable object.** The test is
whether the content would still make sense **lifted out of the page** — a listing, a file, a member,
a message, a workspace. If it would not, it is a _section of this page_, and a section gets **§B.4
tier 1 + 3: spacing and a heading**, not a box.

**Wrong** — grouped, non-interactive content in a four-sided border, because the group needed a
name. **Right** — give the group a `--text-xs` uppercase label (§A.4's label register), a
`--space-6` gap above it and `--space-3` below, and let the type do the structural work. If that
still does not read, escalate to a **tonal step** (`--surface-1`/`-2`), and only then to a **single
hairline**. Reaching straight for the box skips three tiers that cost no ink.

**B.9.2 Cards do not nest.** A card inside a card means one of the two is not an object. The nesting
that actually shipped is subtler and just as banned — **a card inside an already-elevated surface**:
the file preview modal's sheet (`apps/web/features/projects/styles/attachment-modal.css`, before
Decision #162 rewrote it) gave `.fx-audio`, `.fx-code` and `.fx-doc` each
`background: var(--surface)` + `box-shadow: var(--elevation-low)`, inside `.fx-modal__media`
(tinted), inside `.fx-modal__panel` (`--surface`). **Three nested surface layers, two of them the
same colour, separated by shadow alone** — which is exactly the "wall of equal-weight bordered
boxes" §B.4 was written against, just built from shadows instead of borders. A panel is already a
surface; content inside it separates by spacing and tint, and the innermost thing is not a card. The
rebuilt modal is the worked fix: the stage is a solid `--bg` region, the aside a solid `--surface`
region, and the legacy fallback's audio, code and document views sit on the stage unboxed.

**B.9.3 One separation device per boundary — the budget.** A boundary gets **one** of: a tonal step,
a hairline, a shadow, or a radius+border. Not two, and never all four. The audit's clearest symptom
of an exhausted budget is a boundary carrying a tint _and_ a hairline _and_ an elevation, which
reads as three competing claims about how far apart the two things are.

**B.9.4 The variants, and why `filled` is the default.** `Card` ships `elevated` · `filled` · `flat`
and **defaults to `filled`** (`packages/ui/display/components/Card.tsx:63`). The default was once
`elevated` — the _most_ restricted variant — so every future consumer would have inherited a resting
shadow it never asked for. **Elevation means the surface is genuinely above its neighbours**: it
overlaps content, it drags, or it is lifted out of flow. `raised` is a hover/drag/focus **response**
and never a resting state. A tonal step is measured against the card's actual **parent**, not
against the page — `filled` on a tinted region needs a different step than `filled` on `--bg`.

**B.9.5 Interactivity is what licenses the border.** Per §B.4 tier 5, a full contour declares "you
can act on this." The `kanban` sub-path is the reference implementation of the pair: **columns are
non-interactive containers** (tonal tint + a single hairline, no box) while **cards are
interactive** (surface + radius + resting elevation). If a card family carries a full border, a
reviewer is entitled to ask what happens when it is clicked; "nothing" is a finding.

**B.9.6 A card family declares no geometry.** Padding, gap, corner and media proportion come from
the §A.3 card rhythm tokens (`--card-pad`/`-media`/`-tight`, `--card-gap`/`-tight`,
`--card-radius`/`-media`, `--card-media-ratio`/`-square`). This is stated as law because the
alternative is measured: **`ui-card` currently has zero consumers in `apps/web` source** — all eight
feature card families hand-rolled their own container, and no two agreed (five body paddings, seven
radii, three media ratios). The token layer lives in `packages/ui/styles/index.css`, not in
`display/card.css`, specifically so a **server-rendered** card family can consume the contract even
where it cannot consume the component (component CSS reaches a page only through an island bundle).
A family that declares its own padding, radius or media ratio is a finding regardless of whether it
imports `Card`. **`apps/web/utils/design-tokens.gate.test.ts` enforces this contract (Decision #341,
ruling E3 Q6):** a block whose name contains `card` reads its padding, corner and media proportion
only from the `--card-*` tokens, at a zero baseline, so `Card` stays the reference implementation
and no family has to migrate to it.

**B.9.7 Zero cards for static content — the anti-card rule.** §B.9.1 gives the test; this states the
consequence for the surfaces that fail it most. **Plain prose, a stage breakdown, a scope checklist,
a specification ledger, a set of key–value facts and a reviews summary are never wrapped in a card.**
They are sections of the page they are on: none of them would mean anything lifted out of it, none
of them is addressable, and none of them can be acted on. They get a §B.4 tier-1 + tier-3 treatment —
asymmetric spacing and a section header — and nothing else.

The failure this bans is compound, not cosmetic. A card around a scope list inside a card around a
stage inside an elevated panel produces **three surfaces, two shadows and up to twelve borders on
one screen**, and the reader's eye has no way to tell which enclosure is the meaningful one because
they all look equally deliberate. That is the "boxed-in" weight §B.4 was written against, arriving
by a different route: not one bad decision, but the absence of a decision repeated at every level.

**A list of objects is one card each, never a card around the list.** A grid of listings is N cards
on the canvas; it does not also get a container card. The grid is expressed by the grid, and the
section by its heading.

**B.9.8 A checklist is glyph + text, not a row of boxes.** Deliverables, inclusions and scope items
render as an unboxed list: an `Icon` (`check`) in the brand (`--primary`), the item in Body
register, one row per item at `--space-3`. No per-row surface, no per-row border, no per-row chip. The check glyph is the
only ink the row spends, and it is doing the work a box would have done worse.

> **Merge gate.** A PR is not mergeable if it boxes non-interactive grouped content where spacing +
> a heading would read, nests a card inside a card or inside an elevated panel, wraps prose / a stage
> breakdown / a scope checklist / a spec ledger in a card at all (§B.9.7), puts a container card
> around a list of cards, renders a checklist row as a box or a chip (§B.9.8), spends more than one
> separation device on a boundary, uses `elevated`/`raised` as a resting state without genuine
> overlap, or declares card padding / radius / media ratio locally instead of reading §A.3.

---

## B.11 Anti-Tagification — the metadata containment rule (merge gate)

§B.9 governs the box around a *region*. This section governs the box around a *word*, which is the
same failure at a smaller scale and a great deal more common. A discovery and entity-view audit found
surfaces where a category, a delivery model, a skill, a turnaround, a file format, a language and a
timestamp were **each** wrapped in a pill — nine containers on one card, none of which could be
clicked. The reader is offered nine affordances and none of them is one.

**B.11.1 A chip is a control. Containment is a promise of interactivity.** A rounded fill with
padding around a short string is the same visual object as a button, a filter and a removable token,
because in this product it *is* those things (`Chip`, `Tag`, `SelectButton`, the catalogue's
facet chips). Putting metadata inside one asserts "you can act on this" and then refuses — the §B.4 tier-5
rule ("a full contour means interactive") applies to fills and pills exactly as it applies to
borders. If a reviewer asks what happens when a pill is clicked, **"nothing" is a finding.**

**B.11.2 Non-actionable metadata renders as inline text.** Category, sub-category, tags, delivery
model, turnaround, revision counts, seat counts, file formats, licence terms, language,
proficiency, location, read time and timestamps are **Meta register** (§A.4) — `--text-sm`,
`--fw-normal`, `--text-secondary` — set inline and separated by a middot with hair spacing:

```
Branding · Marketing · Pipeline · 3 revisions · 5–7 days
```

**`MetaLine` (`@projective/ui/display`) is THE way to render it** — never a hand-rolled join:

```tsx
<MetaLine items={["Owner", isPublic && "Public", { text: "4 members", tabular: true }]} />
```

`items` takes strings or `{ text, tabular?, title?, node? }` and drops falsy entries, so a
conditional fact needs no filter at the call site; `tabular` sets a changing figure in
`tabular-nums` (§A.4); `title` carries a fact's long form (a full date); `node` renders IN PLACE of
`text` when the fact is phrasing content rather than a string — a `MoneyView` pinned to its own
currency, a figure in its own isolating span — while `text` stays its plain form (an entry with no
words is still dropped). A `node` is inline content, never a control. A line of figures is
therefore `MetaLine` too, never a hand-copy of its markup (BU1 review: the business roster's Spent
cell and the business Finance head). `as` picks `p` (default) · `span` · `div`, and `size` the
Meta register's `sm` (default) or a dense row's `xs`. The separator is a real middot (`·`) in an
`aria-hidden` `.ui-meta-line__sep` span, in the line's own `--text-secondary` ink, with the items as
siblings so a screen reader reads a list rather than a sentence full of punctuation. It costs one
line, no fills, no radii, and it scales to any number of facts, which a pill row does not: pills wrap
into a ragged block whose height is unpredictable, which is why every card family that tagified its
metadata also had to hand-roll a height.

**B.11.3 The four things that ARE still allowed a container.** The distinction is not "short text"
— it is whether the containment is carrying a fact the text alone cannot.

| Allowed | Why | Component |
| :-- | :-- | :-- |
| **A control** | It is clicked — a filter facet, a removable token, a segmented option | `Chip` / `Tag` / `SelectButton` |
| **A lifecycle status** | The fill *is* the semantic channel (§A.1 role colours) — Draft, Paused, Disputed, Overdue | `Tag severity` / `.ex-status` |
| **A required disclosure** | It must survive an arbitrary photographic ground and be impossible to mistake for content — sponsorship, AD | glass token (§B.4.3 case 3) |
| **A count that must not wrap** | A numeral whose neighbours would otherwise absorb it — unread, `+N` overflow | `Badge` / `OverlayBadge` |

Everything else is text. **A status is a state that can change; a category is what a thing
permanently is** — that is the test when the two feel similar. "In review" is a status. "Branding" is
not, no matter how much it looks like one.

**B.11.4 Trust and promotional signals are inline composites, not badge rows.** A seller's standing
renders as one line: the `Avatar`, the name as a link, `RatingStars compact` (one star + the score),
then the derived signals — *Top rated*, *Fast replies*, *Available now* — as **subtle text links**
in the brand (`--primary`), each carrying a portal `Tooltip` (§B.6.4) that says what earned it. The signal is a
claim the reader may want to check, so it gets an explanation on demand; it does not get a fill,
because a fill makes six earned signals compete with the one lifecycle status that genuinely needs
the colour channel. Where a signal is inherently graphical — the verification crest — it is an
`Icon`, not a pill (§B.7.8).

**B.11.5 Two chips in a row is the smell.** One status on a card is a state. Two adjacent fills mean
at least one of them is metadata wearing a control's clothes. Reviewers should read a chip row
right-to-left and ask of each: *is this clicked, is this a lifecycle state, is this a legal
disclosure, is this a numeral?* The first "no" is the finding.

**B.11.6 A permitted container is still a solid fill (owner directive, 2026-10-09).** A chip or tag
that earns its container under B.11.3 fills it with a **solid tonal step** — `--surface-1` /
`--surface-2` for a neutral control, the role's own generated ramp tone for a lifecycle status —
never a semi-transparent brand wash (`rgba(primary, .15)`, `color-mix(… var(--primary) …,
transparent)`). The prohibition is the same one §B.4.2 states for active navigation rails and
middle-nav lists, and for the same reasons: the wash is unmeasurable over whatever it lands on, it
compounds when a tag sits on a tinted card, and a teal tint on a tag reads as the brand making a
claim the tag is not making.

> **Merge gate.** A PR that wraps non-actionable metadata in a pill, chip, tag or badge — or that
> ships two adjacent non-interactive fills on one row — is not mergeable. The fix is inline Meta-
> register text with middot separators, not a smaller chip. A permitted chip or tag whose fill is a
> translucent `--primary` wash is not mergeable either (B.11.6).
>
> **One scoped exception (product owner, 2026-09-10 — §8 Decision #96).** The public profile's
> context bar renders its **Skills** and **Languages** as monochrome, borderless pills (`.pf-tag`:
> `--surface-1` fill, `--text-secondary` ink, `--text-xs`). Skills are CONTROLS — each is a link
> into the Explore search for that skill — and are compliant on their own terms. Languages are not
> clickable and are the one non-actionable row on the platform permitted a fill, by the owner's
> explicit direction for that surface's editorial cluster. The pills are achromatic and identical in
> shape, so the exception does not smuggle a status colour in; it is recorded here so it is not
> generalised to a card, a lane or any other surface, where B.11.2 stands.
>
> The same bar's **availability status is not a container.** It is unboxed text led by an inline
> dot that differs by shape as well as by word: _Available_ draws a solid `--on-surface` dot beside
> `--on-surface` text at `--fw-medium`; _Away_ a hollow `--on-surface` ring beside `--text-secondary`
> text at `--fw-normal`. The sticky header band's pip matches. The dot stays achromatic under
> Decision #96's monochrome profile chrome — no `--success` for Available, and no `--warning` for
> Away, which would also collide with the amber commit (Decision #157 flag (a)).
