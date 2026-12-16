> The PR validation checklist every change is judged against (former root CLAUDE.md §9).

## 9. PR Validation Checklist

- [ ] No source-of-truth doc contradicted (or the doc was updated in the same PR).
- [ ] Schema change edited **in place** into the consolidated `vvvvtooo_type_purpose.sql` files (no
      new ALTER-on-top migration; columns folded into `CREATE TABLE`); each statement in its correct
      category; Zod + `documentation/database/*` updated together.
- [ ] A migration, RPC, policy or grant change passes `npm run test:probes:fresh` (`db:reset`,
      then every `supabase/probes/*.sql`, the committing concurrency probes included), or
      `npm run test:probes` when the shared local DB must not be reset. A new invariant ships its
      probe (SYSTEM_ARCHITECTURE §Testing Protocols).
- [ ] Islands dumb; routes thin; services fat; aliases only.
- [ ] Pure CSS + BEM, token-only; Material lib only in `packages/ui/system/`.
- [ ] Separation-hierarchy, a11y overlays, reduced-motion, ARIA, responsive all satisfied.
- [ ] **No card-in-card**; no box around static content; no translucent region backgrounds; one
      separation device per boundary; no translucent `--primary` wash on an active navigation-rail
      item or middle-nav row — `--surface-2` / `--on-surface` (§3.6 · DESIGN_SYSTEM
      §B.4.2/§B.9.7).
- [ ] **No tagification** — non-actionable metadata is inline middot-separated text, not chips; no
      two adjacent non-interactive fills; a permitted chip or tag is a solid tonal step, never a
      translucent `--primary` wash (§3.7 · §B.11, §B.11.6).
- [ ] **Button Interaction Matrix** (§3.13 · §B.8.1) — each filled button takes its tier's fill:
      `severity="accent"` (monochrome, Decision #424) only for a commit inside a financial /
      conversion flow or the act that starts one; monochrome inverted for structural commitments; teal for major navigation
      active states and core workflow commits; utility actions
      `severity="neutral" variant="outlined"`; `accent` and `neutral` on `Button` only; one fill
      per region (the profile rig's Hire + Add to project the one exception).
- [ ] **Typographic registers** honoured — no `--fw-bold`+ headings, no weight-only level splits,
      `tabular-nums` on changing figures (§3.8 · §A.4).
- [ ] **`backdrop-filter`** only in the three sanctioned cases, on a `::before` underlay (§3.9 ·
      §B.4.3).
- [ ] **Entity-view routes**: the transaction lives only in the bounded purchase card (the
      `.evp-frame` END column, no inner scroll) at ≥ 1024px of content and only in the body below it;
      the creator is named once, in the byline; no shell lane for a listing (§3.10 · §D.7/§D.8,
      Decision #424).
- [ ] **Press feedback & contrast invariant** (§3.12 · §B.12) — a pressable control compresses via
      `transform` only; no interaction moves a box-model property; both reduced-motion channels set
      `transform: none`; every filled pair measures ≥ 4.5:1 in all four mode/contrast states, a
      mode-adaptive pair ≥ 7:1 in dark, and none narrows under high contrast;
      `--primary`/`--on-primary` are byte-identical in every state (§A.1.1); `--accent`/`--on-accent`
      are the inverted page pair — ≥ 4.5:1 in all four states, ≥ 7:1 in dark, never narrowing,
      achromatic, and a zero tonal step with the border-channel hover (§A.1.2, Decision #424);
      hover/active never lower a filled label's contrast nor push its fill under 3:1 against a
      surface it sits on.
- [ ] Lifecycle change reflected in `PRODUCT_MANAGEMENT.md`.
- [ ] Any new/changed simulatable axis mirrored in the Dev Context Switcher (`features/devtools/`) —
      `DevOverrides` field, `DevOption` list, panel control, and `reflect()` `data-dev-*` write
      (§5).
- [ ] `XXXX-XXXX` placeholders; RLS-aware queries.
- [ ] A new env key goes in the manifest, SA's contract and .env.example in the same change;
      env-contract.contract.test.ts enforces it. A planned key flips to live when its feature lands.
- [ ] A new top-level route segment is added to `org.fn_is_reserved_handle` AND
      `packages/types` `RESERVED_HANDLES` in the same change (the handle namespace guard —
      `packages/types/workspace/workspace.contract.test.ts` fails otherwise; ROUTING.md
      §Reserved-handle precedence, Teams P1).
- [ ] JSDoc + regions present; no meta-comments.
- [ ] A test registers through `import { test } from "@projective/testing"` (never from `vitest`),
      asserts with `@std/assert`, and reaches files, processes and the environment through
      `node:fs`, `node:child_process` and `node:process` (guardrails §7, Decisions #756, #758, #768).
- [ ] A new dependency has an exact pin, its reason in the root `package.json` `//dependencies`, and
      `package-lock.json` in the same change (`npm install --package-lock-only`); a tool is a
      `devDependency`.
- [ ] Consistent with the §8 Resolved Decisions; any **new** cross-doc conflict is flagged + logged,
      not silently resolved.
- [ ] No page/business logic added before the foundational doc + package layer is in place.
- [ ] A change that closes, opens or narrows a tracked gap updates its row in
      `readiness/production-readiness.md` and/or `readiness/user-flows.md` (status + evidence),
      recomputes that file's scoreboard by its published formula; a newly found gap gets a row
      (Decision #444). No score history line: git keeps it.
- [ ] A change that runs a build prompt (any work order in `build-prompts/`, or a step of one) does its
      closing duty in the same change (`build-prompts/README.md`). A done prompt leaves its file for
      one line in `build-prompts/DONE.md`. A partly done prompt keeps only its open steps under one
      status line. Every reference to it, and the registry row, are updated (Decision #526).
- [ ] A document that is renamed, merged or deleted has every link to it fixed and a row in
      `reference/moved-docs.md` (Decision #765). A new section of a big document goes in the part that
      owns its topic, with the index row updated.
