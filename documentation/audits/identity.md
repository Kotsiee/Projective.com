# Identity and workspaces: open findings

> **Evaluation, not binding.** What the 2026-10 and 2026-11 audit of sign-up and sign-in, the acting-context engine, personas, `/settings`, and the team and business console with its permission engine found and nobody has
> closed yet. Work orders: [`build-prompts/identity.md`](../build-prompts/identity.md).
> Rulings: #336, #344, #382, indexed in [`rulings.md`](rulings.md).
>
> Cited elsewhere as **IWA, IDG**. Short names and file codes: [`README.md`](README.md). Findings `IW-C · H · M · L · D`; founder questions `F1`–`F9` (never a migration); contradictions `K1`–`K12`.
>
> The full audit, with its evidence, option analyses and fixed findings: `git show d684ae86:documentation/architecture/IDENTITY_AND_WORKSPACES_AUDIT.md`.
> Section numbers below are that text's.

## Open findings

### 2.1 Path matrix

| Path | Routes | Service | GoTrue calls | Status |
| :-- | :-- | :-- | :-- | :-- |
| **Enterprise SSO (SAML/OIDC)** | `sso.ts`; `features/auth/components/SsoPanel.tsx:39-48` | `resolveSso` :977 | `signInWithSSO({ domain })` | ⚠️ **PARTIAL / not operable**. The call is real but SAML is disabled in config. There is no OIDC, no domain-verification table, and no JIT membership. A new SSO identity is routed as `provider:"google"` (`callback.ts:67`) and never returned to onboarding, so it would **skip the DoB step** (`features/auth/core/oauth.ts:69`). |

### 7. Findings register

| ID | Fix (edit in place, §1 of root `CLAUDE.md`) | Rule it restores (IDG §3) | Status |
| :-- | :-- | :-- | :-- |
| IW-H1 | ✅ **Fixed 2026-10-29:** `alertEnterprisesForDomain` deleted. A rebuild waits on founder question F5 (DNS-verified domains, a free-mail denylist, after the colleague confirms, naming no address). | — (ruling: F5; K12) | Fixed (`660c9658`); rebuild Ruled → S7 (a), Open → X1 |

| ID | Area | Finding | Evidence | Fix · rule it restores (IDG §3) | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| IW-M11 | SSO | The SSO panel renders but cannot work (SAML off; no OIDC). An SSO identity would skip DoB (routed as Google, never back to onboarding). Against DESIGN gate §3.11 (see K8) | `callback.ts:67`; `oauth.ts:69`; `config.toml:286-288` | — (ruling: F6; until then hide the panel behind a flag, K8) | Ruled → S7 (b); Fixed (SSO1, #613, `67bd9e6e`): the panel is flag-hidden; roadmap → X1 |
| IW-M13 | privacy | The `users_public` row policy still admits every signed-in account to every row, so names, handles, headlines and `interests` of `private` profiles (minors' included) are enumerable over PostgREST. Narrowing it to own-row + `fn_profile_visible` needs the invoker readers moved to definers first (`view_business_staff`, `get_dashboard_projects`, `get_client_pipeline`, `list_ledger`, and the ~18 service reads of other people's names, which `get_party_cards` already serves) | P2010:10-13 | the narrowing in the finding · PS 13–17 rules 3 and 5; SA:2788 | Open → RLS1 (runs last) |

| ID | Finding | Where | Status |
| :-- | :-- | :-- | :-- |
| IW-L6 | `fn_profile_visible('enterprise', id)` is an existence check; `public` in the `is_*` helpers' `search_path` | §6.3 | Enterprise arm recorded as intended (LOW1 (8)); the `search_path` half Open, a SQL change needs a ruling |
| — | `/join` steps scroll internally | §4.1 | Partly fixed (Enterprise 1.6 fits the frame unscrolled; OWN2, `aaaeab07`); the other tall steps Open (no prompt) |
| — | SSO reveals which domains are configured | §2.2 | Open (no prompt) |
| — | `live-detail.ts:357` recomputes `effectivePermissions` for display; the contract test does not pin the union/revoke semantics | §5.2 | Open (no prompt) |
| — | No vault-rights reconciler exists | §5.3 | Open (no prompt) |

### 10. Decisions and rulings (IDG §2)

| ID | Question | Ruling (FQ Part C) | Decision # | Status |
| :-- | :-- | :-- | :-- | :-- |
| F1 | What survives an erasure | I1 (a) ⭐ B, the legal-hold vault; ⚖️ the AML "No", the retention table and the PITR statement | #336 (a) | Fixed (ERA4, `ERA4SHA`; the tombstone's copy ruled #610 (B), #631), with ERA1; X2 (🧑 ruled A, #529) builds the AML programme |
| F5 | Domain-colleague alerts | S7 (a) ⭐ rebuild later on DNS-verified domains with a free-mail denylist | #336 (e) | Disabled (IW-H1, `660c9658`); rebuild Open → X1 (🧑 when) |
| F6 | Enterprise SSO: sequencing and packaging | S7 (b) ⭐ hide the panel now, roadmap A; (c) ✎ Enterprise only | #336 (f); #252 | Fixed (SSO1, #613): the panel; roadmap → X1 |

### 11. Contradictions register (IDG §1)

| # | Tension | Built system | Impact | Ruling needed? | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| **K4** | **Children's Code masking vs the `users_public` grant.** PS 13–17 rules 3 and 5 say location and local time are never shown to others, and the profile is never public. SA:2788-2789 masks them in `get_profile_view` and `profiles_index`. | P2010:10-13 plus the G2500:44 blanket grant expose every column of every row to any signed-in account (IW-C1). | Critical. Every user's DoB is effectively public, because sign-up is self-serve. | **No.** The spec is clear; the code is wrong (§7). | Fixed at column level (`660c9658`); row half Open → RLS1 (IW-M13) |
| **K12** | **Domain-colleague alerts vs PS §5 "Zero-Trust" privacy.** No spec section describes the feature. | Any self-registered enterprise is told the address of every sign-up on the domain its free-text `website` names (IW-H1). | An email-harvesting oracle. Personal data goes to an unverified third party without consent or a lawful basis. | **Yes, F5.** Disable now regardless. | Fixed (disabled, `660c9658`); Ruled → S7 (a); rebuild Open → X1 |

### 12. Remediation map

| ID(s) | Priority | Prompt | Status |
| :-- | :-- | :-- | :-- |
| §8 probes | — | Wave 0 A-B6 (= PM-WP13) | Partly fixed (runner, `f9c4fc31`) |
| IW-M13 | Medium | RLS1 | Open → RLS1 (last) |
| IW-H1 rebuild, F5, F6 roadmap, §6.6 | — | X1 | Open → X1 (🧑) |
| F1 (the AML programme) | — | X2 | Signals and hold built (LG7, #529); programme → X2 (⚖️) |
| Status columns, docs sweep | — | Z1 | Open → Z1 |
| vault reconciler; `effectivePermissions` recompute and union/revoke pin; SSO domain reveal; other tall `/join` steps | Low | — | Open (no prompt) |

## The work order has landed, the finding is not re-checked

The last sweep left these open, waiting on a prompt that has since landed. Check the code before you
rely on either state; the track's docs sweep closes them.

- §7: IW-M12
- §10: F7, F8
- §11: K9
- §12: IW-L3, IW-L4, IW-L5, IW-L6 and five untagged Lows

## Closed

Fixed, ruled with nothing to build, superseded, or compliant when audited.

- §2.1: Email + password sign-up, Email verification, Password sign-in, Sign-out / silent refresh, Forgot / reset password, Google OAuth, Identity linking, MFA / step-up
- §7: IW-C1, IW-H2, IW-H3, IW-H4, IW-H5, IW-H6, IW-H7, IW-H8, IW-M1, IW-M2, IW-M3, IW-M4, IW-M5, IW-M6, IW-M7, IW-M8, IW-M9, IW-M10, IW-D1, IW-L1, IW-L2, IW-L3, IW-L4, IW-L5, IW-L7, IW-D2, IW-D3, IW-D4, IW-D5
- §10: F2, F3, F4, F9, Q0.2 b, Q0.2 c, Q0.4
- §11: K1, K2, K3, K5, K6, K7, K8, K10, K11
- §12: IW-C1, IW-H3, IW-M1 / K10, IW-M2, IW-M3, IW-H8, IW-H7, IW-M6, IW-M9, IW-D1–D5, K5, IDG §4 patches, IW-H2, IW-M7, K3, F4, IW-H6, K1, SEC G16 = CAS S17, K2, F2, hard-coded windows, IW-H5, K7, F3, F1, IW-M11, K8, F6, IW-M5, IW-M12, F7, F9, F8, OAuth exchange service role
- §13: SA §Security, SA §Authentication & Identity, ROUTING.md, database//Tables.md, database/security/Tables.md, Policies.md, database/org/Policies.md, PS after F1, PS after F2, PS after F3, PS after F4, PS after F5, PS after F7, PS after F8, PRODUCT_MANAGEMENT
