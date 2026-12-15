# Security, moderation and AI: open findings

> **Evaluation, not binding.** What the 2026-10 and 2026-11 audit of the contact-leakage pipeline, two-zone moderation, malware scanning, and the grants, policies and triggers of `comms`, `files`, `search` and `ops` found and nobody has
> closed yet. Work orders: [`build-prompts/trust-safety.md`](../build-prompts/trust-safety.md).
> Rulings: #340, #345, indexed in [`rulings.md`](rulings.md).
>
> Cited elsewhere as **SEC**. Short names and file codes: [`README.md`](README.md). Findings `E1`–`E8`, `L1`–`L9`, `T3-n`, `Z1`–`Z6`, `P-n`, `R1`–`R5`, `V1`–`V6`, `AV-n`, `G1`–`G20`.
>
> The full audit, with its evidence, option analyses and fixed findings: `git show d684ae86:documentation/architecture/SECURITY_MODERATION_AND_AI_GAPS.md`.
> Section numbers below are that text's.

## Open findings

### 7. Decision #340 — security & moderation flags

| Flag | Question | Proposal | Ruled (FQ Part C) | Status |
| :-- | :-- | :-- | :-- | :-- |
| (g) | Known-hash matching for illegal imagery in the private zone (§3.4) | Counsel ruling; recommended in both zones as platform integrity | T5 ⚖️ | Built, off (T·H1, #731; flag off until counsel) |

### 8. Remediation map

| ID(s) | Priority | Prompt | Status |
| :-- | :-- | :-- | :-- |
| V3, V5, V6 | P2 | T·SN2 | Open |
| #340 (b) scope; (e) public library rows; (g) hash matching | P2 | T·P2b; T·SN3; T·H1 | Ruled (T1, T3, T5 ⚖️) · (b) Fixed (#636) · (e) Fixed (SN3, #645) · (g) Built, off pending counsel (H1, #731) |
| Docs sweep and the decision rows | — | T·Z1 | Open → Z1 |

## The work order has landed, the finding is not re-checked

The last sweep left these open, waiting on a prompt that has since landed. Check the code before you
rely on either state; the track's docs sweep closes them.

- §2.1: 2 · Database enforcement, 3 · Async deep NLP, Public copy
- §3.3: R4, R5
- §4.3: AV-2, AV-3
- §5: G15, G16
- §6: 3, 4
- §7: (c)
- §8: Safety node

## Kept designs

### 2.3 Tier 1 — the contract to build

- **Where.** One pure module, `packages/types/comms/pii-detect.ts` (types package, so the composer
  can run the same function advisorily), called by **both** send doors before the insert:
  `MessagingBackendService.sendMessage` and `ProjectBackendService.sendMessage`, plus
  `comms.send_request_message`'s caller and every L7 surface's write service.
- **Pipeline.** NFKC → strip `\p{Cf}` (zero-width) → fold confusables (a vendored Unicode
  `confusables.txt` subset; Latin, Cyrillic, Greek and full-width digits are enough to start) →
  collapse `at`/`dot` spellings → extract URLs and bare domains (`linkify-it`, registrable domain
  via `tldts`) → match the payment/messaging host list **read from the same SQL source as Tier 2** →
  Luhn on 13-19 digit runs → mod-97 on IBAN-shaped runs.
- **Output.** `{ refused: boolean, categories: PiiCategory[] }`. A refusal is `422` with the
  category list; the composer shows it inline. Refusals are counted, not stored (#147 flag (b) still
  needs a ruling on refusal logging; recommendation: count per user per day in `ops.log_entries`,
  never the text).
- **Contract test.** One fixture corpus (`packages/types/comms/pii.fixtures.ts`) run against
  `pii-detect.ts`, `maskPii`, and — through a probe — `comms.mask_pii`, asserting Tier 2 masks every
  case Tier 1 refuses.

**Ruled:** T4 — refusals are logged as a count per user per day, never the text (#147 (b)); T2.1
places Tier 1 in-process on the send path. **Status:** Fixed (T·P1d, `1bc5fa57`, #628) at the single send door
COMMS MS2 built (`4958c708`) and before a hiring request's intro is recorded; refusals counted in
`ops.refusal_counts`.

## Closed

Fixed, ruled with nothing to build, superseded, or compliant when audited.

- §1: E1, E2, E3, E4, E5, E6, E7, E8
- §2.1: 1 · In-process pre-filter
- §2.2: L1, L2, L3, L4, L5, L6, L7, L8, L9
- §2.4: T3-1, T3-2, T3-3, T3-4
- §3.1: Z1, Z2, Z3, Z4, Z5, Z6
- §3.2: P-1, P-2, P-3, P-4, P-5
- §3.3: R1, R2, R3
- §4.2: V1, V2, V3, V4, V5, V6
- §4.3: AV-1, AV-4, AV-5
- §4.4: AV-6, AV-7, AV-8
- §5: G1, G2, G3, G4, G5, G6, G7, G8, G9, G10, G11, G12, G13, G14, G17, G18, G19, G20
- §6: 1, 2
- §7: (a), (b), (d), (e), (f), (h), (i), (j), (k), (l), (m)
- §8: E4 / G20; G8, E3 / G1; G2, E1 / L1; L2, E2 / L3, E5 / G11; E7 / G3, E8 / G10, E6 / G12, G16, L4 (a)(c); L5; L6; G9, Z2; V1, V2; V4, Tier 1, R1, R4, R5, R3, R2, L7, §2.5 public-copy triggers, G5, G6, G13, G14, G15, L9, G17, G18, Doc corrections
