# Deferred and conflicted items

Waiting on a ruling (Part F). Nothing here is built.

Part of [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## Part F — Deferred / conflicted (awaiting a ruling)

Recommendations surfaced by the Button, Card, Iconography, Form-primitive and Overlay audits that
were **not** encoded above, because each conflicts with a standing house rule. Per the root
`CLAUDE.md` §8 rule, they are logged rather than silently resolved. Both positions are stated; none
is currently in force.

**F.1 — Focus ring: `box-shadow` composite vs. native `outline`.** _Partially resolved 2026-09-08;
the forced-colors half is still open._ _Audit position:_ the focus indicator should be an `outline`
with `outline-offset`. `outline` is never clipped by an ancestor's `overflow`, and — decisively —
**Windows High Contrast / forced-colors mode discards `box-shadow` entirely**, so a shadow ring
vanishes for exactly the users most dependent on it. _House position (§A.7.1, in force):_
`--focus-ring-shadow` is a two-tone composite because **no single colour clears 3:1 against both the
control fill and the page** — the previous single-colour ring measured 1.00:1 on `--primary` in dark.
An `outline` is one colour.

_What changed:_ both now ship, and the audit's own argument is what decides which is used where. A
zero-specificity `:where(…):focus-visible` base rule draws a NATIVE `outline` for every control that
has no sheet of its own — previously those fell through to the user agent's default, so this is new
coverage rather than a swap — and a single colour is legal there precisely because `outline-offset`
keeps the ring off the fill, which is the dependency that forced two tones. The 556 controls that
draw their own ring keep the composite, whose neutral gap layer both reads as that offset and remains
the tone that rescues the indicator on an accent fill.

_Still open, and it is the half that mattered most:_ **forced-colors** still discards the composite,
so those 556 controls remain uncovered there while the base-rule remainder is now fine. The proposed
`@media (forced-colors: active){ outline: 2px solid Highlight }` was deliberately NOT taken here — it
is the ruling this entry defers, and it would give every control two focus implementations. It is now
a smaller change than it was, since the mechanism and the geometry already exist.

**F.2 — Eight severities is more than this product means.** _Audit position:_ `help` (mapped to
`--tertiary`) carries no meaning anywhere in Projective, and `info` vs `secondary` were literal
visual duplicates until 2026-07-30 — evidence that the set is wider than the vocabulary. A smaller
set is harder to misuse, and §B.8.3's whole problem is misuse. _House position:_ the roster is
committed to **PrimeNG feature-parity** (§C.1 roster-rename note); a severity is part of that
surface, and removing one is a breaking change to a copy-paste-portable package. _Ruling needed:_
keep all seven parity severities and forbid `help` by policy, or drop it from the `Severity` union.
_Since Decision #157:_ `Button` carries two more, `accent` (filled only) and `neutral` (outlined
only), neither of which is a PrimeNG severity — the parity argument above no longer describes
`Button` exactly. Both are confined to `Button` (`ButtonSeverity`, §B.8.3) so the shared `Severity`
union, and the parity of the five other severity-bearing components, is unchanged; whether that
departure is acceptable is part of the same ruling.
_Since Decision #230 (j):_ `--tertiary` itself now carries one meaning — the business kind hue
(§A.1.3, BU1). The audit's point stands for the `help` SEVERITY, which still means nothing; but a
`help` Tag or Button would now paint in the business hue, so forbidding `help` by policy has become
the safer half of the ruling.

**F.3 — The `filled`-per-view cap vs. genuinely two-primary surfaces.** _Resolved (Decisions #337
ruling E3 D-13, #438 and #584)._ The case was the wallet footer rig's **Top up** and **Withdraw**:
co-equal money primaries that §B.8.2's one fill per decision region would have forced apart, since
both start a money flow and two tier-1 fills in one region is what the cap forbids. It no longer
arises. #331 moved the pair into the lane footer with Top up at tier 2; #438 then took every money
action out of the lane, so Top up · Transfer · Withdraw · More live only in the `/wallet` hero's
glass action-pill row (`WalletHero.tsx` `.wlt-pill`). Ruling E3 D-13 keeps those pills glass under
the #122 licence, rules #157 flag (j) the broad way (tier 1 marks every act that starts or commits a
money flow) and asked for the lane's Top up at tier 1. That lane control is gone, so #584 records the
ruling as met by the dialogs: each pill opens its movement dialog, whose commit is the flow's one
tier-1 control (§B.8.1, "Where tier 1 renders today"). An open hero holds no fill, and a dialog holds
one. A locked pill's accessible name carries its lock reason (`actionName`). Should the pills ever
become filled, the options return — (a) pick a winner and move the other to tier 2 or 4, (b) a
scoped co-primary exception, (c) separate regions — as a new decision.

**F.4 — §B.6 icon-first density vs. §B.7.7's ban on icon inflation.** _These two sections point
opposite ways and the boundary is undrawn._ §B.6 mandates a glyph on every lane row and every dense
list item; §B.7.7 bans "a decorative icon beside every label" and "icons that duplicate their
label." A lane row reading `[folder glyph] Files` satisfies the first and arguably violates the
second. _Ruling needed:_ state where the density mandate stops — e.g. "a glyph is required where it
is the row's **only** distinguishing mark at a glance, and banned where the label alone is already
unique within its list."

**F.5 — Card nesting vs. the shipped split-pane modals.** _Audit position (encoded as §B.9.2):_ no
card inside a card, and no card inside an elevated panel. _Conflict:_ four app modals (attachment
preview, ticket, project-create, submission review) are `Splitter`-based two-pane workspaces where
the panes are, structurally, containers inside an elevated panel. §B.9.2 as written condemns the
pattern; what it _means_ to condemn is a nested **surface + shadow**, not a nested **region**.
_Ruling needed:_ an explicit carve-out for a layout region that carries tint and spacing but no
shadow and no border, so the rule is enforceable without flagging four legitimate modals.

**F.6 — Toast auto-dismiss vs. WCAG 2.2.1.** _Audit position:_ a Toast carrying an action
auto-dismisses at 3000ms with **no keyboard path to reach it** — a keyboard or screen-reader user
cannot act on it at all, which is a Timing Adjustable failure, not a polish item. _House position:_
toasts are transient by design and a persistent toast becomes an `Alert`. _Options:_ (a) actionable
toasts never auto-dismiss; (b) any focus or hover within the region pauses every timer; (c) actions
are banned from `Toast` outright and promoted to `Alert`. Not encoded because all three change
shipped behaviour.

**F.7 — `--scrim-blur` vs. the glass identity.** _Audit position:_ the scrim's `backdrop-filter`
stacks on top of the shell chrome's own `--glass-blur`, and two composited blur layers over a full
viewport is the most expensive thing the app draws — on low-end hardware it is the modal-open jank.
Drop blur from the scrim; the corrected `--scrim` tint (F/B.10.2) now provides the separation the
blur was compensating for. _House position:_ glass is a stated part of the visual identity (§D.1,
§D.5), and the scrim is where it reads most. _Ruling needed:_ keep, drop, or gate behind a measured
device signal.

**F.8 — The type ramp has zero adoption in the overlay family.** Not a conflict so much as an
unbudgeted migration: `grep var(--text-*)|var(--fw-*)|var(--leading-*)` across all fourteen overlay
sheets returns **nothing**, and the off-ramp literals (`1.0625rem`, `1.05rem`, `0.74rem`, `0.72rem`)
are what produce five header-density systems and bar heights running 40→64px within one class.
Encoding it as a gate would make the next overlay PR responsible for a family-wide refactor. _Ruling
needed:_ ship it as a gate now, or as a tracked migration with a deadline. _Since then:_ most of the
family reads the ramp. The Dialog and Drawer titles take the title register (Teams Z2,
Decision #265), and `CommitReview` (Decision #247), the notices, confirms, tooltips and hint
popover read `var(--text-*)` / `var(--fw-*)`. None of the four off-ramp literals above is left in
`feedback/styles` or `overlay/styles`, but `toast.css` (`0.875rem` / `600`) and `progress-bar.css`
(`0.8125rem` / `600`) still set their type by literal. Whether to gate it stays open.

**F.9 — A queue's first-row fill vs. "a repeated action is never filled".** _As built:_ the
`/teams` · `/businesses` invitation strip gives the FIRST row's Accept the region's one fill
(tier 3) and every other Accept tier 4 neutral outlined, handing the fill on as rows are answered
(`invitation-strip-model.ts`, Decision #253); a business's Spend queue gives the first decidable
row's Approve tier 3 and every other tier 4 (`spend-model.ts`, Decision #246, BU2 step 4).
_Conflict:_ §B.8.2 says a repeated action is never `filled`. _Ruling needed:_ name the queue as a
§B.8.2 exception (one fill, on the row a reader decides first), or drop the fill so every row's
commit is tier 4 (Decision #299 FLAG (a)).

---

_Related: [`PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) §Visual Identity ·
[`SYSTEM_ARCHITECTURE.md`](../architecture/SYSTEM_ARCHITECTURE.md) §UI ·
[`PRODUCT_MANAGEMENT.md`](../PRODUCT_MANAGEMENT.md) ·
[`packages/ui/CLAUDE.md`](../../packages/ui/CLAUDE.md)_
