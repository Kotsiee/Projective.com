# API routes: teams and businesses

The workspace console.

Part of [`ROUTING.md`](../ROUTING.md). Section names never change, so cite `ROUTING.md §<section>`.

## Workspace (Teams & Businesses) API

Live-only since 2026-09-28 (root `CLAUDE.md` §8 Decision #61): no fixture branch and no backend gate.
Every route is thin — HTTP parsing, Zod (`@projective/types/workspace`), the acting principal from
`readActor(ctx)` — then one `WorkspaceBackendService` method, which calls one definer RPC
([`database/org/Functions.md` § The workspace console](../../database/org/Functions.md#-the-workspace-console-00001020)).
A guest is a 401. Every write answers the RE-READ console (or `null` when the caller removed
themselves or left in a transfer), so an island adopts the server's state. RPC refusals map
`22023 '<field>: <reason>'` → 422 with `fieldErrors[field]`, `42501` → 403, `P0002` → 404,
`23505` / `55000` → 409, `23514` → 422.

| Route | Method | RPC |
| :-- | :-- | :-- |
| `/api/workspace/roster` | `GET · HEAD · OPTIONS` (`?kind=`) | `org.get_workspace_roster(kind)` |
| `/api/workspace/detail` | `GET · HEAD · OPTIONS` (`?kind=&ref=`) | `org.get_workspace_detail(kind, handle_or_id)` |
| `/api/workspace/bench` | `GET · HEAD · OPTIONS` (`?ref=`) | `org.get_business_bench(handle_or_id)` — the Talent module's bench (its retry; the page reads it server-side); `hire` holders only (403), Decision #241 |
| `/api/workspace/handle` | `GET` | `org.check_handle(handle)` — the create form's probe; a **taken** handle is answered with up to three alternatives the namespace says are free (`suggestions`, probed by the service from `handleAlternatives`), a malformed or reserved one with none |
| `/api/workspace/create` | `POST` | `org.create_workspace(kind, name, handle)` → 201. The plan's ownership cap is a **402** with `details` `{ reason: "entitlement", entitlement: "teams_owned" \| "businesses_owned" }`; a handle claimed between the probe and the insert (`23505`) a **409** keyed to `handle`, on which the form re-runs its check |
| `/api/workspace/update` | `POST` | `org.update_workspace` (name, tagline) · `org.set_workspace_status` (publish / archive / restore) |
| `/api/workspace/invite` | `POST` | `org.invite_workspace_member` (by handle **or** email). With `recipients` (Decision #318): up to ten `{ type: handle\|email, value, roleId }` + one `note` → `WorkspaceBackendService.inviteMany`, one call per recipient in order; `201` `{ detail, sent, refused: [{ address, message, code }] }` (`code` `duplicate` · `plan` · `forbidden` · `not_found` · `invalid`), the first refusal's status only when nothing was sent |
| `/api/workspace/invite-link` | `POST` `{ kind, workspaceId, action: ensure\|reset\|role\|revoke, roleId? }` | `org.get_workspace_invite_link` (`ensure` mints at `roleId` or the Member preset; `role` re-points; `reset` rotates) · `org.revoke_workspace_invite_link` → `{ link }` (`null` after revoke). The read rides `WorkspaceDetail.inviteLink`. Decision #318 |
| `/api/workspace/invite-links/redeem` | `POST` `{ token, message }` → `201` | `org.redeem_workspace_invite_link` — the holder asks; a pending join request, never a seat. A refused state keeps its status with `details.reason` the state: `409` `member` · `invited` · `requested`, `422` `revoked` · `archived` · `persona`; `404` unknown token; `403 payout_not_ready` (a team). Decision #318 |
| `/api/workspace/join-request` | `POST` | `{ kind, workspaceId, requestId, accept, roleId? }` → `org.respond_to_join_request` (an `invite_members` holder; approving seats them, one seat added — a full team is `409`) → the re-read detail · `{ requestId, action: "withdraw" }` → `org.withdraw_join_request` (the requester). Anyone else `404`. Decision #318 |
| `/api/workspace/invite-action` | `POST` | `org.revoke_workspace_invitation` · `org.resend_workspace_invitation` (the inviting side) |
| `/api/workspace/invite-respond` | `POST` | `org.respond_to_workspace_invitation` (the invitee). A refused accept is typed by `details.reason`: `persona` (403, Decision #228 (A)) · `payout_not_ready` (403, with `href` to `/settings/verification`, Decision #196) · `seat_cap` (409, the team's `team_seats` cap — `org.fn_assert_seat`'s `55000 plan:`, which on this door is never anything else). The roster's invitation strip words each one beside its row |
| `/api/workspace/member` | `POST` | `org.update_workspace_member` (role, overrides, title, reports-to, spend envelope, remove / leave) |
| `/api/workspace/transfer-ownership` | `POST` | `org.transfer_workspace_ownership` |
| `/api/workspace/role` | `POST` | `org.upsert_workspace_role` |
| `/api/workspace/role-archive` | `POST` | `org.archive_workspace_role` — replaces the retired `role-delete` (nothing is hard-deleted) |
| `/api/workspace/payout` | `POST` | `{ rule?, stakes? }`, at least one: `finance.save_split_rule` (the template, written first; 402 when the team's plan lacks its `split_template_<type>` flag) then `finance.save_team_split` (the stakes) |
| `/api/workspace/payout/preview` | `GET · HEAD · OPTIONS` (`?workspaceId=&amountMinor=&currency=`) | `finance.preview_team_split(team, gross, currency)` — what a release of `amountMinor` (1 … 10^12 minor units of `currency`) pays under the team's SAVED split, line by line (commission · finder · vault cut · members · dust, total = the amount), at the commission a client new to the team would bring, since the brackets are per client and seller (Decision #764); `manage_finances` holders only (Decision #233 (b)), anyone else `403`; writes nothing (Teams C4) |
| `/api/workspace/spend` | `POST` | `finance.save_spend_policy` — a patch; each `limits` entry carries only the keys that moved (`canSpend` · `limitMinor` · `perTransactionMinor` · `period`, Decision #246) |
| `/api/workspace/spend/preview` | `POST` | `finance.preview_spend_envelope` — the envelopes a draft patch (the `/spend` body) would produce; writes nothing |
| `/api/workspace/spend-decide` | `POST` | `finance.decide_spend_approval` |
| `/api/workspace/spend-withdraw` | `POST` | `finance.withdraw_spend_approval` — the requester takes back their own pending spend request (Decision #246) |
| `/api/workspace/channels` | `POST` | `comms.create_entity_channel` (Decision #306) — any active member; answers the re-read detail |
| `/api/workspace/channels/archive` | `POST` | `comms.archive_entity_channel` — the creator or a `manage_settings` holder; never the default |
| `/api/workspace/channels/update` | `POST` | `comms.update_entity_channel` (Decision #308) — display name, topic and emoji; the slug never changes; the creator or a `manage_settings` holder |
| `/api/context/switch` | `POST` | `security.switch_session_context` · `switch_team_context` · `switch_enterprise_context` · `clear_session_context` |
| `/api/context/enterprises` | `GET` | RLS reads of `org.enterprise_members` (own active rows) + `org.enterprises` — the enterprises the caller owns or actively belongs to, archived excluded (the account switcher's third list; Decision #149) |

An over-limit spend REQUEST is not a workspace route: it is filed from the wallet surface through
`finance.request_spend_approval`. A context switch re-stamps the JWT: the route re-issues the session on its own response (or answers
`claimsStale: true`, Decision #193) and the caller hard-navigates, because the access-token hook is what
turns the stored context into claims.

The reserved-word denylist is **implemented** as the SSOT const + guard
**`RESERVED_HANDLES`/`isReservedHandle`** in
[`@projective/types/profile`](../../../packages/types/profile/reserved.ts) (root `CLAUDE.md` §8
Decision #36). It is the second line of defence beyond the router's static-route precedence: it stops a
**bare** word with no static route (`/availability`, `/files`) from being fabricated into a profile,
and it is the rule a future "claim your handle" flow must validate against. The fat
`ProfileBackendService` refuses a reserved word before it asks the database (404), and
`routes/[handle]/_middleware.ts` resolves the live profile onto `ctx.state.profile` with its outcome
on `ctx.state.profileStatus` — `200`, `404` for a reserved, unknown or hidden handle (the three are
deliberately indistinguishable), or `503` when the database could not be asked — so the shared
layout paints a calm not-found or an honest "try again", never a fabricated profile. (Profiles are
live-only since 2026-09-23; there is no stub profile to fabricate.) In development only, the same
middleware lays the Dev Context Switcher's business page state (`pj.dev.business-page`, Decision
#244) over a business's read, and its team page state (`pj.dev.team-page`, Teams P1) over a team's:
a member's hidden reason (draft · archived · invite-only), or `missing` — the outsider's `404`.
