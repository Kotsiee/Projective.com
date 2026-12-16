# CLAUDE.md — Documentation Guardrails

Rules for anyone editing anything under `documentation/`. The domain `CLAUDE.md` files
([`business/`](business/CLAUDE.md), [`database/`](database/CLAUDE.md), `packages/ui/`) defer to this
one. It sits under the root [`CLAUDE.md`](../CLAUDE.md).

## The document map

| Concern | Canonical home |
| :-- | :-- |
| Business and product logic (SSOT) | [`business/PRODUCT_SPEC.md`](business/PRODUCT_SPEC.md); numbers in [`business/finance-model.md`](business/finance-model.md) |
| Technical architecture (SSOT) | [`architecture/SYSTEM_ARCHITECTURE.md`](architecture/SYSTEM_ARCHITECTURE.md) |
| Page and API routes | [`architecture/ROUTING.md`](architecture/ROUTING.md) |
| External providers and integrations | [`architecture/external-providers.md`](architecture/external-providers.md) |
| Deployment: environments, bring-up, release, rollback | [`architecture/deployment-runbook.md`](architecture/deployment-runbook.md) (Decision #512) |
| Design system and component layer | [`design-system/DESIGN_SYSTEM.md`](design-system/DESIGN_SYSTEM.md) |
| Work hierarchy and status machine | [`PRODUCT_MANAGEMENT.md`](PRODUCT_MANAGEMENT.md) |
| Per-domain schema | [`database/`](database/README.md) |
| Feature flows | `flows/` |
| Launch gaps and user-flow status | `readiness/` (Decision #444) |
| Audit findings still open, and the owner's rulings | [`audits/`](audits/README.md) |
| Work orders, all of them | [`build-prompts/`](build-prompts/README.md) (Decision #526) |
| Decisions, guardrails, the PR checklist, old names | `reference/` |

[`README.md`](README.md) is the same map by question ("I want …").

## An index and its parts

A document past about 40 KB is an **index plus parts**: the index keeps the document's name and path,
and a sibling folder holds the parts (`business/PRODUCT_SPEC.md` and `business/product-spec/*.md`).

- **Read the index, then only the part you need.**
- **Edit the part, not the index.** The index holds what applies everywhere, and one row per part.
- **Section numbers and names are permanent**, because code and decisions cite them. Moving a section
  to another part changes the index's row, never the number.
- A new section goes in the part that owns its topic. A new part gets a row in the index in the same
  change. Split a part once it passes about 40 KB.

## Working posture

An agent edits these docs as the **Strategic Partner & Systems Consultant** defined in the root
[`CLAUDE.md`](../CLAUDE.md), which owns the role, the source-of-truth order and the review protocols.
Proposals are tested against [`business/strategy.md`](business/strategy.md).

## Core rules

1. **All markdown lives here.** The only exceptions are the operational `CLAUDE.md` files, which sit at
   the roots they govern and point back here.
2. **Rollup, not restatement.** A satellite never restates a source of truth: it links to it.
   Duplicated content is a bug; consolidate or delete it.
3. **Same-change rule.** A business rule lands in `PRODUCT_SPEC.md`'s part (a number in
   `finance-model.md`'s) in the same change as the code. A schema change lands in `database/*` and the
   Zod type together. A lifecycle change lands in `PRODUCT_MANAGEMENT.md`. A token or component change
   lands in `DESIGN_SYSTEM.md`'s part.
4. **Keep what is true, not what happened.** A document says how things are now. Git and the decision log
   keep the history: no change logs, no "fixed on" notes, no struck-through rows. A closed audit finding,
   a done prompt and an answered question leave their file.
5. **Surface conflicts.** Never silently resolve a contradiction between docs. Log it in the decision log
   (root [`CLAUDE.md`](../CLAUDE.md) §8) and ask.
6. **Move, then map.** When you merge, rename or delete a document, fix every link to it and add its row
   to [`reference/moved-docs.md`](reference/moved-docs.md) in the same change. No redirect stubs. Never
   delete a rule that is still true: move it first.
7. **Names.** `UPPER_SNAKE.md` is kept for the contracts code cites (`PRODUCT_SPEC`,
   `SYSTEM_ARCHITECTURE`, `ROUTING`, `DESIGN_SYSTEM`, `PRODUCT_MANAGEMENT`, `LANDING`). Every other
   document is `kebab-case.md`.
8. **Formatting.** Tables are not padded: `| a | b |`, with `| :-- |` rules. `npm run fmt:check` skips this folder
   (`dprint.json`), because padding made some tables more than twice as long to read. Files are CRLF in a
   Windows checkout: edit them with an editor tool, never `sed`.
