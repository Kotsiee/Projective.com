# Marketplace build prompts

Basket, checkout and orders, reviews, and the seller catalogue. Readiness: USER_FLOWS MK. Rulings:
#485–#506, #525 and #393 (the asset-delivery phases). Specs:
[`asset-delivery.md`](../architecture/asset-delivery.md) and
[`anti-piracy.md`](../architecture/anti-piracy.md). Read [`HEADER.md`](HEADER.md) first.

## Order and waits

- **SC9** runs once per #393 phase. Phases 0, 1, 2 and 6 have landed; the rest wait on rulings (the
  table under the prompt). A phase that edits `place_wallet_order` takes a turn in the finance SQL
  lane ([`finance.md`](finance.md)); otherwise it is the second SQL session.
- **MKZ** runs last.

## Stops

| Question | Prompt | Recommendation |
| :-- | :-- | :-- |
| 🧑 #393 A1, A3–A5, A9, A11 and B1–B10 | SC9 | Per phase, as the spec recommends |
| 🧑 Close #219 (d) as sanctioned | MKZ | Yes: the architecture already names it the second sanctioned loosening |

**For counsel** ([`counsel-brief.md`](../readiness/counsel-brief.md) Part E.2). Each is built behind a
switch that stays off: the tax obligation and its tax-exclusive display (E2.20, E2.21), the basket
nudge's consent basis (E2.8), the refund refusal after delivery (E2.11), the marketplace licence wording
(E2.14) and the notice regime (E2.10). One more is a money question: **may a buyer-started refund of a
card-paid line land in the wallet?** (E2.13). UK consumer rules generally expect the original payment
method unless the buyer agrees otherwise; DB21 credits the wallet and MR3 keeps card refunds
operator-only.

## Live runs still to record

Built, but never walked live. Record each in its row's evidence.

| Built by | Walk | Rows |
| :-- | :-- | :-- |
| CK1 (#488 (m)) | A wallet and a test-mode card purchase, both files of a two-file bundle, a second buyer's 404, the confirmation and Purchases | MK-29, MK-37 |
| CK7 (#491) | Request → offer → accept → pay → the engagement's board | MK-16 |
| SC3 (#498) | The seller opens a cohort; a buyer reserves a seat and checks out | MK-12, MK-40 |
| SC11 (#541) | A seller switches a group session to Rolling weekly and sets each session's time; a buyer picks a start and checks out | MK-63 |
| CK6 (#504), the owner's | `--apply` on a hosted host, then Apple Pay (iOS Safari), Google Pay (Android Chrome) and PayPal | MK-23 |

## Track rules

- Log one decision row for the work: what is now true, the date, the prompt ID, the USER_FLOWS rows it
  moves, OWNER RULINGS, BUILT, and FLAGS (a)… for what you leave open.
- Planned, with no prompt: the wallet-plus-card split (MK-21, CO17). MK-27 (pay in your own currency)
  stays ⏸ until counsel answers #435 (a).

## Readiness rows

| Row | Now · Crit · Gate | What is left |
| :-- | :-- | :-- |
| MK-20 | 🟡 · Crit · PROD | ⚖️ Counsel, then the tax switch in the target environment |
| MK-23 | 🟡 · High · UAT | The owner's device runs on a hosted domain |
| MK-24 | 🟡 · Normal · UAT | A business buys Business Pro, sets monthly invoicing and places an on-account order |
| MK-28 | 🟡 · Normal · PROD | The FX provider's App ID (#573) |
| MK-29, MK-37, MK-40 | 🟡 · UAT | Their live runs, above |
| MK-41 | 🟡 · Crit · PROD | A hosted environment's safety node (PRD-D10) |
| MK-42 | ✅ · Normal · UAT | MKZ clears its note |
| MK-46 | 🟡 · Normal · PROD | ⚖️ Counsel's licence wording, then `sale_grants_enabled` |
| MK-47 | 🟡 · High · PROD | SC9: every ASSET and ANTI_PIRACY phase |

## Prompts

### SC9 — One #393 phase (run once per phase)

> **Status 2026-12-01:** partly done, once per phase. Phase 0 was CK1 (#488); phase 1 landed
> (#SC9P1): no signed read URL reaches a browser, and `/api/files/object` is a `308` to the proxy.
> Phase 6 landed in `71d4dfd6` (#656): a source-code purchase installs from a private npm
> registry with a revocable token, and a licence gateway signs verdicts a kit fails open on. A7 is
> ruled (#657: a sale original may be up to 2 GiB). Phase 2's step 1 landed in `859e8829`
> (#658): a product's files pass the format whitelist, the archive rules and the malware scan at
> attach and at publish. Step 2 landed in `d53b0c92`
> (#659): a file to sell uploads resumably up to 2 GiB and is checked in the background; a 1 GiB
> upload resumed in a live walk. Phase 2 is done. The others wait as the table says.

The rest of MK-47.

```text
PROMPT SC9: architecture/asset-delivery.md §14 phase <N> (or architecture/anti-piracy.md §14 phase <N>)

ROLE: as the phase needs. A phase that edits place_wallet_order takes a turn in the finance SQL lane.

CONTEXT: CK1 built phase 0 (#488), #SC9P1 phase 1 and #656 phase 6. Read the phase's row in §14, every section
it names, and its rulings in §13 (A1-A11) or architecture/anti-piracy.md §13 (B1-B10). A2 is ruled (#499),
A6 and A8 (#488), A7 (#657), A10 (#658); Decision #393 logs the rest as open. USER_FLOWS MK-47 counts them (16 of 21
open): correct its count when your phase rules more.

🧑 DECISION (before any code): put each of the phase's rulings to me with the spec's
recommendation; build nothing that depends on one I have not answered. A ⚖️ ruling: build behind
a param or env flag that stays off.

STEPS: as the phase's row says, red first. Its "Done when" is the acceptance.

SAME CHANGE: the spec marks the phase built and corrects any stale line it cites; ROUTING.md for
routes; SYSTEM_ARCHITECTURE.md §Environment Variable Contract and .env.example for any key
(XXXX-XXXX placeholders); documentation/database/*; one decision row per ruling set.
```

| Phase | Delivers | Waits for |
| :-- | :-- | :-- |
| 3 | The edge host, `SUPABASE_PUBLIC_URL`, the link resolver | Your edge choice; A5 |
| 4 | The sandbox origin, the CDN, previews, private buckets | Phase 3; A1, A4 |
| 5 | Fingerprinting, by format | ANTI_PIRACY B-rulings |
| 7 | Leak monitoring and takedown packs | ANTI_PIRACY B-rulings; plan gates (PRD-F14) |

Readiness: **MK-47** → ✅ once every ASSET and ANTI_PIRACY phase has landed (SC8 has, #652).

### MKZ — The rows, the work orders and the specs agree with the code

> **Status 2026-11-23:** open; runs last. Step 3 is void: the stale-text list it fixed was folded
> into the prompts on 2026-11-23.

```text
PROMPT MKZ: The marketplace readiness rows, the work-order files and the specs agree with the code

ROLE: Documentation engineer. App lane, last.

STEPS:
  1. Re-check every row of USER_FLOWS §Basket, checkout & orders, §Reviews and §Seller catalogue
     (and MK-12, MK-16) against main: the status, the "What's missing" text and every file:line,
     and whether each live run listed above is recorded.
  2. MK-42: x-frame-options is SA's "second sanctioned loosening" (SYSTEM_ARCHITECTURE.md
     :2831-2839, #217 ruling (j)). 🧑 Ask me to close #219 (d) as sanctioned; then the row cites
     SA instead of the flag.
  4. This file: every "Readiness rows" line names an open work order or what it still waits for.

SAME CHANGE: docs only.
```

Readiness: **MK-42**'s note; the scoreboard as it then stands.
