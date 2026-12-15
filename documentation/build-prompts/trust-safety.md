# Trust & safety build prompts

The leakage pipeline, the moderation loop and the safety node. Evidence:
[`audits/trust-safety.md`](../audits/trust-safety.md) (SEC). Rulings: Decision #340 (T1–T5) and #345
(the node). Design: [`external-providers.md`](../architecture/external-providers.md) ("EPI") §2, §3 and
§6. Readiness: PRODUCTION_READINESS §D. Read [`HEADER.md`](HEADER.md) first.

Every app-side prompt has landed. What is left is the node's production link (**N8**), its shared corpus
(**N9**), the docs sweep (**Z1**), and the owner's setup below.

## Order and waits

| Prompt | Runs in | Builds | Readiness |
| :-- | :-- | :-- | :-- |
| **N8** | `Projective-Safety` | TLS, mTLS where the link needs it, and a bearer that rotates | PRD-D15 |
| **N9** | `Projective-Safety` | The Tier 3 corpus copied from the app's fixtures | PRD-D13 narrows |
| **Z1** | This repo, last | The docs sweep | — |

Both node prompts are runnable now. They serialise on `compose.yaml`, the Caddyfile and
`contract/openapi.yaml`.

## Stops and human actions

| What | Who | Note |
| :-- | :-- | :-- |
| Sightengine's data-processing terms | The owner signs, before `HOSTED_MODERATION_LIVE` | The check is built, off (#651) |
| Voyage's written no-training terms | The owner obtains, before `EMBEDDINGS_ENABLED` | Ruling T5 |
| A Web Risk key for every hosted environment, and a recorded live lookup of the test threat URL | The owner | PRD-D5 |
| The node's VM and private link | The owner provisions (H3) | PRD-D3, PRD-D10 |
| ⚖️ Known-image hash matching: provider, reporting body, preservation, who may open held material | Counsel | `HASH_MATCH_LIVE` stays off (#731); PRD-D14 cannot reach ✅ without it |

## Track rules

- **Tier 2 (`comms.mask_pii` in `BEFORE` triggers) is the floor.** A category Tier 1 refuses is masked by
  Tier 2 in the same change. Tiers 1 and 3 run only where Tier 2 would mask: they ask the one SQL
  protected-phase predicate and never re-derive the phase in TypeScript.
- **Public copy is refused, never masked:** SQLSTATE `22023` with a `<field>: <sentence>` message, which
  the service turns into a 422 naming the field (`contact-rpc.ts`, `catalogue-refusals.ts`).
- No private-zone content reaches a SaaS (EPI §3.5 rule 2). A hosted classifier receives Glass Front
  material only; a link-reputation provider receives a URL only.
- No payload is kept: no message text, image or file bytes in logs, errors, results, analytics or
  reports. Store ids, categories and scores.
- **Fail directions** (EPI §3.2): the publication gate and the malware scan fail closed (503); Tier 3
  fails open, because Tier 2 holds; link reputation fails safe.
- No automated finding penalises anyone until a reviewer confirms it. Every actioned outcome is a
  mandatory notification; nothing restricts a person silently (#147 (d)). A penalty expires or is
  reversed; it is never deleted.
- **A new provider is a sub-processor:** rows in EPI §1.1, §3.4 and §10, a disclosure in
  [`security.md`](../architecture/system-architecture/security.md), a line in the privacy notice, and
  terms a human signs before its gate goes on.
- **The node's contract wins on route names.** `contract/openapi.yaml` in `Projective-Safety` serves
  them; EPI §6's `/v1/…` examples yield to it, and the app's Zod is copied from it. Every verdict uses
  `{verdict, scores, model, version, ms}`; an engine failure is a typed 503 and a bad bearer a typed 401
  (#345). Projective's recognisers and image thresholds travel with each request; the node stores none.
- Not in `Projective-Safety`: Sightengine, the anti-piracy protection worker and the leak monitor. The
  last two each get their own repository (#580).

## Readiness rows

| Row | Gate · Crit | Flips when |
| :-- | :-- | :-- |
| PRD-D3 | UAT · Critical | The target environment's node answers with `MALWARE_SCAN_LIVE=true`. The only §D row UAT needs |
| PRD-D5 | PROD · Normal | Each hosted environment has a Web Risk key and a recorded live lookup |
| PRD-D10 | PROD · Critical | A hosted node answers with the publication gate on |
| PRD-D14 | PROD · Critical | Counsel, a signed provider agreement, and the flag on in production |
| PRD-D15 | PROD · Critical | N8 has landed, and a production host passes `smoke.sh` and `check-egress.sh` |

## Human setup of the safety node

### H1. Accounts and keys

Put every value in a password manager, then in `.env.safety` on the node or `.env.local` in the app.
Never commit them.

1. **Google Cloud** (Web Risk, ruling T5):
   - create a project, enable the **Web Risk API**, and create an API key restricted to that API;
   - the app calls Web Risk only (TRUST W1, `bc805dff`), so local development needs a Web Risk key
     too; a Safe Browsing v4 key no longer works.
2. **Sightengine** (ruling T2; TRUST SN4, built #651): create an account under data-processing terms,
   set its retention and no-training options, then put the `api_user` and `api_secret` in
   `SIGHTENGINE_API_USER` / `SIGHTENGINE_API_SECRET` and turn `HOSTED_MODERATION_LIVE` on. The app asks
   for the `violence` and `offensive-2.0` image models and the `general` text model only.
3. **Container registry**: GitHub Container Registry on `Projective-Safety` is enough.
4. **Secrets**: generate `SAFETY_NODE_TOKEN` and `MODERATION_CRON_SECRET` with
   `openssl rand -hex 32`. Also put `MODERATION_CRON_SECRET` into Supabase Vault (EPI §9.3).

### H3. Provision the host (N5 passed locally, `4805aea`)

SN1 passes against a local node (#621), so for UAT you may provision now (the timing is yours).
The contract is the same either way.

- **Size:** one VM with 4 vCPU, 8 GB RAM and 40 GB disk (ruling T5; Presidio's spaCy model is about
  2 GB, and so is the NudeNet/Tesseract image). Any provider works (Hetzner, DO, AWS). N7 measured
  the node on that shape: its caps add up to 7040 MiB and leave the host 1152 MiB (EPI §6.1).
- **Network:** a **private** link to the app only (VPC peering, a WireGuard/Tailscale tunnel, or a
  provider private network). No public ingress except SSH from your address.
- **Everything else is `Projective-Safety`'s `deploy/README.md`:** §1 provisions the host (Ubuntu
  LTS, Docker Engine and the compose plugin, unattended upgrades, ufw, the gateway on the private
  interface only); §2 installs a release by its digest (the encrypted spool and egress units,
  `deploy/deploy.sh up`, which smoke-tests it, then `deploy/check-egress.sh` and the smoke test from
  the app's host); §3 rolls back.

### H4. Wire the app

1. In this repo's `.env.local` (and production env), set:
   - `SAFETY_NODE_URL` (the private https origin; `http://127.0.0.1:8443` locally);
   - `SAFETY_NODE_TOKEN`;
   - `MODERATION_CRON_SECRET`;
   - `LINK_SAFETY_API_KEY`, the Web Risk key (TRUST W1 kept this name).
2. Turn the gates on, one at a time, in the EPI §6.6 order:
   - local first;
   - then staging in **shadow mode**;
   - then production:
     1. `MALWARE_SCAN_LIVE=true`;
     2. the publication gate;
     3. `MODERATION_BACKEND_LIVE=true` (Presidio Tier 3, which fails open).

### H5. Operate

`Projective-Safety`'s `deploy/README.md` §4 is the cadence: freshclam every 2 h, with
`details.clamd.db_age_s` watched on `/healthz`; an uptime check on `/healthz` from the app's network
(a 503 while any engine is down, since N7); the image digests re-pinned monthly in a pull request CI
proves; and `deploy/check-egress.sh` after any change to the host's firewall or Docker.

- Sub-processor disclosure: Google Web Risk and Sightengine in SA §Security and the privacy page
  (#340 (j)); W1 made Web Risk's, and SN4 made Sightengine's (#651).

## Node prompts: run in `Projective-Safety`

Paste the **node header**, then the prompt, into a fresh session opened in `Projective-Safety`.

```text
NODE HEADER — You are building `Projective-Safety`, the private content-safety service for the
Projective platform. The binding design is the Projective repo's
`documentation/architecture/external-providers.md` §2 (Zone D) and §6 with its parts
(6.1 topology and sizing, 6.2 Presidio, 6.3 NudeNet+OCR, 6.4 ClamAV, 6.6 dev/prod) and
`documentation/audits/trust-safety.md`. Read them from
`../Projective/` before you write anything, with Decisions #345 and #580
(documentation/reference/decisions/decisions-122-126.md: grep '^| 345 |' and '^| 580 |'). The
route contract is this repo's `contract/openapi.yaml`; where EPI's examples say `/v1/…`, the
contract wins. This repo's `compose.yaml`, `gateway/Caddyfile` and `clamav/clamd.conf` are the
node's configuration. Rules:
- No payload persists after scoring: no volumes for uploads, no logging of content or PII; log only
  request id, verdict, latency, model version.
- Every route is behind the Caddy gateway; Bearer `SAFETY_NODE_TOKEN` (constant-time compare);
  clamd and Presidio ports never exposed.
- Zone D (Decision #580): nothing on the node holds a secret beyond the inbound bearer, a storage or
  database credential, or a route to the internet (freshclam's mirror excepted). A service that
  needs one belongs in its own repository on its own host.
- Pin every image by digest and every Python package with `==`; models are fetched at BUILD time.
- Python 3.12, FastAPI, pytest; ruff for lint. Secrets only via `.env.safety` (commit
  `.env.safety.example` with XXXX-XXXX placeholders).
- Each verdict response carries `{verdict, scores, model, version, ms}`; errors are typed, never 200.
  A route that returns a file instead of a verdict (`/remux/video`) states its own response shape
  in the contract and keeps the same typed errors.
- A route added or changed lands in `contract/openapi.yaml` in the same change, with a minor bump of
  its `info.version`; the Caddyfile mirrors its `x-gateway` block (tests/test_contract.py).
- Serialise edits to compose.yaml, the Caddyfile and contract/openapi.yaml with any other node
  session.
- A NEW contradiction with the Projective docs: do not pick a side. Add a decision row there (the
  newest decisions-*.md and its README index line, the next free number at the moment you write
  it) and ask me.
- Finish each prompt with tests passing and a commit; do not push unless asked.

READINESS (Decision #444), in ../Projective, in the docs commit below: the rows your prompt names in
documentation/readiness/production-readiness.md (and user-flows.md where a flow changes), as
documentation/build-prompts/HEADER.md §5 says. The evidence names the node commit. Compute the totals
over the committed file plus your edits, never over another session's uncommitted rows.

When you finish, do the closing duty (../Projective/documentation/build-prompts/README.md §2) as a docs
commit in ../Projective, after your node commit. N7–N10 are also finding IDs in the comms and finance
audits: leave those alone. Commit only your own lines: other sessions share that tree.
```

### N8: TLS and a bearer that rotates

```text
PROMPT N8: The production link: TLS on the gateway, mTLS where the link needs it, and a bearer that
rotates without an outage

ROLE: Infrastructure + security engineer. EPI §2 (Zone D: a private link only, one inbound bearer
or mTLS identity), §6.1 (mTLS is preferred); Decision #345 (c).
DEPENDS: ✅ OPERATIONS OPS6's 🧑 (a), the app host (#512 (a), ruled 2026-12-11): DigitalOcean App
Platform in London, whose app joins a VPC, with the node a Droplet on that VPC, so the link below is
option (a) with no tunnel (architecture/deployment-runbook.md §7). ✅ N5 (`4805aea`: deploy/compose.prod.yaml and the deploy steps this
extends).

🧑 DECISION — the link. (a) The app's host joins the node's private network (VPC peering, or
a WireGuard or Tailscale tunnel from the app's container or VM): the gateway listens only there,
with TLS from a private CA and the bearer. (b) The app's host cannot join a private network: the
gateway listens on a public address with TLS, mTLS (Caddy client_auth; the app holds a client
certificate) and the bearer, and the firewall admits only the app host's egress addresses. (b)
contradicts Zone D's "private link only", so it needs a decision row before it is built.
Recommendation: (a), and an app host that can hold a tunnel, because the node sees every private
upload.

FILES: gateway/Caddyfile (tls; client_auth under (b)); compose.yaml and deploy/compose.prod.yaml;
safety-api/app/auth.py; .env.safety.example; contract/openapi.yaml (servers; the 401 cases);
deploy/ (certificates, rotation); tests/test_auth.py, tests/test_gateway.py; README (Environment,
a Rotation section).

STEPS:
  1. TLS: in production the gateway serves TLS only on 8443, TLS 1.2 at least, with the node
     certificate from gateway/tls/ (git-ignored); development keeps plain HTTP on 127.0.0.1.
     deploy/compose.prod.yaml turns it on, and smoke.sh refuses a plain-HTTP URL that is not
     loopback.
  2. Under (b) only: client_auth require_and_verify against the app's CA, so a caller without the
     client certificate fails the handshake before any bearer is read.
  3. Rotation: safety-api accepts SAFETY_NODE_TOKEN and an optional SAFETY_NODE_TOKEN_NEXT, each
     compared in constant time; both at least 32 characters and never equal, or it refuses to
     start. The runbook: set _NEXT on the node, switch the app to it, promote it to
     SAFETY_NODE_TOKEN and clear _NEXT. No request fails at any step. Certificates rotate the same
     way, both accepted for a window.
  4. Expiry: /healthz details (with a valid bearer) carry the certificate's days left, beside
     db_age_s, so the app's staleness check can warn under 21 days (SN1 landed without it, #621:
     N8 adds that line to `services/files/malware-scan.ts`'s age check).

ACCEPTANCE: tests for both tokens, for a short or equal pair refusing startup, and for the old token
refused once promoted; on the host, plain HTTP fails, TLS with the bearer passes, and under (b) a
caller without the client certificate fails the handshake; smoke.sh passes at every rotation step.
SAME CHANGE: .env.safety.example (SAFETY_NODE_TOKEN_NEXT=XXXX-XXXX), the README; in ../Projective,
EPI §2 and §6.1 for the ruled link, and under (b) the decision row.
READINESS: no row flips by itself. PRD-D15 narrows: its evidence names TLS and rotation (N8,
<sha>). N5 and N7 have landed (`4805aea`, `14547cf`); once a production host passes smoke.sh and
check-egress.sh, PRD-D15 → ✅.
```

### N9: The Tier 3 corpus follows the app

```text
PROMPT N9: The node's Tier 3 corpus is generated from the app's fixtures

ROLE: Python engineer. SEC §2.3 (one fixture corpus run against every tier) and L9; Decision #345
(d): the node keeps no recognisers.
DEPENDS: ✅ P1d (wrote packages/types/comms/pii.fixtures.ts, #628) and ✅ SN6 (#653: moved the six recognisers
into packages/types/comms/pii-recognizers.ts and sends them per request). From then on the app's
files are the source, and tests/fixtures/pii_corpus.json is a copy.

FILES: tests/fixtures/pii_corpus.json; tests/test_presidio.py; .github/workflows/ci.yml (N5's);
README (Tier 3). In ../Projective, only if P1d and SN6 left no export: a deno task that writes the
corpus and the recognisers as JSON.

STEPS:
  1. Find the export. If the app already writes the corpus and the recognisers as JSON, use it;
     otherwise add a small deno task in ../Projective that does, in a commit of its own there.
  2. Replace pii_corpus.json with the export, keeping its shape (the request, positives with a
     minimum score each, negatives) and adding source: the app's file paths and commit.
  3. test_presidio runs the copy against the live analyzer with the copied recognisers: every
     positive at or above its minimum, every negative empty. A case the node misses is a
     recogniser to tune in the app, never a pattern added here.
  4. CI fails a pull request that changes pii_corpus.json without changing its source commit.
  5. README Tier 3: the corpus is generated from the app; never edit it by hand.

ACCEPTANCE: the copied corpus passes against the pinned analyzer; the CI check fails a hand edit.
SAME CHANGE: the README; in ../Projective, SN6's text if it still says the recognisers come from the
node's corpus.
READINESS: no row flips. PRD-D13's evidence names the shared corpus (N9, <sha>).
```

## Last: the docs sweep

### Z1 — Trust & safety docs sweep

```text
PROMPT Z1: Trust & safety documentation sweep

ROLE: Documentation steward. Runs after every prompt above has merged.

FILES: audits/trust-safety.md and the F* rows of audits/comms.md; architecture/external-providers.md
(every Proposed mark now built; §11 rows 5-7; §12 flags (c), (d), (g)); the messaging and files parts of
business/product-spec/; the security, services-messaging-and-moderation, services-files and
env-contract parts of architecture/system-architecture/; ROUTING.md; PRODUCT_MANAGEMENT.md;
database/{comms,files,ops,security,search,org}/*; DESIGN_SYSTEM.md §C.1; and the #340, #147 and #148
decision rows (mark each flag resolved with its ruling or prompt).

STEPS:
  1. Rollup, not restatement (documentation/CLAUDE.md rule 2).
  2. audits/trust-safety.md: re-check each "landed, not re-checked" ID against the code. Delete what is
     fixed and add its ID to "Closed"; keep what is open, with an owner.
  3. Every #340 flag (a)-(m) and every ruling T1-T5 ends Resolved (prompt) or Open (owner).

ACCEPTANCE: grep -rn "Not built yet\*\* (Decision #340" documentation/ lists only unbuilt rules; the
audit has no unchecked ID; every function, table, trigger, job and route the prompts added appears in
documentation/database/* or ROUTING.md.
```
