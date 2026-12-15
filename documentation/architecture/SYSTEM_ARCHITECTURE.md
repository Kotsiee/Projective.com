# System Architecture — Projective

> **Canonical technical source of truth.** This document was renamed from `brain2.md` (formerly at
> `documentation/business/brain2.md`) during the July 2026 restructure. It is the **absolute,
> binding authority** for architecture, the Islands boundary, package taxonomy, database
> conventions, security, caching, and integrations. Its business/product counterpart is
> [`documentation/business/PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) (formerly `brain.md`). If
> the two ever conflict, `PRODUCT_SPEC.md` wins on **business rules**; this file wins on
> **technical/architectural rules**. See the "Restructure Change Log" at the bottom for exactly what
> changed in the move.

## System Directives for Autonomous Agents

> **CRITICAL INSTRUCTION FOR AI AGENTS:** > You are operating within "Projective," a
> high-performance, high-trust collaborative freelancing platform. You are acting as the Lead
> Systems Architect. Read and internalize these absolute rules before executing any commands,
> scaffolding files, or modifying the codebase. Failure to adhere to these rules will break the
> modular monolith architecture.

---

### 1. Database & Schema Mutability (The Additive Rule)

- **Additive Changes Only:** You may add new columns, indexes, or constraints to support new
  features. You **MUST NOT** delete tables, drop columns, or alter existing foreign-key
  relationships (especially around Escrows, Wallets, and Stages) without explicit permission from
  the human developer.
- **The Zod Single Source of Truth (SSOT):** The `@projective/types` workspace is the SSOT. If you
  write a Supabase SQL migration, you MUST simultaneously update the corresponding Zod schema and
  TypeScript interface. The database and the `types` package must never drift.
- **JSONB Contracts:** Before querying or mutating `jsonb` columns, you must define their exact Zod
  shape in `@projective/types` to ensure runtime safety.

### 2. Architecture & The "Islands" Boundary

- **Islands are Dumb:** UI components in `islands/` or mapped via Fresh must **NEVER** import the
  Supabase client or access the database directly. They must use `fetch` to call internal API
  routes.
- **Thin Routes, Fat Services:** Fresh API routes (`routes/api/...`) are only for HTTP parsing, Zod
  validation, and Auth Guarding. All business logic, financial math, and database mutations MUST be
  abstracted into Services.
- **The `/api` HTTP layer is Hono (Decision #756 (C)(2), RT5).** A Hono app
  (`apps/web/features/http/core/`) mounted in front of Fresh's router in `main.ts` serves every
  `/api` path (`HONO_API_PREFIXES` is `["/api/"]`; RT5 switched them over one domain per commit). A
  path no file answers goes on to Fresh's router. The app reads the same `routes/api/**` handler
  files and runs the same `_middleware.ts` chain. An adapter (`fresh-context.ts`) hands each file
  the only context members the files read: `req` (the untouched Request, so webhook signatures
  still verify), `url`, `params`, `state`, `info` and `next`, plus `route` for the root middleware.
  A handler cannot tell which router called it, and `api-context.contract.test.ts` fails on any
  other member. The layer adds no logic, so routes stay thin. Hono is runtime-neutral, so RT11
  serves the same app on Node (ROUTING.md §Special files).
- **Pages and islands: Fresh, or our own layer, picked at build time (Decision #756 (C)(3), RT9).**
  `PAGE_RENDERER` is read once by `vite.config.ts` and handed to the bundles as a define of the
  same name: `fresh`, the default and what production ships until RT10, or `own`. Under `own`,
  Fresh's plugin is not in the build and its router is not in the bundle.
  - **The layer is `packages/render` (`@projective/render`).** It uses Preact's public API only:
    `render`, `hydrate`, `h`, `Fragment`, the documented `options` hooks and
    `preact-render-to-string`.
  - **Its facade (`/facade`, `/runtime`) carries Fresh's app-facing names:** `page`, `HttpError`,
    `createDefine`, `Context`, `RouteConfig`, `Partial`, `asset` and `IS_BROWSER`. The app's
    `fresh` and `fresh/runtime` imports resolve to it under `own`, so route files keep their shape
    (`facade.contract.test.ts`).
  - **The server entry is `apps/web/server.ts`.** One Hono app serves `/api` from RT5's route
    table and the pages from the same `routes/` tree (`features/http/core/page-app.ts`). It runs
    the `_middleware.ts` chain and renders `_app`, then the layouts, then the page, with the page
    rendered first, as Fresh orders it. `_error` answers an `HttpError`.
  - **An island is marked by a comment range, never a wrapper element, so no CSS changes.** The
    range is `<!--pj:island:<name>:<i>:<key>-->` … `<!--/pj:island-->`. A JSX prop is a slot,
    `<!--pj:slot:<id>:<name>-->` … `<!--/pj:slot-->`, and a slot no island rendered is a
    `<template id="pj-slot-…">`.
  - **Islands boot from one module per page.** The page's boot module lists only the islands that
    rendered. Props travel in Fresh's serialiser format, adapted with its MIT notice
    (`core/serialize.ts`). The boot module mounts each range with `render()` over a root fragment,
    as Fresh does (`core/boot.ts`, Decision #760 (c)). `hydrate()` waits until the hydration walk
    finds no server/client difference.
  - **Client navigation is the layer's own under `own` (`core/navigation.ts`, Decision #761, RT10
    step 1).** A `<Partial name>` writes `<!--pj:partial:<name>-->` … `<!--/pj:partial-->`, and the
    page reads each range back as a `PartialHost` (`core/revive.ts`), its own root or, as on every
    surface here, part of the `DesignSystemRoot` island's slot. The runtime takes the clicks Fresh's
    takes (a plain primary click on a same-origin `<a>` whose nearest `f-client-nav` is not
    `"false"`), pushes `{fClientNav, index, scrollX, scrollY}`, fetches the address with
    `?fresh-partial=true`, merges the answer's `<head>` and swaps each named partial, so a keyed
    island remounts and an unkeyed node is kept. A partial answer carries no boot script: its
    `X-Partial-Id` header names a `<script id="pj-partial-<id>">` holding the build id, the
    islands' chunks and the props. A failure, an answer from another build or one with none of the
    page's partials reloads the page; a redirect to a page without them is followed. Back and
    Forward swap and restore scroll, and reload while the first `[f-client-nav]` reads `"false"`
    (a surface's hold). `apps/web/utils/client-nav.ts` and `partial-swap.ts` steer either runtime
    unchanged.
  - **The Vite plugin is `projectiveIslands()` (`/vite`).** It owns:
    - island discovery: `discoverIslands`, `isDevToolsIsland` and `normalizeModuleIds` moved in,
      and Fresh's build reads the same list;
    - one client entry per island plus the boot module, with `preserveEntrySignatures: "strict"`;
    - `virtual:pj-assets`, the per-island CSS;
    - dev SSR through Vite inside the Hono app;
    - static files with the `Cache-Control`, `ETag` and content types Fresh's `staticFiles()` gives.
  - **Two dev-only scripts check the layer against Fresh.** `deno task page:parity` builds both
    renderers side by side (`PAGE_BUILD_OUT_DIR`, under `apps/web/_fresh/parity/`). It asks every
    page route of each, guest and signed in, and diffs the answers. `deno task hydration:walk`
    loads routes in Chromium. It checks that every island mounts, that the listeners and console
    errors match Fresh's, and where the DOM after `hydrate()` differs from the DOM after
    `render()` (three kinds today, Decision #760 (c)); `--hydrate-gate` makes any of them fail it.
- **Deno 2.x Workspaces:** Strictly use defined path aliases. The UI layer is consolidated under
  `@projective/ui` with multi-export sub-paths grouped into **seven professional taxonomies**:
  `@projective/ui/layout` · `/navigation` · `/fields` · `/display` · `/feedback` · `/overlay` ·
  `/utils` (declared in `packages/ui/deno.json`; see
  [`documentation/design-system/DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md) for the full
  component roster per sub-path). The earlier atoms/charts/data/time/files/system split and the bare
  `@projective/fields` · `charts` · `data` · `time` · `files` · `utils` aliases are **deprecated
  shims** pending consumer migration. App-side use `@server/services`, `@features/*`. Never use
  relative path traversal (`../../../`) across workspace boundaries.
- **Node mirrors of the workspace (Decision #756, RT4):** `deno.json` stays the source of the
  aliases and the members. Node tooling (tsc, Vite without Fresh's resolver, Vitest) reads mirrors
  of them:
  - each member's `package.json` (`name`, `version`, `exports`) and the root `workspaces`;
  - the root and per-member `tsconfig.json` `paths`;
  - the root `vitest.config.ts`, whose `resolve.alias` is generated from `deno.json` at load by
    `packages/backend/core/workspace-alias.ts`.

  `packages/backend/core/workspace-alias.contract.test.ts` holds the mirrors equal.

  `deno task test:node` runs `test:unit`'s files under Vitest on Node through that config. It
  names `node`, since a bare `vitest` in a deno task runs under Deno's Node compatibility. It is
  not a gate: `deno task test` stays the gate until RT11. `vitest.setup.ts` gives each file what
  `deno test` gives it (RT8): a `fetch` that reads `file:` URLs, `globalThis` as an EventTarget,
  in-memory Web Storage, and `import.meta.resolve` of the workspace aliases. `--mode e2e` runs the
  browser specs under `apps/web/tests/e2e` instead, one file at a time and with no timeout. What
  still fails on Node waits on RT10 (Fresh in a file's import graph) or RT11, as their status lines
  in `PLATFORM_MIGRATION_BUILD_PROMPTS.md` record.

  npm dependencies live only in `package.json`, at exact versions, in the root and in each member
  whose code imports them; Deno 2 reads them natively. Their `$comment` lines stay in the root
  `deno.json`. `jsr:` imports stay in `deno.json` and are mirrored as `npm:@jsr/…` aliases
  (`.npmrc` maps `@jsr` to npm.jsr.io), except `fresh` and `@fresh/*`, which stay Deno-only until
  RT10. `deno.lock` and `package-lock.json` resolve every package to the same version. The root
  `deno.json` sets `compilerOptions`, so Deno never type-checks from a `tsconfig.json`: those files
  belong to Node tooling alone.

  Every `deno task` has a root `package.json` script of the same name (RT8). A script that runs a
  TypeScript file runs it through tsx (a root devDependency; `$comment:tsx`), which resolves the
  `tsconfig.json` `paths` above. Scripts reach their runtime through `scripts/script-runtime.ts`:
  `node:` built-ins for the entry-point test, `.env` loading by `@std/dotenv`'s rules, file reads
  with Deno's error names, and child processes. Its `runCommand` still calls `Deno.Command` on Deno,
  until RT11 (Decision #756 (E)(g)): Deno's `node:child_process` reads the whole environment, which
  the narrow `--allow-env` grants refuse. `dev`, `dev:mock`, `build` and `preview` hand over to
  their deno task until RT10, and `serve`, `check`, `lint` and `fmt:check` until RT11. `test:unit`
  and `test:node` are `vitest run`, and the `test:e2e` scripts `vitest run --mode e2e` over their
  specs. Node enforces no `--allow-*` flag, so each script's header states the reach its deno task
  grants. A script that loads the backend's cache needs Node 24 or later (`Promise.try`).

### 3. UI, Styling & Reactivity

- **Pure CSS & BEM Only:** Do not use Tailwind CSS, styled-components, or inline styles. You must
  write Pure CSS using strict **BEM (Block Element Modifier)** conventions.
- **Variable Mapping:** Always utilize the global CSS variables defined in the themes folder (e.g.,
  `var(--primary)`, `var(--field-bg)`). Use `calc()` and `color-mix()` for dynamic states.
- **Theming-engine exception (Material You):** `@material/material-color-utilities` is an
  **approved, explicitly-scoped exception** to the "zero UI-library dependencies" rule. It may be
  used **only** by the theming engine (`packages/ui/system/`) to generate contextual tonal palettes
  from seed colors; it must **never** be imported by an individual component. Its output is written
  into the same `--*` CSS custom properties components already consume, so the component layer stays
  library-agnostic. See
  [`documentation/design-system/DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md) §2 for the
  integration path. No other UI/CSS framework (Tailwind, styled-components, MUI, etc.) is permitted.
- **Signal First:** Use `@preact/signals` (`useSignal`, `useComputed`, `effect`) for all local state
  management to bypass the Preact VDOM. Avoid standard React `useState` or `useEffect` unless
  interacting with external, non-reactive DOM libraries (like QuillJS or Canvas).
- **No card-in-card.** Static content is never boxed and boxes never nest. Separate with asymmetric
  spacing, then a **solid** tonal step (`--bg` → `--surface-1` → `--surface-2`), then at most one
  `--hairline`. A region background is never a translucent colour — an alpha wash is unmeasurable,
  compounds when nested, and invites an outline to rescue it
  ([`DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md) §B.4, §B.9.7).
- **No tagification.** Containment asserts interactivity. Non-actionable metadata (categories,
  skills, formats, turnarounds, timestamps) renders as inline `--text-secondary` text separated by
  middots — never a pill, chip, tag or badge. Containers are reserved for controls, lifecycle
  statuses, required disclosures and counts (§B.11).
- **`backdrop-filter` is functional, not decorative.** Permitted only on viewport-pinned top bars,
  floating mobile sheets/scrims, and marks sitting on arbitrary photography — and always on a
  `::before` underlay, never on the element, which would re-base every `position: fixed` descendant
  (§B.4.3, §B.10).
- **Hierarchy is four registers, not five weights.** Display / section header / body / meta, each
  moving size, case and tracking together. A heading is never `--fw-bold` or heavier; a changing
  figure is always `tabular-nums` (§A.4).
- **Screen sharing mode is a pre-paint overlay, not a permission (Decision #297).** It is carried
  by `<html data-screen-share="active">` and painted from the first byte on every route, standalone
  ones included (§State Hydration → Screen sharing mode). Sensitive output uses the four
  `ui-obscure` treatments (mask · solid · blur · omit, `DESIGN_SYSTEM.md` §B.14), never a bespoke
  hide. `filter: blur()` is bound by the same rule as `backdrop-filter` above: it makes its element
  the containing block for `position: fixed` descendants. So it goes on a media element inside a
  clipping frame, never on a container that renders overlays. It never nests inside another blur
  or a glass layer, and never runs per item on a dense surface (`KanbanBoard`, `GanttChart`,
  `DataTable`, card grids), which substitute the BlurHash placeholder instead.

### 4. Security & Environment Variables

- **Zero Trust Variables:** When writing `.env.example` files, documentation, or placeholder code
  for third-party integrations (Stripe, Google OAuth, Supabase), always use `XXXX-XXXX` as the
  placeholder value. Never hallucinate or insert real API keys.
- **RLS Awareness:** Always assume Row-Level Security (RLS) is active. When writing queries in
  Services, ensure they are executed in the context of the authenticated user's JWT unless executing
  a specific administrative Edge Function.

### 5. Code Quality & Output Format

- **JSDoc Mandatory:** All exported interfaces, classes, services, and complex functions must be
  fully documented using JSDoc.
- **Regions:** Group logical sections of code (Imports, State, Helpers, Lifecycle) using
  `// #region [Name]` and `// #endregion`.
- **No Meta-Comments:** Do not leave comments like `// I fixed this bug` or
  `// Added per user request` in the source code. Keep your reasoning in the chat output.

> **AGENT ACKNOWLEDGEMENT:** If you understand these rules, proceed with your instructions using
> Deno 2.x, Preact, and Supabase best practices.

### 6. SOLID Principles

The system follows SOLID principles to ensure modularity and ease of testing.

- **Interfaces:** We use strict TypeScript interfaces (e.g., `ValueFieldProps<T>`, `BaseFieldProps`)
  to define contracts for component props and state.
- **Single Responsibility:** Logic is separated between **Islands** (UI/Interaction),
  **Controllers** (API Routes), and **Services** (Business/Data logic).
- **Dependency Inversion:** Components depend on generic interfaces (like `DateValue` or
  `SelectOption`) rather than specific implementation details.

---

## Packages

### Fields

This package provides the capabilities of a full input field library like PrimeNG for Angular but
built natively for Deno Fresh 2.x. It utilizes Preact Signals for ultra-fine-grained reactivity and
a specialized interaction hook to track focus, blur, and dirty states across all components.

#### Design Philosophy

- **BEM Styling:** All components follow strict BEM naming conventions.
- **Theme Integration:** Maps directly to `variables.md` HSL logic (e.g., `--field-bg`,
  `--field-border-focus`).
- **Signal First:** Every `value` prop accepts either a raw type or a `Signal<T>`.
- **Composition:** Complex fields are composed of `LabelWrapper`, `MessageWrapper`, and
  `EffectWrapper`.

#### Components

**DatePicker (DateField)** Select a date from a custom-made calendar where a user can click on the
header to view different scopes (days, months, years, decades).

- **Use Cases:** Birthdays (Single), Booking periods (Range), Event scheduling (Multiple).
- **Options:**
  - `variant`: `'popup' | 'inline' | 'input'`.
  - `selectionMode`: `'single' | 'multiple' | 'range'`.
  - `format`: Custom format strings (e.g., `dd/MM/yyyy`).
  - `minDate/maxDate`: Restrict selectable range.
- **Design:**
  - **Text input:** Shows formatted date; includes a calendar icon adornment.
  - **Popup:** Uses `Popover` to display the `Calendar` component.
  - **Header:** Prev/Next arrows with a title that switches scope (Day -> Month -> Year) on click.

**TimePicker (TimeField)** Select a time (Hours, Minutes) from a custom-made clock interface.

- **Use Cases:** Appointment slots, reminder settings.
- **Options:**
  - `selectionMode`: `'single' | 'multiple'`.
  - `variant`: `'popup' | 'inline'`.
- **Design:**
  - **Header:** Digital display with AM/PM toggle. Toggling AM/PM updates the 24-hour underlying
    `DateTime` value.
  - **Body:** A vector clock face. Clicking an hour automatically transitions the view to minutes
    for single-select mode.
  - **Logic:** Uses `getAngleValue` and `getPosition` utils to map pointer coordinates to time
    increments.

**DateTimePicker** A unified picker for selecting the date then the time within the same popup
interface.

- **Use Cases:** Log entries, future-dated posts, flight arrivals.
- **Design:**
  - **Tabs:** A dual-tab header in the popup allows switching between 'Date' and 'Time' views.
  - **Workflow:** Selecting a date automatically flips the tab to the 'Time' view for a streamlined
    UX.

**TextField** Single or multi-line text input with comprehensive state tracking and adornment
support.

- **Use Cases:** Usernames, passwords, descriptions, numeric inputs.
- **Options:**
  - `type`: `'text' | 'password' | 'email' | 'number' | 'tel' | 'url' | 'search'`.
  - `multiline`: Converts the input to a `textarea`.
  - `showCount`: Displays a character counter relative to `maxLength`.
  - `prefix/suffix`: Accepts `JSX.Element` or strings (e.g., currency symbols or action icons).
- **Design:** Uses `AdornmentWrapper` for icons and `EffectWrapper` to render the animated focus
  rings and ripple effects.

**CodeField** _Note: Implementation pending._ Designed for OTP (One-Time Password) or product key
entry.

- **Use Cases:** 2FA verification, license entry.
- **Design:** A series of single-character boxes.
- **Logic:** Focus management automatically shifts to the next index on `input` and returns to the
  previous index on `backspace` (if the current field is empty).

**SliderField** Allows for selection between ranges using single or dual handles.

- **Use Cases:** Price range filters, volume/intensity controls, logarithmic scale data.
- **Options:**
  - `range`: Enable dual handles for `[min, max]` selection.
  - `scale`: `'linear' | 'logarithmic'`.
  - `marks`: Boolean or `SliderMark[]` to show ticks and labels.
  - `snapToMarks`: Forces values to align with defined marks.
  - `vertical`: Switches orientation.
- **Design:** Pure CSS track with `PointerEvent` based handle tracking to ensure smoothness on
  mobile and desktop.

**DropdownField (SelectField / ComboboxField)** A powerful selection component supporting search,
grouping, and virtualization.

- **Use Cases:** Country selection, category tagging, complex relationship mapping.
- **Options:**
  - `multiple`: Enables multi-select with chip rendering.
  - `searchable`: Filters the option list based on input.
  - `groupSelectMode`: `'value'` (selects the group itself) or `'members'` (selects all children).
  - `displayMode`: `'chips-inside' | 'chips-below' | 'count' | 'text'`.
- **Design:** Nested menu rendering with `depth` tracking for multi-level hierarchies. Includes an
  'Action Bar' for 'Select All' functionality in multi-mode.

**SwitchField** _Note: Implementation pending._ A toggle switch for binary states.

- **Use Cases:** Setting toggles, "Remember Me," feature flags.
- **Design:** A pill-shaped track with a sliding thumb. Supports icons inside the thumb or track.
  Uses ARIA `role="switch"`.

**RichTextField** QuillJS enabled editor with support for Markdown and Delta formats.

- **Use Cases:** Content management, formatted descriptions, email drafting.
- **Options:**
  - `outputFormat`: `'delta' | 'html' | 'markdown'`.
  - `toolbar`: `'basic' | 'full' | custom[]`.
  - `onImageUpload`: Intercepts image insertion to handle server-side uploads via a Service.
- **Design:** Integrated with `QuillParser.ts` for real-time conversion between Delta and Markdown.

**TagField (TagInput)** Input field for managing an array of string tags.

- **Use Cases:** SEO keywords, user interests, grouping labels.
- **Design:** Renders tags as removable chips inside the input container.
- **Logic:** Adds tags on `Enter` or `,` keys. Prevents duplicates and handles
  backspace-to-delete-last functionality.

#### Wrappers

**AdornmentWrapper** Provides standard positioning and hit-areas for prefixes and suffixes within
fields. It handles `onClick` events for interactive icons (e.g., password visibility toggles).

**EffectWrapper** The visual engine for the field's interactive states. It manages:

- **Focus Rings:** Animated borders that respond to `interaction.focused`.
- **Ripples:** Material-inspired pointer feedback.
- **Disabled State:** Visual overlays to prevent interaction.

**FileDropWrapper (GlobalFileDrop)** A layout-level wrapper that turns an entire page or a specific
container into a dropzone.

- **Design:** Remains invisible until a `dragenter` event occurs on the `globalThis`, at which point
  it displays a high-contrast overlay.

#### Hooks

**useInteraction** The core state tracker for every field.

- **Functionality:** Returns signals for `focused`, `hovered`, `active`, `dirty`, and `touched`.
- **Usage:** Essential for triggering validation messages and "floating" label animations.

**useFieldState** Manages the synchronization between external props (Signals or raw) and internal
component state.

- **Functionality:** Handles `defaultValue`, manages `error` messages, and provides a `validate()`
  function that checks `required` status and custom Zod schemas.

**useFileProcessor** A non-visual hook for handling file pipelines.

- **Functionality:** Manages a `processingQueue`. It takes a list of `FileProcessor` objects (e.g.,
  an image resizer) and applies them sequentially to files added via `FileDrop`. Malware scanning is
  never a client processor; it is server-side (§Storage Lifecycle, #340 (h)).

**useCurrencyMask** Transforms a numeric signal into a localized currency string.

- **Functionality:** Handles formatting on blur (e.g., `1200` -> `$1,200.00`) and unmasking on focus
  (e.g., `$1,200.00` -> `1200`) to allow easy numerical editing.

---

### Data

This package provides a robust infrastructure for handling lists, grids, tables, and masonry layouts
with infinite scrolling. It separates the concerns of data fetching (`DataSource`), state management
(`DataManager`), and spatial layout (`Virtualizer`).

#### Core Architecture

**DataSource** The abstract contract for data retrieval.

- **RestDataSource**: A concrete implementation for JSON APIs. It includes built-in TTL caching to
  prevent redundant network requests and a `getMeta()` method for pre-fetching total record counts.
- **Normalization**: Automatically transforms raw API shapes into a `NormalizedItem` which tracks UI
  states like `selected` and `isSkeleton` separately from domain data.

**DataManager** The central "brain" of the package. It tracks which ranges of data are currently
loaded and which are "gaps."

- **Gap Detection**: When the virtualizer requests a range (e.g., items 100-150), the manager checks
  its internal cache and only triggers fetches for missing segments.
- **Batching**: Utilizes `@preact/signals` `batch()` to ensure that loading multiple data chunks
  only triggers a single UI render.

**Virtualizer / MasonryVirtualizer** Engines that calculate which items intersect the current
viewport.

- **1D Virtualizer**: Used for Lists, Tables, and Grids. Supports variable row heights via
  `ResizeObserver`.
- **2D MasonryVirtualizer**: Uses a "Shortest Column First" algorithm and binary search to find
  visible items in a non-linear grid.

#### Components

**DataDisplay** A polymorphic entry point that acts as a controller for all display modes.

- **Use Cases**: The primary component for any collection of data.
- **Modes**:
  - `list`: Standard vertical stack.
  - `grid`: Responsive tile layout with native CSS grid rows.
  - `table`: Column-based data with sorting and resizing.
  - `masonry`: Pin-style layout for variable height content.

**Carousel** A high-performance, touch-ready slider.

- **Features**: Supports autoplay, circular looping, and "page" based pagination dots.
- **Design**: Uses a GPU-accelerated `translate3d` track. Only renders items near the viewport
  (buffer zone) to keep the DOM light.
- **Interactions**: Implements a custom Pointer Event engine for unified mouse and touch swiping.

**ChatList** A specialized display optimized for real-time messaging.

- **Features**: Optimistic UI support and scroll anchoring.
- **Scroll Anchoring**: Automatically keeps the user "locked" to the bottom when new messages
  arrive, or preserves their position when loading historical messages from the top.

**Table** A complex data grid for administrative interfaces.

- **Features**: Virtualized rows, sortable columns, and draggable column resizing.
- **Design**: Uses a `Header` and `TableRow` split to allow for fixed header positioning while the
  row body remains virtualized.

#### Hooks

**useVirtual / useMasonryVirtual** Hooks that bind the spatial engines to the DOM.

- **Ref Tracking**: Provides a `measureElement` callback to be attached to items, allowing the
  engine to learn the "real" height of content after it renders.

**useSelection** A headless logic hook for managing single, multi, and range selection
(Shift+Click).

- **Logic**: Automatically handles `Ctrl/Meta` and `Shift` key modifiers to calculate selected key
  sets.

**useScrollAnchoring** A low-level hook that monitors `scrollHeight` changes to prevent visual
jumping during asynchronous data loading.

#### Design Patterns & Preferences

**CSS & BEM**

- All components import local `.css` files (e.g., `carousel.css`, `list.css`).
- Uses BEM naming: `.data-carousel__track--dragging`, `.data-grid__card--selected`.
- Highly dependent on CSS variables for layout: `--carousel-visible-count`, `--gap`.

**Reactivity**

- Prefers `@preact/signals` for performance-critical values like `scrollTop` and `dragOffset` to
  bypass the Preact VDOM where possible.
- Uses `useComputed` to derive responsive widths from `containerWidth` signals.

**SOLID Principles**

- **Interface Driven**: Heavily utilizes TypeScript interfaces for prop definitions
  (`DataDisplayProps`, `CarouselOptions`) and state containers (`Dataset`).
- **Open/Closed**: The `DataSource` can be extended to support GraphQL, Supabase, or LocalStorage
  without changing the UI components.

---

### UI

This package provides a comprehensive set of modular UI components and layout patterns for the
Projective platform. It follows atomic design principles, ensuring that components are reusable,
maintainable, and easily testable.

#### Design Philosophy

- **Pure CSS + BEM:** Strict BEM naming conventions are used for all styling, ensuring
  predictibility and preventing style leaks.
- **Variables First:** Leveraging the CSS variable architecture defined in
  `apps/web/styles/themes/variables/`, components are fully dynamic and themeable.
- **Atomic Design:** Components are built from the bottom up, with higher-level components
  (molocules/organisms) composed of atomic elements.
- **Accessibility (ARIA):** A first-class citizen, ensuring all interactive elements provide correct
  roles, labels, and state information to assistive technology.

#### Overlay & Popup System

Projective implements a robust overlay system for managing modals, drawers, and context-sensitive
popups. To ensure proper layering (z-index) and focus management, all overlays utilize a portal
pattern, rendering content outside the main application flow.

The architecture separates the visual structure (layouts) from the interactive management (islands).

##### Overlays

**Modal** A centered overlay element that blocks user interaction with the main content until
explicitly dismissed.

- **Use Cases:** Confirmation dialogs, forms within popups, displaying critical notifications.
- **Interaction (Modal Island):**
  - Must trap focus inside the dialog when open (using ARIA `dialog` role).
  - Must support closing via the `ESC` key.
  - The backdrop is interactive to dismiss unless a critical action is required
    (`forcedDismissProps`).

**SlideIn (Drawer)** An overlay panel that slides in from the edge of the viewport.

- **Use Cases:** Side navigation menus, secondary content panels, advanced filters.
- **Options:**
  - `position`: `'left' | 'right'`. Controls the origin of the animation and visual attachment.
- **Design:** Follows strict BEM formatting with modifiers for directional positioning
  (`.drawer--left`, `.drawer--right`). Utilizes variables for consistent transition timing
  (`--medium`) and backdrop colors.

**MobilePopup (Bottom Sheet)** A specialized popup designed for mobile contexts that slides up from
the bottom of the screen.

- **Use Cases:** Moblie navigation, action menus, detailed item views. The mobile popup can be
  configured to dynamically replace both Modals and Side Panels when the viewport width is below a
  specific breakpoint (typically 768px).
- **Design (from reference image `image_592d48.png`):**
  - This component mimics the Apple mobile popup design.
  - It features a rounded container and a prominent visual grab handle ("bar") at the top.
  - Its internal structure is organized with distinct headers (e.g., 'X' close button), content
    areas with varied fields (e.g., 'Name' TextField, 'Time' segmented control, 'Send invites'
    Toggle), and action buttons (e.g., 'Cancel', 'OK').
- **Interaction (BottomOverlay Island):**
  - The height is adjustable by dragging the grab handle at the top of the popup.
  - Must utilize Pointer Events to track dragging interaction.
  - Uses Preact Signals to update the dynamic height (CSS `height` property) in real-time.
  - Sliding to a minimum threshold should auto-dismiss the popup with a smooth animation.

##### Overlay Implementation & State

**`OverlayManager` Island:** A centralized island component responsible for managing the stack of
all active overlays on a page. It provides a signal-based API for other components to register their
request to open an overlay.

**`Modal` & `Drawer` & `MobilePopup` Islands:** These islands are the interactive containers for the
respective overlay types. They manage the internal state of the popup, including focus trapping,
keyboard handling, and pointer event tracking for the draggable elements (e.g., MobilePopup handle).

**Layout Components (Web):** Simple, stateless layout components (e.g., `ModalLayout`,
`DrawerLayout`) are used within the islands to provide structure to the content (Header, Body,
Footer) without introducing client-side logic.

#### Core Component Library

The `@projective/ui` package also contains standard atomic components following the same strict
design patterns and variable architecture. The **authoritative design-system spec** — the token
contract, the consolidated `@projective/ui` sub-path taxonomy, the `<DesignSystemProvider>` context
engine, and the per-component state/variant matrices — lives in
[`documentation/design-system/`](../design-system/DESIGN_SYSTEM.md) and the root `CLAUDE.md` "Design
System & Component Architecture" guardrails. Treat those as the source of truth for the component
layer; this section stays a narrative overview, not a duplicate of the matrices.

##### Visual Components

**Icon** A component for rendering vector icons consistently.

- **Use Cases:** Adding visual context to buttons, menus, or notifications.
- **Options:** `variant`, `size`, `spin`, `colour` (mapped to semantic tokens like `--on-surface` or
  `--primary`).

**Button** A highly versatile component for initiating actions.

- **Use Cases:** Submitting forms, closing modals, initiating network requests.
- **Options:**
  - `variant`: `'primary' | 'secondary' | 'danger' | 'ghost' | 'text'`.
  - `effect`: `'ripple' | 'press'`.
- **Styling:** Utilizes CSS `calc()` for dynamic sizing and HSL logic for dynamic colour shifts on
  hover and active states (as defined in `colour.css`).

**Avatar** Renders a visual representation of a user.

- **Use Cases:** Profile sections, message senders, team members.
- **Features:** Auto-generates initial avatars if no image is provided, supports presence indicators
  (online/offline).

##### Data Display Components

**Badge** Renders small status indicators or notification counts.

- **Use Cases:** Displaying status (`primary`, `success`, `danger`, `warning`), showing message
  counts.

#### Layout Components

Atomic layout components are designed using native CSS Grid and Flexbox with variables for
consistent spacing and alignment.

**Grid**

- A pure CSS implementation for generating responsive grids with customizable columns, gaps
  (`--gap`), and alignment options.
- Does not require JavaScript/Islands.

**Flex**

- A flexible layout container providing properties for `direction`, `justify`, `align`, `gap`, and
  responsiveness directly via CSS classes or data attributes.

**Typography** A set of components (`H1-H6`, `P`, `Text`, `Label`, `Subtext`) that standardize font
sizes, families (`--font-sans`), and line heights based on the global variable configurations.

---

### Charts

This package provides high-performance data visualization tools ranging from project management
(Gantt/Kanban) to analytics and freelancer-specific scheduling (Calendar).

#### Visualization Strategy

1. **Hybrid, tiered rendering** (resolved 2026-07-12 — see root `CLAUDE.md` "Resolved Decisions"):
   Preact/HTML for UI controls and headers (accessibility, styling). For the data "stage" the
   renderer escalates by density: **D3.js** for scale/geometry math + **low-density SVG**;
   **Canvas2D** for mid-density; **PIXI.js (WebGL)** for the high-density stage (thousands–100k+
   entities at 60 FPS), fed by the Rust/WASM geometry engine. Selection is automatic on a
   performance metric (entity count + frame budget).
2. **Theme Bridging:** A specialized `theme-bridge.ts` utility synchronizes CSS variables (HSL) from
   the `variables.md` context into Hex values for Canvas rendering, ensuring perfect theme
   consistency.
3. **Signal-Driven:** All interactions (scrolling, zooming, selection) are handled via
   `@preact/signals` to bypass the VDOM for high-frequency updates.

#### Components

**GanttChart** A specialized tool for project timelines and stage management. **Implemented** as
`@projective/ui/gantt` (root `CLAUDE.md` §8 Decision #91) — the `Gantt` island.

- **Design:**
  - **Left List:** HTML-based `GanttTaskList` (`gantt/components/GanttTaskList.tsx`) for rich
    interactions and BEM styling; its rows are in normal flow and virtualized by lane window, and the
    hovered lane grows by the store's `expandPx` so the DOM list and the canvas shift together.
  - **Timeline:** ONE immediate-mode Canvas2D viewport (`gantt/islands/Gantt.tsx` + the pure
    `core/gantt-paint.ts`) supporting infinite horizontal scrolling (a linear day axis two centuries
    each way, virtualized by date offset) and vertical scrolling bounded by the lanes. Every gesture
    is resolved by mapping the pointer into content space and asking `core/layout.ts`'s
    `hitTestItems` what is there. A parallel, visually-hidden accessible layer carries the same
    items as real controls. A WebGL/PIXI tier is the documented escalation above ~1,000 nodes and is
    not built; the theme bridge already returns the numeric hex that tier would take.
  - **Header:** Dynamic "Tiered" header (`GanttHeader`, `core/time-scale.ts` — seven tiers from
    `year/quarter` to `day/hour`) that adapts as you zoom via the footer rig's slider or
    `Ctrl+Wheel`, cursor-anchored, with ticks generated through the calendar's zoned-time matrix so a
    23-hour DST day is 23 hours wide.
- **Features:** Supports milestones (an instant drawn as a diamond, never a box), task dependencies
  (elbowed links via `dependencyPath`), progress tracking (a strip along the bar's base; `null` is
  "no progress channel", a different fact from `0`), drag-to-create on empty lane space,
  drag-to-move, a built-in anchored popover (a bottom-sheet drawer below `--bp-md`), fly mode on a
  middle click, and native pinch-to-zoom.

**AnalyticsDisplay** A polymorphic container for data visualization that allows users to swap
between chart types without reloading data.

- **Components:** `PieChart`, `BarChart`, `LineChart`, `AreaChart`.
- **Logic:** Uses an internal `D3Orchestrator` to calculate paths and scales. The UI renders these
  as either SVG for simple charts or Canvas for datasets exceeding 1,000 points.
- **Interchangeability:** Similar to `DataDisplay`, it accepts a unified dataset and a `view`
  signal.

**Wallet analytics (app-side, Decision #152)** — `/wallet/analytics` is the low-density SVG tier
built in the feature, not a package primitive: `apps/web/features/wallet/core/chart-geometry.ts`
turns the server's series into `d3-scale` / `d3-shape` geometry (a diverging money-in / money-out area
with a net line on ONE y-scale, a dated release axis), drawn in a fixed viewBox the SVG stretches to
its box (`preserveAspectRatio="none"` + `vector-effect: non-scaling-stroke`) so it renders on the
server with no measurement; axis labels, the crosshair and its dots are HTML placed by the same
ratios. Every chart is `aria-hidden` beside a readable twin (a keyboard crosshair with a polite
readout, a visually hidden table, an ordered list). The series is summed in the database per calendar
bucket in the viewer's zone (`finance.ledger_flow`); no figure is ever derived from a coordinate.

**Calendar (Session Planner)** A "Google/Teams Style" calendar optimized for freelancers managing
session-based work.

- **Design:**
  - **Views:** Day, Week (Multi-column), and Month grid.
  - **Session Focus:** Built-in support for "Session" blocks which include client data, location,
    and payment status.
- **Interactions:** Drag-to-create sessions, resize to adjust duration, and "ghosting" for
  overlapping session detection.

**KanbanBoard** A board that balances Trello's visual simplicity with Azure DevOps' functional
power.

- **Design:** Column-based layout with horizontal scrolling and vertical virtualization within
  columns.
- **Power Features:** - **Swimlanes:** Group columns horizontally by priority or assignee.
  - **WIP Limits:** Visual indicators when a column exceeds its Work-In-Progress capacity.
- **Interaction:** Uses standard Pointer Events for drag-and-drop, updating the backend via a
  `KanbanService` on drop.

#### Core Architecture

**GanttStore (Signal Store)** — `gantt/core/gantt-store.ts`, `createGanttStore()`. Manages the
state of one chart instance as `@preact/signals`: `scrollX`/`scrollY`, `pxPerDay` (the time scale),
`rowScale`, the viewport metrics, `hoverId`/`hoverLane`/`expandPx`, `focusId`/`selectedId`, the pan
and fly flags; and the computed `tier`, `visibleRange`, `contentH`. It owns the time-to-pixel map
(`xOf`/`msAtViewX`, `x = (ms − origin) / DAY × pxPerDay`) used by every child, the cursor-anchored
`setZoom`/`zoomBy`, `fitRange`, `centerOn` and `reveal*`. Writes are synchronous, so the geometry is
always correct before any frame is asked for.

**GanttManager (The Orchestrator)** — realised as two hooks rather than a class, because the stage
is Canvas2D and there is no PIXI `Ticker` to coordinate: `useGanttViewport` owns the gesture map
(wheel · pan with momentum · fly mode · the zoom spring · pinch · keyboard) and writes the store;
`useGanttCanvas` paints the scene synchronously in a layout effect and re-paints on resize, DPR,
theme or accent-set change. The canvas twin of the DOM lever physics (`joystickVelocity`) drives fly
mode. Every rAF loop is decoration over geometry the store has already settled.

**ThemeBridge** — `gantt/core/theme-bridge.ts`, `readGanttPalette()`. A critical utility that forces
the browser to evaluate CSS `calc()`, `var()` and `color-mix()` statements, returning resolved
colours (and `cssColorToHex` for a numeric Hex code) for the Canvas engine. It reads a hidden swatch
subtree (`GanttProbe`) through `getComputedStyle` — one swatch per rule, row, link, focus-ring and
per-ACCENT token the data names — and is re-run on any root theme write (`data-theme`,
`data-contrast`, `data-cvd`, `data-font`), so that when `--primary` changes the canvas tasks update
their colour instantly, and the a11y overlays reach the canvas at all.

---

### WASM

The `@projective/wasm` package acts as the performance engine for the Projective platform. By
utilizing Rust compiled to WebAssembly, we achieve near-native execution speeds for
compute-intensive tasks, ensuring the "Projective" experience remains fluid even under heavy data
loads.

#### Core Capabilities & Examples

Beyond basic media handling, WASM is integrated into the following platform-critical workflows:

**1. Media & File Optimization**

- **Image Resizer:** Real-time client-side downscaling of avatars and project attachments before
  Supabase upload to save bandwidth.
- **File Compression:** Transparent GZIP/ZSTD compression for large document uploads within the
  `FileDropWrapper`.
- **Video/Audio Handling:** Frame extraction for video thumbnails and Opus/Vorbis compression for
  audio messages to ensure low-latency playback.

**2. Data & Search Performance**

- **Fuzzy Search Engine:** Powering the `DropdownField` and `DataDisplay` search logic. It enables
  sub-millisecond fuzzy matching across 10,000+ items, which is critical for complex relationship
  mapping.
- **High-Speed Validation:** Offloading massive Zod-like schema validations for large JSON payloads,
  preventing UI "jank" during data ingestion.
- **Diffing Algorithms:** Calculating differences in `RichTextField` Delta objects for version
  history and real-time collaboration.

**3. Graphics & Visualization Support**

- **Geometry Math:** While PIXI.js handles rendering, Rust handles the complex collision detection
  and coordinate mapping for the `GanttTimeline` and `MasonryVirtualizer` when dealing with 100k+
  entities.
- **PDF Generation:** Generating high-fidelity session reports and invoices directly in the browser
  for the **Calendar/Session Planner** using the `printpdf` crate.

**4. Security & Cryptography**

- **Client-Side Hashing:** Implementing Argon2 or PBKDF2 for sensitive data preprocessing.
- **End-to-End Encryption:** Managing AES-GCM encryption for private messages in the `ChatList`
  before they are sent to the database.

#### Architecture & Design Patterns

**Bridge Pattern** The package uses a "Bridge" architecture where Rust handles the raw data buffers
and Deno/TypeScript handles the signal-based state management.

- **Islands Integration:** WASM modules are initialized once at the root layout and shared via a
  `WasmContext` or global signal to avoid redundant loading.
- **Worker Offloading:** Intensive WASM tasks (like video transcoding) are automatically delegated
  to Web Workers to keep the UI thread responsive.

**Naming & Formatting**

- **Rust Side:** Follows standard `snake_case` for functions and `PascalCase` for structs.
- **TS Side:** All WASM-backed functions are exported with an `Async` suffix (e.g.,
  `compressFileAsync`) to reflect the cross-boundary nature of the call.

#### Implementation Notes

- **Memory Management:** We utilize `wasm-bindgen` for efficient memory sharing between the
  JavaScript heap and the Rust linear memory.
- **Error Handling:** Rust `Result` types are mapped to TypeScript `Error` objects with descriptive
  JSDoc headers to ensure the frontend can gracefully handle processing failures.

---

## Backend Services (the Thin-Frontend / Fat-Backend contract)

This concretises §2's "Thin Routes, Fat Services." The system splits **transport** from **business
logic** along a hard line, with a symmetrical service on each side of the network boundary:

- **Thin frontend services** (client) — e.g. `apps/web/features/auth/core/AuthService.ts`. They
  gather inputs, manage local UI state (signals), and make one structured HTTP request per action to
  an internal `/api/*` route, returning a typed result. **No business logic, no DB, no `fetch`
  scattered through islands** — one module owns the endpoint map. Islands stay dumb (§2).
- **Thin routes** (`apps/web/routes/api/**`) — HTTP parse + Zod validation (schemas that will
  consolidate into `@projective/types`) + auth guarding + return-path sanitising only. They call a
  fat service and map its result to a `Response`; they hold **no** business decisions.
- **Fat backend services** — the **`@projective/backend`** package, imported app-side via the
  **`@server/services/*`** alias. They own business logic, encryption, DB transactions, session
  minting, and security policy, and are the **only** layer that touches the Supabase client. They
  are transport-agnostic: every method returns a **`ServiceResult<T>`** (`ok`, suggested HTTP
  `status`, `data`, `message`, field `errors`) that the thin route folds into its response — so a
  route, a cron job, or another service can all reuse the same method.

### `@projective/backend` layout

Follows the standard seven-folder shape; populated as needed:

- `core/env.ts` — the single, lazy, typed reader of the Environment Variable Contract (never throws
  at import; reads only the canonical contract names — the old `.env.development` aliases were
  renamed, Decision #11). It asks `Deno.env` on Deno until RT11, and `process.env` on Node.js.
- `core/supabase.ts` — on-demand client provisioning: `getUserClient(jwt)` (RLS-scoped, the default)
  vs `getServiceClient()` (service-role, RLS-bypassing, narrow/audited use only), gated by
  `isSupabaseConfigured()` / `isAuthBackendLive()`.
- `core/access-token.ts` — local access-token verification (`createAccessTokenVerifier`: JWKS or
  HS256 by `alg`, expiry, session claims, a cached JWKS), reached only through
  `AuthBackendService.verifyAccessToken` (Decision #205).
- `services/ServiceResult.ts` — the uniform result envelope + `ok()` / `fail()` builders.
- `services/<domain>/<Name>BackendService.ts` — the fat services. Reference implementations:
  `services/auth/AuthBackendService.ts` (mutating, session-bearing),
  `services/explore/ExploreBackendService.ts` (read-only discovery), and
  `services/newsletter/NewsletterBackendService.ts` (a minimal write — the public opt-in capture).

### Live vs stub, and the guard boundary

Fat services ship **stub-first**: each method returns the safe MVP outcome until the real Supabase /
GoTrue calls are implemented and verified, at which point the environment flips
**`AUTH_BACKEND_LIVE=true`** (default off) to enable the live paths. This keeps a half-wired query
from firing against a real project and keeps the app runnable without a backend. Input **guarding**
that depends on feature-local pure helpers (the DoB age-gate, password-required-unless-OAuth) stays
in the route per §2; it consolidates into `@projective/types` with the Zod schemas when that package
lands. Everything downstream of a validated request belongs to the service.

**A live gate never serves fixtures (PRD-B1, Decision #495).** The gate alone picks the road. With
it off, the fixture road answers in development (`dev:mock`, tests) and production refuses (LD4,
"Production never serves fixtures" below). With it on, a read answers from Postgres
under the caller's JWT or refuses: no access token (a guest, or a lapsed session not yet refreshed)
is a `401`, so `apiFetch` can renew and retry; a query that throws is a `503`; a row RLS withholds
is a `404`. A live failure never falls through to the fixture corpus, because that shows a real
person someone else's invented projects as their own. Writes keep the same rule: `401` without a
token, `502` on a thrown write, never the stub store. The projects domain carries this as
`ProjectBackendService`'s three-valued `liveRead` (`{ road: "off" }` · `live` · `refused`), and
`live-gate.test.ts` holds every public read and write to it. Messaging has carried the same rule
since CAS M24. A load-bearing query that fails must **throw** for this to work. Answering `null`
would turn a stopped database into a 404, so the shared resolvers in
`services/projects/live-support.ts` throw on a query error and answer `null` only for a miss.
Degrading to a **neutral** value (an empty list, `QUIET_NAV_ACTIVITY`, `{}` cooldowns) is not a
fixture and stays allowed for secondary lookups. Surfaces render the refusal. The projects lane
and `/projects` show the reason with Try again in place of "Nothing here yet"; the board shows the
same notice above its empty columns. A project's own lane says "This project can't be loaded" for
a `401` / `503` and keeps "Project not found" for a `404`. The project pages behind
`readProjectAccess` answer a failed read in place, with its own status and Sign in again or Try again, and keep the `project-not-found` redirect for a real miss (PRD-B8). A bearer PostgREST refuses as expired reads as a `401` on reads and writes alike (`services/projects/stale-bearer.ts`).

**Optimistic concurrency on project writes (DL S8; ST1, Decision #551).** A write made from a copy
of a row names the version that copy was read at, and a stale one is refused, never merged. A board
move carries the ticket's `updated_at` (`move_ticket`'s `p_expected_updated_at` → `PS409`). A setup
save (`PATCH | PUT /api/projects/:id`, the Details and stage-details forms) carries
`expectedUpdatedAt`, the `ProjectSetup.updatedAt` (`projects.projects.updated_at`) of the last copy
the server acknowledged. `projects.apply_write_batch`'s first op, `version`, locks the project row,
compares the two to the millisecond and advances the version in the save's own transaction, so a
stage-only save moves it too. A stale save is a `409` with `errors.form = "stale_write"` and
`details.current`. A save with no version is a `428`. The form keeps the owner's unsaved values on
screen, stops auto-saving and offers Reload, which replaces them with the server's copy. The stub
road applies the same `isStaleSetupWrite` rule. A stage created from the board, the timeline or the
lane (`create_stage`) overwrites nothing and carries no version; the ticket composer's
`commitTicketRow` is not yet versioned.

### Discovery (Explore) services

The Explore feature is the second, **read-only** implementation of the contract: `ExploreService`
(client) → `/api/explore/{search,item,related,suggest}` (thin) → `services/explore/ExploreBackendService.ts`
(fat) → `ServiceResult<T>`. The fat service owns the whole discovery query — filtering, ranking,
merged-section grouping, item lookup, and paged feed expansion — over the LIVE catalogue
(`services/explore/live-catalog.ts`: one `anon` read of the public marketplace, cached 5 min and
shared by every visitor; a catalogue write expires it in every isolate through its version key,
Decision #339 ruling N2) with `query.ts` and the server-side `skills.ts` resolver, which the app
**never** imports. The `/explore` route and `/view/[id]` call the service directly for SSR first
paint; the `SearchDashboard` island refines client-side via `ExploreService` (filter/sort changes,
infinite-scroll pages, drawer refresh). A search's money facets (`price`, `budget`) and its price
order are read in the viewer's display currency: both doors hand the service a `QueryMoney` (the
display currency and the platform FX table, `discoveryMoneyFor(ctx.state.currency)`), `query.ts`
projects each listing's figure into it before comparing (a figure it cannot project is left
unfiltered by `price` and trails the price order), and the paging order key carries the currency
(Decision #696). This is a presentation-grade projection, the same one a card's price makes, and
never a settlement figure. Cross-boundary shapes — `ExploreItem`, `ExploreParams`,
`ResultGroup`, `SearchPayload`, `HomeFeed`, `SuggestQuery`/`Suggestions` — are the Zod SSOT at
**`@projective/types/explore`**. Typeahead: `GET /api/explore/suggest?q=&scope=` Zod-validates
`SuggestQuerySchema` (422 on failure) and calls `ExploreBackendService.suggest`, which runs the pure
prefix ranker `services/explore/suggest.ts` over the TTL-cached catalogue (top hits per listing type,
matched skills/categories, matched `@handle`s; an empty `q` returns trending — the skills and
categories of the catalogue's trending items (`catalog.trending`, the same signal as Home's rail),
topped up by those most listed in scope over 30 days when the platform is quiet). The client
side is `useSearchSuggest` over the pure `core/suggest-controller.ts` (200ms debounce, one
`AbortController` per request, a request sequence number), rendered by `SearchSuggest`; recent
searches are per-device (`core/search-history.ts`, `LocalKeys.EXPLORE_RECENT_SEARCHES`).
`SearchDashboard.runSearch` aborts and sequence-guards its own refinements and shows a Retry notice
on failure instead of stale results.
**Ranking and personalisation (Decision #178).** The catalogue load also reads the ranking signals —
penalised `search.profiles_index` rows, `search.ranking_weights()` and `search.trending_entities()`
(definers projecting coefficients and an aggregate floored at three people) — and scores every item
once (`ranking.ts`), so the catalogue is assembled best-first and every "recommended" order reads
`catalog.scoreById`. A typed search's default order is **Best match** (Decision #459): `query.ts`
adds `text_relevance` × the pure `lexical.ts` word match (a field-weighted BM25 over the fields the
text filter reads, plus title coverage and the words in the order typed, 0–1) to each item's
quality score (`ranking.ts` `bestMatchScore`), puts an exact title first and never changes the
filter's result set; `?sort=recommended` keeps the quality order.
`home({ actor, sim })` composes the SHARED feed (sections, promos, the
Recommended lists, Trending) from that cache, then, for a signed-in viewer, runs a VIEWER-SCOPED pass
(`viewer-signals.ts`): `org.recent_views`, `org.user_bookmarks`, `search.user_affinity` and their
stated interests, read with `getUserClient(jwt)` per request and never cached, composed into the
personal rails by the pure `personalise.ts`; a failed pass is logged and the shared feed served. A view
is recorded by `recordView` → `search.record_view` (a definer, the only writer of `org.recent_views`),
fired in the background by the `/view/[entity]`, `/[handle]/view/[item]` and `/[handle]` routes and,
for the results drawer's in-place open, `POST /api/explore/views`. `/explore` renews a lapsed session
in place and forwards the Dev Context Switcher's `pj.dev.discovery` cookie in development only.
Saves: a card's Star and the results drawer's Save are the shared saved system (Decision #180):
`features/saved/core/saved-state.ts` answers a whole grid's flags with one batched
`GET /api/saved/state`, and a press writes `POST|DELETE /api/saved` optimistically →
`SavedBackendService` → the caller's `org.user_bookmarks` row under their own JWT, rolled back on
refusal. `/api/explore/bookmark` and its `ExploreBookmarkService` are removed (DS3, Decision #422),
so the table has one door. Live only: without Supabase a save answers 503 and rolls back, and the
Dev Context Switcher's `saved` axis simulates the set client-side.
**Semantic ranking (Decision #179).** Discovery can rank with Voyage AI `voyage-4` vectors (1024
dimensions, unit length — inner product ranks as cosine) behind one switch, `isEmbeddingsLive(req?)`
(`core/supabase.ts`): not mocked, Supabase configured, `VOYAGE_API_KEY` present (a Voyage platform
key, `pa-…`; any other shape counts as absent, Decision #412 (d)), and
`EMBEDDINGS_ENABLED` — or, in development only, the Dev Context Switcher's `pj.dev.embeddings` cookie
(`on` | `off`), which the routes forward only under `IS_DEV` and the gate honours only under
`DENO_ENV=development`. Off, discovery is byte-for-byte the heuristic path and nothing calls Voyage.
On, `ExploreBackendService.search` embeds the query (`services/search/EmbeddingBackendService.ts`:
plain `fetch`, batching, a timeout and a deadline, at most two retries on 5xx / network — and on 429
for documents only — and a two-level query cache keyed by the normalised query: a per-isolate LRU of
512 entries for 6 hours, then the shared tier (§Caching Strategy) for 7 days under
`["cache", "embeddings", EMBEDDING_MODEL, EMBEDDING_DIMENSIONS, "query", sha256Hex(normalised)]`, the
vector stored as its 4,096 `Float32Array` bytes, so a model or width change starts a fresh namespace
and raw search text never reaches a key; a shared-tier read slower than 50 ms, a failed read or a
value of the wrong length is a miss, a shared-tier hit fills the memory layer and bills no tokens, a
fresh vector is written to both (the shared tier fire-and-forget) and a failure to neither; the shared
tier is optional — with no store `core/kv.ts`'s `openSharedStore` answers `null` and only the
in-memory layer runs), asks `search.fn_nearest` for the category's nearest public entities, and the pure
`services/explore/semantic.ts` re-ranks the JS candidate set on a ranked sort (Best match or
Recommended; an exact title stays first under Best match) through `SEMANTIC_BLEND_WEIGHT` and adds
up to 12 high-similarity neighbours that pass the same facets; the
`/view` "Similar" rail reads `search.fn_nearest_to_entity` (the item's stored vector, its owner's
items excluded) and keeps the heuristic rail when there is no vector. A search's non-empty resolved
neighbours are kept per isolate for 60 s (an LRU of 256 keyed by normalised query and category,
`services/explore/similarity-cache.ts`), so a later page of the same search never repeats
`search.fn_nearest`. Both nearest functions run their HNSW scans with `hnsw.ef_search = 200` and
`hnsw.iterative_scan = relaxed_order` (Decision #339 ruling N4), since HNSW filters after its
candidate scan and a narrow category would otherwise starve. Any Voyage or database failure
falls back to the heuristic for that request with one `[embeddings]` server-log line. A query that,
once normalised, is shorter than 3 characters or has no letter ranks heuristically and never calls
Voyage. A cache-miss query call is guarded per caller first (COMMS SR2, CAS S30): a caller — the
signed-in user, else the client address `utils/client-key.ts` resolves — may cause 30 query
embeddings a minute (`CLIENT_QUERY_EMBEDDINGS_PER_MINUTE`, a `SlidingWindowLimiter`), and past it the
search ranks heuristically with `reason: client_budget` (the development header
`x-discovery-ranking-reason`), never a 429; a memory or shared-tier hit is not counted. It is then
guarded
twice per isolate. A query 429 is not retried; it is
returned at once with its `Retry-After`. A circuit breaker opens after 3 consecutive transient
failures (anything but a refusal, a malformed answer or a missing key) for 30 s, or for the tripping
429's `Retry-After` when longer (at most 5 minutes), then lets one trial call through: success closes
it, failure re-opens it. A token bucket allows a burst of 20 calls, refilled at 5 a second. An open
breaker or an empty bucket refuses without touching the network (`reason: "circuit_open"` /
`"budget"`), cache hits are still served, and the search ranks heuristically; the breaker logs once
when it opens and once when it closes instead of once per request. The document path keeps retrying
429s and is not guarded by either. Vectors are
written by `deno task embeddings:backfill` and re-embedded after committed listing, profile, project
or workspace writes (`services/search/embedding-sync.ts`): the re-embeds are queued and run as one
sync once 30 s pass with no further write (`REEMBED_SETTLE_MS`), one run per item at a time, so an
autosaving edit session embeds its final text once; a queue lost with its isolate is caught up by the
hash check and the backfill. Both skip an item whose
stored text hash and model still match, and both write through the service-role-only
`search.fn_set_embedding`, which refuses a vector off unit length (`PV422`); the sync logs that item
and skips it. The re-embed queue lives in the process that made the write, so the hourly
`search-embeddings-backfill` job (`POST /api/search/cron/embeddings`, `SEARCH_CRON_SECRET`) catches
up on whatever a lost queue missed: at most 50 stale items a run, and a no-op while
`isEmbeddingsLive()` is false (COMMS SR2, CAS S14). Each sync chunk is one Voyage request (planned under `DOCUMENT_BATCH`'s
input and token ceilings), so a refused request never discards vectors already billed. In development
`/explore`, the `/view` pages and every `/api/explore/*` response carry
`x-discovery-ranking: semantic | heuristic`, and the switcher shows the effective state
(`GET /api/explore/ranking`, 404 in production).

**Context-aware ranking** (Decision #585). For a signed-in viewer, `search.fn_nearest_for_viewer`
runs under their token: inside the database it averages the stored vectors of the public items in
their own `search.interest_events` (click · view · save · hire · apply · message, 90 days, event
weight × a 14-day half-life) into one normalised vector and answers the nearest public rows per
kind, as ids and scores; below 5 events it answers nothing, and the viewer's own profile, teams,
businesses, listings and projects are excluded. EXECUTE is `authenticated` only. The answer is
viewer-scoped, so `services/explore/context-ranking.ts` caches it per tenant in an `ArcCache` for 5
minutes and never in the shared tier. It re-ranks the Home personal rails and, at
`context_affinity`, Home's
sections and Recommended lists and a no-words Recommended browse, through `blendSemantic`'s
position formula (`personalise.ts`); a typed search, a guest and the promo slots are untouched. The
gate is `isContextRankingLive(req?)`: it follows `isEmbeddingsLive`, and in development the Dev
Context Switcher's `pj.dev.context-ranking` cookie forces it on or off (no Voyage call is made, so
`on` needs no key).

**Neighbour cache and paging** (§Caching Strategy, the placement table; CAS S24). A search's
resolved `fn_nearest` rows (ids and scores, never a vector) pass through `cachedGlobal` under
`["cache","nearest",model,dims,catalogueVersion,category,sha256(normalised query)]` for 15 minutes,
behind the per-isolate 60-second LRU (`services/explore/similarity-cache.ts`), so every isolate
shares one `fn_nearest` call per query; the catalogue version is the version key
`live-catalog.ts` bumps, and with no shared store the TTL governs. Every hit is re-resolved against
the anon
catalogue, so a stale entry can cost relevance, never visibility. A search's served order is kept
per (params, the catalogue's `loadedAt`) in an `ArcCache`, and pages 2 and later of an isolated feed
are slices of it, so a page that would rank differently on its own (a semantic page 1, then a
heuristic page 2) can no longer duplicate or skip a result.

### Discovery telemetry & client observability

Four write paths. They share one transport rule and one table discipline, and add no vendor:
web vitals are measured with the browser's own `PerformanceObserver`, not the `web-vitals`
package.

| Signal | Client | Thin route | Fat service | Table | Gate |
| :-- | :-- | :-- | :-- | :-- | :-- |
| Impressions · card clicks · rail depth (`discovery.*`) | `features/explore/islands/ImpressionTracker.island.tsx` | `POST /api/explore/events` | `services/search/InterestBackendService.ts` → `search.fn_record_interest_events` | `search.interest_events` | `EXPLORE_BACKEND_LIVE` |
| A listing's page views (`discovery.view`, MARKETPLACE SC5) | `features/view/islands/ListingViewBeacon.island.tsx` (mounted by `EntityViewPage` on service and product pages) | `POST /api/explore/events` | `services/search/InterestBackendService.ts` → `search.fn_record_interest_events` | `search.interest_events` (`event_type = 'view'`), rolled up into `analytics.daily_rollups` and `catalogue.listings.view_count` | `EXPLORE_BACKEND_LIVE` |
| Discovery queries (`discovery.search`) | (server-side) | `/explore` SSR · `GET /api/explore/search` | `ExploreBackendService.search` → `services/search/query-log.ts` → `search.fn_log_query` | `search.query_logs` | `EXPLORE_BACKEND_LIVE` |
| Production `warn`/`error` logs | `utils/logger.ts` | `POST /api/logs` | `services/logging/LogBackendService.ingest` | `ops.log_entries` | `LOGGING_BACKEND_LIVE` |
| Core Web Vitals (CLS · LCP · INP) | `features/shell/islands/WebVitalsBridge.island.tsx` (mounted in `_app`) | `POST /api/logs/vitals` | `LogBackendService.ingestVitals` | `ops.log_entries` (`level = 'metric'`) | `LOGGING_BACKEND_LIVE` |
| Server 5xx | `routes/_error.tsx` | (none) | `LogBackendService.recordServerError` | `ops.log_entries` (`source = 'server'`) | `LOGGING_BACKEND_LIVE` (the console line is unconditional) |

- **Impression definition.** ONE page-level `IntersectionObserver` over every `[data-item-id]`
  card (a `MutationObserver` picks up cards a refinement adds). A card at least 50% visible for 1 s
  in a visible tab counts once per placement (rail + item) per page view. Rails are the
  `[data-rail-id]` tracks `RailFrame` renders; their depth comes from one capturing `scroll` listener.
  Batches flush at 20 events, on a 10 s heartbeat, on `visibilitychange → hidden` and on `pagehide`.
- **View definition.** A service or product page a reader evaluates (never the owner's preview or
  buyer simulation, never a 13–17 account) sends ONE `discovery.view` after hydration, once the tab
  is visible, as a batch of its own (`surface = "view.entity"`; the schema refuses a view from any
  other surface). `search.trg_interest_events_view` keeps at most one per visitor (the signed-in
  person, else the session) per listing per 30 minutes and drops the seller's own and the owning
  team's; the service drops the seller's own too when the token has lapsed. `listing.views` is the
  day's distinct sessions; `fn_rollup_listings` sums it into `catalogue.listings.view_count`.
- **Transport.** `navigator.sendBeacon` with a JSON blob (same-origin, so the session cookie rides
  along and the route resolves the actor with `readActor`). The fallback, when the beacon is refused,
  is `fetch(…, { keepalive: true })` with `x-pj-background: 1`, which the offline guard never blocks.
  The routes answer `202`/`422`/`429`/`503` for logs; nothing reads them.
- **Identity.** Discovery events go through one door, `search.fn_record_interest_events`, called
  as the service role (`services/search/interest-writer.ts`; PRD-C36, Decision #739): no client
  role may INSERT into `search.interest_events` or execute the door. The door takes the viewer as
  `p_actor`, so the service proves it from the viewer's own token first (`core/acting-user.ts`); a
  guest, a lapsed or forged token, or unreadable keys write the batch with `user_id` NULL rather
  than losing it, and the door stamps `created_at` itself. Queries and logs insert under the
  caller's JWT (`services/telemetry-writer.ts`), so the definer or RLS pins `user_id` to
  `auth.uid()` or NULL, and a refused attributed write (an expired token, a forged decode) is
  retried once as `anon` with `user_id` NULL.
- **Trust.** The client sends public slugs/handles; `InterestBackendService` resolves them against
  the cached public catalogue and drops any id that is not in it, taking the entity type from the
  catalogue, not the request. A per-process `SlidingWindowLimiter` (30 batches/min per user or
  session) bounds a runaway tab. The route answers a crawler, headless browser or scripted client
  `202` and stores nothing (`utils/automated-agent.ts`, a `User-Agent` filter, which a missing header
  also trips). Since PRD-C36 nothing reaches `search.interest_events` except through them: no client
  role may write the table or call its door. Neither is abuse protection on its own, though: the
  limiter keys on the beacon's own session key, so a script that rotates session keys and sends a
  browser `User-Agent` still posts through the route, bounded by the catalogue check and the view
  trigger's 30-minute rule (Decision #739 flag (a)).
- **Development.** The logger and `WebVitalsBridge` never call the server in development (vitals
  go to the Dev Tools log inspector). The `ImpressionTracker` and the `ListingViewBeacon` do beacon,
  and the service acknowledges without writing unless `EXPLORE_BACKEND_LIVE` is on.
- **Client render failures.** `ErrorBoundary` (`@projective/ui/feedback`) contains a broken island
  subtree and reports through `logger.error` (and so `/api/logs` in production). The
  `SearchDashboard` island is wrapped in one.
- **`ops` is a PostgREST-exposed schema** for `ops.log_entries` alone (`supabase/config.toml`
  `[api].schemas`; `USAGE` granted, every other `ops` table still revoked). A hosted project must
  add `ops` to **Settings → API → Exposed schemas** too, or every live log insert fails with
  `PGRST106` and is echoed to the console instead.

### Public metrics service (Decision #277)

The public site's live figures — money protected in escrow, stages delivered, the median time from
funding to approval and the published fees (`fees`: the commission brackets, the £1 minimum, the client
service fee and its cap, per currency), printed by `/about` and the landing page's live numbers —
come from one fat read: `services/marketing/PublicMetricsService.ts` → `ServiceResult<PublicMetrics>`
(Zod SSOT **`@projective/types/marketing`**), served raw to SSR and as `GET /api/public/metrics`
(thin, `defineReadRoute`, `public-metadata`). It calls ONE aggregate, `finance.public_metrics()`
(SECURITY DEFINER, service role only), which returns counts, per-currency sums and a median and
applies the publication threshold itself — `security.platform_params.public_metrics_min_n`, 10 when
the row is absent (the service logs the fallback) — each figure by its own count; the per-currency
parts reach only the service role; the service holds every figure to the same threshold again.
Escrow in several currencies is converted into the base currency through `FxService` (read-time,
finance-model.md §11) and withheld if any currency has no rate or a code is malformed; the published
total is floored to two significant figures, so two hourly reads never difference to one escrow.
Cached one hour in its own `ArcCache` (`core/cache.ts`) under the anonymous tenant — the answer is
the same for everyone; concurrent misses share one read; a failure is held 30 s, never cached for the
hour. The counted figures publish only from the live database on a server holding a live Stripe key
(Decision #733): on a test key, with none, or on the fixture road the service publishes the fee alone and
sets `testMoney`, so `/about` says the server runs on test payments rather than blaming the threshold.
Behind
**`FINANCE_BACKEND_LIVE`**; off, the same fold runs over an aggregate frozen from the seeded database
(`public-metrics-fixtures.ts`).

### Newsletter services

The public footer's "stay updated" capture is the third implementation of the contract, and the
smallest write: `NewsletterService` (client) → `POST /api/newsletter/subscribe` (thin) →
`services/newsletter/NewsletterBackendService.ts` (fat) → `ServiceResult<T>`. The subscribe shape is
the Zod SSOT at **`@projective/types/community`** (`NewsletterSubscribeSchema`; the old
`@projective/types/newsletter` path re-exports it), validated in three places without drift: the
client service (before the round-trip), the thin route (the request body), and the fat service
(defence in depth). A submission carries an optional **topic** (`general` by default, `changelog`
for the changelog's capture). Behind **`NEWSLETTER_BACKEND_LIVE`** (default off, gated by
`isNewsletterBackendLive()`) the service calls `community.subscribe_newsletter` with the service
role — the table's one writer, which adds a topic idempotently and, for an unsubscribed address,
only records a pending re-subscribe: the opt-out stays on record and in force until the confirm link
applies it (Decision #274); off, it stores nothing — in development it answers the same plan, and in
production it answers **503** ("Subscriptions can't be saved right now"), never a "you're on the list"
for a write it skipped (the contact intake's rule; Decision #279). An address is at most
254 characters at every layer, and a 429 carries `details.retryAt` and `Retry-After`. The
email-provider sync and the confirmation mail are still to come. The `NewsletterForm` island (with
optional `topic` / `source` props) is the only client touchpoint — it `fetch`es the route and never
reaches the service.

### Editorial & community services

Two schemas carry the public surfaces (Decision #274). **`editorial`** holds platform-authored
content — the help centre, the changelog, Projective's articles — authored as Zod-validated
TypeScript in `services/editorial/content/<surface>.ts` and emitted by
`deno task db:editorial:generate` into one category-5 migration per surface, so it exists in every
environment. `services/editorial/editorial-source.ts` is the one shared module: the
**`EDITORIAL_BACKEND_LIVE`** gate (`isEditorialBackendLive()`), `defineEditorialTable` (a table's
row schema, natural key and both mapping directions, `core/row-mapper.ts`) and `readEditorialTable`,
which reads the table through the anon client when live and otherwise pushes the same authored
records through the same row parse and mapping — so a fixture cannot drift from the database. A
table's `visible` predicate (drafts, future-dated releases, retractions) is applied to the mapped
records on both roads, and its SELECT policy states the same rule; the generator seeds every record
and never prunes, so content is retracted by hiding it, never by deleting its record. The sitemap
(`/sitemap.xml`) lists the three surfaces through the same services
(`HelpBackendService.snapshot`, `ChangelogBackendService.releases`,
`EditorialArticlesBackendService.listed`), so it names exactly the pages a reader can open, on
either road (Decision #279).
**`community`** holds what people do: the newsletter, helpfulness votes and the feedback board.
`services/community/community-source.ts` is its shared module: the **`COMMUNITY_BACKEND_LIVE`**
gate, `defineCommunityTable`, `readCommunityTable` (the caller's client live, declared fixtures
otherwise, both through one row parse) and `communityRpc` for the schema's definer doors. Surface
services are built on these by their own work orders; the newsletter keeps its own gate.
The feedback board's `services/community/FeedbackBackendService.ts` (Decision #272) is the first:
it reads as the caller (RLS decides who sees an idea under review), writes only through
the board's definer doors, and with the gate off runs the same code over a per-process fixture
store (`feedback-store.ts`) that mirrors every door — the seed's own sixteen ideas.

**The help centre (P2)** is the first surface on both. `services/editorial/HelpBackendService.ts`
reads `editorial.help_categories` / `help_articles` through `readEditorialTable`, organises them
into a library (`help-library.ts`: topics, reading order, neighbours, related reads, role columns,
the FAQ) and builds an in-memory search index (`help-search.ts`: folded terms, title > headings >
summary > category > body weighting, prefix matching and a one- or two-edit typo fallback, AND with
an OR fallback, sentence snippets and `[start, end)` highlight runs — pure, no search dependency),
cached five minutes and never cached on failure. `services/community/HelpFeedbackBackendService.ts`
writes "Was this helpful?" through the definer door `community.submit_help_feedback` as the caller
(their JWT when signed in, anon otherwise), behind per-process `SlidingWindowLimiter`s (10 per signed-in voter
per 10 minutes, 20 per guest address a minute) in front of the door's durable limits; with `COMMUNITY_BACKEND_LIVE` off it validates
and answers without storing. Routes: `/help/[...path]`, `GET /api/help/search`,
`POST /api/help/feedback` (ROUTING.md).

**Changelog (P5, Decision #278).** `services/editorial/ChangelogBackendService.ts` reads
`editorial.changelog_releases` through `readEditorialTable` (the table's `visible` predicate has
already dropped withdrawn and future-dated releases on either road) and orders, filters and pages
the whole table in TypeScript with the pure `changelog-feed.ts` (newest first by day then semver
precedence; a category filter matching ANY selected category; ten to a page; a release's
neighbours): `releases()`, `feed({ categories, page })` (404 past the last page) and
`release(version)` (one 404 for unknown, withdrawn or future). The routes `/changelog`,
`/changelog/[version]` and `/changelog/rss.xml` are thin controllers in `features/changelog/routes/`;
the RSS document is the pure `features/changelog/core/rss.ts`, every URL absolute on `siteOrigin`.

### Messaging services

The global inbox (`/messages`) is a READ-heavy implementation of the contract: `MessagingService`
(client) → `/api/messaging/{conversations,conversation,messages,contacts,settings}` (thin) →
`services/messaging/MessagingBackendService.ts` (fat) → `ServiceResult<T>`. Cross-boundary shapes —
the conversation list / detail / contact-picker / settings projections — are the Zod SSOT at
**`@projective/types/messaging`**; message BODIES reuse `@projective/types/projects`'
`MessagePage`/`ChatMessage` because a project channel and the inbox are one thread, **unified by
`chatId`** (`PRODUCT_SPEC.md` §Unified Messaging) — so the fixtures derive the `dm-{handle}`
conversation ids to match the project DM ids. Stub-first behind **`MESSAGING_BACKEND_LIVE`**
(default off), gated by `isMessagingBackendLive()`; the live path (the RLS-scoped `comms` tables
`dm_threads` / `dm_messages` and `project_channels` / `project_messages`, #339 (k)) slots in behind
that guard with zero shape churn. Full feature detail (the floating pop-out chat with navigation
memory, the role-specific advanced filters, the profile quick-message popover, the `messagingRole`
dev-context axis) is logged in the root `CLAUDE.md` §8 Decision #49.

**Conversation writes and the ranked picker (Decision #102).** The inbox's two writes — starting a
conversation (`POST /api/messaging/conversations`, one pick → the pair's DM, several or a named
pick → a group, with an optional opening message posted in the same act) and adding members
(`POST /api/messaging/conversations/members`, a DM with a third person becomes a group) — go
through `ContactsService` (client) → the thin routes → `MessagingBackendService.{createConversation,
addMembers}` (fat). On the live path every write is a `SECURITY DEFINER` RPC
(`comms.get_or_create_dm_thread` · `comms.create_group_thread` · `comms.add_dm_thread_members`):
`comms.dm_threads`/`dm_participants` carry NO client `INSERT` policy on purpose, so the membership
decision is made in one place and the thread's uuid is the id every `/messages` route addresses. On
the stub path a per-process **conversation store** (`services/messaging/conversation-store.ts`, the
sibling of the message write store) holds created rows, which the fixture summary lookup consults
FIRST so a created group resolves through detail, messages and send exactly as a live one. The
people picker (`GET /api/messaging/suggestions`) is **ranked by relationship, then recency** — the
rule lives ONCE in the SSOT (`@projective/types/messaging` `deriveContactRank`) and both branches
feed it EVIDENCE: the live path from `org.*_members`, `org.profile_follows` (both directions),
`projects.projects`/`project_participants` and the viewer's threads; the stub from the same casts
the rest of the app renders. The same ranked read (`useContactSearch`) feeds the messaging picker
(`ContactList`), the platform-wide **share surface**'s "Send to…" picker (`ShareContactGrid`, the
ranked read as cards a press chooses; Send then opens or reopens each person's own DM through
`POST /api/messaging/conversations`, whose DM insert masks a note's PII like any message —
Decision #406; one `ShareHost` island per shell, driven by the `share-request` bridge, opening as a
popover anchored to the Share button that asked or as a modal from a menu, Decision #405) and the
**Invite modal**'s suggestions (`InviteBar`, Decision #318),
so "send this to somebody", "invite somebody" and "start a conversation" cannot disagree about who
comes first.

**Sending a message, and the profile-side Hire (Decision #103).** The inbox's send is
`SendConversationMessageSchema` (`@projective/types/messaging/send.ts`, one field apart from the
project send: a conversation is addressed by its own id) → `POST /api/messaging/messages/send` (thin)
→ `MessagingBackendService.sendMessage` (fat) → `{ message: ChatMessage }`. The shared `ChatComposer`
posts here in its `conversation` scope and announces the SERVER's row on `MESSAGE_SENT_EVENT`, so the
profile's floating messenger, the pop-out chat and `/messages/[conversationId]` all send through one
door and every feed on the page appends what was actually stored. Live, the thread is resolved (a
`comms.dm_threads` uuid verbatim; a unified `dm-{handle}` through `org.users_public` +
`comms.get_or_create_dm_thread`, so a first message CREATES the conversation in the same act) and the
row is inserted under the new `send_dm_messages_if_participant` policy (`00002012`, `sender_user_id`
pinned to `auth.uid()`); on the stub path a per-process **message write store**
(`services/messaging/write-store.ts`) folds sent rows onto the latest page, and a first message to a
synthesised `dm-{handle}` is remembered in the conversation store so it joins the inbox list. The
global messenger itself is the existing `ChatPopoutHost` (sessionStorage-persisted), now mounted by
EVERY authenticated layout and docked into the bottom-end corner for a profile-started conversation.
The profile-side **Hire** is a projects read+write: `GET /api/projects/hire?projectId=` composes
`HireBrief` (`@projective/types/projects/hire.ts`, built by the pure `buildHireBrief` from the owner's
`ProjectSetup` + the `MemberRosterPage`, with the pricing model DERIVED from the engagement's shape:
pipeline → per-ticket per stage, multi-stage one-off → per stage, single-stage one-off → one task
price) and `POST /api/projects/hire` validates a `HireInvitation` against that brief through the SAME
`hireInvitationRefusal` the modal gates its Send with. Persistence is the per-process store on both
sides of the gate, deliberately: `projects.project_invitations` addresses an invitee by email (which
the inviter cannot resolve for another user under RLS) and carries neither the compensation nor the
message, so a live insert would record a success the row does not describe — flagged for a schema
decision rather than papered over.

**Copies and link shares (Decision #401).** Both send schemas, and `CreateConversationSchema`'s
opening message, carry `attachmentIds` (copies) and `linkedFileIds` (the sender's own files shared as
a link), at most 20 together and none in both (`sendFilesAgree`). Before the message is written,
`files/link-shares.ts` checks every link share under the sender's JWT (an upload in their own personal
library, never a team's, a project room's, a mount or a saved web link; else `422` on `linkedFileIds`)
and raises a private one to `restricted`; the rows then land in `comms.message_attachments` with
`mode = 'link'`, and the loader hands `MessageAttachment.mode` and `sizeBytes` to the bubble, which
draws a link share as a `FileLinkCard`. `/inspect/fil-…` and `/share/{slug}` links in a body unfurl
into the same card through `POST /api/links/preview` (`LinkPreview` kind `file`, read under the
reader's own access).

**Formatting and replies.** Both send schemas — `SendProjectMessageSchema`
(`@projective/types/projects/messages.ts`) and `SendConversationMessageSchema` — carry, besides
`text` · `attachmentIds` · `audio`, two optional fields that default to "plain, not a reply":
`delta`, the body's inline formatting (Bold · Italic · Underline · Strikethrough) as a normalised
Quill Delta (`MessageDeltaSchema`, `@projective/types/projects/message-rich.ts`), and `replyToId`, the
message this one answers. A Delta must spell `text` exactly (`sendDeltaAgrees`, a schema refine) —
it is never a second source of words. Both tables store the plain body in `body` (which search,
previews and the PII mask keep reading) and the Delta in `body_delta`, with the reply as a
self-referencing `reply_to_id` (`00000016`); `ChatMessage` gains `delta` and `replyTo` (a
`MessageReply` quote: sender, `isOwn`, a one-line excerpt, a `media` label, `available`). Three rules
hold on every path: (1) a READ shows a Delta only when it spells the body being shown
(`messageDeltaFor`), so a clamped or PII-masked body renders plain — the mask triggers also null
`body_delta` when they rewrite; (2) a reply's original must sit in the reply's own channel / thread —
refused as `422` on `replyToId` with "That message can't be replied to here." by the fat services'
pre-check (`services/projects/message-replies.ts#replyRefusal`) and, as the backstop, by
`comms.tg_guard_message_reply` / `tg_guard_dm_message_reply`, whose raise `refusalFrom` maps onto the
same refusal; (3) a deleted or unreadable original renders as an `available: false` quote rather
than disappearing. The live writes map their echo from the STORED row, so the sender sees the masked
body exactly as everyone else will. On the stub path the original is looked up in the conversation's
whole fixture history plus the viewer's own sent overlay, under the same refusal.

**Inbox folders, hiring requests and the context panel (Decision #128).** A conversation's folder
(`primary` · `requests` · `archived`) is the VIEWER's: it lives on `comms.dm_participants`, and every
read projects it as `ConversationSummary.folder` (with `archived` derived from it). The lane
partitions the loaded set by folder client-side; a move is optimistic (`folder-moves.ts`) and
confirmed by `MessagingBackendService.setFolder` → `comms.set_dm_inbox_folder`. A hiring request's
message — an invitation's intro, an application's cover note — is posted by the PROJECTS service
after the request is recorded, through `MessagingBackendService.requestMessage` →
`comms.send_request_message` (live) or the stub `sendMessage` (fixtures); the folder routing and the
reply promotion are database rules (`comms.fn_promote_thread_on_reply`), mirrored for the stub by
`folderAfterSend` / `requestRouting` and a per-process folder store. The context panel reads
`MessagingBackendService.context` → `projects.get_engagement_context`, and `context-model.ts`
DERIVES the actions server-side, so a control renders only when its write would be accepted. The
stub corpus is frozen at one instant (`CORPUS_NOW`), and everything the stub dates — labels, request
expiry, the protected-phase check — reads that clock rather than `Date.now()`. A live `dm-{handle}`
with no thread yet resolves to a VIRTUAL conversation (an empty page), never a minted thread.

**Links in messages (Decision #128).** `POST /api/links/preview` → `LinkPreviewBackendService`: an
INTERNAL link (the serving origin, `APP_URL`, or a canonical product host) becomes a card read
through the service that owns it, under the reader's identity (`ProfileBackendService`,
`ProjectBackendService`, `ExploreBackendService`); an EXTERNAL one gets the link-scan verdict and,
only when `safe`, the page's title, description and re-hosted icon (an `unscannable` link gets Google's re-hosted icon alone, Decision #682 (a)). Signed-in readers only, 30 per
minute, cards cached 60 s per reader. The browser batches every bubble's links into one request
(`features/links/core/link-previews.ts`) and routes any external link whose verdict is not `safe`
— including one not yet answered — through `/exit` (`exitHref`), whose verdict comes from
`LinkPreviewBackendService.exitCheck`: a signed-in visit scans (rate-limited), a guest only ever
sees a remembered verdict plus the URL's own shape, so the page is never an anonymous fetch proxy.

### Contact & financial leakage prevention (Decision #147)

The protected-phase contact filter (`PRODUCT_SPEC.md` §Messaging 1 "Platform Integrity" and §3 "The
Handover State") is a three-tier, edge-to-database pipeline. **Tier 2 is the authority**; Tiers 1
and 3 may add detection but never relax it. For contact details none of the three runs once
`projects.handover_unlocked_at` is set. Financial details (`PII_FINANCIAL_CATEGORIES`: payment links
and handles, crypto, IBANs, bank details, cards) are refused by Tier 1 and masked by Tier 2 in every
phase (Decision #683).

```text
send ─▶ Tier 1  in-process pre-filter (fat service, sync, <2 ms) ──refuse──▶ 422 to the composer
          │ pass
          ▼
        Tier 2  BEFORE INSERT trigger → comms.mask_pii (authoritative) ──▶ row stored, pii_masked
          │ after commit, candidates only
          ▼
        Tier 3  self-hosted Presidio (async worker) ──▶ review queue → Consequences ladder
```

**Tier 1 — in-process pre-filter (shipped, T&S P1d).** `packages/types/comms/pii-detect.ts`
(`detectPii`), run by `packages/backend/services/messaging/send-screen.ts` inside the one send door
(`MessagingBackendService.sendMessage`, both stores) and before a hiring request's intro is recorded
(`ProjectBackendService.hire` / `apply`, whose text `comms.send_request_message` posts), in the same
Deno process — no network hop, well under 2 ms. Pipeline: (1) the shared categoriser
(`packages/types/comms/pii.ts`), which `comms.mask_pii` runs too: NFKC, format characters (`p{Cf}`)
stripped, Arabic-Indic digits and a vendored confusables subset folded (Cyrillic `а` → `a` inside a
token that carries ASCII), `at` / `dot` spellings collapsed, then emails, payment links, messaging /
social / booking / other-marketplace links, a handle beside its platform's name, `$cashtags`, crypto
addresses, IBANs (mod-97), cards (Luhn on 13–19 digits, so a long reference is not one) and phones of
9–15 digits (an ISO date, an IP, an amount or a range is not one); (2) every link (`segmentLinks`) and
bare domain resolved to its registrable domain with `tldts` (pinned exactly) and matched against the
same host lists. Only on a hit does the screen ask the database whether the conversation is protected
(`comms.fn_send_is_protected`, the predicate the mask triggers read; the phase is never derived in
TypeScript). Inside the phase the send is refused as `422` naming the categories in plain words, shown
in the composer's own error slot, nothing is stored, and the refusal is counted
(`ops.fn_count_refusal` → `ops.refusal_counts`: person, UTC day, surface, category; never the text;
ruling T4). Tier 1 fails open: a failed phase lookup lets the insert proceed, where Tier 2 masks. Every
category Tier 1 refuses is a Tier 2 category: one corpus (`pii.fixtures.ts`) runs against both
TypeScript functions and, through the generated `supabase/probes/pii_corpus.sql`, against
`comms.mask_pii`, which must answer exactly as its twin `maskPii` does. A bare domain is matched
through `tldts` rather than `linkify-it`, whose fuzzy-link TLD list misses `.app` (`cash.app`). Hot
paths may move into the `WASM` package (§Packages → WASM) when profiling warrants; the contract is
unchanged.

**The financial kind and the profanity mask (Decision #683).** The verdict is one pure function,
`inspectOutboundMessage` (`packages/types/comms/outbound.ts`). The composer runs it before a send
with no phase (`PREFLIGHT_CONTEXT`), so only a financial detail can be refused there: shake + toast,
draft kept. The send door runs it with `detectPii`'s link-aware categories.
- A financial detail (a UK sort code and account number, US routing and account, SWIFT/BIC, IBAN,
  card, payment link or handle, crypto address) is refused in every phase without a lookup
  (`errors.text = "bank_details"`), and both mask triggers mask it outside the phase too
  (`comms.mask_pii_financial`).
- A message sent while the conversation is pre-engagement (`comms.fn_send_is_pre_engagement`: no
  escrow yet between the sender and someone there they are not connected to) has its profanity
  masked before the insert, never refused (`send-screen.ts#maskSendProfanity`). The mask uses the
  word list (`profanity.ts`, twin of `comms.mask_profanity`, which both triggers run as the floor).
  While `HOSTED_MODERATION_LIVE` is on with usable credentials, it also uses Sightengine's rules-mode
  profanity matches. Sightengine is sent that text under a `PreEngagementChatTarget`, the one private
  material `sightengine.ts` admits, with a 2.5 s timeout, failing open to the list.
- The mask keeps every code-point length, so the Delta is respelt over it (`respellRuns` /
  `comms.fn_delta_respell`) and the formatting survives.
- Between the text screen and the mask, a message's pictures and videos are screened on the safety
  node (`attachment-screen.ts#screenAttachments`, Decision #684) when its conversation is pre-hire
  (exposed labels), a pre-hire first contact (covered labels too) or reaches a minor
  (`comms.fn_send_reaches_minor`: both tiers in any conversation, a project room included). It fails
  closed: a scope lookup that throws screens, a node that does not answer is a `503` with nothing
  written, and production without `MODERATION_BACKEND_LIVE` refuses every screened send.
- Probes: `pii_corpus.sql` (the twins), `pre_engagement_mask.sql` (the triggers).

**Tier 2 — database enforcement (shipped).** `trg_mask_message_pii` (`comms.project_messages`) and
`trg_dm_messages_mask_pii` (`comms.dm_messages`), both
`BEFORE INSERT OR UPDATE OF body, body_delta`, `SECURITY DEFINER` (`00001300` / `00001840`). Each
first drops a `body_delta` that does not spell the stored `body` exactly (`comms.fn_delta_text`, in
every phase), so a Delta cannot smuggle what the body hides (#340, SEC L2). Each then resolves the
protected engagement (`projects.is_protected_phase` for a channel's project;
`comms.fn_dm_is_protected` for a DM: an engagement, the marketplace window or a cooling-off, T&S
P2b), runs the `STABLE` `comms.mask_pii(text)` (no client role
executes it, SEC L9), and on any hit rewrites `body`, nulls `body_delta`, and sets `pii_masked` /
`pii_categories`. It fires on every
insert path, so a client that skips the services is still masked. A sender's edit
(`edit_own_messages`, column grant `UPDATE (body, body_delta, edited_at, deleted_at)`) is masked the
same way, and `pii_masked` / `pii_categories` are not client-writable, so an edit cannot clear an
earlier hit (closes Decision #147 flag (c)). `comms.dm_messages` has no `UPDATE` policy. The phase
cannot be lifted by a client: `handover_unlocked_at` is a derived column and `status` moves only
through `set_project_status` (`00001895`).

**Beyond messages (T&S P2c, Decision #742).** Every other text one side of an engagement writes for
the other is masked as its messages are, by one `BEFORE` trigger per table
(`comms.tg_mask_protected_surface`) asking one scope (`comms.fn_surface_mask_scope`): every contact
and financial detail while the phase holds (`comms.fn_surface_is_protected`, the one predicate), and
the financial ones in every other phase, the Unlock included (Decision #742 (a), extending #683;
PRD-D20). The surfaces are a group's name, a ticket's title, descriptions, checklist and due-date note,
a submission's words and its review feedback, a revision request's reason, a cohort sitting's title and
a calendar entry (an engagement's, or one on someone's own schedule once a counterparty is seated on
it, asked about the pair: `comms.fn_pair_mask_scope`; PRD-D19). Since PRD-D21 (Decision #750) they
include the text around the work: an entry's location and notes, a workload report's and a status
change's reason, the terms' addendum, a service's brief and answers, an application's and an
invitation's words, a sale request, and a quote or a discovery call between a buyer and a seller never
connected. The rest of a brief (its stages, staffing roles, open seats, budget notes, a cohort's name,
a curriculum) is public copy, refused at the floor. A personal project's text and an entity channel's
name are never masked. Markup is read as shown and a checklist keeps its ids. A shared file's name is masked in what
its reader sees (`comms.attachment_names`), never in its owner's library row. Each surface's write
service runs Tier 1 first (`services/messaging/surface-screen.ts` over `comms.fn_write_mask_scope`: a
financial detail refused in every phase, a contact detail inside the phase), and
`comms.create_group_thread` refuses a group's name its mask changed itself.

**Tier 3 — asynchronous deep NLP (built, gated off; T&S SN6, #653).** The **Microsoft Presidio**
analyzer (spaCy NER + Presidio pattern/context recognisers) on the self-hosted safety node
(`Projective-Safety`, Decision #345): one private 4 vCPU / 8 GB VM it shares with the upload malware
scan and the publication gate (Decision #340, ruling T5; EPI §6.1). It runs **after commit**, off the
send path. `comms.tg_enqueue_tier3` (`AFTER INSERT OR UPDATE OF body` on both message tables,
`00001300` / `00001840`) queues a message with a body wherever the one protected predicate holds
(`projects.is_protected_phase` for a room, `comms.fn_dm_is_protected` for a DM) into
`ops.moderation_queue`: its id, its kind and why, `unmasked` or, when Tier 2 masked part of it,
`near_miss` (SEC T3-4); an edit that changes the body queues it again (T3-1). Every minute the
`moderation-drain` job (`POST /api/ops/cron/moderation?limit=100`, `MODERATION_CRON_SECRET`) runs
`ModerationBackendService.drainQueue`: it leases rows (`ops.lease_moderation_queue`,
`FOR UPDATE SKIP LOCKED`, two minutes), reads each stored message and its sender's fragmentation
window (`ops.tier3_window`: the same sender's messages into the same room or conversation in the last
`moderation_fragment_window` minutes, at most its count, read at drain time so no second copy of a
body exists; ruling T2.2), normalises with P1d's `normalizePii`, and posts
`/presidio/analyzer/analyze` with Projective's six recognisers (`packages/types/comms/pii-recognizers.ts`,
ported from the corpus the node was tuned with, sent as `ad_hoc_recognizers`). Leakage is the highest
score times its entity's weight (`moderation_tier3_category_weights`); at or over
`moderation_tier3_review_threshold` (0.65: a phone number with no context word scores 0.4 and stays
under it) one automated finding is filed (`ReportsBackendService.fileAutomatedFinding`, detector
`presidio`, reason `contact_leakage`). The window is joined with a fragment's whitespace and
punctuation dropped where it holds no letter, so split digits rejoin as one run, and an offset map
keeps each character's message: a finding that spans two or more messages, the newest among them,
files one `evasion_fragmentation` finding (detector `fragmentation`; ruling T2.3). Evidence is ids,
categories and scores, never text, and a message a pending finding already names is not filed again.
Tier 3 never writes `comms.*_messages`, nothing restricts or tells the sender, and a penalty follows
only a reviewer's action in `/admin/reports` (R3; the **Consequences** ladder, `PRODUCT_SPEC.md`
§Messaging 1). **It fails open** (EPI §3.2): with `MODERATION_BACKEND_LIVE` off or the node
unconfigured the drain leases nothing, and with the node down a row backs off (2^attempts minutes, at
most an hour) while Tier 2's mask holds. The analyzer keeps no payload after scoring and is not a
sub-processor (message bodies never leave Projective's own infrastructure). **Known gap: the analyzer
is English only.** A message in another language is scored by the pattern recognisers alone, and its
context words lift no score (EPI §6.2, Languages). The two message tables are queued, and since T&S
P2c (#742) every other counterparty-visible text (SEC T3-3) and a shared file's name too, each
scored alone, with no fragmentation window.
**One thing does leave: a URL a message carries.** When a reader previews it
(`POST /api/links/preview`) or opens it through `/exit`, `files/link-scan.ts` sends the URL alone,
never the message, to Google Web Risk (`files/link-reputation.ts`) (#340 (j)), which replaced Safe
Browsing v4 because that licence is non-commercial (Decision #340, ruling T5).

**Why self-hosted, zero-SaaS.** Enterprise trust & safety APIs (Sift, Hive Moderation and peers) were
rejected: per-message pricing scales with the busiest surface on the platform, every protected-phase
message would be shipped to a third-party processor, and their synchronous review would sit on the
send path. The chosen split puts the cheap, deterministic checks where they cost nothing (in-process
Tier 1), the guarantee where it cannot be bypassed (Postgres Tier 2), and the expensive judgement
where latency does not matter (self-hosted Tier 3), for one small container's compute.

**Public surfaces (T&S P2a, Decision #634).** The permanent prohibition on contact and payment
details in public copy (`PRODUCT_SPEC.md` §Messaging 1.B) is a database floor, and the doors
translate it. A `BEFORE INSERT OR UPDATE OF` trigger on each public table (`00001895`:
`security.tg_refuse_public_pii` for free text, `security.tg_refuse_public_link` for structured
links, both `00001001`) categorises every changed column with Tier 2's own categoriser
(`comms.fn_pii_categories`, #628), every string of a `jsonb` column and every link in its markup
included, and **refuses** with `22023`, DETAIL the column, HINT `public_copy`. It never masks and
ignores `handover_unlocked_at`. Clients write several of these tables directly, so only a trigger
holds every path. The write services (the catalogue writes, `org.save_profile`'s service, the
project setup writes, the review doors' service, enterprise signup) answer it as a `422` on the
form's field (`publicCopyRefusal`, `packages/backend/core/public-copy.ts`). Since PRD-D17 and
PRD-D18 (Decision #737) the floor covers the whole public profile (names, skills, every ledger row,
portfolio pieces, showcase alt text) and a listing's tags and collections, 22 triggers in all; a
door writing a list judges each row first so the `422` lands on the row's own field
(`experience.2.orgName`), and tags and collections, like a listing's other copy, have no client
write (#621 (C)).

### Content moderation — the Two-Zone model (Decision #148)

`PRODUCT_SPEC.md` §Messaging 1.C. **Public Glass Front** surfaces are screened proactively before
publication; the **Private Collaborative Workspace** is moderated reactively, from user reports.
The reactive loop is built: the report route and its entry points (T&S R2, #635), the sink (R1,
#533), the penalty writer and the Standing link (R4, #625; R5, #629) and the reviewer (R3, #632). The
classifiers below are **planned**.

| Zone | Buckets | Tables | Automated explicit-content screening |
| :--- | :------ | :----- | :----------------------------------- |
| Public | `avatars` · `showcase` · `catalogue` · `public_assets` | `org.users_public` (`headline`, `bio`, avatar/banner), `catalogue.*`, `marketplace.service_blueprints`, published `projects.projects` copy | **Required** before publication |
| Private | `project` · `messages` · `personal` · `workspace` | `comms.project_messages`, `comms.dm_messages`, `projects.stage_submissions`, `files.items` in private buckets | **None** (the Decision #147 contact filter still runs) |

**Known illegal imagery is matched in both zones (T&S H1, Decision #731; ruling T5 ⚖️).** It is
platform integrity, not screening, so the Private zone's "None" does not exempt it (`PRODUCT_SPEC.md`
§Messaging 1.C). Every picture an upload admits (a still, a video's poster) meets
`services/files/known-image-match.ts` `knownImageMatch` in the one admission sequence, after the
decode and before the envelope, in every purpose (`library_any`, `library_media`, `contact`,
`intake`); a PDF, an archive or any other file is not a picture and is not matched. `HASH_MATCH_LIVE`
(default `false`) stays off until counsel names the provider, the reporting body and who may open
held material, and the `none` matcher is the only one wired: off, the matcher is never called and no
picture or hash leaves the platform. A match is never promoted: `settleAdmission` calls
`files.hold_known_image`, which parks the row `quarantined` with its quarantine object kept for
preservation, records why in `files.item_holds` (RLS on, no policy: no client reads it), and writes
one `files.hash_match` error row to `ops.log_entries` naming the file's id and the matcher; the
uploader gets the same generic 422 as a hostile file. A matcher that throws fails closed (503, nothing
promoted). `files.fn_item_bytes_held` counts a hold, so neither the 30-day purge nor an account
erasure takes the bytes, and the `/contact` sweep and Remove leave a held upload alone. Not matched
yet: a sale original over 50 MiB (`large-uploads.ts` checks it on its own path, not this sequence) and
a video's frames beyond its poster.

**The publication gate (`@server/services/media`, built by T&S SN3, Decision #645).** Quarantine
admits every upload into a private library (`personal` / `workspace`, §Storage Lifecycle); a public
object only ever comes from a later **publish** step: the rendition cut `writeRendition`
(`media/showcase-rendition.ts`) into `avatars` / `showcase`, which every avatar, showcase slot,
listing picture (`cutShowcaseRendition`) and group photo (ruling T3 (b)) goes through, and the copy a
library picture made Public is served as (`files/public-copy.ts`, ruling T3 (a)). Each calls
`publication-gate.ts` `screenForPublication` once, on the decoded pixels, **before** the WebP tiers
are cut; re-hosted favicons — a link card's, and a profile directory institution's logo
(`directory-logo.ts`, Decision #694), both raster-sniffed and capped at 64 KiB — are the one
`public_assets` write it skips (EPI §6.3):

1. Decode the library original (the Worker's `stills` job, fit within 1280 px) and send it to the
   safety node's `POST /screen/image`; an animated GIF also goes to `POST /screen/video`, which
   samples one frame every 2 s, at most 30, the first and last always (ruling T2). The
   `moderation_image_thresholds` platform param rides each request (Decision #345 (e)), and the
   node's `ocr_text` runs through Tier 1 (`piiCategories`) in memory, never kept.
2. **Clean** → cut tiers, write the public object, attach (`org.set_profile_avatar`,
   `org.save_showcase`, the catalogue write) as today.
3. **Flagged** → no public object is written and nothing is attached; the publish answers `422`
   with the category, and the owner receives the mandatory `publication.refused` correction notice,
   with one automated finding per detector that fired (`nudenet`, `ocr`; ids and scores only,
   `ReportsBackendService.fileAutomatedFinding`). The library original keeps `status = 'uploaded'` —
   it is the owner's private file and stays usable privately. `quarantined` remains reserved for
   hostile bytes found by the sniff.
4. **Classifier unavailable** → fail closed: the publish answers `503` and is retryable; nothing is
   published unscreened. Production with `MODERATION_BACKEND_LIVE` off, or without a usable node,
   refuses every publication the same way; development publishes unscreened after one log line, and
   `pj.dev.moderation` simulates each verdict there.
5. Every verdict is kept in `files.publication_screenings` (`files.record_publication_screening`,
   service role, which also sends the notice). Only pictures may be made Public, and a Public library
   picture is served as its screened, metadata-stripped copy (`files.fn_reads_public_copy`).
6. **Suggestive** (Decision #686) → the node is also sent NudeNet's covered labels
   (`SUGGESTIVE_IMAGE_THRESHOLDS`, never the param), which never refuse: the verdict is kept clean
   and `suggestive`, and `files.fn_is_suggestive` marks the picture and everything cut from it. A
   publisher under 18 is refused instead, with a `child_safety` finding. A marked picture is withheld
   from a signed-in viewer who is not provably 18 by their stored date of birth
   (`files.fn_withholds_suggestive`): in SQL by `files.fn_public_media_ref` and `org.profiles_index`
   under the viewer's own JWT, and, for reads shared across viewers (the explore catalogue, an
   anonymous retry, the media proxy), by `services/files/suggestive-media.ts`, whose request scope
   the global middleware opens beside `runWithCurrency`.

A picture the node passed is then screened by **Sightengine** (T&S SN4, Decision #651), the
violence and hate-symbol models, on the same still and the frames the node sampled; one verdict is
NudeNet ∪ OCR ∪ Sightengine, and a picture the node refused is not sent.

**Public text** (a headline and a bio, every other word of a public profile and every team's,
business's and organisation's name (PRD-D23, Decision #748), listing, product, article and service
copy, a project's brief)
is screened for hate, abuse and threats by Sightengine's text model before it is saved
(`services/moderation/public-text-screen.ts`), and refused with a 422 on the field, never masked. The
write services are the only writers of public copy (Decision #621 (C), Option A′; #650): each screens,
then calls its door (`org.save_profile`, `org.update_workspace`, `org.create_workspace`,
`org.save_portfolio_piece`, `org.save_showcase`, `org.update_enterprise`, `catalogue.create_listing` /
`save_listing` / `duplicate_listing` / `request_sale`, `projects.create_project` /
`save_project_brief`, `marketplace.instantiate_service_blueprint`) as `service_role` with the acting
user, proven from their own token (`core/acting-user.ts`). The doors are definers that act for the user
they are passed (`security.fn_assume_actor`); no client role executes them or holds a write grant on
those columns (00002510, 00002520). The contact and payment ban (Decision #147 §1.B) stays the
database's own floor under them.

**The classifier stack — self-hosted first.**

- **Primary:** the self-hosted safety node (`Projective-Safety`, Decision #345): **NudeNet** 320n
  (image nudity/exposure detection) and **Tesseract** OCR whose text Microsoft Presidio, the Decision
  #147 Tier 3 service, scores for contact and payment details written into an image.
  CPU inference only, no GPU, reachable only from the media service on a private network, no payload
  retained after scoring.
- **Hosted (ruled, T2 (b), (c); built gated off, T&S SN4):** Sightengine, for what the node does not
  cover: violence and hate symbols in public pictures, hate, abuse and threats in public text. Never
  NudeNet's fallback. A sub-processor of **Glass Front** material only (EPI §3.4); private content
  cannot be sent to it (a request is built from a Glass Front target alone). `HOSTED_MODERATION_LIVE`
  stays off until a human signs its data-processing terms; until then production refuses each
  publication and public-copy write with a 503.
- Thresholds per category are tunable configuration, not code (`moderation_image_thresholds`); every
  verdict (category scores, model versions, decision) is kept in `files.publication_screenings` so a
  disputed refusal can be audited.

**The reactive reporting workflow (private and public zones alike).**

1. **File** — `POST /api/reports` (thin: Zod + auth; T&S R2, #635) →
   `ReportsBackendService.fileReport` (`packages/backend/services/moderation/`, built by T&S R1). The
   client sends only the subject (`subject_type`, `subject_id`) and a `reason`; the service reads the
   subject **under the reporter's own JWT** (a subject they cannot read answers 404 and nothing is
   filed: a report is never a way to read something), then builds the **evidence snapshot
   server-side** from the stored row — body, author, room/thread, timestamps, and for a file its id,
   `content_hash` and a copy of the bytes at `evidence/{report_id}/{file_id}` — never from
   client-supplied text, and files it through `ops.file_report` as the service role. Detectors file
   through `fileAutomatedFinding` → `ops.file_automated_finding` (ids, categories and scores only).
2. **Store** — one `ops.reports` row, `status = 'pending'`. The snapshot is immutable for every role
   (`ops.fn_guard_report`), and deleting or editing the original afterwards leaves it intact.
3. **Review** — an `ops.admin_users` reviewer works the queue at `/admin/reports` (T&S R3,
   Decision #632): `ops.list_reports_for_review` (pending reports `child_safety` first, each with its
   evidence, its author's refusal counts and penalties), `ops.read_report_subject` (the rows a report
   names, read now and audited) and `ops.resolve_report`, which moves a `pending` report to
   `dismissed` or `actioned` once, with `resolution_notes`, `resolved_by` and `resolved_at` in one
   statement. All three are operator doors (`security.is_admin()` inside); the reporter's identity is
   never projected to the reported party.
4. **Penalise** — `actioned` calls `security.fn_issue_content_penalty` (T&S R4, #625): one
   `trust_score` row on the author (as the freelancer they work as, else as a person), sized by the
   reason's dial or the reviewer within a ceiling, `source_id` = the report. The penalties trigger
   writes the one Standing sum to `org.entity_standing.penalty_severity` and recomputes (T&S R5, #629);
   a lower score can demote the rung (`org.standing_events` records `demoted`). The author is told
   through the mandatory `moderation.action` notice — what was upheld and the penalty's effect, never
   who reported — and a person who reported is told only that it was reviewed (`report.reviewed`).

**The `ops.reports` shape** (migrated by T&S R1 in `00000013_tables_ops`; columns, CHECKs and
indexes in [`database/ops/Tables.md`](../database/ops/Tables.md), Zod SSOT
`@projective/types/ops` `reports.ts`). One sink for three sources (Decision #340 T4, #496 (A)):
`source` `user` · `automated` · `notice`, with `reporter_user_id` set exactly on a `user` row
(checked on INSERT, so its `ON DELETE SET NULL` lets a report outlive its reporter, #496 (d)),
`detector` exactly on an `automated` row and a counsel-shaped `notice` block exactly on a `notice`
row. The subjects are the eight above plus `review` (#487 (d)) and `workload_report` (PROJECTS EX4);
`reported_user_id` is the author R4 penalises. The reason is a closed vocabulary (Decision #533):
`contact_leakage` · `evasion_fragmentation` (the fragmentation detector's alone) · `harassment` ·
`hate` · `sexual_content` · `child_safety` · `violence` · `illegal_content` · `spam_or_scam` ·
`impersonation` · `intellectual_property` · `other`. A reporter reads their own rows, operators read
all, the reported person reads none; no client role writes; one pending report per reporter and
subject, 20 per reporter per day (`PR429`).

**Copyright notices and the takedown hold** (MARKETPLACE SC8, Decision #496; [`database/ops/Functions.md`](../database/ops/Functions.md)
§Copyright notices). A `notice` row's subject is always a `listing` (a `listing` or `service` report
may carry a claim too), its `notice` block is `CopyrightNoticeSchema` and its snapshot the listing's row
in a listing report's shape. It is filed only by `ops.file_copyright_notice` — service role, behind the
public form's per-client limit and Turnstile check (`CopyrightBackendService`), and refused `55000`
while `security.platform_params.copyright_notices_enabled` is off (⚖️ counsel; no build switches it on) —
never by `ops.file_report`. An operator's `ops.take_down_listing` pauses the listing through
`catalogue.fn_apply_listing_status` (the status door's own write) and sets the hold on
`catalogue.listings` (`takedown_*`; a CHECK keeps a held listing off `published` for every writer,
`set_listing_status` answers `PT423`); `ops.lift_listing_takedown` and a dismissed claim
(`ops.resolve_report`) lift it. A listing's manager answers once with `ops.file_counter_notice`
(recorded on the report). The service drops the public catalogue's cache when a hold is set or lifted,
and mails the complainant through the no-account transport; the complainant's address is never
answered to the seller.

**Why this split.** Proactive screening is spent only where content meets strangers — a small,
bounded volume of profile, showcase and listing media — so a CPU container covers it; the private
zone, where volume is unbounded and false positives would block legitimate creative work, costs
nothing until a person asks for review.

### Catalogue services (the first WRITE surface)

The seller-side Catalogue (`/catalogue` + the per-item workspace `/catalogue/[id]`) is the **first
write-oriented** implementation of the contract, through the same thin/fat split: `CatalogueService`
(client) → `/api/catalogue/{list,item,create,update,status,media,media/reorder,media/save,batch,duplicate,skills}`
(thin: parse + Zod + auth guard, and the age gate on a publish) →
`services/catalogue/CatalogueBackendService.ts` (fat) → `ServiceResult<T>`. It is **live only**, as
the signed-in seller: reads under the catalogue policies (`live-catalogue.ts`), writes through the
`catalogue.*` doors (`live-catalogue-writes.ts`) — `create_listing`, `save_listing` (with
`expected_updated_at`: a stale save is a `409` whose `details.current` is the listing's current
`updatedAt`), `apply_listing_media`, `set_listing_status`, `set_listings_status` (one outcome per
listing) and `duplicate_listing`. `update` reads its body as JSON whatever its content type, because
the workspace flushes unsaved edits with `navigator.sendBeacon` (a `text/plain` Blob) when the page
is hidden. `media/save` keeps the showcase's existing items by file (emptying a slot or editing its
alt text, no re-cut) through the same `apply_listing_media` door; `skills` answers `org.skills`
labels for a typed prefix. The SEO tags typeahead is `GET /api/search/suggest-tags?q=`, a thin
route over `ExploreBackendService.suggest` that offers the skills and categories it matched as tags. A guest gets a `401` and an outage a `503`, never a sample
catalogue. Cross-boundary shapes are the Zod SSOT at **`@projective/types/catalogue`**; pricing is
**not forked** (`ServiceType`, `EntityPricing` and the discovery `ticketPrice`/`sessionPrice`
fields are reused). A listing's `offer` is mapped to and from its blueprint or product columns in
one module (`offer-columns.ts`), so a field cannot be written under one name and read under another.

**One card mapping (Decision #217, plan §4.6).** The discovery card a listing renders as is built by
the pure `listingCardItem(source)` (`@projective/types/explore/listing-card.ts`), which both the
explore assembler (`live-catalog.ts#assemble`, from rows) and the workspace's live card (from the
edited `ListingDetail`, which satisfies `ListingCardSource` as it is) call. A contract test holds
the two row mappings to the same item for every fixture listing
(`services/catalogue/card-fidelity.test.ts`). The showcase rows are mapped to slots once, too
(`services/catalogue/listing-media.ts`): a slot is drawn from its public 16:10 rendition.

**Showcase renditions.** The profile showcase and the listing showcase share one cut,
`services/media/showcase-rendition.ts#cutShowcaseRendition`: the caller's library asset is re-read
under their session, slot 1 takes a still only, and the pipeline (service role) writes a public
rendition owned by the surface's owner. The surface's own door then decides, under the caller's
session, whether it may be placed (`org.save_showcase`, `catalogue.apply_listing_media`); a refusal
retires the rendition.

**The item workspace store.** `/catalogue/[id]`'s islands (lane outline, header band, canvas,
footer rig, panel) share `features/catalogue/core/workspace-store.ts`, the one network owner for
the listing. It autosaves 800 ms after the last edit with a **section-scoped** patch (every field of
each Edit section that changed) against `expectedUpdatedAt`. A `409` is first compared with the
server's copy: if every patch field still holds what this tab saved or last beaconed, the bump was
its own (a showcase write or a landed beacon moves `updatedAt` too) and the save is retried
silently; otherwise the seller chooses Reload theirs or Overwrite with mine. The rules are pure, in
`workspace-model.ts`.

**The owner's buyer simulation.** `CatalogueBackendService.previewView` composes the same
`EntityView` `/view/[id]` renders, through the same assembler, from `resolveListing(slug, { as:
"owner", actor })` (`services/explore/listing-source.ts`): the listing read with the seller's own
token, draft and paused included. A listing that is not the caller's resolves exactly as a missing
one (`404`), so the answer never reveals that it exists.

**Analytics and Clients (plan §4.7, §9.2).** Two read-only fat services sit beside it, behind
`GET /api/catalogue/analytics` and `GET /api/catalogue/clients` · `/api/catalogue/clients/<handle>`
· `/api/catalogue/waitlist` (a group-session listing's queue, `projects.get_listing_waitlist`,
Decision #455)
(thin: auth guard, then `?listing=` (a `svc-`/`prd-` slug, the workspace tab) or `?scope=`
(`ConsoleScope`, the console view), `?period=` and the dev-axis `?sim=`, each refused with a `422`
keyed by parameter; the handle is a `ClientKey` with its `@` stripped). Both resolve a scope to the
seller's listings in one place (`services/catalogue/listing-scope.ts`; a collection scope reads
`catalogue.collection_listings`), and both keep their arithmetic in a pure module the tests hold
without a database:

- `CatalogueAnalyticsBackendService.overview` reads `analytics.daily_rollups` under the seller's
  JWT through the INVOKER `catalogue.get_listing_rollups` (`analytics` is not an exposed schema;
  the table's own policy still decides), paged past `max_rows`, and assembles tiles (gross, orders, conversion, churn, Standing
  impact), the revenue series (daily; weekly for `90d` / `12m`), the funnel, the booking heatmap
  (only when the scope sells sessions, in the seller's timezone), keywords and the console's top
  listings (`analytics-model.ts`). A rate is `null` below 20 in its denominator and a keyword is
  listed only from 5 sessions (Decision #217(k)). Gross stays in the one currency it was taken in
  and is converted through `FxService` into the display currency only when it spans several; a
  currency with no rate counts as nothing, never 1:1. The window ends on the last rolled-up UTC day
  (`lastRolledUpDay`: yesterday once the 02:10 job has settled at 02:30 UTC), so today is never in
  it and the canvas says so. Standing impact (#217(h)) counts the reviews on, and the project
  stages completed from, listings that carry a CREATE category; with none in scope the tile says so
  rather than printing 0.
- **The console header's rollups are the same tiles, not a second count.** `CataloguePage.stats`
  (the `CatalogueRollups` sentence) takes its gross volume, change, orders and conversion from
  `live-catalogue-analytics.ts#liveHeadline`: the same scope resolution, rollups read, window and
  pure `buildAnalytics` as `overview`, copied out of the tiles by `analytics-model.ts#headlineOf`.
  Its scope is the lane's type segment (`all` / `product` / `service`), which is also what the
  console's Analytics view covers unless an explicit `?scope=` (a delivery model or a collection)
  narrows it. The list read accepts every `AnalyticsPeriod`, `12m` included, so a period chosen on
  the Analytics view moves the header with it. Only what is live and the average review are counted
  by the list read itself. `analytics-headline.test.ts` holds the agreement on the pure copy and on
  the live read over a stub database.
- **The canvas** (`features/catalogue/components/analytics/AnalyticsCanvas.tsx`, shared by the
  console's `?view=analytics` and the workspace's `?tab=analytics`) fetches `/api/catalogue/analytics`
  after first paint, through the pure view-model `core/analytics-view.ts`. While a read is in flight
  it shows skeletons, and a failed read shows its reason and a Retry. It never shows zeros or the
  previous window's figures. A tile below its threshold prints "Not enough data yet", with the
  threshold in a tooltip. A funnel whose first step is under 20 is printed as counts, not drawn.
- `CatalogueClientsBackendService.pipeline` calls `catalogue.get_client_pipeline` once and maps it
  (`client-pipeline.ts`): rows outside the scope, or with no buyer handle (an order a team placed),
  are dropped; buyers fold into one card at their most urgent `laneOf` lane; action-required cards
  lead by severity (`dispute_open` › `revision_requested` › `reschedule_open` › `handshake_pending`
  › `submission_pending` › `inquiry_unanswered`), then recency. `client` adds the buyer's directory
  identity, the pair's one DM thread (read, never minted) and their open reschedule rounds through
  `ScheduleBackendService.openReschedules` (the calendar's own coordination read and privacy
  projection); a buyer with nothing in scope is a `404`.

Unlike the listing reads, these two have a **fixture path**: with `CATALOGUE_BACKEND_LIVE=false` they
answer deterministic fixtures for each state of the `catalogueAnalytics` / `clientPipeline` dev axes
(`?sim=`, ignored live), built over the fixture catalogue and passed through the same pure modules.

Every write drops the public catalogue's cache (`invalidateCatalog`) and re-embeds what it touched
(`reembedInBackground`); a listing's embedding text includes its search tags and its search-result
description (`core/embedding-text.ts`). Seller-ness is **not a hard server-side redirect**: the Dev
Context Switcher must be able to flip an authed dev to a seller persona at runtime, so no route
gates on `isFreelancer` (Decisions #14/#16/#48) and RLS plus the doors are the real access gate. The
publish gate (`publishReadiness`) is enforced client-side (to explain the Publish action) and in the
database. Feature history: Decisions #53 and #217.

**`WalletBackendService`** (`services/finance/`) is the context-scoped Wallet & Finance surface
(`/wallet` — one command-centre page and its action dialogs) — the 14th thin/fat read and the finance domain's first
WRITE surface, over the finance Zod SSOT (`@projective/types/finance`). Thin `WalletService` (client) →
`apiFetch` → `/api/wallet/{overview,switcher,transactions,activity,payouts,funding,methods,invoices,
access,conversion,action}` (thin routes = HTTP + Zod + guard, NO server capability gate) → the fat service →
`ServiceResult<T>`. **All money math is the server's** (`live-wallet.ts` and the database doors): the
three-state balance projection, the commission→vault-cut→template→remainder-to-vault team split
(finance-model §5), FX conversion + `Intl` formatting into the viewer's display currency, the KYC gate
— the client only formats the returned `MoneyView`s (never computes a balance/split/fee/conversion).
The read projections + action inputs + the `MoneyView`/`WalletQuery`/`WalletSim` shapes + the pure
`formatMoney`/`capabilitiesForRole` helpers are the SSOT at **`packages/types/finance/wallet.ts`**.
**Reads are always live; every money write is behind `FINANCE_BACKEND_LIVE` (PRD-B3, LD2).** There
is no fixture wallet: every read projection reads the caller's own `finance.*` rows under their JWT
(`wallet-scope` · `live-wallet` · `wallet-ledger`), whatever the flag says, so a person still sees
their real wallet with it off; a guest gets a 401 and a failed read a 503, never a sample. Every
user-initiated money write a finance service makes passes ONE chokepoint first,
`services/finance/money-gate.ts` (`refuseUnlessMoneyLive` · `moneyWritesLive`), in the call order
of §Integration Blueprints → Stripe 1.1: signed in (401), then the flag (503 "Payments are switched
off on this server.", `details.code = "money_writes_off"`), then the action's own checks and its
door. That covers every `/wallet` action (the Stripe-backed ones, which also need Stripe's keys, and
the internal moves: transfer, distribute, fund-escrow, recurring rules, payout schedule, spend
requests and decisions, pots), checkout orders and approval requests, invoicing terms and billing
controls, invoice payment, paid revisions and dispute writes. With it off the wallet draws every
offered action locked with the reason (`live-wallet.actionsFor`, `MONEY_LOCKED`), so no control
offers a press that can only be refused. `money-gate.test.ts` proves each
refuses before any request; `money-gate.gate.test.ts` fails when a finance door the database does
not declare `STABLE` is called from a function that skips the chokepoint, unless it is allowlisted
with its reason (the service-role webhook and cron doors, a rate lock, telemetry). Money a project's
own lifecycle moves is behind the same switch (PRD-B7, #734): each `ProjectBackendService`
settlement step whose door moves money (accepting a submission, approving or opening a stage, a
Fair Exit on a stage or a ticket and its contest, cancelling a project) asks `moneyStepRefused`
after the signed-in check and answers the same 503 before any request. A revision request, a paid
round's raise, completing or reopening an engagement and the previews move none and keep working,
and the fixture road, whose stub moves none, is not refused. `settlement-money-gate.test.ts` and
the static `settlement-money-gate.gate.test.ts` hold it. The board's own escrow side effects (a
claim, a move, deleting a stage or a ticket) are not behind it yet (PRD-B9, #734 (b)).
The wallet is the **finance face of the active context**
(Decisions #16/#17): the same route resolves a different wallet via a `?w=scope:id` switcher override.
Full feature detail is logged in the root `CLAUDE.md` §8 Decision #55; the single-page presentation
that replaced the deep pages is Decision #122.

### Saved services (the one saved / favourites system, Decision #180)

Every star, save and favourite control writes through ONE path: `SavedService` (client,
`features/saved/core/`) → `/api/saved` (thin) → `services/saved/SavedBackendService.ts` (fat) →
`ServiceResult<T>`. The fat service keeps each kind's save in the store it already had — bookmarks
(`org.user_bookmarks`, fileable into `org.user_bookmark_collections`) for listings, people and
project channels; the project star (`projects.user_preferences`); the conversation star (dispatched to
`MessagingBackendService.setStarred` → `comms.set_dm_starred`); message favourites; the file owner's
star (dispatched to `FilesBackendService.star`) — and every write evicts the tenant's projects and
messaging read caches so the next read agrees. Follows stay `ProfileBackendService`'s; `/saved`
lists them read-only. `SavedBackendService.pins` answers when each thing of some kinds was saved,
keyed `type:ref`, for `NavPreviewBackendService` (`services/user/`, Decision #370), which composes the
inbox, project feed, catalogue console and workspace roster reads into the rail's right-click
previews and pins saved things first (`nav-preview-rank.ts`). **Live only** (like Profile and Files): there are no fixtures to save into, so
`dev:mock` answers 503 and the client rolls back; the Dev Context Switcher's `saved` axis substitutes
the set client-side. The client half is one optimistic discipline (`features/saved/core/optimistic.ts`:
apply → persist → roll back → announce) and one batched `/api/saved/state` lookup for the cards and
lanes whose own read carries no flag. Routes: ROUTING.md §Saved API. Zod SSOT:
`@projective/types/org` (`saved.ts`).

### Asset Management (`/files`) — two services, two gates

The asset hub is **two** thin/fat slices that share one screen, deliberately kept apart because they
have different trust models.

| Half             | Client (thin)         | Routes (thin)             | Service (fat)                             | Gate                        |
| :--------------- | :-------------------- | :------------------------- | :---------------------------------------- | :-------------------------- |
| The hub          | `FilesService`        | `/api/files/*` (20)       | `services/files/FilesBackendService.ts`   | **`FILES_BACKEND_LIVE`**    |
| The connectors   | `IntegrationsService` | `/api/integrations/*` (13) | `services/integrations/IntegrationsBackendService.ts` | **`INTEGRATIONS_BACKEND_LIVE`** |

Both default **off** (`isFilesBackendLive()` / `isIntegrationsBackendLive()` in `core/supabase.ts`).
Neither answers from fixtures any more: the mock corpora went in the 2026-09-23 mock removal, and
Decision #313 rules that the connectors never return to one — `packages/backend/mocks/registry.ts`
records what each gate governs today. Cross-boundary shapes are the Zod SSOT at
**`@projective/types/files`** (`assets` · `folders` · `listing` · `upload` · `dedup` · `sharing` ·
`downloads` · `quota` · `storage` · `categories` · `kinds` · `sim`) and
**`@projective/types/integrations`**. Surfaces: `/files` + `/files/[...path]` (dashboard) and the
reusable Asset Picker; feature code in `apps/web/features/files/`.

**One method per method, one route per method.** Each `FilesService` method corresponds to exactly one
fat method **under the same name** (`list` · `tree` · `item` · `quota` · `dedupCheck` · `uploadInit` ·
`uploadComplete` · `attachLink` · `createFolder` · `rename` · `move` · `remove` · `setVisibility` ·
`createShare` · `revokeShare` · `resolveShare` · `downloadGuard` · `recordDownload` · `history` ·
`inspect`), so a reader crossing the boundary never translates. Islands import the client service, never
`@server/services/*` — that import edge is what keeps the credential-touching half out of the browser
bundle.

#### Why the gates are separate, and must stay separate

`FILES_BACKEND_LIVE` going live means the platform touches **its own storage under the caller's RLS**.
`INTEGRATIONS_BACKEND_LIVE` going live means the platform makes **outbound calls to a third party
carrying somebody else's stored credential**. A single flag would make "turn on the file hub" silently
mean "start acting at Google Drive on behalf of every connected user" — so the two are independent, and
`INTEGRATIONS_BACKEND_LIVE` additionally gates the token vault: with it off, `seal()` **refuses**
rather than returning a reversible encoding, because a stub that base64s a token and calls it sealed
writes a row indistinguishable from a real one that would survive the gate flip as plaintext.

#### Three invariants the fat service exists to hold

- **`canManage` and `downloadedByViewer` are server-derived on every row.** `canManage` is an
  *authority* decision (a mounted channel attachment is read-only in the hub by product rule, not by
  ownership arithmetic) — a client computing it would be deciding its own permissions.
  `downloadedByViewer` cannot come from `localStorage` at all: that store is per-browser, gets wiped,
  and is wrong the moment the same person opens the asset on their phone.
- **The owner of a write comes from the session, never the payload.** Every mutation takes a
  `FilesActor` the route derived from `ctx.state.userContext`; a payload `ownerType`/`ownerId` is a
  **request** to act as that principal, which `authoriseOwner()` (`services/files/acting-principal.ts`)
  either evidences or refuses. This is **identity, not capability** — it decides who is calling, never
  whether their persona or plan permits the operation, because a server-side capability bounce would
  make every Dev Context Switcher axis inert (the switcher is a client seam the server cannot see,
  §8 Decision #53(b)). Dev axes travel as separate validated `sim*` query params (`FilesSim`).
- **Quota is metered always, enforced only when the param says so.** The service warns; refusal waits
  on `security.platform_params.storage_quota_enforced` (seeded `false`). When it does refuse, the
  `entitlement.denied` analytics event is emitted by the **app layer**, not by the trigger — a `RAISE`
  inside Postgres rolls back the analytics row written moments earlier (§8 Decision #58).

#### The file inspector and the streaming proxy (Decision #161)

A stored file opens in a new tab at **`/inspect/[fileSlug]`** (its `fil-` slug, Decision #563) — a shell-free page (route group
`(standalone)`, no `_layout`) whose controller is `features/inspector/routes/InspectScreen.tsx`. Two
server doors feed it, and they keep the two halves of the rule above apart:

- **What the page knows — `FilesBackendService.inspect(id, { share }, actor)`** (`anyone`-wrapped;
  `services/files/live-inspect.ts`, the pure projection `toInspectAsset` in `inspect-dto.ts`). It
  mirrors `objectFor`'s three read branches (share slug → `fn_resolve_share` + a service read; signed
  in → the user's client under RLS; anonymous → the anon client), admits only `source = 'supabase'`,
  `status = 'uploaded'`, not deleted, and returns one `InspectAsset` (`@projective/types/files`
  `inspect.ts`), validated with `InspectAssetSchema` before it leaves (a mismatch is a `503`). Every
  refusal is `404`. The canvas is chosen by the pure `resolveViewer(name, mime)` — extension first,
  stored type second — and a file whose original no browser draws (HEIC, TIFF, PSD) shows its `lg`
  WebP rendition, or the unsupported fallback without one. `access` (owner · member · share · public),
  `canManage`, `shareUrl` (the newest live item link, managers only) and `downloadCount` (managers
  only) are server-derived; the owner's handle, name and avatar come from `org.profiles_index` (the
  public profile door), so an owner with a private profile shows as `null`. **Every address on the
  DTO is a same-origin proxy or page route** — `AssetItem.url` / `thumbnailUrl`, which can be raw
  storage URLs, are never carried over. The page handler (`core/inspector-ssr.ts`, server-only) calls
  it directly, without an HTTP hop; the preview modal reads the same DTO through the thin
  `GET /api/files/inspect?id=&share=` (`FilesService.inspect`, `null` on a `404`; Decision #162).
- **The bytes — `MediaBackendService.streamAsset(actor, fileId, request)`**, behind
  `GET|HEAD /api/media/proxy/[fileId]` (a one-line delegate to `services/media/stream.ts`
  `streamAssetFor`; transport `core/storage-stream.ts` `fetchStoredObject`). Gate:
  `objectFor` (`live-objects.ts`); the response is STREAMED from storage's internal origin, never a
  redirect to a signed URL (none is minted since ASSET phase 1, Decision #SC9P1), so the page never sees a storage host, bucket,
  path or signed URL. Range / conditional requests pass through (206 · 304 · 416), headers are built
  from an allowlist with a never-`text/html` type policy and a sandbox CSP on anything not
  inline-safe, a share read is `no-store`, and a read never counts a download. A top-level
  navigation to the proxy ("Open image in new tab") is a `303` to the file's `/inspect/fil-…` unless
  `?raw=1` / `?download=1` (`features/inspector/core/proxy-navigation.ts`). Full contract:
  `documentation/database/files/Storage.md` §The upload pipeline. It sits under `/api/media/*` because
  the media services own byte delivery (`ROUTING.md` §Profile and media API). Since Decision #162 it
  is also the address every stored asset's preview and grid thumbnail carries (below); the redirect
  route stays only for its remaining consumers.

The page's canvases are islands that `fetch` the proxy (or point `<img>` / `<video>` / `<audio>` at
it) and load their engines — `three`, `pdfjs-dist` (legacy build), `highlight.js`, `dompurify`,
`docx-preview`, plus the existing `marked` — only by a memoised dynamic `import()` inside an effect,
never at module scope (Fresh's server snapshot evaluates every island module). Their decoder and
font trees (pdf.js wasm / cmaps / standard fonts / ICC profiles, three's Draco and Basis
transcoders) are served same-origin under **`/vendor/<lib>/<version>/…`** by the `vendorAssets()`
plugin in `vite.config.ts` (streamed from `node_modules` in dev, emitted into the client build for
`serve`); the paths come from `features/inspector/core/vendor-paths.ts`, versioned because Fresh marks
client-build files immutable. Engines only, never their CSS — every surface is reskinned with tokens
(Decision #161(E)). Fresh's Deno resolver ignores a package's `browser` field, so the client build
resolves `jszip` (docx-preview's dependency) to its self-contained browser bundle through the
`browserEntries()` plugin in `vite.config.ts`; bundled from its CommonJS `lib/`, the converted module
throws on load and the `.docx` canvas fails in production only.

#### Asset addresses and the preview modal (Decision #162)

**Every stored asset's address is the proxy.** `AssetItem` carries `assetId` — the `files.items`
uuid — beside `id`, which on a project, channel or conversation row is the
`comms.message_attachments` link id (one file posted twice is two rows) and on a hub row equals
`assetId`; `MessageAttachment` carries `assetId`, `mimeType` and `blurhash`. The producers build
every stored, uploaded file's addresses as `url = mediaProxyHref(assetId)` and, for an image,
`thumbnailUrl = mediaProxyHref(assetId, { tier: "sm" })` — `asset-row.ts` `assetAddress` (the hub,
public buckets included), `projects/live-files.ts`, `messaging/live-workspace.ts` — and a chat tile
as `mediaProxyHref(assetId, { tier: "md" })` (`projects/message-attachments.ts`). Project and
conversation rows read the stored upload metadata too (`withMediaFacts`: width, height, BlurHash).
Fixtures, web links and connector files keep their own URLs. The browser never sees a storage
host, bucket, path or signed URL in a listing; since ASSET phase 1 (#SC9P1) the library
picker (`media-pick.ts`, `media/library.ts`) and the share-folder listing (`live-library.ts`) read
through the proxy too, and `/api/files/object/[id]` is a `308` to it. The client resolver is
`apps/web/features/files/core/asset-media.ts` (`assetMediaSrc` · `assetMediaSrcset` ·
`assetPlaceholder`), a pure module that falls back to the row's own URL when there is no stored
uuid. Cost, flagged: each thumbnail is a proxied read holding a request worker and counting against
the per-identity 1,200-a-minute window (Decision #162 flag (c), #161 flag (g)).

**The preview modal embeds the inspector; it does not reimplement it.** `AttachmentPreviewModal`
(`features/projects/components/preview/`) fetches the asset's `InspectAsset` through
`FilesService.inspect` (a page-lifetime signal cache keyed by asset id) and mounts the inspector's
viewer through `useInspectorHost(asset, { signedIn, embedded: true })` (`features/inspector/hooks/`)
and the `components/embed/` components. `createInspectorShell(asset, options)` takes
`InspectorShellOptions { urlSync, print, embedded }` (all defaulted for `/inspect`, so that page is
unchanged); embedded means no `#L` hash reads or writes, no print dialog or print listeners, and
key listeners scoped to the `data-ins-key-scope` element rather than `document`. The registry maps
`model` to a handoff card in embedded mode (`embedModelHandoff`) on a page whose CSP has no
`'wasm-unsafe-eval'` or `blob:` connect (#161(D)). `/files` sends the `inspector` profile, so 3D
renders in place there (#396); `pageAllowsEngines()` asks the page's own policy rather than taking a
prop that could disagree with the header. A row with no stored bytes renders the legacy `FilePreview`.

**Where a file came from.**
`MessagingBackendService.attachmentSource(assetId, actor, { conversationId })` →
`services/messaging/live-attachment-source.ts` (`fetchAttachmentSources`) reads `comms.message_attachments` by `attachment_id` (index `idx_message_attachments_attachment`)
under the caller's JWT — RLS `view_attachments_if_member` (`comms.can_read_message`) decides what
comes back — then the DM or project message (deleted ones excluded), the senders and, for a
project message, the project and stage slugs for the link. It returns `AttachmentSource[]`
(`@projective/types/projects`), newest first: `/messages/<thread>?m=<id>` for a DM,
`/projects/<prj-…>/<stg-…>/chat?m=<id>` for a stage room, `…/discussion/chat?m=<id>` for the
project-wide room, and the room uuid for a private room with no other address (Decision #162 flag
(h)). The excerpt is the stored body — already masked at write time — collapsed and cut at a word
to 280 characters. A guest, or any failure, gets `[]`; mock mode answers from the fixture
conversations. Served by `GET|HEAD /api/messaging/attachment-source` through the messaging read
cache (ETag); the client is `MessagingService.attachmentSource`.

#### Who has access — grants and the Access tab (Decision #402)

`files.item_grants` names who else may open one stored file: a person, a team, a business or a
project, as a `viewer` or an `editor`. `files.fn_can_read` counts a live grant only while the file is
not `private` — the same terms as a #401 link share — and it is the one arm an entity's or a project's
file shares with a personal one, so a grant can widen a file beyond its library. An entity file's
`member_access` decides whether every active member reads it (off leaves the creator, the entity's
owners and admins, and the grantees); the `workspace` storage read withholds such a file's bytes with
`files.fn_storage_object_withheld`. A project's file always stays open to the project.

The rules sit in three definers, because who may grant to which workspace is not a row check:
`files.get_item_access` (the read; grants for the owner and editors, message shares for the owner),
`files.set_item_access` (one transaction for the tier, the member switch and the whole grant list; an
editor may change the grants only, a new grant needs the granter in the workspace or project), and
`files.list_access_targets` (the caller's teams, businesses and projects). The fat side is
`FilesBackendService.access` · `setAccess` · `accessTargets` (`services/files/live-access.ts`, pure
projection and refusal mapping in `access-dto.ts`); the routes are `GET|POST /api/files/access` and
`GET /api/files/access-targets`; the SSOT is `@projective/types/files` `access.ts`. The inspector's
Access tab is a dumb draft over `FilesService.access` / `setAccess`: Save sends only what changed, and
the saved reach is mirrored into `features/inspector/core/access-live.ts` so the bar's Share and the
Details row stay true after a save.

#### The connector adapter interface

`StorageAdapter` (`services/integrations/adapters/StorageAdapter.ts`) is the seam that stops a
connected Drive from becoming a second file model. Every implementation is a **real client of its
provider's API, never a fixture corpus** (Decision #313, owner ruling 2026-10-21): it receives one
connection's unsealed credential for one request and speaks only to that provider's fixed origin.
`adapters/mod.ts` → `createStorageAdapter(ctx)` is the one door that constructs one, and it refuses
(`unavailable`) while `INTEGRATIONS_BACKEND_LIVE` is off. Google Drive is the one reachable today
(Decision #394): it alone has a seeded `auth_config` and is enabled. `browse` and `browseLocation` run
under the caller's own storage-granted connection with a token claimed for the one call, and a
provider's refusal comes back in words by its adapter code. `importAsset` still refuses in words.

| Source         | Client                         | Paging cursor              | Download                       | Thumbnail               |
| :------------- | :----------------------------- | :------------------------- | :----------------------------- | :---------------------- |
| `google_drive` | Drive v3 (`supportsAllDrives`) | `nextPageToken`            | `webContentLink` / PDF export  | `thumbnailLink`, proxied |
| `dropbox`      | API v2 RPC                     | `list_folder` cursor       | `get_temporary_link` (4 h)     | none (bytes only)       |
| `onedrive`     | Microsoft Graph v1.0           | `@odata.nextLink` **path** | `@microsoft.graph.downloadUrl` | `…/thumbnails` `medium` |
| `frameio`      | Frame.io **V4** (Adobe IMS)    | `after`                    | `media_links.original`         | `media_links.thumbnail` |
| `s3`           | ListObjectsV2 + SigV4          | `NextContinuationToken`    | pre-signed `GET` (15 min)      | none                    |

```ts
interface StorageAdapter {
  readonly slug: string;                 // integrations.providers.slug
  readonly source: AssetSource;          // the source a produced row carries
  list(path: DrivePath, cursor: string | null, limit: number): Promise<StorageListing>;
  metadata(id: string): Promise<AssetItem | null>;
  folder?(id: string): Promise<{ id: string; name: string } | null>; // a breadcrumb's name
  downloadUrl(id: string): Promise<string | null>;
  thumbnailUrl(id: string): Promise<string | null>;
  thumbnail?(id: string): Promise<StorageThumbnail | null>; // the picture's bytes, read server-side
}
interface StorageThumbnail {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: "image/png" | "image/jpeg" | "image/gif" | "image/webp"; // sniffed, never declared
}
type StorageCredential =
  | { scheme: "bearer"; accessToken: string }
  | { scheme: "aws_sigv4"; accessKeyId: string; secretAccessKey: string; sessionToken: string | null };
interface StorageAdapterContext {
  connection: UserConnection;
  credential: StorageCredential | null;
  net?: Partial<StorageNet>;             // fetch · resolve · now — injectable for tests only
}
```

A failed call is a `StorageAdapterError` whose `code` is the refusal vocabulary (`unauthorized` ·
`forbidden` · `not_found` · `rate_limited` · `misconfigured` · `unavailable` · `provider_error`); its
message names the provider and status and never carries a URL, header or body. Each provider's
per-connection `config` is parsed against its own Zod schema in `@projective/types/integrations`
(`GoogleDrive…` · `Dropbox…` · `OneDrive…` · `FrameIo…` · `S3ConnectionConfigSchema`).

Seven decisions in that shape carry weight:

1. **It returns `AssetItem` / `AssetFolder`, never a provider row.** The picker, the grid, the table
   and the preview modal are then *literally the same components* for a mounted Drive file and a
   hub-native upload. A connector-shaped return type would need a second card family within a week.
2. **Paging is the provider's.** `cursor` is their opaque continuation token echoed back **verbatim**;
   a connector that pages by token cannot be resumed from an id we invented, and normalising one into
   the other loses rows silently at the boundary.
3. **A location is addressed two ways because the families genuinely differ.** Object stores (Drive,
   Dropbox, OneDrive, Frame.io) have folder objects with ids; key-prefix stores (S3) have no folder
   objects at all, only a delimiter convention. `DrivePath { folderId, path }` carries both rather than
   inventing ids or discarding the prefix.
4. **`downloadUrl` / `thumbnailUrl` are async and per-call.** Caching one on the asset row would
   persist a credential-bearing URL into a projection the client reads, and a signed URL that outlives
   its purpose is a leaked capability. A card's picture therefore never carries the provider's link
   (Decision #401): a row the provider can picture (Drive's `hasThumbnail`) carries the same-origin
   `driveThumbnailHref` (`/api/files/drive-thumbnail?connectionId=&id=&v=`), and
   `IntegrationsBackendService.thumbnail` reads it under the caller's own connection through the
   adapter's `thumbnail`, which `readThumbnail` (`adapter-support.ts`) fetches from that provider's own
   picture hosts only (every redirect hop re-checked and sent without the credential), within 8 s and a
   2 MiB stream-enforced cap, keeping only bytes that sniff as PNG, JPEG, GIF or WebP. So no reader's
   browser contacts the provider, the no-hotlinking rule `link-favicon.ts` keeps. Only Google Drive
   implements it (`lhN.googleusercontent.com`, `docs.google.com`, `drive.google.com`, asked at `=s512`);
   the others keep `thumbnail` absent and their rows keep their tile until their hosts are confirmed.
5. **The credential is a typed union, not a token string.** S3 signs every request with a key pair
   (or an STS session from an assumed role) and has no bearer token to hold; an adapter handed the
   wrong scheme refuses at construction. Which of the two an S3 connection uses is decided by where
   the bucket lives (Decision #314):
   - **An AWS bucket (no `endpoint`) is reached only by cross-account role assumption.**
     `config.roleArn` names an IAM role in the customer's account. Its trust policy names Projective's
     AWS account with the condition `sts:ExternalId = projective-{user_connection_id}`
     (`s3ExternalIdOf`). That id is derived and immutable and never typed by the customer, which
     guards against the confused deputy.
   - **The platform principal (`S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`) has no bucket access of
     its own.** It signs one STS `AssumeRole` call (regional `sts.{region}.amazonaws.com`,
     `DurationSeconds=3600`, `RoleSessionName=projective-{connection id}`). Every bucket request is
     then signed with the temporary credentials returned.
   - **The connection is made on a form, not a consent screen** (Settings → Integrations → Cloud
     storage, PROJECTS FL2). `POST /api/integrations/s3/open` opens the caller's row `pending` through
     `integrations.fn_open_s3_connection` (under the caller's JWT), so the form can show its ExternalId
     and `S3_PLATFORM_ACCOUNT_ID` before any bucket exists. `POST /api/integrations/s3/save` lists the
     bucket once with what was typed, seals an S3-compatible key pair (`access_token` + `api_secret`),
     and stores the row through `integrations.fn_store_s3_connection` (service role, only that user's
     own pending S3 row). `withStorage` then reads an S3-compatible pair from the vault per call; an
     AWS row holds no secret.
   - **Sessions are cached in-process per connection and role.** A cached session is reused only
     while at least 60 s remain for a request, and 16 min for a pre-signed download, so a 15-minute
     URL never outlives its session. Concurrent callers share one call, and a failure is never
     cached.
   - **A stored key pair on an AWS connection is refused (`misconfigured`), never used**, so a
     customer's long-lived AWS secret never enters the vault.
   - **An S3-compatible endpoint (R2, MinIO, B2, Wasabi) signs with the key pair sealed in
     `integrations.connection_secrets` and names no role.** None of those services has STS. The
     schema refines `roleArn` to be present exactly when `endpoint` is absent.
   - **Failures:** a role that does not trust Projective is `misconfigured`; a refused or absent
     platform principal is `unavailable`, and S3-compatible connections keep working.
6. **A cursor is never a URL the server will follow.** Graph pages by a full `@odata.nextLink`; echoed
   back from a client, a URL would let a forged cursor carry the person's bearer token to any host. The
   OneDrive cursor is the link's PATH, followed only against Graph's fixed origin and only into a drive
   path. Every other cursor is an opaque token sent as a parameter. A token longer than the browse
   contract's 600 characters is refused, never cut.
7. **A custom S3 endpoint is a server-side fetch to a host a person chose, so it is pinned**
   (Decision #314, closing #313 (d)). It must be `https:` and not a local name or a private literal.
   Before every request its hostname is resolved, and the request is refused if any answer is
   private. The request then goes over a connection opened to the checked address:
   `StorageNet.pinned`, backed by `link-fetch.ts`'s `pinnedRequest`, the same `node:tls` socket
   opened to the checked address that the link scanner uses (`exchange()`). On that socket:
   - TLS is verified against the hostname.
   - Redirects are returned, never followed.
   - Chunked bodies are decoded.
   - One 15 s deadline covers the whole request.
   - The body is capped at `PINNED_RESPONSE_MAX_BYTES` (4 MiB); a larger answer is refused, not cut.

   An IP-literal endpoint connects to that literal. AWS's own hostnames use ordinary `fetch`.
   Their `region` (partitions aws / aws-cn / aws-us-gov) and `bucket` are validated as names, so
   a config cannot rewrite the host. Before #314 a bucket such as `evil.example#` would have sent
   a signed request, session token included, to `evil.example`. Redirects are never followed for
   any provider.

Mounted rows are **read-only in the hub, always** (`canManage: false`) and **never consume our quota**
— the provider meters them. Both are enforced where the row is drawn, not only promised: every
connector row an adapter returns carries `canManage: false`, and the registry projections
(`services/files/asset-row.ts` `toAssetItem` / `toAssetFolder`, `projects/live-files.ts`,
`messaging/live-workspace.ts`) refuse it for any `isMountedSource` row whoever owns it; quota counts
`source = 'supabase'` only (`files.fn_recompute_usage`, `fn_check_storage_quota`). Since
Decision #314 the write side holds the same line: `moveAssets` / `setVisibility`
(`services/files/live-library-writes.ts`) act only on `MANAGED_SOURCES` rows, `removeAssets` takes a
mount only to stamp it deleted (the one column #314 (B) leaves its adder, surfaced as the server-derived
`canUnmount`, Decision #568 (c); the library's owners and admins take another member's mount out
through the definer `files.unmount_items`, ruling 2, never in an archived library; nothing reaches
the provider and `files.claim_purge` never claims it),
and the database
guards refuse a client's rename, move, re-share or re-owning of a mounted item or folder, any
client-inserted mount, any client row filed under a mounted folder, and any client hard delete
(`files.fn_guard_pipeline_columns`, `files.fn_guard_folder_columns`, `files.fn_guard_hard_delete`),
so a mount is written by the connector service as the service role. The hub UI withholds every write
affordance on such a row by absence (Decision #311). The hub shows a connected drive so a person can
find and attach what they already have, not so it becomes a second write path into someone else's
system of record, where a rename here would silently rename a file their whole team depends on.
A connector location is addressed by the provider's opaque `folderId`, one per level
(`/files/drives/{connectionId}/{folderId…}`, `driveAddressOf`), never by splitting a prefix into
`/files/*` segments: each segment is percent-encoded independently (`ROUTING.md`), and a prefix holding
`/` would read back as a different tree. Such a location answers as a read-only `hub` page
(`services/files/live-locations.ts`), so the body renders it with the components it already has.
Its search is the provider's (`StorageAdapter.list`'s `ListFilter`, Drive's `name contains`), so the
provider's paging runs over the matches, and the tree reads every page of a folder's subfolders
(`everyFolder`, ten pages at most). Adding a drive file to the library ("Add to Library",
`POST /api/integrations/import`) mounts a REFERENCE: the server reads the object's facts from the
provider and `mountAsset` (`services/files/live-library-writes.ts`) writes the row as the service role
after the caller's session has proved the library and the folder, one row per object per connection
(`items_external_unique`). The hub asks for the folder (`AddToLibraryDialog`, the root then every
library folder, `folder-inspector.addTargetsOf`) whenever the library has one (Decision #568 (b)),
and the library lists the mount in that folder (`live-library.ts` `loadLibrary`), read-only, an item of
no stored bytes in the folder rollups.

A team's or business's drive mounts two read-only places beside its library (Decision #723):
Project files and Shared with {entity}, addressed `?path=mnt-projects[/mnt-<prj-slug>]` and
`?path=mnt-shared` (`entityMountOf`). `listWorkspace` hands them to `listEntityMount`
(`services/files/live-library.ts`; pure shaping in `services/files/entity-mounts.ts`). Only the two
LISTS are definers, because RLS hides exactly what they need: `files.list_entity_projects` (a team's
stage seats are invisible to its members) and `files.list_shared_with_entity` (a grant row is visible
only to its owner and its named grantee), each gated on an active seat. Every file is then read under
the caller's own session, so a mount never shows a file its viewer could not open, never copies one,
and never charges the entity's allowance.

#### Link ingest is the most dangerous path, and it is gated shut

Attaching a link means **the server fetches a URL a stranger chose** — an SSRF primitive by
construction. `services/files/link-scan.ts` keeps the outbound fetch behind `FILES_BACKEND_LIVE`;
until then it answers offline (the Safe Browsing test host is `blocked`, a suspicious shape is
`suspicious`, anything else `unscannable`, "link checks are off in this environment", with a title
from its path) and touches no network. **No check, no `safe` (Decision #624, LK1):** live, a page
that answers is `safe` only when Web Risk answered `clean`; with no `LINK_SAFETY_API_KEY`, a timeout
or an error it is `unscannable` ("We couldn't check this site's reputation"), titled from its URL,
and its pictures are never fetched. Every link that is not `safe` opens through `/exit`. A stored
`unscannable` verdict in `/files` is rescanned in the background by the next read once it is 30
minutes old (`link-rescan.ts`, the service role, compare-and-set; a constant until a SQL lane makes it
the `link_rescan_minutes` dial). Production with no key prints one boot warning, and a key Web Risk
refuses (401 / 403) is logged once, by its status alone. The live path
(Decision #128) is split so each requirement is auditable: `link-guards.ts`
parses IPv4/IPv6 itself (mapped, NAT64, 6to4 and Teredo forms included) and refuses loopback,
link-local (including `169.254.169.254`), private, CGNAT, unique-local, multicast, reserved and
unspecified ranges, IP literals, credentials in the URL, lookalike hosts and non-standard ports;
`link-fetch.ts` allows `https:` only, **resolves DNS first and refuses the whole host if ANY answer is
forbidden** (rebinding), then **connects to the pinned, checked address itself** (`node:tls` to the
address with the hostname as SNI and certificate identity, so both still name the host) and
speaks a minimal HTTP/1.1 (`Connection: close`, `Accept-Encoding: identity`, chunked decoding) with
**no** ambient credential; it re-validates **every** redirect hop (max 2), enforces a hard 5 s
deadline by closing the socket, and a **stream-enforced** 512 KiB cap (`Content-Length` is
attacker-supplied and a chunked response has none); `link-reputation.ts` asks Google Web Risk
(`uris:search`, with `LINK_SAFETY_API_KEY` in the `x-goog-api-key` header, never in the URL);
`link-favicon.ts` **re-hosts the favicon** into `public_assets` (the same guarded fetch, an image
sniff, 64 KiB) rather than hotlinking it, because a hotlinked favicon sends every viewer's IP to a
host the link's author chose. The icon is asked of Google's favicon service first, for its 128px
answer, by our server and naming only the domain, and of the page's own icon after; the page's
`og:image` is re-hosted the same way (2 MiB, `link_image_url`, Decision #396). An `unscannable` link gets Google's icon alone, never the page's own icon or image, and a flagged link none (Decision #682 (a)). Verdicts are cached per URL (safe 1 h, flagged 24 h but never past
the listing's `expireTime`, unscannable 10 min) and concurrent scans of one URL share one promise.
The verdict axis keeps `unscannable` distinct from `suspicious`: *"we could not reach it"* is not
*"we found something"*.
Pinned by `link-scan.test.ts` (guards, rebinding, redirects, caps, deadline, favicon).

**The client never writes the verdict (Decision #314).** `attachLink` inserts the link under the
caller's session as `pending`, with no scan time, favicon, title or description. The **service role**
then writes the scan's verdict and what it read from the page onto that still-`pending` row.
`files.fn_guard_pipeline_columns` refuses a client INSERT of any other shape and a client UPDATE of any
of those columns, so a direct PostgREST call cannot assert `safe`. Until the verdict is `safe`, every
open of a stored link goes through the `/exit` interstitial: `externalLinkHref`
(`@projective/types/links`), applied on every files surface by `linkHref(file)`
(`features/projects/components/preview/preview-model.ts`). That covers the hub, the asset picker,
the public share page, the preview modal's "Open link" and the channel grids' new-tab. A row the
server write never reached reads `pending` and stays behind `/exit`, which rescans on a signed-in
visit.

#### The token vault

`services/integrations/token-vault.ts` implements **envelope encryption** for
`integrations.connection_secrets`, keyed on the **`ENCRYPTION_KEY`** env, not a KMS (Decision #343,
ruling C4 (c), which resolves Decision #59; the columns are Decision #335 (b)). Each write of a row
mints a fresh 256-bit data key (DEK), wraps it under the key-encryption key (KEK) with AES-256-GCM and
its own nonce, and seals each token under the DEK with its own 96-bit nonce and the AAD
`<connection_id>|<kind>|<key_id>`, so a ciphertext moved to another row or column fails its tag.
`key_id` is `env:` + the first 8 hex of sha256(key), and a failed tag fails loudly. The DEK is zeroed
after use and never logged.

**The key ring (OPERATIONS CFG2, PRD-H2; Decision #754).** Two env names make the ring.
`ENCRYPTION_KEY` is the active key and the only one `seal()` uses. `ENCRYPTION_KEY_PREVIOUS` is
optional: while a rotation runs, `unseal()` accepts it by `key_id`. A row under any other key refuses
to open. At most two keys are live, so a third rotation waits until the census shows no row under the
previous key. While `INTEGRATIONS_BACKEND_LIVE` is on, in production too, the server refuses to boot
with a missing, placeholder or short active key, a malformed previous key, a previous key equal to the
active one, or two keys whose `key_id`s collide. No refusal quotes a key.

**A rotation is a re-seal, never a re-wrap.** Each token's AAD holds the `key_id`, so a data key
re-wrapped under a new key would leave ciphertexts that fail their tag. `reseal()` opens every kind a
row holds through the ring and seals them again under the active key, with a fresh DEK and fresh
nonces. The AAD format does not change, and a test pins it. Every refresh already re-seals its row
under the active key. The job `integrations-rewrap-secrets` (hourly :56,
`VaultRotationBackendService.rewrapDue`) re-seals the rest: S3 key pairs, which never refresh, and rows
no refresh reached. With every row on the active key it claims nothing.

**The race a re-seal must not win.** A refresh claims its connection under `refresh_claimed_at`, a
5-minute lease. It spends the refresh token at the provider, then commits only over the cipher it read.
A re-seal in between would change that cipher: the refresh's commit would discard the new tokens, and a
provider that rotates refresh tokens would then answer `invalid_grant`. So the sweep takes the same
lease. `fn_claim_secrets_for_rewrap` skips a row a refresh holds and leases each row it returns, so a
refresh skips that row in turn. `fn_commit_rewrap` lands only while its own lease stands and the row
still holds the `key_id` and wrapped data key the sweep read; otherwise it answers false and writes
nothing. A landed re-seal keeps the row's expiries, stamps `rotated_at`, clears the lease and writes one
`rewrapped` audit line. A row that will not open (a third key, a failed tag) is logged to
`ops.log_entries` (scope `integrations.vault`, the connection id only). Its lease is released and it
goes to the back of the queue, so it never blocks the rest and is never retried in a loop.
`supabase/probes/vault_rewrap.sql` proves the doors and the race.

**The census.** `integrations.fn_vault_key_census()` counts the rows per `key_id` in
`connection_secrets` and in `erased_grants`, the erasure outbox, which holds envelopes too. Every
answer from the job carries it, and it is the runbook's check.

Service-role only — `connection_secrets` has RLS on, **no policy, no view, no `authenticated` grant**,
so column safety is structural rather than a policy someone could loosen. Clients read
`integrations.v_my_connections`, which physically cannot project a token column.

##### Rotating the key: the runbook

Rotate on a staff change and on a suspected compromise, and at least once a year. That cadence is an
architect default (Decision #754); the owner may set another. A rotation is env changes and deploys
only: no code and no migration.

**Routine rotation.**

1. Generate key B with `openssl rand -hex 32`, into the host's secret manager, never into a committed
   file. Environments never share a key.
2. Set `ENCRYPTION_KEY=B` and `ENCRYPTION_KEY_PREVIOUS=A` in the app env, and deploy. The boot check
   refuses a pair that is malformed, equal or colliding. From this deploy every write and every refresh
   seals under B, and rows under A still open.
3. Let `integrations-rewrap-secrets` run (hourly :56, 100 rows a run), or run it now with
   `deno task cron:run integrations-rewrap-secrets`. Each answer prints `claimed`, `rewrapped`,
   `skipped`, `unopenable` and `failed`, and the `census`. Repeat until the census shows only B's
   `key_id`, in both tables. The sweep passes over a row a refresh holds, and that refresh seals it
   under B itself. An `erased_grants` row under A leaves when the erasure sweep revokes its grant, or
   after five failed attempts.
4. If `unopenable` is not 0, read `ops.log_entries` (scope `integrations.vault`) for the connection
   ids. Such a row was under neither key before this rotation began, so it was stranded already: it
   waits for its owner to reconnect, and it does not hold up step 5. A `failed` row met a database
   error, and the next run takes it again.
5. When the census shows no row under A, remove `ENCRYPTION_KEY_PREVIOUS` and deploy. Never remove A
   while a row is still under it: that row would be stranded.

A re-seal touches `connection_secrets.updated_at`, which the refresh job's 30-day keep-alive reads. So a
rotation moves each re-sealed row's next keep-alive refresh up to 30 days later, once. Google's idle
lapse is about six months.

**On a suspected compromise.**

1. Do the routine rotation now, running step 3 by hand rather than waiting for the hour.
2. Then treat every provider token as exposed. Backups and point-in-time recovery still hold ciphertext
   that key A opens, so a re-seal is not enough.
3. Force a refresh of every refresh-token connection, so each provider issues new tokens. Two gaps are
   open here (Decision #754). No door forces a refresh of every connection today: the refresh job takes
   a connection only when its access token is about to end on one used in the last 7 days, or when its
   row is 30 days old. And a refresh retires the old refresh token only where the provider rotates it
   (Microsoft and Zoom do, §3.3; Google does not), so only a revoke is certain everywhere.
4. Ask the owners of api-secret connections (S3) to rotate their key pairs at the provider.
5. Record it as an incident.

**The drill (CFG2, 2026-12-11).** On a throwaway database, with a private PostgREST and throwaway keys,
never `.env.local`: 250 rows under A (240 OAuth connections with refresh tokens and 10 S3 key pairs).
B went live with A as previous while a refresh held three rows. Three runs of the job's route at
`limit=100` re-sealed the other 247 rows in 15.3 s (about 62 ms a row). The refresh committed its own
B-sealed tokens over the rows the sweep had passed, and a fourth run claimed nothing. With A removed,
all 500 sealed values opened under B alone and matched what was stored. There were 247 `rewrapped`
lines, no lease left behind and no unopenable row. The whole drill took 102 s, and no key, token or
plaintext reached any output. At 100 rows an hour, n rows take ⌈n/100⌉ runs; a by-hand run may pass
`?limit=` up to 500.

#### Database

The schema is documented in [`documentation/database/files/`](../database/files/) — `Tables.md`,
`Policies.md`, `Functions.md`, `Storage.md`. Migrations: `00000010` (tables), `00000030` (the one
permitted trailing FK, to `integrations.user_connections`), `00001160` (seven functions), `00001880`
(triggers), `00002001` + `00002011` (RLS + policies), `00002017` (the `workspace` bucket's
`storage.objects` policies), `00004011` (indexes), `00005040` (buckets). Quota rides the existing
entitlement resolver via the `storage_megabytes` key — no parallel billing path.

### Basket, Checkout & Orders — the four-step flow

The universal basket and the four-step `/checkout` are **three fat services**, all
`services/finance/` and all live, like `/wallet`: the basket, its lines and the checkout session read
and write the RLS-scoped `finance.baskets` / `basket_items` / `saved_cards` / `buyer_details` rows as
the caller, whatever `FINANCE_BACKEND_LIVE` says. What moves money is behind it, through the one
chokepoint (`money-gate.ts`; §Catalogue services, the `WalletBackendService` paragraph): placing an
order, filing an approval request and changing the invoicing terms answer 503 while it is off.

| Half        | Client (thin)      | Routes (thin)                                                        | Service (fat)                |
| :---------- | :----------------- | :-------------------------------------------------------------------- | :--------------------------- |
| The basket  | `BasketService`    | `/api/basket/{index,item,move,promo,lists,owners}`                   | `BasketBackendService`       |
| The flow    | `CheckoutService`  | `/api/checkout/{session,create,details,approval,order,calendar/[orderId]/[lineId]}` | `CheckoutBackendService` |
| The wallet of cards | `CardsService` | `/api/cards/{index,[id],default}`                                  | `CardsBackendService`        |

`approval` is a business checkout's "Request approval" (Decision #243): it files a spend request
bound to the basket through `wallet-actions.fileSpendRequest` → `finance.request_spend_approval` —
the one door `/wallet` files through too — with the amount computed server-side from the named
lines, and answers the fresh session in the page's deep-link scope (`preselect`) with a sentence. A
PC409 that the session does not show as the member's own is another member's request on the shared
basket and answers 409 saying so; a "needs no approval" the session disagrees with answers 409 too.
The spend pre-flight (`live-buyer.spendPositionFor`) reads what the database's gate reads: the
envelope rolled at `resets_at` and the platform threshold behind a wallet's NULL one. Database
refusals at Pay map to blockers in `checkout-refusal.ts`; a business refusal carries its `gate` so
the surface words it from the business refusal map.

Cross-boundary shapes are the Zod SSOT at **`@projective/types/finance`** — `basket.ts` (items,
lists, the `BasketLists` projection), `checkout.ts` (the session context, `CheckoutTotals`,
`CheckoutBlockerCode`, `CreateCheckout`), **`buyer.ts`** (`PostalAddress` · `DeliveryDetails` ·
`PersonalBilling` / `BusinessBilling` · `BillingContext` · `MonthlyInvoicing` · `BuyerDetails` +
the completeness predicates `missingBuyerFields()` / `buyerDetailsComplete()`), and **`order.ts`**
(`Order` · `OrderPage` · `OrderLine` · `FulfilmentKind` + `fulfilmentKindOf()` · `OrderInvoice` ·
`TaxBreakdown` · `CalendarLinks` + `calendarLinksFor()` / `buildIcsCalendar()`).

**Two reads were added for the flow's new steps, and both are projections, not new storage.**

- **Buyer details** — `CheckoutBackendService.details(query)` and `saveDetails(input, query)` over
  `services/finance/buyer-fixtures.ts`. `saveDetails` returns the refreshed **session** alongside the
  saved record, so a save that clears the `missing_details` blocker updates the gate in one round trip
  instead of leaving the client to re-derive it.
- **Orders** — `CheckoutBackendService.order(query)` over `services/finance/order-fixtures.ts`, whose
  `createOrder()` is called from `create()` so `CheckoutResult.orderId` is finally non-null (this is
  what closes §8 Decision #68 flag (g)). The confirmation step is therefore a **GET over the order
  projection, never a re-POST of `create()`** — the idempotency ledger is a process-local `Map` with
  no TTL, so a page that re-charged on refresh would work in dev and double-charge in production.

**The ICS route is the one exception to the JSON envelope.** `/api/checkout/calendar/[orderId]/[lineId]`
returns `text/calendar; charset=utf-8` with a `content-disposition: attachment` filename and
`X-Content-Type-Options: nosniff`; it is reached by a plain anchor `href`/`download`, not through
`apiFetch`. It delegates to the SSOT's `buildIcsCalendar()` — there is no second RFC 5545 builder.

**All money arithmetic stays server-side and single-pathed:** `basketSubtotal` → `applyDiscounts` →
`platformFeeFor` → `checkoutTotals`, executed by the fat service, which wraps integer minor units into
`MoneyView`s the client only renders. No `toFixed`, no `Intl.NumberFormat` and no `reduce`-over-prices
in any island. `create()` is idempotent on its `idempotencyKey` and **re-verifies `expectedCharge`** —
the session's `buyerCharge`, amount and currency: the order total in the listings' own currency, or
its price in the buyer's billing currency, at which `create()` itself locks the conversion quote in the
same request as the charge (Decisions #435, #730: a figure the rate has moved off is refused
`price_changed` naming the new one, and a door that says why it cannot convert `quote_expired`) —
against a freshly computed charge, so a client-supplied figure is never accepted on trust; the display total is
never part of that check, because a rate that moved changes what the buyer reads, not what they pay
(FINANCE_AUDIT C8), and a page that sends no `expectedCharge` is refused `price_changed` and told to
reload. Every refusal — a promo beside a ticket, revision, seat or session line (`promo_not_applicable`,
CO8), lines in two currencies, a card the owner does not hold — comes before the processor or an order
door is called; a PC409 `price_changed` / `promo_exhausted` / `payment_in_progress` from a door is its own
blocker, and `payment_in_progress` keeps the page's attempt key (CO11). The voluntary
`processingContributionMinor` is refused above zero on every route until one accepts it.

**No server capability guard**, for the same reason as `/catalogue` and `/files`: the `(dashboard)`
middleware bounces guests, the deferred `finance.*` RLS is the real gate, and a server-side capability
bounce would make half the Dev Context Switcher unreachable (the switcher is a client seam the server
cannot see). The ten checkout dev axes travel as validated `sim*` query params (`BasketSim`, parsed by
`services/finance/basket-query.ts`) and are ignored on the live path.

**Platform fees — one formula per fee, one rounding rule (§8 Decisions #187 and #764, closing #68(b)).**
The rules are `finance-model.md` §1.1, §1.2 and §16.4; every fee truncates, never rounds.

- **The stage commission** is worked out once, at release, by `finance.fn_charge_escrow_fee`: the terms
  from `fn_fee_terms` (the payer's negotiated rate, else `platform_fee_tiers`, else the flat
  `platform_fee_bp`), the position from `finance.client_seller_totals` (what this client had already
  released to this seller in this currency), the amount from `fn_stage_fee_minor`. The pair's row is
  locked first, so two releases of one pair price one after the other; a door that settles several
  tickets locks every pair in one order (`fn_lock_fee_positions`). `escrows.platform_fee_cents` is 0
  until then, so no hold, quote or order line may read it as a fee to come.
- **The client's service fee** is set at the hold (`fn_client_fee_minor` → `escrows.client_fee_cents`)
  and follows the escrow out: `trg_escrow_client_fee_exit` keeps the earned share and returns the rest to
  the payer (`service_fee_refund`). Every funding door, quote and expected amount is the **whole** hold
  (`hold_total_cents` = price + deadline bonus + service fee).
- **The product commission** is `fn_sale_commission_minor` per order line, inside `place_wallet_order`.
- **The mirror.** `packages/types/finance/fee.ts` holds the same figures and formulas (`stageFeeFor`,
  `clientFeeFor`, `saleCommissionFor`, `buyerTotalFor`, `cardChargeFor`), pinned to the seed and to the
  database's vectors by tests. A service or component imports them; it never restates a rate. The buyer's
  side shows the service fee inside its total and no platform commission. `get_purchase_owner` still
  answers `platform_fee_bp`, the headline rate an order is stamped with.
- **What a surface may show.** A pair's released total and its position are the seller's own
  (`finance-model.md` §16.5): a service that reads them for a client-facing payload is a leak.

(Decision #68(a), "`authenticated` has no `USAGE` on
the `finance` schema", is **no longer true**: `00002500` grants it, and the finance policies have been
live since the 2026-09-23 ledger pass — see `database/finance/Policies.md`.)

### The Entity View — polymorphic archetype resolution

`/view/[entity]` is a **read** surface over `ExploreBackendService.viewPage(id)` behind
`EXPLORE_BACKEND_LIVE`, and it is the clearest instance of the slot-resolver pattern doing real
architectural work rather than layout plumbing.

> ⚠️ **Flagged, not resolved here (§8 Decision #179(c)).** `viewPage` no longer sits behind
> `EXPLORE_BACKEND_LIVE`: every discovery read is live with no fixture fallback
> (`ExploreBackendService`), and the flag now gates only the discovery telemetry writes and
> stub-mode saves. The sentence above, the Environment Variable Contract's gate comment and Decision
> #12 still describe the stub-first design. A human decides how to reword them.

**The archetype is resolved server-side, once.** A pure `resolveArchetype(item, view)` maps a
listing's delivery model onto one of five bodies — `pipeline` · `one_off` · `session` · `cohort` ·
`product` — and both the canvas and the conversion lane are driven from that single answer. It keys
on the **resolved item**, never on `?type=` in the URL, which is presentational SEO only: a query
string is caller-controlled, and a body that trusts it can be made to render a purchase control for
a listing that is not for sale.

**Two regions, one offer, resolved by two members of the same resolver family.**
`viewLaneFor(url, authed)` supplies the transactional lane and `viewHeaderFor(url)` the
scroll-migrated sub-header; both are pure, synchronous, URL-keyed and composed by the `(public)` and
`[handle]` layouts, so the correct chrome paints in the first SSR byte. Neither may be an island — a
client-resolved lane cannot paint on the first byte and would flash an empty rail on every
navigation.

**Money crosses the boundary already resolved.** The fat service returns integer minor units plus
the resolved `EntityPricing`; the client renders through `MoneyView` and never totals, converts or
formats a figure itself. The card that linked here and the page it opened share the same pricing
resolver, so they cannot quote different numbers (§8 Decision #45).

**Availability and capacity are server facts too.** Seat counts, next-available slots and stage state
are computed by the service and rendered as given — a client that derives them re-derives them
differently the moment a fixture changes.

### The Public Profile — live reads, one write door, and the media pipeline

`/[handle]` is **live-only** (2026-09-23): there is no fixture profile and no backend gate. The fat
`ProfileBackendService` (`@server/services/profile/`) reads through the `org.get_profile_*` definer
functions and writes through `org.save_profile` / `org.set_profile_avatar` / `org.save_showcase`
(see `database/org/Functions.md`), under the caller's own JWT. Three rules shape it:

- **The database decides visibility and ownership.** Every read answers `NULL` for an unknown
  handle and for a hidden one alike (404 either way, so a private profile's existence is never
  disclosed), and a failed read is a **503**, never an empty profile — `undefined` means "could not
  ask", `null` means "asked, and there is nothing you may see". The owner views are gated on the
  read's `viewer.isOwner`, never on the unverified chrome token, and the `edit` routes guard in
  `define.handlers`.
- **Raw facts in, presentation out.** The SQL returns storage references and codes; the mapping to
  the `ProfileView` Zod SSOT (labels, Standing tiers, URLs, `srcset`) happens once, in TypeScript.
  URLs are built in exactly one place (`core/storage-url.ts`), because a URL is a deployment fact.
- **A person's picture has one door.** Every surface that shows OTHER people — project rosters and
  feeds, message senders, contact pickers, the nav's account button — resolves names and avatars
  through `org.get_party_cards` (`profile/party-cards.ts`), so a new avatar reaches all of them on
  their next read. The open tab updates at once through a `pj:avatar-changed` window event
  (`apps/web/utils/avatar-sync.ts`), which the nav's account island listens for.
- **A person's picture has one ranking.** `@projective/types/user` (`avatar.ts`) is the only code
  that orders avatar sources: the uploaded photo at the surface's tier (`avatarTierFor` — `sm` ≤ 48px,
  `md` ≤ 128px, `lg` beyond, per `TIER_LONG_EDGE.avatar`), else the sign-in provider's picture
  (`get_party_cards.oauth_avatar`, user-writable, so rendered only through the provider-host allowlist
  `safeOAuthAvatarUrl`), else `null`. The server applies the first two rungs (`party-cards.ts`,
  `UserBackendService.me`, and the profile page: `org.get_profile_view.oauth_avatar` through
  `profile/live-profile.ts`, Decision #687, so a Google sign-up's picture shows on `/[handle]` as it
  does in the top bar); the UI applies the third — `UserAvatar` paints `DEFAULT_AVATAR_URL` for a
  `null` and for a photo that fails to load, with initials beneath (Decision #127).

**The media pipeline** (`@server/services/media/`) is the only way bytes reach a public bucket:

1. **Quarantine.** The browser declares an upload (`files.items` at `pending_upload` in
   `quarantine`, the only shape `files.fn_guard_pipeline_columns` lets a client write) and PUTs the
   bytes to a signed URL under its own id prefix.
2. **Validate.** The service role claims the row (`pending_upload → scanning`, one winner), then
   **sniffs the magic bytes** — the declared type and extension are never trusted — and refuses and
   deletes anything that is not a picture or video it can read (`quarantined` for an executable or
   markup file, `error` otherwise).
3. **Decode + tier in a sandboxed decoder pool** (`pipeline.ts`, `image-worker.ts`,
   `image-codec.ts`): decoding is itself the proof the file is the picture it claims to be; three
   WebP tiers are written per the SSOT's `TIER_LONG_EDGE`, never upscaled, with a BlurHash and
   colour summary for the placeholder. A video is never decoded server-side: the browser extracts
   its poster still, which is sniffed and tiered like any image. The decoder meets hostile bytes
   first, so it runs with no environment (the service-role key), no network, no writes and no child
   processes, behind one seam (`decoder-sandbox.ts` `spawnDecoder`; RT7, #756 (E)(d)). On Deno
   it is a module Worker whose `deno.permissions` keep only the server's read (deno.json's
   `"unstable": ["worker-options"]`; #512 (f)). On Node it is a child process under
   `--permission` that reads only the media folder, `packages/types` and the installed npm
   packages (`node_modules`). It starts with an empty environment, because Node's permission model
   has no env scope, and checks its own grants before it reads a job (`decoder-host.ts`). Node
   refuses the network only from 25 (`--allow-net`), so on an older Node the pool starts no
   decoder and answers unavailable. `decoder-sandbox.test.ts` proves each refusal on each runtime,
   and both runtimes write byte-identical variants.
4. **Admit** the original to the owner's private library (`personal/users/{id}/library/{asset}/…`),
   write `files.item_variants`, mark `uploaded`, delete the quarantine object. A pipeline or storage
   failure resets the row so a retry can finish it.
5. **Renditions.** Placing an image on the profile cuts a **rendition** server-side from the library
   ORIGINAL with the shared crop model (`@projective/types/files` `crop.ts` — the same arithmetic the
   browser previews), re-encodes it (which also strips EXIF and anything a polyglot could carry) and
   writes it with its tiers to the public `avatars` or `showcase` bucket, where only the service role
   may write. The attach RPC then re-checks that the rendition belongs to the profile's owner. Each
   target has a crop SHAPE (`RENDITION_SHAPE`): the avatar is clamped to its visible CIRCLE, so it
   can reach every edge of the picture at any rotation and its minimum zoom does not change as it
   turns; the square stored around it may overhang the picture, and the cut fills those corners from
   the nearest edge pixel (no surface shows them). The showcase frame is clamped as a whole box.
6. **The sign-in picture** (`/api/media/oauth-avatar-sync`, `services/media/oauth-avatar.ts`). The
   provider's picture is never read by the browser (a canvas drawn from the provider CDN is tainted,
   and the URL is user-writable metadata). The server reads the URL from the caller's VERIFIED
   identity (`UserBackendService.oauthAvatar`), checks it against the provider allowlist, fetches it
   under the link guards (`files/link-fetch.ts` — https, pinned DNS, no private addresses, an 8 MiB cap,
   one deadline), re-checks the final host after redirects, sniffs the bytes, and then runs the SAME
   quarantine flow a browser upload takes (declare → service-role write to the declared quarantine
   object → complete). The result is an ordinary library asset; nothing about the profile changes
   until the person frames it and saves.

The picker for all three rendition surfaces (the profile photo, a showcase slot, a group conversation
photo) is the File Picker in **media mode** (`AssetPicker` `media`, `files/components/media-crop/`):
Upload from device · Projective Library · Sign-in account, then a fixed-size Crop & Adjust stage
(rule-of-thirds guides, an infinite rotation ruler, Reset) whose save hands the source and its crop to
the host — `/api/profile/[handle]/media` or the group-photo route (Decision #158). It runs in two
steps, Browse → **Continue** → Crop → **Save & Apply**: adding to the showcase chooses up to as many
sources as there are empty slots (a chosen card toggles off), each framed in turn with circular
chevrons and an active tray. **Nothing is written before Save & Apply** (Decision #160): a device file
is held in the tab as an object URL and the sign-in picture is only previewed; on save each goes
through the quarantine pipeline above, then the renditions are cut. Cancel revokes the blobs and
leaves `files.items` untouched.

`MediaBackendService` also owns the READ side of private bytes for the file inspector:
`streamAsset` streams a library or project object through `/api/media/proxy/[fileId]` after the
files read gate, never writes and never counts (Decision #161; §Asset Management → The file inspector
and the streaming proxy).

Gaps, stated: variant bytes are not metered against the owner's storage quota. (Every original is
scanned for malware before it leaves quarantine: §Storage Lifecycle step 2 has the one description.)

### Teams & Businesses — the workspace console (live-only)

`/teams` and `/businesses` are **live-only** since 2026-09-28 (root `CLAUDE.md` §8 Decision #61),
like the profile: the fixture corpus (`workspace-fixtures.ts`), its six Dev Context Switcher axes and
the `WORKSPACE_BACKEND_LIVE` gate are gone. The fat `WorkspaceBackendService`
(`@server/services/workspace/`) is async, takes the caller's `ReadActor`, answers a guest `401`, and
reaches the database only through definer RPCs under the caller's JWT
([`../database/org/Functions.md` § The workspace console](../database/org/Functions.md#-the-workspace-console-00001020),
[`../database/finance/Functions.md` § Workspace money governance](../database/finance/Functions.md#-workspace-money-governance-00001210-13)).
Every write returns the RE-READ console so an island adopts the server's state. Four rules shape it:

- **One permission engine, two implementations that cannot drift.** The console's authority is
  three layers — a preset role, a custom role, per-member overrides — resolved as
  `role ∪ granted − revoked` over the one enum `org.workspace_capability`. `@projective/types/workspace`
  (`capabilitiesForKind`, `PRESET_GRANTS`, `roleRank`, `effectivePermissions`) decides what the
  console RENDERS; its SQL twin (`org.fn_kind_capabilities` / `fn_preset_capabilities` /
  `fn_preset_rank` / `fn_member_capabilities` / `fn_member_can`) decides what the database ALLOWS.
  `packages/types/workspace/workspace.contract.test.ts` reads the migration and pins the twin to the
  TypeScript (kind subsets, preset bundles, ranks, the reserved-handle list, the enum order). Every
  write RPC gates on a capability, never on a role name, and the hard rules — never your own row,
  only someone you outrank, never grant what you lack, exactly one owner who moves only by transfer —
  are enforced in SQL, with the islands merely echoing them.
- **Money authority is a projection, not a second editor.** `finance.vault_permissions` — what every
  money function enforces — is rewritten from the workspace capabilities by
  `org.fn_sync_vault_permissions` on every membership, role and override change and on every
  team/business wallet insert, and `finance.fn_has_vault_capability` additionally requires CURRENT
  membership. So a removed member cannot keep `withdraw`, and a new entity's owner can spend from
  birth. Deciding an over-limit spend is its own grant (`approve_spend`), because the owner-level
  `manage_members` also carries `withdraw`.
- **Raw facts in, presentation out.** `org.get_workspace_roster` / `get_workspace_detail` return ids,
  file ids, codes and instants; the fat service maps them onto the Zod SSOT once, resolving people
  through `org.get_party_cards` (`profile/party-cards.ts`) and pictures through
  `files.get_public_media` + `core/storage-url.ts`. Balances and ledgers are read under the caller's
  RLS with the wallet surface's own entity projection, never re-derived. The mapping also answers
  each viewer only what is theirs to act on: an activity line that moves money reaches only a
  viewer who may open Finance (`visibleActivity`), and every Draft-First setup step carries
  `actionable` from `canActOnSetupStep` (`@projective/types/workspace`) — the same right that opens
  the step's module, pinned by `module-registry-gates.test.ts`; a team's owner-verification step is
  the exception, actionable only for the owner (the read marks the viewer's own row against
  `owner_user_id`) and linked to their `/settings/verification`, and a `pending` verification is
  actionable for nobody — so the Overview's pure model
  (`features/workspaces/core/overview-model.ts`, Teams C1) never draws a control its viewer cannot
  use. The Overview's setup-hero dismissal lives in localStorage, so an inline pre-paint guard
  (`heroDismissGuard`, allowed by the `'unsafe-inline'` `script-src` in `utils/csp.ts`; a
  nonce-based policy must carry it) hides the band before first paint, and the island's first
  client render reads the same key and carries the same `data-hero-dismissed` mark: Fresh's revive
  renders over the server's DOM and removes every attribute its tree lacks, so a mark set only by a
  pre-paint script is dropped at revive and the band flashes back.
- **A business's Overview and Finance (BU6, Decision #248).** The money band shows exactly when
  `canOpenFinance("business", caps)` holds (`contribute_funds` · `spend_funds` · `manage_finances`) —
  the same predicate the read answers `money_tiles` on (`v_sees_money`) and the Finance module opens
  on — and draws BB9's tiles per wallet currency (Available · Committed · Awaiting approval · Spent
  30d) with one wallet hand-off link; `WorkspaceDetail.finance` has no reader left in the app. The
  business setup steps come from the read's `setup` facts, which for a business add `funded` (any
  `add_funds` ledger row on its wallets — so the step stays done once the wallet is spent) and
  `limits_offered` (NOT `limits_plan_gated`: Business Pro's `pooled_wallet_full`, or the gates off);
  `setupSteps` leaves Set spending rules out without it, so a Business Free business walks invite ·
  KYB · Add money · publish. Add money (`fund`) is actionable for `contribute_funds` (the vault's
  `add_funds`), and the Overview points it at the wallet intent
  (`/wallet?w=business:<id>&do=top_up&back=/businesses/<handle>`). A business's Publish is not
  gated by its earlier steps: since Decision #713 it is, as a team's, the header band's commit on
  its Settings while draft (the Overview's setup step links there), and it publishes through the
  existing door (`POST /api/workspace/update` → `org.set_workspace_status`, `manage_settings`). The Finance module of either kind
  (Decision #722, replacing the business's `BusinessFinanceHead`) is the entity's wallet read
  server-side as the viewer: `consoleFinance` (`workspace-route.tsx`) asks `resolveWalletHome`
  (`wallet-ssr.ts`) for `w=<kind>:<id>` with the console's `?flow=` and `?currency=`, following at
  most one redirect and only to that same wallet, and the `FinanceScreen` island renders it, every
  later read and write through the wallet's own `/api/finance/*` doors (`WalletService`,
  `WalletDialogs`).
- **The acting context is written only by the switch RPCs.** (Its enterprise targets are listed by
  `GET /api/context/enterprises` → `ContextBackendService.enterprises`: owned or ACTIVE-member
  enterprises, archived excluded, filtered explicitly because the `org.enterprises` SELECT
  policy also admits platform admins to every row.) `security.session_context` is
  SELECT-only to clients; `POST /api/context/switch` → `ContextBackendService` calls
  `security.switch_session_context` (freelancer | business), `switch_team_context`,
  `switch_enterprise_context` or `clear_session_context` (back to personal), each of which re-checks
  the membership it names and upserts one slot (`ck_session_context_one_slot` makes a second
  unrepresentable). The access-token hook re-checks that membership at **every mint** and drops a
  stale context to personal — the stored context is a preference, never a grant — and the chrome's
  `role` is `admin` for the owner/admin presets, else `member`. After a switch the caller refreshes
  the session so the new claims are minted. The `/wallet?w=` scope stays a page-local view filter,
  distinct from this switch.
- **Calendar is another domain's read over the console's own facts (Decision #308); a team's
  Catalogue is the catalogue surface itself, scoped to the team (Decision #312).** The `[module]`
  route handler reads the Calendar server-side only for the module that shows one
  (`features/workspaces/core/workspace-ssr.ts`), from the detail it already resolved — never from a
  request. **Calendar** (both kinds): `ScheduleBackendService.entityCalendar({ projectIds, ref, title },
  actor)` reads each of the detail's projects (a team's also its engagements' projects, capped at 40,
  four at a time) through the same `readProjectCalendar` the project calendar uses, AS the viewer —
  so RLS decides which projects, meetings and deadlines exist for them — and folds them in the pure
  `scheduling/entity-calendar.ts` into one `CalendarPage` of the new read-only `entity` scope: events
  de-duplicated by id, each stamped with its `projectId` and linked to its project, `canCreate:
  false`. A project the viewer cannot see is absent; a project whose read fails fails the page (503),
  never a silently partial grid. A write on one of its events (RSVP, reschedule) is addressed to the
  event's own project scope, so the server re-resolves it exactly as on the project calendar.
  **Catalogue** (team only, Decision #312): `/teams/:teamHandle/catalogue`, `…/:slug` and
  `…/:slug/simulate` are static routes that re-export the `/catalogue` controllers. Every catalogue
  read and write scopes and checks ownership by the actor's context (`listing-scope.ts`
  `actingTeam`, `ownership.ts` `ownsListing`), so the team surface re-scopes the actor to the team
  (`teamSellerActor` in `workspace-ssr.ts`: `contextType: "team"`, `contextId` = the team), whatever
  context the session acts in, and only after the detail resolved (membership is the database's
  answer) and the registry lets the viewer open the Catalogue (`publish_listings`). Pages decide this
  through the team console's own `routeConsole` (`features/catalogue/core/seller-scope.ts`
  `routeSellerScope`: a non-canonical handle 308s with the path below the catalogue root kept, a
  withheld module 303s, a non-member 303s to the roster notice); the bands through the request
  memo (`pathSellerScope`); and every `/api/catalogue/*` route through `apiSellerActor`, which honours
  `?team=<handle>` only once `WorkspaceBackendService.detail` answers for the caller and the gate
  holds — a 401 stays a 401 so the client refreshes the session, a missing team and a non-member are
  one 404, a member without `publish_listings` a 403. The client adds `?team=` to every catalogue
  call a team page makes (`features/catalogue/core/api-scope.ts`, read from the tab's address at
  call time, the editor's beacon and the simulation's slot read included). The team is a hint the
  server verifies, never an identity: the token is unchanged, so RLS stays authoritative, and a
  listing write still answers to `catalogue.listings`' policies (an UPDATE only by the listing's
  creator).

Refusals follow one convention: an RPC raises `22023 '<field>: <reason>'`, which the service maps to
a 422 with `fieldErrors[field]`; `42501` → 403, `P0002` → 404, `23505` / `55000` → 409, `23514` →
422, anything else → 500 with a generic sentence (the real error is logged).

### The Settings engine — one taxonomy, two surfaces (Decision #151)

Settings exist in two places that must never disagree: a **contextual modal** any page opens
(`?settings=<section>`, a gear's `openSettings()`), and the **`/settings` console** (a middle-nav
lane + one page per section). Both are drawn from the same three pieces:

- **The registry** — `features/settings/core/settings-registry.ts`, pure and isomorphic: eleven
  sections (`SettingsSectionKey`, owned by `@projective/types/settings`) and every searchable entry
  with its label, keywords, `anchor`, `surface` (`modal` · `page-only` · `status-escalate`) and an
  optional `gate(ctx)` evaluated against the EFFECTIVE context (dev persona axes apply). Search,
  the modal's tree, the lane's tree, the attention marks and the phone drill-down all read it.
- **One read per section** — `resolveSettingsSection` (`core/settings-ssr.ts`) composes the services
  that already own each section's data (`SettingsBackendService` for identity + appearance,
  `EmailsBackendService`, `NotificationCenterBackendService`, `MessagingBackendService`,
  `ProfileBackendService`, `PaymentBackendService`, `IntegrationsBackendService`). The console page is
  server-rendered from it; the modal fetches the same payload from `GET /api/settings/[section]`.
- **One renderer** — `SettingsSectionView` draws a section on either surface. In the modal a
  `page-only` section (Scheduling — the weekly schedule is a matrix) and a `status-escalate` one
  (Verification and Integrations — their actions leave for Stripe or a provider's consent page) show
  their STATUS and one escalation into the console; nothing is ever hidden or disabled there.

**The hub and the account lifecycle (Decision #156).** `/settings` is a hub: an in-page search over
the registry (`searchSettings`, the same rule the lane and the modal filter with); "Needs your
attention"; a profile completeness tracker (the `org.fn_compute_profile_setup_progress` score and ONE
call to action to its suggested step, routed by `features/shell/core/setup-actions.ts`); and every
section as an interactive card that opens it, listing its matching settings as links while searching.
The attention FACTS grew three parts — `profile` (score, pending steps, next action), `billing` (saved
cards expired or expiring this month or next — `cardExpiryCounts` — and the plan's state) and
`security` (sign-in methods, whether another provider can be connected, and any scheduled erasure) —
still read once per request (`attentionFactsFor`) and turned into items by the pure `attentionItems`.
The lane, the hub's cards and the modal's tree all draw the same **dot badge** per section (shape per
tone: a filled dot, a ring, a square), the modal reading the facts from `GET /api/settings/attention`
through the `useAttention` hook. Account composes three new services: `AccountLifecycleBackendService`
(the handle policy, giving up the freelancer profile, deleting the account, cancelling — all over the
`00001060` definers in the caller's JWT, plus `sweepDue` for the scheduler), `IdentitiesBackendService`
(GoTrue identities: the list from `auth.getUser`, provider availability from GoTrue's own
`/auth/v1/settings` cached five minutes, a link as a PKCE `linkIdentity` whose verifier alone leaves as
a cookie and comes back through `/api/auth/callback`, an unlink over REST refused for the email
identity and the last sign-in method; linking needs `[auth] enable_manual_linking = true`) and
`PlanBackendService` (the held plan or the free default, read-only). A fourth, `DataExportBackendService`
(Decision #450), files a request for a copy of the person's own data and mints its download link per
read over the `00001061` definers in the caller's JWT, and its `sweep` is the `account-data-exports`
job: claim, collect 15 domains through `security.collect_data_export`, map each through a pure
collector (`data-export-collectors.ts`) into its versioned `@projective/types/org` schema, ZIP them
(`data-export-archive.ts`, `fflate`) into the service-only `data_exports` bucket, settle, and remove
archives past their 7 days. Language reads and writes the new
`date_format` column in its own statement so an older database degrades to "follow the locale". The
dev `accountLifecycle` axis substitutes the handle policy or the lifecycle answers, and the dev
`erasureCheck` axis how an erasure asks the person to confirm it is them (Decision #743).

**Islands stay dumb.** The modal host and the console islands only `fetch` `/api/*` through
`SettingsService`; every write is an existing or new thin route over a fat service. The modal's
twelve sections are a lazily-imported module (also their stylesheet carrier), so a page that only
renders a gear never ships them. The URL contract (push on open, replace between sections, strip on
close, `fClientNav: false` on every entry) is in `ROUTING.md` §Settings engine.

**Appearance paints from the first byte.** `org.user_preferences` gained `contrast` · `font` · `cvd` ·
`motion` (the theme column already existed). The durable copy is the row; the **`pj.a11y` cookie**
(`utils/a11y-context.ts`, not HttpOnly — it carries no authority) is its per-device mirror, read by
`routes/_middleware.ts` into `ctx.state.a11y` and written by `_app.tsx` onto `<html>`
(`data-contrast` · `data-font` · `data-cvd` · `data-motion`, plus `dir` — the document direction rides
the same cookie because a mirrored relayout after paint is a full reflow — plus the keyboard half of
`ui_settings`, Decision #371: `data-tooltip-shortcuts="on"`, which `@projective/ui` Tooltip reads before
drawing a shortcut, and `data-shortcuts-off`, the space-separated ids every shortcut listener checks
through `shortcutOn()` at keydown). Only overlays that are ON
become attributes, so the OS `prefers-contrast` / `prefers-reduced-motion` queries still apply under
`standard`. `hydrateConfigFromDom` reads those attributes back into the design-system store, so
hydration never repaints the defaults. A change applies in this order: the store (same frame) → the
cookie → `LocalKeys.A11Y_PREFERENCES` (a pre-paint script restores a cleared cookie from it) →
`PATCH /api/user/preferences`, whose response re-sets the cookie. The appearance columns are read and
written in statements of their own, never beside the display currency, so a database that predates
them degrades Appearance to "this device only" instead of breaking the currency switcher.

**Keyboard.** `/` focuses the modal's settings search and the hub's on the console root, unless the
target is editable; the `/settings` lane's search answers Ctrl/Cmd+Shift+/ like every lane's
(`features/shortcuts/core/shortcut-host.ts`, Decision #418); Enter in the search opens the best
match and moves focus INTO it; the tree is `TreeNav` (one tab stop, arrows, Home/End). `Cmd/Ctrl+K`
is left to the command palette.

### Sessions & Google OAuth

- **Session cookies.** A successful sign-in (password grant, verified email OTP) returns the GoTrue
  tokens on the `ServiceResult.session` envelope — never in the JSON body. The route mints canonical
  HttpOnly cookies `sb-access-token` / `sb-refresh-token` (the names the `(dashboard)` middleware
  checks) via `apps/web/utils/auth-cookies.ts`, folded in by `toAuthResponse`. Islands `fetch` the
  route, the browser stores the cookies, and the island's `location.href` navigation is
  authenticated. Every builder takes the request (Decision #201). `Secure` is set in production,
  on an `https:` request, or when `X-Forwarded-Proto` reports `https` from a TLS-terminating
  proxy. Plain `http://localhost` stays insecure for development.
- **Session lifetime ("Keep me signed in").** `LoginSchema.remember` reaches
  `AuthBackendService.authenticate`, which stamps it on `SessionTokens.remember`. Remembered, the
  refresh cookie lives 30 days. Not remembered, it has no `Max-Age` and ends with the browser
  session, and an HttpOnly browser-session flag `pj_session_transient=1` is set beside it. A renewal
  leaves `remember` unset and inherits the flag, so the lifetime survives every refresh. A browser
  with no flag is a remembered session. Sign-out clears the flag.
- **Session lifecycle & silent refresh.** The access token is short-lived (~1h, GoTrue
  `expires_in`); the refresh token lives 30 days when remembered, or the browser session otherwise. A session must be **renewed**, not dropped, when
  the access cookie expires. The single renewal primitive is fat
  `AuthBackendService.refreshSession(refreshToken)` (live GoTrue `refreshSession({ refresh_token })`
  → rotated tokens; stub re-mints so the path is testable without a wired GoTrue — it grants no
  access, and is only reachable when a refresh cookie is actually presented). It feeds two consumers
  via `apps/web/utils/session.ts` `ensureSession(req)` — fast path (access cookie **verified**, see
  "Access-token verification" below) → **refresh-before-redirect** (access gone, or present but
  invalid or expired, + refresh present → renew in place; an invalid access cookie with no refresh
  cookie → clear both and bounce) → **fail-closed on a refusal only** (a refused grant — spent/revoked refresh token, GoTrue `400`/`401`/`403` → clear both
  cookies; an unreachable or failing GoTrue → `503`, cookies kept, so an outage never signs anyone out;
  `services/auth/refresh-outcome.ts`, Decision #193):
  - **Server (the `(dashboard)` guard).** `routes/(dashboard)/_middleware.ts` calls `ensureSession`,
    re-mints the renewed `sb-*` cookies onto the proceeding response, re-derives
    `ctx.state.userContext` from the fresh token (so a just-renewed request never paints guest
    chrome), and — only for a genuinely dead session — redirects to `/login` capturing the **full**
    target (`pathname + search`) as `redirectTo` for a loss-free return. When GoTrue cannot answer
    (`ensureSession` → `unavailable`) it throws a `503` instead: `_error.tsx` offers "Try again" on
    the same URL, and the cookies are kept.
  - **Client (the 401 interceptor).** `POST /api/auth/refresh` (thin, NOT behind the guard — it must
    be reachable when the access token has expired) renews the cookies via `toAuthResponse`; it
    answers `401` and clears the cookies only on a refused grant, `503` with the cookies kept
    otherwise. The shared `apps/web/utils/api-client.ts` `apiFetch()` wraps `fetch`: on a `401` it
    triggers a single shared refresh, retries the original request, and routes to
    `/login?redirectTo=<path>` only when the refresh answered `401` (a `503` or a dropped connection
    hands the original `401` back instead) and the request is not background work: one marked
    `x-pj-background`, a `keepalive` send or a background path gets the `401` back and its surface
    degrades, because a read nobody asked for must not navigate the page (Decision #374 — the basket
    badge's mount-time read). Feature `api.ts` transports adopt it by swapping `fetch`→`apiFetch`
    (done for `features/projects/core/api.ts`).
  - **Claim-changing mutations re-issue the session themselves.** `POST /api/context/switch`,
    `POST /api/user/freelancer`, `POST /api/user/handle`, a freelancer-profile `POST`/`DELETE
    /api/user/lifecycle`, and a `PATCH /api/user/preferences` touching locale · display currency ·
    date format · layout direction (`touchesTokenClaims`) change what the access-token hook stamps,
    so after a successful mutation the route renews the session server-side (`session.ts`
    `respondWithReissuedSession`, over `renewSession`) and mints the rotated cookies onto the same
    response. A failed renewal keeps the old cookies and answers `claimsStale: true`. The clients
    never call `/api/auth/refresh` themselves: `useContextSwitch` and `partner-service` report a
    stale answer and do not navigate; Settings says the old value may show for up to an hour (the
    access token's lifetime) and skips its reload. Any caller of these routes, not just the app's
    clients, leaves with fresh claims (Decision #193).
  - **A `/join` completion is one of them (Decision #666).** A Google sign-up is signed in before
    its profile exists, so its token carries `onboarded: false` and no persona, which the chrome
    draws as a client's. `POST /api/auth/join` from someone already signed in (an OAuth sign-up's
    `complete_onboarding`, a profile-less owner's completion, a terms re-acceptance) answers a
    success through `toReissuedAuthResponse` (`features/auth/core/respond.ts`, over
    `renewSession`), so the first page after `/join` is drawn from the new claims wherever it is,
    not only behind the dashboard guard's renewal of a stale `onboarded: false` (#87 (C)). A
    password sign-up never renews: it has no session until its confirmation mints one.

  See Decision #46.
- **Access-token verification (Decision #205).** The `sb-access-token` cookie is never trusted by
  presence. `AuthBackendService.verifyAccessToken(token)` checks it locally
  (`packages/backend/core/access-token.ts`): the key is chosen strictly by the token's `alg` —
  `ES256` / `RS256` against the project's public JWKS (`{SUPABASE_URL}/auth/v1/.well-known/jwks.json`,
  matched by `kid`), `HS256` against `SUPABASE_JWT_SECRET` — then `exp` (30 s leeway), and a user
  session's claims (`sub`, `aud` `authenticated`, which refuses a legacy anon/service key). The local
  CLI stack signs `ES256`. The JWKS is cached 10 minutes; an unknown `kid` refetches at most once per
  30 s (rotation); a failed refetch keeps the keys already held; never having obtained them is an
  outage (`503`), not a verdict. `session.ts` `verifyAccessCookie` runs it once per request (a
  `WeakMap` on the `Request`), shared by the global middleware (`resolveRequestViewer`: a tampered or
  expired cookie paints guest chrome and `isAuthenticated: false`, so the auth-screen guard bounces
  only a valid session) and `ensureSession`. **Stub mode** — the auth backend not live, outside
  `DENO_ENV=production` (an unset `DENO_ENV` counts as production, so it verifies) — trusts presence (`verified: false`): `dev:mock` and stub sessions are opaque
  or hand-made tokens with no issuer to check. Production always verifies. **Residual:** local
  verification cannot see revocation — an access token whose session was revoked elsewhere (a global
  sign-out, a copied cookie) passes until its `exp` (≤ 1 h); its refresh token is dead, so the
  session ends there, and RLS remains the backstop for data in between.
- **Sign-out & the account projection (Decision #47).** `AuthService.logout()` →
  `POST /api/auth/logout` (thin) → fat `AuthBackendService.signOut(accessToken)` (live: best-effort
  GoTrue **global** revocation; stub: no-op) → the route **unconditionally clears** both `sb-*`
  cookies (`sessionClearCookies`). Cookie clearing is the authoritative sign-out; revocation is
  defence-in-depth, so a failed revocation never blocks logout. The header `UserActions` island then
  applies a **route-aware redirect**: a protected `(dashboard)` route leaves for the public landing
  (`/`); a public route reloads in place as a guest — the route GROUP that renders the shell is the
  public/protected source of truth (threaded `protectedRoute` → `UserShell` → `UserActions`, set
  only by the `(dashboard)` layout). The account popover binds **live account data** via
  `GET /api/user/me` (thin) → fat `services/user/UserBackendService.me({ context, accessToken })`,
  which composes the chrome `UserContext` (role badge + active workspace) with the identity (name /
  email / avatar) and the display preferences read from the claims of the token the middleware
  verified: no `auth.getUser` round trip, and no `org.user_preferences` select unless the token
  predates the presentation claim (Decision #341, ruling E1 Q9). Without a verified live session it
  degrades to the context projection (it only 401s a genuine guest). Shape: the Zod SSOT
  **`@projective/types/user`** (`CurrentUser`, `resolveAccountRole`). The thin client
  `AccountService.current()` is chrome-safe — a failed load resolves to `null` (→ the SSR-hydrated
  context fallback), never a sign-in redirect. In an entity context `workspace.name` is the entity's
  display name, read through `org.get_acting_context_details` (which answers only for an entity the
  caller holds an active seat in — an RLS read could not see `org.business_profiles`, which has no
  client SELECT policy, so a business showed its slug; Decision #150), falling back to its slug. A second read, `GET /api/user/setup` → `UserBackendService.setup`, returns the
  PERSON's `AccountSetup`: the setup PROGRESS, the verification stamp, the published working hours
  and the Standing rung, composed from the person's handle (the token's claim in a personal context,
  else `org.get_party_cards`) → `org.get_profile_view` (stamp · hours
  · standing) and `UserBackendService.getSetupProgress` (`services/user/setup-progress.ts`) →
  `org.fn_compute_profile_setup_progress`. **The completeness rule lives in that SQL function
  alone** (Decision #155, reversing #149(A)'s TypeScript rule): weights account 20 · email 10 ·
  skills/interests 10 — the 40 a finished sign-up reads — then photo 20 · headline + story 20 ·
  published hours 20, plus the single `next_suggested_action` (a seller's KYC and payout first). The
  popover only names and routes what it answered (`shell/core/account-setup.ts`); at 100% the
  percentage gives way to the verification status, and the next action is one filled call to action
  (`AccountSetupNudge`). Unreadable → `setup: null` → no ring.
- **Milestone celebrations (Decision #155).** A verification stamp landing or setup reaching 100% is
  celebrated IN PLACE, never with a blocking modal: the popover publishes the setup it renders
  (`shell/core/milestones.ts` · `accountSetupSnapshot`), the `MilestoneCelebration` island (mounted
  by `UserShell`) compares it with the last mark this device saw (`LocalKeys.SEEN_MILESTONES`) and,
  on a raise, plays a one-shot stamp (`transform: scale()` on `--spring-snappy`, none under either
  reduced-motion channel) on the header ring and the popover crest, plus one transient `Toast` that
  states only what the milestone unlocks. A first visit records the baseline and celebrates nothing.
- **Trust signals (Decision #155).** `org.get_profile_view` carries `verification_stamp` and a
  seller's `adornments`; `mapProfileView` (`services/profile/live-profile.ts`) ranks them with
  `rankAdornments` and caps them at `PUBLIC_ADORNMENT_LIMIT` (3) before they reach `ProfileView`.
  Both are written only by definers in the Standing sweep and the KYC/payout trigger
  (`database/org/Functions.md` §Trust signals).
- **Proposal allowance (Decision #154).** One caller-scoped definer, `finance.get_proposal_allowance`,
  is the only door: it derives the subject from `auth.uid()` (or an active team membership), so
  `finance.fn_current_allowance` — which takes ANY subject id — stays service-role. `GET
  /api/user/allowance` (thin) → `WalletBackendService.getProposalAllowanceStatus` (logic in
  `services/finance/proposal-allowance.ts`, an in-memory twin with finance off) →
  `resolveProposalAllowance` (`@projective/types/finance`), which owns the one refusal rule: the
  metered reasons refuse only while `proposal_allowance_enforced` is on, the eligibility reasons
  (no `bind_seat`, an unpublished team, a team under two members — `projects.fn_assert_team_can_apply`'s
  order, Decision #228 (E)) always. `ProjectBackendService.apply` runs the same read as
  a **pre-flight gate** for the subject the application will be metered against and, when it refuses,
  records `entitlement.denied` through `finance.record_proposal_denial` — the app-layer emission
  #58 called for, since the insert trigger never runs. A gate read that FAILS lets the application
  through; the trigger still meters and, when enforced, still refuses. On the client, one module-level
  store (`features/proposals/core/allowance-state.ts`) feeds the popover meter, the lane disclosure,
  the apply modal and the `/projects` proposal list, so a write re-reads it once and every meter
  moves with no reload; countdowns are measured on the server's clock (`serverNow` + the receipt
  skew), and the Dev Context Switcher's `proposalAllowance` axis is applied there, client-side only.
- **Persona unlock ("Become a Partner").** `/become-partner` → `POST /api/user/freelancer` (thin,
  `EnableFreelancerInputSchema`) → `UserBackendService.enableFreelancer` →
  `org.enable_freelancer_profile` in the caller's JWT, which creates the freelancer profile with its
  starter skills, flips `is_freelancer`, and switches the acting context to the freelancer persona
  through `security.fn_set_session_context` (clearing any team or enterprise slot). The claims
  then lag the database exactly as after a context switch, so the route re-issues the session on
  the same response (the hook re-mints `active_context.isFreelancer`; Decision #193) and the client
  hard-navigates to the person's profile on its About block (`/@handle#about`, edited in place,
  Decision #439) so the server-painted chrome (sidebar Services/Teams, the
  Create menu's seller items, the popover's role) re-derives from the new token. A `claimsStale`
  answer is reported, never navigated past (Decision #150).
- **Google OAuth (PKCE).** `/api/auth/oauth/google` begins the Supabase handshake and persists the
  PKCE **code-verifier** in a short-lived cookie (a `CookieStore` storage adapter on the anon
  client); `/api/auth/callback` exchanges the `code` for a session, mints the `sb-*` cookies, clears
  the verifier, and routes — a **new** Google identity (no `org.users_public` yet) to `/join`
  pre-filled to finish onboarding via `complete_onboarding`, an existing user to their return path.
  `/join` is only for a **confirmed** brand-new identity: a `users_public` lookup failure defaults
  to _existing_ (route to the return path), so a transient error never re-onboards a returning user
  (Decision #46). All gated by `AUTH_BACKEND_LIVE`; non-live, the start route simulates the
  pre-filled-`/join` branch.
- **Google One Tap (the ID-token grant, Decision #665).** On `/login` and `/join` a signed-out
  guest is offered Google Identity Services' prompt (`components/GoogleOneTap.tsx`, mounted in the
  `LoginForm` and `JoinExperience` islands; the GIS client loads only there, `core/gis-js.ts`). The
  page handlers decide placement (`oneTapConfigFor`: never a signed-in person, `/join`'s completion
  states, the two-step step or the under-13 lock); the islands withdraw the prompt live on the
  enterprise path (`/join`'s enterprise account type, `/login`'s open SSO panel). Each prompt
  begins with `GET /api/auth/oauth/one-tap` (`AuthBackendService.beginGoogleOneTap`): a raw nonce
  in `pj_one_tap_nonce` (`HttpOnly`, `SameSite=Strict`, path-scoped to that route, 20 minutes,
  reused across tabs while in its first half-life) and only its SHA-256 hex to GIS. The credential
  comes back to `POST` on the same route (`exchangeGoogleIdToken`): a token whose `nonce` claim is
  not the hash is refused before GoTrue is asked; otherwise `signInWithIdToken` with the raw nonce,
  GoTrue verifying the signature, audience and nonce. The cookie is spent either way. It lands as
  the PKCE callback does (`oneTapLanding`): the session held for a two-step code, a new identity
  on `/join?oauth=google` (pre-fill from the verified claims), else the sanitised return path; on
  `/join` the press saves the reader's place first (`saveJoinResume`). No Turnstile (GoTrue never
  applies its CAPTCHA to the ID-token grant) but the `one_tap` throttle. Off, with no prompt and a
  `404` route, under stub or mock auth or without `GOOGLE_ONE_TAP_CLIENT_ID` (§Environment Variable
  Contract). Each environment's One Tap client lists the app origin among its Authorized
  JavaScript origins in the Google Cloud console, and GoTrue's Google provider accepts that client
  id (locally the `[auth.external.google]` client; hosted, its Client IDs field).
- **Enterprise SSO (SAML/OIDC).** `/api/auth/sso` calls `signInWithSSO({ domain })`; a resolved
  provider returns an IdP authorize URL that the login panel navigates to (carried as the external
  `AuthResult.ssoUrl`, distinct from the same-origin `redirectTo`). SSO reuses the OAuth PKCE
  machinery — the verifier cookie is set on the POST response and the IdP → GoTrue → **the same
  `/api/auth/callback`** completes the exchange. Enabling SAML needs `[auth.sso.saml]` +
  `SAML_PRIVATE_KEY` and a per-domain provider registered via the CLI (see `supabase/config.toml`);
  with none configured the panel shows a friendly "no provider" note. **Behind `AUTH_SSO_ENABLED`**
  (default off; IDENTITY SSO1, Decision #336 ruling S7 (b)): `isSsoEnabled(req)`
  (`packages/backend/core/sso-gate.ts`, the pure `resolveSsoGate` in `@projective/types/auth`)
  decides per request. Off, the `/login` handler and the `[handle]` layout pass `ssoEnabled: false`
  to `LoginForm` and `SignInPrompt`, which render no `SsoPanel`, and `POST /api/auth/sso` answers 404
  before it reads the body (`resolveSso` refuses too). In development the Dev Context Switcher's
  `pj.dev.sso` cookie (`on` | `off`) overrides the env; production never reads it.
- **No corporate-domain member signal (removed 2026-10-29, Decision #336 (e)).** Sign-up used to
  notify the owners and admins of every enterprise whose free-text `org.enterprises.website` matched
  the new address's domain, naming the address. Nothing verified that domain: anyone could register
  an enterprise with `website = gmail.com` and receive every new Gmail sign-up's address, a minor's
  included, before confirmation (`IDENTITY_AND_WORKSPACES_AUDIT.md` IW-H1). It returns, if the
  founder rules for it (F5), only over DNS-verified domains, after the colleague confirms, and
  without naming them. The `enterprise.domain_colleague` catalogue row stays seeded and nothing
  sends it.

---

## Database

The Projective database layer is built on PostgreSQL via Supabase, emphasizing Row-Level Security
(RLS), high-performance vector search, and a strict quarantine-based storage lifecycle.

### Migrations

Migration files follow a strictly categorized numbering system to ensure predictable deployment and
prevent schema conflicts. Each range represents a specific layer of the database architecture:

- **0000 - 0099: Core Structure** (Enums, Schemas, Tables).
- **0100 - 0199: Logic Layer** (Functions, Stored Procedures, RPCs).
- **0200 - 0299: Security Layer** (RLS Policies, User Permissions).
- **0300 - 0399: Analytics Layer** (Views, Materialized Views).
- **0400+: Data Layer** (Seed data, initial population, lookups).

Remeber to utilise indexes and other PostgresQl features.

While in MVP development these can be edited manually.

### Searching & Recommender System

To achieve low-latency, high-relevance search, we utilize a **Triggered Search Table** pattern
combined with `pgvector`.

#### Search Architecture

- **Performance:** We avoid searching across complex JOIN views. Instead, dedicated search tables
  are populated via DB triggers whenever source records change.
- **Vector Encoding:** `pgvector` columns hold Voyage AI `voyage-4` embeddings — 1024 dimensions,
  unit length, so the HNSW indexes use `vector_ip_ops` and inner product ranks as cosine (Decision
  #179). Every public discovery entity has one, in `search.profiles_index` · `projects_index` ·
  `services_index` · `catalogue_index` (products and articles). **Write path:** `deno task
  embeddings:backfill` and the post-commit re-embed → `search.fn_set_embedding` (service role only),
  skipping a text whose SHA-256 and model are unchanged. **Read path:** `search.fn_nearest` (a query
  vector) and `search.fn_nearest_to_entity` (an item's stored vector) answer ids and scores over public
  rows; `anon` and `authenticated` cannot select a vector column. **Gate:** `isEmbeddingsLive(req?)` —
  see §Discovery (Explore) services.
- **Context-Aware Ranking** (Decision #585, as built): a signed-in viewer's interaction history (their
  own `search.interest_events` over 90 days) becomes one context vector inside
  `search.fn_nearest_for_viewer`, which answers ids and scores only. It re-ranks their personal
  rails and, at the `context_affinity` weight, their Home sections and Recommended lists and a
  no-words browse; it never re-ranks a typed search, which keeps the query blend (Decision #339,
  ruling N4). Work context (workloads) and professional context (Standing, reviews) stay in the
  quality score (`services/explore/ranking.ts`), which the context only re-ranks. See §Discovery
  (Explore) services.

### Storage Lifecycle

All file uploads follow a "Quarantine-First" protocol to protect the platform from malware and
viruses.

1. **Ingestion:** Files are initially uploaded to a `quarantine` bucket via a signed upload URL,
   under the uploader's own id prefix. It is the only bucket a client writes: no `authenticated`
   storage policy grants a write on any other, so the service role writes every other object
   (Decision #340, Q0.2 (a)).
2. **Validation:** The fat media service (service role) claims the row, sniffs the magic bytes and
   fully decodes the file (see §Backend Services → The Public Profile). Between the sniff and the
   promote, every pipeline that leaves quarantine (`live-uploads.ts` `completeUpload`, the media
   picker's `media/library.ts` and `/contact`'s `live-attachments.ts`) sends the bytes it already
   holds to **ClamAV on the self-hosted safety node** (`Projective-Safety`, not a third-party
   provider; `services/files/malware-scan.ts`, EPI §6.4; T&S SN1, #340 (h), #335 (d)). `infected`
   refuses the file as hostile; a macro-bearing Office file is admitted with the `macros` flag
   (AV-5); the engine, signature database, verdict, signature and flags are kept on the row as
   `metadata.av` (AV-2), which only the server writes. The scan fails closed: with
   `MALWARE_SCAN_LIVE` on, a node that does not answer leaves the row `pending_upload` behind a 503
   for a retry; production with the gate off (or the node not configured) refuses every promote the
   same way, the object kept in quarantine, and development skips the scan with one log line
   (Decision #621 (A)). The daily `files-av-rescan` job rescans originals scanned within
   `av_rescan_days` under an older signature database, and `deno task files:av-backfill` scans those
   admitted before the scan existed (AV-3); a hit tells the file's owner, once, with the mandatory
   `file.quarantined` notice (`files.quarantine_rescanned_file`; PRD-D16, Decision #732). Both read
   the node's current database from `/healthz`'s `details.clamd`, from a `503` too while only a
   Presidio service is down (contract 0.5.0, PRD-D22). Signatures older than 48 h write one
   `files.malware_scan` warn row an hour (Decision #345).
   **One admission contract (T&S SN2, Decision #637; #339 (m)).** The three pipelines run one
   sequence, `services/files/admission.ts` `admitUpload`: sniff (the leading magic, then the
   container: PDF, ZIP, OOXML with its kind and any `vbaProject.bin`, OLE2) → the purpose's policy,
   each with its size cap (`library_any` for the `/files` hub: anything but a program;
   `library_media` for the media picker: processable stills and showcase videos; `contact`: pictures,
   PDFs and plain text; `intake` for a buyer question's file: pictures, PDFs, text, Office and ZIP,
   10 MB, MARKETPLACE SC13, Decision #639 (1b)) → the scan → the decode (media only, in a bounded queue: 8 waiting jobs, 30 s
   each, a header that cannot be read refused) → the known-image match (T&S H1, Decision #731: built, `HASH_MATCH_LIVE` off pending counsel; §Content moderation) → the
   server's own envelope. Each pipeline keeps only its claim and its promote. A file the node flags
   `macros`, or whose container carries a VBA project, is admitted with `metadata.macros`, may be
   shared privately or by link, and is never Public: the visibility route answers 422 and
   `files.fn_guard_macros_private` refuses the row for every writer. An upload that never finishes
   is swept hourly (`files-upload-sweep`: `pending_upload` past 24 h and `scanning` past 30 min
   become `error` and lose their quarantine objects), and a person may have 20 waiting at most.
   In the `/files` hub markup is admitted rather than refused (Decision #396): an SVG is sanitised
   on the server (`svg-sanitize.ts`), HTML, XML and JS are stored byte-exact and only ever served as
   inert text, and markup under a binary format's name is refused. See `database/files/Storage.md`.
3. **Promotion:** A file that passes is admitted to its destination (a person's private library in
   `personal`, with its WebP tiers) and the database record is updated; a public copy only ever
   reaches `avatars` / `showcase` as a pipeline-cut rendition. A file that fails is deleted from
   quarantine and its row marked `quarantined` (a hostile file) or `error`. A picture the
   known-image match holds is the one exception (T&S H1, Decision #731): its object stays in
   quarantine for preservation, its row is `quarantined`, and a server-only `files.item_holds` row
   keeps every sweep that deletes bytes away from it.
4. **Publication gate (planned, Decision #148):** before any object is written to a **public**
   bucket (`avatars`, `showcase`, `catalogue`, `public_assets`), the moderation classifier must
   return a clean verdict. The gate sits at publication, not in quarantine: a quarantined upload
   always lands in a **private** library first, and screening there would scan the private zone the
   Two-Zone model exempts. See §Backend Services → Content moderation.

**Planned: sale originals and buyer delivery (Decision #393).** A proposed design adds a private
`originals` bucket, entitlement-gated delivery, a sandboxed public plane and the retirement of public
buckets: [`ASSET_DELIVERY_ARCHITECTURE.md`](ASSET_DELIVERY_ARCHITECTURE.md) and
[`ANTI_PIRACY_ENGINE.md`](ANTI_PIRACY_ENGINE.md). Nothing is built, and the lifecycle above stands
until its rulings are made.

### Scheduled jobs (pg_cron + pg_net, Decision #203)

Every recurring job is one row of **`ops.scheduled_jobs`**, seeded by
`supabase/migrations/00005060_seed_scheduled_jobs.sql`. That row is the only place a cadence is
set: an `INSERT`, `UPDATE` or `enabled = false` on it schedules, reschedules or unschedules the
pg_cron job in the same transaction (`ops.tg_scheduled_jobs_apply`), and an invalid cron expression
is refused with the write. The seed sets the default on every reset; on a running database change
it in SQL:

```sql
UPDATE ops.scheduled_jobs SET schedule = '30 * * * *' WHERE name = 'finance-recurring-deposits';
UPDATE ops.scheduled_jobs SET enabled = false WHERE name = 'account-erasures';  -- pause
```

- **Two kinds.** A `sql` job runs its single `SELECT` in the database as the pg_cron owner. An
  `http` job calls `ops.fn_dispatch_http_job`, which POSTs to `CRON_APP_URL` + the row's `path`
  through **pg_net** with `Authorization: Bearer <secret>`. Both values are read from **Supabase
  Vault**, never from a migration. The bearer's Vault name is the row's `secret_name`, the same
  key the app reads from its env, so the route and the dispatcher compare one value from two stores.
  A route keeps its own guard (404 unless the bearer matches, Decision #125), so the jobs are safe to
  call more often than scheduled. An http job's batch size is the `limit` in its `path`.
- **Nothing is silent.** Every skip and failure raises a `WARNING` and writes an
  `ops.log_entries` row with `scope = 'ops.scheduler'` and `client_id = 'scheduler:<job>:<reason>'`:
  - `pg_cron_unavailable`, `schedule_failed` — at registration (`ops.fn_schedule_job`);
  - `pg_net_unavailable`, `vault_unavailable`, `app_url_missing`, `secret_missing` — at
    dispatch, at most one row a day per job and reason;
  - `dispatch_failed`, `http_failed` (non-2xx, transport error or timeout), `no_response`;
  - `run_failed` — a sql job that raised (read from `cron.job_run_details`, once per run);
  - `stale` (error) — an enabled job with no success for `job_stale_factor` (3) × its cadence, at
    most one row a day while it lasts; `cadence_unknown` (warn) — a schedule that check cannot read,
    once (OPS5, `ops.fn_report_stale_jobs`). A skipped http run still reads "succeeded" in
    `cron.job_run_details`, so an http job's success is a settled 2xx dispatch.
  pg_net answers asynchronously and keeps a response for 6 hours, so every dispatch is recorded in
  `ops.http_job_dispatches`, and `ops-watch-jobs` copies each outcome there and logs the failures
  together with the failed pg_cron runs, the stale jobs and the webhook bursts. `00000002` also warns
  when it cannot create pg_cron or pg_net, but the `ops` tables do not exist yet at that point, so that
  skip is logged per job by the seed. **Every one of these rows alerts** (warn and above, again after an
  hour; the once-a-day skips at most daily) by incoming webhook, email digest and an in-app notice to
  every operator, through the `ops-deliver-alerts` job (§Alerting & health). A dead scheduler writes
  nothing at all, so only the outside heartbeat (`GET /api/ops/health`) sees that.
- **Run any job by hand:** `deno task cron:run <job>` (`--list` prints the registry). A sql job runs
  through `ops.run_job` (service role only). An http job is POSTed to `APP_URL` + its path with the
  bearer from `.env.local`, exactly as the scheduler sends it, so the app must be running. This is
  also the path for a database without pg_cron.
- **Environments.** The Supabase Postgres image ships pg_cron, pg_net and Vault, local
  `supabase start` included (measured 2026-10-13: pg_cron 1.6.4, pg_net 0.20.4), so every sql job
  runs locally as it does when hosted. The http jobs skip (and log) until their Vault secrets exist,
  and a skipped run still reads as succeeded in `cron.job_run_details`. `deno task cron:vault`
  (`scripts/cron-vault.ts`, OPS1) writes them. It reads the bearer list from the target database's
  own registry rows, so a new http job needs no edit to it.
  - **Locally** `CRON_APP_URL` is `http://host.docker.internal:<PORT>`, because pg_net runs inside
    the database container. `deno task db:reset` sets it, with `INTEGRATIONS_CRON_SECRET`,
    `COMMS_DISPATCH_SECRET` and `OPS_CRON_SECRET` from `.env.local` (`cron:vault` with no flag, each
    only when well formed), because a rebuild empties Vault. The money sweeps stay on
    `deno task cron:run` locally. `cron:vault --all` is the opt-in that writes every bearer the
    registry names (from `.env.local`, then `.env`), after which the money sweeps run on their
    timers against the dev server until the next reset.
  - **Hosted**, from an operator's machine and never from a deployed app, over two gitignored files
    beside the repo. `.env.staging` is exactly the env the app's host receives (OPS6's
    `deploy:check` runs on it): `APP_URL`, `CRON_APP_URL` if it differs from `APP_URL`'s origin, and
    every bearer the registry names. `.env.staging.operator` holds the operator credentials, which
    never travel to a host: `CRON_VAULT_DB_URL` (the project's direct or session-pooler connection
    string) and `CRON_VAULT_DB_CA` (the path of the project's CA certificate, from Database settings
    → SSL configuration). A non-loopback database is reached only over TLS that verifies it, never
    downgraded. First
    `deno task cron:vault --env-file .env.staging --operator-file .env.staging.operator`: it vets
    every value (at least 32 characters, not `XXXX-XXXX`, no whitespace, no two names sharing one;
    `CRON_APP_URL` https, on a public host and equal to `APP_URL`'s origin), then writes them all in
    one transaction, or writes nothing and says why. Then the same command with `--check`, which is
    read-only. For each enabled http job it reports the bearer present in Vault, its length measured
    in SQL, its sha256 equal to the host file's (each side digests its own copy, so no value
    crosses), the `cron.job` entry and the last dispatch. It exits 1 when any job is not ready, or
    when the app has refused a bearer (401, 403 or 404) since it was written. That output is
    PRD-G6's evidence. With `--operator-file`, the connection keys are read from it alone, a host
    file that also holds one is refused, and nothing else in it is read. Without it, both come from
    the `--env-file` (the single-file form, for a database no host env is built from). No value is
    read from the command line or printed.
  - **Rotation:** the app's env first, then the Vault value: edit `.env.staging`, re-run the write,
    then `--check`. In between, the routes 404 the old bearer (Decision #125), `ops-watch-jobs` logs
    each refusal as `http_failed`, and every job is safe to re-run, so the first run after the Vault
    write catches up.
- **The comms Vault secrets.** The notification dispatcher (§The Notification Engine, Decision #344
  (a)) reads `CRON_APP_URL` and `COMMS_DISPATCH_SECRET` from Vault twice: the `comms.notifications`
  trigger posts each new notification to `/api/comms/dispatch` with them, and the
  `comms-dispatch-sweep` http job uses the same pair. A hosted project gets both from
  `cron:vault --env-file` (above), and `--check` shows them ready, before the
  `comms.dispatch_webhook` flag is turned on (EPI §8.1's runbook).

| Job                                 | Cadence (UTC)                     | Runs                                                                     | Owner                                                             | Idempotency                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| :---------------------------------- | :-------------------------------- | :----------------------------------------------------------------------- | :---------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `analytics-listing-rollups`         | daily 02:10                       | `analytics.fn_rollup_listings(current_date - 1)`                         | Catalogue — listing analytics (`00001600`, Decision #218)         | Upserts the day on the rollup key and deletes the day's listing rows it no longer produces, so a re-run (or `analytics.fn_backfill_listing_rollups`) rewrites the day to one fresh computation.                                                                                                                                                                                                                                                                                                        |
| `finance-billing-cycle`             | daily 02:20                       | `finance.fn_run_billing_cycle()`                                         | Finance — billing (`00001250`)                                    | One invoice per business per billing day and one statement per wallet per month; a missed day is caught up, a re-run adds nothing.                                                                                                                                                                                                                                                                                                                                                                     |
| `archive-stale-service-drafts`      | daily 03:10                       | `projects.fn_archive_stale_service_drafts()`                             | Projects — service pipeline (`00001130`)                          | Archives only `draft` rows still idle with no funded stage; never deletes.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `finance-reconcile-wallets`         | daily 03:40                       | `finance.fn_reconcile_wallets()`                                         | Finance — ledger (Decision #186)                                  | Read-only on finance; a persisting drift is re-reported each run (one ops row per drifted wallet).                                                                                                                                                                                                                                                                                                                                                                                                     |
| `finance-conservation-check`        | daily 03:50                       | `finance.fn_check_conservation()`                                        | Finance — ledger (ruling M2 (A), FBP DB16)                        | Read-only on finance; one ops row per currency each run (`scope = 'finance.conservation'`), `error` for an imbalance, `metric` for a balanced currency.                                                                                                                                                                                                                                                                                                                                                |
| `finance-mature-pending-releases`   | hourly :05                        | `finance.fn_mature_pending_releases()`                                   | Finance — pending window (Decision #191)                          | `FOR UPDATE SKIP LOCKED` batches; a matured row is closed and never credited twice.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `auto-release-session-escrow`       | every 15 min                      | `finance.auto_release_session_escrow()`                                  | Sessions & cohorts (`00001155`, Decisions #171 / #211)            | State-gated: only `scheduled` sittings complete and only `held` escrows move — a 1-1 sitting's own escrow 24h after it, a cohort seat's after the last sitting, never under an open dispute.                                                                                                                                                                                                                                                                                                           |
| `finance-sweep-expired-prepaid-escrows` | :04 / :19 / :34 / :49         | `finance.fn_sweep_expired_prepaid_escrows()`                             | Finance — prepaid ticket escrow (`00001200`, Decision #428)       | Each ticket row is locked `SKIP LOCKED` in the claim's order and its escrow re-read under the lock, so a claim that binds it first wins; only a `held`, unbound escrow past `expires_at` (120h a service, 168h a client project) is refunded, once, to its payer's wallet — logged `prepaid_ttl_expired`, told as `escrow.refunded`. |
| `session-scheduling-handshakes`     | :07 / :22 / :37 / :52             | `projects.fn_lapse_session_handshakes()`                                 | Sessions — set-session blocks (`00001155`, Decision #211)         | One reminder per booking (the notification row is the mark); a round is closed once (`close_reschedule_round` answers NULL for a closed round).                                                                                                                                                                                                                                                                                                                                                        |
| `cohort-waitlist-invites`           | every minute                      | `projects.fn_waitlist_dispatch()`                                        | Sessions — cohort waitlists (`00001155` §15, Decision #455)       | Expires only `invited` places whose hold is no longer live, then invites only `waiting` places, one per seat nobody holds, under the cohort row lock `reserve_seat` takes (rows `FOR UPDATE`, the expiry pass `SKIP LOCKED`), so a rerun or an overlapping run invites nobody twice and a full cohort invites nobody. |
| `finance-dispute-sweep`             | :07 / :22 / :37 / :52             | `finance.sweep_disputes()`                                               | Finance — platform disputes (`00001260`, Decision #212)           | Each case is locked and re-checked by the function it is handed to: a settled escrow closes its dispute once, an `open` claim is audited once its sitting ends, an `awaiting_response` case past `respond_by` escalates once (`dispute.escalated`, stamping the review SLA `review_by`); an `under_review` case past `review_by` is never ruled — it writes one `ops.log_entries` `warn` row and notifies every operator (`dispute.review_overdue`) at most once a day per case (`review_alerted_at`). |
| `finance-sweep-stale-payouts`       | every 10 min                      | `POST /api/finance/cron/payouts?limit=50` · `FINANCE_CRON_SECRET`        | Finance — `PaymentBackendService.sweepStalePayouts`               | Each payout is leased once per window (`finance.fn_claim_stale_payouts`, `SKIP LOCKED`); every transfer carries its payout's Stripe idempotency key. Seeded only where the claim function exists (Decision #202).                                                                                                                                                                                                                                                                                      |
| `finance-tax-records`               | every 10 min                      | `POST /api/finance/cron/tax?limit=50` · `FINANCE_CRON_SECRET`            | Finance — `PaymentBackendService.sweepTaxRecords` (Decision #490, CK4; nothing due while the switch is off) |
| `finance-fee-tax`                   | :04, :14, … every 10 min          | `POST /api/finance/cron/fee-tax?limit=20` · `FINANCE_CRON_SECRET`     | Finance — `FeeTaxBackendService.sweep` (LEGAL LG8, #649)       | Claims each fee charge requested while `platform_fee_tax_enabled` is on (`SKIP LOCKED`, leased 15 minutes), locates its customer at their billing record, asks Stripe Tax tax-inclusive and records the tax inside the fee, moving it `fee_revenue` → `tax_payable`; no billing country is `unlocated`, a Stripe failure backs off. Claims nothing while `platform_fee_tax_code` is unset. Registered only where `finance.claim_fee_taxes` exists. |
| `finance-recurring-deposits`        | hourly :15                        | `POST /api/finance/cron/deposits?limit=50` · `FINANCE_CRON_SECRET`       | Finance — `PaymentBackendService.processDueDeposits`              | A period is claimed once (`finance.claim_due_deposit_rules`) and each charge carries a Stripe idempotency key; a run left unbound by a transient failure is re-sent by the next sweep under the same key (≤ 23 h).                                                                                                                                                                                                                                                                                     |
| `finance-payout-schedules`          | :03 / :18 / :33 / :48             | `POST /api/finance/cron/payout-schedules?limit=50` · `FINANCE_CRON_SECRET` | Finance — `PaymentBackendService.runPayoutSchedules`              | Each due schedule is claimed once (`finance.fn_claim_due_payout_schedules`, `SKIP LOCKED`) and debited as its author through `begin_payout` in the claim's transaction; the Transfer carries its payout's Stripe idempotency key, and a lost answer is the stale-payout sweep's. Seeded only where the claim function exists (Decision #337, ruling M6).                                                                                                                                               |
| `finance-fx-hourly`                 | hourly :23                        | `POST /api/finance/cron/fx` · `FINANCE_CRON_SECRET`                      | Finance — `FxService.refreshRates` (ruling M5 (f), #471, FBP DB17) | A feed is recorded whole or not at all (`finance.record_fx_rates`); a re-run at the same `as_of` records nothing (`uq_fx_rate_observation`), and a refused or failed run records nothing, logs a `finance.fx` error and leaves the last rates standing. Seeded only where the door exists. The provider is Open Exchange Rates (#573); while `FX_FEED_URL` or `FX_FEED_API_KEY` is unset each run logs `feed_not_configured`.                                                                            |
| `scheduling-availability-horizon`   | daily 03:05                       | `POST /api/scheduling/cron/horizon?limit=200` · `SCHEDULING_CRON_SECRET` | Scheduling — `ScheduleBackendService.extendHorizons` (#217)       | Recompiles each live preset not compiled, or compiled through an earlier date than today + 90 d, over today → today + 120 d; a recompile replaces the window it covers (`replace_preset_occurrences`), so a re-run rewrites the same spans. A failed preset is logged and retried next run.                                                                                                                                                                                                            |
| `scheduling-guest-mail`             | every minute                      | `POST /api/scheduling/cron/guest-mail?limit=25` · `SCHEDULING_CRON_SECRET` | Scheduling — `GuestBackendService.sendDue` (#391)       |
| `scheduling-forget-guest-addresses` | daily 04:25                       | `SELECT scheduling.fn_forget_guest_addresses()`                          | Scheduling — blanks a guest's address 30 days on (#391) |
| `projects-invitation-mail`          | every minute                      | `POST /api/projects/cron/invitation-mail?limit=25` · `COMMS_DISPATCH_SECRET` | Projects — `EmailInvitationService.sendDue` (PROJECTS NO1, #566), then `SeatLinkMailService.sendDue` (MK-61, #752) | Sends the one email an email invitation owes an address no verified account holds, also sent straight after the invite. Leases a row for five minutes (`projects.claim_invitation_mail`, `SKIP LOCKED`), so a re-run never sends one twice; a refused send is retried and stops at the fifth. Hands out nothing while `security.platform_params.project_invite_mail_enabled` is off; it is seeded on, by the owner's ruling in place of counsel's (#753). Every mail carries a stop link and a wrong-recipient link signed with a key derived from `COMMS_DISPATCH_SECRET`; without a usable secret a run claims nothing and answers 503, because the ruling allows the mail only with both links. With what is left of the limit it then sends the seat links a buyer emailed (`projects.claim_seat_link_mail`, the same lease and retries), under the same switch, with the same two links signed for their own rows (`seat_share`) and the same 503 without a usable secret (#752 (G)). |
| `contact-attachment-sweep`          | hourly :25                        | `POST /api/contact/cron/attachments?limit=100` · `CONTACT_CRON_SECRET`   | Contact — `ContactBackendService.sweepAttachments` (#276)         | Each unsent contact upload older than 6 h is claimed once (`ops.fn_claim_stale_contact_attachments` soft-deletes it, `SKIP LOCKED`, so a file a submission or a Remove holds is skipped) and its object deleted through the Storage API; an object that fails to delete is logged — its row is already gone from every reader.                                                                                                                                                                         |
| `files-upload-sweep`                | hourly :29                        | `POST /api/files/cron/upload-sweep?limit=200` · `FILES_CRON_SECRET`     | Files — `sweepStaleUploads` (T&S SN2, SEC V6, CAS F15; Decision #637) | A quarantine row still `pending_upload` past `upload_pending_max_hours` (24) or `scanning` past `upload_scanning_max_minutes` (30) is marked `error`, releasing its quota reservation, and its quarantine object is deleted; a row a person is finishing meanwhile is left alone, and a delete Storage refuses puts the rows back for the next run. The row stays. |
| `files-av-rescan`                   | daily 05:17                       | `POST /api/files/cron/av-rescan?limit=200` · `FILES_CRON_SECRET`        | Files — `rescanRecentOriginals` (T&S SN1, SEC AV-3; Decision #621)  | Every original whose `metadata.av` was written within `av_rescan_days` (7) under an older ClamAV signature database than the safety node's current one is scanned again: clean refreshes `metadata.av`; a hit removes the object and its WebP tiers, quarantines the row, tells its owner once (the mandatory `file.quarantined` notice naming the file, never the signature: `files.quarantine_rescanned_file`, PRD-D16) and writes a `files.malware_scan` warn row. Scans nothing while `MALWARE_SCAN_LIVE` is off; a 503 when the node does not answer. |
| `files-soft-delete-purge`           | daily 03:44                       | `POST /api/files/cron/purge?limit=100` · `OPS_CRON_SECRET`              | Files — `purgeDeletedFiles` (PROJECTS FL1, Decision #564)          | A file soft-deleted more than 30 days ago that nothing must keep (a submission, a dispute, an order version or line, an invoice, a statement, a sent /contact request) is claimed once (`files.claim_purge` stamps `purged_at`, `SKIP LOCKED`), and its object and WebP tiers are deleted through the Storage API; a file Storage refuses is handed back (`files.release_purge`) for the next run. The row stays. |
| `legal-issue-deeds`                 | :03, :13, :23, :33, :43, :53      | `POST /api/legal/cron/deeds?limit=10` · `LEGAL_CRON_SECRET`             | Legal — `IpTransferDeedBackendService.sweep` (LEGAL LG4, #643)     | Claims requested transfer records with `SKIP LOCKED` under a 15-minute lease, hashes each delivered file's stored bytes, signs the RFC 8785 payload with `LEGAL_DEED_SIGNING_KEY` (Ed25519) and issues it once through `projects.issue_ip_transfer_deed`, which checks it against the database; a failed hash or a refusal backs off (5 minutes doubling, at most 12 hours) and never issues part of a manifest. Without the key it claims nothing and reports `signing_key_missing`. Registered only where `projects.claim_ip_transfer_requests` exists. |
| `legal-audit-packs`                 | :02, :07, … every 5 minutes       | `POST /api/legal/cron/audit-packs?limit=3` · `LEGAL_CRON_SECRET`       | Legal — `AuditPackBackendService.sweep` (LEGAL LG5, #646)        | Claims requested audit packs with `SKIP LOCKED` (a build stuck over 30 minutes is reclaimed), reads each part through `projects.collect_audit_pack` (which decides what each side may hold), writes the files, lists each with its SHA-256 in a manifest signed with `LEGAL_DEED_SIGNING_KEY` and uploads one ZIP to `audit_packs` for 7 days; a build that throws goes back to pending (failing on its third attempt), and an expired archive is marked only after its object is removed. Without the key it builds nothing and reports `signing_key_missing`. Registered only where `projects.claim_audit_packs` exists. |
| `account-erasures`                  | daily 04:10                       | `POST /api/user/cron/erasures?limit=100` · `ACCOUNT_CRON_SECRET`         | Account — `AccountLifecycleBackendService.sweepDue` (#156)        | A request completes once; one whose blockers came back is deferred, not forced. The same run deletes the erased files' stored bytes and confirms each, then makes each confirmed file's storage path its id so it names nothing (PRD-C39); a file Storage does not confirm gone is handed back for the next run (ERA1, #616). Then it revokes at their providers the OAuth grants of the connections the erasures deleted (`integrations.erased_grants`, sealed; a provider that cannot be reached is tried again, five runs at most; PRD-C38, #741). Last, it sends each unconfirmed erasure tombstone to the `ERASURE_TOMBSTONE_*` bucket and confirms the accepted ones; a refused or unset bucket keeps them pending for the next run and never fails the run (ERA4, #631; §Backups, restores and the erasure replay).                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `account-data-exports`              | :09, :24, :39, :54                | `POST /api/user/cron/data-exports?limit=5` · `ACCOUNT_CRON_SECRET`       | Account — `DataExportBackendService.sweep` (#450)                 | Claims with `SKIP LOCKED`; a build that throws goes back to pending (failing on its third attempt), an archive is settled once, and an expired one is marked only after its object is removed. Registered only where `security.claim_data_exports` exists.                                                                                                                                                                                                                                              |
| `ops-watch-jobs`                    | every 10 min                      | `ops.fn_watch_jobs()`                                                    | Ops — the registry itself; the staleness and webhook passes (OPS5) | `SKIP LOCKED`; a dispatch is settled (and reported) once, a failed run is reported once (keyed by run id); a stale job is reported at most daily and a webhook burst at most hourly (signature bursts daily), each re-checked under its lock, and a pass that raises is logged while the others run.                                                                                                                                                                                                                                                                                                                                                                                             |
| `comms-process-queue`               | every minute                      | `comms.fn_process_queue(500)`                                            | Comms — the notification engine (`00001310`)                      | Overlapping ticks skip each other's rows (`SKIP LOCKED`); a promise that fails three times is parked as failed.                                                                                                                                                                                                                                                                                                                                                                                        |
| `comms-escalate-unread`             | every 5 min from :04              | `comms.fn_escalate_unread(500)`                                          | Comms — the notification engine                                   | Falls back to email once per notification.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `comms-digest-daily`                | hourly :02                        | `comms.fn_build_digests('daily')`                                        | Comms — digests                                                   | Gated on each user's local `digest_hour`; a second run in the hour adds nothing.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `comms-digest-weekly`               | hourly :08                        | `comms.fn_build_digests('weekly')`                                       | Comms — digests                                                   | As the daily digest, also gated on the local weekday.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `comms-sweep-expired`               | hourly :35                        | `comms.fn_sweep_expired()`                                               | Comms — retention                                                 | Archives (never deletes) a notification past `expires_at`; repeat-safe.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `comms-reap-devices`                | daily 03:32                       | `comms.fn_reap_dead_devices()`                                           | Comms — push devices                                              | Soft-revokes a device with 5 consecutive failures whose first is 24 hours old, or 180 days with nothing delivered (#567); repeat-safe.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `comms-compact-events`              | daily 03:47                       | `comms.fn_compact_delivery_events()`                                     | Comms — delivery callbacks                                        | Empties raw bodies older than 30 days and keeps the row, the idempotency key.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `finance-sweep-card-payments`       | :13 / :28 / :43 / :58             | `POST /api/finance/cron/card-payments?limit=50` · `FINANCE_CRON_SECRET`  | Finance — `PaymentBackendService.sweepUnsettledCardPayments` (N1, CO15) | Each payment is leased once per window (`finance.claim_unsettled_card_payments`); every settlement is idempotent on its intent. An intent still `requires_*` 24 h after Stripe created it is re-read and canceled under a key derived from the intent, so a re-run cancels once; the `payment_intent.canceled` webhook closes the payment.                                                                                                                                                                                                                                                                                                                                                                        |
| `projects-release-expired-claims`   | :03 / :18 / :33 / :48             | `projects.fn_release_expired_claims()`                                   | Projects — the claim TTL (`00001140`)                             | Runs since PM-WP1 (Decision #516): `FOR UPDATE SKIP LOCKED` batches of at most 200, oldest claim first, `claimed` re-checked on the locked row, so a ticket being started is skipped and a re-run releases nothing twice. An escrow held at the claim is refunded; a prepaid one is re-armed on the prepaid TTL. One `claim_expired` history row and `ticket.claim_expired` per release; a failed release is rolled back alone and logged (`release_failed`).                                          |
| `projects-resolve-workload-reports` | :06 / :21 / :36 / :51             | `projects.fn_resolve_expired_workload_reports()`                         | Projects — the workload-report window (`00001140` §1b, OPS3)      | Runs since OPS3 (Decision #519): lapsed open reports oldest window first, at most 200, the ticket locked before its report (`SKIP LOCKED`) and the report re-checked `open` on the locked row, so a report the client is answering is skipped and a re-run closes nothing twice. A report whose ticket was settled meanwhile (left `reported_hidden`, or carries a later report) closes `acknowledged` with no penalty and the ticket untouched; any other resumes the work, closes `expired_penalized` and penalises both sides (PM-WP5a, Decision #597 (A)): the client at `client_no_adjust_penalty` (2) and the reporter at `reporter_no_response_penalty` (1), each lapsing after `workload_report_penalty_days` (90), and tells them. A settlement now closes its report at once (`trg_close_settled_workload_report`), so the `acknowledged` branch meets only a report left open before it. A skip under the lock or a failed close is logged (`changed_under_lock`, `resolve_failed`). Reports are fileable since PM-WP5a (`projects.file_workload_report`). |
| `projects-open-due-stages`          | `1,16,31,46 * * * *`              | `SELECT projects.fn_open_due_stages();`                                  | Projects — the dependency engine (`00001130`, PM-D7b)              | Runs since PM-D7b (Decision #608): each stage waiting for a predecessor whose opening time has come, earliest first, at most 200, `FOR UPDATE OF ps SKIP LOCKED`; `opened_at` is set once, so a re-run opens and holds nothing twice. A failed stage is logged (`open_failed`) and the rest carry on. Holds escrow under the Chain Reaction. |
| `org-refresh-standing`           | :12 / :27 / :42 / :57             | `org.fn_refresh_marked_standing(200)`                                    | Org — the Standing sweep (`00001030` §10, PM-WP5b)                 | Decision #609: a settled ticket (`trg_ticket_mark_standing`) or a completed stage (`trg_stage_mark_standing`) only appends its providers to `org.standing_refresh_queue`, so no money door runs Standing math (#489); this refreshes up to 200 marked subjects oldest first: their delivery inputs (`org.fn_refresh_delivery_inputs`: on time, estimate accuracy, load resilience and the rest), any settled CREATE mastery (`org.fn_record_settled_mastery`) and the recompute (score, rung, `reliability_efficiency`). It deletes exactly the marks it read; one subject per sweep at a time (advisory lock); a subject that fails keeps its marks and is logged. Shares :12 with `finance-expire-spend-approvals` and 04:27 with `finance-sweep-idempotency-keys`. |
| `projects-auto-approve-submissions` | hourly :26                        | `projects.fn_auto_approve_stale_submissions()`                           | Projects — the ghosting auto-approve (`00001150`)                 | Runs since PM-GH1 (Decision #599): a submission still awaiting review 14 days after it was sent (`submission_auto_approve_days`), its ticket in review with a bound, held, undisputed escrow, is accepted through the reviewer's own Accept body (release, 7-day pending window, Chain Reaction); `FOR UPDATE SKIP LOCKED`, at most 100, disputed ones last and logged once a day; a refusal rolls its row back alone and is logged; a re-run approves nothing twice.                                                                                                                                                                                                                                             |
| `scheduling-expire-discovery-calls` | `1,16,31,46 * * * *`              | `SELECT scheduling.fn_expire_discovery_calls();`                         | Scheduling — discovery-call expiry (`00001510`, audit S-11)       | `FOR UPDATE SKIP LOCKED` batches; only a call still `proposed` past its TTL or its start is taken, so an expired call is never touched or announced twice.                                                                                                                                                                                                                                                                                                                                             |
| `finance-expire-spend-approvals`    | hourly :12                        | `finance.fn_expire_spend_approvals()`                                    | Finance — spend approvals (`00001210`, FINANCE_AUDIT A16)         | `FOR UPDATE SKIP LOCKED` batches of 5 000; only a `pending` request past its `expires_at` becomes `expired`, so a re-run or an overlapping run expires nothing twice. Moves no money. |
| `finance-sweep-idempotency-keys`    | daily 04:27                       | `finance.fn_sweep_idempotency_keys()`                                    | Finance — idempotency keys (`00001240`)                           | Deletes keys expired more than 30 days ago, in `SKIP LOCKED` batches of 10 000; the `stripe.webhook` claims are kept as the webhook's replay guard and a key with no `expires_at` is never swept, so a re-run deletes nothing a retry still needs. |
| `scheduling-settle-votes`           | `11,26,41,56 * * * *`             | `SELECT scheduling.fn_settle_votes();`                                   | Scheduling — vote settlement (`00001510` §6f, audit S-13, #513)   | `FOR UPDATE SKIP LOCKED` batches of 200; a round is re-read under its lock and closed through `close_reschedule_round`, which answers NULL for one already closed, so a round the read path settled first, or a second run, moves nothing and tells nobody again. A failed close is logged (`settle_failed`) and retried next run.                                                                                                                                                                     |
| `integrations-mint-rooms`           | every minute                      | `POST /api/integrations/cron/rooms`                                      | Integrations — `RoomBackendService`                               | Mints the rooms the queue is waiting for, then follows moved and cancelled rooms at their providers; repeat-safe. |
| `integrations-presence-reconcile`   | every 15 min                      | `POST /api/integrations/cron/rooms?task=reconcile`                       | Integrations — `RoomBackendService`                               | Reads each ended meeting's attendance from its provider. A failed read stamps nothing, so a sitting that needed it stays held. |
| `integrations-refresh-tokens`       | every 10 min                      | `POST /api/integrations/cron/refresh?limit=100` · `INTEGRATIONS_CRON_SECRET` | Integrations — `IntegrationsBackendService.refreshDue` (#343 C4) | Claims each connection due under a 5-minute lease (`SKIP LOCKED`); a commit lands only over the refresh token its run read, so a repeat cannot double-spend one.
| `integrations-renew-channels`       | hourly :35                        | `POST /api/integrations/cron/channels?limit=100` · `INTEGRATIONS_CRON_SECRET` | Integrations — `IntegrationsBackendService.renewChannels` (#343 C4) | Claims each channel within 24 h of lapsing once (`expiring`, `SKIP LOCKED`); a third failure degrades its connection.
| `integrations-rewrap-secrets`       | hourly :56                        | `POST /api/integrations/cron/rewrap?limit=100` · `INTEGRATIONS_CRON_SECRET`   | Integrations — `VaultRotationBackendService.rewrapDue` (CFG2, #754) | Claims each vault row under another key that no refresh holds, under the refresh's own 5-minute lease (`SKIP LOCKED`); a commit lands only over the envelope it read, while its lease stands. With every row on the active key it claims nothing.
| `integrations-calendar-sync`        | every 5 min                       | `POST /api/integrations/cron/sync?limit=50` · `INTEGRATIONS_CRON_SECRET` | Integrations — `CalendarSyncBackendService.syncDue` (#383 R3) | Claims each calendar a push marked due or an hour unread, under a 10-minute lease (`SKIP LOCKED`); a read lands in one call and only while its claim is held, so a repeat changes nothing.
| `comms-dispatch-sweep`              | every minute                      | `POST /api/comms/cron/dispatch?limit=200` · `COMMS_DISPATCH_SECRET` | Comms — `NotificationDispatchService.dispatch` (Decision #344 (a)) | Claims through `comms.fn_claim_deliveries` (`SKIP LOCKED`, a 15-minute lease on a queued row, results recorded forward only), so an overlapping run sends nothing twice; claims nothing while `comms.dispatch_webhook` is off.
| `comms-digest-send`                 | every 10 min from :03             | `POST /api/comms/cron/digests?limit=50` · `COMMS_DISPATCH_SECRET` | Comms — `DigestMailService.send` (PROJECTS NO2) | Claims through `comms.fn_claim_digests` (`SKIP LOCKED`, a 15-minute lease, the digest decided again against preferences, snooze and suppression), records each send through `comms.fn_record_digest_result` (2^attempts-minute backoff, failed at the fifth), so an overlapping run sends nothing twice; claims nothing while `comms.dispatch_webhook` is off. |
| `moderation-drain`                  | every minute                      | `POST /api/ops/cron/moderation?limit=100` · `MODERATION_CRON_SECRET` | Moderation — `ModerationBackendService.drainQueue` (T&S SN6, #653) | Leases up to 100 queued protected-phase messages (`SKIP LOCKED`, two minutes), scores each and its sender's fragmentation window on the safety node's Presidio, files at most one finding of each kind and backs a row off while the node is down; leases nothing while `MODERATION_BACKEND_LIVE` is off (Tier 2 holds) |
| `ops-deliver-alerts`                | every 5 min                       | `POST /api/ops/cron/alerts?limit=50` · `OPS_CRON_SECRET` | Ops — `OpsAlertService.deliver` (MR4, Decision #461; OPS5) | Folds under an advisory lock and records each fold (`ops.alert_seen`), leases a due alert for 5 minutes and records each send forward only, so an overlapping run sends nothing twice; a failed send stays pending and backs off. Three channels that fail apart (webhook, email digest, in-app notice to every operator); the in-app notices and their record are one transaction. |
| `search-embeddings-backfill`        | hourly :38                        | `POST /api/search/cron/embeddings?limit=50` · `SEARCH_CRON_SECRET` | Search — `runScheduledBackfill` (COMMS SR2, CAS S14) | Embeds up to 50 public items whose stored vector is missing or stale; a stored vector is skipped by its text hash and model, so a repeated run embeds nothing twice. A no-op while embeddings are off. |
| `newsletter-provider-sync`          | every 5 min, from :02             | `POST /api/newsletter/cron/sync?limit=50` · `COMMS_DISPATCH_SECRET` | Newsletter — `NewsletterProviderSync.run` (CD1 step 5, Decision #480 Q1 A) | Reads `community.newsletter_sync_batch` (no rows while `newsletter.provider_sync` is off) and stamps each provider call against the row version it read (`record_newsletter_sync`), so a re-run, or a change made during one, converges; the provider calls are idempotent by shape (a create of an existing address is answered by a lookup). Ends a pass at a 429 or after 60 s. |
| `integrations-outbound-sync`        | every 5 min, from :02             | `POST /api/integrations/cron/sync?task=outbound&limit=100` · `INTEGRATIONS_CRON_SECRET` | Integrations — `CalendarSyncBackendService.pushDue` (#383 R3) | Claims each dirty copy under a 10-minute lease (`SKIP LOCKED`); writes are idempotent at the provider, and a copy changed during a write stays dirty.
| `integrations-consent-sweep`        | daily 03:25                       | `integrations.fn_sweep_consent_states()`                                 | Integrations — the consent handshake (`00001500`)                 | Deletes consents a day past their window; repeat-safe.
| `scheduling-reminders`              | every 5 min                       | `scheduling.fn_enqueue_due_reminders()`                                  | Scheduling                                                        | Queues the upcoming sitting, call and calendar-entry reminders (Decision #388); a repeat is a no-op on each reminder's dedupe key. |
| `scheduling-presence-retention`     | daily 04:41                       | `scheduling.fn_prune_presence()`                                         | Scheduling — `finance-model.md` §17                               | Deletes room attendance records past their period, keeping whatever a dispute or a held payment still needs; repeat-safe. |
| `search-query-log-retention`        | daily 04:36                       | `SELECT search.fn_prune_query_logs();`                                   | Search — `finance-model.md` §17 (`00001060` §7, OPS4)             | Deletes `search.query_logs` rows older than `retention_search_query_log_days` (seeded 90 days), oldest first, in `SKIP LOCKED` batches of 5000 re-checked under the lock, at most 20 a run, so a re-run or an overlapping run deletes nothing twice. An invalid dial keeps 90 days, and a run that stops at its cap with rows due carries on next run; each writes a `warn` row (`scope = 'search.retention'`). Registered only where the function exists. |
| `security-log-retention`            | daily 04:58                       | `SELECT security.fn_prune_security_logs();`                              | Security — `finance-model.md` §17 (`00001060` §7, IDENTITY ERA2, #620) | Blanks the IP and device on `security.audit_logs` rows older than `retention_security_log_months` (the row stays) and deletes older `auth.audit_log_entries`; deletes older `ops.log_entries`, `integrations.connection_audit` and `integrations.plugin_audit` rows and blanks the person and words on older `scheduling.call_audit` rows (PRD-C41, #741); in batches, a blanked row is not touched again, and a backlog in any table is logged once. An unusable dial keeps 12 months and logs one `warn`. Registered only where the function exists. |
| `security-legal-hold-purge`         | daily 05:03                       | `SELECT security.fn_purge_legal_holds();`                                | Security — the legal hold (`00001060` §8, IDENTITY ERA4, #631)    | Destroys a hold's Vault secret and row only once every class it serves has passed under the current dials, read with its jurisdiction; an unusable dial keeps the hold. Holds are locked `SKIP LOCKED`, and a destroyed hold has nothing left to destroy, so a re-run changes nothing. One `security.legal_hold_purged` audit row each. Registered only where the function exists. |
| `reviews-reminders`                 | daily 09:21                       | `reviews.fn_send_review_reminders()`                                     | Reviews — Decision #487 ruling 6                  | Asks each client party and attendee once per completed engagement or session seat to review it (`review.reminder` → `/projects/<slug>?review=<slug>`), three days after it opened and inside its 30-day window, recorded in `reviews.review_reminders`; never writes a sitting's `review_asked_at`. Repeat-safe. |
| `reviews-reveal`                    | hourly :44                        | `reviews.fn_reveal_due()`                                                | Reviews — Decision #486 (A), (B)                  | Reveals each double-blind engagement review whose 30-day window closed unanswered (`review.received` at reveal), then recomputes every Client Trust Score older than a day, so a lost dispute leaves it as it passes 12 months. Repeat-safe. |
| `ops-prune-job-history`             | daily 04:53                       | `ops.fn_prune_job_history()`                                             | Ops — the registry itself                                         | Deletes pg_cron run history that ended more than 7 days ago; repeat-safe.                                                                                                                                                                                                                                                                                                                                                                                                                              |

`finance-reconcile-wallets`, `finance-conservation-check` and `finance-mature-pending-releases` are
seeded only where their function exists (M3 / M4 reached `main` separately), so the seed holds
whichever order they land in.

**Registered by the Wave 1 jobs change** (`00005060`; Decision #203 flag (a), ruled as
FOUNDER_QUESTIONNAIRE Q0.3): the comms engine's `fn_process_queue`, `fn_escalate_unread`,
`fn_build_digests` (daily and weekly), `fn_sweep_expired`, `fn_reap_dead_devices` and
`fn_compact_delivery_events` run on the minutes that file sets, and so does the N1 card-payment
recovery sweep (`finance-sweep-card-payments`). `projects.fn_release_expired_claims` was registered
paused until PM-WP1 hardened it (#338 flag (a)) and runs since (Decision #516);
`projects.fn_resolve_expired_workload_reports` runs since OPS3 locked it and stopped it penalising a
settled ticket (Decision #519), and since PM-WP5a a settlement closes its report at once and a lapse
penalises the reporter too (Decision #597 (A)). Five more rows register themselves at the
first reset after their function exists, and all five have: discovery-call expiry, spend-approval
expiry and the idempotency-key sweep, then vote settlement (`scheduling.fn_settle_votes`, OPS2) and
query-log retention (`search.fn_prune_query_logs`, OPS4). Each has its row in the table above.

### Alerting & health (MR4, Decision #461; OPS5)

One pipeline turns a server `ops.log_entries` row into a message a person reads; there is no second
alert table. Schema and functions: [database/ops](../database/ops/Functions.md).

- **Sources.** Money: every `finance.*` error (the reconciliation, the conservation check, card
  settlement, refunds, disputes, payout schedules, deposit rules) and the two nightly checks' dead-man
  switches (MR4). Jobs: every `ops.scheduler` row — a failed schedule, dispatch, response or run, a
  stale job, a configuration skip (OPS5). Webhooks: each webhook service reports every non-2xx through
  `OpsHealthService.recordWebhookFailure` (one `webhook.<provider>` row per provider, class and minute,
  facts only); `ops-watch-jobs` turns `webhook_failure_threshold` (5) 5xx failures in 15 minutes into
  one `ops.webhooks` error, and as many signature refusals into one warn. A drill:
  `ops.fn_raise_alert('test')` (OPS7).
- **Rules** (`ops.alert_rules`, seeded in `00005065`; a new scope is a row, not code): a `level` rule
  takes a scope's rows at its level or above and folds them into one alert per scope and fingerprint
  per window (a job, a provider, a wallet). `finance.%` at error, 36 h; `ops.scheduler` at warn, 1 h;
  `ops.webhooks` at warn by webhook and at error by email and in-app, 1 h; `test`, 5 minutes. No rule
  matches the raw `webhook.<provider>` rows, so one failure never alerts by itself.
- **Channels.** Every rule names one; each scope above is seeded on all three. An incoming webhook
  (`OPS_ALERT_WEBHOOK_URL`, Slack-compatible JSON) and an email digest (`OPS_ALERT_EMAIL`, Resend), two
  channels outside the database that fail apart (#461 (A)), plus an `ops.alert` in-app notice to every
  operator (OPS5). Messages name the scope, the group (job or provider and reason), the count, the
  first and last seen times and their figures, and link `/admin/ledger`, where operators read every
  delivery. Never a name, an email, a bank detail, a payload or a secret.
- **The heartbeat.** The database cannot report its own death. `GET /api/ops/health` (bearer
  `OPS_HEALTH_TOKEN`, 404 otherwise, never cached) answers 200 `{ok: true}` only while the database
  answers, `ops-watch-jobs` is enabled and succeeded within `heartbeat_watch_minutes` (30), and no
  alert has waited undelivered for 15 minutes; else 503 `{ok: false}`. An outside uptime monitor polls
  it every 5 minutes and alerts on its own channel (OPS6's runbook). Locally an unset channel keeps
  alerts pending, so the heartbeat reads 503 there; that is the honest answer.

### Backups, restores and the erasure replay (IDENTITY ERA4, Decision #631)

A restore of the Supabase project (a daily backup or point-in-time recovery) rolls back every table,
so an erasure that completed after the restore point comes back undone. `PRODUCT_SPEC.md` §Data
Privacy promises it never stays undone: backups are never used for ordinary access, and any restore
re-applies every erasure before the system goes live (Decision #336, ruling I1; ⚖️ pending counsel).
The project's backup retention is the Supabase plan's setting and must stay at 30 days or less, the
figure that promise names. Schema and functions:
[database/security](../database/security/Functions.md) §The legal hold, the erasure tombstone and
the restore replay.

- **The tombstone.** `org.fn_purge_due_deletions` writes one `security.erasure_log` row per completed
  erasure (subject id, scope, time; no personal data) in the same transaction as the erasure itself.
- **The off-database copy** (Decision #610 (B)). Each `account-erasures` run sends every tombstone
  the external bucket has not confirmed (`security.claim_unexported_tombstones`) to the bucket
  `ERASURE_TOMBSTONE_*` names, one object per tombstone at
  `tombstones/<subject>/<scope>/<erased_at>.json`, and records the ones it accepted
  (`security.confirm_tombstones_exported` → `security.erasure_log_exports`). The app's key may only
  PUT; the bucket keeps versions or a retention lock, so neither the app nor a restore can remove a
  tombstone. Unset, nothing is sent and each run reports the tombstones `pending`.
- **The legal hold.** `org.fn_erase_account` first captures the identity set a retention class keeps
  (`security.fn_capture_legal_hold`) as one Vault secret, and `security-legal-hold-purge` destroys
  it once every class it applies to has passed. A restore can bring back a hold the purge had
  already destroyed; the purge destroys it again on its next run, because a hold is due by its dates,
  not by a flag.

**The runbook.** The operator runs each SQL step as `postgres` (or with the service-role key); no app
session can reach these doors.

1. **Keep the tombstones.** Before restoring, while the live database still answers, export the
   erasures logged after the restore point:
   `\copy (SELECT subject_id, scope, erased_at FROM security.erasure_log WHERE erased_at > '<restore point>') TO 'tombstones.csv' WITH CSV HEADER`.
   If the live database is lost, read the bucket instead, with the operator's own read credential
   (never the app's put-only key): every object under `tombstones/` whose `erased_at` is after the
   restore point.
2. **Stop the app, then restore** the project to the restore point (Supabase dashboard, Database →
   Backups). A restored project starts its pg_cron jobs the moment the restore completes, and they
   cannot be paused; every http job and the notification trigger leave the database only through
   the app (`CRON_APP_URL`), so with the app stopped nothing restored reaches a person (no mail to an
   erased address). Keep it stopped until step 5 passes.
3. **Bring the tombstones back.**
   `CREATE TEMP TABLE t (subject_id uuid, scope text, erased_at timestamptz); \copy t FROM 'tombstones.csv' WITH CSV HEADER`,
   then
   `INSERT INTO security.erasure_log SELECT subject_id, scope, erased_at FROM t ON CONFLICT DO NOTHING;`.
4. **Replay.** `SELECT security.replay_erasures('<restore point>');` re-runs every logged erasure
   after that point, oldest first, through the same idempotent functions the sweep uses
   (`org.fn_erase_account`, `org.fn_erase_freelancer_profile`), and marks a request the restore
   brought back as completed at its logged time. It answers how many it replayed.
5. **Verify.**
   `SELECT count(*) FROM org.deletion_requests d JOIN security.erasure_log l ON l.subject_id = d.user_id AND l.scope = d.scope WHERE l.erased_at > '<restore point>' AND d.status = 'scheduled';`
   answers 0, and for each replayed account `org.users_public` holds the blank tombstone profile
   `supabase/probes/account_erasure_scope.sql` asserts. Then
   `SELECT security.fn_purge_legal_holds();` destroys any hold the restore brought back past its
   date.
6. **Go live.** Start the app. The next `account-erasures` run sends the replayed tombstones to the bucket again
   (their export confirmations were rolled back too); the PUT writes the same object, so nothing
   doubles.

### Edge Functions & Webhooks

Edge Functions act as the serverless orchestration layer for the platform, handling event-driven
logic. The connector runtime is not one of them: consent, token refresh, channel renewal and provider
webhooks are Fresh routes plus pg_cron `http` jobs (Decision #343, ruling C4 (a); §3.3 below).

#### Core Functions

- **Virus Scanning:** Automated scanning of quarantined storage files.
- **Notifications:** Triggering push notifications, emails, or internal alerts based on database
  webhooks (e.g., a new project bid).
- **Background Tasks:** Handling heavy processing that exceeds the standard request-response timeout
  of Fresh routes.

#### Webhook Standards

- **Authenticity:** All incoming webhooks must verify signatures (e.g., from Stripe or Supabase)
  before processing. A provider that signs nothing proves a delivery with its channel's stored secret
  instead, and Graph's `validationToken` handshake is echoed unsigned (providers spec §3.3).
- **Idempotency:** Functions must be designed to handle duplicate events without corrupting data or
  double-sending notifications. A delivery is claimed in the same SQL call as its effect, so a replay
  is a 2xx no-op: `finance.fn_claim_stripe_event` for Stripe, `integrations.webhook_deliveries` for
  every connector, on the one route `POST /api/integrations/webhooks/[provider]`. A calendar push
  claims no row: all it does is mark its calendar due, so a replay repeats that and nothing else.

### The Notification Engine

Migrations `00000016` (tables), `00001310` (functions), `00001840` (triggers), `00002012`
(policies), `00003003` (views), `00004006` (indexes) and `00005010` (the catalog seed) (#339 (k)).
Zod SSOT `@projective/types/comms`; schema reference
[`database/comms/`](../database/comms/Tables.md).

**Routing policy is data, not code.** `comms.notification_types` holds one row per event key (112
seeded) declaring its category, urgency, default channel fan-out, mute-ability, quiet-hours
override, dedupe window and audit flag. `comms.fn_resolve_channels` intersects that with the
recipient's global / per-category / per-type preferences, their quiet hours and their digest cadence.
Adding an event is a catalog row, not a code change in every emit site.

```
Event (RPC / trigger / cron)
  └─ comms.fn_notify ─┬─ INSERT comms.notifications ──► inbox summary poll     (in-app, #173)
                      │     └─ AFTER INSERT trigger ──pg_net──► POST /api/comms/dispatch (push · email · SMS;
                      │          Bearer COMMS_DISPATCH_SECRET from Vault;      flag off by default — #344 (a))
                      ├─ INSERT comms.notification_deliveries (per channel/device)
                      └─ security.audit_logs                                    (financial/security events)
pg_cron ─ fn_process_queue · fn_escalate_unread · fn_build_digests · sweeps   (registered in 00005060 — §Scheduled jobs)
        └ comms-dispatch-sweep (http, every minute) ──► POST /api/comms/cron/dispatch   (re-drives and retries)
        └ comms-digest-send (http, every 10 min) ──► POST /api/comms/cron/digests       (mails built digests)
```

**Boundaries that matter:**

- **The engine never raises.** `fn_notify` is invoked from inside escrow and stage RPCs; its body is
  wrapped so a notification problem can never roll back a money movement.
- **A row is always written; delivery is separate.** `comms.notifications.channels` records what the
  router decided — an empty array means "recorded, delivered nowhere". The in-app inbox reads the
  `comms.notification_feed` view, which filters on `in_app` membership.
- **Clients cannot write notifications.** There is no `INSERT` policy; rows come from the
  SECURITY DEFINER writer or the service role, so _"Payout sent"_ cannot be spoofed. The only client
  write is flipping read/seen/archived on your own row — a column-scoped `UPDATE` grant
  (`00002520` §2), since an own-row policy cannot stop a rewrite of the row's title or link. The app
  goes through the inbox RPCs via `NotificationInboxBackendService` (`/api/notifications/*`).
- **No browser holds a Realtime socket.** The header drawer and `/notifications` poll
  `/api/notifications/summary` (30 s, visible tabs only, one poller per page) and re-read the list
  head when it rises — Decision #173. comms is not in the Realtime publication (Decision #339,
  ruling N2; `00002600`, probe `comms_realtime_publication.sql`); live chat is an ETag long-poll
  (`GET /api/messaging/since`, §Caching Strategy "Messaging version keys and the chat long-poll");
  an SSE stream is **Planned**.
- **`mandatory` types bypass preferences and the snooze** — security, money-movement, legal and
  moderation events are not suppressible, and a `marketing_only` unsubscribe can never silence them.
  Quiet hours still hold back their push and SMS unless the type overrides them (#339, ruling N3
  (a)).
- **Webhook idempotency is a unique index.** `comms.delivery_events (provider, provider_event_id)`
  is the concrete implementation of the standard above: a replayed gateway callback can never
  double-apply. Its row is never deleted — only its `raw` body is compacted after 30 days.
- **Deferred work is durable and cancellable.** `comms.notification_queue` holds promises of future
  notifications (session T-60/T-15/T-5 reminders, abandoned-basket nudges, ghosting/auto-approve
  timers) keyed by a deterministic `dedupe_key`, so re-running a scheduler is a no-op and the event
  that invalidates a reminder cancels it by key. The abandoned-basket nudge is its daily
  `comms.fn_enqueue_basket_nudges` (CK5, Decision #492): Marketing, email, behind the
  `comms.basket_nudge` flag, which stays off until counsel confirms.
- **Marketing is opt-in at the root.** `comms.fn_category_channel_on` is the one rule the router,
  the unread escalation and the digests read: a category's own value, else the global toggle — but
  a Marketing channel with no explicit yes is off (Decision #492).

**Where people change it.** Settings → Notifications edits preferences through `GET`/`PUT
/api/user/notifications` (`NotificationCenterBackendService`, caller's JWT). Because the router reads
the category's value before the global one, a channel MASTER is saved together with a
`resetChannels` entry that sets that channel back to `null` on every category row — otherwise an
older per-category value would outrank the master. A reset Marketing value reads off, so a master
never opts anyone into Marketing; the grid draws every switch through `categoryChannelOn`, the TS
mirror of the SQL rule. Mandatory catalog types are shown as locked "always on" rows summarised
from the catalog (`RequiredAlerts`), never as switches. Settings → Messaging writes the same
`notification_prefs` row (receipts, typing, sound, away replies) through `POST /api/messaging/settings`;
quiet hours and the global pause are edited only under Notifications, so one column has one editor.

**Away replies are sent by the database (Decision #156).** `comms.tg_dm_auto_reply` (`AFTER INSERT ON
comms.dm_messages`) answers a human message in a one-to-one thread with the recipient's best matching
`comms.auto_responses` rule — keyword, named service, hiring invitation, any service inquiry, a status,
then a first-contact greeting — at most once per rule per thread per day, inside the rule's optional
window, marking the reply `auto_response_id` so it never answers itself or accepts a request. Statuses
are derived (`comms.fn_auto_reply_status`): away = notifications paused, busy = in a calendar event or
blackout, out of hours = outside published working hours, holiday = the rule's own dates. A failure is a
`WARNING`, never the loss of the person's message.

**The dispatcher is a Fresh route, not an Edge Function (Decision #344 (a)).** This follows ruling C4
(a) of #343: Fresh routes plus pg_cron `http` jobs carry integration work, so `supabase/functions/`
stays empty. `POST /api/comms/dispatch` is thin over `@server/services/comms/NotificationDispatchService`:

- **Two doors.** The trigger above posts `{notification_id}` to it through pg_net with
  `Bearer COMMS_DISPATCH_SECRET` (Vault, beside `CRON_APP_URL`, the origin every http job uses; #339
  ruling N3 (c)). The `comms-dispatch-sweep` job calls `POST /api/comms/cron/dispatch` every minute
  for what that post missed and for retries. Both check the bearer in constant time and answer 404
  otherwise.
- **The claim.** `comms.fn_claim_deliveries` hands each due delivery to one caller
  (`FOR UPDATE SKIP LOCKED`): pending, failed past a `2^attempts`-minute backoff (5 attempts), or
  queued past a 15-minute lease. It covers only rows from the last 24 hours, and only of the channels
  the transport registry (`dispatch-transports.ts`) can send. It resolves each destination
  (primary verified email, confirmed phone, live device), and marks rows with none `skipped` and
  suppressed ones `suppressed` (`fn_is_suppressed`, CAS N8).
- **The payload.** Each one carries the title, the absolute same-origin deep link and the
  notification id, never the body or payload (EPI §3.5 rule 4).
- **The result.** `comms.fn_record_delivery_result` records each outcome, forward only.
- **The switch.** The `comms.dispatch_webhook` flag gates both doors through the claim, and it is
  off in every seed. Channel liveness reads the flag, a well-formed bearer and the registry, so
  Settings promises a channel only once it sends.

**Email is built (COMMS NT3).** `email-transport.ts` sends through Resend while `RESEND_API_KEY` and
`MAIL_FROM` are well formed. Each message carries:
- the title and one sentence for its category;
- an "Open in Projective" link;
- the delivery id as Idempotency-Key;
- for Marketing, the RFC 8058 one-click pair to `POST /api/comms/unsubscribe`.

Resend's signed webhook (`POST /api/comms/webhooks/resend`, `DeliveryEventService`) feeds
`comms.fn_record_delivery_event`, which applies Decision #339 ruling N3 (b):
- **A hard bounce** suppresses the address for every category and tells its owner once
  (`account.email_undeliverable`; Settings → Account offers **Confirm again**, which lifts it).
- **A complaint** suppresses Marketing only.

**Calendar guest mail** (Decision #391) leaves through the same transport and honours the same list
(PROJECTS NO4, #391 (o) closed):
- `scheduling.claim_guest_mail` mails no address `fn_is_suppressed` refuses for `schedule`; that
  message stops, and its host sees "Email not delivered". `guest_request_code` mints no code for one.
- Each send keeps Resend's id (`deliverMailWithReceipt` → `scheduling.guest_mail.provider_ref`). The
  webhook matches it, so a guest's hard bounce suppresses the address and tells the host, though no
  delivery row exists.

**Push is built (COMMS NT4).** `transport-webpush.ts` sends to a browser's push service while the
three VAPID keys are well formed (§Environment Variable Contract):
- an ES256 VAPID JWT for the endpoint's origin, 12 hours long;
- the payload `{ title, url, id, tag }`, never the body, encrypted with RFC 8291 `aes128gcm`;
- `TTL` one day, `Urgency` from the notification's urgency, and `Topic` from its `group_key` (the
  claim hands both over), so a newer push of a group replaces an undelivered older one;
- an endpoint allowlist of the known push services, checked at registration and again at send,
  so a crafted subscription cannot make the server POST elsewhere.

A 404 or 410 records `gone`, which revokes the device; 429 and 5xx fail for the sweep's back-off.
Device health (PROJECTS NO3, Decision #567): every other failure counts against the device
(`failure_count`, with `failing_since` marking when the run began), a success resets both and
refreshes `last_seen_at`, and the daily `fn_reap_dead_devices` revokes a device only after 5
consecutive failures whose first is at least 24 hours old (`gateway_failures`), or after 180 days
with nothing delivered (`stale`). One push-service outage's retries never drop a working browser.
A browser Projective turned off reads `stopped` from the status read, and Settings offers Turn on
again.
A person turns alerts on per browser in Settings → Notifications → This device
(`PushDeviceBackendService` through `POST`/`DELETE /api/notifications/devices`, the caller's JWT on
`comms.register_device`/`revoke_device`). Permission is asked only on that press. A browser
belongs to whoever turned alerts on in it last: registering releases another account's row for
the same endpoint, "on" needs the caller's own live row (`/api/notifications/devices/status`),
and signing out revokes and unsubscribes this browser first. `static/sw.js`
shows the notification and opens only a same-origin path on a click. The web app manifest lets
iOS deliver to a Home-Screen app.

**Still to build:** SMS (NT5, Twilio), a transport in the same registry with its provider
credentials; and reading a push service's `Retry-After` (the sweep's back-off governs).

---

## Security

Projective employs a multi-layered security architecture designed to enforce data isolation and
runtime integrity. By combining Deno's native sandboxing with PostgreSQL's Row-Level Security, we
ensure that security is not an afterthought but a core architectural constraint.

### Authentication & Authorization

The platform utilizes Supabase Auth for identity management, integrated directly into the Fresh
request lifecycle.

- **Auth Guards:** The global `routes/_middleware.ts` verifies the session JWT (signature, expiry,
  session claims) before any handler runs and resolves a tampered or expired one to a guest; the
  `(dashboard)` guard admits only a verified session, renewing or clearing the rest (§Sessions,
  "Access-token verification", Decision #205).
- **Role-Based Access Control (RBAC):** Authority lives in SQL: `org.fn_member_can` (`00001020`) and
  the RLS helpers decide what an acting context may do, re-checked inside every door. The JWT's
  claims (`active_context` and its `role`) are chrome and scoping only. They pick what the shell
  shows and which entity a request acts for, never what it may do, and no RLS policy reads them (K5;
  #336 (C)).
- **Session Integrity:** We use secure, HTTP-only cookies for session persistence to mitigate
  XSS-based token theft. A signed-out session stops refreshing at once, but GoTrue's access token
  is self-contained and lives out its hour. The six sensitive actions close that window: their
  routes ask `security.fn_session_is_live` (the token's `session_id` still in `auth.sessions`) under
  the person's token, through `SessionGuardService` (`services/auth/session-guard.ts`). The answer
  is held in the shared tier for 30 s (`SESSION_LIVE_TTL_MS`), keyed by session id, so a session
  signed out elsewhere is refused within 30 s on those routes. Without a shared store nothing is
  held and every
  call asks. A check that cannot run is never held and answers `503`; `/api/auth/logout` deletes the
  key. Everywhere else the hour remains (§Authentication & Identity, Decision #729).
- **A door that acts for someone (T&S SN4):** a write service that calls a service-role door with an
  acting user takes that user from their own access token, verified locally (`core/acting-user.ts`),
  never from the unverified chrome decode a `ReadActor` carries.
- **Sub-processors that see content:** Sightengine (T&S SN4, EPI §3.4) receives Glass Front material
  only, a picture on its way to a public surface and public copy, and only while
  `HOSTED_MODERATION_LIVE` is on. Google Web Risk receives a URL alone. The safety node is
  Projective's own and not a sub-processor.

### Row-Level Security (RLS)

RLS is mandatory for all database tables to prevent cross-tenant data leakage.

- **Tenant Isolation:** Every table containing user or entity data includes an
  owning-entity id or `user_id` column.
- **Policies:** `00002001`–`00002021` (RLS enabled in `00002001`, then one file per schema family)
  define strict `USING` and `WITH CHECK` clauses that verify the user's `auth.uid()` against the
  row, through the RLS helpers. No policy reads an `auth.jwt()` claim (K5).
- **Bypassing:** Only the service-role key can bypass RLS. The server holds it for privileged paths
  such as the upload pipeline's promote; no Edge Function holds it today (`supabase/functions/` is
  gone, #340 (h)).

### Function `EXECUTE` grants (deny by default)

Every schema in `supabase/config.toml` `[api].schemas` is an RPC surface: PostgREST serves any
function a role may execute at `/rpc/<name>`. Postgres grants `EXECUTE` to `PUBLIC` on every new
function, and Supabase additionally grants every `postgres`-created function in `public` to `anon`
and `authenticated`, so an ungranted `SECURITY DEFINER` is a door anybody can open, signed out
included.

- **Deny by default, in every schema (Decision #477).** The first region of
  `00002510_permissions_function_grants.sql` runs after every function exists, on every reset. It
  loops over every routine the migration role (`postgres`) owns, in every schema, skips extension
  members (`pg_depend` deptype `e`, owned by `supabase_admin`), revokes `EXECUTE` from `PUBLIC`,
  `anon` and `authenticated`, and grants `service_role`. No schema list exists to go stale. A
  client role then reaches a function only where it is **granted by name**, below that region, with
  its reason beside it. A grant written beside its function in a category-1 file runs before the
  region and is reset by it, so it must be restated in `00002510`.
- **What gets a grant.** `authenticated`: a door the app calls with the user's JWT, which resolves
  the caller from `auth.uid()` and checks its own authority. `anon`: a guest read the public site
  needs (e.g. `projects.get_cohort_offer`). Both client roles: a predicate an RLS policy, a view or
  a column default calls, because that expression runs as the invoking role
  (`projects.has_project_access`, `org.is_active_team_member`, …). Nothing else: an internal helper,
  a primitive that trusts its arguments (`projects.fn_assign_ticket_core`,
  `public.provision_user_profile`, the ledger primitives), a reader that answers for any user id
  (`search.is_admin(uuid)`, `integrations.fn_has_capability`) or a trigger function gets no client
  grant. Its definer callers run it as its owner.
- **A new function is unreachable until granted.** `00002500` revokes `PUBLIC` from the migration
  role's GLOBAL default privileges (`ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON
  FUNCTIONS FROM PUBLIC`, no `IN SCHEMA`: a per-schema default can only add to the global one), and
  takes Supabase's own `anon` / `authenticated` default off `public`. A function created after the
  chain, by a later migration or by hand, starts with no client grant in any schema. That includes a
  probe's `pg_temp` helper: a probe that calls one as `anon` or `authenticated` restores `PUBLIC` for
  it with `ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC` inside
  its own rolled-back transaction.
- **Pinned `search_path`.** A `SECURITY DEFINER` sets `search_path` (`''` or an explicit list of the
  schemas it reads), so a caller's `search_path` cannot redirect an unqualified name. Every definer
  in every exposed schema does; `security.is_admin()`, the last exception, was pinned and taken off
  `PUBLIC` on 2026-10-30 (IW-M8).
- **An INVOKER calling a revoked function fails.** Its body, and an INVOKER trigger's, runs as the
  invoking role, so a call it makes to a revoked function raises `permission denied` for that role.
  Make the caller a definer rather than granting the callee (see `security.fn_slug_guard`), unless
  the callee is pure or answers only about `auth.uid()`: the INVOKER catalogue doors keep their
  policies as the gate and grant their shape validators (Decision #477 (a), the owner's ruling).
- **Verified by** `supabase/probes/function_grants.sql`, over every app schema (`config.toml`'s
  exposed schemas, passed by `deno task test:probes` as `api_schemas`, plus every schema holding a
  migration-owned function): (a) `PUBLIC` executes no app function; (b) `anon` executes exactly an
  allowlist kept in the probe, one reason per line; (c) every definer pins its `search_path`; (d) a
  definer that takes a person's id and is executable by `authenticated` is on a reviewed list that
  says why it is safe (or which readiness row tracks it); (e) every function an RLS policy, a
  column default, a `CHECK`, a view or an INVOKER body runs is executable by every client role that
  reaches it; (f) no default privilege hands `EXECUTE` to a client role. It also creates a function
  in every app schema and proves no client role can run it, and checks the self-claim rule of
  `projects.claim_ticket` and the `search.is_admin` / `integrations` refusals at runtime.

### Runtime & API Security

Deno 2.x provides a hardened environment that we strictly configure through permission manifests.

- **Sandboxing:** Our `deno.json` and task runners explicitly define permissions. We never use
  `--allow-all` in production (Decision #512 (f), ruled 2026-12-11). The production artefact, `deno
  task serve` and the image's CMD alike, runs `deploy/server.ts` with exactly `--allow-net
  --allow-env --allow-read=<the app> --unstable-kv --unstable-worker-options` (the image scopes
  read to `/app,/deno-dir`, the app and Deno's cache). Net and env stay open: the link scanner and
  the S3-compatible endpoints cannot be a closed list (providers spec §2.2), and `env.ts` and the
  npm clients read many names. There is no `run`, `ffi`, `write` or `sys`: the image smoke
  needed none, and Deno KV's default store needs no grant. A Worker inherits its parent's
  read, so the media decoder reads only the app and the cache (under Node it is a child process
  with a narrower read of its own, §The Public Profile). `scripts/deploy-image.test.ts` holds
  the task and the CMD equal; a new permission changes both, with its reason here. `deno task
  share` keeps `-A`: it runs on a developer's machine, never a hosted target.
- **Runtime-neutral code (Decision #756):** runtime code under `packages/` and `apps/web/` calls
  Web-standard APIs first (`fetch`, `URL`, `crypto.subtle`, streams) and `node:` built-ins second
  (`node:fs`, `node:path`, `node:process`, `node:dns/promises`, `node:tls`), which Deno 2 runs
  unchanged and Node.js LTS runs natively. It never names the `Deno` global. The link scanner's
  pinned socket (`services/files/link-fetch.ts`, shared by the S3 adapter through `pinnedRequest`
  and `resolveAddresses`) is the security-sensitive case. It resolves A and AAAA through
  `node:dns`'s resolver, with the system resolver's bounds on a name no server answers: one try at
  each server inside the scan's deadline, and 15 s at each server for an S3 endpoint. The guard
  refuses the hop if any answer is forbidden. It then opens `node:tls` to the checked address, with
  the URL's host as SNI (none for an IP literal) and as the certificate identity
  (`pinnedTlsOptions`), under one deadline that destroys the socket.
  `link-fetch.test.ts` pins each of these. `packages/backend/core/runtime-neutral.contract.test.ts`
  fails when a non-test file names `Deno` (comments and string text stripped). Its allowlist holds
  only the files another work order moves: `env.ts`, the one env reader (RT11),
  `client-key.ts` (OPS8), the Deno KV adapter (`shared-store-deno-kv.ts`, RT11) and the test
  shim's runner (`packages/testing/core/runner.ts`, RT11). Each of
  those orders deletes its own line, and the test fails on a line whose file no longer names `Deno`.
  Test files and test support are exempt: they register through `@projective/testing` (RT3, #758;
  §Testing Protocols).
- **Input Validation:** Every API route handler uses Zod schemas from `@projective/types` to parse
  and validate request bodies before calling any Service. This prevents SQL injection and malformed
  data from reaching the logic layer. Every free-text field of a public write (contact, newsletter,
  help feedback, feedback ideas) also refines with `isStorableText`
  (`@projective/types/content/text`): a NUL, another C0 control or an unpaired UTF-16 surrogate is a
  422 field error, never a 503 from Postgres (`22P05`) or PostgREST (`PGRST102`); a service that
  still meets either code answers 422 (`isUnstorableInputError`, `packages/backend/core/text.ts`) —
  Decision #296 (A).
- **Per-IP rate-limit keys:** one helper, `apps/web/utils/client-key.ts` `clientKey(remoteAddr,
  headers)`. The key is the socket's peer. Under the Vite dev server Fresh passes no connection info
  (its placeholder `localhost:1234` for every caller), so the serve-only
  `projective:dev-client-address` plugin overwrites `x-projective-dev-remote` with the TCP peer and
  the helper reads it only for that placeholder — never in production, where `deno serve` passes the
  real peer. **No forwarded header is trusted:** behind a reverse proxy every caller is the proxy
  and a per-IP limit becomes one bucket per proxy, so such a deployment must wire the proxy's own
  client-address header into this one function (Decision #296 (F)).
- **Auth rate limits (IW-H3):** every `POST /api/auth/*` (login, join, verify, confirm, resend,
  forgot-password, reset, sso, refresh, logout) is counted by
  `packages/backend/services/auth/auth-throttle.ts` before it reaches GoTrue, on the sliding-window
  limiter in `packages/backend/core/rate-limit.ts` (`takeAll` counts a request against every bucket
  or none). Two buckets per action: per client address (`clientKey`) and per identifier (the email,
  username or SSO domain, lowercased). Credential guesses (login, verify, reset) count every attempt
  per address but only **failed** attempts per identifier (10 in 15 minutes), so a correct sign-in
  is never slowed by its own history; mail senders (join, resend, forgot-password) count every
  attempt per identifier, so one address cannot be mail-bombed; refresh, logout, sso and confirm
  count per address only (a confirmation link's `token_hash` hides its account). A refusal is a
  uniform `429` with `Retry-After` and the same copy whether or not the account exists; a throttled
  sign-out still clears the cookies (it skips only the GoTrue revocation), and a throttled confirm
  returns to `/verify/confirm` with the token unspent. The `/api/auth/*` middleware also forwards
  the same client address to GoTrue as `X-Forwarded-For` (`runWithClientAddress` in
  `core/supabase.ts`, read by the anon and OAuth clients), so GoTrue's own per-IP limits count the
  client, not this server. Per process, like every limiter here.
- **Cross-site write guard (IW-M2):** `routes/api/_middleware.ts` runs `apps/web/utils/csrf.ts`
  `refuseCrossSiteWrite` on every `/api/*` POST, PUT, PATCH and DELETE before a handler reads the
  body. The `Origin` must be the request's own origin or `APP_URL`'s (a browser that sends no
  `Origin`, or the opaque `Origin: null` it sends for a form posted from a `no-referrer` page, must
  send `Sec-Fetch-Site: same-origin`, which an opaque initiator never gets; Decision #445), else
  `403`; a body must be declared `application/json`, else `415` (a bodiless write passes). That is
  what stops login CSRF: another site can post a form or a `text/plain` body without a preflight,
  but not JSON, and it cannot forge `Origin`. Exempt: webhooks (`/api/…/webhooks/…`) and scheduler
  endpoints (`/api/…/cron/…`), which are server-to-server and authenticate with a signature or a
  bearer secret; `/api/contact`, `/api/help/feedback` and `/api/auth/confirm` additionally accept
  their plain HTML form bodies, still same-origin only. A `pj_csrf` double-submit cookie is unnecessary
  under this check, so none is set (its unused key left the catalogue with LG1).
- **Page form posts are origin-checked too (PRD-C12, Decision #475):** the global
  `routes/_middleware.ts` runs `csrf.ts` `refuseCrossSitePageWrite` first, before it resolves the
  viewer, on every POST, PUT, PATCH and DELETE to a route outside `/api`: the same `Origin` /
  `Sec-Fetch-Site` rule, else a plain-text `403`; a body must be a form
  (`application/x-www-form-urlencoded`, `multipart/form-data`) or JSON, else `415`. So a page that
  grows a write handler is covered by construction, with nothing to register — today that is
  `/rsvp/:token`, a capability URL a form on another site could otherwise press. There is no
  exemption: the webhook and scheduler doors exist only on `/api`. Which guard a write meets is
  decided by the route Fresh matched (`ctx.route`), not the path: the page guard stands aside only
  when the path **and** the matched route are under `/api/`, exactly when the `/api` guard runs, so
  an `/api/…` URL that falls through to a page pattern (`/:handle/:tab`) is still guarded.
  `apps/web/utils/page-write-routes.test.ts` lists every page route that answers a write and pins
  that the guard covers it.
- **Content Security Policy (CSP):** every response gets one policy, built by the pure
  `apps/web/utils/csp.ts` and set by the global `routes/_middleware.ts` (only when the response has
  none of its own). Third-party origins are exactly the ones a page talks to: **Stripe** —
  `script-src` `js.stripe.com` + `*.js.stripe.com` (the versioned `dahlia` Stripe.js, loaded on demand
  by `features/payments/core/stripe-js.ts`, never in every page's head), `frame-src` the same plus
  `hooks.stripe.com` (the Payment Element and 3-D Secure challenges), `connect-src api.stripe.com`;
  **Google Identity Services** (One Tap on `/login` and `/join`, Decision #665) — only the
  `accounts.google.com/gsi/` paths Google lists: `script-src …/gsi/client`, `style-src
  …/gsi/style`, and `frame-src` / `connect-src …/gsi/` (the prompt's frames and the FedCM fetches),
  so no other `accounts.google.com` page can be scripted, framed or fetched;
  **Supabase** — the public storage origin (`SUPABASE_PUBLIC_URL`, else `SUPABASE_URL`) on
  `img-src`/`media-src`/`connect-src`, which is `http://127.0.0.1:54321` locally; the no-cookie
  YouTube frame; and the **provider frames** of the file preview's second rung (Decision #401):
  `frame-src` `drive.google.com`, `docs.google.com`, `player.vimeo.com`, `www.loom.com` and
  `www.figma.com`, exactly `EMBED_FRAME_ORIGINS` in `@projective/types/files` (`embed.ts`), which is
  also the only list `embedFor` builds a frame for, in every profile because `FilePreview` draws on
  app pages (`/messages`, `/projects`) as well as `/files`. Each frame is rebuilt from a matched id,
  sandboxed without top navigation, and never opened on a link whose scan is suspicious or blocked;
  no other host is framed, because a frame reports its reader's IP to a host the sender chose.
  `object-src 'none'`, `frame-ancestors 'none'`, `base-uri`/`form-action 'self'`, and
  `upgrade-insecure-requests` outside development. The policy is built on the FIRST request, not at
  import — the Supabase origin comes from `.env`, which is loaded after the module graph (built at
  import it silently blocked every local storage image). **`'unsafe-inline'` remains on `script-src`
  and `style-src`** (Fresh 2's inline bootstrap and the theme pre-paint carry no nonce; the design
  system writes custom properties through `style`); a nonce-based policy is a separate change
  (§8 Decision #126). There is **no `'unsafe-eval'`**: the client entry's first import
  (`utils/zod-jitless.ts`) puts Zod 4 in `jitless` mode, because its `new Function` eval probe — run
  as the first `z.object` is built — otherwise reported a `securitypolicyviolation` on every hydrated
  page. The header is cached per **profile** (`cspHeaderFor(profile)`): `app` is the
  policy above, set by the middleware; **`inspector`** has its own **`viewer`** base (Decision #563,
  F26): no Stripe, Turnstile or Google Identity Services in `script-src`, `style-src`,
  `connect-src` or `frame-src`, and `frame-src`
  holding only the preview ladder's provider origins (`EMBED_FRAME_ORIGINS`, Decision #401: Drive,
  Docs, YouTube no-cookie, Vimeo, Loom, Figma), plus `'wasm-unsafe-eval'` in `script-src`
  (WebAssembly compilation only — pdf.js image decoders, Draco / Basis / meshopt — never JS `eval`)
  and `blob:` in `connect-src` (a GLB's embedded textures). Only the `/inspect/[fileSlug]` page and
  the `/files/*` hub (Decision #396: its previews and thumbnails draw 3D models) send it, on their
  own responses, which the middleware then leaves alone. Neither page mounts a payment or bot-check
  island. Its wasm and `blob:` are the one sanctioned LOOSENING of the platform policy — every other
  route may only tighten — flagged against #126 in Decision #161(D). `x-frame-options: DENY`, `object-src 'none'` and
  `frame-ancestors 'none'` still hold there, which is why a PDF is drawn on a canvas, never framed.
  The second sanctioned loosening is **`framed`** (Decision #217 (j)): the platform policy with
  `frame-ancestors 'self'` and nothing else changed. It is sent only by the catalogue's buyer
  simulation, `/catalogue/[id]/simulate`, on every one of its answers (the 404 too), because the item
  workspace's Preview tab frames that page. The middleware pairs it with `x-frame-options:
  SAMEORIGIN` (`frameOptionsFor`), and only when the response's policy is EXACTLY the `framed`
  header. Every other response, a route-written `frame-ancestors 'self'` included, still gets
  `DENY`, so a route cannot earn framing by writing a header of its own. Inside the frame, a link
  that leaves the simulation opens in a new tab (`PreviewFrameBridge`). Every other page still
  refuses to be framed.
  The streaming proxy's non-inline-safe responses carry their own `default-src 'none'; sandbox`.
- **Secrets Management:** The app reads its keys (Stripe, storage connectors, providers) from its
  own environment: `.env.local` first, then `.env`, per §Environment Variable Contract. No Edge
  Function holds them (FA (d); #335 (k)). **Supabase Vault** holds only what the `pg_cron` /
  `pg_net` jobs need: `CRON_APP_URL` and each http job's bearer (`secret_name`, §Scheduled jobs).
  Nothing is hardcoded in the repository.

### Cryptography & WASM Integrity

For high-sensitivity operations, we utilize the `@projective/wasm` package for client-side
cryptographic tasks.

- **SubtleCrypto Wrappers:** We provide a standard interface for AES-GCM encryption for private chat
  messages and sensitive attachments.
- **WASM Isolation:** Rust-compiled WASM modules provide a predictable, memory-safe execution
  environment for handling file decryption and sensitive hashing, minimizing the risk of
  memory-unsafe operations in the browser.

### Audit & Compliance

- **Logging:** All mutations (INSERT, UPDATE, DELETE) are captured via PostgreSQL Audit Triggers to
  a non-deletable audit log.
- **Edge Monitoring:** Webhooks and Edge Functions log their execution status and integrity checks
  to a centralized monitoring service.
- **Legal acceptance (Decisions #446, #534):** `org.legal_acceptances` is append-only contract
  evidence, read-own, with no IP address or user agent. Sign-up records the Terms, the Acceptable Use
  Policy and the Privacy Policy at versions the server stamps (`currentLegalVersions()`) and the
  database re-checks. A first paid claim records the IP Transfer Deed, and a first funding the Escrow
  Terms, once per version: every client claim and funding door ends with
  `org.fn_require_legal_acceptance`, which answers `PN409` `legal_acceptance_required` with
  `{document, version}` until the caller accepts. The services map it to a 409, the shared
  `CommitAcceptanceDialog` names that version beside an unticked box, and the retry carries it as
  `legalAcceptance` (`LegalCommitStampSchema`). The database records only the version in effect, inside
  the commit it guards. Checkout and card settlement call the internal doors and are never asked.

### Authentication & Identity

Projective utilizes Supabase Auth as the primary identity provider, deeply integrated with
PostgreSQL RLS.

- **MVP Authentication:** The initial release strictly supports **Google OAuth** and standard
  Email/Password authentication. The password sign-in takes ONE identifier field that accepts an
  email **or** a `@handle` username: the thin route validates the shape (`LoginSchema.identifier`,
  the same `isIdentifier` predicate the form's instant check runs), and the fat
  `AuthBackendService.authenticate` tells the two apart and resolves a username to the account's
  email with a service-role read of `org.users_public` + the GoTrue identity before the password
  grant — the caller has no session yet, so an RLS-scoped read would show them nothing. An unknown
  username answers the SAME generic refusal as a wrong password (the form must not be a
  handle-enumeration oracle), and the `requiresVerification` branch returns the resolved `email` so
  a username sign-in can still reach `/verify`.
- **Email-confirmation poll (Decision #185):** `/verify` polls `GET /api/auth/verification-status`,
  which takes **no email**. `POST /api/auth/join` (and a password sign-in GoTrue refuses only for an
  unconfirmed email) sets `pj_pending_verification`: an HttpOnly, `SameSite=Strict`,
  `Path=/api/auth`, one-hour cookie holding `v1.<userId>.<exp>.<HMAC-SHA256>`
  (`packages/backend/core/pending-verification.ts`; key derived from `SUPABASE_SERVICE_ROLE_KEY`
  under a fixed label). The poll answers only for that user id, from GoTrue's `email_confirmed_at`
  (`auth.admin.getUserById`). No cookie, a forged, foreign or expired one, and a still-pending
  account all receive the identical `{ verified: false }`, and every poll is rate-limited (30 a
  minute per pending account, else per client address; 429). The poll never signs anyone in: a
  confirmed answer carries `signedIn` (whether the request holds a session), so the page continues
  in, or shows "Email confirmed — sign in" when the link was opened on another device. Resend and
  forgot-password were already uniform.
- **Email-confirmation link (Decision #445):** the one-time `token_hash` is spent only by a person's
  press, never by a GET, because mail scanners open every link before the recipient does. The email
  links to `/verify/confirm?token_hash=…&type=email`, a server-rendered page
  (`features/auth/routes/confirm-handler.ts`) that shape-checks the token and renders one Confirm
  button. It reads no account, so it reveals nothing about whose link it is (#185), and every answer
  is `noindex`, `no-store` and `no-referrer`. The button is a plain form (`ConfirmEmailForm`)
  posting to `POST /api/auth/confirm`: the `/api` write guard (a form body allowed, same-origin
  only), Zod `ConfirmLinkSchema`, the per-client `confirm` throttle (30 per 10 minutes; a throttled
  press returns to the page with `notice=throttled`, token unspent), then `confirmEmailLink` →
  `verifyOtp`. Success mints the session cookies on the pressing device and lands on `/home`; a
  malformed, expired or spent token lands on `/login?notice=confirm_failed`. Nothing submits the
  form for the person: a scanner that runs scripts must still not spend the token, and the hydrated
  island only refuses a second submit, which would abort the first response and drop its cookies.
  `GET /api/auth/confirm` (the link in emails sent before this change) spends nothing: it `303`s to
  the page with the same query.
- **Environment:** an unset `DENO_ENV` is production, so stub auth, dev overrides and relaxed
  cookies need `DENO_ENV=development` by name (K10, IW-M1; §Environment Variable Contract).
- **One password rule, enforced by GoTrue too (Decision #449).** `PasswordSchema`
  (`@projective/types/auth`, `password.ts`): at least 8 characters, at most 72 UTF-8 bytes (GoTrue's
  bcrypt cap, so an accented letter or an emoji counts double or more), and at least one lower-case
  letter, one capital and one digit, ASCII as GoTrue tests them. `/join`, the reset and the Settings
  change validate with it, and the islands' instant check reads its `passwordIssue`. Sign-in never
  applies it: a password set before the rule still signs in, and GoTrue's `weak_password` note on
  that response is ignored. `supabase/config.toml` drives only the local GoTrue, and
  `packages/types/auth/gotrue-config.contract.test.ts` fails `test:unit` when it drifts. A hosted
  project holds the same values in its dashboard, set by hand (or by the Management API's
  `PATCH /v1/projects/{ref}/config/auth`, field names in brackets):
  - **Password strength:** minimum length 8, required characters "lowercase, uppercase letters and
    digits" (Authentication → Providers → Email; `password_min_length`,
    `password_required_characters` =
    `abcdefghijklmnopqrstuvwxyz:ABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789`).
  - **Secure password change on** (the same page;
    `security_update_password_require_reauthentication`). A change from a session over 24 hours
    old then needs the code GoTrue mails from `/reauthenticate`. No app flow meets it: every change
    is a recovery-code reset (Settings mails the reset, ID-38), and the recovery verify mints a
    fresh session.
  - **Google's "Skip nonce checks" off** (Providers → Google; `external_google_skip_nonce_check`).
    GoTrue reads it only in the ID-token grant (`signInWithIdToken`), which Google One Tap uses
    and which passes a server-held nonce on every exchange (Decision #665); the PKCE redirect
    (`signInWithOAuth` → `exchangeCodeForSession`) never meets it. Turning it on would let a leaked
    One Tap token be exchanged from any browser.
  - **Manual identity linking stays on** (`security_manual_linking_enabled`), reviewed and kept:
    Settings → Account → Connected accounts links and unlinks providers with `linkIdentity` /
    `unlinkIdentity` (ID-39). A link needs a signed-in session and the provider's own consent, and
    the email identity is never unlinked from there.
- **Bot protection: Cloudflare Turnstile on every anonymous auth write (Decision #447).** GoTrue's
  own CAPTCHA (`config.toml` `[auth.captcha]`, `turnstile`, secret
  `env(SUPABASE_AUTH_CAPTCHA_SECRET)`) refuses a token-less signup, password grant, recover, resend,
  otp, magiclink or sso call, including a direct `/auth/v1/*` call with the public anon key. It
  does not apply to the ID-token grant (the local stack refuses a CAPTCHA-less password grant but
  passes a CAPTCHA-less ID-token grant on to token validation): Google One Tap's exchange carries
  no Turnstile token, because a Google-signed token for this client is the proof a person
  signed in, as on the PKCE redirect, and the app's `one_tap` throttle bounds it (Decision #665).
  `AuthBackendService` forwards the widget's token as `options.captchaToken` on
  `signInWithPassword`, `resetPasswordForEmail` and a person's `resend`, and answers GoTrue's
  `captcha_failed` with one retryable `CAPTCHA_REFUSAL` (400). That refusal is decided before any
  account lookup, so recovery and resend stay anti-enumeration. GoTrue skips the check for admin
  credentials, and `/join` creates its account with `auth.admin.createUser`, so
  `POST /api/auth/join` verifies the token itself (`refuseIfCaptchaFails` →
  `packages/backend/core/turnstile.ts`: siteverify, the `APP_URL` hostname, action `join`, 300 s;
  400 on a bad token, 503 when Cloudflare is unreachable or no secret outside development) before
  provisioning, and the confirmation that follows goes through the service client, because the
  token is single-use. The widget (`CaptchaField` in the `@projective/ui` `Captcha` frame,
  `interaction-only`) gets its site key from the page handler or, in the sign-in dialog, from
  `GET /api/auth/captcha`, and resets after every submit. Cloudflare's test keys count only under
  `DENO_ENV=development`; locally GoTrue runs with the always-pass test secret, and the `pj.dev.captcha`
  axis swaps in the always-fail or forced-challenge pair. A hosted project needs its own widget,
  `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` in the app's secrets, and the secret under
  Authentication → Bot and Abuse Protection. `features/auth/core/captcha.contract.test.ts` fails
  `test:unit` while the CAPTCHA is on and a gated call drops the token.
- **Hosted auth runbook, once per hosted environment (SAC6, Decision #465).** A hosted project never
  reads `config.toml`, so each setting above is set in the project and then proved by
  `deno task auth:parity` (`scripts/auth-parity.ts`). The check sends one read-only
  `GET /v1/projects/{ref}/config/auth` to the Management API with `SUPABASE_ACCESS_TOKEN` for
  `SUPABASE_PROJECT_REF`, or `--project-ref <ref>` for another environment (§Environment Variable
  Contract). It prints `key · local · hosted · ok`, exits 1 naming each drifting key and the field to
  set, and shows a secret only as set or unset. Run it first to see what is off. A step is done when
  its rows read `ok`, and the environment is done when the whole table does (exit 0). Paste that table
  (it holds no secret and no token) into the rows' evidence with the environment and the date.
  `supabase config diff` previews the whole file; `auth:parity` is the gate, because it pins exactly
  these keys and never prints a secret. Needs a hosted project (PRD-G8).
  - **Apply path: `supabase config push`.** The installed CLI (2.120.0) has it, and the read-only
    `supabase config diff`. It pushes every property `config.toml` declares, not only auth, and
    resolves each `env()` on the pushing machine. From a development checkout three things are
    wrong: `site_url` and the redirect globs are localhost; `[auth.email.smtp]` is declared off (push
    only with `SUPABASE_AUTH_EMAIL_SMTP_ENABLED=true`, per the auth-email sender bullet below); and
    `.env.local`'s `SUPABASE_AUTH_CAPTCHA_SECRET` and `GOOGLE_CLIENT_*` are development values. So:
    (1) commit a `[remotes.<env>]` block with `project_id = "<ref>"` and that environment's
    `[remotes.<env>.auth]` `site_url` (the app's public origin) and `additional_redirect_urls`;
    (2) export the environment's own `SUPABASE_AUTH_CAPTCHA_SECRET`, `GOOGLE_CLIENT_ID` and
    `GOOGLE_CLIENT_SECRET` (and the SMTP pair) in the shell, which beats the dotenv files;
    (3) run `supabase config diff --project-ref <ref>` and read it: `site_url` must show the
    environment's origin, never localhost, and if the remote block did not apply, stop and use the
    dashboard path; (4) `supabase config push --project-ref <ref>`, which asks before each resource;
    (5) `deno task auth:parity`. A branch deployed by the Supabase GitHub integration resolves `env()`
    from that branch's own secrets instead (`supabase secrets set --env-file …`), so set those first.
    **Dashboard path:** the page named in each step. Supabase renames these pages; the API field is
    authoritative.
  - **C13, password policy:** minimum length 8; required characters "lowercase, uppercase letters
    and digits" (Authentication → Providers → Email; `password_min_length` 8,
    `password_required_characters` as in the password-rule bullet above). Rows
    `auth.minimum_password_length`, `auth.password_requirements`.
  - **C16, password change and linking:** "Secure password change" on (the same page;
    `security_update_password_require_reauthentication` true) and manual linking on, as reviewed
    (`security_manual_linking_enabled` true). Rows `auth.email.secure_password_change`,
    `auth.enable_manual_linking`.
  - **C14, Google:** Providers → Google on, with this environment's own OAuth client (its authorised
    redirect URI is the project's `https://<ref>.supabase.co/auth/v1/callback`), and "Skip nonce
    checks" off (`external_google_enabled` true, `external_google_skip_nonce_check` false). The app's
    origin goes in URL Configuration's redirect URLs, because the callback is built from the
    request's origin (`routes/api/auth/oauth/google.ts`). Rows `auth.external.google.*`. Then one
    real Google sign-in on the environment's own origin (`/login` → Continue with Google → signed in
    on `/home`), recorded in PRD-C14 with the date and the environment.
  - **C15, Turnstile:** in Cloudflare, a Turnstile widget for this environment whose hostnames are
    the app's (the `APP_URL` host, which `/join`'s check also requires). Its site key goes in the
    app's `TURNSTILE_SITE_KEY`. Its secret goes in the app's `TURNSTILE_SECRET_KEY` (`/join`'s own
    siteverify) and in GoTrue: Authentication → Bot and Abuse Protection, CAPTCHA on, provider
    Turnstile, the same secret (`security_captcha_enabled`, `security_captcha_provider`,
    `security_captcha_secret`). Never a test key: the app ignores one outside development, and the
    check reports one in GoTrue as `set: a Cloudflare test secret`. Rows `auth.captcha.*`. Then
    prove that GoTrue itself refuses a failing token, with the public anon key and no real account:

    ```bash
    curl -s -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" -H "apikey: $SUPABASE_ANON_KEY" -H "Content-Type: application/json" -d '{"email":"nobody@example.invalid","password":"x","gotrue_meta_security":{"captcha_token":"invalid"}}'
    ```

    It must answer 400 with `"error_code":"captcha_failed"`; a credentials error instead means the
    CAPTCHA is off. Record the date and the environment in PRD-C15.
  - **TOTP on, five factors (MFA1, Decision #612):** Authentication → Multi-Factor → Authenticator
    app: enrolment and verification on (`mfa_totp_enroll_enabled`, `mfa_totp_verify_enabled` true),
    and at most 5 factors per user (`mfa_max_enrolled_factors`). Phone and WebAuthn stay off. Rows
    `auth.mfa.*`. TOTP is free on every plan.
- **Enterprise SSO is SAML-first and flag-hidden.** The SSO entry (`SsoPanel` on `/login` and in
  the sign-in prompt, and `POST /api/auth/sso`) exists only while `AUTH_SSO_ENABLED` is on, and it
  is off: no identity provider can answer a domain yet (IDENTITY SSO1). The ruled roadmap is verified
  domains → SAML through GoTrue → JIT seats, on the Enterprise plan only. **Not built yet:** that
  roadmap (Decision #336 (f), ruling S7; IDENTITY X1). Whoever builds it must also forward a Turnstile
  token on `signInWithSSO`, because GoTrue's `/sso` is CAPTCHA-gated (Decision #447 flag (b)).
- **Extensibility:** The architecture must be built to support a unified integration model later. As
  traction builds, the platform will expand to include Microsoft (Azure AD), GitHub, and Apple SSO.
- **Database Sync:** A Supabase trigger automatically creates a corresponding public `users` profile
  record whenever a new identity is registered in the `auth.users` schema.
- **Transactional emails:** GoTrue sends branded emails from `supabase/templates/` (wired in
  `config.toml` `[auth.email.template.*]` and `[auth.email.notification.*]`; the full set is the next
  bullet). The **confirmation** and **recovery** templates each
  surface the **6-digit OTP** (`{{ .Token }}`, `otp_length = 6`) _and_ a link, matching the
  `/verify` and `/forgot-password` "type the code or click the link" flows. Every URL hangs off
  `{{ .RedirectTo }}`, which `AuthBackendService` sets to the bare `APP_URL` origin (GoTrue
  substitutes `site_url`, also a bare origin, when it refuses one): the confirmation button opens
  `/verify/confirm?token_hash=…&type=email`, where the person's press of Confirm spends the token
  (Decision #445), and the recovery button opens `/forgot-password?step=reset` on the code step. No
  link carries the address (Decision #448): the code step asks for it when the page didn't send the
  code itself, and the route 303s away any `?email=`. Design follows the design-system palette for
  seed `#288690` resolved to literal hex (no card: one column on the `--bg` tone, the code on a
  `--surface-2` tint, `--primary` / `--on-primary` button, semibold headings, `tabular-nums` code),
  responsive, dark-mode-aware (`prefers-color-scheme`), inline CSS + table layout. GoTrue renders
  through Go's `html/template`, which strips every HTML comment, so the templates' Outlook
  conditional-comment VML buttons never ship; Outlook gets the table button. The one image is
  the self-contained app-icon mark, `apps/web/static/email/logo-mark.png` (rendered from
  `static/logo.svg`), with an empty `alt` because the live-text wordmark follows it. Locally GoTrue
  fetches the bind-mounted templates from Kong's `:8088` server; a `kong reload` drops that server and GoTrue
  silently falls back to its default email (fix: `docker restart supabase_kong_<project_id>`).
  Mail lands in Mailpit (`http://127.0.0.1:54324`).
- **Every email GoTrue can send has a template, and its sender is the production provider**
  (Decision #448; inventory and reasons in `apps/web/features/auth/core/gotrue-mail.test.ts`).

  | Type                                    | Reached by                                                                    | Built on                              |
  | :-------------------------------------- | :---------------------------------------------------------------------------- | :------------------------------------ |
  | `confirmation` · `recovery`             | sign-up, `/verify` Resend, `/forgot-password`, Settings → Password            | `{{ .RedirectTo }}`, code + link      |
  | `reauthentication`                      | GoTrue's `/reauthenticate` only; the app's resets mint a fresh session        | `{{ .SiteURL }}`, code only           |
  | `magic_link` · `email_change`           | GoTrue's public API only (`/otp`, `PUT /user`); GoTrue cannot switch them off | `{{ .SiteURL }}`, **no link or code** |
  | `password_changed` notification         | every recovery reset                                                          | `{{ .SiteURL }}`                      |
  | `identity_linked` · `identity_unlinked` | Settings → Connected accounts                                                 | `{{ .SiteURL }}`                      |
  | `mfa_factor_enrolled` · `_unenrolled`   | Settings → Two-step verification (add, remove; MFA1)                          | `{{ .SiteURL }}`                      |

  Not wired, so GoTrue keeps its default: `invite` (service role only, no caller), `email_changed`
  (follows a change `email_change.html` never confirms) and `phone_changed` (no SMS). GoTrue passes
  `RedirectTo` only to the link-bearing types, so the rest build their logo and links on
  `{{ .SiteURL }}`, and **`site_url` must be the app's public origin** in every hosted project.
  `magic_link` and `email_change` are notices, not credentials: the app signs in by password or a
  provider and moves the sign-in address only through the admin API (Decision #451, below), so a
  direct API call mails a "nothing has changed" notice rather than a working link. `max_frequency` (30 s) equals the app's Resend cooldown
  (`RESEND_COOLDOWN_S`). Sender: `[auth.email.smtp]` is Resend SMTP (`smtp.resend.com:465`, user
  `resend`, `env(SUPABASE_AUTH_SMTP_PASS)`, `env(SUPABASE_AUTH_SMTP_ADMIN_EMAIL)`, sender name
  `Projective`), declared with `enabled = false` so local mail stays in Mailpit. Hosted, the same
  values go in Dashboard → Authentication → SMTP Settings, plus the subjects and template bodies under
  Email Templates. `supabase config push` sends `enabled = false` as "SMTP off", so push only with
  `SUPABASE_AUTH_EMAIL_SMTP_ENABLED=true` and both secrets in the environment. Runbook: EPI §8.5.
- **Secondary email addresses are verified by token, never by a column write** (Decision #151).
  `org.user_emails.verified_at` unlocks invitations sent to an address (`projects.project_invitations`,
  `org.fn_is_invitee`, `projects.invite_by_email`), so clients have SELECT only on the table and every
  write is a definer: `org.add_user_email` files it unverified; `security.issue_email_verification`
  (service role ONLY — so it never trusts a caller-supplied identity: the function takes an email id
  and mails the row's own address) mints a single-use 24-hour token
  and stores only its SHA-256; `org.confirm_user_email`, called by the signed-in owner holding the
  token, is the one path that stamps `verified_at`; it runs on the owner's press of Confirm
  (`POST /api/user/emails/verify`), never on the link's GET, which only forwards the token to
  `/settings/account` (PRD-C11). An INVOKER guard trigger refuses any client-role
  change to `verified_at` · `email` · `is_primary` · `user_id` even if a policy is ever re-added. The
  sign-in address is still confirmed by GoTrue (`public.handle_email_confirmed`). The link leaves
  through `packages/backend/services/mail/verification-mailer.ts` — see the Environment Variable
  Contract for its no-transport behaviour.
- **The sign-in address moves through GoTrue's admin API, to an address the app's token already
  proved** (Decision #451). `POST /api/user/emails/:id/sign-in` → `EmailsBackendService.makeSignIn`
  (`services/user/sign-in-change.ts`, live ports in `sign-in-change-live.ts`), in this order:
  `org.prepare_sign_in_change` under the caller's token (theirs, confirmed, not already the sign-in,
  not another account's sign-in, account not closing, a password exists, at most 2 moves per rolling 3 days counted from
  `user.sign_in_changed` audit rows); the current password through GoTrue's own anon password grant
  (the Turnstile token passed through, the throwaway session revoked at once, the `reauth`
  auth-throttle bucket per client and per account); then the service role's
  `auth.admin.updateUserById(sub, { email, email_confirm: true })`; then
  `org.record_sign_in_change` under the caller's token, which refuses unless `auth.users.email`
  already IS the address, and writes the one audit row and the required `account.sign_in_changed`
  notice; then `auth.admin.signOut(callerJwt, "others")`; then a notice to the old address
  (`services/mail/sign-in-change-mailer.ts`, masked new address). The service role is safe there
  because the subject is the verified session's, the address is the caller's own confirmed row as
  their own token returned it, and it runs only after the password checked out. `email_confirm`
  because the app's single-use token already proved the inbox; GoTrue's own change flow stays shut
  (`email_change.html` carries no link, Decision #448), and an admin update sends no GoTrue mail. A
  clash with another account's sign-in answers the generic `sign_in_unavailable`, never "taken" (the
  #185 posture): `org.prepare_sign_in_change` checks `auth.users` first, because GoTrue v2.197's
  admin update reports the clash only as an opaque `500 unexpected_failure`, and a failed update
  asks it again to tell a clash that slipped in between from an outage. Revoked sessions stop refreshing at once,
  and their access tokens live out their hour except on the six sensitive actions, whose live-session
  check refuses them within 30 s; this is the sixth step-up action (#336 ruling I3, amended by #451;
  Decision #729).
- **Two-step verification is GoTrue TOTP, opt-in for everyone (Decision #336 ruling I3 (a);
  Decision #612; IDENTITY MFA1).** `[auth.mfa.totp]` enrolment and verification are on and
  `max_enrolled_factors` is 5 (`TWO_STEP_FACTOR_LIMIT`), pinned by `deno task auth:parity`.
  - **Factors.** `MfaBackendService` (`services/auth/mfa.ts` over `mfa-live.ts`) calls GoTrue's
    factor API (`/auth/v1/factors`, `/auth/v1/user`) with plain `fetch` under the person's own access
    token, because supabase-js's MFA methods need a persisted client session. GoTrue therefore
    decides what the session may do: it refuses to remove a verified factor from an `aal1` session,
    which the routes answer `401 { stepUp: true }`. Enrolling first removes an abandoned unverified
    attempt. A verified code returns the `aal2` session GoTrue minted, and `/api/auth/mfa/verify`
    re-issues the cookies from it on the same response. A wrong code counts against the `two_step`
    throttle (every miss per account, IW-H3).
  - **Claims.** `core/access-token.ts` `readSessionAssurance` reads `aal`, `amr` and `session_id` off
    a verified token. The access-token hook edits claims with `jsonb_set`, so it keeps all three
    (proved by `supabase/probes/mfa_reset.sql`). It also stamps `active_context.twoStep`, true when a
    VERIFIED `auth.mfa_factors` row exists. `UserContext` carries `aal` and `twoStep` as chrome; a
    door that needs `aal2` reads the verified token itself (MFA2).
  - **Sign-in (Decision #612 (C)).** A person with a verified factor gives the code after the
    password or after Google, before anything serves them. The `aal1` session GoTrue mints is never
    a session here: `POST /api/auth/login` and `/api/auth/callback` see `twoStep` on a token that is
    not `aal2` (`features/auth/core/two-step-signin.ts` `needsTwoStep`) and HOLD it in
    `pj_two_step_pending` (HttpOnly, `SameSite=Strict`, `Path=/api/auth/mfa`, 10 minutes) instead of
    setting the `sb-*` cookies, answering `twoStep: true` or redirecting to `/login?step=two-step`.
    The factor routes act as the held session (`twoStepActor`); a right code mints the session cookies
    from the `aal2` session GoTrue returns, keeping "Keep me signed in", and drops the hold. Verifying
    a factor makes GoTrue revoke the person's other `aal1` sessions (seen live), so the dashboard
    guard's check for a session that predates enrolment (`owesTwoStep`) is defence in depth.
  - **Step-up UI.** `StepUpDialog` (`features/auth/components/`) takes a factor, runs challenge and
    verify, and resolves its `useStepUp` controller; `runWithStepUp` runs an action, opens the dialog
    on `stepUp` and retries once. With no factor, or on a `two_step_required` answer, it says the
    action needs two-step verification and links to Settings → Account → Two-step verification.
  - **The six sensitive actions (Decision #729; IDENTITY MFA2).** A withdrawal, a payout-account
    change, an ownership transfer, a co-owner grant, an erasure and a sign-in address change need a
    code given within `step_up_window_minutes` (10, `security.platform_params`; an integer 1–60,
    anything else reads as 10), because an `aal2` session can be 30 days old. The route guard
    (`apps/web/utils/sensitive-guard.ts` `requireSensitive`, over `SessionGuardService.check`)
    verifies the token, checks the session is live (§Session Integrity) and reads
    `lastProvedAt(assurance, ["totp"])` against the dial (`core/step-up.ts` `stepUpVerdict`). With no
    factor (no `twoStep`, not `aal2`, no `totp` proof) it answers `two_step_required`, except for an
    erasure and a sign-in change, which admit a factorless caller at `aal1` on a re-check of their
    own (below; the sign-in change's current password, #451). The SQL door asserts the
    same through `security.fn_assert_step_up`, which raises `PT401` (HTTP 401) with
    `step_up_required` · `two_step_required` · `session_revoked`. That is the real gate against a
    token sent straight to PostgREST. Each service's refusal mapper reads it through
    `core/step-up.ts` `stepUpRefusalOf`, so a route answers the same envelope whichever side
    refused: `401 { ok: false, message, reason, stepUp: true }` plus `x-pj-step-up`, which
    `apiFetch` passes through untouched instead of refreshing. A token held at the
    `two_step_pending` role (Decision #736), which PostgREST refuses, is asked for the code without
    asking the database; the code mints an `aal2` session and the retry checks it. The stub backend
    reads the Dev Context Switcher's `aal` axis: `aal1` asks for a code. The payout doors
    (`finance.begin_payout`, `finance.record_payout_account`) ask it themselves too (MFA3).
  - **An erasure without an authenticator (Decision #743, narrowing #729 (B)).** The erasure doors
    call `security.fn_assert_erasure_reauth`: `fn_assert_step_up(true)`, then, for a person with
    no verified factor, an `amr` `password` or `oauth` entry inside `step_up_window_minutes`, else
    `P0001 reauth_required` (403). `POST /api/user/lifecycle` asks `requireSensitiveFactorless`,
    which also reports `factorless` and the VERIFIED token's `subject`. For a factorless erasure the
    body carries `password` (+ `captchaToken`) or `googleCredential`, and
    `services/user/erasure-reauth.ts` `withErasureReauth` reads the account by that subject (its
    sign-in address and Google identity, the admin read). It signs the person in again through
    GoTrue: the password grant, or the ID-token grant with the nonce from `pj_erasure_nonce`
    (`HttpOnly`, `SameSite=Strict`, `Path=/api/user/lifecycle`, minted by
    `GET /api/user/lifecycle/google` through One Tap's nonce rules). A token for another Google
    account (its unverified `sub`) never reaches GoTrue, whose grant would create an identity for
    it. The minted session must be the caller's; the door runs with ITS token and the session is
    revoked whatever the door answered. A refused proof (422, `details.refusal`) counts against
    the `reauth` throttle per account. `org.get_account_lifecycle`'s `erasure_check` (`code` ·
    `password` · `google`) picks what `RemovalDialog` asks: the step-up, a password field with
    the bot check, or Google's own button (`gis-js.ts` `renderButton`). The Dev Context
    Switcher's `erasureCheck` axis previews each.
  - **Recovery (Decision #612 (A)).** A second authenticator is offered while there is only one. A
    person who lost every authenticator proves their password (GoTrue's grant, the sign-in-change
    precedent, its own session revoked) and a six-digit code mailed to the sign-in address
    (`services/mail/two-step-recovery-mailer.ts`). The code is never stored: an HMAC over the
    account, the expiry and the code rides `pj_two_step_recovery` (HttpOnly, `SameSite=Strict`,
    `Path=/api/auth/mfa/recovery`, 10 minutes), keyed by HKDF of `SUPABASE_SERVICE_ROLE_KEY` under its
    own label, the `pj_pending_verification` precedent. Only then does the SERVICE ROLE record the
    request (`security.record_mfa_reset_request`, granted to no client role), so a session calling
    the database directly can open none. An operator lists open requests at `/admin/two-step`
    (`security.list_mfa_reset_requests`) and resets one with `security.record_mfa_reset`. That
    door checks `security.is_admin()`, the open request and the method the account needs (`payout_kyc`
    with a verified personal payout account, otherwise `sign_in_address`). It writes one
    `user.mfa_reset` audit row and a required `account.mfa_reset` notice BEFORE the service removes
    the factors with GoTrue's admin API, so a failed removal leaves the record rather than a silent
    reset; a retry within the hour records nothing again. The 72-hour withdrawal hold that row
    starts (`mfa_reset_hold_hours`, its own dial, live whatever the ⚖️ AML switch says) is
    `finance.fn_safety_hold`'s (MFA3).
  - **A token that has not given the code reads nothing (PRD-C40, Decision #736, closing #612 flag
    (a)).** The sign-in code step guards the app, and the database guards the rest: for a person
    with a verified authenticator, the access-token hook (`security.fn_two_step_hold`) puts the
    role `two_step_pending` in the `role` claim of every token that is not `aal2`. The role holds
    no privilege anywhere (`00000001`; `00002500` lets `authenticator`, and so Storage, become
    it), so a token minted straight from GoTrue with the password alone is refused by PostgREST
    and Storage (`42501`), and Realtime, which accepts its subscription, sends it no row: its
    per-change filter (`realtime.apply_rls`) answers an insert or update with `Error 401` and a
    delete with no column. The code upgrades the session to `aal2`, whose tokens carry
    `authenticated` again. No policy reads a JWT claim.
    The hook applies the hold on its error path too: a chrome claim may fail open, the code step
    may not (`supabase/probes/two_step_token_role.sql`).
- **Age guardrails are enforced in Postgres (Decision #190).** PRODUCT_SPEC §Age guardrails holds on
  every path, not only `/join`: `public.provision_user_profile` runs `org.fn_check_dob` before any
  write, so an under-13 date of birth is refused (`PM422`) whether it arrives through
  `POST /api/auth/join`, a direct GoTrue sign-up (`handle_new_user` aborts the sign-up) or
  `public.complete_onboarding`, and `trg_users_public_dob_guard` + `users_public_dob_check` keep
  every later `dob` plausible. The 13–17 **restriction is derived, never stored**:
  `org.fn_is_minor(uid)` reads `dob` at every call, so it lifts on the 18th birthday with nothing to
  run. One gate, `org.fn_assert_adult`, raises `PM403` in every buy/sell door — become-partner,
  apply, accept (the applicant), ticket assignment, listing publish (a trigger on
  `catalogue.listings`), wallet and on-account orders, card payments, `fund_*` and payouts, and no
  personal wallet row is created for such an account on any path (`trg_wallets_owner_adult`,
  PRD-C37, Decision #736). The
  access-token hook stamps `active_context.isRestricted` (`UserContext.restricted`, chrome only).
  The API routes mirror the gate with `refuseIfRestricted` (`apps/web/utils/age-gate.ts`) and the
  services map `PM403` through `packages/backend/core/age-gate.ts`, so both answer the same 403
  (`RESTRICTED_REFUSAL`, reason `age_restricted`). The `/join` body is the
  `@projective/types/auth` `JoinSchema`, which refuses an under-13 or implausible `dob` with the
  form's own copy; a client-sent `restricted` flag is stripped and never read. The Dev Context
  Switcher's **Age** axis drives the mirror through the `pj.dev.age` cookie, honoured only when
  `DENO_ENV` is explicitly `development` (unset means production; `apps/web/utils/app-env.ts`).
- **Teams are freelancer-only (Decision #228 (A)).** One predicate, `canUseTeams`
  (`apps/web/features/shell/core/restricted-surfaces.ts`): a freelancer outside operator mode, or a
  member acting as a team, never a restricted account. It gates the Teams rail entry (`globalNav`),
  Create Team (`createMenuOptions`), the account popover's Teams section, and `/teams*` in the
  `(dashboard)` guard, which sends a refused request `303` to `/home?notice=teams-freelancer` (the
  restricted-surface fallback; `ProjectNoticeHost` on `/home` says it once). It reads
  `UserContext.isOperator`, which the access-token hook stamps from `users_public.is_operator`. The
  database refuses on its own: `org.fn_assert_team_persona` (`PK403 persona_not_freelancer`) in
  `create_workspace`, `invite_workspace_member` (by handle), `respond_to_workspace_invitation` and
  `respond_to_join_request` (both through `org.fn_admit_workspace_member`, Decision #318) and
  `transfer_workspace_ownership`, ahead of the earning gate (an invite link answers the persona as a
  `persona` state instead of raising); the workspace `refusalFrom` maps it to a
  `403` with `details.reason = 'persona'` (`packages/backend/core/team-persona-gate.ts`). The Dev
  Context Switcher's **Operator mode** axis (`data-dev-operator`) drives the chrome live and the guard
  plus the team create route's mirror through the `pj.dev.operator-mode` cookie, honoured only when
  `DENO_ENV` is explicitly `development` (unset means production; `apps/web/utils/app-env.ts`).
- **Restricted accounts see only what they can use (Decision #192).** Ages are counted on today's date
  in the person's own IANA zone — `computeAge(dob, timeZone)` in `@projective/types/auth` and
  `org.fn_age_years(dob, zone)` in Postgres apply one rule; the join form sends the browser's zone,
  provisioning stores it as `users_public.timezone`, UTC when unknown. The chrome hides every surface
  `isRestrictedPath` names (`apps/web/features/shell/core/restricted-surfaces.ts` — Wallet, Businesses,
  basket/checkout, Catalogue, Services/Products, Teams, Analytics, Become a Freelancer, Settings →
  Billing / Verification, Home's Analytics, every `/invite/:token` landing) from the rail, the create
  menu and the account popover, and the
  `(dashboard)` middleware's third gate 303s a direct visit home. In-page buy/sell controls are
  replaced by one `InlineNotice` (`/view` lane and body block, profile rig, project create modal,
  Settings → Account); islands read the flag through `useEffectiveContext` / `useRestricted`, routes
  through `isRestrictedRequest`. A minor's projects are **personal** (`projects.is_personal`, table
  triggers in `00001130`): one person, no money, never listed, no members; the reads stamp
  `personal` on `ProjectDetail`, `ProjectSetup`, `ProjectWorkspace` and `BoardCard`, and the
  workspace drops Members, Preview, pricing, terms, Publish and every funding line.
- **Age policy v2 (Decision #208).** PRODUCT_SPEC §Age guardrails' tiers, enforced in Postgres first.
  **Under 13** leaves nothing: email sign-ups are refused before any write; an OAuth identity is
  deleted by `public.discard_underage_signup` (the caller's own, profile-less identity, under-13 date
  only) and `/api/auth/join` clears its session cookies; nothing about the attempt is logged; the
  browser session is locked (`SessionKeys.JOIN_AGE_LOCK` client-side, the data-less HttpOnly
  `pj_join_age_lock` cookie server-side). **13–17**: `trg_workspace_member_adult` refuses a minor on
  `team_members` / `business_members` / `enterprise_members` / `org_invitations` / `org_join_requests`
  (the minors' proxy behind `org.minor_workspace_proxy`, off until counsel approves it, would admit a
  business member's seat with no money right; IDENTITY MIN2), and
  `create_workspace`, `respond_to_workspace_invitation` and `finance.record_payout_account` assert an
  adult; `scheduling.trg_schedule_age_gate` refuses published hours and accepted calls, and
  `request_discovery_call` / `reserve_seat` assert an adult; `comms.trg_dm_shield` (on
  `dm_participants` and `dm_messages`) admits a minor only between mutual follows; `search.record_view`
  records nothing, `trg_interest_events_minor` drops interest events and `fn_log_query` logs a minor's
  search anonymously; `get_profile_view` and `org.profiles_index` mask a minor's city, country and time
  zone from everyone but the owner; `trg_users_public_minor_visibility` keeps a minor's profile out of
  `public`. The app hides the matching surfaces (Scheduling settings, the availability editor and
  hours links, the "Public" visibility option) and maps each `PM403` to one sentence
  (`RESTRICTED_REFUSAL`, `DM_SHIELD_REFUSAL`). Any account may create a **personal** project
  (`CreateProject.personal` → `create_project`'s `is_personal`), labelled "Personal" instead of
  Draft. Teams and Businesses stay closed to minors; the 18+ proxy model is specified and disabled.

---

## Internationalization, Currency & Localization

Projective is a currency-global, locale-aware, bidirectional application. The contract is resolved
from **one source of preference** (`org.user_preferences`) and applied at read time.

### Layout direction (RtL / LtR)

- The app supports **both** left-to-right and right-to-left layouts. Direction is chosen by user
  preference (`org.user_preferences.layout_direction` — `ltr` / `rtl` / `auto`) **independent of
  language**; `auto` falls back to the natural direction of the user's `locale`.
- **Where it is set and painted (Decision #151):** Settings → Language & region saves it
  (`PATCH /api/user/preferences`), applies it on the device at once, and records it in the `pj.a11y`
  cookie, from which `_app.tsx` server-renders `<html dir>` on the next request. **`auto` is resolved
  by the viewer's locale (Decision #156):** `localeDirection` (`@projective/types/org`) reads the
  script — an explicit script subtag wins (`-Arab`, `-Hebr`, `-Thaa` …), otherwise the language
  (`ar`, `he`, `fa`, `ur`, `ps`, `sd`, `ug`, `yi`, `dv`, `ckb` …) — so `a11yRootAttributes` writes
  `dir="rtl"` for a right-to-left locale and nothing for a left-to-right one, and the Language section
  re-applies it the moment the locale changes. See §The Settings engine.
- **Mechanism:** the resolved direction is written as the `dir` attribute on the document root; the
  UI mirrors automatically because the codebase already styles with **CSS logical properties**
  (`inline-size`, `inset-inline`, `margin-inline`, `padding-inline`, `border-inline-*`) rather than
  physical `left`/`right`. Under RtL, sidebars flip to the right, list affordances mirror, and
  scroll/anchor logic follows the writing mode — with **no app-side per-component overrides**.
- **Migration target:** any remaining hardcoded physical-direction rule (`left:`/`right:`/
  `margin-left`/`text-align: left`) is a bug to convert to its logical equivalent. The RtL/LtR
  **token contract** is `DESIGN_SYSTEM.md` §A.6; UI implementation is a later pass (this is the
  contract).

### Locale & currency resolution

- `org.user_preferences.locale` (BCP-47, default `en-GB`) drives language, number/date formatting,
  and the `auto` direction fallback.
- **Money is stored in origin currency, displayed in the viewer's.** Stored/settled amounts are
  never converted. A **presentational currency-conversion service** resolves display figures at read
  time: it reads the viewer's `preferred_display_currency`, applies the **latest**
  `finance.fx_rates` row, and formats to locale — a pure read-model transform that touches no ledger
  row. The rate used at **commit** (settlement) is a separate, snapshotted value (`fx_*` columns)
  and is authoritative for money movement. See `finance-model.md` §11.

#### The implemented pipeline

One engine, one component, one direction. `rate` always converts BASE into QUOTE
(`amount_quote = amount_base × rate`), stated once in `@projective/types/finance/fx.ts` and never
re-derived — a caller that divides by a forward rate and one that multiplies by its inverse disagree
in the last minor unit, and a figure that changes with which direction the caller asked in is worse
than one that is merely stale.

| Layer            | Owner                                                        | Responsibility                                                                                                                                                              |
| :--------------- | :----------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rates            | `finance.fx_rates` (+ a seeded floor, both directions)       | Append-only observations. `FxService` is the only reader, as `anon` (public reference data), in one query through `finance.v_fx_rates_current` (each pair's newest row, FA C20, Decision #588 (a)). It reads only the rows quoted against the platform base (GBP), so the seeded inverse pairs are never read (FA (s)). |
| Engine           | `@server/services/finance/FxService.ts`                      | One GBP-based table, re-based for any other base by one division through the pivot (`rebase`), cached 15 min in **the shared tier** with a per-isolate memory fallback. There are no fixtures: `fx-fixtures.ts` is deleted (FA (s)). `convertAmount()` returns the value **and** its `asOf` snapshot instant. Never throws; an unresolvable pair returns the ORIGIN unchanged. |
| Preference       | `org.user_preferences.preferred_display_currency` / `locale` | Stamped into the JWT by `custom_access_token_hook`; a guest's choice rides the `pj.currency` cookie so SSR can read it. The order is GBP-first (`resolveDisplayPreferences`, `utils/currency-resolution.ts`, Decision #674): the account's claim → `pj.currency` → the edge's country header (`x-vercel-ip-country`, `cf-ipcountry`, `x-country-code`; in development the Dev Context Switcher's `requestCountry`, cookie `pj.dev.geo`) → `pj.region` (the country this browser's time zone, then languages, suggested on an earlier visit, written by `CurrencyBridge`, which also re-draws the visit that wrote it) → the first `Accept-Language` tag that names a region (a bare language never picks one, #433) → GBP. The locale is the account's, then `pj.locale`, then `en-GB`. `ctx.state.currency.source` names the step that answered. The footer's `FooterPreferences` writes `pj.currency` / `pj.locale` (and the account when signed in). Sign-up seeds the same hint from `navigator.languages`. `PATCH /api/user/preferences` writes it under RLS.  |
| Billing currency | `billingCurrencyOf` · `currencyForCountry` (`@projective/types/finance`) | The currency a buyer is CHARGED in (Decision #435): the billing country's, clamped to the nine settlement currencies, else GBP. Never the display preference (ruling M5 (b)); a conversion quote bridges it to the order's currency (`finance.quote_fx_conversion`). |
| Request scope    | `apps/web/utils/currency-context.ts`                         | Resolves the request's `(currency, locale, table)` and carries it through the whole render via `AsyncLocalStorage`.                                                        |
| Presentation     | `@projective/ui/display` `MoneyView`                         | Renders it. Formats with `Intl.NumberFormat` on the viewer's locale; discloses the origin inline when the currencies differ. A charge is `exact`: printed as given, never converted or swept, with what it was listed at as its `reference` (Decision #435). |

**Why `AsyncLocalStorage` and not a context provider or a module signal.** Both alternatives were
tried and measured. A Preact context provider at the document root is **not** visible to a server
component deeper in the page — an island boundary sits between them and island subtrees render in a
pass that does not carry the outer context (an app-side probe beside a price returned `null` while
the same probe directly under the provider returned the real value). A module-level signal is
visible everywhere but is shared across concurrently-rendered requests, so one viewer's currency
could change what another is midway through rendering. `AsyncLocalStorage` is request-scoped and
survives every `await` and every render pass, so it has neither failure. The context provider is
still mounted as the first, portable link in the chain; the ambient resolver is the backstop.

**Switching currency does not reload the page.** A change writes the shared signal store (which
re-renders every figure inside a hydrated island), sweeps every server-rendered `[data-money]` node
in the document from its own immutable origin attributes, persists to `localStorage` + the cookie,
then PATCHes the durable preference and reconciles against what the server actually stored. The
sweep converts from the ORIGIN every time, never from the previous conversion, so flipping
GBP → EUR → GBP returns the exact starting figure rather than one rounding away from it.

### Interface language (`@projective/i18n`)

The words of the interface come from `packages/i18n` (Decision #717). **Not wired yet:** no route,
layout or island reads it, and `_app.tsx` still writes `lang="en"`.

- **Two vocabularies, one preference.** A _dictionary_ locale (`LocaleCode`, 11: `en-GB` · `en-US` ·
  `en-CA` · `fr-FR` · `fr-CA` · `es-ES` · `es-419` · `de-DE` · `it-IT` · `pt-PT` · `ar`) decides the
  words. The stored `locale` above stays a _formatting_ locale, and `dictionaryLocaleFor()` derives
  the dictionary from it (`es-MX` → `es-419`, `pt-BR` → `pt-PT`, `ar-AE` → `ar`, `nl-NL` → `en-GB`).
  Numbers and dates keep the formatting locale. No column is added.
- **Fallback chain.** A regional dictionary falls back to its language's base, and every base falls
  back to `en-GB`: `fr-CA` → `fr-FR` → `en-GB`, `es-419` → `es-ES` → `en-GB`, `en-US` → `en-GB`.
  `resolveCatalog` deep-merges the chain over `en-GB`, which is the schema: a key it lacks is dropped,
  and a plural message is replaced whole, never mixed across languages.
- **Type-safe keys.** `TranslationKey` is every dotted path of `en-GB.json`; a plural key requires a
  numeric `count`. A misspelt key fails `deno task check`.
- **Formatters never write money.** `@projective/i18n` formats numbers, percentages, lists, dates,
  times and relative times, and refuses `style: "currency"`. A price is `MoneyView`'s (above).
  Dates honour the `date_format` override through `formatDateValue`; direction delegates to
  `resolveLayoutDirection` (§Layout direction).
- **Server and client.** `@projective/i18n/dictionaries` (`i18nFor(preferences)`, `catalogFor`) is
  server-side and loads every dictionary. `@projective/i18n` and `@projective/i18n/hooks` load none.
  `useT()` reads a provider, then the host's ambient resolver (server rendering, as the currency
  context does), then the live client signal (`setI18n`), then the page's
  `<script type="application/json" id="pj-i18n">` payload (`I18n#payload`).
- **Development workflow.** Only `en-GB.json` must be complete; every other file is a sparse
  overlay. `deno task i18n:audit` prints each locale's coverage and fails on a structural fault (a
  key `en-GB` lacks, a wrong kind, malformed plural forms, an empty message, a foreign
  `{placeholder}`); `--min <percent>` also fails low coverage.

### Financial idempotency

Every money-mutating operation is idempotent: the service presents an operation key recorded in
`finance.idempotency_keys` (paired with Stripe's `Idempotency-Key`), so a retried request or
redelivered webhook replays the stored result instead of re-executing. This is a hard requirement
for any code path that moves money.

Three key namespaces share the table (Decision #125): a caller's attempt key for a wallet movement
(`transfer:<uid>`, `distribute:<uid>` scopes) or a card payment (`card_payment:<uid>` — the same key
also names the Stripe PaymentIntent, `projective:payment_intent:<payment id>`), and
`stripe:<evt_id>` (scope `stripe.webhook`) for every processed Stripe event, claimed in the same
transaction as the event's effects so a delivery that failed half-way is simply processed again.

**Retention** (FINANCE_AUDIT L8): `finance.fn_sweep_idempotency_keys` (pg_cron
`finance-sweep-idempotency-keys`, daily at 04:27) deletes a key 30 days after its `expires_at`. It
never deletes a Stripe event claim: those guard replays and carry the reconciliation outcomes
`finance.v_ops_unledgered_payments` reads, and they follow the webhook delivery ledger's own
retention (`finance-model.md` §17, not built yet).

---

## Caching Strategy

A server cache is an optimisation in front of Postgres, never a store of record. Every one sits in
one of four tiers, read in this order (Decision #341, ruling E1 Q2, which resolved #341's
contradiction (b)):

| #   | Tier             | Code                                                      | Scope                                     | Bound                                   |
| :-- | :--------------- | :-------------------------------------------------------- | :---------------------------------------- | :-------------------------------------- |
| 1   | **Request memo** | `apps/web/utils/request-memo.ts`: `once(scope, key, run)` | One request                               | The request's life                      |
| 2   | **`ArcCache`**   | `packages/backend/core/cache.ts`                          | One isolate; every key carries its tenant | `maxEntries` and `ttlMs`, both required |
| 3   | **Shared tier**  | `packages/backend/core/kv.ts`: `openSharedStore()`        | Every isolate; global keys only; optional | 64 KiB a value; the TTL each write sets |
| 4   | **Postgres**     | The fat services' reads, under RLS                        | The source of truth                       | —                                       |

A read uses the tiers its row in the placement table names, and a miss in one reads the next. Only
the discovery catalogue serves a stale entry while it refreshes (stale-while-revalidate); every
other miss waits for its read, which concurrent callers share. Tier 3 is one interface,
`SharedStore`, over Deno KV, an in-process store or Valkey, chosen by `SHARED_STORE_URL` (§The
shared tier; Decision #757).

### The rules every server cache follows

1. **The tenant rule.** A key for an RLS-scoped read carries the reader's tenant:
   `cacheKey(tenantOf(actor), namespace, params)`. `CacheTenant` (`{ userId, contextId }`) is a
   required parameter, so no call builds a global key by omission (`cache.ts` §The tenant rule).
   The access token is not part of the key, because it rotates; the user and the context it decodes
   to are. Public data is keyed under the explicit anonymous tenant, `ANONYMOUS_TENANT`
   (`cache.ts`: `{ userId: "", contextId: "" }`, the tenant `tenantOf(ANONYMOUS_READER)` yields),
   never under a key with no tenant. A viewer-scoped answer never goes to the shared tier.
2. **TTL is the guarantee; invalidation is the optimisation.** Every entry has a TTL that bounds its
   staleness on its own. Eviction (`invalidatePrefix`) and version keys (§Invalidation) make a write
   show sooner. A write they miss (the SQL console, a cron job, a lost bump) is covered by the TTL
   alone.
3. **One read per question.** Concurrent misses on one key share one read: the request memo within a
   request, and `ArcCache.through` and `cachedGlobal` across requests (single-flight; Decision #341,
   ruling E1 Q10). Sharing is safe because one key is one RLS scope. A rejection reaches only that
   flight's callers and is never stored, so the next miss reads afresh. So is a partial answer (an
   FX table missing a quote, a seat set one of whose reads failed): it answers its flight through
   `Uncached` (`cache.ts`). An invalidation detaches a flight in progress, so an answer read before a
   write is never stored after it.
4. **The shared tier holds only small, global, public values** (§The shared tier), under 64 KiB
   each. A shared-tier write that fills a cache is never awaited before the answer is sent. A
   writer's version bump is not a fill:
   a write may wait for it before it answers (§Invalidation).
5. **Aggregates are computed in Postgres**, not folded in JS from cached or windowed rows. The
   inbox's previews come from one `comms.inbox_tails` call (Decision #508). The wallet's figures
   come from `finance.ledger_totals`, `ledger_flow` and `ledger_project_flow`, and its lists and CSV
   export page `finance.list_ledger` (Decision #341, ruling E1 Q13; O·WP11, `e52b1a0e`).
6. **Never cached across requests:** an answer that a write must show at once and that no version
   key re-keys, and anything derived from a token that outlives it (`cache.ts` §What must never be
   cached here).

### Where each read lives (the placement table)

Decision #341, ruling E1 Q11 (ADC Q11 B + C): memory first, the shared tier only for small global
values, and
fetch less (SQL aggregates, slim projections) rather than cache more. A new cached read takes a row
here in the same change.

| Data                                                                                  | Tier                                                                          | TTL                                    | Key scope                                                                                                                             | Invalidation                                                                                        | Where                                                                                                                                                                                                                          |
| :------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------- | :------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Per-request fan-out: a route handler and its lane, header, panel and footer resolvers | Request memo                                                                  | One request                            | The request object; the key leads with its module's namespace and carries every input, `userId` and `contextId` included              | —                                                                                                   | `catalogue-ssr.ts`, `conversations-ssr.ts`, `files-ssr.ts`, `submissions-ssr.ts`, `calendar-slots.tsx`, `workspace-memo.ts`, `utils/session.ts`. `wallet-ssr.ts` (O·WP2: `WalletBackendService.home()` resolves the wallet context once, and the lane reads the handler's result from `ctx.state`) |
| Viewer-scoped reads: projects, messaging                                              | `ArcCache`: `projectsReadCache`, `messagingReadCache` (512 entries each)      | 30 s (`READ_CACHE_TTL_MS`)             | Tenant                                                                                                                                | `invalidatePrefix` in the writer's isolate; the project's and each participant's version everywhere | `ProjectBackendService` (`liveRead`, `liveWrite`; Decision #555); `services/messaging/chat-versions.ts`                                                                                                                        |
| A viewer's discovery context (`search.fn_nearest_for_viewer`)                         | `ArcCache`                                                                    | 5 min                                  | Tenant                                                                                                                                | TTL                                                                                                 | `services/explore/context-ranking.ts` (Decision #585); never the shared tier                                                                                                                                                   |
| A caller's seats on several entities: handle, name and capabilities                   | `ArcCache` (512 entries)                                                      | 30 s (`READ_CACHE_TTL_MS`)             | Tenant, the kind and the sorted entity ids                                                                                            | TTL; joining or leaving an entity changes the ids, and so the key                                   | `services/workspace/live-seats.ts` (`WorkspaceBackendService.seats`): the `/catalogue` lane's team sections (D-21)                                                                                                             |
| The account chrome: `/api/user/me` and the first-byte shell identity (O·WP13)         | `ArcCache`: `chromeCache` (2,048 entries); verified sessions only             | 30 s (`CHROME_TTL_MS`)                 | Tenant, the person's chrome version and the token's chrome claims (its context and identity), so a re-issued token with other claims misses. An answer without the setup is served, never held |
| Public read model: the discovery catalogue                                            | One entry per isolate, served stale while one background read refreshes it    | 5 min (`CATALOG_TTL_MS`)               | Global: one `anon` read every viewer shares (a viewer withheld marked pictures gets a filtered copy of it)                            | `["catalogue"]` version, bumped by `invalidateCatalog()`                                            | `services/explore/live-catalog.ts`                                                                                                                                                                                             |
| Public read model: platform metrics                                                   | `ArcCache` under the anonymous tenant                                         | 1 h (a failure is held 30 s)           | Anonymous tenant                                                                                                                      | TTL                                                                                                 | `services/marketing/PublicMetricsService.ts`                                                                                                                                                                                   |
| Public read model: the profile view and its sections, for a guest                     | `ArcCache` under the anonymous tenant, only for a reader with no live session | 60 s (`PROFILE_GUEST_TTL_MS`)          | Anonymous tenant: the RPC and its arguments. A signed-in read (it carries `isOwner` and follows) is never held                        | TTL. No profile writer bumps a version yet; once one does, Q11's 5–15 min applies                   | `services/profile/live-profile.ts` (`guestRpc`; D-16). The reviews tab takes the rating its page already read (D-25)                                                                                                           |
| Public read model: the similar rail (`search.fn_nearest_to_entity`)                   | `ArcCache` under the anonymous tenant                                         | 5 min (`CATALOG_TTL_MS`)               | Anonymous tenant: the entity and the catalogue load (`loadedAt`) it ranks against. The search runs as `anon`                          | The catalogue's: `invalidateCatalog()` reloads it, which re-keys every entry                        | `services/explore/live-view.ts` (`nearestNeighbours`; D-17). An empty answer is not held                                                                                                                                       |
| Search neighbours: `search.fn_nearest` ids and scores                                 | Memory LRU → `cachedGlobal`                                                   | 60 s / 15 min                          | Global, public results only: `["cache","nearest",model,dims,catalogueVersion,category,sha256(query)]`; ids, never a vector or payload | The catalogue's version in the key                                                                  | `services/explore/similarity-cache.ts` (Decision #585, building #339 ruling P3 (c)). Pages 2 and later read the served order from `resultOrderCache` (10 min)                                                                  |
| Query embeddings                                                                      | Memory LRU (512 entries) → shared tier                                        | 6 h / 7 d                              | Global: model, width and the normalised query's SHA-256                                                                               | Model and width in the key                                                                          | `services/search/EmbeddingBackendService.ts`                                                                                                                                                                                   |
| FX tables                                                                             | Memory → shared tier (`cachedGlobal`)                                         | 15 min                                 | Global: `["finance","fx","table",base,version]`. A table missing a quote is answered and never held                                   | The `["fx"]` version: `FxService.invalidate()`, which `refreshRates` calls once the feed records a rate | `services/finance/FxService.ts` (D-12, QW-7)                                                                                                                                                                                   |
| Reference data: `security.platform_params`, `org.standing_levels`, `finance.standing_commission_tiers`, the public plans | `cachedGlobal` (memory → shared tier)                                         | 1 h (`REFERENCE_TTL_MS`)               | Global: `["reference",schema,table,…filter,version]`, read under the caller's token (granted to `authenticated` only). Held because each read answers alike for every signed-in viewer: `USING (true)`, and plans filtered to `is_public` (an admin also sees unlisted ones) | The `["reference"]` version. No service writes these tables yet (the seed and the SQL console do), so the TTL governs | `services/reference-data.ts` (D-24): `platformParams` holds the whole table as one entry; `wallet-standing.ts`, `PlanBackendService.ts`, `live-buyer.ts`, `platformDial` (`live-home.ts`), `freshness.ts`, `live-submissions.ts`. Other `platform_params` readers still read per call: the service-role jobs (`files/`, `media/`, `moderation/`, `newsletter/`), `FeeTaxBackendService`, `live-wallet.ts`, `live-calendar.ts` |
| Reference data: `org.skills`                                                          | Module memo (`cachedGlobal` when small)                                       | 1 h                                    | Global, once its RLS is checked                                                                                                       | The `["reference"]` version                                                                         | **Not built yet** (Decision #341, ruling E1 Q11): read per call (`UserBackendService.starterSkills`, `catalogue/live-catalogue.ts`). WP10b's step 3 named plans, `platform_params` and `standing_*` only; no prompt holds it   |
| Version keys                                                                          | Shared tier                                                                   | Read at most once a second per isolate | `["cache","v",...scope]`                                                                                                              | They are the invalidation                                                                           | `core/kv.ts`                                                                                                                                                                                                                   |
| Rate-limit counters                                                                   | The shared tier is permitted                                                  | —                                      | —                                                                                                                                     | —                                                                                                   | Not used: `core/rate-limit.ts` counts per process (Decision #508 flag (h))                                                                                                                                                     |
| Aggregates: inbox order, wallet flow                                                  | **Postgres**, not a cache                                                     | —                                      | —                                                                                                                                     | Always fresh                                                                                        | Rule 5 above                                                                                                                                                                                                                   |
| The in-isolate catalogue budget                                                       | The discovery catalogue's one entry per isolate, measured on every load       | —                                      | One isolate: its own load and its last 12 read times                                                                                  | —                                                                                                   | `CATALOG_BUDGET` in `services/explore/live-catalog.ts`: 32 MiB of JSON or a 1 s p95 reload, whichever comes first; past it, one ops-log warning a day (Decision #740; §The catalogue's budget and the switch to per-query search) |

### The catalogue's budget and the switch to per-query search

The discovery catalogue is the one read held whole in memory: in memory now, loaded correctly, and a
measured switch to per-query search later (Decision #341, ruling E1 Q12). Every load that lands is
measured (`measureCatalog`: its items per type, the rows held beside them, its JSON size and its read
time), logged at debug, and held to `CATALOG_BUDGET` (Decision #740):

- **Size: 32 MiB of JSON per isolate** (`catalogBytes`, each shared object counted once). That is
  about 48 MiB of heap, and about 96 MiB while a withheld viewer's variant is held beside it: under a
  tenth of the 1 GiB container it was sized against (staging's instance has 2 GiB, #512 (a);
  a 512 MiB container halves it). At the seed's mix, about 2.9 KB of JSON an item, it is about 11,000
  items.
- **Reload: a 1 s p95 over the isolate's last 12 loads**, an hour or more at the 5 min TTL. The p95
  is interpolated between the two slowest loads and judged only once 12 have landed.

**The trigger.** A load at or past either budget still lands and is served. The isolate writes one
`warn` row a UTC day to `ops.log_entries` (`LogBackendService.recordServerWarning`, `source` `server`,
scope `explore.catalogue`), naming each measure past its budget and its value. That row is the
signal to build the switch.

**The switch.** **Planned** (Decision #341, ruling E1 Q12): each discovery request reads `search.*`
itself instead of filtering the whole load. Full text runs over the `search.*_index` `fts` vectors,
semantic neighbours over HNSW (`search.fn_nearest`), results come in keyset pages, and the first
pages are cached under the anonymous tenant (`ArcCache`, by the rules above). `loadCatalog` is the
seam: the query layer (`services/explore/query.ts`) consumes a list and does not care where it came
from.

### The shared tier: small, global and optional (Decision #757)

- **One interface.** `core/shared-store.ts` defines `SharedStore` (`get`, `set` with an optional
  TTL, `delete`, `watch`, `close`) and its key, `StoreKey`: an array of strings, numbers, bigints
  and booleans, as Deno KV's keys were. No method throws: a failure reads as a miss (`null`), a
  refused write (`false`) or no watch. `openSharedStore()` (`core/kv.ts`) picks one adapter per
  process and memoises it. With no store every caller runs on its memory tier alone, so the shared
  tier is never a dependency.
- **Which adapter** (`SHARED_STORE_URL`, §Environment Variable Contract). A `redis://` or
  `rediss://` URL picks Valkey on either runtime. Unset, or the placeholder, picks Deno KV on Deno
  where it opens (`deno task serve` passes `--unstable-kv`), and no store where it does not: the
  `vite` dev server, a permission refusal or a failed open, as before. On Node.js it picks the
  in-process store. Any other value is ignored with one warning that never shows it.
- **Deno KV** (`core/shared-store-deno-kv.ts`): today's default on Deno, and the one shared-tier
  file that names `Deno` (RT11 removes it). It deletes an expired entry late (a 50 ms TTL was
  still read 2 s later), so a caller that needs its bound keeps its own `expiresAt` in the value, as
  `cachedGlobal` and the session guard do.
- **The in-process store** (`core/shared-store-memory.ts`) serves one Node.js process: an LRU of
  4,096 entries and 32 MiB for values with a TTL, and a pool of 4,096 apart for values without one
  (version keys), so a cache fill never evicts a version. Its expiry is exact, and its watch wakes
  on the same process's writes.
- **Valkey** (`core/shared-store-valkey.ts`, `@redis/client`) serves more than one instance:
  DigitalOcean Managed Caching in LON1 on the app's VPC, over `rediss://`. Every command is bounded
  at 250 ms and is a miss past it, as it is while the client connects or reconnects (backoff up to
  5 s; one
  warning per outage, never the URL). Keys carry a `pj:` prefix. A watch is pub/sub: every `set`
  and `delete` publishes on `pj:watch:<key>`, and the woken watcher reads the key. The server must
  run a `volatile-*` eviction policy (`volatile-lru`): a version key has no TTL and must never be
  evicted. The production build keeps `@redis/client` external (`vite.config.ts`
  `rollupOptions.external`), so `deno task serve` and the image load it from `node_modules`, which
  the lockfiles pin (it is declared in `package.json`, RT4's layout); bundled,
  the CommonJS transform reads one of its circular requires too early and the adapter cannot load.
  The `vite` dev server has not been run against Valkey (#757 (F)(d)).
- **What it holds.** `cachedGlobal` values (search neighbours, reference tables, FX tables), query
  vectors, version keys and the session guard's 30 s liveness answers (keyed by session id;
  §Security). Never a tenant-scoped or RLS-scoped answer: every isolate serves every viewer the one
  value under a key.
- **The 64 KiB limit.** Every adapter refuses a larger value (`STORE_VALUE_LIMIT_BYTES`, Deno KV's
  own limit). `cachedGlobal` writes only a value whose JSON is at most 60 KiB; a larger one is
  served from memory alone, and the first is logged. The catalogue and profile payloads exceed the
  limit, which is why they live in the memory tier. The in-process store and Valkey hold a value as
  JSON, tagged for bytes, bigints, dates and non-finite numbers, so every read is a copy; a `Map`, a
  `Set` or a class instance is refused.
- **Off the answer path.** A cache fill is not awaited (rule 4). A read that may be slow is bounded
  and counts as a miss past its bound: 50 ms for a query vector, 100 ms for the catalogue's or an
  inbox's version.
- **One conformance suite.** `core/shared-store.testing.ts` holds the contract, and every adapter
  runs it: `shared-store.test.ts` on the in-process store and on Deno KV (under `--unstable-kv`, its
  late expiry recorded as a quirk), and `shared-store-valkey.test.ts` on a real Valkey when
  `SHARED_STORE_TEST_URL` names one (a local `valkey/valkey:8`).
- **Not in the interface:** secondary indexes; atomic transactions (profile views are counted by the
  `search.record_view` definer); queues (background work runs as scheduled jobs, §Scheduled jobs).

### Invalidation: version keys (Decision #339, ruling N2)

An eviction (`invalidatePrefix`, `ArcCache.delete`, `invalidateCatalog()`'s own drop) reaches only
the writer's isolate, and in a tenant-keyed cache only the writer's tenant. Every other reader
learns of a write through a **version key** (ADC Q7 option B; `core/kv.ts`):

- **Bump.** The fat-service writer calls `bumpCacheVersion(scope)` after its write commits. It
  writes a fresh random id to `["cache","v",...scope]`, and the writer's own isolate sees it at once.
  The project writers await it (`touchProjects`), the messaging doors wait at most a bounded time,
  and `invalidateCatalog()` does not wait. A failed bump never fails the write; the TTL covers it.
- **Read.** A reader folds `cacheVersionTag(scope)` into its key: a `v` param of an `ArcCache` key,
  or a part of a `cachedGlobal` key. `cacheVersion` reads the shared tier at most once a second per
  isolate
  (`VERSION_CHECK_MS`; concurrent reads share one), so a bump re-keys every isolate within a second
  and the orphaned entry ages out under its own TTL. A scope never bumped reads `"v0"`.
- **With no shared store, or the in-process one,** a bump is held in its own process, so it still
  reaches every other tenant's read there; other processes fall back to the TTL.
- **Out-of-band writes** (the SQL console, a cron job, a trigger such as `comms.tg_dm_auto_reply`)
  bump nothing, and the TTL covers them.

| Scope                                                       | Bumped by                                                                           | Read by                                                                       |
| :---------------------------------------------------------- | :---------------------------------------------------------------------------------- | :---------------------------------------------------------------------------- |
| `["catalogue"]`                                             | `invalidateCatalog()`, after a write that changes what is published                 | The catalogue entry (a background check expires it); the search-neighbour key |
| `["projects", <prj- slug>]`, `["projects","person",userId]` | `liveWrite`, `touchProjectsOf`, and the messaging and finance doors (Decision #555) | Every cached project read, and the feed                                       |
| `["messaging", userId]`, `["thread", <chat>]`               | The send, edit and delete doors, for every participant the writer knows             | The inbox, a conversation and its message page; the chat long-poll            |
| `["chrome", userId]`                                        | `touchChrome`: the preference, presence and freelancer-unlock doors, the profile, media, showcase, portfolio and availability saves, the default-preset hours, the handle change and an email confirmation. A KYC or payout webhook does not bump it: its 30 s TTL carries those | The account chrome entry: `/api/user/me`, `/api/user/setup` and the first-byte shell identity |
| `["fx"]`                                                    | `FxService.invalidate()`, which `refreshRates` calls once the feed records a rate   | Every FX table key                                                            |
| `["reference"]`                                             | No service yet: the seed and the SQL console write these tables, and the hour's TTL covers them | Every `reference-data.ts` key                                                 |

#### The project read cache contract (Decision #555)

The fat layer's read caches (`core/cache.ts`: `projectsReadCache`, `messagingReadCache`) are
per-isolate `ArcCache`s keyed by the reader's tenant, with a 30 s TTL as the backstop. A tenant key
alone cannot see another party's write, so a project read is also keyed by the project's version
(`services/projects/freshness.ts`):

- **Read.** Every cached read that names a project reads `["cache","v","projects",<prj- slug>]`
  from the shared tier **before** its query and folds it into the key (`liveRead`'s `project` argument). The slug
  is the scope because every reader holds it before it reads (Decision #88) and it never changes.
  The feed's rows are keyed by the viewer's own scope (`["projects","person",userId]`) and
  re-checked against the version of every project they list.
- **Write.** Every path that changes a project bumps its version after the write commits:
  `liveWrite` does it for every `ProjectBackendService` write (pass the slug as its `project`
  argument when the subject is not the project), and a writer that holds only row ids calls
  `touchProjectsOf(db, refs)`. A write that hands someone a project bumps their person scope. A
  write that evicts before a read-back bumps there too, because a failed read-back answers a refusal.
  Messaging sends and pins, wallet funding and the Stripe settlement, refund and dispute doors bump
  the same way. The full list is Decision #555.
- **Isolates.** A bump re-keys the writer's isolate at once and every other isolate within a second
  (`VERSION_CHECK_MS`). With no shared store (the `vite` dev server, Deno without `--unstable-kv`)
  or the in-process one, a bump holds in its own process only, and other processes fall back to the
  TTL.
- **Pure SQL jobs** cannot reach the shared tier. Where a cached answer shows that one is due, the read goes around
  the cache until it has run: a board holding a claim past `claim_ttl_minutes` (`claimSweepDue`).
  The other sweeps stay on the TTL (Decision #555 flag (b)).
- **Kept.** A read with no write in between keeps its key and stays a hit.

#### Messaging version keys and the chat long-poll (Decision #339, ruling N2)

The same primitive (`core/kv.ts`: `bumpCacheVersion`, `cacheVersionTag`, and `watchCacheVersion`,
which waits on one scope's key through the store's `watch`) carries messaging, with two kinds of
scope
(`services/messaging/chat-versions.ts`):

- **A participant's inbox scope**, `["messaging", userId]`. The inbox list, one conversation's
  metadata and a conversation's message page fold the VIEWER's version into their
  `messagingReadCache` key. The send, edit and delete doors bump the scope of every participant the
  writer knows (the thread's roster), after the write commits, so a recipient's next read misses in
  every isolate (RED D-22; `invalidatePrefix` reaches only the writer's tenant in the writer's
  isolate). A read that cannot learn the version within 100 ms goes around the cache rather than
  risk a stale entry.
- **A chat's own scope**, `["thread", <cht- ref>]` for a thread and `["thread", <channel id>]` for a
  project room. `GET /api/messaging/since` opens a watch on it BEFORE its first read, so a write
  that commits between the read and the wait still wakes it. A client already up to date (its tag
  names the chat's newest message id, `dm_threads.last_message_id` or the room's newest row, and the
  newest edit, delete or reaction change it was sent; `services/messaging/live-changes.ts`) is held
  up to 25 s and answered the moment the scope moves. A reaction added or taken back is read from
  `comms.message_reaction_changes`, the one stamp per message its trigger writes, because a removal
  leaves no reaction row to read (Decision #627); the answer carries that message's buckets as they
  now stand for the reader. Without a shared store nothing can be watched: the poll answers at once
  with `Retry-After: 5`.
- **Writes outside the doors** (`comms.tg_dm_auto_reply`, SQL, cron) bump nothing. The hold's
  closing re-read, the client's next poll and the 30 s TTL find them.
- **The cursor stays a message id.** A JavaScript instant loses the microsecond the keyset needs
  (`live-queries.ts` §Cursors), so RED D-27's encoded `(created_at, id)` cursor is not adopted; a
  change mark is the database's own instant, carried as text at full precision.

### Browser Storage: Local vs. Session

We strictly separate persistent configuration from transient session state to ensure a clean user
experience across tabs.

| Storage Type        | Usage Context                          | Examples                                                            |
| :------------------ | :------------------------------------- | :------------------------------------------------------------------ |
| **Local Storage**   | Permanent preferences & Heavy Metadata | Theme (Light/Dark), Language, Offline Drafts, E2E Public Keys.      |
| **Session Storage** | Tab-specific UI state                  | Multi-step form progress, scroll positions, "Back-to-List" filters. |
| **IndexedDB**       | Large Data Blobs                       | Cached WASM binaries, large project datasets for `DataDisplay`.     |

- **Logic Rule:** Never store sensitive JWTs in Local Storage if XSS risk is high; prefer HTTP-only
  cookies managed via Fresh middleware.

### Service Workers (SW)

Service Workers act as a programmable proxy between the Fresh App and the Network.

#### Best Practices

- **Pre-caching Assets:** On `install`, the SW fetches and caches the core UI bundle, CSS variables,
  and essential WASM modules.
- **Navigation Preload:** Enabled to allow the browser to start downloading the page HTML while the
  Service Worker is booting up.
- **Caching Strategies:**
  - **Cache-First:** For immutable assets (Fonts, Icons, compiled WASM).
  - **Network-First:** For critical data like User Profile or Permissions.
  - **Stale-While-Revalidate:** For the `GanttChart` or `Kanban` data, allowing the user to see the
    last-known state instantly while the new data fetches in the background.

#### Offline handling — what is shipped (2026-09-20)

The SW above is the **floor**: `apps/web/static/sw.js` holds a runtime shell cache (network-first
documents, cache-first hashed assets, never `/api/*`, never a non-`GET`) and answers a navigation it
cannot satisfy with an **inline fallback page**. That page is kept for the cases no in-page code can
see — a cold load while offline, a programmatic `location.assign`, a native form submission, a
connection that drops after a navigation has started. Everything below sits ABOVE it and is
installed once per document by the `OfflineBridge` island (`features/shell/islands/`, mounted from
`routes/_app.tsx`); the rules it applies are pure and unit-tested in `apps/web/utils/offline.ts`.

`isCacheable` in `sw.js` also refuses any request carrying a `Range` header. Together with the
`/api/*` rule this keeps every private byte out of the worker's cache: the file inspector reads only
through `/api/media/proxy/[fileId]` (Decision #161), so neither a whole file nor a media seek is ever
stored, and that route must stay under `/api/`. The `/vendor/<lib>/<version>/…` decoder trees follow
the ordinary static-asset rule (`isStaticAsset`: a `.js` or `.ttf` is cached, a `.wasm` or `.bcmap`
passes to the network); their paths are versioned, so a hit is never stale. `handleNavigation`
never stores a document whose `cache-control` says `no-store` (Decision #161(j)), so a
`private, no-store` page — `/inspect/[fileSlug]`, `/share/[slug]`, `/exit`, `/invite/[token]` — is
never replayed offline from the shell cache; offline, such a page gets the inline fallback.

| Layer | Mechanism | Rule |
| :-- | :-- | :-- |
| **Connectivity** | `utils/network.ts` `isOnline` — one shared signal, `navigator.onLine` trusted in the `false` direction only. | A `true` is "worth trying"; nothing but the browser's `offline` event may declare the app offline. |
| **Navigation** | A delegated, BUBBLE-phase `document` click listener (`utils/offline-guards.ts`), not a `Link` component. | Only an unmodified, primary-button, same-tab, same-origin, non-`/api/`, non-`download`, non-fragment click is intercepted. Default is prevented synchronously, then the shell cache is asked (`CacheKeys.SHELL_CACHE`, the same two lookups `sw.js` makes): stored → the guard navigates; not stored → the **interstitial** opens (`Dialog`, `role="alertdialog"`, heavy scrim tier, the SW fallback's own copy). A handler that already `preventDefault`ed is honoured; one that stops propagation falls through to the SW floor. |
| **Writes** | A reference-counted wrapper on `globalThis.fetch`, and the same check inside `apiFetch`. | A same-origin `POST`/`PUT`/`PATCH`/`DELETE` while offline is answered locally with the app's own `{ ok: false, message, code: "offline" }` envelope as a `503` (a transport folds a rejection into a generic sentence; it forwards an envelope's `message` verbatim). Reads pass through. `keepalive` sends, `x-pj-background: 1`, and `/api/logs` · `/api/telemetry` · `/api/analytics` are background and never refused. One `warning` toast per 4s burst. **Nothing is replayed**: the only queue is the project editor's own (`features/projects/core/offline-queue.ts`), which checks `isOnline` before it sends, because replaying a POST the guard did not understand is how a purchase happens twice. |
| **Paginated reads** | `utils/use-offline-stall.ts` in every infinite-scroll island (explore feed, chat feed, file + submission explorers, files hub, wallet ledger, catalogue console). | A next page that fails while the browser is offline appends an `InlineNotice` ("You are currently offline." + an underlined **Retry**) at the list's LOADING edge — the top of a chat feed — and stalls the sentinel so it cannot loop; the reader's Retry or the offline→online edge loads again. Never the interstitial. |
| **Status** | `Ribbon` (`@projective/ui/feedback`), bottom-pinned. | Empty at rest: the strip carries words only once an offline state has been established — "You are offline…" while the connection is gone, "Back online." for 2.5 s after it returns (a transition OUT of offline, never a greeting; the bridge derives the words from the last notice, not from "online right now", and the component renders no content while hidden); reserves `--ribbon-inset` so the footer band, bottom toasts and the page tail move up with it. `_app.tsx` pre-paints `:root[data-ribbon]` from `navigator.onLine` so a shell-cached page opened offline does not shift on hydration. |

### What to cache, and in which tier (selection guide)

Ask in this order for a new read, then add its row to the placement table (§Where each read lives):

1. **Is it an aggregate** (a sum, a count, an order over many rows)? Compute it in Postgres, in an
   RPC or a view, and do not cache the rows it folds.
2. **Do several regions of one request ask it?** The request memo.
3. **Does the answer depend on who reads it** (RLS, the acting context)? An `ArcCache` under
   `tenantOf(actor)` for 30 s, with a version key when another party's write must show (#555).
4. **Is it public, the same for every viewer, and large?** An `ArcCache` under the anonymous tenant
   (or the catalogue's own entry) for 5–15 min, with a global version.
5. **Is it public, small (under 64 KiB) and costly** (an external call, a vector search)?
   `cachedGlobal`.
6. **Must a write show at once, with no version key to re-key it?** Do not cache it.
7. **Browser side:** results of WASM work (file compression, video handling) go to `IndexedDB`
   (§Browser Storage). The service worker never caches `/api/*`.

### Implementation patterns: `cachedGlobal` and a tenant-keyed `ArcCache`

**A global, public value: `cachedGlobal(key, ttlMs, fetch)`** (`core/kv.ts`). Never a tenant-scoped
or RLS-scoped answer: every viewer and every isolate is served the one value under `key`.

```ts
// #region A reference table (services/reference-data.ts)
/** Read a reference table that every signed-in caller reads alike, once an hour per key. */
export async function cachedReference<T>(
	accessToken: string,
	name: readonly string[],
	fetch: (db: SupabaseClient) => Promise<T>,
): Promise<T> {
	const key = ["reference", ...name, await cacheVersionTag(REFERENCE_VERSION)];
	return await cachedGlobal(key, REFERENCE_TTL_MS, () => fetch(clientOf(accessToken)));
}
// #endregion
```

- A memory hit answers at once. A shared-tier hit fills memory for its remaining TTL. A miss calls
  `fetch` once per key however many callers wait, answers, and writes the shared tier without
  waiting.
- `null`, `false`, `0` and `""` are values, not misses.
- A value over 60 KiB stays in memory only. With no shared store the tiers are memory → `fetch`.
- A rejection of `fetch` reaches only that flight's callers and is never stored.
- A version enters the key through `cacheVersionTag(scope)`, so a writer's bump re-keys every
  isolate (§Invalidation).
- A version enters the key through `cacheVersionTag` (the search neighbours carry
  `catalogVersionTag()`).

**A viewer-scoped read and its write: an `ArcCache` under the tenant** (`core/cache.ts`). In the
projects domain `liveRead` and `liveWrite` (`ProjectBackendService.ts`) do exactly this; a new
domain copies the shape.

```ts
import {
	cachedRead,
	cacheKey,
	invalidatePrefix,
	projectsReadCache,
	tenantPrefix,
} from "../../core/cache.ts";
import { bumpCacheVersion, cacheVersionTag } from "../../core/kv.ts";
import { tenantOf } from "../read-actor.ts";

// #region Read
const scope = ["projects", slug];
// Version first, query second: a write that commits during the query bumps past this key.
const v = await cacheVersionTag(scope);
const key = cacheKey(tenantOf(actor), "projects.detail", { slug, v });
const detail = await cachedRead(projectsReadCache, key, () => readDetail(actor, slug));
// #endregion

// #region Write, after it commits
invalidatePrefix(projectsReadCache, tenantPrefix(tenantOf(actor))); // this isolate, this tenant
await bumpCacheVersion(scope); // every other tenant and isolate, within a second
// #endregion
```

### Transport compression (Decision #735)

The app compresses its own answers; nothing in front of it has to. `compression()`
(`apps/web/utils/compression.ts`) is the first middleware in `apps/web/main.ts`, ahead of
`staticFiles()`, so the built client assets (the hashed `/assets/` JavaScript and CSS) are gzipped
as well as every page, `/api` answer, the sitemap and the web manifest. It encodes with the web
`CompressionStream("gzip")`. Gzip is the only coding it writes; brotli, where wanted, is an edge's
to add.

- **Compressed:** `text/*` except `text/event-stream`; JSON and every `+json` type (the web
  manifest, JSON-LD); JavaScript; XML and every `+xml` type (SVG, the sitemap, RSS, Atom).
- **Never compressed:** a `HEAD`; a request with `Range`; a 1xx, 204, 205, 206 or 304; a response
  that already has a `Content-Encoding` or a `Content-Range`; `Cache-Control: no-transform`; a file
  transfer, meaning `Accept-Ranges: bytes` (the media proxy, deliverables) or
  `Content-Disposition: attachment` (the legal PDFs, exports); a body under 1 KiB when its
  `Content-Length` says so (`MIN_COMPRESS_BYTES`); every other type (images, fonts, PDFs, archives,
  video).
- **Negotiation:** `Accept-Encoding` is honoured, `gzip;q=0` included, and `*` stands in for an
  unlisted gzip. Every answer whose coding depended on that header carries `Vary: Accept-Encoding`,
  compressed or not, merged into what is already there (`staticFiles()` sends
  `Vary: If-None-Match`). A compressed answer drops `Content-Length` and weakens a strong `ETag`,
  because the gzip bytes are not the identity bytes; every `If-None-Match` check in the app already
  compares weakly (`ifNoneMatchSatisfied`, `parseSinceEtag`).
- **Held and streamed answers:** Deno's `CompressionStream` flushes each chunk as it is written, so
  the chat long-poll (`/api/messaging/since`, a 25 s hold) and any streamed body reach the client
  when written, not when the stream closes (`compression.test.ts`).
- **Development:** `main.ts` passes `compression({ development: IS_DEV })` (`utils/dev.ts`, Vite's
  statically replaced `import.meta.env.DEV`), and the middleware then passes every answer through,
  because Vite's dev server reads each HTML answer's text to add the stylesheets and would hand the
  browser mangled gzip bytes. `ctx.config.mode` cannot carry this: Fresh's Vite plugin never sets
  it, so it reads `production` under `deno task dev` too. A production build replaces `IS_DEV` with
  `false`, so `deno task serve` and every hosted target compress.
- **An edge in front:** a CDN or reverse proxy added later (App Platform's edge is one, Decision
  #512 (a)) passes the gzip answer through, or decodes and re-encodes it (brotli). Nothing in the
  app changes; an edge that must rewrite HTML asks for identity like any other client.

---

## The Core Data Model (ERD & Zod Schemas)

To prevent type-drift and AI hallucinations, `@projective/types` acts as the **Single Source of
Truth (SSOT)** for the data model.

- **The Rule:** No table or column may exist in the Supabase SQL migrations without a perfectly
  matched Zod schema and TypeScript interface in the `types` package.

---

## State Hydration (Server to Island)

Fresh utilizes the "Islands Architecture." The boundary between server-rendered HTML and client-side
interactivity must be strictly maintained.

- **Data Fetching:** Data is **never** fetched directly inside an Island component via Supabase
  client.
- **The Pipeline:** 1. The Fresh Route (`/routes/projects/[id].tsx`) executes a Server-Side call to
  a backend Service (e.g., `ProjectService.getById()`). 2. The Route passes the resolved data down
  to the Island as standard props (e.g., `<ProjectBoardIsland initialData={project} />`). 3. The
  Island receives `initialData` and instantly hydrates it into a local `@preact/signals` state or
  Store class for high-performance interactivity.

### Screen sharing mode — the pre-paint privacy overlay (Decision #297)

_Specified 2026-10-19; built 2026-12-11 (ST3–ST5; the switch shipped once `tests/e2e/screen-share.spec.ts`
passed). Business rules: `PRODUCT_SPEC.md` §Screen Sharing & Privacy Mode. Visual contract: `DESIGN_SYSTEM.md` §B.14._ The mode follows the accessibility overlays'
pattern (`pj.a11y`, §The Settings engine → "Appearance paints from the first byte") with one
difference: there is **no durable row**, because the state belongs to the device whose screen is
shown.

**State carriers.**

| Carrier | Value | Owner | Notes |
| :-- | :-- | :-- | :-- |
| `localStorage` `LocalKeys.SCREEN_SHARE` | `"pj.local.screenShare"` = `"1"`; removed when off | `ScreenShareBridge` island | The durable per-device copy. Its `storage` event flips every other open tab of the origin. |
| Cookie `pj.screen_share` | `1`; deleted (`max-age=0`) when off | `ScreenShareBridge`, and the pre-paint restorer | Mirror only: `path=/; max-age=31536000; samesite=lax`, `Secure` on HTTPS (Decision #201's builders), **not** HttpOnly. It is **non-authoritative**: it can only remove output, never widen access. |
| `ctx.state.screenShare: boolean` | `true` only for exactly `1` | `routes/_middleware.ts` via `utils/screen-share-context.ts` `resolveScreenShare(req)` | A header read with no I/O, like `resolveA11yContext`. Anything malformed means off. |
| `<html data-screen-share="active">` | present only when on | `_app.tsx` (SSR), the pre-paint restorer, then the bridge | The one selector every CSS treatment keys on. Like the a11y overlays, only ON becomes an attribute. |
| `ScreenShareContext` | `{ active: boolean }` | `_app.tsx` provider | Per-request **context**, never a module signal, for `CurrencyContext`'s reason: one server process renders many viewers at once. The root provider does not reach a server component inside an island subtree, so `utils/screen-share-scope.ts` also opens a request-scoped `AsyncLocalStorage` (`runWithScreenShare`, around `ctx.next()`) and installs it as the ambient resolver — `CurrencyContext`'s measured remedy. |
| `screenShareActive` signal | seeded from the `<html>` attribute when the module loads | `@projective/ui/utils/screen-share` store | What islands read. `MoneyView` / the money fields / `Obscure` resolve **context → ambient → store**, the way `useCurrencyView` resolves currency. |

**`_app.tsx` duties.** Three things, in the same discipline as `data-theme` and `pj.a11y`:
1. **Write `data-screen-share="active"` on `<html>`** when `state.screenShare` is true.
2. **Provide `ScreenShareContext`** around `<Component />`, so server components mask or omit in
   the first byte.
3. **Run a pre-paint restorer** `<script>`. If the cookie is absent but the `localStorage` key is
   `"1"`, it sets the attribute before first paint and re-writes the cookie, so the next request
   is server-masked again. Its literal key **MUST** match `LocalKeys.SCREEN_SHARE`, and its cookie
   format **MUST** match `screen-share-context.ts` (`SCREEN_SHARE_PREPAINT_SCRIPT`, pinned by a unit
   test that runs it against a fake document). When the cookie exists it re-writes nothing, and
   paints the attribute only if the cookie is exactly `1` — a guard for a shell document the
   service worker served from an earlier request. It never removes the attribute.

**Standalone route inheritance.** Every route group renders through `routes/_app.tsx` under
`routes/_middleware.ts`. That includes `(standalone)` (`/inspect/[fileSlug]`), `(public)`,
`[handle]` and `_error`. The guarantee is structural, not per-route:
- No route may opt out of the app wrapper (`skipAppWrapper` or any equivalent). None does today.
  A future standalone page that needs a bare document still renders `<html>` through `_app.tsx`.
  `skipInheritedLayouts` is not such an opt-out: it drops a group's `_layout.tsx` files and keeps
  `_app.tsx`. The `/meet` lobby uses it to leave the dashboard shell (Decision #703).
- A group middleware such as `(standalone)/_middleware.ts` runs after the root one and must never
  overwrite `ctx.state.screenShare`.
- Same-origin frames and pop-outs inherit through the shared cookie. Examples are
  `/catalogue/[id]/simulate` in the catalogue Preview tab and the chat pop-out. A frame never takes
  the state as a URL parameter.

**Enforcement in three layers.** Each layer covers the gap the one before it cannot see:

| Layer | When it applies | Mechanism |
| :-- | :-- | :-- |
| **Server** | The cookie reached the request. | Server components read `ScreenShareContext`. `MoneyView` renders the mask and **omits** `data-money-minor` and the figure-bearing `title` / `aria-label`. Omit-tier content is not rendered, and is **not serialized into island props**. |
| **Pre-paint CSS** | Only `localStorage` knew, before hydration. | `:root[data-screen-share="active"]` rules in `@projective/ui` paint the mask, the solid block, the blur and `display: none` for `.ui-obscure--omit`. They protect the **frame**, not the DOM, until the next layer runs. |
| **Hydrated** | Islands are live. | Islands render from the store. `ScreenShareBridge` sweeps server-rendered nodes (`[data-money]` and `[data-obscure]`) and scrubs their text and data attributes into an in-memory `WeakMap`. `CurrencyBridge` skips any node marked `data-money-masked`. A live toggle cannot re-run a server component's `useMaskFigures` / `useMaskContacts`, so the bridge also scrubs figures, email addresses and phone numbers out of every other text node and `title` / `aria-label` / `aria-description` / `aria-valuetext` / `alt` value (`scrubServerText`; fields, rich text, message bodies and marked nodes are skipped), and on the way off puts back each one still as it left it. |

**Turning it on and off.** The bridge applies a change in this order: store (same frame) →
attribute → cookie → `localStorage` (the `storage` event carries it to other tabs) → a polite
live-region announcement ("Screen sharing mode on" / "off"). Turning it off restores swept nodes
from the `WeakMap`, and islands re-render from props they already hold. A figure that was masked
**from the first byte** never reached the client, so it stays masked until the next navigation.
A toast says so. A reload is never forced, because it would discard unsaved drafts. Every
control (and devtools) asks for a change through `setScreenShareMode(active?)`
(`features/shell/core/screen-share-request.ts`, import-free so a header island can carry it, and
re-exported by `screen-share-state.ts`) or a `pj:screen-share` `CustomEvent` on `document`
(`detail.active`; omitted = toggle); the bridge is the only code that applies one.

**Keyboard.** `shell/core/shortcuts.ts` gains `isScreenShareShortcut`: `ctrlKey || metaKey`, plus
Shift and S, with no Alt, not `repeat`, and not already `defaultPrevented`. It matches by `code ===
"KeyS"` on non-Latin layouts, like `isToggleSidebarShortcut`. Unlike `/`, it **does** fire inside
editable targets, because the shortcut exists for the person who is already live and typing. The
bridge calls `preventDefault()`. Some browsers reserve the chord (see Decision #297 flag (a)), so
the account-menu row and Settings remain the guaranteed paths. The chord is the shortcut registry's
`screen-share` entry (General, not protected), so Settings → Keyboard shortcuts can turn it off
(`data-shortcuts-off`) for a person who wants the browser's own screenshot keys back.

**The controls.** Three, and each asks the bridge rather than writing the state. Settings →
Privacy & screen sharing (`PrivacySection`, a `ToggleSwitch`) reads `PrivacySectionSchema`
`{ screenShare }` from `state.screenShare`, passed by both `/settings/[section]` and
`GET /api/settings/[section]`. The account panel's row is a `role="switch"`, because the panel is
a labelled dialog, not a menu. The top-bar mark is `ScreenShareIndicator`, drawn in the signed-in
tray and the public header. All three read the store back, so a change made by any of them, the
chord or another tab moves the rest.

**Boundaries.**
- **Services never read it.** It is a render concern of routes, components and islands. RLS, API
  payloads, money arithmetic and notifications are unchanged. No `/api/*` route branches on the
  cookie.
- **No schema change.** There is no column, migration or Zod row type, so the Additive Rule is
  untouched. Settings gains the `privacy` key in `@projective/types/settings` `SettingsSectionKey`.
  Its screen-sharing entry (`privacy.screen-share`) is device-local, so `PATCH /api/user/preferences`
  gains no field. The section's server read is `state.screenShare`. Its second entry, Blocked people
  (`privacy.blocked`, Decision #749), is the account's own blocks, read in the browser from
  `/api/user/blocks` when the block renders.
- **Not a Dev Context Switcher axis** (root §5). The real control ships in every environment, and
  a probe sets the cookie. There is no `DevOverrides` entry.
- **Threat model.** It protects the rendered frame and the visible DOM text and attributes of
  masked nodes. It does **not** protect money values that islands legitimately hold in their
  serialized props or in network responses that devtools can read. That is why secrets (API keys,
  webhook URLs, tokens) are omit-tier: they are kept out of the document and out of island props
  entirely while the mode is on, and their reveal / copy controls are disabled.

### First paint without jitter — lane width, shell identity, client cache, link prefetch (Decision #697)

Every navigation is a full server render (Decision #672), and the Fresh reviver patches the server
markup with `render()`. Anything the server could not draw in the first byte therefore pops in, or
animates, at revive. Four mechanisms close that gap. None of them relaxes "islands are dumb": the
client caches hold `/api/*` answers only, and every one is inert on the server, where Deno's
`sessionStorage` is process-wide.

**1. The middle-nav lane width.** It follows the `pj.a11y` ⁄ `pj.screen_share` pre-paint pattern.

| Carrier | Value | Owner | Notes |
| :-- | :-- | :-- | :-- |
| `localStorage` `LocalKeys.MIDDLE_LANE_WIDTH` | whole px | `useSplitter` (`@projective/ui/navigation`) | The durable per-device copy. |
| Cookie `pj.lane_w` (`CookieKeys.LANE_WIDTH`) | whole px in `[56, 560]` | the splitter's `onCommit` → `writeLaneWidthCookie`, and the pre-paint restorer | A mirror only: `path=/; max-age=31536000; samesite=lax`, `Secure` on HTTPS, not HttpOnly. It is non-authoritative, and anything malformed reads as absent. |
| `ctx.state.laneWidth: number \| null` | the cookie's width | `routes/_middleware.ts` via `utils/lane-width-context.ts` `resolveLaneWidth(req)` | A header read with no I/O. |
| `<html style="--shell-lane-w:Npx">` | the width | `_app.tsx` (SSR), then the restorer | The lane, the seam and the canvas all read the root variable. |

The app's `MiddleNavSplitter` island passes the server width as the splitter's `initial`. With no
cookie it sets `inheritWidthOnServer`, so the server render leaves the variable to `:root`. The
restorer `LANE_WIDTH_PREPAINT_SCRIPT` (in `_app.tsx`, pinned by a unit test that runs it against a
fake document) reads the stored width, rounds it as the hook does, and sets `--shell-lane-w` before
first paint. It also re-writes a missing or stale cookie. `.ui-splitter` transitions are off until the
island sets `data-hydrated="true"`, so a revive never animates the width. **Known limit:** with no
cookie yet (a device's first visit, or cleared cookies), that one document's server `data-mode`
(collapsed or expanded) reflects the default width. The restorer writes the cookie, so the next
document is exact.

**2. The shell identity.** `ShellIdentity` (`@projective/types/user`) is what the header draws:
`userId`, `contextKey` (`<contextType>:<contextId|self>`), `displayName`, `handle`, `avatarUrl` (the
photo or `DEFAULT_AVATAR_URL`), `verificationStamp`, `profileCompleteness` (0–100, the ring),
`account` (a `CurrentUser` pick with no email or preferences), `setup` and `readAt`.
- `UserBackendService.shellIdentity` composes it from the account chrome entry
  (`UserBackendService.chrome`, O·WP13), the same entry `/api/user/me` serves: the chrome cache
  (`services/user/chrome-cache.ts`), 30 s per isolate, keyed by tenant, the person's chrome version
  and the token's chrome claims.
- Only a verified session's read is cached. A write to the person's chrome (`touchChrome`) drops
  this isolate's entries and bumps `["chrome", userId]`, so every isolate re-keys within a second;
  sign-out (`/api/auth/logout`) does the same.
- The `(dashboard)`, `(public)` and `[handle]` layouts resolve it within a 300ms budget
  (`features/shell/core/shell-identity-ssr.ts`) and pass it to `UserShell`. A read that misses the
  budget keeps running and fills the cache for the next page.
- The client copy `SessionKeys.SHELL_USER` (`shell-identity-snapshot.ts`) is read synchronously when
  `UserActions` initialises. It is ignored unless both the user and the acting context match. The
  header re-reads only when it has no seed or the seed is older than 15s.
- The avatar is `loading="eager"` `decoding="sync"` at its painted size.

**3. The client query cache** (`apps/web/utils/query-cache.ts`) is a stale-while-revalidate store for
client-read `/api/*` answers.
- **Storage.** An in-memory `Map` backed by `sessionStorage` under `SessionKeys.QUERY_CACHE`
  (`pj.session.qc:`).
- **Scope.** `<html data-cache-scope>` is `cacheScopeOf(ctx)`: an FNV-1a hash of user and acting
  context, or `guest`. The raw user id is never a storage key.
- **Purging.** A page with a different scope purges every entry. `AuthService.logout` calls
  `clearQueryCache()`, which also clears the shell snapshot.
- **Limits.** 48 entries (the oldest is evicted), 250,000 characters per entry (anything larger
  stays in memory only), and a 30-minute maximum age.
- **`useCachedQuery({ key, initialData, fetcher, ttlMs })`.**
  - Server `initialData` paints at once and is written through.
  - Otherwise a hit paints in the first client render, and a stale hit is re-read silently.
  - `isInitialLoading` (the only skeleton state) means there is neither server data nor an entry.
  - `readCache` ⁄ `writeCache` ⁄ `invalidateCache(prefix)` ⁄ `prefetchQuery` serve islands whose
    state does not fit the hook.
- **Rules.**
  - A key carries every input the answer depends on, the display currency included wherever money
    is shown or ordered.
  - A fetcher throws on a refusal, so a failure is never cached.
  - Every client write invalidates its surface's prefix at the client service's choke point. For
    example, `SavedService` drops `saved:` after any successful write, and so does a follow toggle.
  - Money surfaces keep short TTLs, so every paint is followed by a re-read.
- **Surfaces.** Only the FIRST page of a paged read is cached; "Load more" and infinite scroll read on
  from the cached cursor. Server-rendered data always wins over an entry and is written through on mount.

| Prefix | Key inputs | TTL | Dropped by |
| :-- | :-- | :-- | :-- |
| `saved:` | tab, collection (`features/saved/core/saved-cache.ts`); never under the Dev Context Switcher's `saved` axis | 30s | every successful `SavedService` write; a follow toggle (`ProfileService.follow`) |
| `explore:search:` | display currency + the canonical query, facet keys sorted (`features/explore/core/explore-cache.ts`) | 60s | nothing: no explore write changes a search answer; saved state is its own read |
| `messages:conversations?` | the request's own sorted query (`features/messaging/core/messages-cache.ts`); folder, view and sort split one answer on the client | 10s | every messaging POST or signal (`api.ts`), a star; the 30s poll writes through |
| `projects:lane:` | the lane's canonical params (`features/projects/core/feed-cache.ts`) | 30s | every successful projects write (`api.ts`), a lane star |
| `files:list?` | scope, subject, channel, folder, path, sort, facets, query (`features/files/core/files-cache.ts`) | 30s | every files POST and a star; an in-flight read that a write overtook is not stored |
| `wallet:` | wallet, currency, display currency, time zone, every ledger param (`features/wallet/core/wallet-cache.ts`) | 8s | every wallet write, and through `wallet-invalidate.ts` every checkout, payments, card-refund and projects write; a failed re-read drops the entry |
| `catalogue:list:` | team + every listings input (`features/catalogue/core/console-cache.ts`) | 30s | every catalogue POST, PUT or DELETE (`sendCatalogue`) |
| `workspaces:` | (no reads cached yet: the roster is server-rendered) | — | every workspace write (`postWorkspace`) |

**4. Link-intent prefetch** (`apps/web/utils/link-prefetch.ts`) is installed on the rail
(`ShellSidebar`) and the account menu. When a pointer rests on a link (not touch) or focus stays on
it for 80ms, two things start:
- **The document**, through a Speculation Rules `prefetch`. Chromium keeps this for the current page
  only and serves it to the next navigation; it drops it when the site's cookies change. The rule is
  withdrawn after 30s.
- **A lazily imported data warmer** for a client-read page. For example, `/saved` →
  `features/saved/core/saved-warm.ts` fills the exact key the page reads first.

A plain `<link rel="prefetch">` is never used, because Chromium reuses it for minutes regardless of
`Cache-Control`. Documents are prefetched only for `DOCUMENT_PREFETCH_PATHS`, the shell's
destinations, none of which writes on GET. Live inboxes (`/messages`, `/notifications`) and entity
pages (a GET records a view) are never prefetched. A prefetch arrives with `Sec-Purpose: prefetch`,
so a path added to the allowlist must have no GET side effect. Nothing is prefetched on Save-Data or
2G, for another origin, for a new tab or a download, or for the page already shown.

---

## Integration Blueprints

"Integrations" must be structurally defined to prevent autonomous agents from hallucinating
incorrect API flows.

The per-provider operational runbook (setup steps, data contracts, dev/prod fallbacks, the
proposed safety node and env additions) is
[`api/EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md`](../api/EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md).
It is a satellite of this section: where they differ, this section wins, and its proposals wait on
§8 Decision #335.

### 1. Stripe (Financial Engine)

- **Architecture:** We utilize **Stripe Connect Express** for Freelancers and Teams — in current
  Stripe terms an **Accounts v2** account with `dashboard: "express"`, the **recipient**
  configuration (`stripe_balance.stripe_transfers`) and `fees_collector`/`losses_collector:
  "application"` (never the deprecated v1 `type: "express"`). This offloads KYC/AML compliance to
  Stripe. The platform owns the **ledger of record** (`finance.wallets` / `finance.transactions` /
  `finance.escrows` — who is owed what); Stripe owns the **fiat rails**.
- **Payment Flow:** We use **Separate Charges & Transfers** (§8 Decision #125). The Client's card is
  charged on the **platform** account (tap-and-pay, no client KYC) with no `transfer_data`; the
  settled amount is credited to a Projective wallet and held in the platform's Stripe balance
  (acting as Escrow); on approval the ledger releases it, and payouts move it to the connected
  Express account as **Transfers**, the stage commission and the client's service fee retained by
  transferring less. A transfer is grouped
  per payout (`transfer_group` `projective_payout_<id>`), never by the charge it came from (FDD
  X14). This line previously said **Destination Charges** while describing hold-in-platform-balance
  behaviour. A destination charge transfers to the connected account the moment the payment
  succeeds, so it cannot hold escrow until approval, needs the payee at charge time (a stage's payee
  is known only at claim), and has one destination (a team payout splits across members).
  **Confirmed by the product owner 2026-09-29** (Decision #125): Separate Charges & Transfers is the
  pattern.
- **Plans (Stripe Billing, SBP S4; Decision #252 (f), #618):** a plan is bought through a Stripe
  Billing **Checkout Session** (`mode: subscription`, card only) on the platform account: the
  platform's own revenue, never a wallet debit. `SubscriptionBackendService` asks
  `finance.begin_plan_checkout` (the caller's JWT) who may buy what, pairs the subject's billing
  owner with one Stripe Customer (`finance.processor_customers`), and opens the session with the
  plan's Price and, for a seat-priced plan, its seat Price (`finance.plan_prices`, set per account
  by `scripts/stripe-plan-prices.ts`). The webhook re-reads every subscription and invoice before
  `finance.apply_subscription_event` records it; a paid invoice posts to the journal's
  `subscription_revenue` and the external reconciliation matches its charge. Changes and
  cancellations go through the **customer portal**, one configuration per plan audience. `/pricing`
  offers both: its `PlanCommit` island POSTs the plan and the acting subject the server resolved
  (`PricingBuyer`, with `SubscriptionBackendService.mayBill`) and follows the Stripe-hosted URL the
  route answers. A seat-sync
  job (`finance-subscription-seats`, every 5 minutes) keeps each seat-priced plan's seat quantity in
  step with the seats its subject holds, prorated.
- **Identity & readiness (KYC/KYB):** **Stripe Identity** performs the freelancer Level-2 gov-ID /
  liveness check; **Stripe Connect** onboarding performs business KYB. The verdicts are mirrored
  into the app-owned caches (`org.freelancer_profiles.kyc_*`, `org.business_profiles.kyb_*`) and the
  `finance.verification_cases` trail — **only opaque provider references are stored, never PII**.
  The freelancer payout-ready gate (`finance.fn_freelancer_payout_ready`, enforced at every door that
  lands a gig or seats a team member by `finance.fn_assert_payout_ready` — `PK403 payout_not_ready`,
  Decision #196) is the "no forever-escrow"
  guarantee.
- **Idempotency:** every money-mutating call carries a `finance.idempotency_keys` key (and Stripe's
  own `Idempotency-Key` header) so a retried webhook or request **never double-moves money**.
- **FX:** cross-currency commits snapshot the rate used (`finance.fx_rates` → `fx_rate`/`fx_base`/
  `fx_as_of` on the ledger row) so settlement is reproducible; display conversion is read-time only.
- **Webhooks:** The `PaymentService` listens on TWO event destinations. The snapshot endpoint
  (`/api/finance/webhooks/stripe`, `STRIPE_WEBHOOK_SECRET`) takes exactly the
  [`HANDLED_STRIPE_EVENTS`](../../packages/types/finance/payments.ts) of `@projective/types/finance`
  — that list is the one statement of which events are handled; each is read into a plan by
  `planStripeEvent` (`services/finance/stripe-webhook.ts`) and applied by one processor door. The
  connected account's `payout.*` events are signed by the platform's CONNECT destination
  (`STRIPE_CONNECT_WEBHOOK_SECRET`, which may share the URL; the endpoint verifies against either
  secret; Decision #202; a payout event without `event.account` is the platform's own and is
  ignored). The Accounts v2 **thin**-event endpoint (`/api/finance/webhooks/stripe-v2`,
  `STRIPE_THIN_WEBHOOK_SECRET`) takes `HANDLED_STRIPE_THIN_EVENTS`, which carry only an id, so the
  handler re-reads the account from Stripe before applying anything. Both update the `transactions`
  ledger, the verification caches and `finance.chargebacks`. **Any delivery order** (FINANCE_AUDIT
  H4): whichever event of a dispute arrives first records its case, so a `.created` that lands after
  `.closed` freezes nothing, and a refund is debited by its cumulative total, so a replay or an older
  total moves nothing (`supabase/probes/stripe_event_order.sql`). A refund's own lifecycle
  (`refund.created`, `refund.updated`, `refund.failed`, FBP MR3) names which refund a refunded total
  was, binds it to the row an operator started (`metadata.projective_card_refund_id`) or records one
  made at Stripe, and gives back a refund that failed (`supabase/probes/card_refund.sql`); the
  deprecated `charge.refund.updated` is not subscribed. Not handled, because they move no
  money: `transfer.updated`, `identity.verification_session.processing` and
  `v2.core.account[requirements].updated`. **The reconciliation against the Stripe balance is built**
  (FDD X14, FA L6; FBP MR5, Decisions #460, #600). `finance.fn_reconcile_wallets`,
  `finance.v_wallet_reconciliation` and the conservation identity (below) check the ledger against
  itself only; `StripeReconciliationService` checks it against Stripe. Daily at 04:05 UTC (job
  `finance-stripe-reconcile`, `POST /api/finance/cron/stripe-reconcile` on `FINANCE_CRON_SECRET`,
  404 otherwise) it reads `balance.retrieve` and `balanceTransactions.list` (sources expanded,
  every page) through `StripeReadPort` (`stripe-rails.ts`: retrieves and lists only, no write
  method), matches every balance transaction since the last run to its ledger fact by id, checks
  completeness and the expected balance (`finance.v_stripe_expected_balance`, plus Stripe's fees
  and the platform's own payouts) per balance currency, compares each connected account with a
  bank payout in flight or failed (M9), and records the run (`finance.stripe_reconciliation_runs`,
  `_items`, `finance.stripe_balance_snapshots`). A gap is one `ops.log_entries` error (scope
  `finance.stripe_reconciliation`, routed by MR4); an operator resolves each item with a note on
  `/admin/ledger`. A test key reconciles test mode only; proven on the test-mode account 2026-11-28.
- **Ledger integrity (Decision #186):** `finance.transactions` is the record and is **append-only
  for every role**: a trigger refuses `UPDATE`, `DELETE` and `TRUNCATE` (`PL403`) even for the
  table owner and the service role (which holds only `SELECT` + `INSERT`), `wallet_id` is
  `ON DELETE RESTRICT`, and a correction is a compensating row. `finance.wallets.balance_cents` is a
  cache written beside the ledger by `fn_wallet_credit` / `fn_wallet_debit` only, and both
  **raise `PW404`** when the wallet is missing rather than returning, so a credit can never vanish:
  a webhook settlement that hits it rolls back with its event claim, answers 5xx and is redelivered by
  Stripe. Callers that may pay an owner for the first time run `fn_ensure_wallet` first.
  `finance.fn_reconcile_wallets()` (service role, pg_cron `finance-reconcile-wallets` nightly at
  03:40 UTC) compares each cache with the ledger sum and the newest `balance_after_cents`, writes one
  `ops.log_entries` `error` row per drifted wallet (`scope = 'finance.reconcile_wallets'`) and never
  corrects anything. Proven by `supabase/probes/ledger_immutability.sql`.
- **Conservation (Decision #337, ruling M2: A now, B before scale; FBP DB16):** the ledger is
  single-entry per wallet, so money is proven whole by a per-currency identity rather than by
  double entry. `finance.v_conservation_identity` sets Σ external in − Σ external out (settled card
  payments, on-account receivables and conversions in; payouts net of reversals, card refunds, lost
  chargebacks, paid invoices and conversions out, all read from the event tables, never from the
  ledger rows they wrote) against Σ held (wallets, every escrow not yet released or refunded,
  unmatured pending releases) + Σ fees retained − Σ platform losses. `finance.fn_check_conservation()`
  (service role, pg_cron `finance-conservation-check` nightly at 03:50 UTC, after the reconciliation)
  writes one `ops.log_entries` row per currency (`scope = 'finance.conservation'`, `error` for any
  imbalance) and never corrects anything; operators read both checks and the escrow-age figures
  through `finance.get_ledger_health()` and `finance.read_escrow_age()` on `/admin/ledger`
  (`LedgerHealthService`, one read per section). Every money flow adds its terms to the view in the
  same change. Proven by `supabase/probes/conservation_identity.sql`. **B, the shadow double-entry
  journal, is built** (Decision #463, #607; FBP MR8a, MR8b): `finance.journal_accounts` /
  `journal_entries` / `journal_lines` (`00000017`), posted in the transaction that moves the money by
  the primitives (each wallet leg and its counterpart, `finance.fn_journal_contra`) and by every door
  that moves money without a wallet leg (`finance.fn_journal_move`: an escrow's fees, a transfer out of
  the platform's Stripe balance, a lost chargeback, a refund's loss, an order's commission and tax),
  one entry per source per transaction, refused at commit unless it balances per currency
  (`trg_journal_lines_balanced`, PL422), append-only. It is a shadow: no balance is read from it.
  `finance.v_trial_balance` and `finance.v_journal_ties` (`00003004`) tie it to DB16's two sides and
  to MR5's expected Stripe balance; `finance.fn_check_journal()` (job `finance-journal-check`, 03:55
  UTC) logs one `finance.journal` row per currency, which MR4 routes; `/admin/ledger` shows the trial
  balance in its Journal section. A new money flow posts its entry in the same change. Proven by
  `supabase/probes/journal_balance.sql`.
- **Alerts (Decision #461; MR4):** a check that finds a problem tells a person within minutes. Every
  `finance.*` row at `error` (drift, an imbalance, a held settlement, an unrecovered refund, a failed
  schedule) and every `ops.scheduler` failure becomes one alert per scope and fingerprint per dedupe
  window (`ops.alert_rules`, seeded in `00005065`; a new scope is a row), and a nightly check that
  wrote nothing for 26 hours raises a dead-man alert, which is why `fn_reconcile_wallets` now writes a
  `metric` heartbeat each run. `ops.fn_claim_alerts` groups and leases; the `ops-deliver-alerts` job
  (`POST /api/ops/cron/alerts`, `OPS_CRON_SECRET`) sends each by an incoming webhook
  (`OPS_ALERT_WEBHOOK_URL`) and in one Resend digest (`OPS_ALERT_EMAIL`), two channels that fail
  apart, and records every outcome; a failure stays pending and backs off. A payload carries figures,
  short ids and a `/admin/ledger` link, never a name, an email or a bank detail. OPS5 adds a third
  channel (an in-app notice to every operator), Stripe and provider webhook bursts, stale jobs and the
  outside heartbeat: §Alerting & health. Proven by `supabase/probes/ops_alerts.sql`.
- **The pending window (Decision #191):** earned credits (escrow releases and their team splits,
  fair-exit and seat payouts, product sales) go through `finance.fn_wallet_credit_pending`, which
  writes a `finance.pending_releases` row and no ledger line. Its `available_at` is `pending_release_days`
  (7) away, or the payee's Standing days (5, 4 or 3 from Trusted up) inside a client's explicit Approve:
  an approval door opens it for its own transaction with `finance.fn_open_client_approval()`, and
  `finance.fn_clearing_days` reads it (Decision #764). A new door that settles on a timer, a ruling or a
  cancellation must not open it; `finance.fn_mature_pending_releases()`
  (service role, pg_cron `finance-mature-pending-releases` hourly at :05, `SKIP LOCKED` batches)
  credits each matured row through `fn_wallet_credit`. `balance_cents` is Available only, so every
  spend door and `begin_payout` use Available money, and the reconciliation above still holds. A lost
  chargeback recovers from the payer wallet's pending rows first (`fn_recover_from_pending`). The
  wallet overview reads Pending as `amount_cents − recovered_cents` (`services/finance/pending-window.ts`).
  Proven by `supabase/probes/pending_window.sql`.

#### 1.1 What is implemented (Phase 1, 2026-09-29 — Decision #125)

| Capability | Thin route | Fat method (`PaymentBackendService`) | Database doors (`00001230`) |
| :--------- | :--------- | :----------------------------------- | :-------------------------- |
| Fund a stage's escrow by card — every unfunded ticket in an open, assigned or in-progress stage, claimed or not, held PREPAID until claimed; refused up front while any ticket is unpriced (Decision #197; UI: the stage board's `FundStageDialog` and the wallet's Fund a stage) — or ONE ticket with `ticketId` (Decision #166: that ticket's price, only its escrow held at settlement via `projects.fund_ticket`; `stageId` is the stage it is funded in — a New ticket's first stage, which settlement places it in — and an optional confirmed `stageIds` naming any other stage is refused `409` before any intent, Decision #428) | `POST /api/finance/escrow/intent` | `createEscrowLockIntent` | `begin_card_payment` (`p_ticket_id`) · `attach_card_payment` · `abandon_card_payment` |
| Pay for ONE paid revision round by card (Decision #199: the round's snapshotted price; settlement runs `projects.fund_paid_revision` as the payer, which holds the round's escrow and opens it) — or from the wallet, straight through `fund_paid_revision` | `POST /api/projects/:id/stages/:stageId/submissions/:submissionId/paid-revision/fund` | `createPaidRevisionIntent` (via `RevisionPurchaseBackendService.fundPaidRevision`, `revision-purchase.ts`) | `begin_card_payment` (`p_revision_id`) · `attach_card_payment` · `abandon_card_payment` |
| What funding a stage takes for the payer (Decision #197): unfunded tickets, unpriced ones, the paying wallet and its balance | `GET /api/finance/escrow/quote?project=&stage=` | `StageFundingBackendService.quote` (`stage-funding.ts`) | `projects.get_stage_funding_quote` → `projects.fn_stage_funding_need` |
| What funding ONE ticket takes for the payer (Decisions #428, #430): every stage it runs through at its own price, its phase (`now` · `funded` · `done` · `later` · `prepaid`) and whether it can be bought now (`fundable`), why nothing can, the prepaid refund window (120h / 168h) and whether it applies, the paying wallet — `TicketFundingQuote`, server-formatted `MoneyView`s; the stage pickers of Buy now and Add to basket read it. Without a live finance backend, the dev fixture from the stub board | `GET /api/finance/escrow/quote?project=&ticket=` (exactly one of `stage` / `ticket`, `EscrowQuoteQuerySchema`) | `StageFundingBackendService.quoteTicket` (`ticket-funding.ts`) | `projects.get_ticket_funding_quote` → `projects.fn_ticket_stage_fundable` · `projects.fn_ticket_funding_stage` · `finance.fn_prepaid_escrow_ttl_hours` |
| The payer takes ONE prepaid stage of a ticket back while the ticket has not reached it (Decision #556 (d)): whole and fee-free to the paying wallet — `ReservationRefund`; behind the money switch (503 off), 403 for someone who may not fund it, 409 once the stage is no longer only prepaid. The board's prepaid marks read `projects.get_project_prepaid_stages` (anyone on the project, ids only, through `ticketBillingFacts`) | `POST /api/finance/escrow/reservation` (`ReservationRefundBodySchema`: `{ project, ticket, stageId }`) | `StageFundingBackendService.refundReservation` (`stage-funding.ts`) | `projects.refund_ticket_stage_reservation` → `finance.fn_refund_ticket_reservations` |
| Top a wallet up by card | the wallet's `top_up` action (`POST /api/wallet/action`) — the only door; the standalone `/api/finance/topup/intent` was retired with no caller | `WalletBackendService.topUp` → `createTopUpIntent` | the same three |
| Payout account (Connect) onboarding | `POST /api/finance/connect/onboarding` · `GET …/refresh` (Stripe's `refresh_url`) · `GET …/return` (`return_url`) · `GET …/status` | `startConnectOnboarding` · `refreshConnectOnboarding` · `connectStatus` | `payout_account_for` · `record_payout_account` · `sync_payout_account` (service role) |
| Identity (Level-2 KYC) | `POST /api/finance/identity/session` | `createIdentitySession` | `begin_identity_verification` · `attach_identity_session` · `abandon_identity_verification` |
| The webhook | `POST /api/finance/webhooks/stripe` | `handleStripeWebhook` | `settle_card_payment` · `record_card_payment_failure` · `apply_identity_event` · `record_transfer_created` · `record_transfer_reversed` · `record_bank_payout` · `record_dispute_opened` · `record_dispute_updated` · `record_dispute_closed` · `record_charge_refunded` · `record_refund_event` (service role) |
| An operator's card refund (FBP MR3; Decision #464 (A)): a payment on `finance.v_ops_unledgered_payments` or a top-up its wallet still holds, from `/admin/ledger`, after a sign-in in the last 10 minutes; recorded first, then `refunds.create` under the row's key (`cardRefundIdempotencyKey`), the `re_…` bound once; the money moves only in `charge.refunded`, and `refund.failed` gives it back | `GET` · `POST /api/finance/payments/[id]/refund` (404 for anyone but an operator) | `CardRefundService.quote` · `.refund` (behind the money switch) | `quote_card_refund` · `begin_card_refund` · `record_card_refund_attempt` (operator doors, `security.is_admin()`); `read_unledgered_payments` for the ledger section |

- **Order of every user-initiated call:** gate (signed in → 401; then the money switch,
  `FINANCE_BACKEND_LIVE` → else 503 "Payments are switched off on this server." from
  `services/finance/money-gate.ts`, the one chokepoint every internal money move passes too; then a
  well-formed key → else 503 "… isn't connected in this environment") → **record the request**
  through a user door (authorised by `auth.uid()`; the escrow amount is computed by the database) →
  call Stripe with an `Idempotency-Key` derived from that row → **bind** the Stripe object to the
  row, write-once.
- **Identity and payout verdicts are processor-only.** `apply_identity_event` (claimed as
  `stripe:<evt_id>`) and `sync_payout_account` are the only writers of a case's decision, a payout
  account's status and the profile's `kyc_status` / `kyc_verified_at` / `payout_ready` cache; a
  verified case never regresses. Proven by `supabase/probes/identity_payout_doors.sql`.
- **Only the webhook settles.** A card payment becomes money only on the signature-verified
  `payment_intent.succeeded`, which credits the wallet (`topup`) and — for an escrow lock — runs
  `projects.fund_stage` **as the payer who authorised it** (`request.jwt.claim.sub` set to the row's
  `created_by` inside the definer), in a subtransaction: a lock refused at settlement never rolls back
  the credit.
- **A settlement is acknowledged only with its ledger row (Decision #200).** `settle_card_payment`
  returns `transaction_id` on every outcome it completes; a lock or order refused after the credit
  leaves the payment `settled_unapplied` (with `unapplied_reason`) and the payer is told the funds are
  in their wallet. A success it cannot credit YET (no payment bound to the intent) releases its
  event claim, so the webhook answers 5xx (`requireLedgerRow` in `stripe-webhook.ts`) and Stripe's
  retry is processed, not replayed — as does any settlement that failed for a transient reason (the
  call raised and rolled its claim back). A success whose amount / currency can NEVER match its
  payment is deterministic, so it is not retried: the claim is completed with
  `reconciliation = 'settlement_mismatch'`, the webhook answers 2xx, ONE `ops.log_entries` error row
  and a WARNING are written, nothing is credited, and redeliveries replay that outcome. A card
  captured for a business that is now archived is handled the same way under
  `reconciliation = 'business_archived'` — an archived business takes no money in (Decision #248 (k)).
  A `payment_intent.succeeded` without `metadata.projective_payment_id` was not created by Projective
  and is acknowledged as ignored. `finance.v_ops_unledgered_payments` (service role) lists any settled
  payment without its ledger credit, and every `settlement_mismatch` / `business_archived` still
  awaiting a human.
- **Every processor door is idempotent on the Stripe event id** (`stripe:<evt>` in
  `finance.idempotency_keys`, claimed in the same transaction as the effects). Handled events: the
  list under Webhooks above, which is `HANDLED_STRIPE_EVENTS` plus `HANDLED_STRIPE_THIN_EVENTS`. A
  test-mode event on a live deployment (or the reverse) is acknowledged and ignored.
- **Code:** `packages/backend/core/stripe.ts` (lazy client, key-shape validation, webhook
  verification with Web Crypto) · `services/finance/{PaymentBackendService,live-payments,stripe-rails,stripe-webhook}.ts`
  · Zod SSOT `@projective/types/finance` (`payments.ts`). SDK `npm:stripe@22`, API version pinned
  `2026-08-26.dahlia`.
- **Phase 2** — withdrawals, saved cards, recurring deposits, the Income Smoother, dispute outcomes,
  thin events, business KYB and the browser surfaces — landed in Decision #126: see §1.2.

#### 1.2 What is implemented (Phase 2, 2026-09-30 — Decision #126)

The same two-door order as §1.1; the new database doors are `00001240_functions_finance_money_movement.sql`
(documented in `documentation/database/finance/Functions.md` → "Money movement after the fiat rails").

| Capability | Thin route | Fat method | Database doors |
| :--------- | :--------- | :--------- | :------------- |
| Withdraw to the payout account | `POST /api/wallet/payouts` (and the wallet's `withdraw` action) | `WalletBackendService.withdraw` → `PaymentBackendService.withdraw` | `begin_payout` (user) · `complete_payout` · `fail_payout` (service role) |
| Save a card (SetupIntent) | `GET /api/finance/cards/setup` (the publishable key for deferred Elements, Decision #152) · `POST /api/finance/cards/setup` · `POST /api/finance/cards/confirm` (and the wallet's `add_method` action) | `cardSetupConfig` · `createCardSetup` · `confirmCardSetup` | `card_owner_for` · `record_processor_customer` (user) · `record_saved_card` (service role) |
| Pay at checkout by card or express wallet | `POST /api/checkout/create` (`provider: "card"` · `"express"`) → `GET /api/finance/payments/[id]` | `CheckoutBackendService.create` → `createCheckoutCardPayment` | `ensure_purchase_wallet` + the §1.1 card doors + `attach_checkout_order` (user, Decision #153), then `place_wallet_order` — by the browser AND by `settle_card_payment`, under one key. A one-ticket line (Decision #166) settles inside it by `projects.fund_ticket` (an escrow hold from the topped-up wallet), not a sale |
| Recurring deposits | the wallet's `new_recurring` action; `pause_recurring` · `resume_recurring` · `edit_recurring` · `archive_recurring` on an existing rule, each through `update_deposit_rule` · `POST /api/finance/cron/deposits` (bearer `FINANCE_CRON_SECRET`, 404 otherwise) | `processDueDeposits` → `chargeScheduledDeposit` (`scheduled-deposits.ts`). A transient Stripe / network failure leaves the run unbound; the next sweep re-offers the SAME run (`retry`) under the same idempotency key `scheduled_deposit:<payment id>` for up to 23 h (then it is failed with an ops row, never re-sent past the key's life), so a period is neither lost nor charged twice. Only a declined card / required authentication counts against the rule | `create_deposit_rule` · `update_deposit_rule` (user) · `claim_due_deposit_rules` · `bind_scheduled_payment` (service role) |
| Stale payouts | `POST /api/finance/cron/payouts` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; R2 job `finance-sweep-stale-payouts`) | `sweepStalePayouts` | `fn_claim_stale_payouts` · `complete_payout` · `fail_payout` (service role) |
| Tax at checkout (Decision #490, CK4; built, `tax_collection_enabled` off) | `GET /api/checkout/session` and `POST /api/checkout/create` (the preview's calculation and the order on it) · `POST /api/finance/cron/tax` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; the `finance-tax-records` job, every 10 minutes) | `checkoutTaxFor` → `calculateTax` (the one Stripe Tax call; LEGAL LG8 sends a fee line tax-inclusive) · `sweepTaxRecords` → `syncTaxRecords` (tax transactions and reversals, idempotent on the order and the line) | `record_tax_calculation` · `tax_calculation_for` · `tax_records_due` · `record_tax_transaction` · `record_tax_reversal` (service role) · `place_wallet_order` / `place_on_account_order` (`p_tax_calculation_ref`) |
| Tax inside the platform's fees (Decisions #626, #649, LEGAL LG8; built, `platform_fee_tax_enabled` off) | the money doors' hooks (`fn_request_fee_tax` · `fn_reverse_fee_tax`) · `POST /api/finance/cron/fee-tax` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; the `finance-fee-tax` job) · `GET /api/finance/fee-statements/{month}/pdf` | `FeeTaxBackendService.sweep` → `calculateTax` (tax-inclusive) · `statementPdf` | `claim_fee_taxes` · `record_fee_tax` · `mark_fee_tax_unlocated` · `fail_fee_tax` (service role) · `get_fee_statement` (owner) |
| Payout schedules | the wallet's `set_payout` action (`finance.save_payout_schedule`) · `POST /api/finance/cron/payout-schedules` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; the `finance-payout-schedules` job, every 15 minutes) | `WalletBackendService.setPayout` · `runPayoutSchedules` → `sendScheduledRun` (`payout-schedules.ts`); each begun run's Transfer goes through the same send as a manual withdrawal (`payout_transfer:<payout id>`) | `save_payout_schedule` (user) · `fn_claim_due_payout_schedules` · `complete_payout` · `fail_payout` (service role) |
| Daily FX feed (ruling M5 (f), Decision #471, FBP DB17) | `POST /api/finance/cron/fx` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; the `finance-fx-hourly` job, :23 every hour, #577) | `FxService.refreshRates` — the provider adapter's rates (`fx-feed.ts`, exact decimal text, never a float) are checked (`checkFxFeed`: every display currency, every rate a positive `numeric(20, 10)` literal, the base at 1, an `as_of` not in the future) and recorded all or none; a refused or failed feed logs a `finance.fx` error, which alerts, and the last rates stand. The vendor is Open Exchange Rates (`openExchangeRatesFeed`, #573: `base=GBP`, the App ID only in the `Authorization` header, `timestamp` as `as_of`); `configuredFxFeed` is `null` while its keys are unset | `record_fx_rates` (service role) |
| Unsettled card payments (N1 recovery) | `POST /api/finance/cron/card-payments` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; the `finance-sweep-card-payments` job, every 15 minutes) | `sweepUnsettledCardPayments` — each leased payment is looked up at Stripe by its intent or `metadata.projective_payment_id`; a succeeded intent is settled under the claim `evt_sweep_<intent>` | `claim_unsettled_card_payments` · `settle_card_payment(…, p_payment_id)` (service role) |
| Income Smoother enrolment | the wallet's `enrol_smoother` action | `WalletBackendService.enrolSmoother` | `set_income_smoother` (user) |
| Verification console (`/settings/verification`) | `GET /api/finance/verify/status` · `POST /api/finance/verify/kyc` · `POST /api/finance/verify/kyb` | `verificationStatus` · `createIdentitySession` · `startKybOnboarding` | `my_verification_status` · the §1.1 identity + Connect doors |
| Force the earning gate open (development only — Dev Tools Context Switcher → Money → Earning gate) | `POST /api/finance/verify/force` (404 unless `DENO_ENV=development`) | `DevVerificationBackendService.forcePayoutReady` | `begin_identity_verification` · `attach_identity_session` (user, synthetic `vs_dev_…`) → `apply_identity_event` (service role, synthetic `evt_dev_…`) · `record_payout_account` (user, synthetic `acct_DEV…` when none exists) → `sync_payout_account` `verified` (service role). A synthetic account is not a Stripe account: withdrawals and Stripe status syncs refuse it |
| Dispute outcome | the snapshot webhook (`charge.dispute.closed`) | `handleStripeWebhook` | `record_dispute_closed` (service role) |
| Connect status sync | both webhooks (`account.updated`; thin v2 events) | `handleStripeWebhook` · `handleStripeThinWebhook` | `sync_payout_account` (service role) |
| Invoice / statement PDF | `GET /api/finance/invoices/[id]/pdf` · `GET /api/finance/statements/[id]/pdf` | `WalletBackendService.documentPdf` | RLS-scoped reads (`View invoices you are party to`) |
| Poll a pending escrow-lock card payment as a funding state (Decision #170) | `GET /api/finance/payments/[id]/status` → `{paymentId, status, lockStatus, funding}` (a top-up is a 404) | `PaymentBackendService.paymentFunding` → `paymentFundingState` (the one `deriveFundingState`) | RLS-scoped read of `finance.inbound_payments` |

- **A card or express checkout is a top-up, then a wallet order** (Decision #153 revises Decision
  #126 here). The processor charge tops up the PAYING account's wallet (created in the charge currency if
  missing), and the order is placed from the wallet under the checkout's OWN attempt key — by the browser
  once the signed webhook has credited the wallet, AND by `settle_card_payment` itself, as the payer, from
  the `checkout` the browser attached (`finance.attach_checkout_order`) before any intent existed.
  Whichever comes second replays, so the order exists even when the browser never returns, and a
  refused order leaves the money in the wallet with `order_error`. One charge path, one ledger. A saved
  card is charged in place — confirmed server-side, with a bank's 3-D Secure challenge answered in the
  browser by Stripe.js `handleNextAction` (`CardPaymentHandoff.confirmation`); a new card is entered
  through the Add-card form (a SetupIntent), never typed into the checkout.
- **Charged in the buyer's billing currency through a quote, else the listing's own** (Decision #435,
  superseding #153 (H); switched off by `fx_checkout_enabled`). The order total in the listings'
  currency (`originTotals`) is computed by re-reading the same basket in that currency through the same
  `toTotals` (`originTotalFor`), so the order's figure is one computation. When the billing currency
  (`billingCurrencyOf`, the Details step's country) differs, the session prices a conversion for
  exactly that total through the read-only door (`fx-quotes.ts` `previewQuote` →
  `finance.preview_fx_conversion`, which writes nothing) and `buyerCharge` is its `from_minor` in the
  billing currency, with the quote's labels (`CheckoutFxQuote`, `indicative` until locked); `?pay_in=`
  the order's currency, or a refused quote, leaves `buyerCharge` at the order total (`payIn` says
  which, and why). `create` locks the quote (`lockQuote` → `finance.quote_fx_conversion` with
  `p_expected_from_minor`) in the same request as the charge, at exactly the figure the buyer
  confirmed, or refuses `price_changed` naming the new one, which the page restates (Decision #730).
  The preview and the lock price through one helper (`finance.fn_price_fx_conversion`), so they agree
  while the rate stands. The processor is charged `buyerCharge` into the
  paying wallet in its currency, and the quote travels with the attached order (`fx_quote_id`), so
  `settle_card_payment` and the browser's order both convert exactly it. A live, unpaid PaymentIntent
  for another figure (a new quote or currency) is cancelled at Stripe before the new one opens
  (`cancelSupersededIntent`). On the order-currency path the checkout prints its figures in the
  display currency only and names the charge currency under the total (`Charged in USD`), with
  `settlement.rateLabel` and `asOfLabel` verbatim in the breakdown, so the client composes no FX
  (Decision #433). **A quote a card payment has already paid on is honoured past its window**
  (Decision #436): while the paying wallet still holds that money, the session offers it again
  (the first read of `previewQuote` and `lockQuote`, against `walletBalances`), `create` accepts it once expired, and it never
  starts a second card payment (a quote binds one). So a retry of an order that failed after the money
  arrived pays at the rate that was charged, as `place_wallet_order` and `settle_card_payment` already
  honour it.
- **The FX switch has a development override** (Decision #436). The Dev Context Switcher's
  `fxCheckout` axis travels as the `pj.dev.fx-checkout` cookie, which `readActor` honours only under
  `DENO_ENV=development` (`actor.fxCheckoutOverride`). `previewQuote` and `lockQuote` forward it to PostgREST as
  `x-pj-dev-fx-checkout`, read by `finance.fn_fx_checkout_enabled()`. `off` refuses from any caller,
  since it refuses only its sender, and the service answers it before any read. `on` loosens the gate,
  so it counts only where `security.platform_params.dev_overrides_honoured` is true, which only the
  local seed world sets: the server's environment and the database must both agree, because
  `preview_fx_conversion` and `quote_fx_conversion` are user doors PostgREST serves to any signed-in caller. Where it counts, it
  also quotes on the newest recorded rate whatever its age (a local database has no feed).
- **Funding a stage or a paid revision is charged in the payer's own currency too** (Decision #436).
  `GET /api/finance/escrow/quote` answers `funding` (`FundingCharge`) beside the stage quote, and
  `GET …/paid-revision/quote` answers it for one round. `fundingChargeFor` (`funding-charge.ts`)
  resolves the payer with the checkout's own reads (`resolveOwner`, `buyerDetailsFor`,
  `walletBalances`). When their billing currency differs it prices the conversion through the
  preview door, writing nothing; the figure is the same for the wallet and the card route, since the
  `funding` and `escrow_lock` quotes price identically. The payer's press sends the figure it showed
  (`expectedCharge`) and locks a fresh quote at exactly it in the same request as the charge
  (`lockFundingQuote`, Decision #730), else refuses 409 `price_changed` naming the new figure
  (`details.chargeMinor`, `chargeCurrency`), which the dialog restates for a second press: a
  `funding` quote the wallet route converts through `finance.fund_with_conversion`
  (`wallet-actions.fundEscrow`, `fundFromWallet`), or an `escrow_lock` quote whose `from_minor` the
  card is charged (`createEscrowLockIntent` / `createPaidRevisionIntent`), which
  `settle_card_payment` converts. Each door executes only its own purpose and a quote binds one card
  payment, so a retried card press finds the quote its payment is bound to by its attempt key.
  `?pay_in=` the project's currency charges its own amount. Only a stage that can be funded now, or a
  round that can be paid now, is priced.
- **Express wallets are Stripe's Express Checkout Element** (`provider: "express"`): mounted in
  deferred-intent mode for the `buyerCharge`, it shows whichever of Apple Pay, Google Pay and PayPal the
  device, browser and account allow (HTTPS required). Every wallet appears only on a registered payment
  method domain: `deno task stripe:domains` lists and, with `--apply`, registers the hosts in test mode,
  and the runbook (registering live domains, the device proofs and where they are recorded) is the
  providers spec §4.3 F. On confirm the server opens the PaymentIntent (automatic payment methods,
  matching the deferred Elements group); a redirect-based wallet returns to
  `/checkout/payment?pay=<payment>&attempt=<key>` and the page resumes that payment once
  (`features/checkout/core/express-return.ts`): the params leave the address first, and once the
  webhook has settled the payment the page opens the order the webhook placed, or places it under the
  attempt's own key when the browser got there first. The CSP is unchanged — the Element runs in
  Stripe's own frames.
- **Withdrawals debit first.** `begin_payout` debits the wallet (`payout`) before the Transfer is
  created, so money in flight cannot be spent twice; a definitive Stripe refusal credits it back
  (`payout_reversal`); a transient failure leaves the payout `pending` for `transfer.created` to settle.
  `paid` means the Transfer exists; Stripe pays the bank on its own schedule.
- **After the transfer (Decision #202).** A payout below `min_withdrawal_minor` is refused; a named
  destination must be the owner's active payout method. Every transfer carries the group
  `projective_payout_<id>` and its payout id in metadata. The stale sweep finds a stuck payout's
  transfer by that group (then by scanning the destination's transfers for the metadata) and completes
  it; with none it re-sends under the same idempotency key while Stripe still holds it (23 h), and
  returns the money after. `transfer.reversed` credits back only the newly reversed amount. A connected
  account's bank payout is resolved to the transfers it carried through its balance transactions
  (`payout` filter, `Stripe-Account` header — automatic payouts only) and recorded as `bank_status`;
  a restricted key needs Balance transactions (read).
- **Individual clients escrow too.** `finance.escrows.payer_user_id` (one payer column set, never two)
  lets a project with no client business be funded — by card or from the owner's wallet — and every
  release, refund and fair-exit split returns money to the wallet type the payer holds. Releases charge
  the stage commission by the pair's brackets, or the payer's negotiated rate (`finance-model.md` §1.1).
- **The smallest card charge (Decision #764).** `min_card_payment_minor` (£20) is the least a card is
  charged. A top-up or a wallet deposit below it is refused (`22023`). A purchase below it is charged the
  minimum: `begin_card_payment` and `attach_checkout_order` record the difference as
  `finance.inbound_payments.topup_remainder_cents`, which settlement leaves in the payer's wallet after
  the purchase is paid.
- **A lost dispute** refunds the still-frozen escrows to the payer's wallet, then debits the disputed
  amount from it (`chargeback`) as far as the balance covers; the rest is `unrecovered_cents` — the
  platform's loss. A won dispute returns the escrows to `held`.
- **Not built:** Income Smoother disbursement (enrolment and its fee are recorded; nothing buffers or
  pays out yet, so no fee is charged), the Instant Payout fee (undecided, #55(c)), clawing a LOST
  dispute back from escrow already released to a freelancer, passing Stripe's dispute fee on, stored
  PDFs (they are rendered per request), and a nonce-based CSP. (Payout schedules run since
  FINANCE_BUILD_PROMPTS DB4: `finance.fn_claim_due_payout_schedules`.)

#### 1.3 Test-mode verification and the smoke test (2026-10-10)

**Automated: `deno task smoke:stripe`** (`scripts/stripe-smoke.ts` + `scripts/stripe-smoke.sql`). Needs
the seeded local stack (`deno task db:reset`) and stripe-mock
(`docker run -d -p 12111:12111 stripe/stripe-mock`). It creates the escrow PaymentIntent and the payout
Transfer through the real `stripe-rails.ts` builders against stripe-mock, checks the webhook contract
in-process (missing/forged signature → 400 on both endpoints, unknown event → 200 `ignored`, wrong mode
→ `ignored`), then runs the ledger half as the real roles (`authenticated` with the payer's claims for
user doors, `service_role` for processor doors) in one transaction that is **rolled back**:

| Path | What it checks |
| :--- | :------------- |
| Decline (`4000 0000 0000 9995`) | `payment_failed` leaves the lock `pending`; `canceled` sets `lock_status = failed` with a reason; no money moves |
| "Less arrived than the stage needs" | the amount received is credited to the wallet; nothing is held; `lock_error` is readable by the payer under RLS (what `GET /api/finance/payments/[id]` returns to the polling UI) |
| "The stage no longer exists" | `project_stage_id` set NULL (the FK's `ON DELETE SET NULL`) → lock `failed`, the full amount is in the wallet |
| Success (`4242…`; `3155` after its 3-D Secure challenge) | `inbound_payments.lock_status = locked`, its `locked_escrow_ids` are `held`, credit + hold net to zero |
| Idempotency | the same event replayed and a second event for the same PaymentIntent both answer `replayed`; no ledger row, no balance change |
| Top-up | credited once; the replay is ignored |
| Payout | release credits the freelancer; `begin_payout` is refused until **both** halves of `fn_freelancer_payout_ready` hold (a verified payout account alone is not enough); then the payout goes to the verified account, `complete_payout` binds the Transfer, `transfer.created` is `applied` then `replayed`; the wallet is debited once |
| After the transfer (#202) | a withdrawal below the minimum is refused; a partial `transfer.reversed` credits only its part, once; a connected account's `payout.failed` is recorded (the transfer stands) and the owner told (a team's owner and each member who may withdraw, once, a replay nobody; FBP SV8), and a later re-paying `payout.paid` marks it paid; a stale pending payout is claimed with its destination; against stripe-mock, the grouped transfer, the sweep's lookup and the bank payout's balance-transaction read are well-formed, and a Connect-signed delivery verifies |
| Reconciliation | `finance.v_wallet_reconciliation` shows no drift |

stripe-mock serves no Accounts v2 (`/v2/core/accounts`), so the smoke records Connect onboarding through
its doors (`record_payout_account` → `sync_payout_account`), exactly as `account.updated` would.

**Manual: real test mode with the Stripe CLI.** The CLI signs every forwarded delivery with ONE secret
per `listen` session, so both webhook secrets take the same value locally.

1. `.env.local` (never committed): `STRIPE_SECRET_KEY=rk_test_…` (a restricted key is preferred) or
   `sk_test_…`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_…`, `FINANCE_BACKEND_LIVE=true`,
   `DENO_ENV=development`, `APP_URL=http://localhost:<port>`, no `STRIPE_API_BASE`.
2. `stripe login`, then forward both endpoints. `listen` forwards Connect events to `--forward-to`
   too; in the Dashboard, by contrast, `account.updated` for a connected account reaches only a
   destination whose events come from **connected accounts**, so production needs that destination in
   addition to the account-events one.

   ```bash
   stripe listen --forward-to localhost:<port>/api/finance/webhooks/stripe --forward-thin-to localhost:<port>/api/finance/webhooks/stripe-v2 --thin-events "v2.core.account[configuration.recipient].capability_status_updated,v2.core.account.updated"
   ```

   Copy the printed `whsec_…` into both `STRIPE_WEBHOOK_SECRET` and `STRIPE_THIN_WEBHOOK_SECRET`, then
   start `deno task dev`.
3. Card escrow: open a stage's lock (`POST /api/finance/escrow/intent`), pay with `4242 4242
   4242 4242`, `4000 0025 0000 3155` (approve the challenge) and `4000 0000 0000 9995`; watch
   `GET /api/finance/payments/[id]`. Replay a delivery with `stripe events resend evt_…` — the answer
   is `replayed` and no ledger row is added.
4. Connect: `POST /api/finance/connect/onboarding` → finish the hosted test onboarding (test data,
   `000-000` SMS code, `000000000` SSN digits) → `account.updated` and the thin capability event sync
   `payout_ready`. Withdraw from the freelancer wallet (`POST /api/wallet/payouts`).
   **Without `stripe listen`** (Decision #691), Settings → Verification still converges: the return
   from Stripe Identity and each "Refresh status" pull the session and the account from Stripe
   (`GET /api/finance/verify/status?sync=1`) and apply them through the same doors the webhooks use.
   Identity test outcomes come from the hosted flow's own test buttons (verified, or a failure code).
5. **Transfers need AVAILABLE platform balance.** A `4242` charge lands in the *pending* balance, so a
   test-mode Transfer right after it fails `balance_insufficient` (the payout is failed and the money
   returned to the wallet — correct, but not the path you meant to test). Fund the test balance first
   with a `4000 0000 0000 0077` charge (available immediately).

**Findings (2026-10-10).** Signature verification (raw body, 300 s tolerance, Web Crypto), event-id
idempotency (`stripe:<evt>` claimed in the same transaction as the effects), the 2xx-on-unknown rule, the
settle-only-on-webhook rule, the subtransaction that keeps a refused lock's money in the wallet and
the payout gate were verified by the smoke test; the checkout-via-top-up order placement (Decision
#153: both the browser and `settle_card_payment` place the order under one key) by code review only.
Fixed in this pass:
(a) nothing stopped a LIVE key outside production — the server now refuses to boot
(`assertStripeKeyAllowed`); (b) `record_transfer_created` matched the destination account by strict
`owner_type` while `fn_payout_destination` treats `user`/`freelancer` as one person, so a payout whose
Transfer call timed out (the 202 path, where `transfer.created` is the only closer) could be left
`pending` with the money debited — it now uses the same rule. Not exercised against real Stripe from
this machine (no test keys or CLI were installed): the hosted onboarding, the 3-D Secure challenge UI,
and the live `stripe listen` forwarding — run the manual steps above.

#### 1.4 Go-live runbook (PRD-F17, Decision #476)

**The check is `deno task stripe:preflight`** (`scripts/stripe-preflight.ts` over
`services/finance/stripe-preflight.ts`). It only reads: it checks the three event destinations, the
platform account, the settlement currencies in its balance and the connected accounts' payout
schedules against the code's own lists, prints a fix line for each failure, and exits non-zero if
anything fails. It never prints a secret. Activating the account, entering keys and creating
endpoints are a human's acts, in this order. The Dashboard detail for each step is in the providers
spec,
[§4.3 Setup runbook](../api/EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md#43-setup-runbook).

1. **Activate the account.** Use live mode on the GB platform account (Decision #423 (B)): business
   verification, the Connect platform profile and Identity (§4.3 B, C). The preflight's `platform`
   checks show activation.
2. **Add the settlement bank accounts.** Add one per currency in `SETTLEMENT_CURRENCIES`
   (`@projective/types/finance`), with GBP as the default. Set the platform's own payouts to
   **manual** (Settings → Payouts; #476 (a)). Set connected accounts' payouts to automatic (§4.3 B,
   item 3); the API cannot read that default (#476 (b)).
3. **Create the three event destinations** in Workbench → Webhooks. The account destination and the
   connected-accounts destination go on `{APP_URL}/api/finance/webhooks/stripe` (one destination may
   take events from both). The thin destination goes on `{APP_URL}/api/finance/webhooks/stripe-v2`.
   Pin each snapshot destination to `STRIPE_API_VERSION`. Copy the event lists from the preflight's
   "What the code expects" printout, which reads `HANDLED_STRIPE_EVENTS` and
   `HANDLED_STRIPE_THIN_EVENTS`.
4. **Store the secrets in the host's secret store, never in git.** That means the live key (a
   restricted key, §4.3 D), the publishable key, each destination's signing secret,
   `FINANCE_BACKEND_LIVE=true` and `DENO_ENV=production` (§Environment Variable Contract → Stripe).
   `STRIPE_PREFLIGHT_KEY` is optional: a second restricted key that only reads.
5. **Review the Radar and Connect onboarding settings**: Radar's rules for card payments, and
   Express branding, supported countries and support details (§4.3 B). The API cannot read them, so
   a human signs them off.
6. **Run the preflight in production.** A live key runs only under `DENO_ENV=production`, so run
   `deno task stripe:preflight` on the production host, or in a shell that holds exactly its
   secrets. It must exit 0. Rehearse on the hosted staging sandbox first: a local run fails the
   destination checks by design, because `stripe listen` forwards events without creating a
   destination.
7. **Run the Stripe reconciliation once on live**, after a small real top-up and its refund
   (`POST /api/finance/cron/stripe-reconcile` with the production `FINANCE_CRON_SECRET`; FBP MR5,
   Decisions #460, #600). Its run must read `clean`, or every item must be resolved with a note on
   `/admin/ledger`. A live key reconciles live mode only.
8. **Record the date in PRD-F17** (`readiness/PRODUCTION_READINESS.md`), with the preflight's
   output. That run flips the row to ✅.

### 2. Conferencing (Session Engine)

- **Architecture:** Freelancers connect their preferred conferencing tools via **OAuth** (e.g.,
  Google Calendar/Meet API, Zoom API) from their profile settings.
- **Room Generation:** Anything that creates a sitting or confirms a call queues one
  `scheduling.rooms` row, and `RoomBackendService` mints it on the host's connected account, writing
  nothing to a calendar (Decision #383, ruling R3). A person joins through `/meet/rom-…`, so a
  provider's link stays on the server until the moment of joining. A paid room's provider settings
  keep out whoever merely holds that link once it has left the server, and `rooms.guarded` records
  what the provider confirmed, which nothing but an operator's case reads (Decision #392).
- **Verification:** The system listens to server-to-server Webhooks (e.g., Zoom's
  `participant_joined`) to power the "Digital Handshake" attendance logs, and reads the provider's
  own record after the meeting. Every join and leave goes into `scheduling.presence_events`, and
  `fn_room_presence` derives time in the room from it (Decision #383 (b)).

### 3. The Integration & Plugin Platform (`integrations` schema)

Conferencing above is one consumer of a general **connector + plugin substrate**: the `integrations`
schema, redesigned 2026-07-25 from a calendar-only connection store into a generic
provider / consent / sync framework plus a plugin ecosystem. Full schema in
[`documentation/database/integrations/`](../database/integrations/Tables.md) and shapes in
`@projective/types/integrations`. This is a durable architectural spine, so its rules are pinned
here.

#### 3.1 Four systems, not one — the boundary that must never blur

The word "integration" spans four subsystems with **irreconcilable runtime and trust models**.
Conflating them (one "integrations" module for all four) is the mistake that cannot be undone
cheaply, so the boundary is drawn on **capability shape**, not on which vendor is involved:

| System | What | Runtime | Home |
| :--- | :--- | :--- | :--- |
| **Auth** | SSO / OAuth login | Identity federation, no token retained | **GoTrue** (`apps/web/features/auth/`) — _not_ this schema |
| **Infra** | Payments, geocoding | Server-to-server, platform-owned keys | Behind the service layer — _not_ this schema |
| **Connectors** | A user's stored authorization to act at a third party | Per-user OAuth, token vault, sync, webhooks | `integrations` (§3.2) |
| **Plugins** | Third-party code injected into the app | Sandboxed, capability-scoped | `integrations` (§3.4) |

The same vendor spans tiers (Google is Auth **and** a Calendar connector **and**, later, a plugin) —
so the **`(provider, capability)` pair**, not the provider, is the unit of architecture.
**Authentication ≠ authorization**: a user signed in "with Google" still grants a Google Calendar
**connection** separately, and that connection's token lives in the vault — never shared with the
sign-in flow.

#### 3.2 The connector substrate — designed so a 50th connector is a seed row

A generic framework, not per-vendor tables (`integrations.providers` + `user_connections` +
`connection_secrets` + `connection_sync_state` + `webhook_subscriptions` + `webhook_deliveries` +
`connection_audit`). The variability lives in `providers.auth_config` and adapter code, not the
schema.

- **Category vs. capability are two axes.** `providers.category` is the coarse UI family (one value);
  `providers.capabilities` (`provider_kind[]`) is the fine-grained thing a connection may _do_ and
  the **unit of consent** — a user may grant `calendar` but not `storage` at one vendor. Calendar
  sync and conferencing stay distinct (`INTEGRATION_SOURCES` vs. `CONFERENCING_PROVIDERS` in
  `@projective/types/scheduling`).
- **The connection is a state machine, not a token.** `pending → active → degraded → expired /
  revoked / disconnected`. The settings UI surfaces **reconnect** for recoverable states — a dead
  token that silently stops syncing is the classic connector-platform support fire.
- **Multiple accounts per vendor.** The unit is `(user, provider, external_account_id)`, so a user
  can connect a personal and a work Google without a later migration.
- **The token vault is split and enveloped.** Secrets live in `connection_secrets` (a separate
  table, **no policy, no view, service-role only**) under **envelope encryption** — a per-row data
  key wrapped by the `ENCRYPTION_KEY` env, which `key_id` names (Decision #343, ruling C4 (c)).
  A rotation re-seals every row under the new key while the old one still opens (§The token vault).
  `user_connections` itself is definer-only; clients read `v_my_connections`, which cannot project a
  token. Safety is **structural, not a policy**.
- **Webhooks are a distributed-systems problem.** Provider push channels are registered rows with a
  first-class `expires_at` a cron re-registers before it lapses; inbound pushes dedupe on
  `webhook_deliveries (provider_slug, external_delivery_id)` and record signature verification. Same
  idempotency discipline as `comms.delivery_events`. A calendar push only marks its calendar due, so
  a replay is harmless with no row.
- **Integration strategy is recorded per provider (`broker`).** **Calendar and conferencing →
  direct** (Decision #383, ruling R1): Google Calendar and Meet, Microsoft Graph and Zoom, with no
  third party holding a connected calendar's tokens. **Storage/developer → direct** (a unified file
  API is too leaky). **CRM long tail → a unified broker (Merge)** where adapter-per-vendor stops
  paying off. A broker is **always wrapped behind our own adapter interface**, so it stays a
  replaceable implementation detail.
- **Sync is two one-way flows (Decision #383, ruling R3).** `sync_direction` defaults `inbound`:
  busy time read from a person's primary calendar. `bidirectional` adds a separate Projective
  calendar holding their published events. The calendar read and the calendar written never overlap,
  so there is no echo to suppress and no conflict to resolve, and an edit made at a provider never
  moves a Projective event. A time moves only through the reschedule negotiation.
- **Capability checks never touch credentials.** `fn_has_capability(user, kind)` /
  `fn_conferencing_provider(user)` return a boolean / a slug. A NULL provider is a **normal** answer —
  a user who connected nothing is still bookable (falls back to a manual link; there is no platform
  room, Decision #383, ruling R2).

#### 3.3 The connector runtime: Fresh routes plus pg_cron `http` jobs

The schema is the durable half. The runtime runs in the app, not in Edge Functions (Decision #343,
ruling C4 (a)): `IntegrationsBackendService` behind Fresh routes, `http` jobs in
`ops.scheduled_jobs`, and one definer in `00001500` per transaction, because each of these has a
network call in it that no database transaction can hold open.

- **The consent handshake** (`/api/integrations/start`, `/callback`): authorize → callback → envelope
  encrypt → one transaction for `user_connections`, `connection_secrets` and the audit line.
- **A proactive token-refresh scheduler** (`integrations-refresh-tokens`): refresh _before_ expiry,
  not lazily on 401 — Google tokens lapse if unused ~6 months, Microsoft and Zoom rotate on every
  refresh. A lease keeps a second run off a refresh token in flight, and the commit lands only over
  the token that run read, so a rotated token is stored atomically or not at all. `invalid_grant`
  moves the connection to `expired` and tells its owner.
- **Channel renewal** (`integrations-renew-channels`): each push channel is renewed a day before it
  lapses, and a third failure degrades its connection.
- **Key rotation** (`integrations-rewrap-secrets`): re-seals each vault row still under another key,
  under the refresh's own lease, so no refresh loses its tokens (§The token vault, CFG2).
- **One webhook route** (`POST /api/integrations/webhooks/[provider]`): verify, then dispatch, with
  the delivery claimed in `webhook_deliveries` inside the same SQL call as its effect. Presence goes
  to `SessionBackendService.handlePresenceWebhook`. A calendar push only marks its calendar due: no
  webhook ever calls a provider.
- **Calendar sync** (`CalendarSyncBackendService`; Decision #383, ruling R3). `integrations-calendar-sync`
  reads busy time from each calendar due: a full read of the window (a day back, 372 ahead), then
  incremental reads on the provider's cursor, and a full read again weekly, because an old event comes
  into the window with no change to report. A lapsed cursor (410) starts over from a full read. Busy
  rows are masked `scheduling.events` of kind `busy` with an empty `title`, which `get_free_busy` and
  both booking gates already read. What the entry says sits apart in
  `scheduling.connected_event_details`, which has no client grant: `scheduling.get_own_event_details`
  answers the schedule's owner alone, the personal calendar folds it in, and a row with a
  `source_connection_id` refuses every host write (Decision #387). A provider's series stays one row
  per occurrence, as the provider expands it, so nothing that reads busy time changes; the read groups
  them into a master and its occurrences, the shape Projective's own series has.
  `integrations-outbound-sync` writes `scheduling.event_mirrors`, a `dirty_at`
  queue the triggers fill, to a separate Projective calendar made the first time a connection has
  something to put there. A copy carries a title, the time, the room's own `/meet` address and whether
  it blocks time (RFC 5545 TRANSP: Google's `transparency`, Graph's `showAs`; Decision #389), and
  nothing else: no agenda, location, attendee or provider link. An agreed discovery call goes out on
  the same queue, anchored on the call: an events row would hold its own slot against a move and be
  editable as an entry.
- **Revocation** (`integrations.fn_revoke_connection`, which account erasure also calls): the secret
  row, the channels, the connection's busy rows and their details, its read cursor and its mirror queue in one
  transaction. The provider is told after it commits, best effort: its channels stop, the Projective
  calendar goes, and the grant is revoked.

Per-user and global rate limiting are still to come. See
[`integrations/Functions.md`](../database/integrations/Functions.md).

#### 3.4 The plugin ecosystem — "Projective OS" (post-MVP, schema laid now)

Third-party code (Shopify/Figma/Obsidian-class) injected into governed extension points. Deferred by
roadmap, but the schema + the three retrofit-killing **seams** are laid down now so the later build
is not a rewrite (`extension_points`, `plugin_scopes`, `plugins`, `plugin_versions`,
`plugin_installations`, `plugin_grants`, `plugin_audit`).

- **The trust model is adversarial — Figma/Shopify, not Obsidian.** A plugin touches other people's
  client data and money, so third-party code **never runs in the host origin**. UI injects via a
  **sandboxed cross-origin iframe** (`plugin_versions.bundle_url` on a separate origin, SRI-pinned by
  `bundle_integrity`) talking to the host over a typed `postMessage` bridge, or via a **declarative
  (Block-Kit-style) descriptor** the host renders with `@projective/ui`. **Shadow DOM is a styling
  boundary, not a security one** — it is never the isolation mechanism.
- **Every data touch is capability-scoped.** `plugin_scopes` is the permission vocabulary (as data),
  a version's manifest requests a subset, the user consents (`plugin_installations.granted_scopes`),
  and a server-side **Plugin-API mediator** enforces it via `fn_plugin_has_scope` on every call — a
  plugin never touches the DB directly. This is the **same consent machinery as connection scopes**:
  a plugin is a first-party OAuth client with extra UI rights.
- **The three seams that make it retrofittable are already true today.** (1) The thin-routes /
  fat-services boundary — an island calling `/api/*` is indistinguishable from a plugin calling
  `/api/*`, so **anything a plugin could call already goes through the HTTP API**, never a direct
  service import. (2) `extension_points` mirrors the app's own URL-keyed slot resolvers
  (`channelHeaderFor`, `laneFor`, `middleNavFooterFor`) — first-party and plugin slots share one
  registry. (3) The token-only, BEM design-system contract is what makes the declarative plugin-UI
  tier possible (plugins emit `@projective/ui` descriptors, not arbitrary CSS).
- **Not built now:** the SDK/CLI, GitHub-repo plugin loading, the review/publish pipeline, the
  marketplace, revenue share. All post-PMF. **AI workflows/automation agents** ride the _same_
  capability-scoped Plugin API — an agent is a `headless` plugin with programmatic scopes.

#### 3.5 Agent-authored messages — the roadmap (NOT BUILT; Decision #155)

No autonomous agent, agent workflow or agent identity exists in code or schema, and none is to be
built ahead of this plan. When agents arrive they act FOR a person and are attributable to them:

- **One actor axis on a message.** `comms.project_messages` (and `comms.dm_messages`) gain
  `actor_kind text NOT NULL DEFAULT 'human' CHECK (actor_kind IN ('human', 'agent_assisted',
  'autonomous_agent'))`, edited in place in `00000016` with its `@projective/types` schema and
  `database/comms/Tables.md` in the same change (root `CLAUDE.md` §1). `sender_user_id` stays the
  accountable, delegating PERSON in every case — there is no synthetic agent user — and a nullable
  `actor_plugin_id → integrations.plugins(id)` names the agent.
- **Agents are `headless` plugins.** A procurement bot or a delegated assistant is an
  `integrations.plugins` row with `runtime = 'headless'` (the enum value exists today), installed
  and consented like any plugin, its every write mediated by `fn_plugin_has_scope` — never a direct
  database client.
- **Indicated, never disguised.** Every message reader (the feed, inbox previews, notifications)
  renders a non-`human` row with a Meta-register indicator ("Sent by an assistant", with the plugin's
  name on demand) — never a pill (DESIGN_SYSTEM §B.11) and never omitted. The PII mask, the reply
  guard and the edit window apply unchanged, because they govern the words, not the author.

_The `integrations` connection store was originally described under Conferencing §2.1 (2026-07-24);
this §3 supersedes and generalises it — Conferencing is now one consumer of §3._

### 4. Discovery & courtesy calls (`scheduling` schema, 2026-07-24)

Migrations `20260724100000`–`20260724104000` add the twelfth schema, `scheduling`, and with it the
pre-engagement booking layer. See [`PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) §Discovery &
Courtesy Calls for the business rules and
[`documentation/database/scheduling/`](../database/scheduling/Tables.md) for the schema.

- **Why a new schema.** `@projective/types/scheduling` has described itself as a read projection
  "over the eventual `scheduling.*` tables" since 2026-07-21, but the schema did not exist. This
  materialises it. `projects.session_events` / `cohorts` / `session_attendance` remain the SSOT for
  a **paid Session Service's delivery** and are untouched; a `scheduling.events` row may *mirror*
  one for calendar rendering via `source_session_event_id`.
- **The booking rules live in the database.** They protect a person's calendar and (for a paid
  call) their money, so they are enforced where RLS is. `scheduling.fn_call_request_refusal` returns
  **NULL or a reason code**, and the *same* function backs both the pre-flight UI check and the
  `BEFORE INSERT` trigger — so the two can never drift, and a hand-rolled PostgREST insert cannot
  bypass the gate. The legal-transition matrix is likewise a trigger, not a policy.
- **Enforcement skips service-role.** Both triggers no-op when `auth.uid()` is NULL: webhooks,
  sweeps and backfills own the rules in their own layer. The triggers guard the *client* path.
- **Shape is public, content is not.** A published schedule exposes its bands, blackout **spans**
  and occupied **spans** to `anon` — a visitor must see when someone is free to book them — and
  nothing else about what occupies it. Since 2026-09-28 a visitor reads no `scheduling.events` or
  `blackout_dates` row at all: occupancy comes only through the definer `scheduling.get_free_busy`
  (bare start/end pairs) and blackouts through `scheduling.get_public_blackouts`, which masks a
  label to `Unavailable` unless the owner opted in (`label_is_public`) — because a row policy cannot
  mask a column, and the one that stood there handed a guest every busy block's title and every
  private label. A schedule is public only while its owner's profile is visible too
  (`fn_schedule_is_public`), and an event's meeting room is withheld from every client role at the
  column level and read by its parties through `scheduling.get_event_rooms`. See
  [`documentation/database/scheduling/Policies.md`](../database/scheduling/Policies.md).
- **A discovery call is a `booking`, not a tenth `CalendarEventKind`.** Adding a kind would break
  the shipped calendar engine's exhaustive `Record<CalendarEventKind, …>` maps, turning a data
  change into a design-system change (root `CLAUDE.md` §3).
- **⚠️ Paid calls have no escrow path yet.** `finance.escrows` requires `project_stage_id` NOT NULL,
  so a standalone 1-1 paid call between an individual client and a freelancer has no legal escrow
  row. (The payer is no longer the blocker: since Decision #126 `payer_business_id` is nullable and
  `ck_escrows_one_payer` admits an individual `payer_user_id` instead — re-confirmed in Decision #165.) `discovery_calls.escrow_id` is nullable and set only when a
  call attaches to an already-funded stage. Relaxing those columns (a **protected** table) or
  auto-provisioning a session-format micro-project both need human sign-off — flagged, not chosen.

---

## Testing Protocols

Testing is mandatory. A test registers through `test` from `@projective/testing` (Decisions #756,
#758), so one file runs under `deno test` (the gate, `deno task test:unit`) and under Vitest on Node
(`deno task test:node`, not a gate). Under Deno, `test` is `Deno.test` itself, bound, so reports
keep each test's own file and line. Under Vitest it calls the global `test`: `ignore` maps to `skip`
and `only` to `only`, and the two sanitizer options are dropped. A test's context offers `step`,
which Vitest runs inline, in order. `test.denoOnly(...)` keeps an assertion only Deno can make,
skipped on Node with its reason. Assertions stay on `@std/assert`, and stubs and fake time on
`@std/testing`. A test reaches files, child processes and the environment through `node:fs`,
`node:child_process` and `node:process`, never `Deno.*`. A helper that loads a module from
rewritten source (a stylesheet's importer swapped for a stub, a build flag fixed) takes its
specifier from `sourceModule(source, language)`: a `data:` URL under Deno, and under Vitest a file
in `node_modules/.projective-testing/` that Vite transforms, since Node runs no TypeScript from a
`data:` URL (RT8). `runner` names the runner, for such a helper only. A test that reads rendered
HTML matches what the markup means, not one serialisation of it: on Deno `apps/web` compiles JSX
with `precompile`, and the automatic runtime writes an empty attribute bare (`alt`) and a true
`data-*` as `="true"` (Decision #756 (G)(4)(a)).

- **Controllers (Routes):** Integration tests using mock HTTP requests to verify correct status
  codes and Zod payload validation.
- **Services (Logic):** Unit tests that mock the Supabase client to ensure financial math (Escrow
  splits) and Workload Intensity ($W_i$) algorithms are flawless.
- **Islands (UI):** DOM testing using Preact Testing Library to verify that signal changes correctly
  update the DOM without full re-renders.
- **Database (SQL probes):** every `supabase/probes/*.sql` asserts a database invariant (RLS, grants,
  money doors, lifecycle guards) and raises `PROBE FAIL: …` when it breaks. `deno task test:probes`
  (`scripts/probes.ts`) runs them all, one at a time, through
  `docker exec supabase_db_Projective psql` with `ON_ERROR_STOP=1` forced. It prints PASS / FAIL /
  SKIP per probe and exits 1 if any probe fails. Probes roll back, so the task is safe against a
  shared local database. The concurrency probes commit (they are gated on `-v disposable=1` or
  `probe.allow_commit`), so they are skipped unless `--disposable` is passed.
  `deno task test:probes:fresh` is the full gate: `db:reset`, then every probe including the
  committing ones. Run it before merging a migration, RPC or policy change. It is not part of
  `deno task test`, because it needs Docker and a seeded stack. There is no CI pipeline yet; when
  one exists, it runs `test:probes:fresh` against a throwaway stack. `name` arguments filter by
  probe file, and `--verbose` prints a failing probe's full output.
- **Browser (e2e):** Playwright specs (`npm:playwright-core`) in `apps/web/tests/e2e/` drive a
  RUNNING server, and each task's `$comment` in `deno.json` names the launch config it needs; none
  is part of `deno task test`. `test:e2e` runs the catalogue, contact and landing suites,
  `test:e2e:public` the public routes, and `test:e2e:funding` the ticket-funding path (PROJECTS TK2,
  Decision #557) on the LIVE local database with Stripe TEST keys, on a fresh `db:reset` (it re-runs
  on the same database). A live-path spec inserts its fixtures through `docker exec … psql`, signs in
  through `/api/auth/login` (and `/api/context/switch` to act for a business), and checks money in
  the database, not on the page. With no `stripe listen` running, the funding spec forwards its own
  PaymentIntents' events to `/api/finance/webhooks/stripe`, signed with `STRIPE_WEBHOOK_SECRET`; a
  live key stops it. `E2E_SHOTS` captures every step at 1440 and 390 px, light and dark. On a
  checkout other sessions are editing, start the server with file watching off: a save elsewhere
  makes Vite reload the page under a running spec.

---

## Deployment & environments

Binding rules for every hosted environment (Decision #512, ruled 2026-12-11). The steps that carry
them out are [DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md); OPS7 executes them on staging.

- **Two hosted projects, never one shared.** Staging (UAT: Stripe test mode, its own Vault, keys,
  webhooks, VPC and safety node) and production (live), each a Supabase project in eu-west-2
  (London) with the app beside it on DigitalOcean App Platform (`lon`) and the safety node a
  Droplet on the same VPC. Production is created at the PROD gate.
- **One artefact.** The image the repo's `Dockerfile` builds: `deno task build`, then
  `deploy/server.ts` under the permission set of §Runtime & API Security, pushed once, pinned by its
  digest and promoted from staging to production unchanged. It holds no environment: the host
  receives the env file `deno task deploy:check` passed, through `deno task deploy:spec`. Deno is
  pinned by tag and digest and re-pinned monthly (its security releases end around October 2027,
  #512 (j)).
- **Liveness is not health.** The platform polls `GET /api/healthz` (`deploy/liveness.ts`,
  answered before the app, touching nothing); the uptime monitor polls OPS5's heartbeat
  `GET /api/ops/health` (§Alerting & health).
- **Schema delivery.** A hosted database is built from `supabase/migrations/` once, by `db push` on
  its empty project. After that a schema change reaches it only as a reviewed release delta
  (`supabase/releases/`, `release:guard`, a backup first, one transaction, re-diffed to empty), and
  a linked project is never `db reset` (root `CLAUDE.md` §1, guardrails §1).
- **No development data outside local.** A hosted project never runs `supabase/seeds/*.sql` or
  uploads `supabase/seed-assets/`: never `db push --include-seed`, never `seed buckets` (#512 (h)).
  The `00005xxx` reference rows and the job registry do run.
- **The preflight.** Nothing deploys unless `deno task deploy:check --env-file <host env> --target
  <target>` exits 0. Stripe's account and endpoints are `deno task stripe:preflight`'s (§Stripe 1.4);
  the Vault's bearers are `deno task cron:vault --check`'s (§Scheduled jobs).
- **Backups.** Production: PITR, 7 days; staging: the Pro plan's daily backups; the private Storage
  buckets copied nightly (OPS9); every copy kept at most 30 days (§Backups, restores and the erasure
  replay). Restore drills run on staging only.
- **Per-IP limits need the edge's client address.** Behind App Platform every caller's socket peer
  is the platform's router, so `clientKey` must read the edge's own client-address header before
  testers reach staging (OPS8; Decision #296 (F)).

## Environment Variable Contract

The application relies on a strict set of environment variables. The canonical scaffold is
[`.env.example`](../../.env.example) at the repository root, which uses exactly these keys.

> **Two value conventions, and they are not interchangeable.** Every secret is `XXXX-XXXX` (root
> `CLAUDE.md` §6 — a real key is never committed). Every `*_BACKEND_LIVE` gate carries its literal
> **default, `false`**, because it is a boolean parsed by `serverEnv()` as
> `(value ?? "false").toLowerCase() === "true"` — an `XXXX-XXXX` there is not a redacted secret, it is
> a value that silently parses as `false` while *looking* configured. One deliberate exception: the
> three Turnstile keys carry Cloudflare's published always-pass **test** keys, because a placeholder
> secret would make the local GoTrue refuse every sign-in; the app refuses test keys outside
> development, so a copied file fails closed (Decision #447).

> **Where real values go.** `apps/web/main.ts` loads exactly two files from the repo root —
> `.env.local` first, then `.env` (`@std/dotenv` `export: true` never overwrites, so the first file
> and the process environment win). `.env.development` / `.env.production` are **not** loaded by the
> app. Secrets belong in `.env.local`. **`.env.example` is the only committed env file**: `.env`,
> `.env.local`, `.env.development` and `.env.production` are git-ignored and untracked
> (Decision #125(i)), so a fresh clone starts by copying `.env.example` to `.env.local`. No
> `deno task`, script or CI job reads a tracked env file. The Supabase CLI resolves `env(...)` in `supabase/config.toml`
> (Google sign-in, Twilio, Apple, S3, GoTrue SMTP, the Turnstile secret) from the process environment and the dotenv files it finds in
> `supabase/` and the repo root, `.env.local` included.

> **Share mode (`deno task share`, `scripts/share.ts`).** Serves the production build on loopback
> behind a Cloudflare quick tunnel for external testers. The script passes the server an untracked
> `.env.share` (git-ignored, optional) as process environment, so its keys beat `.env.local` / `.env`
> for that server only, and then sets `APP_URL` to the app tunnel and `SUPABASE_PUBLIC_URL` to a
> second tunnel in front of a storage-only proxy. Browsers reach Supabase only through storage URLs
> (public reads, signed reads, signed uploads); the proxy forwards exactly those routes, strips
> `authorization` / `apikey`, and never exposes Kong, whose local service-role key is a published
> default. `SUPABASE_URL` and every secret stay on 127.0.0.1.

> **Outbound email — Resend, off until it has a key (Decision #57(f), #151, #391).**
> `packages/backend/services/mail/transport.ts` is the only seam mail leaves through. `RESEND_API_KEY`
> (a `re_…` key; the placeholder counts as absent) and `MAIL_FROM` turn on one `fetch` to Resend, with
> no dependency. With no transport, development logs a `[dev mail]` line carrying the link and reports
> `delivery: "logged"`; under `DENO_ENV=production` nothing is sent, a warning is logged WITHOUT the
> address or the token, and `delivery` is `"unavailable"`. `mailCanLeave()` is what a surface asks
> before it offers anything that needs an email, so production with no key offers no such thing.
> `APP_URL` builds every link, so it must be the public origin anywhere deployed. GoTrue's auth mail
> goes through the same provider (Decision #448): `SUPABASE_AUTH_SMTP_PASS` (the Resend sending key)
> and `SUPABASE_AUTH_SMTP_ADMIN_EMAIL` (the bare address inside `MAIL_FROM`) are read only by
> `supabase/config.toml` `[auth.email.smtp]`, which stays off locally; hosted, they are entered in the
> Dashboard (§Authentication & Identity). The same transport is the notification dispatcher's email
> channel (COMMS NT3): `RESEND_WEBHOOK_SECRET` (`whsec_…`, Svix) verifies
> `POST /api/comms/webhooks/resend`, and the route refuses every delivery while it is unset or the
> placeholder. A hard bounce suppresses the address for every category, and a complaint or a
> one-click unsubscribe (`/api/comms/unsubscribe`) suppresses it for Marketing only
> (§The Notification Engine); the unsubscribe also turns the person's Marketing email off, and
> turning it back on in Settings lifts it (Decision #627). `MAIL_FROM_INVITES` is the sender of mail to somebody with no account
> (calendar guests, `inviteTransport()`), on a subdomain of its own such as
> `Projective <invites@invites.<domain>>`, so invitations a host abuses cannot hurt sign-up mail
> (Decision #391 (n)); unset or the placeholder, that mail is from `MAIL_FROM`. Optional everywhere.

> **Web Push — VAPID, off until it has keys (COMMS NT4).** `VAPID_PUBLIC_KEY` (the base64url raw
> P-256 point, 65 bytes), `VAPID_PRIVATE_KEY` (its base64url scalar, 32 bytes) and `VAPID_SUBJECT`
> (`mailto:` an operator mailbox, or an `https:` URL) are app env, read by `core/env.ts`. All three
> well formed (a placeholder counts as absent) register the dispatcher's push transport; otherwise
> push deliveries wait `pending`, `GET /api/notifications/push/config` answers 404 and Settings
> offers no device control. The public key is public by design and served by that route; the
> private key never leaves the server. Never rotate the pair casually: every subscription is bound
> to the public key, so a rotation re-subscribes every device (EPI §8.2).

> **`DENO_ENV` — unset means production (IW-M1 / K10).** `serverEnv().appEnv` and the web layer's
> `apps/web/utils/app-env.ts` (through `denoEnv()`) both read a missing `DENO_ENV` as `production`. Every development-only
> switch (the Dev Context Switcher's server-side cookies, stub token trust, simulations, the
> relaxed CSP, insecure cookies on plain HTTP) therefore needs `DENO_ENV=development` by name, so a
> deploy that forgets the variable fails closed. `deno task dev`, `deno task dev:mock` and
> `deno task test:unit` set it themselves (LD4); `deno task serve` / `start` set nothing and run as
> production.

> **`USE_MOCKS` — no database (LD3, PRD-B4).** The master switch over every `*_BACKEND_LIVE` gate,
> one-way: it can only take a domain off the database. `true` (`deno task dev:mock`) means no
> request reaches Supabase. Every `isXBackendLive()` predicate reads false, so a gated domain takes
> its fixture road, and every client factory in `core/supabase.ts` (`getUserClient`,
> `getServiceClient`, `getAnonClient`, `getOAuthClient`) and the raw storage fetch
> (`core/storage-stream.ts`) throws a typed `MocksForcedError`. A domain with no fixture road (an
> always-live one, or the ungated part of a gated one) answers its own 503 "isn't available in this
> environment", either up front (`useMocks()`, as `saved`, `quotes` and `ops` do) or from its catch.
> `routes/_error.tsx` shows any refusal no service caught as that 503, unlogged, never as a 500. So
> `dev:mock` runs with the database stopped. Which domain does which is
> `packages/backend/mocks/registry.ts`, one entry per service directory that reaches the database:
> its gate (or `null`, always live, and why), what the gate covers (`gated`), what reads live
> regardless (`ungated`: EXPLORE, CATALOGUE and FILES each gate only a slice), and whether it has a
> fixture road. `mocks/registry.test.ts` holds it to the code by scanning each directory for
> database calls and the predicate it consults, and fails on a dead flag. `core/data-source.ts`
> resolves a domain to `live` or one of three mock reasons and says what it then serves (`database`,
> `fixtures` or `unavailable`); `npm run data:where` prints it, every count computed.

> **Production never serves fixtures (LD4, PRD-B5, Decision #738).** A fixture road is for
> development and the tests. In production (`DENO_ENV=production`, or unset, above) a domain whose
> gate is off refuses rather than show demo data as real. `fixtureRoadAllowed()` in
> `core/fixture-road.ts` is the one rule, and each domain's chokepoint answers
> `fixturesRefused(domain)` before any fixture or stub row: a `503` whose `details` carry
> `reason: "fixtures_refused"` and the domain, with the message its registry entry names, so a page
> shows its own unavailable state (`/feedback` shows its board's error, never demo ideas). A helper
> with no result to carry it in throws `FixturesRefusedError`, which `routes/_error.tsx` shows as
> that 503, unlogged. A road a caller pins (a test's `source` or `live` dependency) is taken as
> given. Contact and Newsletter keep their own production refusals, now read from the same rule. A
> neutral empty answer (a `null` or `[]` its caller already reads as "nothing") shows no demo data
> and is left alone. Every registry entry with a fixture road records its ruling in `production`:
> `refuses`, with its message, or `serves`, with why that answer is honest. Three serve: editorial
> (its authored rows are the real content), files (the "not checked" verdict, never a false safe)
> and logging (the console is the host's log drain). Marketing refuses, so `/about` hides its
> figures rather than print the seed's. `mocks/production-roads.test.ts` holds every refusing
> domain to a 503 with `DENO_ENV` production or unset and to no refusal in development, and fails
> on a fixture road with no ruling. `deno task test:unit` runs as development, like the dev tasks;
> a test of production behaviour sets `DENO_ENV` itself, and a bare `deno test` of a fixture test
> without `DENO_ENV=development` is refused.
>
> **The boot report.** In production `apps/web/main.ts` calls `reportDataSourcesAtBoot()`
> (`core/data-source.ts`). It prints `describeDataSources()`'s table, one loud `[data] WARNING`
> per gate that is off (which domains then answer 503 and which still serve an honest answer), and
> a warning when `USE_MOCKS` is on or Supabase is not configured. It never refuses to boot: a gate
> left off is a rollout state, not a fault, and the refusals already keep fixtures off every page.
> Development prints nothing.

**Who reads each name (CFG1, PRD-H4/H5).** `packages/backend/core/env-manifest.ts` lists every name
Projective knows, who reads it (the app, the Supabase CLI or tooling) and whether it is live or
planned by a named work order. `packages/backend/core/env-contract.contract.test.ts` holds
`core/env.ts`, `supabase/config.toml`, this section and `.env.example` to that list. A name one of
them adds or drops fails the test, and the failure names the key and the three places it belongs
in: the manifest, this section and `.env.example`. Runtime code under `apps/` and `packages/` reads
the environment only through `core/env.ts`; tests and scripts are tooling.

- **App, live**: every name the block below assigns, each read by `core/env.ts`. Beside
  `serverEnv()` it has single-fact readers for hot paths and guards: `denoEnv()`, `appUrlEnv()`,
  `supabasePublicUrlEnv()` and `schedulerBearerEnv()`. `appUrlEnv()` has no default, so an unset
  `APP_URL` leaves the CSRF guards trusting only a request's own origin, never `serverEnv()`'s
  localhost default. `schedulerBearerEnv()` reads only a live scheduler bearer, whatever name a
  registry row gives. The one fallback left is `SUPABASE_PUBLIC_URL` → `SUPABASE_URL`, a default
  between two distinct facts rather than an alias.
- **Supabase CLI, live**: `SUPABASE_AUTH_CAPTCHA_SECRET`, `SUPABASE_AUTH_SMTP_PASS`,
  `SUPABASE_AUTH_SMTP_ADMIN_EMAIL`, `SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN`,
  `SUPABASE_AUTH_EXTERNAL_APPLE_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OPENAI_API_KEY`,
  `S3_HOST`, `S3_REGION`, `S3_ACCESS_KEY` and `S3_SECRET_KEY`. Read only by an `env()` in
  `supabase/config.toml`, never by the app; `.env.example` groups them in its Supabase CLI block.
- **Tooling, live**: `SUPABASE_PROJECT_REF`, `SUPABASE_ACCESS_TOKEN`, `STRIPE_PREFLIGHT_KEY`,
  `CRON_APP_URL`, `CRON_VAULT_DB_URL`, `CRON_VAULT_DB_CA`, `PROBES_DB_CONTAINER`,
  `SMOKE_DB_CONTAINER`, `STRIPE_MOCK_URL`, `SHARED_STORE_TEST_URL`, and the browser walks' `E2E_AREAS`,
  `E2E_ARTIFACTS`, `E2E_BASE_URL`, `E2E_CHROMIUM`, `E2E_CONTACT_BASE_URL`, `E2E_DB_CONTAINER`,
  `E2E_DOCKER`, `E2E_IDENTIFIER`, `E2E_LANDING_URL`, `E2E_PASSWORD`, `E2E_PATIENCE_MS`,
  `E2E_PAYPAL_PATH`, `E2E_PUBLIC_BASE_URL`, `E2E_PUBLIC_BUDGET_BASE_URL`, `E2E_PUBLIC_ONLY`,
  `E2E_PUBLIC_VARIANTS`, `E2E_SHOTS`, `E2E_SITE_ORIGIN` and `E2E_STRIPE_PAYPAL`. Read by `deno task`
  scripts and test harnesses, never by the running app. An operator credential among them
  (`confine: "operator"`) stays in the operator's own env, and `deploy:check` refuses it on a host.
- **Planned**: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_MESSAGING_SERVICE_SID` (app,
  COMMS NT5, which also retires the CLI's Twilio token); `CLIENT_ADDRESS_HEADER` (app, required on
  both hosted targets, OPS8, the name its prompt suggests); `DELIVERY_SMOKE_ORIGIN`,
  `DELIVERY_SMOKE_SUPABASE_URL`, `DELIVERY_SMOKE_SERVICE_ROLE_KEY`, `DELIVERY_SMOKE_INBOX`,
  `DELIVERY_SMOKE_PHONE` and `DELIVERY_SMOKE_DISPATCH_SECRET` (tooling, the operator's own shell,
  COMMS CD2). Each sits commented in `.env.example`'s Planned block, naming its work order, and
  moves to the lists above in the change that builds it.

```env
# Application
DENO_ENV=development   # unset = production; the dev tasks set development
APP_URL=http://localhost:3000   # defaults to http://localhost:$PORT
PORT=3000                       # dev server port; per-machine overrides go in the untracked .env.local

# The shared cache tier's Valkey server (Decision #757; §The shared tier):
# rediss://user:password@host:port, DigitalOcean Managed Caching in LON1 on the app's VPC, set once
# the app runs on more than one instance. Unset (or placeholder) is the default and changes nothing:
# the tier is Deno KV where `--unstable-kv` opens it (`deno task serve`), none on the `vite` dev
# server, and an in-process store on Node. Server-only: the URL carries the password.
SHARED_STORE_URL=XXXX-XXXX

# Supabase (Database & Auth)
SUPABASE_URL=XXXX-XXXX
# Optional: the origin a browser reaches Supabase on, when it differs from SUPABASE_URL. Every public
# storage URL (avatars, banners, listing covers) is built from it (`core/storage-url.ts`).
SUPABASE_PUBLIC_URL=XXXX-XXXX
SUPABASE_ANON_KEY=XXXX-XXXX
SUPABASE_SERVICE_ROLE_KEY=XXXX-XXXX
# Legacy HS256 JWT secret, server-only: verifies an HS256 access token (`core/access-token.ts`). A
# project on asymmetric keys (the local CLI stack) verifies against its JWKS and needs none.
SUPABASE_JWT_SECRET=XXXX-XXXX
# Operator tooling only; the app never reads them. `deno task auth:parity` (scripts/auth-parity.ts)
# GETs the hosted project's auth config from the Management API (§Authentication & Identity,
# "Hosted auth runbook"). The ref is the project's 20-letter id. The token is a PERSONAL access token
# that acts as its owner on every project they can reach: an operator's `.env.local` only, never
# `.env` and never a deployed app's secrets. The Supabase CLI reads the same variable.
SUPABASE_PROJECT_REF=XXXX-XXXX
SUPABASE_ACCESS_TOKEN=XXXX-XXXX

# Authentication (OAuth) — SIGN-IN only; GoTrue owns this and retains no API token
GOOGLE_CLIENT_ID=XXXX-XXXX
GOOGLE_CLIENT_SECRET=XXXX-XXXX
# Google One Tap (Decision #665) — PUBLIC: the web client id Google Identity Services prompts with
# on /login and /join, handed to the browser by those page handlers. It must be a client whose ID
# tokens GoTrue's Google provider accepts (the client above, or one listed among its client ids),
# with the app origin among its Authorized JavaScript origins. Unset, the placeholder, stub auth or
# USE_MOCKS: no prompt, and /api/auth/oauth/one-tap answers 404.
GOOGLE_ONE_TAP_CLIENT_ID=XXXX-XXXX

# Bot mitigation — Cloudflare Turnstile (Decision #447). Cloudflare's published always-pass TEST
# keys, not credentials; outside DENO_ENV=development the app treats them as absent. The site key is
# public (served by a route); the secret is server-only, and GoTrue reads the same value as
# SUPABASE_AUTH_CAPTCHA_SECRET through supabase/config.toml [auth.captcha].
TURNSTILE_SITE_KEY=1x00000000000000000000AA
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
SUPABASE_AUTH_CAPTCHA_SECRET=1x0000000000000000000000000000000AA

# Outbound email and Web Push (the two callouts above): off until each has its keys.
RESEND_API_KEY=XXXX-XXXX
MAIL_FROM=XXXX-XXXX
MAIL_FROM_INVITES=XXXX-XXXX      # optional: the sender of mail to someone with no account
RESEND_WEBHOOK_SECRET=XXXX-XXXX
VAPID_PUBLIC_KEY=XXXX-XXXX
VAPID_PRIVATE_KEY=XXXX-XXXX
VAPID_SUBJECT=XXXX-XXXX

# Integrations (connection OAuth) — a SEPARATE consent that stores a long-lived API grant.
# Never share a client or a token store with the sign-in credentials above.
# Calendar sync + conferencing; each provider ships DISABLED until its credentials exist.
GOOGLE_INTEGRATION_CLIENT_ID=XXXX-XXXX
GOOGLE_INTEGRATION_CLIENT_SECRET=XXXX-XXXX
MICROSOFT_INTEGRATION_CLIENT_ID=XXXX-XXXX
MICROSOFT_INTEGRATION_CLIENT_SECRET=XXXX-XXXX
# The Entra tenant in the Microsoft identity URLs. `common` takes work, school and personal accounts.
MICROSOFT_INTEGRATION_TENANT=common
ZOOM_CLIENT_ID=XXXX-XXXX
ZOOM_CLIENT_SECRET=XXXX-XXXX
ZOOM_WEBHOOK_SECRET=XXXX-XXXX
# Optional Twitch app (public reads only): with it a pasted Twitch room is accepted while scheduled,
# not only while live (Decision #700). Unset, live channels only.
TWITCH_CLIENT_ID=XXXX-XXXX
TWITCH_CLIENT_SECRET=XXXX-XXXX

# Storage connectors (asset management) — each is a SEPARATE consent from sign-in and from the
# calendar/conferencing grants above. Google Drive reuses GOOGLE_INTEGRATION_* (one client, two
# connections: `google_drive` for files beside `google`, Decision #394 (a) ruled in FL2); OneDrive /
# SharePoint reuses MICROSOFT_INTEGRATION_*
# (the same Entra app, consenting to `Files.Read.All`); the rest need their own app credentials.
# FRAMEIO_* is an Adobe Developer Console OAuth credential — the V4 API authorizes through Adobe IMS,
# and the legacy developer.frame.io app stops working on 2026-12-01 (Decision #313).
DROPBOX_CLIENT_ID=XXXX-XXXX
DROPBOX_CLIENT_SECRET=XXXX-XXXX
FRAMEIO_CLIENT_ID=XXXX-XXXX
FRAMEIO_CLIENT_SECRET=XXXX-XXXX
# S3 — the PLATFORM principal (Decision #314). It holds no bucket access of its own: it only signs
# sts:AssumeRole into a customer's role (AWS buckets; external id `projective-{connection id}`), so its
# IAM policy should allow sts:AssumeRole and nothing else. An S3-compatible endpoint (R2, B2, MinIO …)
# signs with its own key pair from integrations.connection_secrets instead. XXXX-XXXX = absent: AWS
# buckets answer `unavailable`. Endpoint / region / bucket / prefix / roleArn are NOT secrets and are
# stored per connection in integrations.user_connections.config, never here.
S3_ACCESS_KEY_ID=XXXX-XXXX
S3_SECRET_ACCESS_KEY=XXXX-XXXX
# Projective's own 12-digit AWS account id (not a secret): the principal a customer's role trust policy
# names, shown on the S3 credential form beside the connection's ExternalId. XXXX-XXXX = absent: the
# form says AWS buckets are off here, and S3-compatible endpoints still connect.
S3_PLATFORM_ACCOUNT_ID=XXXX-XXXX

# Link safety — a Google Web Risk API key (files/link-reputation.ts; Decision #340, ruling T5), read
# at call time, sent only in the x-goog-api-key header and never inlined; absent or the placeholder
# → no reputation lookup, so no link is ever `safe`: each reads `unscannable` and opens through /exit
# (Decision #624); production prints one boot warning. The scan's own guards still run. The lookup
# sends the full URL to Google (Decision #128).
LINK_SAFETY_API_KEY=XXXX-XXXX

# Discovery embeddings — Voyage AI voyage-4 (Decision #179). EMBEDDINGS_ENABLED is a boolean, default
# false like the gates below: off, discovery ranks heuristically and nothing calls Voyage. In
# development the Dev Context Switcher overrides it per browser (`pj.dev.embeddings`); production
# never reads that cookie. The key is a secret, server-only: a Voyage platform key (pa-…). Every call
# goes to https://api.voyageai.com, the disclosed processor, whatever the key looks like (Decision
# #340, ruling T5); VOYAGE_API_BASE names another host only to point at a mock. EMBEDDINGS_ENABLED
# stays false until Voyage's written no-training and retention terms are on file. `db:reset` leaves
# every vector empty — run `deno task embeddings:backfill` after it.
EMBEDDINGS_ENABLED=false
VOYAGE_API_KEY=XXXX-XXXX
# VOYAGE_API_BASE=https://api.voyageai.com

# Enterprise SSO (Decision #336, ruling S7 (b); IDENTITY SSO1). AUTH_SSO_ENABLED is a boolean gate,
# default false: off, /login and the sign-in dialog render no SSO panel and POST /api/auth/sso
# answers 404. It stays false until an identity provider can answer a domain (verified domains →
# SAML through GoTrue → JIT seats, Enterprise only; IDENTITY X1). In development the Dev Context
# Switcher overrides it per browser (`pj.dev.sso`); production never reads that cookie.
AUTH_SSO_ENABLED=false

# Stripe (Finance) — read only by packages/backend/core/stripe.ts; a value not shaped like its key
# (sk_/rk_, whsec_, pk_) counts as absent, so the placeholder degrades to "not connected here".
# A LIVE key (sk_live_/rk_live_) with DENO_ENV other than "production" stops the server at boot
# (assertStripeKeyAllowed, called from apps/web/main.ts). Locally, put test keys in .env.local only.
STRIPE_SECRET_KEY=XXXX-XXXX
STRIPE_WEBHOOK_SECRET=XXXX-XXXX
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=XXXX-XXXX
# The signing secret of the SECOND event destination, /api/finance/webhooks/stripe-v2 (Accounts v2 thin
# events). Absent → that endpoint answers 503 and v2 capability changes are picked up by account.updated.
STRIPE_THIN_WEBHOOK_SECRET=XXXX-XXXX
# The signing secret of the CONNECT event destination (events on connected accounts: account.updated
# and the payout.* events). It may share /api/finance/webhooks/stripe, which verifies against
# either secret (Decision #202). Absent → those deliveries are refused as unsigned.
STRIPE_CONNECT_WEBHOOK_SECRET=XXXX-XXXX
# Optional, read ONLY by `deno task stripe:preflight` (§Stripe 1.4, Decision #476), never by the server:
# a restricted key with Read on Webhook Endpoints / Event Destinations, Account, Balance and Connect
# accounts, and nothing else, so the runtime key keeps its least-privilege grants. Absent → the preflight
# reads with STRIPE_SECRET_KEY. Same mode as STRIPE_SECRET_KEY; a live one runs only under
# DENO_ENV=production.
STRIPE_PREFLIGHT_KEY=XXXX-XXXX
# Read ONLY by `deno task stripe:domains` (CK6): the comma-separated hosts registered as Stripe payment
# method domains, so the Express Checkout Element can show Apple Pay, Google Pay, Link and PayPal on them
# (apex, www and every staging host). Absent → the host of APP_URL. Not a secret.
STRIPE_PAYMENT_METHOD_DOMAINS=XXXX-XXXX
# Apple Pay's domain association file, served verbatim at
# /.well-known/apple-developer-merchantid-domain-association. Set it ONLY if a domain's Apple Pay status
# at Stripe asks for the file (`deno task stripe:domains` prints it); Stripe's current registration
# needs none. Not a secret. Absent or placeholder → the path answers 404.
STRIPE_APPLE_PAY_DOMAIN_ASSOCIATION=XXXX-XXXX
# Bearer token (≥ 32 characters) the scheduler presents to POST /api/finance/cron/deposits,
# POST /api/finance/cron/payouts, POST /api/finance/cron/payout-schedules and
# POST /api/finance/cron/fx (the hourly FX feed); anything else — including an unset secret — gets a
# 404, so the endpoints do not advertise that they exist.
FINANCE_CRON_SECRET=XXXX-XXXX
# The hourly FX feed's provider (Decision #471; FBP DB17): Open Exchange Rates (Decision #573) on a paid
# plan, quoting the 12 display currencies against GBP, licensed for display and pricing use. Read by
# configuredFxFeed (services/finance/fx-feed.ts). FX_FEED_URL = https://openexchangerates.org/api/latest.json;
# FX_FEED_API_KEY = the App ID, sent only as `Authorization: Token <id>`, never in a URL or a log. Unset
# (or placeholder), or a URL that is not https, and each run records nothing and logs
# `feed_not_configured`. Both are required in production (`deploy:check`, Decision #573 (c)). The key
# is server-only.
FX_FEED_URL=XXXX-XXXX
FX_FEED_API_KEY=XXXX-XXXX
# Bearer token (≥ 32 characters) the scheduler presents to POST /api/user/cron/erasures, which runs the
# account and freelancer-profile erasures that have come due (Decision #156); 404 otherwise.
ACCOUNT_CRON_SECRET=XXXX-XXXX
# The erasure tombstones' off-database copy (IDENTITY ERA4, Decisions #610 (B), #631): the erasure sweep
# PUTs each completed erasure's tombstone (subject id, scope, time) to an S3-compatible bucket outside
# the Supabase project, for the restore replay (§Backups, restores and the erasure replay). Read by
# tombstoneBucketConfig (services/user/erasure-tombstone-bucket.ts). BUCKET_URL is the path-style
# https://<endpoint>/<bucket>; REGION is the signing region (`auto` when unset). The key pair is
# PUT-only on that bucket, which keeps versions or a retention lock. Unset (or placeholder), nothing is
# sent and the tombstones wait, reported `pending`. Optional in `deploy:check` until the owner rules
# (Decision #631 flag (f)). Server-only.
ERASURE_TOMBSTONE_BUCKET_URL=XXXX-XXXX
ERASURE_TOMBSTONE_REGION=auto
ERASURE_TOMBSTONE_ACCESS_KEY_ID=XXXX-XXXX
ERASURE_TOMBSTONE_SECRET_ACCESS_KEY=XXXX-XXXX
# Bearer token (≥ 32 characters) the scheduler presents to POST /api/scheduling/cron/horizon, which
# recompiles availability presets running short of their occurrence horizon (Decision #217); 404 otherwise.
SCHEDULING_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) the scheduler presents to POST /api/contact/cron/attachments, which
# deletes /contact attachments nobody sent (Decision #276); 404 otherwise.
CONTACT_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) the scheduler presents to POST /api/integrations/cron/* (refresh,
# channels, rooms, sync), which act at third parties with stored credentials; 404 otherwise.
INTEGRATIONS_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) of the notification dispatcher (Decision #344 (a)): the comms.notifications
# trigger posts to POST /api/comms/dispatch with it, and the comms-dispatch-sweep job calls
# POST /api/comms/cron/dispatch with it; 404 otherwise. Unset, the dispatcher counts as not running.
# A key derived from it signs the stop and wrong-recipient links of an invitation email (#753), so
# unset, no invitation email is sent.
COMMS_DISPATCH_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) of the alert sweep (MR4, Decision #461): the ops-deliver-alerts job calls
# POST /api/ops/cron/alerts with it, and the files-soft-delete-purge job POST /api/files/cron/purge
# (PROJECTS FL1, Decision #564); 404 otherwise.
OPS_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) of the embedding backfill (COMMS SR2): the search-embeddings-backfill job
# calls POST /api/search/cron/embeddings with it hourly; 404 otherwise. A no-op while embeddings are off.
SEARCH_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) of Tier 3's drain (T&S SN6): the moderation-drain job calls
# POST /api/ops/cron/moderation with it every minute; 404 otherwise. Scores nothing while
# MODERATION_BACKEND_LIVE is off.
MODERATION_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) of the legal jobs: legal-issue-deeds presents it to POST
# /api/legal/cron/deeds (LEGAL LG4, Decision #643), and legal-audit-packs to POST /api/legal/cron/audit-packs
# (LEGAL LG5). 404 otherwise.
LEGAL_CRON_SECRET=XXXX-XXXX
# The platform's Ed25519 private key that signs every transfer record (Decision #530 (c)): base64 PKCS#8,
# a PEM PRIVATE KEY block or the bare 32-byte seed. The owner generates it (.env.example has a one-line
# generator) and keeps it in each environment's secrets; no agent sees it. Its key id is the first 16 hex
# of SHA-256 of its raw public key, and every record keeps the public key it was signed with, so rotating
# it is safe; GET /api/legal/transfer-keys publishes them all. Unset (or placeholder), the job issues
# nothing and reports signing_key_missing. Required in production (deploy:check). Server-only.
LEGAL_DEED_SIGNING_KEY=XXXX-XXXX
# The platform's Ed25519 private key for purchased code (MARKETPLACE SC9 phase 6, Decision #656): it
# signs each registry package's LICENCE.projective.json and every /api/licences/verify verdict. Base64
# PKCS#8, a PEM PRIVATE KEY block or the bare 32-byte seed; kept apart from LEGAL_DEED_SIGNING_KEY so
# each rotates alone. GET /api/licences/keys publishes its public half. Unset (or placeholder), the
# registry and the gateway answer 503 and a kit continues unverified. Rotating it changes every
# package's bytes, so a buyer's lockfile then needs a fresh install. Server-only.
LICENCE_SIGNING_KEY=XXXX-XXXX
# Where money, job and webhook alerts go (Decision #461 (A); OPS5): an incoming-webhook URL taking
# Slack-compatible JSON ({ "text": … }; https://, or a localhost receiver in development) and one address
# for the email digest (through RESEND_API_KEY + MAIL_FROM); the in-app operator notice needs no key.
# Unset, that channel is off and its alerts wait pending. Figures, short ids and a /admin/ledger link
# only; the receiver's data-processing terms are the owner's (#461 (d)). Required in production.
OPS_ALERT_WEBHOOK_URL=XXXX-XXXX
OPS_ALERT_EMAIL=XXXX-XXXX
# Bearer token (≥ 32 characters) an outside uptime monitor sends to GET /api/ops/health every 5 minutes
# (OPS5, §Alerting & health): 200 {ok:true} or 503 {ok:false}; 404 otherwise. App-only, NOT a Vault
# secret (nothing in the database reads it). Required in production, optional elsewhere.
OPS_HEALTH_TOKEN=XXXX-XXXX
# Bearer token (≥ 32 characters) of the files jobs: files-av-rescan calls POST /api/files/cron/av-rescan
# with it daily (T&S SN1, AV-3) and files-upload-sweep POST /api/files/cron/upload-sweep hourly (SN2,
# V6); 404 otherwise. Required hosted.
FILES_CRON_SECRET=XXXX-XXXX
# The safety node (Projective-Safety, Decision #345; §Storage Lifecycle step 2). MALWARE_SCAN_LIVE
# switches the upload malware scan on; it needs SAFETY_NODE_URL (the node's origin: the private link's
# https origin hosted, http://127.0.0.1:8443 locally) and SAFETY_NODE_TOKEN (its bearer, ≥ 32
# characters). The placeholder or an ill-shaped value counts as absent. Fails closed: gate on and no
# answer → 503, the row pending_upload; gate off in production → 503, the object kept in quarantine;
# gate off in development → skipped with one log line (Decision #621 (A)). Each hosted target declares
# the gate (deploy/release-gates.json).
MALWARE_SCAN_LIVE=false
# HASH_MATCH_LIVE switches on the known-image hash match (T&S H1, Decision #731; Decision #340, ruling
# T5 ⚖️; §Content moderation): every picture an upload admits, in both zones, is matched before it
# leaves quarantine, and a match is held for preservation. Keep it false: counsel names the provider,
# the reporting body and who may open held material first, and only the `none` matcher is wired. Off,
# the matcher is never called and no picture or hash leaves the platform. Each hosted target declares
# it false (deploy/release-gates.json).
HASH_MATCH_LIVE=false
# MODERATION_BACKEND_LIVE switches on the publication gate on the same node (T&S SN3; §Content
# moderation): every picture bound for a public surface is screened by NudeNet and OCR first. Fails
# closed: gate on and no answer → 503; gate off in production → 503, nothing published unscreened;
# gate off in development → published unscreened with one log line. Each hosted target declares it.
# It also switches on Tier 3 (T&S SN6): off, the drain scores nothing and queued messages wait.
MODERATION_BACKEND_LIVE=false
SAFETY_NODE_URL=XXXX-XXXX
SAFETY_NODE_TOKEN=XXXX-XXXX
# HOSTED_MODERATION_LIVE switches on Sightengine, the hosted classifier (T&S SN4; §Content moderation;
# EPI §3.4, §6.3), a sub-processor sent Glass Front material only: violence and hate symbols in every
# picture the node passed, hate, abuse and threats in public copy before it is saved. Fails closed: gate
# on and no answer → 503; gate off in production → 503, nothing published or saved unscreened; gate off
# in development → let through with one log line. Stays false until a human signs its data-processing
# terms. SIGHTENGINE_API_USER is the account's numeric API user, SIGHTENGINE_API_SECRET its secret
# (≥ 16 characters); the placeholder or an ill-shaped value counts as absent. Each hosted target
# declares the gate (deploy/release-gates.json).
HOSTED_MODERATION_LIVE=false
SIGHTENGINE_API_USER=XXXX-XXXX
SIGHTENGINE_API_SECRET=XXXX-XXXX
# Scheduled jobs (§Scheduled jobs, Decision #203) — these are SUPABASE VAULT secrets, not app env keys.
# pg_net reads them inside the database to call the routes above. `deno task cron:vault` sets them per
# environment, taking the names from the job registry: `--env-file .env.<name>` writes a hosted
# project's from that gitignored file (the env its app host receives), connecting through
# CRON_VAULT_DB_URL and CRON_VAULT_DB_CA in `--operator-file .env.<name>.operator` (operator tooling
# the app never reads, never in a host's env), and `--check` proves each equals the file
# (§Scheduled jobs, Environments). Never in a migration or a seed. Until they exist, each http job
# skips and logs instead of running.
#   CRON_APP_URL         the origin the DATABASE reaches the app on (public APP_URL when hosted;
#                        http://host.docker.internal:<PORT> locally)
#   FINANCE_CRON_SECRET  the same value as the env key above
#   ACCOUNT_CRON_SECRET  the same value as the env key above
#   SCHEDULING_CRON_SECRET  the same value as the env key above
#   CONTACT_CRON_SECRET  the same value as the env key above
#   INTEGRATIONS_CRON_SECRET  the same value as the env key above
#   COMMS_DISPATCH_SECRET  the same value as the env key above (read by the dispatch trigger too)
#   OPS_CRON_SECRET  the same value as the env key above
#   SEARCH_CRON_SECRET  the same value as the env key above
#   FILES_CRON_SECRET  the same value as the env key above
#   LEGAL_CRON_SECRET  the same value as the env key above
#   MODERATION_CRON_SECRET  the same value as the env key above
# Optional, development only: stripe-mock origin; ignored for live keys and under DENO_ENV=production
# STRIPE_API_BASE=http://localhost:12111
# Optional, development only (Decision #691): offer Settings → Verification's mock completions even
# with a usable test key. They are offered anyway when no key is usable; never under production.
# STRIPE_MOCK_MODE=true

# Security
# The token vault's key-encryption key: 32 bytes as 64 hex characters (§Asset Management → The token
# vault). The server refuses to boot with a missing, placeholder or short key while
# INTEGRATIONS_BACKEND_LIVE is on, in production too. Never just change it: rotate it with the
# runbook (§The token vault), which re-seals every row onto the new key.
ENCRYPTION_KEY=XXXX-XXXX
# The key being rotated out (OPERATIONS CFG2), set only while integrations-rewrap-secrets re-seals
# the vault onto ENCRYPTION_KEY. Rows under it still open; remove it once the census shows none.
# Boot refuses one that is malformed, equal to ENCRYPTION_KEY, or sharing its key_id.
ENCRYPTION_KEY_PREVIOUS=XXXX-XXXX

# The master switch over every gate below, one-way: true = no database (`deno task dev:mock`); each
# gated domain serves its fixture road and every other one its 503. mocks/registry.ts says which.
USE_MOCKS=false

# Backend live gates — booleans, default false. Each flips the sub-features it covers from their
# fixtures to their live Supabase path (packages/backend/mocks/registry.ts lists them per domain;
# some domains have no gate and are always live). They are separate switches on purpose: a half-wired query, a
# half-wired money mutation and a half-wired outbound call carrying someone else's token are three
# different kinds of accident.
AUTH_BACKEND_LIVE=false
EXPLORE_BACKEND_LIVE=false
NEWSLETTER_BACKEND_LIVE=false
PROJECTS_BACKEND_LIVE=false
MESSAGING_BACKEND_LIVE=false
CATALOGUE_BACKEND_LIVE=false
LOGGING_BACKEND_LIVE=false
# Money: the kill switch (services/finance/money-gate.ts). Off, every user-initiated money write (a
# project's settlement steps that move money included, #734) and every Stripe rail answers 503 before
# any door; the rails also need the Stripe keys. Reads stay live.
FINANCE_BACKEND_LIVE=false
# (No WORKSPACE_BACKEND_LIVE: the Teams & Businesses console is live-only since 2026-09-28, like the
# profile — there is no fixture branch left for a gate to choose.)
FILES_BACKEND_LIVE=false
INTEGRATIONS_BACKEND_LIVE=false
# Platform-authored content — the help centre, the changelog, Projective's articles (Decision #274).
# Off, each answers from its Zod-validated content source through the same row parse and mapping the
# live read uses (the source is also what `deno task db:editorial:generate` writes into the seed
# migrations), so turning it on changes where the rows are read from, not what they say.
EDITORIAL_BACKEND_LIVE=false
# User-generated community activity — helpfulness votes and the feedback board (Decision #274). A
# write surface open to signed-out visitors; off, development answers fixtures and writes nothing;
# production refuses (503). The newsletter, also in `community`, keeps NEWSLETTER_BACKEND_LIVE.
# Both schemas must be in
# supabase/config.toml [api].schemas (then `supabase stop && supabase start`) or a hosted project's
# Exposed schemas before either gate, or the newsletter's live path, can reach them.
COMMUNITY_BACKEND_LIVE=false
# The /contact intake (Decision #276): ops.contact_requests through ops.submit_contact_request, and
# attachments through the quarantine pipeline into the private `contact` bucket. Off, development
# answers a receipt and stores nothing; PRODUCTION REFUSES (503) rather than acknowledge a message
# nobody will read — set it in every deployed environment.
CONTACT_BACKEND_LIVE=false
```

---

## Restructure Change Log (July 2026)

This file is a **verbatim move** of the former `brain2.md` with exactly two governed edits. Nothing
else — no directive, no rule, no code block — was altered, softened, or dropped.

1. **Renamed** `documentation/business/brain2.md` →
   `documentation/architecture/SYSTEM_ARCHITECTURE.md`. A redirect stub remains at the old path so
   existing references keep resolving.
2. **§2 UI sub-path taxonomy updated** from the former `atoms/fields/charts/data/time/files/system`
   split to the seven professional taxonomies now declared in `packages/ui/deno.json`:
   `layout / navigation / fields / display / feedback / overlay / utils`. The old aliases are marked
   deprecated shims.
3. **§3 gained the Material You theming-engine exception** — `@material/material-color-utilities` is
   an approved, tightly-scoped exception to "zero UI-library dependencies," usable **only** by
   `packages/ui/system/` to emit CSS custom properties. Components remain library-agnostic.

The full component roster, the token contract, the `<DesignSystemProvider>` context engine, and the
navigation-shell spec live in
[`documentation/design-system/DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md).
Product-management hierarchy and lifecycle live in
[`documentation/PRODUCT_MANAGEMENT.md`](../PRODUCT_MANAGEMENT.md).
