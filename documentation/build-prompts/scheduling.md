# Scheduling build prompts

Calls, sessions, integrations and `/calendar`. Evidence:
[`audits/scheduling.md`](../audits/scheduling.md) (`S-nn`; rulings D0–D9 in its §12, formerly SDG).
Rulings: Decision #343 (C1–C7). Read [`HEADER.md`](HEADER.md) first.

Every build prompt of this track has landed. **SCH-Z1**, the docs sweep, is runnable now.

## Still open, with no prompt here

- None of the room, sync or presence build has run on a live Microsoft or Zoom account or a real Meet
  room (#386, #392). That is PROJECTS LP1.
- An `.ics` import door, and the console calendars' address (a team's or business's `?view=` belongs to
  the console): #413's flags (a)–(d).

## Track rules

For any later prompt here:

- A session's money moves only through the seat primitives (`finance.fn_release_seat_escrow`,
  `fn_refund_seat_escrow`, `fn_split_seat_escrow`). Every sweep is guarded on the escrow still being
  `held`.
- Every window is a `security.platform_params` row (`00005001`), read in SQL through
  `projects.fn_session_param` and passed **into** the pure TS rules
  (`packages/types/scheduling/coordination.ts`); `coordination.contract.test.ts` pins the two together.
- Nobody writes a sitting's time or status directly (D0): only the definer doors in `00001155`.
  `scheduling.fn_enforce_call_transition` is the legality authority for discovery calls. A courtesy
  call creates no project, stage or ticket, and never counts as work in hand.
- Room URLs, passcodes and per-person join links are never client-readable except through the party
  doors (`scheduling.get_event_rooms`, `projects.session_join_link`). An under-18 viewer books nothing
  (#208).
- A new table enables RLS (`00002001`) and states its grants (`00002520`): the `projects` schema grants
  `ALL` on every table to `authenticated` by default (`00002500:116`), which is how S-01 happened.

## Prompts

### SCH-Z1 — Scheduling docs sweep

> **Status 2026-12-15:** open; step 3 landed in `8a3fd595`.

```text
PROMPT SCH-Z1: Scheduling documentation sweep

ROLE: Documentation steward.

FILES:
  - documentation/database/{scheduling,projects,integrations}/*
  - the services-and-listing-page, projects and trust-and-compliance parts of business/product-spec/;
    finance-model §4 and §16.3; PRODUCT_MANAGEMENT.md §3.5
  - the integrations, scheduled-jobs, services-sessions and env-contract parts of
    architecture/system-architecture/; ROUTING.md; DESIGN_SYSTEM.md §C.1
  - architecture/external-providers.md (§3.4, §7, §9.4, §10, §12)
  - audits/scheduling.md
  - supabase/migrations/00001260_functions_finance_disputes.sql (a header comment only, step 6)
  - the decision rows #343 and #59: each ruling marked built by its prompt; #59's flag resolved by
    #343 ruling C4 (c)

STEPS:
  1. Rollup, not restatement (documentation/CLAUDE.md rule 2).
  2. Every "Not built yet (Decision #343, ruling …)" marker is gone where its prompt merged, and is
     still accurate where it did not.
  4. finance-model §4 says a freelancer cancel refunds "all remaining sessions". Align it with
     PRODUCT_SPEC and Decision #171 (D): a full refund at any time, which on a 1-1 block means every
     sitting not yet started.
  5. audits/scheduling.md: re-check each "landed, not re-checked" ID against the code. Delete what is
     fixed and add its ID to "Closed"; keep what is open, with an owner.
  6. 00001260's header diagram (:10) still says "both in the room ≥ 80 % — dismissed". Since
     SCH-WP8 the attendance audit dismisses strictly above the threshold: correct the comment, in
     place.

ACCEPTANCE:
  - grep -rn "Not built yet" documentation | grep "#343" lists only work that has not merged.
  - Every function, trigger, job and route named in SCH-WP2 to SCH-WP10 (DONE.md says where their
    text is) appears in documentation/database/* or ROUTING.md.
  - The audit has no unchecked ID.
```
