# Build prompts

Work orders for Claude Code: one file per track, open work only. **They do not bind.** A prompt that
contradicts a source document is wrong, whatever it says (root `CLAUDE.md` §0).

| File | Holds |
| :-- | :-- |
| [`HEADER.md`](HEADER.md) | What every session reads before it runs a prompt, and how to start one |
| [`DONE.md`](DONE.md) | The ledger: every prompt that has landed, its commit, and where its text can still be read |
| The track files below | Each track's waits, stops, rules and open prompts |

## 1. Open prompts

Checked against the code on 2026-12-15 at `d684ae86`. "Runnable now" lists prompts whose waits are
all met.

| File | Scope | Open prompts | Runnable now |
| :-- | :-- | :-- | :-- |
| [`comms.md`](comms.md) | Messaging, notifications, search; the hosted delivery proof | NT5, NT6, CD2, Z1 | NT5; NT6 (its 🧑 first) |
| [`finance.md`](finance.md) | Finance engine, Stripe, wallet, checkout; **owns the finance SQL lane** | E1, E2, E3, MR9, Z1 | E3; E1 |
| [`identity.md`](identity.md) | Identity, privacy, workspaces, erasure, MFA | RLS1, X1, X2, Z1 | X2 |
| [`legal.md`](legal.md) | The legal library, chain of title, seller tax, AML | LG9 | None: it closes the track |
| [`marketplace.md`](marketplace.md) | Checkout and orders, reviews, the seller catalogue | SC9, MKZ | None: SC9's next phases wait on rulings |
| [`operations.md`](operations.md) | Deployment, scheduler, alerts, backups, releases | OPS7, OPS8, OPS9, OPS10 | OPS8, OPS9, OPS10; OPS7 with the owner |
| [`optimization.md`](optimization.md) | Read paths, shared rules, design-system gates | WP2 (step 5), WP7, WP9, Q15, Z1 | WP2 (step 5); WP7; WP9 |
| [`platform-migration.md`](platform-migration.md) | Deno → Node.js, and Fresh → our own page layer | RT10, RT11, RT12 | None: RT10's staging flip waits on OPS7 |
| [`projects.md`](projects.md) | Projects, tickets, files and the live-provider proof | EX4, FL2 (step 5), LP1, PJZ, PM-Z1 | EX4; FL2 with the owner; PM-Z1 |
| [`scheduling.md`](scheduling.md) | Calls, sessions, calendar | SCH-Z1 | SCH-Z1 |
| [`subscriptions.md`](subscriptions.md) | The plan ladder, `/pricing`, agency scale | S8, X1, X2, Z1 | S8, X1, X2 |
| [`trust-safety.md`](trust-safety.md) | The leakage pipeline, moderation, the safety node | N8, N9, Z1 | N8 and N9, in `Projective-Safety` |

IDs repeat across tracks (`Z1`, `X1`, `X2`), so cite them with the track: "IDENTITY X2".

## 2. The closing duty

Every session that runs a prompt lands these edits in the same commit as the work.

1. **Done.** Delete the prompt's whole section. Add its row to its track's table in
   [`DONE.md`](DONE.md): `| ID | what landed | <commit> | <commit>^ |`. Take its ID out of the waits
   and the table in §1.
2. **Partly done.** Delete the steps that landed and rewrite the prompt's one Status line to name
   what remains. Keep the remaining step numbers.
3. **A 🧑 stop was ruled.** Replace its options with the ruled step and its decision number.
4. **A premise was stale.** Correct the line in place. Never add a note beside it.
5. **You built a step of another prompt.** Apply 1–4 to that prompt, in the file that holds it.
6. **The audit.** Delete the finding's row and add its ID to the audit's "Closed" list.
7. **References.** Run `git grep -n "<ID>" documentation/` and update every place that still calls
   the prompt open: the Track cells of `production-readiness.md` and `user-flows.md`, the audit, and
   other prompts' waits.
8. **The file is empty.** When the last prompt leaves, delete the file and its row in §1, and repoint
   its links.

## 3. Writing a prompt

- It goes in its domain's file. Never start a second file that patches the first.
- It is self-contained: the role, the context with its evidence and ruling, the files, the numbered
  steps, the acceptance, and what else lands in the same change. Do not restate
  [`HEADER.md`](HEADER.md).
- One Status line per prompt, which each run **replaces**:
  `> **Status YYYY-MM-DD:** steps 1–3 landed in <sha>; steps 4–6 are open.`
- Step numbers never change, so a citation such as "FL2 step 5" keeps working.
- Never record that something is done anywhere but [`DONE.md`](DONE.md). A ✅ beside a landed prompt
  in a waits table is noise: delete the row.

## 4. Shared constraints

- **One local database.** At most two SQL sessions run at once, across every track, on disjoint
  migration files.
- **The finance SQL lane is serial.** One prompt at a time writes the money files; its order is in
  [`finance.md`](finance.md).
- **One writer at a time** for each of these, across every track:

| File | What it holds |
| :-- | :-- |
| `00001240`, `00001200`, `00001210`, `00000017` | Finance money movement, splits and releases, orders, tables |
| `00001230` with `stripe-webhook.ts` | Stripe effects |
| `00001150`, `00001155` | Stage funding; sessions |
| `00001020`, `00001060` | Workspaces; erasure |
| `00001300`, `00001310` | Comms; the notification engine |
| `00002500`, `00002510`, `00002520` | Grants |
| `00005010`, `00005060` | The notification catalogue; scheduled jobs |
| `live-wallet.ts`, `wallet-scope.ts` | The wallet's read path |
| `features/devtools/**` with `dev-seam.ts` | The Dev Context Switcher |
| `DESIGN_SYSTEM.md` and its parts, `production-readiness.md`, `user-flows.md` | Pull before each edit |
