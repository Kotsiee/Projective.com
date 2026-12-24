# Profile

Composites used only on `/@handle`. The page rules are §D.7 and §D.8 ([`shell/`](../shell/conversion-lane.md)).

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## `WorkGrid`: the portfolio's selected work

_`features/profile`. Decision #688._

- **WorkGrid** (+ the `WorkGrid` island) — the portfolio's "Selected work" as a 3-column grid of 4:3
  tiles (2 below a 48rem `pf` container, 1 below 30rem), the title and `client · category` UNDER the
  picture as Meta text, a piece of several items saying how many.
- A video tile plays muted and looped and a 3D tile turns on a turntable while on screen; hovering
  or focusing one piece sets `data-dimmed` on the rest (blur at half `--scrim-blur`, lowered
  opacity) and pauses their media;
- nothing moves on its own under either reduced-motion channel or on a low-spec device
  (`hardwareConcurrency <= 2` or `deviceMemory <= 2`), where a video rests on its poster with Play.
  `mode="editing"` takes the owner's chrome per tile.
- **WorkTileMedia** — one tile's still ⁄ video ⁄ model, the model drawn on a canvas.
  **WorkInspector** — the widescreen piece viewer in the stack-managed `Dialog`,
  `min(1280px, 100vw − 48px)` × `min(880px, 100dvb − 48px)`: a `--surface-1` stage of about 68% (a
  video with its sound toggle, a model to orbit and zoom, a still to zoom into, ← ⁄ → and a
  thumbnail strip) beside a 32% rail (author, title, category, client, date, About, item count, then
  Hire · Message or the owner's Edit piece pushed to the rail's foot);
- stacked below 768px. **PortfolioDialog** — Add ⁄ Edit work (Decision #693): a Media head, then a
  centred `MediaSlotGrid` (`layout="centered"`, 4:3, at most 40rem) of five cards, three over two at
  one width;
- slot 1 is the piece's cover (`1 · Cover`) and there is no separate cover control. Every empty slot
  opens the ONE File Picker, as on the showcase (`AssetPicker` in attach mode over `Image` · `Video`
  · `3D`, capped at the room left, confirming "Add to piece": the library, or an upload into it),
  and rows picked there or files dropped anywhere on the grid fill the next empty slots in order;
- a filled card shows its still, a video's first frame with a play mark or a model's glyph, an
  upload's progress as `--pf-progress`, the grip and Remove in its top corners and its caption field
  below.
- Then a free-text `AutoComplete` Category over the curated list, Title, Client, About, Public. A
  piece that still carries a stored cover opens with a note and retires it on save.
- Add work opens on the cover slot and Edit on the dialog's title (`initialFocus="title"`), so a
  Remove is never the first stop. **OwnerPortfolio** — the owner's Selected work: in Edit mode the
  section is an OS-file drop target (`.pf-wdrop`, a dashed `--primary` outline and a `--surface-1`
  veil reading "Drop to add new work" while files are over it) that opens Add work with them.
- **ShowcaseEditor** — the hero's six-slot `ShowcaseGrid` (`1 · Thumbnail`), standing in Edit mode
  with no pencil; it reorders the Kanban way (Decision #693) and writes the new order
  optimistically, rolling back if the save fails;
- files dropped on a slot fill it, then the empty slots in order (`core/showcase-drop.ts`), the slot
  under the pointer outlined in dashed `--primary`. **ReviewsList** summary (`.pf-rsum`) — a solid
  `--surface-1` region (no border): the score at the display register, its stars and count, the
  5★→1★ bars (`--pf-share`), each side's score under All, following the stance filter;
- rows below are hairline-separated, the review set as a quote. **ProfileAvailability** — a solid
  `--surface-1` region: the status dot and a semibold status with its next edge, `zone · time` as
  Meta, a Mon–Sun `ol` of 24-hour tracks (`--surface-2`) with the day's bands, today in
  `--on-surface` and a now tick while the clock is shown, then Book consultation · Edit hours · Full
  calendar.
- Feature components, not `@projective/ui` roster entries, until a second surface needs them.
