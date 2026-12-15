# Landing — `/features`

> **Status: built.** `/features` is the one page in `LandingShell`: the editorial chapter index, the
> demo stage, Payment protection, Pricing, the common questions and the final call to action. `/` is
> the Explore Home for a guest and a `303` to `/explore` for a signed-in visitor (Decision #349).
> **Launch waits on** the lawyer's review of the payment-protection copy (§9 row 8), and on §7's phone
> LCP being measured on a quiet host against the 2.5 s budget.
>
> This file is the index: the owner's direction (§1) and the section map. Business rules are not
> restated; each claim links to the code or decision that proves it, and
> [`PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) stays the source of truth for what the product does.

## Section map

| § | Section | File |
| :-- | :-- | :-- |
| 1 | Direction | this file |
| 2 | Layout notes, `/features` at 375 and 1280, the animation budget | [landing/layout.md](landing/layout.md) |
| 3 | Token sheet, contrast table, recipes | [landing/tokens.md](landing/tokens.md) |
| 4 | Copy deck (§4.4 demo stage, §4.6 protection, §4.9 pricing, §4.10 questions, §4.11 final CTA, §4.12 `/features`) | [landing/copy.md](landing/copy.md) |
| 5 | Claims table, omitted claims, the footer | [landing/claims.md](landing/claims.md) |
| 6, 7, 8, 9 | Visualizers · performance budget · assets · open flags | [landing/build-notes.md](landing/build-notes.md) |

**Where else this lives.** The components: [`DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md)
§C.1, [`surfaces/landing.md`](../design-system/surfaces/landing.md); the off-system exemption is its
Part E (Decision #280). The decisions: #280–#289, #298, #301–#303, #349, #358, #735 and #764 in the
[decision log](../reference/decisions/README.md).

**Removed on 2026-12-15 as history:** §0's L1–L6 build records, the §2.1–§2.4 frames of the old `/`,
§2.8 (the hero comparison that picked the Precision hero, retired with the hero) and §10 (the L6
launch-gate run and claims walk of 2026-10-20). Read them with
`git show d684ae86:documentation/flows/LANDING.md`.

## 1. Direction (owner answers, 2026-10-17)

| # | Question | Answer |
| :-- | :-- | :-- |
| 1 | Layout | **A** search-first + **D** product theatre (a tilted live board mock built from real `@projective/ui` components playing the V1 board demo) + **F** live marketplace rails from `ExploreBackendService.landing()` under Ways to work |
| 2 | Style | **#1 Dark precision** base (near-black, hairlines, mono metadata, 1–2 glowing accents) + **#3 Warm fintech editorial** (serif display) for the trust and payments sections; **light mode is #8 light-airy** (pale gradients, soft shadows), not an inversion of dark |
| 3 | Background | **B7** grid + cursor spotlight, **B9** glow border on the search bar and **B10** subtle grain now (the static SSR paint is the LCP-safe paint); **B1** constellation (freelancers gather into a team) as a lazy WebGL2 upgrade on capable devices; static SVG constellation as its fallback — **retired by #288 (2026-10-18):** B1 and B9 are gone; the background is B7 + B10 on a solid canvas, and the search field wears a plain 1px contour (§2.8) |
| 4 | Demo stage | Tabs **V1** Live board · **V2** Payment protection · **V4** Booking · **V5** Team pay (`?demo=board\|payments\|booking\|splits`, default `board`); **V8** matchmaker lives in the hero search; everything else goes to `/features` only |
| 5 | Exemption (g) | Scoped: `features/landing/**`, the `/` route and the `/features` route only; `lp-` classes and `--lp-*` tokens scoped to `.lp-root`; a leak unit test. **Not exempt:** accessibility, both reduced-motion channels, islands never touch the DB, thin routes / fat services, security, SEO, the performance budget. **Raw WebGL2, zero new dependencies** (`three` is not used on the landing) — Decision #280 |
| 6 | Shortcut (i) | Show `/` only (focuses the hero search via `isFocusSearchShortcut`); `Cmd+K` stays reserved; no command palette in this track — Decision #282 |
| 7 | Cool accent | **Teal `#288690`** (tints and shades per pairing for contrast) paired with brand **amber `#D98216`** (Decision #157) |
| 8 | Signed-in visitor at `/` | Show the landing page in its LandingShell with an **"Open app"** button in place of "Sign in"; never redirect; `/home` untouched |

Claims rule (h) and vocabulary (j) were not STEP 0 questions; they are recorded as #281 and #283 on
the work order's terms, with the corrections the claim research forced (§5, §9).
