# The owner's rulings on the audits (2026-10-30)

> **Status: ruled.** The owner's answer to every question the 2026-10 audits raised, as recorded by
> Wave 1.1. The full text of each ruling is under **OWNER RULINGS** in the decision row named in
> "Settles" (the first row named is the primary one). Cited elsewhere as "ruling M1", "ruling C2 (a)"
> or "FQ Part C". The form itself, with every option:
> `git show d684ae86:documentation/architecture/FOUNDER_QUESTIONNAIRE.md`. Its counsel briefs, Parts D and E, are
> [`readiness/counsel-brief.md`](../readiness/counsel-brief.md).

- ⭐ = the audit's recommendation, taken.
- ✎ = the owner's own answer.
- ⚖️ = ruled, pending counsel: built behind a flag that stays off.
- "Reading" = an architect's reading of an answer, put to the owner and not objected to.

| ID | Ruling | Settles |
| :-- | :-- | :-- |
| Q0.1 | ⭐ Scheduling takes #343; FBP's "#251 (x)" re-point to #337 D-items; F0 becomes a superseded note | #343; #337 (FA's "#251") |
| Q0.2 a | ⭐ Yes: drop the client write policies on 6 buckets, and SVG from `public_assets` | #340 (d), E8/G10 |
| Q0.2 b | ⭐ Yes: drop `security.refresh_tokens` and `security.turnstile_verifications` | #336 (G), IW-M6 |
| Q0.2 c | ⭐ Yes: RESTRICT on `payout_splits`, `split_rules`, `contribution_agreements`, `vault_permissions` | #336 (G), K11 |
| Q0.2 d | ✎ Keep `finance.escrows.fx_*`, marked reserved (M5 (c) builds conversion now) | #337, FBP DB8/C7 |
| Q0.2 e | ⭐ No: retire `awaiting_payment` in the comment only | #337, FBP DB7 |
| Q0.2 f | ⭐ Yes: delete `search.fn_search_entities` and `fn_search_global` | #340 (E), G11 |
| Q0.3 | ⭐ Register the whole set, plus N1's card-payment recovery sweep. Reading: the workload-report sweep is not in this set; PM-WP5 registers it with its fixes | #343 D9; #338 (a) D1; #203 (a); #290 (a); #337 N1 |
| Q0.4 | ⭐ Approve the factual sweep (doc halves applied in Wave 1.1; code-comment halves wait for Wave 2) | #340 (a)(h)(j)–(m); #339 (e)(i)(k)(l); FDD X11–X14, X19, X22, X23, N30; FA (d)(s); IDG §4; #343 (c) |
| Q0.5 | Reading: the Wave 1 brief stands over the form's edit permission, so the diff is drafted for the owner to apply | #341 (a) Q1; #337 X4 |
| M1 | ⭐ A: product sales pay the seller's Standing-tapered commission; #187's payer rate covers escrow fees only. ⭐ /pricing: the fee in one sentence, the taper in one line; ✎ "negotiable fee" = a contract term via `negotiated_rates`, never a plan perk | #337 D-3 (X3, X4, N3, FA (q)); #252 (l) |
| M2 | ⭐ A now (a conservation-identity view), B (shadow double-entry) before scale. ✎ ⚖️ How long escrow may sit in the platform balance: open, no owner position | #337 D-5 (X6, X8); #54 (b) |
| M3 | ⭐ A: freeze the payee's pending rows inside the 7 days | #337 D-6 (X9), FA (c), #126, #191 B3 |
| M4 | ⭐ A: payout-ready at publish, at booking and for paid calls, and for every team shareholder. ⭐ Show readiness on the roster, refuse at accept | #337 D-7 (X10), FA (e); #252 (i) = #196 (b) |
| M5 | ⭐ (a)(d)(e)(f); ⭐ (b), with ✎ detection that only suggests a country and sets a guest's display currency; ✎ (c) build the disclosed-spread conversion now; 🧑 the margin value | #337 D-8 (X21), FA (m)(n)(o), #54 (a) |
| M6 | ⭐ Lock each control until its engine runs (schedules → pots → smoother); ⭐ a pot is an earmark | #337 D-10 (X17), FA (j) |
| M7 | ⭐ C then A; ✎ one-offs and pipelines; reading: +10 % is the starting dial | #337 D-11 (N4); #338 D16-a |
| M8 | ⭐ All five commerce rules | #337 D-12, FA (p)(r) |
| M9 | ✎ "Most widely acceptable in law" → reading accepted: the money stays in Stripe and FM §8 is amended. ⚖️ | #337 X20; #202 (a) |
| M10 | ⭐ (a) co_op fallback, the departed finder's cut dropped; ⭐ (b) redistribute by the split rule; ⭐ (c) [1] per-engagement contribution agreements | #337 (FA (f)/A19); #336 F3 rider; #252 (d), X1 |
| C1 | ⭐ Paid calls off now, then Option C | #343 D1; #337 D-2 (X2) |
| C2 | ⭐ (a) 100 % forfeit; ⭐ (b) C (the money window, a 60-minute grace, a provider move counts as a cancellation); ⭐ (c) a 24 h review window, then 7 days pending | #343 D2; #337 D-1, D-4 (X1, X5); #71 (a), #72 (b), #211 (c) |
| C3 | ⭐ The door matrix | #343 D3 |
| C4 | ⭐ (a) Fresh + pg_cron `http`; ⭐ (b) per-registrant links; ✎ (c) the `ENCRYPTION_KEY` env; ⭐ (d) the Zoom seed set to true; ✎ provider meetings created automatically, with links for both sides | #343 D6, D4, (b), (d); #59; #335 (b) |
| C5 | ⭐ Held for review; "> 80 %"; a missing "left" is not presence | #343 (S-08, S-21) |
| C6 | ⭐ D5, D7, D8 | #343 D5, D7, D8, (a) |
| C7 | ⭐ Authoring hidden; Month scrolls continuously | #343 (S-25), (e) |
| P1 | ⭐ B now, A later; ⭐ the no-deadline fallback; ✎ owner + acting reviewer notified; ✎ the chained ticket is cancelled | #338 (b) D2; FDD D-9 (b); #198 (b)(e)(f) |
| P2 | ⭐ (a) B + C; ⭐ (b) hard-delete only untouched rows, archive the rest; ⭐ (c) write `refunded` | #338 (c)(d) D3, D4; #163; PMA S13 |
| P3 | Build: ghosting auto-approve (⭐), workload reporting (✎), the stage-dependency engine (✎, read as D7 (A)), SMS behind the Twilio config (✎), context ranking + pgvector KV cache (✎). Planned: maintenance cycles, instant payouts, round robin, the Global Workload Kanban (⭐, follow-up), E2E chat after MVP (✎). Kanban stays DOM (⭐, follow-up) | #337 D-9 (a)(c)(d); #338 D5–D8, D15; #339 (c)(j)(n) |
| P4 | ✎ Two numbers: $W_i$ = per-ticket load from difficulty (no CREATE weights); the data-based measure extends $R_i$, at a baseline until enough data; both weigh heavily in search. 🧑 Whether `create_category` is still stored as a label | #338 (h) D9, W9 |
| P5 | ⭐ (a), (b) (a project-manager freelancer type is a future persona), (d), (e); ✎ (c) after a claim, a change needs the other side's agreement | #338 D10, D12, D16-b; #293 (b); #291 (c); #341 (n) Q14 |
| P6 | ✎ Per stage | #338 (k), S11 |
| P7 | ⭐ All | #338 D11, D13, D14, (l); SCA S-31; #315 (a); #339 (f) |
| S1 | ⭐ `team_agency` "Agency"; a header slot, no lane; the tab grouping | #252 (a)(e)(k) |
| S2 | ✎ The owner's price table (`finance-model.md` §16.1): the "organisation" row → `team_agency` + `enterprise` at £89 + £6 a seat; Individual Pro £12.99; extra annual seats at 12 × monthly. ✎ Agency and Enterprise storage 2 000 GiB each (2026-11-27); 🧑 which fee an Agency's contract rate applies to (a new conflict with #187, flagged on #252) | #252 (b) |
| S3 | ✎ 300 a week + 18 per 10 h (Agency only) | #252 (c) |
| S4 | ⭐ | #252 (h)(j) |
| S5 | ⭐ Stripe Billing; ⭐ the buyers; ✎ team co-owners may buy; ⭐ downgrades at period end | #252 (f); #238 |
| S6 | ⭐ trialing · active · past_due inside 7 grace days; paused falls back | #252 (m) |
| S7 | ⭐ (a) rebuild later; ⭐ (b) hide the SSO panel; ✎ (c) Enterprise only | #336 (e)(f) F5, F6; #252 (b)(j) |
| S8 | ✎ CSV + ClickUp first; ⭐ attachments mounted | #252 (g), X2 |
| I1 | ⭐ (a)–(d); ⚖️ the owner's positions on AML, the retention table and PITR | #336 (a)(b)(c) F1–F3, K1, K2, K7; SEC G16; CAS S17 |
| I2 | ⭐ A | #336 (d) F4; #87 (b)(c) |
| I3 | ⭐ (a), (b) | #336 (g)(i) F7, F9 |
| I4 | ✎ ⚖️ Build the adult-proxy model behind a flag that stays off until counsel (no flag exists yet: a trigger refuses every minor seat today); ⭐ one EU rule; ⭐ Art. 5(1)(c) | #336 (h) F8 |
| T1 | ⭐ SEC §2.6 | #340 (b), L4 |
| T2 | ⭐ (a); ✎ (b)(c) hosted = Sightengine; ✎ frames 1 per 2 s, ≤ 30, first and last, plus derived thumbnails; T2.1–T2.3 as directed; ✎ the penalty lands on `penalty_severity` | #340 (c), P-5; #148 (g) |
| T3 | ✎ (a) a screened Glass Front surface, served as a metadata-stripped copy; ⭐ (b) | #340 (e)(f) |
| T4 | ⭐ All | #340 (i); EPI (g); #148 (a)(c)(d); #147 (b) |
| T5 | ⭐ The node; ⭐ macros admitted privately; ✎ Web Risk; ✎ Voyage; ⚖️ PhotoDNA | #340 (g); #335 (c); AV-5; #339 (d) |
| N1 | ⭐ CAS §6.1; ⭐ `inbox_tails`, then summary columns | #339 (f); #218 (a); #341 (h) Q8 |
| N2 | ⭐ | #339 (g); #341 (g) Q7 |
| N3 | ⭐ (a)(b)(c); ✎ (d) server-side | #339 (b)(h); #335 (e); #308 (a); #57 (a) |
| N4 | ⭐ The blend in PS and FM; ✎ `ef_search` 200 + `iterative_scan` | #339 (a); CAS S11 vs RED DB-9 |
| E1 | ⭐ All | #341 (b)(i)–(m)(o): Q2, Q9–Q13, Q15 |
| E2 | ⭐ | #341 (p) Q16; FDD N10 |
| E3 | ✎ Q3 yes, but not yet (the design is pending); Q4–Q6, Q17 and D-13 yes; ✎ FA (l) keeps aurora violet; ⭐ FA (h) an Expand Dialog | #341 (c)–(f)(q); #337 D-13, FA (h)(l); #245 (a) |
