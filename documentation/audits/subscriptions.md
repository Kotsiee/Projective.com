# Subscriptions, agency scale and pricing: open findings

> **Evaluation, not binding.** What the 2026-10 and 2026-11 audit of the plan ladder, the entitlement resolver and its switches, the agency mechanics, and `/pricing` found and nobody has
> closed yet. Work orders: [`build-prompts/subscriptions.md`](../build-prompts/subscriptions.md).
> Rulings: #252, indexed in [`rulings.md`](rulings.md).
>
> Cited elsewhere as **SBP-A, SA (in the rulings table only)**. Short names and file codes: [`README.md`](README.md). Findings: `L M G R D`; Decision #252's flags `(a)`–`(m)`.
>
> The full audit, with its evidence, option analyses and fixed findings: `git show d684ae86:documentation/architecture/SUBSCRIPTIONS_AUDIT.md`.
> Section numbers below are that text's.

## Open findings

### 3.2 Controller thinness and emission

| # | Check | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- |
| R2 | Emission happens in the app layer when the database refuses | A `RAISE` rolls back the event (F1220:32-46); `record_proposal_denial` (F1220:563, emit :592-598) is the app-layer door for proposals. Footprint emission sits inside the trigger (F1140:798-804) and survives only while fail-open. | ⚠️ — once `footprint_caps_enforced` flips, footprint denials stop being recorded unless an app-layer door like `record_proposal_denial` exists for them. | Open (no prompt) |

### 5. Design System & BEM Compliance (proposed surface + existing plan UI)

| # | Gate | Requirement for `/pricing` | Existing drift | Status |
| :-- | :-- | :-- | :-- | :-- |
| D5 | Contrast §3.12 | Text ≥ 4.5:1, non-text (hairlines that carry meaning, the included/excluded icons) ≥ 3:1 in all four mode × contrast states. Do **not** put small text on a solid `--success` / `--warning` / `--danger` / `--info` fill: four `--on-<role>` pairs measure ~3.17:1 in light mode (decisions README, #76). | — | Fixed (SBP S6, `24d3da68`) · the axe sweep → S8 |
| D7 | Press §3.12 / §B.12 | `transform: scale()` only, removed under both reduced-motion channels. | — | Fixed (SBP S6, `24d3da68`) · proof → S8 |
| D8 | Responsive §3.3 | Desktop: plans side by side, matrix below. Tablet: plans in two columns. Below `--bp-md`: one plan per row, the matrix collapses to per-plan accordions (`<details>`), the switcher band stays pinned under the header. Container queries where the frame narrows the canvas (`@container`, memory: laned surfaces). | — | Fixed (SBP S6, `24d3da68`) · proof → S8 |

### 7. Remediation map

| ID(s) | Priority | Prompt | Status |
| :-- | :-- | :-- | :-- |
| §2.4, §2.5 (nested treasury, importers) | P3 | SBP X1, X2 | Ruled (M10 (c), S8) · Open → X1, X2 (spec before build) |
| Playwright pricing suite | P3 | SBP S8 | Open → S8 |
| R2 (app-layer door for footprint denials) | — | — | Open (no prompt) |
| Docs sweep (findings marked fixed, #252 index line) | — | SBP Z1 | Open → Z1 |

### 8. Decision #252 flags — status index

| Flag | Topic | Ruled (FQ Part C) | Status |
| :-- | :-- | :-- | :-- |
| (d) | Hierarchical treasury | M10 (c) | Open → SBP X1 |
| (g) | Agency importers | S8 | Open → SBP X2 |

## Kept designs

### 2.4 Treasury governance — what "nested split rules" would actually require

Today one active `split_rules` row per team decides vault cut → finder → stakes
(`fn_team_split_plan`, `00001200`:106), with dust kept by the vault (#228 (F)). A Master Vault →
Department reserve → Squad contribution chain needs, at minimum: a sub-entity a share can be
addressed to (teams have no departments or squads), a rule per sub-entity, an ordering guarantee so
the plan stays deterministic, and a property test that the sum of every leaf equals the release.
That is a new money model under escrow release — the most guarded code path on the platform — and
`PRODUCT_SPEC.md` has no entry for it. **Recommendation:** do not sell it in the first agency tier;
specify it first (#252 (d)). Until then the agency tier's treasury tools are export and analytics.

**Ruled:** M10 (c) = #252 (d) → ⭐ [1] per-engagement contribution agreements on the single split
rule; no `nested_split_rules` key. **Status:** Open → SBP X1 (specify, do not build). Team money as
a whole (splits, departures, treasury, FQ M10) is FCA's (A19); this section keeps the nested-split
design.

### 2.5 Agency ingestion (importers and mounted assets)

| Piece | Exists? | Gap |
| :-- | :-- | :-- |
| Blueprint import into stages | `marketplace.service_blueprints` / stage templates exist for listings | No importer, no mapping of an external board onto stages → tickets. |
| Jira / ClickUp providers | No | Seed rows + adapters in `integrations.providers` (no schema change by design). |
| Read-only mounting of external files | Yes for cloud drives (`/files`, `PRODUCT_SPEC.md` §Assets: mounted files never count against storage) | An issue tracker's attachments are not a drive; mounting them is a new provider type. |

The brief's "zero transfer friction" claim needs a spec entry before any build — #252 (g). The build
prompts list it as a roadmap phase with a 🧑 DECISION stop, not as buildable work.

**Ruled:** S8 = #252 (g) → CSV plus ClickUp first; attachments mounted ⭐. **Status:** Open → SBP X2
(the spec entry before any build).

## Closed

Fixed, ruled with nothing to build, superseded, or compliant when audited.

- §1.1: L1, L2, L3, L4, L5, L6, L7, L8, L9, L10, L11, L12, L13
- §1.2: L14, L15, L16, L17
- §2.1: M1, M2, M3, M4
- §2.3: G1 · G2 · G3, G4, G5, G6
- §3.2: R1, R3, R4, R5, R6
- §5: D1, D2, D3, D4, D6, D9, D10, D11
- §7: #252 (a)–(m), L14, L15, L16, D11, L13, §4.2, §4.3, §4.1, D1–D10, R5, §0 row 3, Pricing Dev Context Switcher axis, §4.4, L4, L6, L7, L3, L5, §1.3, M2, M3, R6, G4
- §8: (a), (b), (c), (e), (f), (h), (i), (j), (k), (l), (m), contract rate
