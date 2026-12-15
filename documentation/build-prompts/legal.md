# Legal build prompts

The legal library, chain of title, seller tax documents and AML signals (cited elsewhere as
LEGAL_COMPLIANCE). Readiness:
PRODUCTION_READINESS §M, with ID-11 and MW-55 to MW-58 of USER_FLOWS. Rulings: #270, #336 I1, #490,
#527–#531 and #626. Counsel's questions: [`counsel-brief.md`](../readiness/counsel-brief.md). Read
[`HEADER.md`](HEADER.md) first.

One prompt is left, **LG9**, and it closes the track. Everything else waits on counsel, the owner or a
hosted environment.

## What is left, and whose it is

| Row | Gate · Crit | Waits for |
| :-- | :-- | :-- |
| PRD-M1, ID-11, MW-56 | PROD · Critical | ⚖️ Counsel signs the library. Then the owner sets `reviewedAt` on every current version and the reconstructed 1.0 baselines go (#270 (b)) |
| PRD-M3 | PROD · Normal | OPERATIONS OPS7: `account-data-exports` returns a 2xx from the hosted scheduler |
| PRD-M4 | PROD · High | The owner's signing key and the legal bearer in each hosted environment; counsel rules E2.16 and E2.17 |
| PRD-M5, MW-57 | PROD · High | ⚖️ Counsel confirms the obligations; then `tax_collection_enabled` goes on in the target environment |
| PRD-M7 | PROD · High | ⚖️ Counsel confirms E2.23, the tax code is chosen, and `platform_fee_tax_enabled` goes on |
| PRD-M9 | PROD · Normal | 🧑 Its own decision row first (#529 (d)): capture a card and payout-bank fingerprint |

**The owner's actions:**

- The data controller's identity: legal name, company number, registered address, ICO registration
  and the data-protection contact. No agent invents them.
- After counsel signs a document, run the sign-off runbook (Part E.4).
- The switches, in each hosted environment, once counsel has answered: `tax_collection_enabled`, the
  Safety Hold (`aml_safety_hold_enabled`) and `platform_fee_tax_enabled` with its
  `platform_fee_tax_code`.
- Generate `LEGAL_DEED_SIGNING_KEY` (`.env.example` has a one-line generator) and set it with
  `LEGAL_CRON_SECRET` and its Vault copy (`deno task cron:vault`). No agent sees the private key; until
  then the transfer-record job issues nothing.

## Track rules

- **No agent sets `reviewedAt`**, and no agent switches a ⚖️ item on.
- Code says "deed"; the interface says "Transfer record", until counsel rules on the name (E2.17).
- The platform account is GB (#423 (B)). The spec's 1099 and W-9 wording was written for a US
  platform; #527 (A) is for counsel.
- `00001240` and `00000017` are FINANCE's: take a turn in its SQL lane.

## Prompts

### LG9 — Close §M (last)

> **Status 2026-11-23:** open; runs last.

```text
PROMPT LG9: Re-verify every §M row and the five legal flows against HEAD, re-score, and hand off

ROLE: Readiness steward. Docs only.

STEPS:
  1. For PRD-M1 – M7, PRD-A4, ID-11 and MW-55 – MW-58: re-check the evidence at HEAD. Name the
     commit that closed each one, or say what is left and who holds it (counsel, a switch, a
     hosted step).
  2. Recompute §M's line and the three tier rows of PRODUCTION_READINESS's Scoreboard and of
     USER_FLOWS's Scoreboard and cluster line; bump **Last verified**.
  3. Update this file: "What is left" names what each open row still waits for. If nothing is left
     but counsel and the owner, move that table to counsel-brief.md and delete this file.

ACCEPTANCE: every number recomputes from the rows; no row cites a prompt that did not land.
```

Readiness rows: all §M rows, as found.
