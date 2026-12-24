# Icons, the rich text editor and media assets

The `icons` and `editor` sub-paths of `@projective/ui` (§C.1) and the media asset infrastructure (§C.4). The iconography gate is §B.7.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## C.4 Media asset infrastructure

- **Open-source fallbacks.** Placeholders/fallbacks map to external open registries (e.g.
  **Unsplash** `https://images.unsplash.com/...` for imagery/video streams). Fallback source URLs
  are centralized in `packages/ui/system/asset-registry.ts`, never inlined per component.
- **Stored asset bytes come through the proxy, at a tier (Decision #162(A)).** A file thumbnail,
  tray item or preview resolves its address with `assetMediaSrc(asset, tier)` /
  `assetMediaSrcset(asset)` (`apps/web/features/files/core/asset-media.ts`) and draws through
  `ProgressiveImage` with `assetPlaceholder(asset)` (the stored BlurHash): `sm` (320px) for grid
  cells, table rows, trays and rails, `md` (1280px) for chat bubbles, the original or `lg` on a
  canvas. A row without stored bytes (a fixture, a web link, a connector file) falls back to its own
  URL; a storage host never reaches the markup.
- **Aspect-ratio enforcement (strict).** Logos, user avatars, and org/branding marks use the
  `AspectRatio` primitive with two enforced variants (resolved 2026-07-12 to match `PRODUCT_SPEC.md`
  §Visual Identity — the SSOT): **1:1** (icon-only — favicons, avatars, profile placeholders) and
  **7:2** (wordmark — primary header navigation / branding marks). The earlier "3:1" figure from the
  brief is superseded; 7:2 is the actual wordmark lockup geometry. The canonical lockup is
  `static/logo-wordmark.svg` (700×200, Decision #668): the unchanged mark beside "Projective" as
  outlined paths in Poppins at 550, whose i/j dots are the mark's bowl in miniature and whose `t`
  and `r` share one 31° shear, the cap-height sized to the bowl and centred on the mark. In the app a
  brand slot composes it as `Logo` + `Wordmark` (`apps/web/components/`) at one `block-size` with
  no gap, because the wordmark's viewBox is drawn in the mark's 485-unit space with the lockup's gap
  built in; the mark takes the slot's `--primary` (or `--on-primary`) and the word `currentColor`.
  Keep the lockup at least 24px tall: the 7:2 frame leaves the word a 7px cap at 20px.

## `@projective/ui/icons`

### `Icon`

Registry glyph by canonical name.

### `IconShell`

The base every feature-owned glyph module renders through.

### `ICON_PATHS`

- Registry + `IconName` union — the single icon contract (§B.7). Token-driven via
  `--icon-2xs…--icon-xl` + `--icon-stroke`; one 24-unit grid; `vector-effect: non-scaling-stroke`
  holds one rendered weight at every size. `data-filled` floods the whole glyph;
- a glyph may nominate ONE `data-knockout` part, which stays stroked in `--icon-knockout` (default
  `--surface`) so a solid badge with a cut-out symbol is expressible without the glyph naming a
  colour (§B.7.8) — the three verification crests (`seal-check` · `shield-check` · `keystone-check`,
  Decision #155) are the ones that use it.
- The colour-mode pair `sun` · `moon` is the theme toggle's mark; `timeline-cascade` (three bars
  stepping right) is the Timeline (Gantt) VIEW, distinct from `timeline`'s history track, and
  `pin-clock` (a marker holding a clock face) is Go to now, distinct from `pin-location`'s place
  (Decision #378);
- `folder-plus` (`folder` holding a plus) is New folder, distinct from `plus`, which is a lane's create
  (Decision #785);
- `receipt` (`document`'s slip with a torn foot) is a bill, an invoice or a statement (Decision #681);
  `alert-circle` (a ring holding an exclamation mark) is a message that did not go out, failed or
  blocked (Decision #684), distinct from `error`;
- `graduation-cap` (a mortarboard with its tassel) is a school or a qualification and `award` (a
  rosette on two ribbons) a certification — with `building`, the three marks a directory logo falls
  back to (Decision #694);
- third-party brand marks are NOT registry glyphs and live in one app module,
  `features/shell/components/brand-marks.tsx` (§B.7.1). The registry's 24-glyph **Inspector & canvas
  tools** group (`zoom-*`, `rotate-*`, `flip-*`, `print`, `move`, the 3D-scene and text-view marks;
  Decision #161) is listed in §B.7.1.

## `@projective/ui/editor`

### `RichTextEditor`

- `autoFocus` puts the caret at the end once it is up (Decision #388) — a stripped, token-themed
  QuillJS wrapper (toolbar restricted to Bold/Italic/Strikeout/Underline/Bullet+Numbered
  lists/Headings H1–H3, each icon button named by a compact portal `Tooltip`; Quill's
  `snow`/`bubble` CSS not imported; client-only `import()` so it never evaluates during SSR).
- On a phone its toolbar is one row that scrolls sideways, since 44px buttons would wrap to three or four.
- **Tab and Shift+Tab move focus** (Decision #144): Quill's Tab bindings — `tab` · `indent` ·
  `outdent` · `remove tab` · the code-block pair — are switched off by name, because `indent` and
  `code-block` are not allowed formats (they only swallowed the key) and `tab` wrote a literal tab
  into the text, which a keyboard user crossing a form typed once per press.
- **IT SHIPS THE EDITOR IT OFFERS, AND NOT THE PACKAGE.** The `quill` default entry ends in one
  `Quill.register({ ...29 things... }, true)`, and because that is a side effect over live
  references no bundler may drop any of it — importing it ships both themes, the picker/tooltip UI,
  syntax, table, KaTeX formula and fourteen formats this toolbar already forbids in
  `ALLOWED_FORMATS`.
- `editor/core/quill-runtime.ts` assembles `quill/core` plus exactly the seven registrations the
  toolbar offers, so the bytes correspond one-to-one with the buttons and cannot drift: measured,
  **271 KB → 225 KB** on the shipped chunk.
- Adding a button is therefore two edits, deliberately — a format registered but not offered is dead
  weight, and one offered but not registered is a control that does nothing (§3 gate 11).
- **WHEN it loads is a separate decision from HOW.** A page boots by statically importing
  every island from one inline module script, so a fetch started in a mount effect begins only after
  that whole graph has downloaded AND executed;
- `warmQuill()` is called during RENDER instead, which overlaps the download with the rest of
  hydration. It is NOT called at module scope, because eleven island entries statically import this
  component — `ProjectBoard` and `CheckoutBasketScreen` among them — and most draw no editor, so
  module-scope warming would bill all eleven for it;
- render-time warming bills exactly the surfaces that show one. The import stays DYNAMIC for the
  same reason: made static it would become a 225 KB blocking dependency of all eleven.
- The promise is memoised, so the two editors on the project setup form perform one import between
  them, and a later one mounts synchronously via `loadedQuill()` with no microtask in which its
  container is on screen and empty.
- **THE PRE-MOUNT STATE IS DESIGNED, NOT INCIDENTAL** — `data-ready="false"` + `aria-busy` ship in
  the SSR markup and the mount effect clears them by writing the DOM (never by re-rendering, which
  would have Preact diff a subtree Quill owns): the ghost text is drawn from `data-placeholder` by
  CSS so the field reads as loading rather than broken, the toolbar recedes and stops offering a
  pointer it cannot honour, and a press that lands before Quill arrives is remembered and spent on
  `focus()` at mount instead of being swallowed.
- Nothing user-authored is ever put into the container as markup — the seed still goes through
  Quill's own sanitising converter, so a stored description carrying `<img onerror=…>` cannot become
  script.
- **SIZING IS CSS, AND ONLY A DRAG IS JAVASCRIPT.** Auto-expansion has no measurement loop at all:
  the editing surface is its content's natural height (`block-size: 100%` against an indefinite
  parent resolves to `auto`), floored by `defaultHeight` and ceilinged by `maxAutoHeight`, with the
  overflow scrolling — which the engine recomputes on every reflow, paints correctly on the first
  frame of a page load, and cannot get stuck on a frame that is never composited.
- A measure-and-set loop needs the height reset to `auto` before each read or it can only ever GROW,
  and it is the classic textarea trap. The MANUAL bounds are a SEPARATE pair —
  `minHeight`/`maxHeight`, the reader's limits rather than the layout's, deliberately wider — and
  the lock attribute is what switches CSS from one pair to the other, which is why `useEditorResize`
  stamps the lock BEFORE it reads `getComputedStyle`: by then the engine is reporting the manual
  pair, resolved to used pixels, so a consumer may express a bound in `rem`, `%` or `calc()` and the
  hook never parses a length itself.
- Dragging ANY handle retires auto-expansion for the rest of the session (a width drag included —
  once the box is in hand, a later reflow changing its height underneath is the surprise that
  prevents).
- Up to three of the resize kit's **`ResizeGrip`s** (`editor/components/ResizeGrip.tsx` +
  `editor/styles/resize.css`, shared with `Textarea`, `ResizeFrame` and DraggablePopover's cue —
  Decision #333) replace the native grip, which is unstylable, unthemeable, keyboard-inert and only
  ever offered at one corner (`resize: none` suppresses it): a full-width bottom strip always, plus
  a full-height inline strip and a corner under `enableHorizontalResize`.
- Each strip draws nothing at rest; hovering, keyboard-focusing or dragging it lights
  DraggablePopover's `--primary` frame cue on that edge or corner (the edge solid, its neighbours
  fading), held for the whole drag by `data-active` on the pressed grip, and painted on a
  pointer-transparent layer so no border width or box ever moves.
- For the length of a drag the root carries `ui-resizing`, which takes every descendant out of
  hit-testing, so no selection starts behind the gesture and the axis cursor holds over text. Grips
  render only once hydrated;
- each is a focusable `role="separator"` operable by arrow key (±16px, ±64 with Shift) because a
  mouse-only affordance excludes keyboard users from a capability the design is offering, and every
  other key passes through so the handle traps neither Tab nor Escape.
- Pointer listeners live on `window`, so a drag survives the cursor leaving the element and every
  exit — release, cancel, blur, unmount — runs one teardown; `setPointerCapture` is deliberately not
  used (it throws when the pointer is already gone, aborting the handler mid-gesture).
- Direction is a parameter and never an assumption: the inline handle sits at the opposite physical
  edge under `dir="rtl"`, so the same rightward travel and the same ArrowRight must SHRINK the box
  there, and the corner's cursor mirrors `nwse` → `nesw` — a physical keyword with no logical form.
- Width is clamped to the parent's content box, so no drag can push the page into horizontal
  overflow. The cue's `--primary` measures 5.38:1 against the editor surface in light mode and
  4.81:1 in dark (2026-10-27), above the 3:1 a graphical object owes;
- the `--on-surface` grip pill it replaces was chosen against a `--primary` that then measured
  2.97:1 in light, and is retired with that measurement (Decision #333).
- **MARKDOWN PASTE** is intercepted in the CAPTURE phase on the container, a strict ancestor of the
  node Quill binds its own listener to — two listeners on one node fire in registration order
  regardless of phase, and Quill registers in its constructor, so a JSX `onPaste` would always run
  second.
- Quill's handler opens with `if (e.defaultPrevented) return`, so `preventDefault()` is the whole
  hand-off and `stopPropagation()` is deliberately NOT called. Interception is declined when the
  clipboard's `text/html` already carries semantic tags — a rendered document is Quill's converter's
  job — but taken when that HTML is only wrappers and colour spans, which is exactly what a code
  editor puts on the clipboard beside the Markdown source.
- The pure `core/markdown.ts` escapes before it builds any tag (`<u>` is the one tag restored, by
  name), and unsupported constructs keep their words and lose only their decoration: a code fence
  becomes one paragraph per line with NO inline pass (or its own underscores italicise it), a table
  loses only its `|---|` rule, a link stays literal because that is lossless, and a thematic break
  is the one thing dropped — `---` is punctuation standing in for a rule this format set cannot
  draw.
- An ordered item may only OPEN a list when numbered 1, or "2024. The year we shipped." becomes a
  list item **The loader is exported too (Decision #131):** `loadQuill` / `loadedQuill` /
  `warmQuill` leave the sub-path so the chat composer can mount Quill's engine with no toolbar (its
  own four-mark allow-list, a floating selection bubble) on the SAME memoised import and registered
  format set — one Quill build per page, never two.
- **Hover, focus and status are the fields' (Decision #334):** hover and focus take the
  `--fld-hover-mix` step over `--fld-rest-bg`; `required` · `invalid` · `gate` · `warning` (the last
  styled for the first time) read the `--fld-*` tokens, stand down on focus, and hover one tint step
  up with the deepened border, while the toolbar paints nothing under a status so it carries the
  same tint;
- focus is `--fld-focus-bd` on `:focus-within` plus `--fld-focus-glow` on `:has(:focus-visible)`,
  measured identical to Input and Textarea in both modes. **The compact `marks` toolbar (Decision #691):**
  `toolbar="marks"` offers only the four inline marks (Bold · Italic · Underline · Strikethrough)
  and restricts Quill's `formats` to the same four, so a pasted heading or list arrives as plain
  lines;
- it is for text stored as plain words plus a message Delta (an away reply), so `delta` seeds the
  document from Quill ops (read once at mount, wins over `value`) and `onDeltaChange` emits
  `getContents().ops` on every edit for the caller to normalise with `normalizeMessageDelta`.
- The root carries `ui-rte--marks`.
