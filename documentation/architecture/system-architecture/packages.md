# Packages

What each workspace package owns: fields, data, UI, charts and WASM.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Fields

This package provides the capabilities of a full input field library like PrimeNG for Angular but
built natively for Deno Fresh 2.x. It utilizes Preact Signals for ultra-fine-grained reactivity and
a specialized interaction hook to track focus, blur, and dirty states across all components.

### Design Philosophy

- **BEM Styling:** All components follow strict BEM naming conventions.
- **Theme Integration:** Maps directly to `variables.md` HSL logic (e.g., `--field-bg`,
  `--field-border-focus`).
- **Signal First:** Every `value` prop accepts either a raw type or a `Signal<T>`.
- **Composition:** Complex fields are composed of `LabelWrapper`, `MessageWrapper`, and
  `EffectWrapper`.

### Components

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

### Wrappers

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

### Hooks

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

## Data

This package provides a robust infrastructure for handling lists, grids, tables, and masonry layouts
with infinite scrolling. It separates the concerns of data fetching (`DataSource`), state management
(`DataManager`), and spatial layout (`Virtualizer`).

### Core Architecture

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

### Components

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

### Hooks

**useVirtual / useMasonryVirtual** Hooks that bind the spatial engines to the DOM.

- **Ref Tracking**: Provides a `measureElement` callback to be attached to items, allowing the
  engine to learn the "real" height of content after it renders.

**useSelection** A headless logic hook for managing single, multi, and range selection
(Shift+Click).

- **Logic**: Automatically handles `Ctrl/Meta` and `Shift` key modifiers to calculate selected key
  sets.

**useScrollAnchoring** A low-level hook that monitors `scrollHeight` changes to prevent visual
jumping during asynchronous data loading.

### Design Patterns & Preferences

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

## UI

This package provides a comprehensive set of modular UI components and layout patterns for the
Projective platform. It follows atomic design principles, ensuring that components are reusable,
maintainable, and easily testable.

### Design Philosophy

- **Pure CSS + BEM:** Strict BEM naming conventions are used for all styling, ensuring
  predictibility and preventing style leaks.
- **Variables First:** Leveraging the CSS variable architecture defined in
  `apps/web/styles/themes/variables/`, components are fully dynamic and themeable.
- **Atomic Design:** Components are built from the bottom up, with higher-level components
  (molocules/organisms) composed of atomic elements.
- **Accessibility (ARIA):** A first-class citizen, ensuring all interactive elements provide correct
  roles, labels, and state information to assistive technology.

### Overlay & Popup System

Projective implements a robust overlay system for managing modals, drawers, and context-sensitive
popups. To ensure proper layering (z-index) and focus management, all overlays utilize a portal
pattern, rendering content outside the main application flow.

The architecture separates the visual structure (layouts) from the interactive management (islands).

#### Overlays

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

#### Overlay Implementation & State

**`OverlayManager` Island:** A centralized island component responsible for managing the stack of
all active overlays on a page. It provides a signal-based API for other components to register their
request to open an overlay.

**`Modal` & `Drawer` & `MobilePopup` Islands:** These islands are the interactive containers for the
respective overlay types. They manage the internal state of the popup, including focus trapping,
keyboard handling, and pointer event tracking for the draggable elements (e.g., MobilePopup handle).

**Layout Components (Web):** Simple, stateless layout components (e.g., `ModalLayout`,
`DrawerLayout`) are used within the islands to provide structure to the content (Header, Body,
Footer) without introducing client-side logic.

### Core Component Library

The `@projective/ui` package also contains standard atomic components following the same strict
design patterns and variable architecture. The **authoritative design-system spec** — the token
contract, the consolidated `@projective/ui` sub-path taxonomy, the `<DesignSystemProvider>` context
engine, and the per-component state/variant matrices — lives in
[`documentation/design-system/`](../../design-system/DESIGN_SYSTEM.md) and the root `CLAUDE.md` "Design
System & Component Architecture" guardrails. Treat those as the source of truth for the component
layer; this section stays a narrative overview, not a duplicate of the matrices.

#### Visual Components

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

#### Data Display Components

**Badge** Renders small status indicators or notification counts.

- **Use Cases:** Displaying status (`primary`, `success`, `danger`, `warning`), showing message
  counts.

### Layout Components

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

## Charts

This package provides high-performance data visualization tools ranging from project management
(Gantt/Kanban) to analytics and freelancer-specific scheduling (Calendar).

### Visualization Strategy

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

### Components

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

### Core Architecture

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

## WASM

The `@projective/wasm` package acts as the performance engine for the Projective platform. By
utilizing Rust compiled to WebAssembly, we achieve near-native execution speeds for
compute-intensive tasks, ensuring the "Projective" experience remains fluid even under heavy data
loads.

### Core Capabilities & Examples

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

### Architecture & Design Patterns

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

### Implementation Notes

- **Memory Management:** We utilize `wasm-bindgen` for efficient memory sharing between the
  JavaScript heap and the Rust linear memory.
- **Error Handling:** Rust `Result` types are mapped to TypeScript `Error` objects with descriptive
  JSDoc headers to ensure the frontend can gracefully handle processing failures.
