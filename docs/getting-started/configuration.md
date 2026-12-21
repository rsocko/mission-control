---
title: Configuration
sidebar_label: Configuration
sidebar_position: 2
---

# Configuration

All configuration is via environment variables in `.env.local`. Copy from `.env.example` to get started.

## Core

| Variable | Default | Description |
|----------|---------|-------------|
| `LOG_LEVEL` | `info` (prod), `debug` (dev) | Logging verbosity: trace, debug, info, warn, error, fatal |
| `MC_DATABASE_BACKEND` | `sqlite` | Relational backend: `sqlite` or `postgres` |
| `MC_DB_PATH` | `./data/mission-control.db` | Path to SQLite database file |
| `MC_POSTGRES_URL` | — | Server-only PostgreSQL connection secret; required for the PostgreSQL backend |
| `MC_ALERTMANAGER_WEBHOOK_TOKEN` | — | Required scoped bearer token of at least 32 characters for Alertmanager webhook intake |
| `MC_ALERTMANAGER_INTEGRATION_ID` | `homelab` | Stable namespace used in Alertmanager incident identity |

See [Alertmanager webhook intake](../integrations/alertmanager.md) for the exact
producer URL, credential-file contract, payload allowlist, and response behavior.

### SQLite observability

`GET /api/health` includes bounded, per-process SQLite latency, contention,
slow-operation, WAL, and checkpoint metrics. SQL text and values are not
retained. Initial review thresholds are 100 ms at p95, 500 ms at p99, a 5-second
busy timeout, 64 MiB/256 MiB WAL warning/critical sizes, and checkpoint
starvation after 60 seconds with at least 1,000 pending frames. Configure these
with the `MC_DB_*` variables documented in `.env.example`.

### PostgreSQL

PostgreSQL uses an asynchronous connection pool and PostgreSQL-specific
migrations, search, queue, and health implementations. See
[PostgreSQL deployment](../operations/postgresql.md) for secret handling, TLS,
least-privilege roles, pool sizing, startup, backup, and rollback requirements.

## Microsoft Graph (Todo, Email, Calendar)

Supports multiple accounts (personal + work) via OAuth2.

| Variable | Required | Description |
|----------|----------|-------------|
| `MS_CLIENT_ID` | Yes | Azure AD app client ID |
| `MS_CLIENT_SECRET` | Yes | Azure AD app client secret |
| `MS_TENANT_ID` | No | Default: `consumers`. Use `organizations` for work accounts |
| `MS_REDIRECT_URI` | No | Default: `http://localhost:3099/api/auth/microsoft/callback` |

:::tip[Multi-account support]
The OAuth flow handles account selection automatically. Personal and work accounts can coexist — each gets its own token stored in the database.
:::

After changing the Microsoft app registration, re-authenticate each existing
connector in Settings. Recreating the container does not replace the app ID or
tokens stored with an existing connector. The new registration must allow the
connector's delegated permissions (`Mail.Read` for email, `Calendars.Read` for
calendar) and the account or administrator must grant any required consent.

## Native APNs Push

All values are required to register native devices or dispatch APNs. Keep the
private key and token-encryption key in the deployment secret store.

| Variable | Description |
|----------|-------------|
| `APNS_TEAM_ID` | 10-character Apple Developer Team ID |
| `APNS_KEY_ID` | 10-character APNs signing key ID |
| `APNS_PRIVATE_KEY_P8_BASE64` | Base64-encoded PKCS#8 APNs `.p8` key |
| `APNS_TOPIC` | Exact application bundle identifier |
| `APNS_ENVIRONMENT` | `development` or `production`; registrations must match |
| `APNS_TOKEN_ENCRYPTION_KEY` | Base64 encoding of exactly 32 random bytes used for AES-256-GCM token encryption |

## GitHub

| Variable | Required | Description |
|----------|----------|-------------|
| `GITHUB_PAT` | Yes | Personal Access Token (for issues, PRs, stars) |
| `GITHUB_REPOS` | No | Comma-separated `owner/repo` list to sync |

## Triage Queue Sources

| Variable | Required | Description |
|----------|----------|-------------|
| `REDDIT_CLIENT_ID` | For Reddit | Reddit OAuth app client ID |
| `REDDIT_CLIENT_SECRET` | For Reddit | Reddit OAuth app secret |
| `REDDIT_REFRESH_TOKEN` | For Reddit | Reddit OAuth refresh token |
| `REDDIT_USERNAME` | No | Auto-resolved if omitted |
| `MC_YOUTUBE_CLIENT_ID` | For YouTube | Google OAuth client ID |
| `MC_YOUTUBE_CLIENT_SECRET` | For YouTube | Google OAuth client secret |
| `MC_YOUTUBE_REFRESH_TOKEN` | For YouTube | Google OAuth refresh token |
| `MC_YOUTUBE_PLAYLIST_IDS` | No | Comma-separated playlist IDs (defaults: Watch Later, Liked) |
| `MC_TRIAGE_CAPTURE_KEY` | No | Shared secret for iOS Shortcut / browser extension capture |
| `CAPTURE_IMAGE_MAX_BYTES` | `10485760` | Maximum image capture upload size in bytes |
| `CAPTURE_IMAGE_STORAGE_PATH` | `data/captures/` | Local filesystem directory for captured images |
| `MC_SHORTCUT_INSTALL_URL` | No | iCloud sharing link for the iOS Shortcut |

## AI Provider

| Variable | Default | Description |
|----------|---------|-------------|
| `AI_PROVIDER` | `ollama` | Provider: `openai`, `azure`, `ollama`, or `bifrost` |
| `AI_BASE_URL` | `http://localhost:11434/v1` | API endpoint (Ollama default shown) |
| `AI_MODEL` | `llama3.1:8b` | Model to use for completions |
| `AI_SEMANTIC_SEARCH_ENABLED` | `false` | Opt in to meaning-based search enrichment. The saved AI setting takes precedence |
| `AI_HOUSTON_MEMORY_ENABLED` | `false` | Opt in to retained, privacy-minimized Houston summaries. Independent from global semantic search; the saved AI setting takes precedence |
| `AI_HOUSTON_MEMORY_RETENTION_DAYS` | `90` | Retention applied to newly captured Houston summaries, bounded to 1–365 days |
| `AI_EMBEDDING_PROVIDER` | `bifrost` | Embedding route, independent from `AI_PROVIDER`. Existing installations without this setting continue to inherit `AI_PROVIDER` |
| `AI_EMBEDDING_MODEL` | `azure/text-embedding-3-small` | Embedding model or deployment. Bifrost IDs must include a provider prefix |
| `AI_EMBEDDING_BASE_URL` | Provider default | Optional embedding-only endpoint override |
| `AI_EMBEDDING_API_KEY` | Provider default | Optional embedding-only credential override |
| `MC_EMBEDDING_REQUEST_TIMEOUT_MS` | `20000` | Timeout for each embedding request attempt |
| `MC_EMBEDDING_REQUEST_MAX_RETRIES` | `2` | Bounded retries for rate limits, server errors, and transport failures |
| `MC_EMBEDDING_REQUEST_RETRY_BASE_MS` | `100` | Exponential retry backoff base |
| `MC_QUERY_EMBEDDING_CACHE_MAX_ENTRIES` | `128` | Maximum successful interactive query vectors retained per process |
| `MC_QUERY_EMBEDDING_CACHE_TTL_MS` | `300000` | TTL for process-local query vectors; identical in-flight requests are coalesced and failures are not cached |
| `MC_SEMANTIC_CACHE_MAX_ENTRIES` | `2048` | Maximum number of parsed `Float32` embedding vectors retained by each process |
| `MC_SEMANTIC_CACHE_MAX_BYTES` | `33554432` | Maximum estimated bytes retained by the embedding LRU; both cache limits are enforced |
| `MC_SEMANTIC_SEARCH_MAX_CANDIDATES` | `2000` | Maximum current, provider/model-compatible embeddings scored by one semantic query, selected by newest source update first |
| `OPENAI_API_KEY` | — | Required when `AI_PROVIDER=openai` |
| `AZURE_OPENAI_ENDPOINT` | — | Approved direct Azure OpenAI endpoint |
| `AZURE_OPENAI_API_KEY` | — | API key for direct Azure OpenAI |
| `BIFROST_BASE_URL` | — | Bifrost OpenAI-compatible endpoint, including `/v1` |
| `BIFROST_API_KEY` | — | Bifrost virtual key when gateway authentication is enabled |
| `MC_COPILOT_DURABLE_EXECUTION_ENABLED` | `false` | Opt in to direct, resumable Copilot SDK execution in the packaged worker |
| `MC_AI_PROVIDER_SESSION_KEY` | — | Dedicated 32-byte base64 or 64-character hex encryption key required only for direct durable Copilot execution |
| `MC_AI_PROVIDER_SESSION_KEY_VERSION` | `v1` | Version label stored with encrypted direct Copilot provider-session references |
| `AI_APPROVED_AZURE_HOSTS` | — | Additional trusted Azure endpoint hostnames |
| `AI_APPROVED_BIFROST_HOSTS` | — | Additional trusted Bifrost endpoint hostnames |
| `AI_APPROVED_OPENAI_HOSTS` | — | Additional trusted OpenAI-compatible endpoint hostnames |
Houston stores finance mutation proposals server-side for up to one hour.
Approving or denying a proposal atomically consumes it, so browser-submitted
arguments are never authoritative and an approval cannot be replayed.

:::info[Azure OpenAI]
For Azure, set `AI_PROVIDER=azure` plus `AZURE_OPENAI_API_KEY` and `AZURE_OPENAI_ENDPOINT`.

Finance Quick Review vendor research requires `AI_PROVIDER=openai`, a valid
`OPENAI_API_KEY`, and an `AI_MODEL` that supports Responses API web search.
Other configured providers remain available for Houston but return an explicit
`vendor_research_provider_unavailable` response for vendor research.

Finance statement-descriptor location inference uses the separate
`finance-location-inference` feature and is always routed as `restricted`.
Configure either local Ollama or direct private Azure OpenAI for this feature.
OpenAI public and Bifrost routes are not eligible, even if they are configured
for standard features or vendor web research. If no approved restricted route
is available, transaction synchronization continues and Quick Review shows
location inference as unavailable.
:::

:::info[Azure through Bifrost]
Set `AI_PROVIDER=bifrost`, `BIFROST_BASE_URL=https://gateway.example.com/v1`,
and use a provider-qualified model such as `azure/gpt-4o-mini`. Mission Control
loads the gateway's model catalog from `/v1/models` and enforces sensitivity
routing from the model's provider prefix.

Bifrost inference is independent from direct, resumable Copilot SDK sessions.
`BIFROST_API_KEY` authenticates gateway inference only and must never be reused
as provider-session encryption material. Direct Copilot execution is disabled
unless `MC_COPILOT_DURABLE_EXECUTION_ENABLED=true`; when enabled, the packaged
worker requires a separate valid `MC_AI_PROVIDER_SESSION_KEY`.

Semantic search is a separate, off-by-default feature under **Settings → AI
Provider**. Its embedding route, endpoint, credential, and model are independent
from completion settings. The recommended default routes through Bifrost to an
Azure OpenAI embedding deployment using a provider-qualified ID such as
`azure/text-embedding-3-small`. Entity embeddings remain durable in SQLite,
record their resolved provider, model, dimensions, fallback result, and
correlation identity, and become active only after an atomic staged rebuild,
while query embeddings are kept only in a bounded in-memory cache and never
written as query history. Interactive searches report `not-ready` until
compatible entity embeddings exist; index maintenance runs separately and is
never triggered by a query.

Retained Houston memory is controlled independently under **Settings → AI
Provider** and is disabled by default. When enabled, Houston sends bounded
conversation text through the restricted completion route to produce a minimized
record containing only a title, short summary, durable decisions, commitments,
topics, and validated Mission Control entity links. Full transcripts, tool output,
credentials, and model reasoning are not stored or indexed. The 90-day default
applies to new summaries; changing it does not rewrite existing expiry dates, and
disabling memory does not silently delete existing summaries. Users can inspect,
exclude, or explicitly delete retained memories from Houston. A worker cleanup
physically deletes expired summaries in bounded batches even while capture is off.

Search requests may include `source`, `status`, and `excludeDone=true`. These
filters are applied to both keyword and semantic results before they are
returned. Keyword filtering considers the best 50 FTS candidates; semantic
filtering is applied in SQLite before the configured candidate limit is scored.
:::

Settings can also be changed at runtime. `GET /api/ai/provider` returns redacted
completion and embedding status, `POST /api/ai/provider` saves both routes and
routing policy in SQLite, `PUT /api/ai/provider` tests completions, and
`PUT /api/ai/provider?target=embedding` tests only the embedding route. Saved
SQLite values take precedence over environment defaults.

## Connected Services

| Variable | Default | Description |
|----------|---------|-------------|
| `FINANCE_MANAGER_API_TOKEN` | — | Optional server-side fallback for Tyrion's bearer token; connector setup can persist `BRIDGE_API_TOKEN` instead |
| `TYRION_FINANCE_INSIGHTS_TIMEOUT_MS` | `10000` | Bounded private Finance Insights request timeout, capped at 30 seconds |
| `TYRION_FINANCE_INSIGHTS_MAX_RETRIES` | `2` | Retry count for retryable private Finance Insights failures, capped at 3 |
| `TYRION_FINANCE_INSIGHTS_SHADOW_INGEST_ENABLED` | `false` | Enables server-only staged publication, evaluation retry, and bounded occurrence shadow ingestion; notification delivery still requires the per-connector cutover fence |
| `TYRION_FINANCE_INSIGHTS_IMMEDIATE_NOTIFICATIONS_ENABLED` | `false` | Enables immediate notifications for eligible fresh large transactions and recurring amount increases |
| `TYRION_FINANCE_INSIGHTS_MONTHLY_DIGEST_NOTIFICATIONS_ENABLED` | `false` | Enables the grouped high-confidence monthly movers digest after 09:00 on day 2 in the configured household timezone |
| `TYRION_FINANCE_INSIGHTS_WEEKLY_SUMMARY_NOTIFICATIONS_ENABLED` | `false` | Enables the bounded prior-week household decision summary after 09:00 Monday in the configured household timezone; immediate-alert members are not duplicated |
| `TYRION_ATTRIBUTION_TIMEOUT_MS` | `10000` | Bounded Tyrion attribution request timeout, capped at 30 seconds |
| `MONARCH_WEB_URL` | `https://app.monarchmoney.com` | Public Monarch origin used for comprehensive finance workflow links |
| `TYRION_OPERATIONS_URL` | `https://tyrion.example` | Allowlisted public Tyrion operations root used for configuration and the server-constructed `?source=mission-control` reconnect action |
| `FINANCE_EXTERNAL_ALLOWED_HOSTS` | — | Additional comma-separated HTTPS hosts approved for public finance links |
| `FINANCE_OWL_ALLOWED_HOSTS` | — | Additional comma-separated HTTPS hosts approved for mapped OWL document actions |
| `DOC_INTELLIGENCE_URL` | `http://localhost:8200` | OWL, the Paperless-ngx connector and document agent for Mission Control |
| `DOC_INTELLIGENCE_API_KEY` | — | API key for OWL |
| `PAPERLESS_BASE_URL` | `http://localhost:8000` | Paperless-ngx system of record (for authoritative document links) |
| `RYMESSAGE_MODE` | `rest` | RyMessage mode: `rest` or `sqlite` |
| `RYMESSAGE_API_URL` | `http://localhost:1234/api/v1` | RyMessage REST API URL |
| `RYMESSAGE_API_KEY` | — | RyMessage API authentication key |
| `HOME_ASSISTANT_URL` | `http://localhost:8123` | Home Assistant instance |
| `HOME_ASSISTANT_TOKEN` | — | HA long-lived access token |
| `HOME_ASSISTANT_ENTITIES` | — | Comma-separated entity globs to monitor |

Tyrion attribution policy selection is connector application state, not an
environment variable. By default, each preview or sync resolves Tyrion's
current policy once and uses that exact version for every batch in the
operation. Settings can optionally pin a positive policy version for stricter
rollout control. Changing either mode takes effect on the next operation and
does not require a Mission Control redeploy.

### Home Assistant alert ownership

Use Home Assistant automations to decide when a device condition deserves an
alert, including timing, presence checks, suppression, and escalation. Publish
those outcomes as Home Assistant persistent notifications for Mission Control
to ingest. Mission Control then owns notification presentation, severity,
deduplication, and lifecycle.

The optional **Polled device rules** source is a legacy convenience layer with
built-in rules for open doors, low batteries, motion, and offline devices. It
can be enabled or disabled as a group in the connector settings, but individual
rules are not managed in the UI. The built-in open-door rule requires a Home
Assistant opening device class (`door`, `garage_door`, `opening`, or `window`)
so entities whose names merely contain `door`, such as doorbell diagnostics,
are not misclassified.

Tyrion is the sole owner of the household currency. Mission Control reads the
exact ISO 4217 value from Tyrion's protected attribution-policy response when it
needs to publish Finance Insights, build a review session, or run an operator
readiness check. Mission Control does not persist, infer, or expose a second
currency setting.

Each Tyrion connector stores a canonical, non-secret Bridge API base URL entered
in setup. Production defaults to the protected backend-only gateway at
`https://tyrion.example/api/connector/v1`; local development defaults to
`http://localhost:8100`. Custom HTTPS base URLs can include a fixed path. Safe
loopback/private hosts may use HTTP. Base URLs cannot contain credentials,
queries, fragments, encoded separators, or path traversal. The bare
`https://tyrion.example` operations UI is rejected with guidance to use the
versioned gateway. The browser `/api/bridge` proxy and Tyrion auth, session, raw
bridge, and internal routes are not connector APIs. Connector requests never
follow redirects.

Mission Control polls normalized Tyrion health every five minutes. Degraded or
unavailable health remains suppressed for the first 15 minutes; a verified
`expired` or `unauthenticated` state is immediately actionable. One durable
outage episode owns one notification and, after four hours, one local task and
My Day item. Restarting Mission Control does not reset either threshold.
Recovery is not inferred from navigation: Mission Control requires connected
live health, performs `POST /sync?days=30` without a request body, and then
requires a second connected live health response before settling the episode.
The reconnect action is built only from `TYRION_OPERATIONS_URL`; producer URLs,
Monarch cookies, `session_id`, `csrftoken`, and reusable session material are
not accepted.

The attribution client calls only
`POST http://tyrion-operations-ui:3000/api/internal/v2/attribution/batch` and
uses the connector's persisted service token, falling back to
`FINANCE_MANAGER_API_TOKEN`, as a standard bearer credential. New setup stores
only the canonical `serviceToken` key; bounded legacy aliases remain readable
for migration. That path must
remain absent from public routers. Tyrion fixes the service actor and household
identity server-side; Mission Control sends no identity, signature, timestamp,
nonce, or replay metadata. The bearer token is authentication only. Mission
Control persists a random identity namespace in protected connector credentials
and uses ordinary SHA-256 derivation to create the stable opaque
connector-scoped transaction source references used for response correlation.
The required `accountRef` is instead the stable Tyrion Bridge Account DTO `id`
verbatim; Mission Control never derives a second account identity. Direct
account IDs are private homelab contract data and must not be logged or returned
by readiness responses. The namespace is never returned to browser clients.

Finance Insight source facts use the same protected connector namespace to
replace raw Monarch transaction, recurring, category, category-group, account,
and tag identifiers with deterministic connector-scoped references. These
ordinary identities require no deployment `DATA_KEY`, identity key, or derived
secret subkey.

## Bug Snap Widget

| Variable | Default | Description |
|----------|---------|-------------|
| `MC_BUG_SNAP_KEY` | Falls back to `MC_TRIAGE_CAPTURE_KEY` | Shared secret for the embeddable bug-snap widget |
