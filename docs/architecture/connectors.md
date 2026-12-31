---
title: "Connectors"
status: active
created: 2026-06-15
last_reviewed: 2026-08-05
category: architecture
related:
  - "[Architecture Overview](OVERVIEW.md)"
  - "[Sync Engine](SYNC-ENGINE.md)"
  - "[Field Sync Patterns](field-sync-patterns.md)"
  - "[Task Source Ownership and Editability](../design/proposed/task-source-ownership-and-editability.md)"
  - "[Connector Settings](../design/CONNECTOR-SETTINGS-DESIGN.md)"
  - "[Connector Expansion Review](../design/CONNECTOR-EXPANSION-REVIEW.md)"
---

# Connectors — Detail Architecture

> Each connector is a self-contained adapter implementing `IConnector`.

## GitHub entity identity (permanent)

To rotate an existing GitHub Issues connector's PAT, open **Settings →
Connectors**, configure the connector, and select **Access & data → Replace
token**. Enter the replacement, save, then use **Test Connection**. This updates
the existing connector without changing its repositories or imported items.
The PAT is stored in the connector's database credentials; `GITHUB_PAT` is a
separate fallback for Triage and does not replace this token.

The GitHub Issues connector is permanently NodeID-first. Identity is
`external_entities.stable_id` (the GitHub NodeID), resolved through
`external_entity_bindings` and `external_entity_locators`.

`tasks.source_id`, `source_lists.source_id`, and `task_linked_sources.source_id`
are **mutable locators** used for API addressing and display. They change on
rename and transfer and are never identity, never a matching fallback, and never
the thing to edit when identity looks wrong. Missing or unverified NodeID
evidence blocks the affected surface instead of falling back to a locator; every
GitHub mutation must run inside a NodeID write-fence authorization.

See [GitHub NodeID Identity Operations](../operations/github-nodeid-identity.md)
and [Stable GitHub Entity Identity](../design/active/github-entity-identity.md).

---

## Connector System Overview

```mermaid
graph TB
  subgraph Registry["Connector Registry (Singleton)"]
    direction TB
    Reg["ConnectorRegistry"]
    Reg --> F1["microsoftTodoFactory"]
    Reg --> F2["githubIssuesFactory"]
    Reg --> F3["outlookCalendarFactory"]
    Reg --> F4["outlookEmailFactory"]
    Reg --> F5["ryMessageFactory"]
    Reg --> F6["financeManagerFactory"]
    Reg --> F7["customRestFactory"]
    Reg --> F8["homeAssistantFactory"]
    Reg --> F9["documentIntelligenceFactory"]
    Reg --> F10["scoutFactory"]
  end

  subgraph Instances["Active Connector Instances"]
    I1["MS Todo (personal)"]
    I2["MS Todo (work)"]
    I3["GitHub Issues"]
    I4["Outlook Calendar"]
    I5["Home Assistant"]
    I6["Scout (Copilot Skill)"]
  end

  Registry --> Instances

  subgraph DB["Database"]
    CC[("connector_configs<br/>credentials, settings,<br/>capabilities, enabled")]
  end

  Instances --> DB

  classDef registry fill:#111827,stroke:#3b82f6,color:#f8fafc
  classDef instance fill:#1e293b,stroke:#10b981,color:#f8fafc
  classDef db fill:#111827,stroke:#a855f7,color:#f8fafc

  class Reg,F1,F2,F3,F4,F5,F6,F7,F8,F9 registry
  class I1,I2,I3,I4,I5,I6 instance
  class CC db
```

---

## IConnector Interface

Every connector implements these capabilities:

```mermaid
graph LR
  subgraph IConnector["IConnector Interface"]
    direction TB
    Meta["📋 Metadata<br/>id, type, displayName, icon, capabilities"]
    Life["🔄 Lifecycle<br/>initialize · testConnection · dispose"]
    Read["📖 Read<br/>fetchTasks · fetchNotifications · fetchSourceLists · fetchSourceTags"]
    Write["✏️ Write (optional)<br/>createTask · updateTask · completeTask<br/>deleteTask · moveTaskToList · createSubTask<br/>addTagToTask · removeTagFromTask"]
    Sync["🔄 Sync<br/>getLastSyncToken · handleWebhook<br/>syncDomainData (optional)"]
  end

  classDef iface fill:#111827,stroke:#f59e0b,color:#f8fafc
  class Meta,Life,Read,Write,Sync iface
```

---

## Task production and authority matrix

`src/lib/connectors/task-source-profiles.ts` is the runtime source of truth.
Every registered connector is classified exactly once. Notification-only
connectors are excluded from task field-policy and mutation surfaces.

| Connector | Production | Task source model | Source-controlled or merged fields | MC-local fields | Write-back |
|---|---|---|---|---|---|
| Microsoft Todo | Tasks | `remote-managed` | Title, description, lifecycle, priority, due date, recurrence, micro-status | Effort, estimate, reminders, snooze, organization, Kanban | Direct |
| GitHub Issues | Tasks | `remote-managed` | Title, description, lifecycle, priority, micro-status, dependencies | Due date, recurrence, effort, estimate, reminders, snooze, organization, Kanban | Direct |
| Custom REST | Tasks | Per instance: `remote-managed` when `updateEndpoint` is configured; otherwise `remote-mirror` | Title, description, lifecycle, priority, due date | Remaining planning and organization fields | Direct only with `updateEndpoint` |
| OWL (Paperless-ngx) | Tasks | `remote-managed` hybrid | Title, description, lifecycle, priority, due date, and source snooze are source-controlled; lifecycle is writable through supported outcomes | Status reason, micro-status, effort, estimate, recurrence, reminders, organization, dependencies, Kanban | Direct for To Do, Done, Won't do, and task-scoped outcome actions |
| Scout | Tasks plus optional execution worker | `ingested` | Title, description, priority, and due date use override-aware inbound merge | Lifecycle and all other ordinary task fields | Pull-based lifecycle feed for source tasks; a separately enabled, scoped `pull-queue` worker can claim confirmed delegations through its dedicated MCP endpoint |
| Outlook Calendar | Notifications only | — | — | — | — |
| Outlook Email | Notifications only | — | — | — | — |
| RyMessage | Experimental notification webhook now; task candidates/materializations proposed | Provider-owned bridge | RyMessage owns extraction; the selected provider owns task fields and lifecycle | Provenance-aware planning overlays only after correlation | Through selected provider; future relationship lifecycle through a dedicated Companion integration boundary |
| Home Assistant | Notifications only | — | — | — | — |
| Tyrion | Notifications only | — | — | — | — |
| Monarch Money | Notifications only | — | — | — | — |

### Microsoft To Do source recurrence

Source-owned recurrence editing is available for supported Microsoft To Do
tasks. Microsoft Graph ETag, conditional PATCH, clearing, and completion
behavior have not yet been verified against a live Microsoft account; test with
a dedicated list before relying on the feature. Work To Do and hidden
Substrate-only lists remain read-only.

The source remains responsible for creating occurrences. Supported edits preserve
the source range, and removal requires confirmation. Lossy, unsupported, or
unrecognized rules are not edited. Older imported tasks without a stored Graph
revision are checked against the live source rule and occurrence identity before
dispatch. A durable reservation excludes normal task
mutations and generic push retries. A write is dispatched once with `If-Match`;
an ambiguous outcome stays reserved instead of being retried. Checking its
outcome can release a reservation known not to have dispatched or adopt a
matching, newer source revision. If the source cannot prove the desired outcome,
the operation remains locked and requires investigation; do not replay it.

Microsoft To Do list moves use the same reservation, so they cannot overlap a
source recurrence write. List-repair migration also requires each task to have
a unique, synced Mission Control identity; tasks without one are left in the
original list rather than moved without a fence. The destination creation and
source deletion are each attempted once. If a move is rejected before any remote mutation, its reservation
is released; an interrupted pre-dispatch reservation can also be released from
task details. Once dispatch may have begun, an unconfirmed outcome remains
locked for investigation rather than being retried or automatically unlocked.
This includes source deletion failures, which may leave copies in both lists.
These reservations coordinate Mission Control operations; they do not prevent
concurrent changes made directly in Microsoft To Do.

Notification-only classifies ordinary task production; it does not prohibit a
connector-owned domain mirror. Finance uses optional `syncDomainData` to persist
derived transaction context without creating connector-owned tasks. Mission
Control may separately project an authoritative local Finance exception into an
`mc-owned` task under the `mission-control` connector identity. This does not
change Tyrion's notification-only capability and must not restore generic Finance
`create_task` notification actions. The `finance`, `finance-manager`, and
`monarch-money` aliases are all excluded from generic task destinations; provider
resolution omits and action execution rejects `create_task` for each alias.

RyMessage is a transitional exception to the notification-only runtime
classification. Its current connector emits notifications, while the proposed
bridge contract allows RyMessage to produce task candidates and materialize
them in a selected provider. When Microsoft To Do is selected, MC imports the
provider task through `microsoft-todo` and attaches RyMessage provenance; it
must not create a second task under the `rymessage` identity. See
[RyMessage Task Materialization](../design/proposed/rymessage-task-materialization.md).

### Tyrion snapshot contract

The Tyrion connector talks to the Tyrion Monarch Bridge v1 API with
server-side service authentication. Monarch remains the source of truth. Mission
Control stores connector-scoped transaction identity, source fields, provenance,
pending state, and lifecycle state while preserving local attribution, triage,
and confirmed-category fields during source upserts. Category write-back is
recorded in `finance_mutation_audit`; local confirmation occurs only after the
bridge acknowledges success.

The optional normalized transaction `businessContext` is retained as nullable
secondary metadata for Finance transaction display and bounded Houston lookup.
It is limited to the Monarch business-entity name exposed by Tyrion Bridge and
does not include a raw business object, identifier, or type. Mission Control
does not use it for merchant identity, attribution, deterministic matching,
recurrence, insight derivation, reconciliation, confidence, or transaction
state tokens. A context-only source change updates this nullable display/search
column without changing the attribution fingerprint. The value follows the
transaction mirror lifecycle and is removed when that mirrored transaction is
deleted; rolling back this feature leaves the nullable column in place so older
application versions continue to ignore it safely.

Tyrion Bridge contract `1.1` additionally supplies an ordered, bounded
`statementDescriptors` array containing the Monarch `plaidName` and
`dataProviderDescription` values. Mission Control accepts both Bridge `1.0` and
`1.1` during rollout. Descriptor text is stored exactly as received, including
whitespace and punctuation; it is never trimmed or truncated. Empty values are
omitted by the producer, while non-text values, control characters, invalid
source/kind pairs, duplicates, and values over 2,048 UTF-8 bytes are rejected.
Only the normalized descriptors are retained; raw Monarch transaction objects
are not stored.

Eligible new, changed, or stale descriptor evidence may be sent to Tyrion's
private `descriptor-inference` preparation operation and then to Mission
Control's `finance-location-inference` AI feature. That feature is always
`restricted`, so the provider runtime permits only local Ollama or an approved
direct private Azure route. It returns coarse country, state/province/region,
optional locality, confidence, model provenance, evaluation time, and a 90-day
freshness deadline. Inference is bounded to four concurrent calls per snapshot
page and at most 16 calls per page, keyed by an exact descriptor fingerprint,
and does not block transaction synchronization when unavailable or uncertain.
Fresh matching evidence is reused; changed descriptors or stale evidence are
evaluated again, and overflow from a historical page remains eligible for a
later synchronization instead of creating an unbounded model burst.

Each normalized snapshot page is separately submitted to Tyrion's protected
batch attribution service. Contract `2.1` sends only a deterministic opaque
connector-scoped source reference, the stable direct account ID already supplied
by Tyrion Bridge, date, normalized merchant and business entity, exact bounded
descriptors, normalized location evidence, observation time, and a structured
existing manual decision with provenance `mission-control-normalized-v3`.
Mission Control continues to accept `2.0` responses during rollout, but must be
deployed with Bridge `1.1` acceptance before Tyrion begins emitting descriptors.
The account ID is returned verbatim in `accountRef`; Mission Control does not
apply a second namespace or hash mapping. Direct account IDs are private homelab
contract data: they may cross this private service boundary but must not be
logged or returned by operator-readiness responses. Amount, card masks, account
display names, notes, tags, and raw Monarch data never cross the attribution
boundary.
Mission Control authenticates
with the finance-manager bearer token over private service DNS; Tyrion fixes the
service actor and household scope server-side. Tyrion remains the sole policy
and engine runtime.

Finance Quick Review and attribution exception review show exact descriptors and normalized geography with
confidence, source/model provenance, freshness, and explicit unavailable or
uncertain states. Both offer a collapsed "View available transaction data"
section with a formatted JSON view of the normalized fields available to that
review, exact descriptor text and source field names, and separate derived
location evidence. Exception review additionally includes stored business
context, notes, tags, pending/recurring flags, source fetch time, and sync time.
This is not the full raw Monarch record: empty descriptors indicate only that
none are stored locally, including for older snapshots or bridge versions.
The view does not expose upstream identifiers, credentials, or internal
attribution state tokens and does not send data to public vendor research.
Merchant rules may combine merchant, business entity,
statement descriptor, account, and location predicates as logical AND
conditions. A location predicate may also stand alone, but creation requires a
second fresh location-only confirmation in addition to the ordinary rule
confirmation. Mission Control transports and confirms these rules; it does not
run a parallel rule engine.

Public vendor research is a separate boundary. It may receive the normalized
vendor name, validated coarse geography from fresh trusted evidence, and
separately disclosed amount/date. Raw statement descriptors and inference
evidence are never included in the public web-search request or prompt. Houston
similarly receives only descriptor availability and bounded coarse geography in
broad transaction context; exact descriptor text requires a dedicated,
explicitly requested surface.

The connector stores a random identity namespace beside its token in protected,
browser-redacted connector credentials. Ordinary SHA-256 derivation produces
stable connector-scoped transaction, recurring, category, category-group,
account, and tag references for Finance Insight publication, and the transaction
source references used to correlate attribution results. Attribution account
references are the direct Tyrion Bridge account IDs and do not use this
namespace. The namespace is identity state, not authentication key material;
the bearer token remains authentication only.

Tyrion is the sole authority for household currency. Its protected
attribution-policy response includes the exact uppercase ISO-4217 code. Mission
Control validates and consumes that value for Finance Insight publication,
backfill, review, and readiness operations without persisting or editing a
duplicate connector setting. Missing, invalid, or unavailable Tyrion currency
metadata fails the dependent operation closed.

Attribution metadata is persisted beside the transaction mirror. Current review
exceptions are unique by connector and transaction, with idempotent manual
resolution audit history. Manual decisions always take precedence over later
sync or re-attribution results. Attribution service, policy, timeout, or contract
failures mark only attribution unavailable and update the exception projection;
they do not fail, tombstone, or roll back a completed transaction generation.

#### Finance attention routing

`FinanceManagerConnector.syncDomainData()` reconciles privacy-safe attention after
the source projections and Finance Insight occurrence refresh. The routing matrix
follows [`octo-org/tyrion#175`](https://github.com/octo-org/tyrion/pull/175):

| Authoritative signal | Mission Control route |
|---|---|
| Large transaction or material recurring increase insight | Notification only |
| Category or merchant variance | High-confidence members in one bounded monthly digest; medium confidence remains status only |
| Ordinary Rule-based `no-match` attribution | Aggregate into one stable account-level Finance review notification when configured count or amount thresholds are met; never create one notification or Task per transaction |
| Explicit human-reviewable attribution conflict (confidence ambiguity, rule conflict, historical tie, manual-decision conflict, or another review-required outcome) | Actionable notification while unresolved for less than 24 hours; one `mc-owned` task and My Day item at 24 hours when the latest authoritative observation is no more than 24 hours old |
| Attribution configuration, authentication, service, policy, timeout, contract, or system failure | Connector/Finance status only; settle any prior actionable projection |
| Failed `finance_mutation_audit` write-back | Status only while retries remain; one `mc-owned` task and My Day item after at least three failed attempts while the authoritative failure is no more than 60 minutes old |
| Resolved or superseded exception | Complete or cancel the projected task and settle the notification |
| Stale source state | Preserve existing work with stale metadata; never create, escalate, or reopen attention |

Finance Insight occurrences never create tasks or My Day items. Insight source
lifecycle remains independent from local read, dismiss, snooze, and handled state.
Stable connector-scoped SHA-256 identities deduplicate notification, task, and My
Day projection across replay, restart, and concurrent attempts. Source settlement
removes automatic My Day projection; a same-day user exclusion is respected.
Eligible source rows are read in indexed 500-row keyset pages and fully drained in
one immediate transaction. Page size bounds each query, not total routable work;
sets above 5,000 rows remain atomic and cannot starve newer attention behind
historical, stale, status-only, settled, or already-routed rows.
Routing metadata contains opaque local references and stable codes only, never
mutation error text or upstream identifiers.

Historical `attribution_not_configured` projections can be repaired only through
the trusted, audited, dry-run-gated operator endpoint documented in
[`Finance Attention Projection Repair`](../operations/finance-attention-repair.md).
The repair leaves authoritative attribution exceptions intact so a later
configured sync can replace them with genuine review work. The repair is fenced
to the August 11-12, 2026 MC producer window and does not infer Tyrion policy
state, outbox state, or fingerprint-key parity.

Scheduler quarantine, one-shot canary sync, and exact-generation Finance Insight
cutover procedures are documented in
[`Tyrion Recovery and Finance Insight Readiness`](../operations/tyrion-recovery-readiness.md).

Duplicate signal detection remains owned by Tyrion
([`octo-org/tyrion#174`](https://github.com/octo-org/tyrion/pull/174)).
Tyrion also owns connector-health normalization; Mission Control owns the local
outage attention lifecycle described below. Due/overdue reconciliation remains
deferred because Tyrion has no authoritative reconciliation event DTO/API and
Mission Control has no `/finance/reconciliation` producer route. Neither signal
is inferred locally.

Tyrion owns reusable Monarch session material and exposes only normalized
connector health to Mission Control. Mission Control persists one outage episode
per connector and polls the authenticated health contract every five minutes.
Transient degraded or unavailable health is suppressed before 15 minutes. At
15 minutes it produces one high actionable notification; verified expired or
unauthenticated health produces one critical actionable notification
immediately. Either episode promotes to one local task and My Day item at four
hours. Episode timing, notification identity, and task identity survive restart.

The primary notification action is always **Reconnect Monarch**. Mission Control
constructs its destination from the allowlisted server-side Tyrion operations
root and adds only `source=mission-control`; producer-provided URLs and reusable
authentication material are rejected. Returning from Tyrion does not prove
recovery. Mission Control independently requires connected live health, a
successful bounded `POST /sync?days=30`, and a second connected live health
check before resolving the notification and task. Until then, Finance settings
and the Finance overview show one persistent stale-data warning.

Web and worker processes resolve the same canonical Bridge API base URL from the
connector's persisted settings. Production defaults to the protected,
backend-only `https://tyrion.example/api/connector/v1` gateway. Deployments can
select another validated HTTPS base path or a safe private/local HTTP bridge.
The gateway exposes only the bounded connector contract and does not expose
browser-proxy, raw bridge, authentication, session, or internal routes.
The same services reach attribution at
`http://tyrion-operations-ui:3000/api/internal/v2/attribution/batch`.
`https://tyrion.example` is the bounded operational UI and is intentionally not
the bridge API origin.

The current bridge exposes bounded `GET /transactions` snapshots, not a durable
change feed. Its opaque page cursor is used only while reading one attempt and is
never persisted as a delta cursor. Initial backfill is bounded to 365 days.
Incremental runs replay a configurable overlap from the last successful window.
Only a fully fetched generation advances the watermark or tombstones records
absent from that authoritative window. Failed and cancelled generations retain
partial idempotent upserts but cannot delete records or advance success state.
Historical edits or deletions older than the overlap require an explicit full
backfill covering the affected date.

#### Tyrion reference and current-snapshot projections

Mission Control also synchronizes six complete normalized bridge datasets:
accounts, category groups, categories, transaction tags, recurring obligations,
and current-month budgets. This contract depends on
[`octo-org/tyrion#154`](https://github.com/octo-org/tyrion/pull/154). Account balances
are intentionally excluded.

Reference datasets use connector-scoped upstream identity and soft-deactivate rows
missing from a complete fetch. Recurring and budget data publish as atomic
generations. Consumers read only the current generation; the immediately previous
successful generation is retained for comparison or recovery. A failed, malformed,
oversized, or interrupted fetch cannot deactivate references or replace a snapshot.

`finance_dataset_sync_state` records each dataset independently. Freshness derives
from bridge `provenance.fetchedAt`, not the local completion time. The default
freshness window is 24 hours for reference sets and 6 hours for recurring and budget
snapshots. An authoritative empty generation is `fresh`; no successful generation
is `unavailable`; an expired successful generation is `stale`; mixed required
dataset states or a later failed attempt produce aggregate `partial` status.

`/finance` is the bounded operator-facing consumer of this health contract. It
shows aggregate and per-dataset observability while keeping transaction snapshot
health separate. It does not expose dataset contents, balances, upstream or
generation identifiers, raw errors, or finance-management mutations.

Finance connector health, connection tests, recovery, scheduler operations,
attribution review, manual KID decisions, and Finance Insight cutover now use
the backend-selected core and `FinanceWorkerPersistence` compositions in both
web and worker processes. The `finance.operator` sub-port owns bounded
health/test/cutover persistence, while the attribution, dataset, recovery, and
sync-operator sub-ports retain their existing domain ownership. SQLite and
PostgreSQL expose the same public responses, trusted Finance authorization,
redaction, compare-and-swap and generation fences, idempotency, and recovery
semantics. Bridge and Tyrion calls, bounded recovery sync, retry scheduling,
and dispatcher wakes remain outside database transactions.

The remaining end-user Finance APIs use the backend-selected
`FinanceWorkerPersistence.web` sub-port for kids and spending, transactions,
summaries, finance notifications, dismissal, and operations-overview reads.
Tyrion policy discovery supplies the authoritative active household profile IDs
and display names. Mission Control stores them only as a read-through projection
for overview and attribution controls; it does not mask, derive, or independently
edit those names. Older Tyrion responses without the additive subject list remain
accepted during rolling deployment.
Category write-back keeps provider I/O between a durable claim and a
claim-token-fenced completion/failure update. PostgreSQL uses native finance
tables and never falls back to SQLite.

See [Monarch dataset sync operations](../operations/monarch-dataset-sync.md) for
ordering, retries, status fields, and recovery.

Local and legacy `mission-control` task identities are explicit `mc-owned`
sources. Generic inbound-webhook tasks are explicit `ingested` sources.

Custom REST creation, update, and deletion are independent instance
capabilities. `createEndpoint` permits creating a task but does not make
existing mirrored tasks writable; only `updateEndpoint` does that.
`deleteEndpoint` permits an explicit upstream deletion even when the instance
otherwise remains a read-only remote mirror. Generic webhook ingestion consults
this catalog, so notification-only connectors cannot create tasks from
task-shaped notification payloads. Task creation requests identify the selected
`connectorInstanceId`; type-only fallback is accepted only when exactly one
enabled instance of that connector type exists.

OWL's general connector `write` capability must not be interpreted as full-field
write access. Its field profile permits lifecycle write-back to its
Paperless-ngx-backed workflow; Paperless-ngx remains the system of record for
documents. OWL exposes only `todo`, `done`, and `cancelled` through the generic
task lifecycle UI, labelled **To Do**, **Done**, and **Won't do**. These map to
OWL `pending`, `completed`, and `dismissed`. `in_progress` and `blocked` are not
valid OWL source states; working or blocked context remains MC-local in
`microStatus` and `statusReason`.

OWL is also the authority for whether an Action Queue item is trusted.
`action_ready=true` is required for modern records to become MC tasks or triage
items; explicit false records become Needs Review notifications linked to the
exact OWL item. Missing readiness fields are treated as legacy responses and
retain pre-readiness behavior. MC keeps its cross-source Do Next model and uses
the dedicated OWL workspace only as a deadline-first projection for lightweight
execution. It does not duplicate OWL's document correction or pipeline
administration. See the
[OWL/MC integration contract](../design/proposed/INTEGRATION-API-CONTRACT.md).

OWL pulls request every lifecycle state and every page. Inbound states normalize
as follows:

| OWL state | MC lifecycle | Additional state |
|---|---|---|
| `pending` | `todo` | Clears source snooze |
| `completed` or legacy `done` | `done` | Completion time comes from `updated_at` |
| `dismissed` | `cancelled` | `metadata.owlDisposition = dismissed` |
| `not_an_action` | `cancelled` | `metadata.owlDisposition = not_an_action` |
| `snoozed` | `todo` | `snoozedUntil` and `metadata.owlSnoozedUntil` preserve the source deadline |

`updated_at` is the source freshness timestamp and is also retained as
`metadata.owlUpdatedAt`; `metadata.owlStatus` preserves the unnormalized source
state. A complete OWL pull does not treat absence as deletion, because terminal
outcomes are represented explicitly by the all-status feed.

An action with `superseded_by_action_id` is not imported as a new task. On full
or incremental pulls, MC cancels an existing OWL-owned task without deleting its
identity or relationships. Pending local edits remain on the task and are marked
as a sync conflict; the prior local status is retained in
`metadata.owlSupersessionConflict`. A superseded OWL action linked as a
secondary source is reported for manual reconciliation without changing its
primary task. Ordinary non-superseded not-ready actions retain their withdrawal
behavior. Safe status write-back requires OWL's atomic supersession guard
([rsocko/owl#429](https://github.com/rsocko/owl/pull/429)).

OWL owns the open-ended `action_type` vocabulary. MC admits every ready type,
including future values, rather than applying a connector-side allowlist.
Known types retain their specialized mappings; other types preserve OWL's title
(or document title), raw type, source tag, and generic task/triage lifecycle.
Type admission does not authorize new source operations: payment checks,
source-action URL validation, and supported write-back payloads remain guarded.
Unknown types are imported and initially grouped under **Other** in Docs. In
Settings > Connectors > OWL > Advanced > OWL action types, users can give any discovered type a
separate filter or move it back into Other, and customize its display label,
icon, and color. The shared server-side preferences affect presentation only:
the original type and source lifecycle are unchanged. Other counts and filters
combine the types assigned to it; Quick Views retain their fixed semantics.
The correction control retains the original source type; unsupported source
corrections can be made in OWL.

Every task pull reconciles the all-status snapshot even when a sync checkpoint
is present. Pending triage pulls likewise include older ready records.
Existing upsert/ingestion deduplication prevents duplicate rows. This backfills
records excluded by the former type allowlist without resetting checkpoints or
requiring an explicit full sync. Deploy the updated app and sync worker, then
allow a normal connector sync; no production reconciliation is run by this change.

Source snooze and classifier/extraction feedback use the task-scoped
`POST /api/tasks/{taskId}/owl` route. The server resolves both task and connector
instance, validates the allowlisted payload, writes OWL first, and updates local
status, snooze, priority, and metadata only after OWL succeeds. Upstream errors
are returned to the UI and are not recorded as local success.

For `pay` actions, OWL may add a `payment_check` projection and two task-scoped
source actions. Mission Control recognizes only `check_payment` at
`POST /api/action-queue/actions/{actionId}/check-payment` and
`confirm_payment_and_complete` at
`POST /api/action-queue/actions/{actionId}/confirm-payment-and-complete`.
Mission Control echoes OWL's opaque revision and idempotency values, rejects a
route/action mismatch, and treats a revision conflict as a refresh requirement.
It never queries or mutates Tyrion or Monarch directly.

`payment_check` carries the decision state, source revision, check/freshness
timestamps, and synthetic-safe candidate projections: payee, actual amount and
ISO currency, transaction date, posted/pending state, account display name and
masked last four, confidence, score, and match reasons. Supported states are
`unchecked`, `checking`, `posted_match`, `pending_match`, `multiple_matches`,
`no_match`, `partial_payment`, `source_unavailable`, `stale`, `conflict`,
`possible_double_payment`, and `confirmed`. A posted match still requires an
explicit user confirmation. Pending and ambiguous evidence cannot expose the
confirm operation. Confirmation and source completion are one atomic OWL
operation; normal manual task completion remains available through the existing
lifecycle behavior.

OWL may also project Tyrion-owned ranking and search context (`rank`, score gap,
anchor/window, tolerances, source-as-of and searched-at freshness, eligible
account count, and candidate-pool size). Receipt association is displayed only
as supporting evidence and never substitutes for Tyrion Bill Matching or enables
confirmation by itself.

Houston task search receives a bounded read-only projection of `payment_check`
so payment questions can use the same OWL/Tyrion evidence shown in the task
surface. The projection excludes source actions, revisions, idempotency keys,
candidate IDs, and receipt internals; it includes at most three candidates and
five match reasons per candidate.

Scout does not accept direct task writes; Mission
Control persists Scout lifecycle locally and Scout observes it through the
status-change feed.

### Remote-mirror disposition

Read-only remote mirrors keep upstream status source-authoritative. They expose
the separate MC-local `localDisposition` field:

| Value | Meaning |
|---|---|
| `active` | Included in normal task queries; the backward-compatible default |
| `handled` | Hidden from active views because the user handled it locally |
| `dismissed` | Hidden from active views because the user dismissed it locally |

Disposition changes never call a connector, invoke connector deletion, or set
`pending_push`. Inbound sync and webhook refreshes preserve the local value.
If instance configuration later changes the source model, a preserved
non-active disposition can still be restored to `active` locally; it is never
reinterpreted as upstream status.
Queries default to `active`; callers can request `localDisposition=handled`,
`localDisposition=dismissed`, `localDisposition=all`, a comma-separated
`localDispositions`, or the structured `disposition:` filter token.

> **⚠️ Field sync safety:** When adding priority or effort support to a connector, follow the [Field Sync Patterns](field-sync-patterns.md) guide to avoid overwriting locally-set values.

---

## Auth Flow (Microsoft Connectors)

```mermaid
sequenceDiagram
  participant User as User Browser
  participant MC as Mission Control
  participant MS as Microsoft OAuth

  User->>MC: Click "Connect Account"
  MC->>User: Redirect to MS login
  User->>MS: Authenticate + Consent
  MS->>MC: Authorization code (callback)
  MC->>MS: Exchange code for tokens
  MS-->>MC: access_token + refresh_token
  MC->>MC: Store tokens in connector_configs

  Note over MC: Subsequent API calls
  MC->>MC: Check token expiry (5min buffer)
  alt Token expired
    MC->>MS: Refresh token
    MS-->>MC: New access_token
    MC->>MC: Persist rotated refresh_token
  end
  MC->>MS: API call with valid token
```

---

## Adding a New Connector

1. Create folder: `src/lib/connectors/<name>/`
2. Implement `IConnector` interface
3. Export a `ConnectorFactory` from an `index.ts`
4. Register in `src/lib/connectors/index.ts` → `registerDefaultConnectorFactories()`
5. Classify it in `task-source-profiles.ts` as task-producing or notification-only
6. For a task producer, define a complete field profile and source model
7. Add capabilities to the database schema if needed
8. **Follow the [Field Sync Patterns](field-sync-patterns.md) guide** — especially the checklist for priority, effort, tags, and status mapping to avoid data-loss bugs

---

## Effort Level Mapping

The `effort` field on tasks is a **numeric 1–5 scale** (nullable). Connectors should map it when the source platform supports an equivalent concept.

### Display Measures (User-Configurable)

The stored value is always 1–5. The display label is determined by user setting:

| Value | T-shirt | Simple | Effort Label | Time Bucket |
|-------|---------|--------|-------------|-------------|
| 1     | XS      | 1      | Trivial     | <1hr        |
| 2     | S       | 2      | Easy        | Half-day    |
| 3     | M       | 3      | Medium      | Full-day    |
| 4     | L       | 4      | Hard        | Multi-day   |
| 5     | XL      | 5      | Epic        | Week+       |

### Connector Mapping Guide

| Source Platform | Source Field | Mapping Strategy |
|----------------|-------------|-----------------|
| **GitHub Issues** | Labels (`effort:xs`, `size/m`, etc.) | Pattern match on label names; see `issue-transformer.ts` → `inferEffort()` |
| **Jira** (future) | Story Points field | Map numeric ranges: 1→1, 2→2, 3–5→3, 8→4, 13+→5 |
| **Azure DevOps** (future) | Story Points / Effort field | Same numeric range mapping as Jira |
| **Microsoft Todo** | *(no native field)* | Leave as `null`; users set manually |
| **Todoist** (future) | Labels (convention) | Match `@effort-*` label patterns |
| **Linear** (future) | Estimate field (T-shirt sizes) | Direct 1:1 map: 0→null, 1→1, 2→2, 3→3, 5→4, 8→5 |

When implementing a new connector, export an `inferEffort()` function in your transformer that returns `number | undefined`. The field is optional — returning `undefined` leaves effort unset.
