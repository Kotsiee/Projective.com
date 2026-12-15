# Tech stack, project structure and visual identity

The product's technical and visual baseline. [`SYSTEM_ARCHITECTURE.md`](../../architecture/SYSTEM_ARCHITECTURE.md) and [`DESIGN_SYSTEM.md`](../../design-system/DESIGN_SYSTEM.md) extend it.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Tech Stack

Projective is engineered for maximum performance, type-safety, and developer velocity. The following
stack has been selected to support our high-trust financial architecture and modular "Virtual
Agency" logic.

| Layer | Choice | Rationale |
| :-- | :-- | :-- |
| **Runtime** | **Deno 2.x** | Secure-by-default, native TypeScript support, and zero-config workspace management. |
| **Framework** | **Fresh 2.x** | **Islands Architecture** ensures zero-JS by default for public pages with selective hydration for complex dashboards. |
| **Language** | **TypeScript** | Strict typing is non-negotiable for our $W_i$ (Workload Intensity) math and financial ledger integrity. |
| **Database** | **Supabase (PostgreSQL)** | Relational integrity for Escrow/Wallets, combined with built-in **Row Level Security (RLS)** and Realtime. |
| **Architecture** | **Modular Monolith** | Physical integration with logical isolation allows for shared types and simplified deployment. |
| **API Strategy** | **Integrated Handlers** | Deno Handlers within Fresh routes allow for "Thin Controllers" to call "Fat Services" with zero network latency. |
| **Styling** | **Pure CSS + BEM** | Native CSS nesting and variables ensure high performance without the build-step overhead of CSS-in-JS. |

### Architectural Strategy: The Modular Monolith

To avoid the complexity of microservices while maintaining clean boundaries, Projective utilizes
**Deno Workspaces**.

- **App Layer (`/apps/web`):** Handles routing, UI Islands, and API Request/Response parsing.
- **Logic Layer (`/packages/backend`):** Contains the "Source of Truth" for business logic
  (Services).
- **Type Layer (`/packages/types`):** Centralized Zod schemas and TypeScript interfaces shared
  across all workspaces to prevent drift.

---

## Libraries

Projective operates on a "Performance-First" philosophy. To maintain the leanest possible hydration
profile in our Fresh Islands, we prioritize **In-House Built Components** over generic, bloated UI
libraries. This ensures complete control over the DOM, CSS-BEM adherence, and optimal performance
for complex data-heavy views.

### 1. The Core UI Library (`@projective/ui`)

The following components are built from scratch using Preact/Signals, ensuring zero unnecessary
dependencies and full themeability:

- **Navigation & Layout:** Splitters, Steppers, Accordions, Cards, Skeletons.
- **Form Controls:** Buttons, Inputs, Time Pickers, Custom Date Pickers.
- **Feedback:** Toasts, Progress Bars, Tooltips.
- **Data Display:** Virtualized & Infinite Scrolling Tables, Grid Views, Lists.
- **File Management:** Drag & Drop File Pickers with chunked upload support.

### 2. Specialized Third-Party Integrations

While we favor in-house logic, we utilize industry-standard primitives for specialized,
high-complexity tasks, wrapped in our own **Islands Architecture** boundaries:

- **Rich Text Editing:** Powered by **Quill.js**. Wrapped to ensure proper lifecycle management
  within Preact.
- **Data Visualization:** **Tiered rendering** (resolved 2026-07-12 — see root `CLAUDE.md` "Resolved
  Decisions"):
  - **D3.js** owns scales, geometry, and path math, and renders **low-density charts as SVG**
    (crisp, stylable, accessible).
  - **Canvas2D** renders **mid-density** charts to avoid DOM bloat.
  - **PIXI.js (WebGL)** renders the **high-density "stage"** (Gantt timelines, pipeline flows, 10k+
    entities at 60 FPS), fed by the Rust/WASM geometry engine.
  - The renderer is selected automatically by a performance metric (entity count + measured frame
    budget). This supersedes the earlier "strictly Canvas-over-SVG" wording.
- **Drag & Drop:** Custom wrappers around native browser APIs to support Kanban ticket movement
  without the overhead of heavy external libraries.

### 3. Hooks & Utility Wrappers

Consistency across the monorepo is maintained through a robust layer of custom hooks located in
`@projective/shared/hooks`:

- **State Persistence:** `useLocalStorage` / `useSessionStorage` for persistent UI states.
- **Intersection Logic:** `useIntersectionObserver` for infinite scroll and lazy-loading components.
- **Financial Math:** `useWorkloadIntensity` for real-time $W_i$ calculations in the UI.
- **Presence:** there is no real-time presence hook. `usePresence` (`@projective/ui/overlay`) is an
  overlay's mount-and-exit helper, not a collaboration signal (Decision #339 (k)). Messages reach an
  open page through the chat's long-poll (§Messaging 2.E, "Live messages"; Decision #339 ruling N2).

### 4. Charting & Visualization Suite

Our charting library handles the visualization of complex timelines and financial data. All charts
are encapsulated in specialized Islands:

- **Gantt Charts:** Custom D3 + Canvas implementation for One-Off project timelines.
- **Pie/Donut Charts:** Business expenditure and budget burn-down.
- **Line/Area Graphs:** Velocity tracking and revenue projections over time.
- **Kanban Connectors:** Visual logic for "Chain Reaction" escrow locks in Pipelines (the rule itself:
  §Escrow, Wallets & Finance #2, Decision #210).

---

## Directory & Project Structure

Projective follows a Domain-Driven Design (DDD) approach within a Deno 2.x Workspace monorepo. This
structure ensures that features are encapsulated, logic is shared efficiently via local packages,
and the Fresh 2.x (Vite-based) routing remains thin and performant.

### The Unified Internal Structure (features, packages, sub-packages)

Every **feature**, **package**, and **sub-package** organizes its files into the same seven folders.
This is a template, not a mandate to create empty directories — populate the folders a unit actually
needs; the menu is fixed so any unit is navigable the same way.

| Folder | Holds |
| :-- | :-- |
| `components/` | Preact components (Pure CSS + BEM, token-only, zero/low JS) |
| `islands/` | Hydrated, interactive components (`*.island.tsx`) |
| `styles/` | Component-specific BEM CSS |
| `hooks/` | Custom Preact hooks |
| `wrappers/` | HOCs / provider wrappers |
| `types/` | TS interfaces / Zod schemas |
| `core/` | Critical logic & helpers |

### 1. Shared Packages (`/packages/*`)

```text
packages/[package]/
├── components/ islands/ styles/ hooks/ wrappers/ types/ core/   # (populate as needed)
├── [sub-package]/      # multi-export taxonomy — mirrors the same 7-folder shape internally
│   ├── components/ styles/ types/ … + mod.ts
├── deno.json           # package config + multi-export sub-paths
└── mod.ts              # entry barrel
```

Package-wide shared helpers/types live at the **package-level** `core/`/`types/`; a sub-package
(e.g. `@projective/ui/layout`) imports those and adds its own `components/`, `styles/`, etc. (See
`packages/ui/` for the reference implementation: package `core/`+`types/`, sub-packages `layout/`
and `system/`.)

### 2. Feature-Based Application Structure (`/apps/web/features/`)

To keep `/routes` thin, a "Feature Folder" pattern hosts the fat controllers; `routes/` re-exports
them. Features use the same seven folders and **may add** `routes/` (fat page components) and
`services/` (feature-specific API/logic) for this pattern.

```text
apps/web/features/[feature-group]/[sub-feature]/
├── components/ islands/ styles/ hooks/ wrappers/ types/ core/   # the unified seven
├── routes/             # (feature-only) "fat" page components
└── services/           # (feature-only) API callers / logic
```

### 3. Fresh 2.x Vite Configuration

We utilise the Fresh Vite plugin to customize the crawling behavior of our monorepo. This allows us
to treat local feature directories as sources for islands and routes, maintaining strict separation
of concerns.

```ts
/*
 * apps/web/vite.config.ts
 * Configures the Fresh 2.x Vite environment for Projective.
 */
import { defineConfig } from "vite";
import fresh from "@fresh/vite";

export default defineConfig({
	plugins: [
		fresh({
			serverEntry: "./main.ts",
			clientEntry: "./client.ts",
			// Define centralized directories for standard Fresh behavior
			islandsDir: "./islands",
			routeDir: "./routes",
			staticDir: ["static", "generated"],
			// Allow Fresh to discover islands within the features/ directory
			islandSpecifiers: [
				"./features/**/islands/*.island.tsx",
				"@projective/ui/*.island.tsx",
			],
			// Ignore folders to prevent route collisions during crawling
			ignore: [/[\\/]internal[\\/]/],
		}),
	],
});
```

### 4. Path Alias Strategy

To maintain the Strict Import Strategy, the deno.json at the root maps all workspaces. This
eliminates relative path nesting (e.g., ../../../) and ensures the UI and Backend packages are
easily accessible.

- @server/services/* -> ./packages/backend/services/*
- @projective/ui -> ./packages/ui/mod.ts
- @projective/types -> ./packages/types/mod.ts
- @features/* -> ./apps/web/features/*

---

## Visual Identity

The Projective brand is built on a "Calm Tech" aesthetic, utilizing a teal-primary palette that
invokes trust and clarity.

**Off-system surfaces:** `/features` runs under the scoped `lp-` exemption (Decision #280; `/` left
it when it became the Explore Home, Decision #349); its direction, tokens, copy and claims table live
in [`flows/LANDING.md`](../../flows/LANDING.md).

#### Logo Specifications

- **Brand Teal:** #288690
- **Brand White:** #FFFFFF
- **Aspect Ratio 1:1:** Icon-only (Favicons, Profile Placeholders).
- **Aspect Ratio 7:2:** Wordmark (Primary Header Navigation). The wordmark is "Projective" drawn as
  outlines, never live text, in a calm medium weight (never bold): Poppins at 550, its i/j dots the
  mark's bowl in miniature and one shear cut shared by `t` and `r`. The word takes the surrounding
  ink in light, dark and high contrast; the mark beside it is unchanged (Decision #668).

### Color Palette (Semantic Mapping)

While implementation utilizes HSL for dynamic delta-shifting (hover/active states), the following
Hex values define the base visual target.

#### 1. Base Surfaces (Light Mode)

- **Primary Background (#FAFAFA):** Used for the main body background to reduce eye strain.
- **Surface Layer (#FFFFFF):** Used for Cards, Headers, and Sidebar elements to create elevation.
- **Primary Teal (#288690):** Brand primary (Button Interaction Matrix tier 3) — major navigation
  active states and core workflow commits (DESIGN_SYSTEM §B.8.1, §B.4.2).
- **Success (#268C66):** Used for "Complete" status and approved submissions.
- **Warning (#D98216):** Used for "In Progress" status and time-sensitive alerts. _(Drift: the
  engine's warning seed is #F19C13 — #ca8100 light, #ed990d dark. #D98216 seeded the old amber
  accent until Decision #424 retired it. Pending a ruling, Decision #157 (c).)_
- **Danger (#D94141):** Used for "Incomplete" status, errors, and no-show claims.
- **Conversion Accent — monochrome (#191C1D fill, white ink):** Terminal financial / conversion
  commits only — a commit inside a financial or conversion flow, or the act that starts one: every
  checkout commit (Pay / Place Order), a listing's Buy now / Book / Reserve and its dialogs'
  Continue to checkout, Fund Escrow (DESIGN_SYSTEM §B.8.1 tier 1; its scope ruled, #337 E3 D-13).
  It is the page's own ink inverted — never a hue, so a commit can never be mistaken for a warning
  or a delete (Decision #424, replacing Accent Amber). The profile's Hire is teal by owner direction
  (Decision #183).

#### 2. Typography & Contrast

- **Text Main (#1A1A1A):** High contrast for primary body and headings.
- **Text Secondary (#666666):** Used for labels, descriptions, and muted info.
- **Text Disabled (#B3B3B3):** Non-interactive or pending elements.
- **Border Subtle (#E6E6E6):** Low-contrast dividers and component outlines.

#### 3. Dark Mode Targets

- **Background (#1A1A1A):** Deep neutral for the main canvas.
- **Surface Layer (#212121):** Elevated cards and navigation bars.
- **Text Main (#FFFFFF):** Maximum readability for dark backgrounds.
- **Text Secondary (#B3B3B3):** Muted contrast for secondary information.
- **Conversion Accent (#E0E3E3 fill, near-black ink):** The accent in dark mode — the inversion
  flips with the theme (DESIGN_SYSTEM §A.1.2, Decision #424).\

### Geometry & Elevation

Projective prioritizes soft, rounded geometry to maintain a friendly, professional interface.

#### Border Radius Hierarchy

- **X-Small (4px):** Checkboxes, small badges, and internal task indicators.
- **Small (6px):** Standard buttons and input fields.
- **Base (8px):** The standard "Projective Rounding"—used for most cards and dropdowns.
- **Large (12px):** Project stage containers and large modal overlays.
- **X-Large (16px):** Primary dashboard widgets and major layout containers.

#### Shadows & Depth

- **Elevation Low:** `0 2px 4px rgba(0,0,0,0.05)` — Used for standard cards to provide a subtle
  "lift."
- **Elevation Medium:** `0 4px 12px rgba(0,0,0,0.1)` — Used for hover states and sidebar headers.
- **Elevation High:** `0 8px 24px rgba(0,0,0,0.15)` — Reserved for Modals and active Popovers.\

### Interaction & Motion

Animations must be purposeful and subtle. Avoid "Cascading" or "Bounce" effects.

#### Transitions

- **Fast (150ms):** Hover states for buttons and icons.
- **Medium (250ms):** Sidebar expansion/retraction and modal entry.
- **Slow (350ms):** Theme switching and complex layout shifts (Gantt transitions).

#### Interaction Cues

- **Hover Delta:** Surfaces should lighten (Dark Mode) or darken (Light Mode) by approximately 8% on
  hover.
- **Active Delta:** Surfaces should shift by 12% on click to provide tactile feedback.
- **Focus Ring:** A 3px semi-transparent teal glow (#28869066) must be applied to all focusable
  elements for accessibility.
- **Ripples:** Applied to primary buttons only. Use a low-opacity white/teal overlay that expands
  and fades within 350ms.\

### Component Sizing

- **Header Height (48px):** Fixed height for Guest and User headers.
- **Sidebar Width (64px / 224px):** Collapsed (Icon-only) vs. Expanded (Full Label) states.
- **Input Height (40px):** Standardized vertical height for all form controls.\

### Composition rules (the anti-decoration contract)

Three rules govern how a page is assembled, and each exists because its violation was found shipping.
The enforceable detail lives in [`DESIGN_SYSTEM.md`](../../design-system/DESIGN_SYSTEM.md); they are
stated here because they are product positioning, not styling preference — Projective is a surface
people trust with money, and visual noise reads as a lack of rigour.

- **No card-in-card.** Static content — prose, stage breakdowns, scope lists, specification ledgers —
  is never wrapped in a box, and boxes never nest. Separation is spacing first, then a solid tonal
  step, then at most one hairline (§B.4, §B.9.7).
- **No tagification.** A pill or chip means "you can act on this." Categories, skills, formats,
  turnarounds and timestamps are not actionable, so they render as muted inline text separated by
  middots. Containment is reserved for controls, lifecycle statuses, required disclosures and counts
  (§B.11).
- **Hierarchy before weight.** Four typographic registers — display, section header, body, meta —
  each moving size, case and tracking together. A title is `500`, never `700`+; two adjacent elements
  at `600`+ is a hierarchy failure (§A.4).

### Accessibility Compliance

- **Scaling:** All font sizes and spacing must be defined in `rem` units to support browser zoom and
  user-defined font size increases.
- **Contrast:** The primary Teal (#288690) must be checked against Backgrounds to ensure a minimum
  4.5:1 ratio for readable text.
- **Motion Reduction:** All transitions and ripple effects must respect the `prefers-reduced-motion`
  media query by jumping directly to the final state.
