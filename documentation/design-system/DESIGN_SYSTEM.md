# Design System — Projective (`@projective/ui`)

> **Status:** the authoritative contract for the `@projective/ui` component layer, the tokens and the
> navigation shell. **This file is the index.** The contract itself is in the parts below; each section
> keeps its number (§A.1 to §F), so `DESIGN_SYSTEM.md §B.10` is a valid citation anywhere and resolves
> through the section map. It extends and never contradicts the "Visual Identity" section of
> [`PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) and the UI directives of
> [`SYSTEM_ARCHITECTURE.md`](../architecture/SYSTEM_ARCHITECTURE.md) §3. Governance:
> [`packages/ui/CLAUDE.md`](../../packages/ui/CLAUDE.md) and the root [`CLAUDE.md`](../../CLAUDE.md).

## What to read for the work in hand

Read this file's Part E (the merge gates) every time. Then read the row that matches the work; the
"also" column is what a change there usually breaks.

| Working on | Read | Also |
| :-- | :-- | :-- |
| A button or any call to action | [buttons](principles/buttons.md) | [fields](components/fields.md) (`Button`), [conversion lane](shell/conversion-lane.md) on an entity page |
| A form, an input, validation | [fields](components/fields.md), [field tokens](foundations/field-tokens.md) | [accessibility](foundations/accessibility.md) |
| A popover, menu, dialog, drawer or toast | [overlays](principles/overlays.md), [feedback, overlay and utils](components/feedback-overlay-utils.md) | [separation](principles/separation.md) §B.4.3 (glass) |
| A card, a list row, metadata, a badge or a tag | [cards and metadata](principles/cards-and-metadata.md), [display](components/display.md) | [separation](principles/separation.md) |
| A table, a chart or a money figure | [display](components/display.md) | [screen share](principles/screen-share.md) |
| Page layout, surfaces, spacing | [separation](principles/separation.md), [layout and type](foundations/layout-and-type.md) | [shell](shell/shell.md) |
| A colour, a theme, high contrast | [colour](foundations/colour.md), [accessibility](foundations/accessibility.md) | [buttons](principles/buttons.md) §B.12 |
| An icon or a motion | [motion and icons](principles/motion-and-icons.md) | [icons and editor](components/icons-and-editor.md) |
| The rail, the top bar, a middle nav or a header band | [shell](shell/shell.md), [layout and navigation](components/layout-and-navigation.md) | [guest and focus](shell/guest-and-focus.md) |
| A signed-out page or a focus page | [guest and focus](shell/guest-and-focus.md) | [public pages](surfaces/public-pages.md) |
| `/view/:id` or `/@handle` | [conversion lane](shell/conversion-lane.md), [entity view](shell/entity-view.md) | [profile](surfaces/profile.md), [checkout and funding](surfaces/checkout-and-funding.md) |
| `/home` | [home](surfaces/home.md) | [discovery score](surfaces/discovery-score.md) |
| `/projects`, a ticket, a stage, the board | [projects](surfaces/projects.md) | [dnd, kanban, gantt](components/dnd-kanban-gantt.md), [checkout and funding](surfaces/checkout-and-funding.md) |
| A session, a booking or a meeting | [sessions](surfaces/sessions.md) | [calendar surfaces](surfaces/calendar.md) |
| `/calendar`, availability | [calendar surfaces](surfaces/calendar.md), [calendar components](components/calendar.md) | [overlays](principles/overlays.md) |
| `/messages`, a channel | [messaging](surfaces/messaging.md) | [icons and editor](components/icons-and-editor.md) |
| `/files`, uploads, an explorer | [files](surfaces/files.md) | [layout and navigation](components/layout-and-navigation.md) |
| `/teams`, `/businesses`, roles, invitations | [workspaces](surfaces/workspaces.md) | [shell](shell/shell.md) |
| `/wallet`, checkout, funding | [wallet](surfaces/wallet.md), [checkout and funding](surfaces/checkout-and-funding.md) | [screen share](principles/screen-share.md) |
| `/explore`, `/saved`, `/catalogue` | [explore and catalogue](surfaces/explore-and-catalogue.md) | [cards and metadata](principles/cards-and-metadata.md) |
| `/settings`, `/notifications` | [settings](surfaces/settings.md), [notifications](surfaces/notifications.md) | [fields](components/fields.md) |
| `/features` | [landing](surfaces/landing.md) and [`flows/LANDING.md`](../flows/LANDING.md) | Part E, off-system surfaces |
| `/pricing`, help, articles, legal, contact, the footer | [public pages](surfaces/public-pages.md) | [guest and focus](shell/guest-and-focus.md) |
| Reviews, reports, disputes, `/admin` | [reviews and safety](surfaces/reviews-and-safety.md) | [workspaces](surfaces/workspaces.md) §B.13 |

**Adding or changing a component?** Update its entry in the same change: a package component in
`components/`, a composite that only one area of the app uses in `surfaces/`. Together those two
folders are the §C.1 roster.

## Section map

| Section | File |
| :-- | :-- |
| §A.1 palette · §A.2 Material You engine | [foundations/colour.md](foundations/colour.md) |
| §A.3 geometry and elevation · §A.4 typography · §A.6 direction · §C.3 responsive | [foundations/layout-and-type.md](foundations/layout-and-type.md) |
| §A.5 accessibility themes · §C.6 ARIA | [foundations/accessibility.md](foundations/accessibility.md) |
| §A.7 field tokens and states | [foundations/field-tokens.md](foundations/field-tokens.md) |
| §B.4 separation hierarchy | [principles/separation.md](principles/separation.md) |
| §B.5 motion · §B.6 icon-first density · §B.7 iconography | [principles/motion-and-icons.md](principles/motion-and-icons.md) |
| §B.8 button usage · §B.12 button feedback and contrast | [principles/buttons.md](principles/buttons.md) |
| §B.9 cards · §B.11 anti-tagification | [principles/cards-and-metadata.md](principles/cards-and-metadata.md) |
| §B.10 overlays | [principles/overlays.md](principles/overlays.md) |
| §B.13 permission matrices · §D.10 workspace console | [surfaces/workspaces.md](surfaces/workspaces.md) |
| §B.14 screen-sharing obscurity | [principles/screen-share.md](principles/screen-share.md) |
| §C.1 roster, package components | `components/`: [layout and navigation](components/layout-and-navigation.md) · [fields](components/fields.md) · [display](components/display.md) · [feedback, overlay, utils](components/feedback-overlay-utils.md) · [dnd, kanban, gantt](components/dnd-kanban-gantt.md) · [calendar](components/calendar.md) · [icons and editor](components/icons-and-editor.md) |
| §C.1 roster, app composites | `surfaces/`: [home](surfaces/home.md) · [discovery score](surfaces/discovery-score.md) · [workspaces](surfaces/workspaces.md) · [profile](surfaces/profile.md) · [projects](surfaces/projects.md) · [sessions](surfaces/sessions.md) · [checkout and funding](surfaces/checkout-and-funding.md) · [files](surfaces/files.md) · [messaging](surfaces/messaging.md) · [calendar](surfaces/calendar.md) · [explore and catalogue](surfaces/explore-and-catalogue.md) · [public pages](surfaces/public-pages.md) · [landing](surfaces/landing.md) · [reviews and safety](surfaces/reviews-and-safety.md) · [notifications](surfaces/notifications.md) · [settings](surfaces/settings.md) · [wallet](surfaces/wallet.md) |
| §C.2 engineering guidelines · Part E merge gates | this file |
| §C.4 media assets | [components/icons-and-editor.md](components/icons-and-editor.md) |
| §C.5 tables and charts | [components/display.md](components/display.md) |
| §D.1 desktop · §D.2 splitter · §D.3 mobile · §D.11 progress line · §D.15 create host · §D.16 foldables | [shell/shell.md](shell/shell.md) |
| §D.4 channel and chat chrome | [surfaces/messaging.md](surfaces/messaging.md) |
| §D.5 guest shell · §D.6 focus chrome | [shell/guest-and-focus.md](shell/guest-and-focus.md) |
| §D.7 conversion lane | [shell/conversion-lane.md](shell/conversion-lane.md) |
| §D.8 entity-view archetypes | [shell/entity-view.md](shell/entity-view.md) |
| §D.9 notifications · §D.12 settings · §D.13 wallet · §D.14 home tabs | the matching file in `surfaces/` |
| Part F deferred items | [deferred.md](deferred.md) |

## Design language: "Visually Interesting Professional Minimalist"

Projective should feel **human, approachable, and high-retention** — the warmth of Patreon's creator
surfaces — while borrowing structural rigor from **Apple HIG** (clarity, deference, depth),
**Material** (a real elevation/tonal model), and **Fluent** (light, materials, motion coherence). It
must look **unmistakably itself** and deliberately avoid the interchangeable "SaaS-AI-startup" look:
no wall-to-wall gradient-on-glass cards, no purple-blue hero blur, no equal-weight bordered boxes
stacked forever. The identity comes from **teal-anchored calm tech**, **asymmetric breathing
space**, **tonal surface layering instead of borders**, and **fluid, spring-based motion that never
bounces.**

---

## Part C — Component Library Architecture (`@projective/ui`)

A single, decoupled, **copy-paste-portable** umbrella package (`packages/ui/`) with **multi-export
sub-paths** declared in `package.json` (`packages/ui/package.json`). It plugs into external projects
verbatim because every component depends only on the token contract (Part A) — no app coupling.

### C.2 Engineering guidelines (merge-gated)

- **Zero framework libraries.** Raw, native, high-performance **CSS via strict BEM** only. No
  Tailwind, no CSS-in-JS, no UI-library dependencies. (Sole exception: the Part A.2 theming engine.)
- **Signal-first reactivity.** `@preact/signals` for local state; islands are "dumb" (no direct
  Supabase/DB — `fetch` internal routes only), per `SYSTEM_ARCHITECTURE.md` §2.
- **Token-only styling.** Components read `var(--*)`; never hardcode a hex, radius, duration, or
  shadow. This is what makes the package portable and theme-adjustable.

## Part E — Contracts & merge gates (summary)

A PR touching `@projective/ui` must satisfy (enforced via root `CLAUDE.md`):

1. Token-only styling — no literal colors/radii/durations/shadows.
2. BEM class naming; no framework CSS; no CSS-in-JS.
3. Separation-hierarchy rule (§B.4) — full borders on interactive elements only.
4. Reduced-motion + the four a11y overlays (§A.5) honored; comprehensive ARIA.
5. Responsive at Desktop/Tablet/Mobile without app-side overrides.
6. New/changed component ⇒ its entry in the §C.1 roster + this spec updated **in the same change.**
7. **The seven component laws** — §A.7 field state contract, §B.7 iconography, §B.8 buttons, §B.9
   cards, §B.10 overlays, §B.11 anti-tagification, §B.12 button feedback & the contrast invariant.
   Each carries its own gate paragraph; they are listed here so a reviewer has one place to check
   rather than seven.
8. **§B.12's contrast invariant is machine-checked, and that is the point.** Every filled
   `--<role>` / `--on-<role>` pair must measure ≥ 4.5:1 in all four mode/contrast states, a
   mode-adaptive pair must reach ≥ 7:1 in dark, no pair may narrow under `data-contrast="high"`, and
   `--primary`/`--on-primary` must be byte-identical across every state (§A.1.1). `--accent` /
   `--on-accent` (§A.1.2) is in the set on the full terms — ≥ 4.5:1 in all four states, ≥ 7:1 in
   dark, never narrowing under high contrast — and, being fixed-polarity (light fill, dark ink in
   every mode), its hover and press blend toward a light pole, never toward `--on-surface`; its
   light fill's sub-3:1 page visibility (2.42–2.97:1, 2.11:1 pressed) is a logged deviation
   (Decision #157 flag (b)), not a precedent. Press
   feedback must be `transform`-only, must move no box-model property, and must be disabled by
   **both** reduced-motion channels. The colour half is pinned in
   `packages/ui/system/core/theme-engine.test.ts` because it is the one law here whose failure is
   invisible to a source-reading review — the pair it governs shipped at 3.57:1, and at 1.75:1 under
   the accessibility overlay, for months without anyone reading a stylesheet and noticing.
9. **The three composition laws** — §A.4's four typographic registers (hierarchy over raw weight),
   §B.4.1–B.4.3 (asymmetric spacing, solid tonal steps, functional transparency only), and §D.7/§D.8
   (the conversion lane and the entity-view archetypes). These govern how a *page* is assembled
   rather than how a *component* is built, which is why they are listed apart: a PR can satisfy every
   component law and still ship a boxed, tagified, three-column view page.
10. **Screen-sharing obscurity (§B.14).** Every sensitive value carries its `ui-obscure` tier under
    `data-screen-share="active"` from the first paint. No masked node keeps its raw value in an
    attribute, and blur never runs nested or on a dense surface.
11. **The design-token gate (Decision #341, ruling E3 Q6).**
    `apps/web/utils/design-tokens.gate.test.ts` (part of `npm run test:unit`) reads every sheet of
    `packages/ui` and `apps/web` and names `file:line` for (a) a `var()` without a fallback that
    resolves to no declaration in any sheet, no `buildScheme` key and no property a TypeScript file
    sets; (b) a literal radius, transition or animation time, or box-shadow; (c) a `card` block whose
    padding, corner or media ratio is not a `--card-*` token (§B.9.6); (d) a `--primary` /
    `--accent` wash to `transparent` on a state selector; and (e) a translucent resting fill
    (§B.4.2). A ratchet holds each count to `design-tokens.baseline.json`: a count that rises or a
    sheet that joins a rule fails, and a count that falls prints the lower figure to commit
    (`DESIGN_TOKENS_BASELINE=write`). Rules (a) and (c) stand at zero; the landing's off-system
    paths below are exempt from (b)–(e), never from (a).

**Off-system surfaces (Decision #280).** The marketing home page and its extension page are the one
sanctioned exception to items 1, 3 and 9, and to §B.9 (cards) within item 7 — never to items 2, 4,
5, 6 or 8: `apps/web/features/landing/**`, the `/` route and the `/features` route may carry their
own palette, type, radii, shadows, glass, glows, cards and motion — but only as `lp-` BEM classes
and `--lp-*` tokens scoped to `.lp-root` (and `.lp-portal` on a portalled panel), with the token
values declared once in `features/landing/styles/lp-theme.css`. What stays enforced there:
accessibility (AA contrast on every text-over-effect, keyboard paths, ARIA; focus follows the
app-wide no-focus-ring directive, so the landing draws no ring either — #285 (A)), both
reduced-motion channels, islands never touching Supabase, thin routes over fat services, security,
SEO and the landing's performance budget ([`flows/LANDING.md`](../flows/LANDING.md) §7).
`apps/web/features/landing/core/lp-leak.test.ts` (part of `npm run test:unit`) fails, naming
`file:line`, on any `lp-` name or `--lp-*` token outside those paths; its allowlist reaches only the
six footer files #285 (B) names — there, the `lp-footer` BEM family exactly (plus the block's three
ids and one keyframes name), footer-local `--lp-*` tokens declared in the file that reads them, and
`marketing/styles/hero-search.css`'s one `--lp-hair-strong` read — until that block is renamed
after P8. `core/lp-theme.contrast.test.ts` recomputes every §3.3 contrast pairing of
`flows/LANDING.md` from `lp-theme.css` and fails a cell below its floor or a published cell that
no longer matches. Every gate in this document still applies everywhere else,
including to app components rendered inside the landing (the board mock keeps the app's own tokens),
and the exemption widens only by a new decision row.
