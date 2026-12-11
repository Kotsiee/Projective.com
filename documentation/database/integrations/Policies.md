# integrations Schema: Policies

RLS is **always on** for `integrations`. The schema deliberately mixes three postures because it
mixes three kinds of data: **public catalogues**, **secret / operational stores**, and **user-owned
records**.

## Posture at a glance

| Object                                                                   | RLS | `authenticated` grant      | Policy                                           |
| :----------------------------------------------------------------------- | :-- | :------------------------- | :----------------------------------------------- |
| **Public catalogues**                                                    |     |                            |                                                  |
| `providers` · `extension_points` · `plugin_scopes`                       | on  | `SELECT`                   | `USING (true)` — reference data                  |
| **Secret / operational — no policy, service-role only**                  |     |                            |                                                  |
| `consent_states`                                                         | on  | **none**                   | **none — `fn_open_consent` is the client door**  |
| `user_connections`                                                       | on  | **none**                   | **none — definer-only**                          |
| `connection_secrets`                                                     | on  | **none**                   | **none — the token vault**                       |
| `erased_grants`                                                          | on  | **none**                   | **none — the erasure's sealed revocation outbox** |
| `connection_sync_state` · `webhook_subscriptions` · `webhook_deliveries` | on  | **none**                   | **none**                                         |
| `plugin_grants`                                                          | on  | **none**                   | **none — hashed client secrets**                 |
| **Safe projections (views)**                                             |     |                            |                                                  |
| `v_my_connections`                                                       | —   | `SELECT`                   | definer view, filtered to `auth.uid()`           |
| `v_plugin_catalog`                                                       | —   | `SELECT`                   | definer view, filtered to `status = 'published'` |
| **User-owned records**                                                   |     |                            |                                                  |
| `connection_audit`                                                       | on  | `SELECT`                   | own rows or admin                                |
| `plugins`                                                                | on  | `SELECT`+`INSERT`+`UPDATE` | published, or own (publisher), or admin          |
| `plugin_versions`                                                        | on  | `SELECT`+`INSERT`+`UPDATE` | published, or own plugin, or admin               |
| `plugin_installations`                                                   | on  | `SELECT`+`INSERT`+`UPDATE` | own (installer) or admin                         |
| `plugin_audit`                                                           | on  | `SELECT`                   | own, or own-plugin publisher, or admin           |

## 🔓 Public catalogues

`providers`, `extension_points`, `plugin_scopes` are `USING (true)` for `anon`, `authenticated`.
Labels/capabilities/scopes drive the Settings → Integrations chips and the plugin consent UI, and a
visitor on a public availability page may legitimately see a host uses Zoom. `default_scopes` is
**configuration, not a credential** — nothing is hidden because nothing secret is stored. Writes are
service-role only.

## 🔒 Definer-only, no policy — the connection + vault + operational tables

`consent_states`, `user_connections`, `connection_secrets`, `erased_grants`, `connection_sync_state`,
`webhook_subscriptions`, `webhook_deliveries` and `plugin_grants` have RLS enabled and **no policy,
no `authenticated` grant** — the hidden-ledger posture the core `finance` money tables use. There is
no client path to any of them, except that `integrations.fn_open_consent` writes a consent for the
calling user.

This is **not** an oversight to be "fixed" later with a `user_id = auth.uid()` policy. Such a policy
on `user_connections` would make the connection reachable and re-introduce the very join-to-secrets
risk the split prevents. **Column security here is structural** — the client-facing surface is a
view that cannot name the secret columns — rather than a policy a later edit could weaken. The token
vault (`connection_secrets`) is a step further: it has no view either, and neither has its erasure
outbox (`erased_grants`, PRD-C38), which only the service role's `security.claim_erased_grants` and
`security.settle_erased_grants` reach.

### A consent binds to the verified caller

`startConnection` writes `consent_states` through `fn_open_consent` **under the caller's own JWT**,
because the session the app holds is an unverified decode: a service-role write could bind a consent
to any user a forged cookie named. The callback then refuses a browser not signed in as that user,
because a consent link can be sent to someone else, who would attach their account to the sender's.

### Revocation

`IntegrationsBackendService.revokeConnection` proves ownership by reading the connection through
`v_my_connections` **under the caller's own session** (someone else's connection and a missing one
both answer `404`). Then, as the service role, `fn_revoke_connection` deletes the
`connection_secrets` row, sets the connection `revoked` with `revoked_at`, expires its channels,
archives its busy rows and appends a `connection_audit` line, in one transaction. The provider is told
after that commits, best effort, and that never undoes it: the credential is already gone, and
reporting a failure then would send the person to retry something that succeeded. Browsing and
mounting still refuse in words in this deployment, and every provider row is `is_enabled = false`.

## 👁 `v_my_connections` — the safe connection projection

A **non-`security_invoker`** view: it runs as its owner (so it can read the un-policied base table)
and its `WHERE c.user_id = auth.uid ()` clause scopes each caller to their own rows. Only `SELECT`,
only to `authenticated`. The token vault is a **different table**, so the view cannot project a
token even by accident.

> ⚠️ **Do not add `WITH (security_invoker = true)`** to this view. Under invoker semantics it would
> execute as the caller, who has no privilege on `user_connections`, and every read would fail.

## 🧩 Plugin records — publisher- and installer-scoped

- **`plugins` / `plugin_versions`** — visible when `published`, or to the **publisher**
  (`developer_user_id = auth.uid()` / `fn_is_plugin_publisher`), or an admin. A publisher may
  `INSERT`/`UPDATE` only their own rows (`FOR ALL` with a matching `USING` + `WITH CHECK`). Approval
  transitions (`in_review` → `approved` → `published`) are performed by the review pipeline running
  as service-role, not by the publisher flipping their own `status`.
- **`plugin_installations`** — an installer sees and manages only their own. `INSERT` requires
  `installer_user_id = auth.uid()`; uninstall is a soft `UPDATE` (`status → revoked`), never a
  delete. The consented `granted_scopes` are the gate the Plugin-API mediator enforces at runtime.
- **`plugin_audit`** — read-only for the acting user and the plugin's publisher; every line is
  appended service-side, so a client can't forge an invocation record.

## 👁 `v_plugin_catalog` — the public marketplace

A **definer** view (like `v_my_connections`) with an explicit `WHERE status = 'published'`, so it
exposes only published plugins to everyone without needing base-table grants for `anon`. A publisher
sees their own drafts through the base `plugins` table (their RLS grant), not this catalogue.
Granted `SELECT` to `anon`, `authenticated`.

## 📜 `connection_audit` — own history

`USING (user_id = auth.uid () OR security.is_admin ())`, `SELECT` only. **No write policy** — every
line is appended by a service-role definer, so a consent record can't
be forged or backdated.

## Capability checks never leak secrets

The predicates in [Functions.md](Functions.md) — `fn_has_capability`, `fn_conferencing_provider`,
`fn_plugin_installed`, `fn_plugin_has_scope`, `fn_is_plugin_publisher` — are `SECURITY DEFINER` and
return **only a boolean or a slug**. They are the sanctioned way to ask _"can this user mint a
room?"_ or _"may this plugin read messages?"_ with no path to the credentials or the other users'
rows that would answer it.

---

See [Tables.md](Tables.md) for the schema and [Functions.md](Functions.md) for the predicates.
