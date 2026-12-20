/**
 * Portable task-core persistence contracts (Layer L04 of the web/API
 * PostgreSQL parity migration).
 *
 * These types are deliberately *domain* inputs and results: plain data that
 * both the SQLite and PostgreSQL adapters can interpret with their own
 * dialect. No Drizzle predicate (`SQL`), table object, or transaction handle
 * may cross this boundary — that is the whole point of the layer. The
 * SQLite and PostgreSQL adapters compile the same domain specifications on
 * their own side of this contract.
 *
 * This module is type-only plus a couple of pure constants, so importing it
 * never evaluates a database driver.
 */

import type { LocalDisposition, TaskPriority, TaskStatus } from '@/types';
import type { TaskMetadata } from '@/lib/recurrence/canonical';
import type { RecurrenceOccurrenceDescriptor } from '@/lib/recurrence/occurrence-persistence';
import type {
  ProjectedRecurrenceOccurrence,
  RecurrenceCompletionAnchor,
  RecurrenceProjectionInput,
  RecurrenceProjectionRange,
} from '@/lib/recurrence/projection';
import type {
  QuickSortBeforeSnapshot,
  QuickSortTaskSnapshot,
} from '@/types/quick-sort';

/* ------------------------------------------------------------------ *
 * Filter / query specification
 * ------------------------------------------------------------------ */

export const TASK_QUICK_FILTERS = [
  'overdue',
  'today',
  'week',
  'noDate',
  'high',
  'myDay',
  'recentlyCreated',
  'recentlyClosed',
  'recurring',
  'waiting',
  'assigned',
  'inbox',
  'delegated',
] as const;

export type TaskQuickFilter = typeof TASK_QUICK_FILTERS[number];

export function isTaskQuickFilter(value: string | null | undefined): value is TaskQuickFilter {
  return typeof value === 'string'
    && (TASK_QUICK_FILTERS as readonly string[]).includes(value);
}

/**
 * Fully-resolved, backend-neutral description of the canonical task filter.
 *
 * Every field is already normalized/validated by
 * `@/lib/tasks/core/filter-spec`, so an adapter never re-parses raw request
 * input: it only translates already-canonical values into its own dialect.
 * Date boundaries are passed explicitly (rather than recomputed per adapter)
 * so both backends observe the exact same instant for a single request.
 */
export interface TaskFilterSpec {
  /** `tasks.connector_type IN (...)` when non-empty. */
  readonly connectorTypes: readonly string[];
  readonly statuses: readonly string[];
  readonly priorities: readonly string[];
  readonly planningHorizons: readonly string[];
  /** `planningHorizon=none` — matches rows whose horizon is SQL NULL. */
  readonly planningHorizonIsNull: boolean;
  readonly localDispositions: readonly LocalDisposition[];
  /**
   * `openOnly=true` (and not the `recentlyClosed` quick filter) with no
   * explicit status filter: excludes `done`/`cancelled`.
   */
  readonly excludeClosedStatuses: boolean;
  /** The raw `openOnly` request flag, which drives the stats denominators. */
  readonly openOnly: boolean;
  readonly parentOnly: boolean;
  /** `listIds`/`listId`, each optionally `${connectorInstanceId}:${sourceListId}`. */
  readonly sourceListIds: readonly string[];
  readonly sourceListGroupId: string | null;
  /** Inclusive upper bound on `tasks.created_at` (from `ageMin`). */
  readonly createdAtMax: string | null;
  /** Inclusive lower bound on `tasks.created_at` (from `ageMax`). */
  readonly createdAtMin: string | null;
  readonly filterQuery: string | null;
  readonly tagSlug: string | null;
  readonly tagSlugs: readonly string[];
  readonly projectId: string | null;
  readonly quickFilter: TaskQuickFilter | null;
  /** Already-validated `YYYY-MM-DD`; defaults to `today`. */
  readonly myDayDate: string;
  readonly today: string;
  readonly weekFromNow: string;
  /** `today - 7d`, used by the `recentlyCreated`/`recentlyClosed` filters. */
  readonly recentCutoff: string;
  /** Literal collection-search term (not filter-query syntax). */
  readonly search?: string | null;
  /** Exact effort filter used by the collection endpoint. */
  readonly effort?: number | null;
  /** Match any of these tag ids. */
  readonly tagIds?: readonly string[];
  /** Match tasks with no project membership. */
  readonly noProject?: boolean;
  /** Optional drill-down into one visible collection group. */
  readonly group?: {
    readonly mode: TaskGroupMode;
    readonly value: string;
  } | null;
}

/** Which half of the canonical filter a query should apply. */
export interface TaskQueryScope {
  /**
   * `false` (the default) evaluates only the base conditions — the
   * denominator every stat is measured against. `true` additionally applies
   * the quick filter, matching the visible result set.
   */
  readonly includeQuickFilter?: boolean;
  /** Exclude tasks snoozed beyond this instant from the count. */
  readonly availableAt?: string;
}

export type TaskListSortField =
  | 'dueDate'
  | 'priority'
  | 'planningHorizon'
  | 'title'
  | 'createdAt'
  | 'completedAt'
  | 'updatedAt'
  | 'updated'
  | 'status'
  | 'sourceList'
  | 'effort'
  | 'smartScore'
  | 'smartScorePercentile';

export interface TaskListOrder {
  readonly field: TaskListSortField;
  readonly direction: 'asc' | 'desc';
}

export interface TaskListPage {
  readonly order: TaskListOrder;
  readonly limit: number;
  readonly offset: number;
}

/* ------------------------------------------------------------------ *
 * Query results
 * ------------------------------------------------------------------ */

export interface TaskStatsResult {
  readonly totalOpen: number;
  readonly overdue: number;
  readonly dueToday: number;
  readonly dueThisWeek: number;
  readonly noDate: number;
  readonly highPriority: number;
  readonly assignedToMe: number;
  readonly myDay: number;
  readonly recentlyCreated: number;
  readonly recentlyClosed: number;
  readonly recurring: number;
  readonly waiting: number;
  readonly inbox: number;
  readonly delegated?: number;
}

export type TaskSourceCounts = Record<string, number>;

export interface TaskFacetCounts {
  readonly priorities: Record<string, number>;
  readonly statuses: Record<string, number>;
}

export interface AvailableTaskTag {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly type: string;
  readonly source: string | null;
  readonly color: string | null;
  readonly confirmed: boolean;
  readonly count: number;
}

/** A configured or connector-discovered list whose unorganized tasks belong in Inbox. */
export interface InboxListEntry {
  readonly connectorType: string;
  readonly connectorInstanceId?: string;
  readonly sourceListId?: string;
  readonly sourceListName?: string;
}

/* ------------------------------------------------------------------ *
 * Endpoint-oriented task reads
 * ------------------------------------------------------------------ */

export interface TaskAttachmentReadContext {
  readonly task: {
    readonly sourceId: string;
    readonly connectorType: string;
    readonly connectorInstanceId: string;
  } | null;
  readonly attachment: {
    readonly name: string;
    readonly contentType: string;
    readonly contentBase64: string | null;
    readonly sourceAttachmentId: string | null;
  } | null;
}

export interface TaskDocumentPreviewContext {
  readonly task: {
    readonly connectorType: string;
    readonly connectorInstanceId: string;
    readonly metadata: Record<string, unknown>;
  } | null;
  /**
   * Present only when the task's connector is an enabled, non-deleted
   * document-intelligence connector with the exact stored instance id.
   */
  readonly connector: {
    readonly credentials: Record<string, unknown>;
    readonly settings: Record<string, unknown>;
  } | null;
}

export interface TaskLinkedSourceRow {
  readonly id: string;
  readonly taskId: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly sourceId: string;
  readonly title: string;
  readonly linkedAt: string;
  readonly matchConfidence: number | null;
  readonly metadata: Record<string, unknown>;
}

export interface TaskRelationshipCandidateRow {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly connectorType: string;
  readonly sourceListName: string | null;
  readonly projectIds: string[];
  readonly projectNames: string[];
}

export interface TaskDuplicateDetectionRow {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly sourceId: string;
  readonly connectorType: string;
  readonly createdAt: string;
}

export type TaskGroupMode =
  | 'status'
  | 'priority'
  | 'planningHorizon'
  | 'source'
  | 'list'
  | 'effort'
  | 'dueDate'
  | 'tag'
  | 'project';

export const TASK_QUICK_SORT_QUEUE_MODES = [
  'no_priority',
  'quadrant',
  'no_effort',
  'no_tags',
  'no_planning_horizon',
  'no_project',
] as const;

export type TaskQuickSortQueueMode = typeof TASK_QUICK_SORT_QUEUE_MODES[number];

export function parseTaskQuickSortQueueMode(value: string): TaskQuickSortQueueMode {
  switch (value) {
    case 'no_priority':
    case 'quadrant':
    case 'no_effort':
    case 'no_tags':
    case 'no_planning_horizon':
    case 'no_project':
      return value;
    default:
      throw new Error(`Invalid persisted Quick Sort mode: ${value}`);
  }
}

export type TaskQuickSortOrder = 'smart' | 'priority' | 'oldest' | 'newest' | 'random';

export interface TaskQuickSortScope {
  readonly now: string;
  readonly skipCutoff: string;
  readonly sourceTypes: readonly string[];
  readonly sourceListId: string | null;
  readonly sourceListName: string | null;
  readonly connectorInstanceId: string | null;
}

export interface TaskQuickSortSourceRow {
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly sourceListId: string | null;
  readonly sourceListName: string | null;
  readonly count: number;
}

export interface TaskQuickSortSourceListDefinition {
  readonly connectorInstanceId: string;
  readonly sourceId: string;
  readonly name: string;
  readonly userDisplayName: string | null;
  readonly type: string;
  readonly icon: string | null;
  readonly iconColor: string | null;
  readonly hidden: boolean;
}

export interface TaskQuickSortCounts {
  readonly no_priority: number;
  readonly quadrant: number;
  readonly no_effort: number;
  readonly no_tags: number;
  readonly no_planning_horizon: number;
  readonly no_project: number;
}

export interface TaskQuickSortQueueRow {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly priority: string;
  readonly effort: number | null;
  readonly status: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly sourceId: string;
  readonly sourceListId: string | null;
  readonly sourceListName: string | null;
  readonly dueDate: string | null;
  readonly planningHorizon: string | null;
  readonly createdAt: string;
  readonly localDisposition: LocalDisposition;
  readonly tags: Array<{
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly color: string | null;
  }>;
  readonly projects: Array<{
    readonly id: string;
    readonly name: string;
    readonly color: string;
  }>;
  readonly phases: Array<{
    readonly id: string;
    readonly name: string;
    readonly projectId: string | null;
  }>;
}

export interface TaskQuickSortSuggestionTask {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly priority: TaskPriority;
  readonly dueDate: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly sourceListId: string | null;
  readonly sourceListName: string | null;
  readonly assignee: string | null;
  readonly snoozedUntil: string | null;
  readonly effort: number | null;
}

export interface TaskQuickSortSuggestionInputs {
  readonly tasks: TaskQuickSortSuggestionTask[];
  readonly sourceRankings: Array<{
    readonly id: string;
    readonly connectorType: string;
    readonly name: string;
    readonly rank: number;
    readonly updatedAt: string;
  }>;
  readonly tags: Array<{
    readonly id: string;
    readonly name: string;
  }>;
  readonly taskTags: Array<{
    readonly taskId: string;
    readonly tagId: string;
    readonly title: string;
    readonly connectorInstanceId: string;
    readonly sourceListId: string | null;
    readonly updatedAt: string;
  }>;
  readonly projectAffinities: Array<{
    readonly taskId: string;
    readonly connectorInstanceId: string;
    readonly sourceListId: string | null;
    readonly projectId: string | null;
    readonly projectName: string | null;
    readonly projectColor: string | null;
  }>;
}

export type TaskQuickSortAction = 'applied' | 'suggestion_accepted' | 'skipped';
export type TaskQuickSortOperationState = 'applying' | 'applied' | 'undoing' | 'undone';

export function parseTaskQuickSortAction(value: string): TaskQuickSortAction {
  if (value === 'applied' || value === 'suggestion_accepted' || value === 'skipped') {
    return value;
  }
  throw new Error(`Invalid persisted Quick Sort action: ${value}`);
}

export function parseTaskQuickSortOperationState(value: string): TaskQuickSortOperationState {
  if (value === 'applying' || value === 'applied' || value === 'undoing' || value === 'undone') {
    return value;
  }
  throw new Error(`Invalid persisted Quick Sort operation state: ${value}`);
}

export interface TaskQuickSortOperation {
  readonly id: string;
  readonly taskId: string;
  readonly mode: TaskQuickSortQueueMode;
  readonly action: TaskQuickSortAction;
  readonly label: string;
  readonly contextKey: string;
  readonly queueIndex: number;
  readonly beforeSnapshot: QuickSortBeforeSnapshot;
  readonly afterSnapshot: QuickSortTaskSnapshot;
  readonly state: TaskQuickSortOperationState;
  readonly aiAccepted: boolean;
  readonly createdAt: string;
  readonly undoneAt: string | null;
}

export interface TaskQuickSortOperationReservation {
  readonly id: string;
  readonly taskId: string;
  readonly mode: TaskQuickSortQueueMode;
  readonly action: TaskQuickSortAction;
  readonly label: string;
  readonly contextKey: string;
  readonly queueIndex: number;
  readonly beforeSnapshot: QuickSortBeforeSnapshot;
  readonly afterSnapshot: QuickSortTaskSnapshot;
  readonly aiAccepted: boolean;
  readonly createdAt: string;
}

export type TaskQuickSortReservationOutcome =
  | { readonly kind: 'reserved'; readonly operation: TaskQuickSortOperation }
  | { readonly kind: 'existing'; readonly operation: TaskQuickSortOperation };

export interface TaskQuickSortLogEntry {
  readonly id: string;
  readonly taskId: string;
  readonly operationId: string | null;
  readonly mode: TaskQuickSortQueueMode;
  readonly action: TaskQuickSortAction;
  readonly triagedAt: string;
}

export interface TaskQuickSortPersistenceRepository {
  captureTask(taskId: string): Promise<QuickSortTaskSnapshot | null>;
  getOperation(id: string): Promise<TaskQuickSortOperation | null>;
  reserveOperation(
    input: TaskQuickSortOperationReservation,
  ): Promise<TaskQuickSortReservationOutcome>;
  rebaseApplyingOperation(
    id: string,
    beforeSnapshot: QuickSortBeforeSnapshot,
  ): Promise<boolean>;
  discardApplyingOperation(id: string): Promise<boolean>;
  finalizeOperation(
    id: string,
    afterSnapshot: QuickSortTaskSnapshot,
    logs: readonly TaskQuickSortLogEntry[],
  ): Promise<TaskQuickSortOperation | null>;
  claimUndo(id: string): Promise<boolean>;
  releaseUndo(id: string): Promise<boolean>;
  finalizeUndo(id: string, undoneAt: string): Promise<boolean>;
  countActivityByModeSince(
    since: string,
  ): Promise<Array<{ readonly mode: TaskQuickSortQueueMode; readonly count: number }>>;
  listActivityTimestampsSince(since: string): Promise<string[]>;
  recordActivity(entry: TaskQuickSortLogEntry): Promise<void>;
}

/* ------------------------------------------------------------------ *
 * Task collection/detail and route write operations (L07)
 * ------------------------------------------------------------------ */

/** Portable representation of every durable task column used by the two routes. */
export interface TaskCoreTaskRow {
  readonly id: string;
  readonly sourceId: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly title: string;
  readonly description: string | null;
  readonly status: string;
  readonly localDisposition: LocalDisposition;
  readonly priority: string;
  readonly planningHorizon: 'next' | 'soon' | 'later' | 'someday' | null;
  readonly dueDate: string | null;
  readonly pushCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly completedAt: string | null;
  readonly recurrenceGeneratedFromTaskId: string | null;
  readonly parentId: string | null;
  readonly siblingOrder?: number | null;
  readonly subtaskOrderRevision?: number;
  readonly depth: number;
  readonly isChecklistItem: boolean;
  readonly sourceListId: string | null;
  readonly sourceListName: string | null;
  readonly assignee: string | null;
  readonly microStatus: string | null;
  readonly statusReason: string | null;
  readonly metadata: TaskMetadata;
  readonly syncStatus: string;
  readonly lastSyncedAt: string;
  readonly pushRetryCount: number;
  readonly kanbanColumn: string | null;
  readonly kanbanOrder: number | null;
  readonly snoozedUntil: string | null;
  readonly reminderAt: string | null;
  readonly reminderRelative: string | null;
  readonly reminderDueTime: string | null;
  readonly reminderNagInterval?: number | null;
  readonly reminderNagStopAt?: string | null;
  readonly reminderNagSeriesId?: string | null;
  readonly reminderNagSequence?: number;
  readonly effort: number | null;
  readonly isBulkImport: boolean;
}

export interface TaskCollectionTag {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly type: string;
  readonly source: string | null;
  readonly color: string | null;
  readonly confirmed: boolean;
  readonly unifiedInto: string | null;
}

export interface TaskCollectionProjectPhaseMembership {
  readonly projectId: string;
  readonly projectName: string;
  readonly phaseId: string | null;
  readonly phaseName: string | null;
}

export interface TaskCollectionRow extends TaskCoreTaskRow {
  readonly parentTitle: string | null;
  readonly authoritativeSourceListName: string | null;
  readonly estimatedDuration: number | null;
  readonly subtaskTotal: number;
  readonly subtaskDone: number;
  readonly projectIds: string[];
  readonly projectPhaseMemberships: TaskCollectionProjectPhaseMembership[];
  readonly linkedSourceCount: number;
  readonly tags: TaskCollectionTag[];
}

export interface TaskCollectionConnectorContext {
  readonly id: string;
  readonly type: string;
  readonly enabled: boolean;
  readonly deletedAt: string | null;
  readonly capabilities: Record<string, unknown>;
  readonly settings: Record<string, unknown>;
}

export interface TaskSmartScoreInputs {
  readonly rows: TaskCollectionRow[];
  readonly sourceRankings: Array<{
    readonly id: string;
    readonly connectorType: string;
    readonly name: string;
    readonly rank: number;
    readonly updatedAt: string;
  }>;
  readonly momentumSignals: SmartScoreTaskMomentumRow[];
}

export interface TaskCollectionResult {
  readonly rows: TaskCollectionRow[];
  readonly total: number;
  readonly stats: TaskStatsResult;
  readonly sourceCounts: TaskSourceCounts;
  readonly facetCounts: TaskFacetCounts;
  readonly availableTags: AvailableTaskTag[];
  readonly connectorContexts: TaskCollectionConnectorContext[];
  /**
   * Present when score inputs are requested. Rows cover the complete filtered
   * scope so callers can rank and paginate after domain scoring.
   */
  readonly smartScore: TaskSmartScoreInputs | null;
}

export interface TaskCollectionReadRepository {
  readTaskCollection(input: {
    readonly spec: TaskFilterSpec;
    readonly page: TaskListPage;
    readonly includeTags: boolean;
    readonly includeScoreInputs: boolean;
    readonly countsOnly: boolean;
  }): Promise<TaskCollectionResult>;
}

export interface TaskDetailSubtask {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly sourceId: string;
  readonly connectorType: string;
  readonly effort: number | null;
  readonly siblingOrder?: number | null;
}

export interface TaskDetailResult {
  readonly task: TaskCoreTaskRow;
  readonly tagIds: string[];
  readonly tags: Array<Pick<TaskCollectionTag, 'id' | 'name' | 'slug' | 'color'>>;
  readonly projectIds: string[];
  readonly subtasks: TaskDetailSubtask[];
  readonly subtaskOrderRevision: number;
  readonly schedule: Pick<
    TaskScheduleRow,
    'estimatedDuration' | 'recurrence' | 'recurrenceMode'
  > | null;
  readonly isInMyDay: boolean;
}

export interface TaskDetailReadRepository {
  getTaskDetail(taskId: string, myDayDate: string): Promise<TaskDetailResult | null>;
}

export interface TaskCoreEvent {
  readonly stableKey: string;
  readonly type: 'task.created' | 'task.updated' | 'task.completed';
  readonly timestamp: string;
  readonly payload: Record<string, unknown>;
}

export interface TaskCreateInput {
  readonly task: TaskCoreTaskRow;
  readonly tagIds: readonly string[];
  readonly tagSlugs: readonly string[];
  readonly tagCreationMode: 'freeform' | 'predefined';
  readonly projectIds: readonly string[];
  readonly schedule: TaskScheduleRow | null;
  readonly triageItemId: string | null;
  readonly triageClaimId: string | null;
  readonly requireConnectorEnabled: boolean;
  readonly requireSelectedSourceList: boolean;
  readonly event: TaskCoreEvent;
}

export type TaskCreateTargetOutcome =
  | {
      readonly kind: 'resolved';
      readonly connectorInstanceId: string;
      readonly capabilities: Record<string, unknown>;
      readonly settings: Record<string, unknown>;
    }
  | { readonly kind: 'connector-not-found' }
  | { readonly kind: 'connector-disabled' }
  | { readonly kind: 'connector-mismatch' }
  | { readonly kind: 'connector-ambiguous' }
  | { readonly kind: 'source-list-not-found' }
  | { readonly kind: 'source-list-ambiguous' }
  | { readonly kind: 'source-list-not-selected' };

export type TaskCreateOutcome =
  | {
      readonly kind: 'committed';
      readonly task: TaskCoreTaskRow;
      readonly sourceTagNames: string[];
    }
  | { readonly kind: 'triage-not-found' }
  | { readonly kind: 'triage-pending' }
  | { readonly kind: 'triage-replay'; readonly taskId: string | null }
  | { readonly kind: 'connector-not-found' }
  | { readonly kind: 'connector-disabled' }
  | { readonly kind: 'connector-mismatch' }
  | { readonly kind: 'source-list-not-found' }
  | { readonly kind: 'source-list-ambiguous' }
  | { readonly kind: 'source-list-not-selected' }
  | { readonly kind: 'project-not-found'; readonly projectId: string }
  | { readonly kind: 'tag-not-found'; readonly tagId: string };

export interface TaskCreateRepository {
  resolveTaskCreateTarget(input: {
    readonly connectorType: string;
    readonly requestedConnectorInstanceId: string | null;
    readonly sourceListId: string | null;
  }): Promise<TaskCreateTargetOutcome>;
  createTask(input: TaskCreateInput): Promise<TaskCreateOutcome>;
}

export interface TaskFieldStateMutation {
  readonly fieldName: string;
  readonly sourceValue: string;
  readonly locallyOverridden: boolean;
  readonly sourceObservedAt: string | null;
  readonly localEditedAt: string | null;
  readonly updatedAt: string;
}

export interface TaskPriorityLogMutation {
  readonly id: string;
  readonly previousPriority: string;
  readonly newPriority: string;
  readonly writeBackTriggered: boolean;
  readonly note: string | null;
}

export interface TaskPlanningHistoryMutation {
  readonly previousValue: string | null;
  readonly newValue: string | null;
}

export interface TaskSchedulePatch {
  readonly scheduledDate: string;
  readonly estimatedDuration?: number | null;
  readonly recurrence?: string | null;
  readonly recurrenceMode?: 'schedule' | 'completion';
}

export interface TaskCoreTaskPatch {
  readonly sourceId?: string;
  readonly sourceListId?: string | null;
  readonly title?: string;
  readonly description?: string | null;
  readonly status?: string;
  readonly localDisposition?: LocalDisposition;
  readonly priority?: string;
  readonly planningHorizon?: 'next' | 'soon' | 'later' | 'someday' | null;
  readonly dueDate?: string | null;
  readonly completedAt?: string | null;
  readonly kanbanColumn?: string | null;
  readonly kanbanOrder?: number | null;
  readonly microStatus?: string | null;
  readonly statusReason?: string | null;
  readonly snoozedUntil?: string | null;
  readonly reminderAt?: string | null;
  readonly reminderRelative?: string | null;
  readonly reminderDueTime?: string | null;
  readonly reminderNagInterval?: number | null;
  readonly reminderNagStopAt?: string | null;
  readonly reminderNagSeriesId?: string | null;
  readonly reminderNagSequence?: number;
  readonly effort?: number | null;
  readonly metadata?: Record<string, unknown>;
  readonly syncStatus?: string;
  readonly pushRetryCount?: number;
}

export interface TaskRecurrenceSuccessorMutation {
  readonly id: string;
  readonly dueDate: string;
  readonly scheduledDate: string;
  readonly scheduledTime: string | null;
  readonly reminderAt: string | null;
  readonly reminderNagInterval: number | null;
  readonly reminderNagStopAt: string | null;
  readonly reminderNagSeriesId: string | null;
  readonly metadata: Record<string, unknown>;
  readonly rule: unknown;
  readonly occurrence: RecurrenceOccurrenceDescriptor;
}

export interface TaskOccurrenceMaterializationInput {
  readonly task: TaskCoreTaskRow;
  readonly tagIds: readonly string[];
  readonly projectIds: readonly string[];
  readonly schedule: TaskScheduleRow | null;
  readonly event: TaskCoreEvent;
  readonly rule: unknown;
  readonly occurrence: RecurrenceOccurrenceDescriptor;
  readonly generatedFromTaskId?: string | null;
}

export interface TaskOccurrenceMaterializationOutcome {
  readonly kind: 'created' | 'existing';
  readonly occurrenceId: string;
  readonly taskId: string;
}

export type RecurrenceBackfillDecision =
  | 'materialized'
  | 'preserved'
  | 'collapsed'
  | 'superseded'
  | 'connector-owned-missing';

export type RecurrenceBackfillTouchReason =
  | 'attachment'
  | 'description'
  | 'field-edit'
  | 'history'
  | 'planning-membership'
  | 'time-activity';

export interface RecurrenceBackfillExistingOccurrence {
  readonly taskId: string | null;
  readonly status: string | null;
  readonly deletedAt: string | null;
  readonly touchReasons: readonly RecurrenceBackfillTouchReason[];
}

interface RecurrenceBackfillPolicyOccurrence {
  readonly occurrenceId: string;
  readonly occurrence: ProjectedRecurrenceOccurrence;
  readonly sourceOwner: 'mission-control' | 'connector';
  readonly existing: RecurrenceBackfillExistingOccurrence | null;
}

interface PlannedRecurrenceBackfillDecision {
  readonly occurrenceId: string;
  readonly decision: RecurrenceBackfillDecision;
  readonly reason: string;
  readonly taskId: string | null;
  readonly supersededByOccurrenceId: string | null;
}

export type RecurrenceBackfillAsOf =
  | { readonly kind: 'local-date'; readonly value: string }
  | { readonly kind: 'instant'; readonly value: string };

const RECURRENCE_BACKFILL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const RECURRENCE_BACKFILL_INSTANT_PATTERN = /(?:Z|[+-]\d{2}:\d{2})$/;

function recurrenceBackfillCalendarDateValue(value: string): number | null {
  if (!RECURRENCE_BACKFILL_DATE_PATTERN.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = Date.UTC(year, month - 1, day);
  const date = new Date(parsed);
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day
    ? parsed
    : null;
}

function recurrenceBackfillInstantValue(value: string): number | null {
  if (!RECURRENCE_BACKFILL_INSTANT_PATTERN.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function normalizeRecurrenceBackfillInstant(value: string): string | null {
  const parsed = recurrenceBackfillInstantValue(value);
  return parsed === null ? null : new Date(parsed).toISOString();
}

function recurrenceBackfillOccurrenceValue(
  occurrence: ProjectedRecurrenceOccurrence,
  kind: RecurrenceBackfillAsOf['kind'],
): number {
  if (kind === 'local-date') return recurrenceBackfillCalendarDateValue(occurrence.localDate)!;
  return recurrenceBackfillInstantValue(occurrence.instant!)!;
}

export function validateRecurrenceBackfillAsOf(
  range: RecurrenceProjectionRange,
  asOf: RecurrenceBackfillAsOf,
): readonly string[] {
  if (range.kind !== asOf.kind) return ['asOf.kind must match range.kind'];
  const valid = asOf.kind === 'local-date'
    ? recurrenceBackfillCalendarDateValue(asOf.value) !== null
    : recurrenceBackfillInstantValue(asOf.value) !== null;
  return valid
    ? []
    : [asOf.kind === 'local-date'
        ? 'asOf.value must be a calendar date'
        : 'asOf.value must include a UTC offset or Z suffix'];
}

export function planRecurrenceBackfill(input: {
  readonly range: RecurrenceProjectionRange;
  readonly asOf: RecurrenceBackfillAsOf;
  readonly occurrences: readonly RecurrenceBackfillPolicyOccurrence[];
}): readonly PlannedRecurrenceBackfillDecision[] {
  const issues = validateRecurrenceBackfillAsOf(input.range, input.asOf);
  if (issues.length > 0) throw new Error(issues[0]);

  const asOfValue = input.asOf.kind === 'local-date'
    ? recurrenceBackfillCalendarDateValue(input.asOf.value)!
    : recurrenceBackfillInstantValue(input.asOf.value)!;
  const missed = input.occurrences.filter(({ occurrence, existing }) => (
    recurrenceBackfillOccurrenceValue(occurrence, input.asOf.kind) < asOfValue
    && (
      existing === null
      || (
        existing.deletedAt === null
        && (existing.status === 'todo' || existing.status === 'in_progress')
      )
    )
  ));
  const exactCurrent = input.occurrences.find(({ occurrence, existing }) => (
    recurrenceBackfillOccurrenceValue(occurrence, input.asOf.kind) === asOfValue
    && (
      existing === null
      || (
        existing.deletedAt === null
        && (existing.status === 'todo' || existing.status === 'in_progress')
      )
    )
  ));
  const currentActionable = exactCurrent?.occurrenceId ?? missed.at(-1)?.occurrenceId ?? null;

  return input.occurrences.map((candidate): PlannedRecurrenceBackfillDecision => {
    const { existing, occurrenceId, sourceOwner } = candidate;
    const isMissed = recurrenceBackfillOccurrenceValue(
      candidate.occurrence,
      input.asOf.kind,
    ) < asOfValue;
    if (existing) {
      if (sourceOwner === 'connector') {
        return {
          occurrenceId,
          decision: 'preserved',
          reason: 'connector-owned-existing',
          taskId: existing.taskId,
          supersededByOccurrenceId: null,
        };
      }
      if (existing.taskId === null || existing.deletedAt !== null) {
        return {
          occurrenceId,
          decision: 'preserved',
          reason: 'durable-occurrence-claim',
          taskId: existing.taskId,
          supersededByOccurrenceId: null,
        };
      }
      if (existing.status !== 'todo') {
        return {
          occurrenceId,
          decision: 'preserved',
          reason: `protected-status:${existing.status}`,
          taskId: existing.taskId,
          supersededByOccurrenceId: null,
        };
      }
      if (existing.touchReasons.length > 0) {
        return {
          occurrenceId,
          decision: 'preserved',
          reason: `touched:${[...existing.touchReasons].sort().join(',')}`,
          taskId: existing.taskId,
          supersededByOccurrenceId: null,
        };
      }
      if (isMissed && occurrenceId !== currentActionable) {
        return {
          occurrenceId,
          decision: 'superseded',
          reason: 'untouched-missed-pileup',
          taskId: existing.taskId,
          supersededByOccurrenceId: currentActionable,
        };
      }
      return {
        occurrenceId,
        decision: 'preserved',
        reason: occurrenceId === currentActionable ? 'current-actionable' : 'existing-future',
        taskId: existing.taskId,
        supersededByOccurrenceId: null,
      };
    }
    if (sourceOwner === 'connector') {
      return {
        occurrenceId,
        decision: 'connector-owned-missing',
        reason: 'provider-occurrence-ownership',
        taskId: null,
        supersededByOccurrenceId: null,
      };
    }
    if (isMissed && occurrenceId !== currentActionable) {
      return {
        occurrenceId,
        decision: 'collapsed',
        reason: 'untouched-missed-pileup',
        taskId: null,
        supersededByOccurrenceId: currentActionable,
      };
    }
    return {
      occurrenceId,
      decision: 'materialized',
      reason: occurrenceId === currentActionable ? 'current-actionable' : 'scheduled-in-range',
      taskId: null,
      supersededByOccurrenceId: null,
    };
  });
}

export interface TaskRecurrenceBackfillInput {
  readonly rule: unknown;
  readonly range: RecurrenceProjectionRange;
  readonly asOf: RecurrenceBackfillAsOf;
  readonly completionAnchors?: readonly RecurrenceCompletionAnchor[];
  readonly limits?: RecurrenceProjectionInput['limits'];
  readonly decidedAt: string;
  readonly materializationFor: (
    occurrence: ProjectedRecurrenceOccurrence,
  ) => Omit<TaskOccurrenceMaterializationInput, 'rule' | 'occurrence'>;
}

export interface TaskRecurrenceBackfillDecision {
  readonly occurrenceId: string;
  readonly decision: RecurrenceBackfillDecision;
  readonly reason: string;
  readonly taskId: string | null;
  readonly supersededByOccurrenceId: string | null;
  readonly decidedAt: string;
}

export type TaskRecurrenceBackfillOutcome =
  | {
      readonly status: 'success';
      readonly iterations: number;
      readonly decisions: readonly TaskRecurrenceBackfillDecision[];
    }
  | {
      readonly status: 'invalid';
      readonly issues: readonly string[];
    }
  | {
      readonly status: 'unsupported';
      readonly reasons: readonly string[];
    }
  | {
      readonly status: 'bounds-exceeded';
      readonly bound: 'range' | 'iterations' | 'occurrences' | 'completion-anchors';
      readonly maximum: number;
    };

export interface TaskOccurrenceMaterializationRepository {
  materializeOccurrence(
    input: TaskOccurrenceMaterializationInput,
  ): Promise<TaskOccurrenceMaterializationOutcome>;
  backfillRange(input: TaskRecurrenceBackfillInput): Promise<TaskRecurrenceBackfillOutcome>;
}

export interface TaskWriteContext {
  readonly task: TaskCoreTaskRow;
  readonly schedule: TaskScheduleRow | null;
  readonly tagIds: string[];
  readonly tagNamesById: Record<string, string>;
  readonly fieldStates: TaskFieldStateMutation[];
  readonly wasAutoCompletedByReconciliation: boolean;
}

export interface TaskMutationRequest {
  readonly taskId: string;
  readonly expectedUpdatedAt: string;
  readonly expectedStatusForTerminalTransition: string | null;
  readonly now: string;
  readonly sourceRecurrenceFence?: import('@/lib/recurrence/source-write-operation').SourceRecurrenceFence;
  readonly patch: TaskCoreTaskPatch;
  readonly schedulePatch?: TaskSchedulePatch;
  readonly replaceTagIds?: readonly string[];
  readonly fieldStates?: readonly TaskFieldStateMutation[];
  readonly priorityLog?: TaskPriorityLogMutation;
  readonly planningHistory?: TaskPlanningHistoryMutation;
  readonly suppressAutoCompletionAfterReopen?: boolean;
  readonly supersedePendingReconciliation?: boolean;
  readonly recurrenceSuccessor?: TaskRecurrenceSuccessorMutation;
  readonly events?: readonly TaskCoreEvent[];
}

export type TaskMutationOutcome =
  | { readonly kind: 'not-found' }
  | { readonly kind: 'revision-conflict'; readonly currentUpdatedAt: string }
  | {
      readonly kind: 'committed';
      readonly task: TaskCoreTaskRow;
      readonly recurrenceNextTaskId: string | null;
    };

export interface TaskMutationRepository {
  getTaskWriteContext(
    taskId: string,
    requestedTagIds?: readonly string[],
  ): Promise<TaskWriteContext | null>;
  mutateTask(request: TaskMutationRequest): Promise<TaskMutationOutcome>;
}

export type TaskTimeActivityMode = 'focus' | 'deadline';
export type TaskTimeActivityState = 'running' | 'paused' | 'completed' | 'cancelled';
export type TaskTimeActivityAction = 'pause' | 'resume' | 'complete' | 'cancel';
export interface TaskTimeActivity {
  readonly id: string; readonly taskId: string;
  readonly mode: TaskTimeActivityMode; readonly state: TaskTimeActivityState;
  readonly targetSeconds: number; readonly elapsedSeconds: number;
  readonly activeStartedAt: string | null;
  readonly startedAt: string; readonly updatedAt: string; readonly version: number;
}
export type TaskTimeActivityMutationOutcome =
  | { readonly kind: 'committed' | 'replayed'; readonly activity: TaskTimeActivity }
  | { readonly kind: 'task-not-found' | 'activity-not-found' }
  | {
      readonly kind: 'conflict';
      readonly reason: 'active-timer' | 'command' | 'state' | 'version';
      readonly activeTaskId?: string;
    };
export interface TaskTimeActivityStartInput {
  readonly taskId: string; readonly commandId: string; readonly serverNow: string;
  readonly mode: TaskTimeActivityMode; readonly targetSeconds: number;
}
export interface TaskTimeActivityTransitionInput {
  readonly taskId: string; readonly activityId: string; readonly commandId: string;
  readonly action: TaskTimeActivityAction; readonly expectedVersion: number; readonly serverNow: string;
}
export interface TaskTimeActivityRepository {
  getTaskActivity(taskId: string, serverNow: string):
    Promise<{ readonly taskExists: boolean; readonly activity: TaskTimeActivity | null }>;
  start(input: TaskTimeActivityStartInput): Promise<TaskTimeActivityMutationOutcome>;
  transition(input: TaskTimeActivityTransitionInput): Promise<TaskTimeActivityMutationOutcome>;
  hasDurableTimeActivity(taskId: string): Promise<boolean>;
}
export function elapsedTaskTimeAt(
  activity: Pick<TaskTimeActivity, 'activeStartedAt' | 'elapsedSeconds' | 'state' | 'targetSeconds'>,
  serverNow: string,
): number {
  if (activity.state !== 'running' || !activity.activeStartedAt) return activity.elapsedSeconds;
  const activeSeconds = Math.max(0,
    Math.floor((Date.parse(serverNow) - Date.parse(activity.activeStartedAt)) / 1000));
  return Math.min(activity.targetSeconds, activity.elapsedSeconds + activeSeconds);
}
export type TaskRemovalMode =
  | 'mirror-dismiss'
  | 'ingested-cancel'
  | 'local-delete'
  | 'remote-cancel-intent';

export interface TaskRemovalContext {
  readonly task: TaskCoreTaskRow;
}

export type TaskRemovalOutcome =
  | { readonly kind: 'not-found' }
  | { readonly kind: 'revision-conflict'; readonly currentUpdatedAt: string }
  | {
      readonly kind: 'committed';
      readonly action: 'dismissed' | 'cancelled' | 'deleted' | 'pending-remote';
      readonly taskVersion: string | null;
    };

export type TaskRestoreOutcome =
  | { readonly kind: 'not-found' }
  | { readonly kind: 'not-deleted' }
  | {
      readonly kind: 'restored';
      readonly task: {
        readonly id: string;
        readonly title: string;
        readonly description: string | null;
        readonly sourceListName: string | null;
        readonly connectorType: string;
        readonly status: string;
      };
    };

export interface TaskRemovalRepository {
  getTaskRemovalContext(taskId: string): Promise<TaskRemovalContext | null>;
  applyTaskRemoval(input: {
    readonly taskId: string;
    readonly expectedUpdatedAt: string;
    readonly mode: TaskRemovalMode;
    readonly now: string;
    readonly events?: readonly TaskCoreEvent[];
  }): Promise<TaskRemovalOutcome>;
  /**
   * Called only after external I/O has completed. Both the push lease and the
   * optimistic task version must still match before the local graph is removed.
   */
  finalizeRemoteTaskRemoval(input: {
    readonly taskId: string;
    readonly leaseToken: string;
    readonly expectedUpdatedAt: string;
  }): Promise<TaskRemovalOutcome>;
  restoreTask(taskId: string, now: string): Promise<TaskRestoreOutcome>;
  purgeDeletedBefore(cutoff: string): Promise<readonly string[]>;
}

/**
 * Narrow read surface for the nine L05 task-read endpoints. Inputs and results
 * are plain domain data; SQL expressions and backend handles never cross it.
 */
export interface TaskReadRepository {
  getAttachmentReadContext(
    taskId: string,
    attachmentId: string,
  ): Promise<TaskAttachmentReadContext>;
  getDocumentPreviewContext(taskId: string): Promise<TaskDocumentPreviewContext>;
  listLinkedSources(taskId: string): Promise<TaskLinkedSourceRow[]>;
  searchRelationshipCandidates(input: {
    readonly taskId: string;
    readonly query: string;
    readonly limit: number;
  }): Promise<TaskRelationshipCandidateRow[] | null>;
  listDuplicateDetectionTasks(input: {
    readonly includeClosedTasks: boolean;
  }): Promise<TaskDuplicateDetectionRow[]>;
  listDistinctTaskAssignees(): Promise<string[]>;
  getGroupCounts(input: {
    readonly spec: TaskFilterSpec;
    readonly groupBy: TaskGroupMode;
  }): Promise<Record<string, number>>;
  listQuickSortSources(input: {
    readonly now: string;
    readonly skipCutoff: string;
  }): Promise<{
    readonly rows: TaskQuickSortSourceRow[];
    readonly definitions: TaskQuickSortSourceListDefinition[];
  }>;
  getQuickSortCounts(input: TaskQuickSortScope): Promise<TaskQuickSortCounts>;
  listQuickSortTasks(
    input: TaskQuickSortScope & {
      readonly mode: TaskQuickSortQueueMode;
      readonly order: TaskQuickSortOrder;
      readonly limit: number;
    },
  ): Promise<TaskQuickSortQueueRow[]>;
  getQuickSortSuggestionInputs(
    taskIds: readonly string[],
  ): Promise<TaskQuickSortSuggestionInputs>;
}

/* ------------------------------------------------------------------ *
 * Repositories
 * ------------------------------------------------------------------ */

/**
 * Reads the stored inputs the canonical filter needs before it can be
 * compiled: My Day membership, the identity-aware "assigned to me" evidence,
 * and the user's configured inbox lists.
 */
export interface TaskFilterInputRepository {
  listMyDayTaskIds(date: string): Promise<string[]>;
  /**
   * Authenticated GitHub usernames across every enabled, non-deleted
   * `github-issues` connector. Empty when no GitHub identity is known.
   */
  listAssignedGitHubUsernames(): Promise<string[]>;
  listInboxListEntries(): Promise<InboxListEntry[]>;
}

/**
 * Backend-neutral execution of the canonical filter. Both adapters must
 * agree on result *and* ordering for identical inputs; the shared contract
 * suite in `tests/contracts/task-core.contract.ts` proves it.
 */
export interface TaskQueryRepository {
  countTasks(spec: TaskFilterSpec, scope?: TaskQueryScope): Promise<number>;
  listTaskIds(spec: TaskFilterSpec, page: TaskListPage): Promise<string[]>;
  getStats(spec: TaskFilterSpec): Promise<TaskStatsResult>;
  getSourceCounts(spec: TaskFilterSpec): Promise<TaskSourceCounts>;
  getFacetCounts(spec: TaskFilterSpec): Promise<TaskFacetCounts>;
  getAvailableTags(spec: TaskFilterSpec): Promise<AvailableTaskTag[]>;
}

/** The four identity columns every task edit/mutation policy decision needs. */
export interface TaskSourceIdentityRow {
  readonly id: string;
  readonly sourceId: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
}

export interface TaskDependencyEndpoints {
  readonly taskId: string;
  readonly dependsOnTaskId: string;
}

export interface TaskPolicyIdentityRepository {
  /**
   * Returns one row per *existing* task id, in no guaranteed order. Unknown
   * ids are silently absent rather than an error: policy resolution treats a
   * missing task as "no policy", which callers already handle.
   */
  listTaskSourceIdentities(
    taskIds: readonly string[],
  ): Promise<TaskSourceIdentityRow[]>;
  getTaskSourceIdentity(taskId: string): Promise<TaskSourceIdentityRow | null>;
  getDependencyEndpoints(dependencyId: string): Promise<TaskDependencyEndpoints | null>;
}

export interface LocalTaskDeletionRequest {
  readonly taskId: string;
  /**
   * `true` deletes the whole descendant subtree. `false` detaches direct
   * children (re-basing their `depth`) and deletes only the root.
   */
  readonly recursive: boolean;
}

export interface RetentionTaskIdentity {
  readonly connectorId: string;
  readonly taskId?: string;
  readonly taskSourceId: string;
}

/**
 * The retention-resolution view of a task. Deliberately narrower than
 * `TaskItem`: retention only needs identity plus the columns its callers
 * log or compare.
 */
export interface RetentionTaskRow {
  readonly id: string;
  readonly sourceId: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly title: string;
  readonly status: string;
  readonly updatedAt: string;
  readonly metadata: Record<string, unknown>;
}

export interface LocalTaskLifecycleRepository {
  /** Atomically removes a task (and, when recursive, its subtree). */
  deleteTaskLocally(request: LocalTaskDeletionRequest): Promise<void>;
  /**
   * Atomically rewrites a task subtree to be Mission-Control-owned,
   * recording the retention resolution in each task's metadata.
   */
  convertTaskTreeToLocal(
    taskId: string,
    resolution: 'keep_local' | 'archive_local',
    now: string,
  ): Promise<void>;
  findTaskByRetentionIdentity(
    identity: RetentionTaskIdentity,
  ): Promise<RetentionTaskRow | null>;
}

export type ScoutHardDeleteOutcome =
  | { readonly kind: 'deleted'; readonly taskId: string; readonly sourceId: string; readonly deletedTaskIds: string[] }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'not-scout' };

export interface ScoutTaskHardDeleteRepository {
  /**
   * Deletes a Scout task graph and writes its ingest-suppression tombstones
   * in one transaction. Either both land or neither does — a partially
   * applied hard delete would silently re-ingest the task on the next sync.
   */
  hardDeleteScoutTask(taskId: string): Promise<ScoutHardDeleteOutcome>;
}

/** Optimistic-concurrency evidence captured before a move is attempted. */
export interface TaskMoveAttachmentSnapshot {
  readonly id: string;
  readonly size: number;
  readonly sourceAttachmentId: string | null;
}

export interface TaskAttachmentRow {
  readonly id: string;
  readonly taskId: string;
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
  readonly contentBase64: string | null;
  readonly sourceAttachmentId: string | null;
  readonly createdAt: string;
}

export interface PendingSyncTaskMoveRequest {
  readonly sourceTaskId: string;
  readonly newTaskId: string;
  /** Optimistic guard: the move only commits if these still match. */
  readonly expectedSourceId: string;
  readonly expectedUpdatedAt: string;
  readonly attachmentSnapshot: readonly TaskMoveAttachmentSnapshot[];
  readonly targetConnectorType: string;
  readonly targetConnectorInstanceId: string;
  readonly targetSourceListId: string | null;
  readonly keepTags: boolean;
  readonly now: string;
}

export type PendingSyncTaskMoveOutcome =
  | { readonly kind: 'moved' }
  | { readonly kind: 'source-changed' }
  | { readonly kind: 'not-found' };

/** The source-task columns a pending-sync move copies onto its successor. */
export interface TaskMoveSourceRow {
  readonly id: string;
  readonly sourceId: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly title: string;
  readonly description: string | null;
  readonly status: string;
  readonly priority: string;
  readonly dueDate: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly completedAt: string | null;
}

/**
 * The two identifiers a move target is matched by (`sourceLists.id` or the
 * connector-scoped `sourceLists.source_id`), which is exactly what
 * `isSourceListSelected` needs to decide whether the list is synced.
 */
export interface TaskMoveTargetList {
  readonly id: string;
  readonly sourceId: string;
}

export interface TaskMoveRepository {
  getMoveSource(taskId: string): Promise<TaskMoveSourceRow | null>;
  listTaskAttachments(taskId: string): Promise<TaskAttachmentRow[]>;
  /**
   * Resolves a move target list by either its primary key or its
   * connector-scoped source id, scoped to one connector instance.
   */
  findTargetList(
    connectorInstanceId: string,
    listIdOrSourceId: string,
  ): Promise<TaskMoveTargetList | null>;
  /**
   * Claims the source task, materializes the successor, repoints every
   * durable reference, and removes the source — all inside one transaction
   * so a failure leaves the source completely intact. Connector/network I/O
   * is the caller's responsibility and must happen outside this call.
   */
  executePendingSyncMove(
    request: PendingSyncTaskMoveRequest,
  ): Promise<PendingSyncTaskMoveOutcome>;
  taskExists(taskId: string): Promise<boolean>;
}

/* ------------------------------------------------------------------ *
 * Write-through task move
 * ------------------------------------------------------------------ */

/**
 * The complete durable shape of a task row, as the write-through move needs
 * it. It is deliberately explicit rather than an opaque record: the move
 * copies a source task onto its successor field by field, so every column it
 * carries has to be nameable on both backends.
 */
export type TaskMoveTaskRow = TaskCoreTaskRow;

/** A task row about to be written, i.e. every column the move must supply. */
export type TaskMoveTaskInsert = TaskMoveTaskRow;

export interface TaskMoveTagRef {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly type: string;
  readonly color: string | null;
}

/** Attachment identity/metadata, without the (potentially large) content. */
export interface TaskAttachmentMetadataRow {
  readonly id: string;
  readonly taskId: string;
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
  readonly sourceAttachmentId: string | null;
  readonly createdAt: string;
}

export interface TaskAttachmentContentRow {
  readonly id: string;
  readonly contentBase64: string | null;
}

export interface TaskAttachmentInsert {
  readonly id: string;
  readonly taskId: string;
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
  readonly contentBase64?: string | null;
  readonly sourceAttachmentId?: string | null;
  readonly createdAt: string;
}

export interface TaskScheduleRow {
  readonly taskId: string;
  readonly scheduledDate: string;
  readonly scheduledTime: string | null;
  readonly estimatedDuration: number | null;
  readonly isTimeBlocked: boolean;
  readonly recurrence: string | null;
  readonly recurrenceMode: 'schedule' | 'completion';
}

/** `{ id, name, sourceId }` of a move destination list. */
export interface TaskMoveListRow {
  readonly id: string;
  readonly name: string;
  readonly sourceId: string;
}

/**
 * Optimistic claim on a source task. The claim token is carried separately
 * from `metadata` because releasing the claim has to *match* on it, and the
 * two dialects spell a JSON path predicate differently.
 */
export interface TaskMoveClaimRequest {
  readonly taskId: string;
  readonly expectedSourceId: string;
  readonly expectedSourceConnectorInstanceId: string;
  readonly expectedSyncStatus: string;
  readonly claimSyncStatus: string;
  readonly claimToken: string;
  readonly metadata: Record<string, unknown>;
}

export interface TaskMoveClaimReleaseRequest {
  readonly taskId: string;
  readonly claimToken: string;
  readonly syncStatus: string;
  readonly metadata: Record<string, unknown>;
}

/** One subtask copied alongside its parent during a `copy`. */
export interface TaskMoveSubtaskCopy {
  readonly task: TaskMoveTaskInsert;
  /** Tag/project/schedule rows are copied from this existing task id. */
  readonly copyFromTaskId: string;
  readonly attachments: readonly TaskAttachmentInsert[];
}

/**
 * Everything the destination side of a move/copy must write. It is one
 * atomic operation because a half-materialized destination is precisely the
 * state the caller's remote compensation cannot repair.
 */
export interface TaskMoveDestinationMaterialization {
  readonly task: TaskMoveTaskInsert;
  /** `task_tags` rows to attach to the new task. */
  readonly tagIds: readonly string[];
  /** When set, `task_projects` rows are copied from this task id. */
  readonly copyProjectsFromTaskId: string | null;
  /** Copied verbatim onto the new task id when present. */
  readonly schedule: TaskScheduleRow | null;
  readonly attachments: readonly TaskAttachmentInsert[];
  readonly subtaskCopies: readonly TaskMoveSubtaskCopy[];
}

/** How a subtask is repointed onto the successor during move finalization. */
export interface TaskMoveSubtaskRepoint {
  readonly taskId: string;
  readonly sourceId: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly sourceListId: string | null;
  readonly sourceListName: string | null;
  readonly parentId: string;
  readonly updatedAt: string;
  readonly syncStatus: string;
  readonly lastSyncedAt: string;
  readonly metadata: Record<string, unknown>;
  /** Replaces the subtask's attachments wholesale. */
  readonly attachments: readonly TaskAttachmentInsert[];
}

/**
 * What happens to the source row once the successor exists. `delete` is the
 * local-source case; `retain` keeps a tombstone carrying the durable
 * `pending_push`/`pendingCleanup` intent that the sync pipeline later acts on.
 */
export type TaskMoveSourceDisposition =
  | { readonly kind: 'delete' }
  | {
      readonly kind: 'retain';
      readonly status: string;
      readonly statusReason: string;
      readonly description: string;
      readonly updatedAt: string;
      readonly syncStatus: string;
      readonly metadata: Record<string, unknown>;
    };

export interface TaskMoveFinalizationRequest {
  readonly sourceTaskId: string;
  readonly successorTaskId: string;
  /** Optimistic guard: the claim token written by `claimTaskMove`. */
  readonly claimToken: string;
  /** Optimistic guard: the exact attachment set observed before the move. */
  readonly attachmentSnapshot: readonly TaskMoveAttachmentSnapshot[];
  readonly subtaskRepoints: readonly TaskMoveSubtaskRepoint[];
  readonly sourceDisposition: TaskMoveSourceDisposition;
}

export type TaskMoveFinalizationOutcome =
  | { readonly kind: 'finalized' }
  | { readonly kind: 'source-changed' };

/** Durable sync intent recorded on a retained source after remote disposal. */
export interface TaskMoveSourceSyncIntent {
  readonly taskId: string;
  readonly syncStatus: string;
  readonly metadata: Record<string, unknown>;
}

/** Provenance recorded on the source of a `copy` (the source is untouched). */
export interface TaskMoveCopyTarget {
  readonly taskId: string;
  readonly sourceId: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly sourceListId: string;
  readonly copiedAt: string;
}

export interface TaskMoveSourceCopyProvenance {
  readonly taskId: string;
  readonly updatedAt: string;
  /**
   * Only the copy target is accepted here. The adapter merges it into the
   * current metadata atomically so stale caller snapshots cannot erase a
   * concurrent move claim or another independently-written metadata field.
   */
  readonly copiedTo: TaskMoveCopyTarget;
}

/**
 * The write-through ("create remotely, then rewrite locally") task move.
 *
 * Every method is a *narrow domain operation*: no transaction handle, no
 * callback, and no dialect ever crosses this boundary. Connector, network,
 * identity and semantic I/O all stay on the caller's side of it, which is
 * what lets each of the atomic operations below be a single transaction on
 * both backends.
 */
export interface WriteThroughTaskMoveRepository {
  /* reads */
  getTask(taskId: string): Promise<TaskMoveTaskRow | null>;
  listChildTasks(parentTaskId: string, limit: number): Promise<TaskMoveTaskRow[]>;
  listTaskTagRefs(taskId: string): Promise<TaskMoveTagRef[]>;
  listAttachmentMetadata(
    taskIds: readonly string[],
    limit: number,
  ): Promise<TaskAttachmentMetadataRow[]>;
  listAttachmentContents(
    attachmentIds: readonly string[],
  ): Promise<TaskAttachmentContentRow[]>;
  getTaskSchedule(taskId: string): Promise<TaskScheduleRow | null>;
  /**
   * Resolves a destination list by its connector-scoped source id only. The
   * write-through move deliberately does *not* accept a primary key here:
   * `targetSourceListId` is the connector's own list identifier.
   */
  findTargetListBySourceId(
    connectorInstanceId: string,
    sourceListId: string,
  ): Promise<TaskMoveListRow | null>;
  /**
   * Resolves the connector's default destination, falling back to its first
   * deterministically ordered source list for legacy callers that omit a list.
   */
  findDefaultTargetList(
    connectorInstanceId: string,
  ): Promise<TaskMoveListRow | null>;

  /* atomic operations */
  /** Optimistic claim. Resolves `false` when another writer got there first. */
  claimTaskMove(request: TaskMoveClaimRequest): Promise<boolean>;
  /** Idempotent: releasing an already-released or re-claimed task is a no-op. */
  releaseTaskMoveClaim(request: TaskMoveClaimReleaseRequest): Promise<void>;
  /** Compensating cleanup for a destination that was materialized but not finalized. */
  discardMaterializedDestination(taskId: string): Promise<void>;
  materializeDestination(
    request: TaskMoveDestinationMaterialization,
  ): Promise<void>;
  finalizeMove(
    request: TaskMoveFinalizationRequest,
  ): Promise<TaskMoveFinalizationOutcome>;
  recordSourceSyncIntent(request: TaskMoveSourceSyncIntent): Promise<void>;
  recordSourceCopyProvenance(
    request: TaskMoveSourceCopyProvenance,
  ): Promise<void>;
}

/* ------------------------------------------------------------------ *
 * Ancillary task lifecycle
 * ------------------------------------------------------------------ */

export interface TaskAncillaryIdentity {
  readonly id: string;
  readonly sourceId: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly updatedAt: string;
}

export interface TaskAncillaryAttachment extends TaskAttachmentMetadataRow {
  readonly hasLocalContent: boolean;
}

export interface TaskAttachmentListContext {
  readonly task: TaskAncillaryIdentity | null;
  readonly attachments: TaskAncillaryAttachment[];
}

export interface TaskAttachmentDeleteContext {
  readonly task: TaskAncillaryIdentity | null;
  readonly attachment: TaskAttachmentMetadataRow | null;
}

export type TaskAttachmentInsertOutcome =
  | { readonly kind: 'inserted' }
  | { readonly kind: 'already-exists' }
  | { readonly kind: 'task-not-found' };

export type TaskCopyOutcome =
  | { readonly kind: 'committed'; readonly connectorType: string }
  | { readonly kind: 'already-committed'; readonly connectorType: string }
  | { readonly kind: 'connector-not-found' }
  | { readonly kind: 'source-list-not-found' }
  | { readonly kind: 'source-list-not-selected' }
  | { readonly kind: 'task-not-found' };

export type TaskPromoteOutcome =
  | { readonly kind: 'promoted'; readonly previousParentId: string }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'not-subtask' }
  | { readonly kind: 'revision-conflict'; readonly currentUpdatedAt: string };

export interface TaskAncillarySubtask {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly sourceId: string;
  readonly connectorType: string;
  readonly priority: string;
  readonly effort: number | null;
  readonly parentId: string | null;
  readonly siblingOrder?: number | null;
}

export interface TaskSubtaskOrderState {
  readonly revision: number;
  readonly subtasks: TaskAncillarySubtask[];
}

export type TaskSubtaskReorderOutcome =
  | { readonly kind: 'reordered'; readonly revision: number }
  | { readonly kind: 'parent-not-found' }
  | { readonly kind: 'invalid-children' }
  | { readonly kind: 'revision-conflict'; readonly currentRevision: number };

export interface TaskSubtaskProposalSnapshot {
  readonly parentUpdatedAt: string;
  readonly tagNames: readonly string[];
  readonly projectNames: readonly string[];
  readonly subtaskTitles: readonly string[];
}

export type TaskSubtaskCreateOutcome =
  | { readonly kind: 'created' }
  | { readonly kind: 'already-created'; readonly subtask: TaskAncillarySubtask }
  | { readonly kind: 'id-conflict' }
  | { readonly kind: 'parent-not-found' };

export type TaskSubtaskProposalOutcome =
  | {
      readonly kind: 'created';
      readonly snapshot: TaskSubtaskProposalSnapshot;
    }
  | {
      readonly kind: 'duplicate';
      readonly subtask: TaskAncillarySubtask;
      readonly snapshot: TaskSubtaskProposalSnapshot;
    }
  | { readonly kind: 'id-conflict' }
  | { readonly kind: 'stale' };

export interface TaskTagMutationContext {
  readonly task: TaskAncillaryIdentity | null;
  readonly storedCapabilities: Record<string, unknown>;
}

export interface TaskTagCandidate {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
}

export interface TaskTagMutationResult {
  readonly addedTags: Array<{ readonly id: string; readonly name: string }>;
  readonly rejectedTags: string[];
}

/**
 * Persistence used by the five non-AI ancillary task routes. Connector/network
 * calls remain route-owned; this repository owns only deterministic reads and
 * atomic local graph mutations.
 */
export interface TaskAncillaryRepository {
  getTask(taskId: string): Promise<TaskCoreTaskRow | null>;
  getAttachmentListContext(taskId: string): Promise<TaskAttachmentListContext>;
  getAttachmentDeleteContext(
    taskId: string,
    attachmentId: string,
  ): Promise<TaskAttachmentDeleteContext>;
  insertAttachment(attachment: TaskAttachmentInsert): Promise<TaskAttachmentInsertOutcome>;
  deleteAttachment(input: {
    readonly taskId: string;
    readonly attachmentId: string;
    readonly expectedSourceAttachmentId: string | null;
  }): Promise<boolean>;
  copyTask(input: {
    readonly sourceTaskId: string;
    readonly newTaskId: string;
    readonly targetConnectorInstanceId: string;
    readonly targetListId: string | null;
    readonly keepTags: boolean;
    readonly now: string;
  }): Promise<TaskCopyOutcome>;
  promoteSubtask(input: {
    readonly taskId: string;
    readonly expectedUpdatedAt: string;
    readonly now: string;
  }): Promise<TaskPromoteOutcome>;
  listSubtasks(parentTaskId: string): Promise<TaskAncillarySubtask[]>;
  getSubtaskOrderState(parentTaskId: string): Promise<TaskSubtaskOrderState | null>;
  reorderSubtasks(input: {
    readonly parentTaskId: string;
    readonly orderedChildIds: readonly string[];
    readonly expectedRevision: number;
  }): Promise<TaskSubtaskReorderOutcome>;
  getSubtaskProposalSnapshot(
    parentTaskId: string,
  ): Promise<TaskSubtaskProposalSnapshot | null>;
  createSubtask(input: {
    readonly task: TaskMoveTaskInsert;
  }): Promise<TaskSubtaskCreateOutcome>;
  acceptSubtaskProposal(input: {
    readonly task: TaskMoveTaskInsert;
    readonly expected: TaskSubtaskProposalSnapshot;
  }): Promise<TaskSubtaskProposalOutcome>;
  completeSubtaskWriteThrough(input: {
    readonly taskId: string;
    readonly expectedSyncStatus: string;
    readonly sourceId: string;
    readonly metadata: Record<string, unknown>;
    readonly now: string;
  }): Promise<boolean>;
  failSubtaskWriteThrough(input: {
    readonly taskId: string;
    readonly expectedSyncStatus: string;
  }): Promise<boolean>;
  getTagMutationContext(taskId: string): Promise<TaskTagMutationContext>;
  addTaskTags(input: {
    readonly taskId: string;
    readonly candidates: readonly TaskTagCandidate[];
    readonly tagCreationMode: 'freeform' | 'predefined';
    readonly now: string;
  }): Promise<TaskTagMutationResult>;
  removeTaskTag(input: {
    readonly taskId: string;
    readonly tagId: string;
  }): Promise<{ readonly removed: boolean; readonly tagName: string | null }>;
}

export interface PriorityEntityRow {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly referenceId: string | null;
  readonly description: string | null;
  readonly tier: string;
  readonly color: string;
  readonly rank: number;
  readonly activeTaskCount: number;
  readonly lastTouchedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PriorityEntityCreate {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly referenceId?: string | null;
  readonly description?: string | null;
  readonly tier?: string;
  readonly color?: string;
  readonly rank?: number;
  readonly now: string;
}

export interface PriorityEntityUpdate {
  readonly id: string;
  readonly name?: string;
  readonly type?: string;
  readonly referenceId?: string | null;
  readonly description?: string | null;
  readonly tier?: string;
  readonly color?: string;
  readonly rank?: number;
  readonly updatedAt: string;
}

export interface PriorityProjectReference {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly color: string | null;
}

export interface PriorityTagReference {
  readonly id: string;
  readonly name: string;
  readonly color: string | null;
  readonly unifiedInto: string | null;
}

export interface PrioritySourceListReference {
  readonly connectorInstanceId: string;
  readonly sourceId: string;
  readonly name: string;
  readonly userDisplayName: string | null;
  readonly color: string | null;
}

export interface PrioritySourceOption extends PrioritySourceListReference {
  readonly connectorName: string;
  readonly connectorType: string;
}

export interface PriorityEntityOptions {
  readonly projects: PriorityProjectReference[];
  readonly tags: PriorityTagReference[];
  readonly sources: PrioritySourceOption[];
}

export interface PrioritySyncLogRow {
  readonly id: string;
  readonly taskId: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly previousPriority: string;
  readonly newPriority: string;
  readonly direction: string;
  readonly writeBackTriggered: boolean;
  readonly note: string | null;
  readonly timestamp: string;
}

export interface PriorityEntityRepository {
  listPriorityEntitiesByRank(): Promise<PriorityEntityRow[]>;
  createPriorityEntity(input: PriorityEntityCreate): Promise<PriorityEntityRow>;
  updatePriorityEntities(inputs: readonly PriorityEntityUpdate[]): Promise<void>;
  deletePriorityEntityAndRerank(id: string, updatedAt: string): Promise<void>;
  listPriorityEntityOptions(): Promise<PriorityEntityOptions>;
  listPrioritySyncLog(input: {
    readonly taskId?: string;
    readonly limit: number;
  }): Promise<PrioritySyncLogRow[]>;
  getProjectReference(projectId: string): Promise<PriorityProjectReference | null>;
  getTagReference(tagId: string): Promise<PriorityTagReference | null>;
  getSourceListReference(
    connectorInstanceId: string,
    sourceId: string,
  ): Promise<PrioritySourceListReference | null>;
  listProjectReferences(): Promise<PriorityProjectReference[]>;
  listTagReferences(): Promise<PriorityTagReference[]>;
  listSourceListReferences(): Promise<PrioritySourceListReference[]>;
}

export interface SourceListDisplayNameRow {
  readonly connectorInstanceId: string;
  readonly sourceId: string;
  readonly name: string;
  readonly userDisplayName: string | null;
}

export interface SourceListNameRepository {
  listSourceListDisplayNames(
    sourceListIds: readonly string[],
  ): Promise<SourceListDisplayNameRow[]>;
}

/**
 * Narrow L04 repository backing the L06 external-identity transfer-identity
 * coordinator (`src/lib/connectors/transfer-identity.ts`). It is deliberately
 * limited to the two task-core reads/writes that coordinator needs: resolving
 * local source-list ids for a connector's source-list ids plus a task's
 * current metadata, and reconciling a task's fields after a transfer refresh.
 * External-identity persistence, evidence shaping, GitHub identity-mode
 * snapshots and all connector/network I/O stay entirely on the L06 side of
 * this boundary. This repository does **not** introduce a cross-domain
 * task+external-identity atomic bridge: the external-identity writes and the
 * `reconcileTaskRefresh` update below remain two separate operations from the
 * coordinator's point of view, exactly as they are today, and identity policy
 * continues to be owned by L06.
 */
export interface TaskTransferIdentityRepository {
  /**
   * Resolves the local source-list ids for `sourceListIds` (already scoped to
   * `connectorInstanceId`) alongside the task's current metadata. Unknown
   * source ids are silently omitted, duplicates are deduplicated, and the
   * returned order matches each id's first occurrence in `sourceListIds`.
   * When the task does not exist, `taskExists` is `false` and `taskMetadata`
   * is `{}`, but source-list resolution is unaffected and remains
   * deterministic.
   */
  resolveIdentityTargets(input: {
    taskId: string;
    connectorInstanceId: string;
    sourceListIds: readonly string[];
  }): Promise<{
    taskExists: boolean;
    taskMetadata: Record<string, unknown>;
    sourceLists: readonly { sourceId: string; localId: string }[];
  }>;
  /**
   * Merges the task's existing metadata with `task.metadata` (incoming wins
   * on key collisions) and updates exactly: `sourceId`, `sourceListId`,
   * `sourceListName`, `title`, `description`, `status`, `statusReason`,
   * `priority`, `effort`, `microStatus`, `assignee`, `updatedAt`,
   * `completedAt`, the merged `metadata`, `syncStatus` (set to `'synced'`)
   * and `lastSyncedAt` (set to `observedAt`) — guarded by `taskId` *and*
   * `connectorInstanceId` matching. Resolves `true` iff exactly one row was
   * updated; `false` when the task is absent or its `connectorInstanceId`
   * does not match (no update is made in that case).
   */
  reconcileTaskRefresh(input: {
    taskId: string;
    connectorInstanceId: string;
    task: {
      sourceId: string; sourceListId: string | null; sourceListName: string | null;
      title: string; description: string | null; status: string; statusReason: string | null;
      priority: string; effort: number | null; microStatus: string | null; assignee: string | null;
      updatedAt: string; completedAt: string | null; metadata: Record<string, unknown>;
    };
    observedAt: string;
  }): Promise<boolean>;
}

/* ------------------------------------------------------------------ *
 * Task organization (tags, subtask templates, list moves, smart score)
 * ------------------------------------------------------------------ */

/** Per-connector-type usage of one tag, derived from task linkage. */
export interface TagSourceUsageRow {
  readonly tagId: string;
  readonly connectorType: string;
  readonly usageCount: number;
}

/** Per-source-list usage of one tag, derived from task linkage. */
export interface TagListUsageRow {
  readonly tagId: string;
  readonly connectorInstanceId: string;
  readonly sourceListId: string | null;
  readonly usageCount: number;
}

export interface TagOverviewRow {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly type: string;
  readonly source: string | null;
  readonly color: string | null;
  readonly confirmed: boolean;
  readonly createdAt: string;
  readonly unifiedInto: string | null;
  readonly usageCount: number;
  /**
   * Distinct connector types that contributed the tag through task linkage,
   * sorted for deterministic output. Falls back to the tag's own `source`
   * when no task links it.
   */
  readonly sources: string[];
  /** Distinct non-null source-list names using the tag, sorted. */
  readonly sourceNames: string[];
  readonly listUsage: TagListUsageRow[];
  readonly sourceUsage: TagSourceUsageRow[];
}

export interface TagOverviewResult {
  readonly tags: TagOverviewRow[];
  /** Slugs of every `source` tag, deliberately unaffected by the filters. */
  readonly sourceTagSlugs: string[];
}

export interface TagIdentityRow {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly type: string;
  readonly color: string | null;
}

export type TagCreateOutcome =
  | { readonly kind: 'created'; readonly tag: TagIdentityRow }
  | { readonly kind: 'existing'; readonly tag: TagIdentityRow };

export type TagDeleteOutcome =
  | { readonly kind: 'deleted'; readonly affectedTaskIds: string[] }
  | { readonly kind: 'missing' }
  | { readonly kind: 'source-managed' };

/** The three tag fields tag consolidation validates before it runs. */
export interface TagConsolidationTagRow {
  readonly id: string;
  readonly name: string;
  readonly type: string;
}

export interface TagConsolidationCandidates {
  readonly target: TagConsolidationTagRow | null;
  /** Only the source tags that still exist, ordered by id. */
  readonly sources: TagConsolidationTagRow[];
}

export type TagMergeOutcome =
  | { readonly kind: 'merged'; readonly reassigned: number }
  /** The selected tags changed between validation and the merge. */
  | { readonly kind: 'stale' }
  /** A source-backed tag reached the source-unsafe merge. */
  | { readonly kind: 'source-backed' };

export type TagUnifyOutcome =
  | {
      readonly kind: 'unified';
      readonly linked: number;
      readonly detached: number;
      readonly detachedTaskIds: string[];
      readonly localTagIds: string[];
      readonly targetIsSourceBacked: boolean;
    }
  | { readonly kind: 'stale' }
  /** A source-backed target has local tags but no task scope to detach from. */
  | { readonly kind: 'missing-source-scope' };

export interface TagLinkedTaskRow {
  readonly id: string;
  readonly sourceId: string;
  readonly connectorInstanceId: string;
}

export interface TagSourceRemovalContext {
  readonly tag: { readonly id: string; readonly name: string } | null;
  readonly tasks: TagLinkedTaskRow[];
}

export interface SubtaskTemplateRow {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: string | null;
  readonly type: string;
  readonly subtasks: unknown;
  readonly workflowTasks: unknown;
  readonly icon: string | null;
  readonly isBuiltIn: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SubtaskTemplateItem {
  readonly title: string;
  readonly priority: string | null;
  readonly estimatedMinutes: number | null;
}

export interface SubtaskTemplateWorkflowTask {
  readonly title: string;
  readonly description: string | null;
  readonly priority: string | null;
  readonly subtasks: string[];
}

/** A template's stored payload, decoded into the shapes application needs. */
export interface SubtaskTemplateApplicationPlan {
  readonly id: string;
  readonly type: string;
  readonly subtasks: SubtaskTemplateItem[];
  readonly workflowTasks: SubtaskTemplateWorkflowTask[];
}

export interface SubtaskTemplateSeed {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: string | null;
  readonly type: string;
  readonly icon: string | null;
  readonly subtasks: unknown;
  readonly workflowTasks: unknown;
}

export interface SubtaskTemplateWrite {
  readonly name: string;
  readonly description: string;
  readonly category: string | null;
  readonly type: string;
  readonly icon: string | null;
  readonly subtasks: unknown;
  readonly workflowTasks: unknown;
}

export interface SubtaskTemplatePatch {
  readonly name?: string;
  readonly description?: string;
  readonly category?: string | null;
  readonly type?: string;
  readonly icon?: string | null;
  readonly subtasks?: unknown;
  readonly workflowTasks?: unknown;
}

export type SubtaskTemplateDeleteOutcome =
  | { readonly kind: 'deleted' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'built-in' };

export interface TemplateWorkflowTaskInsert {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly priority: string;
  readonly subtasks: ReadonlyArray<{ readonly id: string; readonly title: string }>;
}

export interface TemplateSubtaskInsert {
  readonly id: string;
  readonly title: string;
  readonly priority: string;
  readonly estimatedMinutes: number | null;
}

export type TemplateSubtaskApplicationOutcome =
  | { readonly kind: 'applied' }
  | { readonly kind: 'missing-parent' };

export interface TaskMoveToListTaskRow {
  readonly id: string;
  readonly sourceId: string;
  readonly connectorType: string;
  readonly connectorInstanceId: string;
  readonly sourceListId: string | null;
}

export interface TaskMovePreviewSchedule {
  readonly estimatedDuration: number | null;
  readonly recurrence: string | null;
  readonly scheduledDate: string;
  readonly scheduledTime: string | null;
  readonly isTimeBlocked: boolean;
}

export interface TaskMovePreviewSnapshot {
  readonly task: TaskCoreTaskRow;
  readonly tags: Array<{ readonly name: string; readonly slug: string }>;
  readonly subtaskCount: number;
  readonly schedule: TaskMovePreviewSchedule | null;
  readonly storedAttachmentCount: number;
  /** Non-null `sourceAttachmentId`s, used to dedupe remote attachments. */
  readonly storedAttachmentSourceIds: string[];
  readonly projectCount: number;
}

export interface SmartScoreTaskTagRow {
  readonly taskId: string;
  /** Already collapsed onto the tag's unification target when present. */
  readonly tagId: string;
  readonly tagName: string;
}

export interface SmartScoreTaskProjectRow {
  readonly taskId: string;
  readonly projectId: string;
  readonly projectName: string;
}

export interface SmartScoreTaskMomentumRow {
  readonly taskId: string;
  readonly latestMyDayDate: string | null;
  readonly latestMyDayAddedAt: string | null;
  readonly lastMyDayCommittedAt: string | null;
  readonly lastMyDayWithdrawnAt: string | null;
  readonly inProgressStartedAt: string | null;
  readonly lastSubtaskCompletedAt: string | null;
}

export interface TaskSmartScoreSnapshot {
  readonly tasks: TaskCoreTaskRow[];
  readonly sourceRankings: TaskSmartScoreInputs['sourceRankings'];
  readonly taskTags: SmartScoreTaskTagRow[];
  readonly taskProjects: SmartScoreTaskProjectRow[];
  readonly momentumSignals: SmartScoreTaskMomentumRow[];
  readonly estimatedDurations: Array<{
    readonly taskId: string;
    readonly estimatedDuration: number | null;
  }>;
}

/**
 * Narrow L04 repository backing the task-organization endpoints: tag
 * presentation and consolidation, subtask templates, within-source list moves
 * and the smart-score input snapshot. Every method is shaped by exactly one
 * endpoint step. No SQL, generic CRUD, transaction handle or backend handle
 * crosses this boundary, and no connector or network I/O happens behind it —
 * callers keep every remote call outside these methods.
 */
export interface TaskOrganizationRepository {
  /* Tags ---------------------------------------------------------- */
  /**
   * Reads the tag overview for `GET /api/tags`. `source` matches either the
   * tag's own source or a linked task's connector type; `listId` matches a
   * linked task's source list. Usage breakdowns are computed only when
   * `includeUsageBreakdown` is set.
   */
  readTagOverview(input: {
    readonly type: string | null;
    readonly source: string | null;
    readonly listId: string | null;
    readonly includeUsageBreakdown: boolean;
  }): Promise<TagOverviewResult>;
  /**
   * Creates a hub tag, or resolves the tag that already owns `slug`. The
   * check and the insert are one atomic step, so concurrent creates converge
   * on a single tag instead of racing.
   */
  createHubTag(input: {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly color: string;
    readonly createdAt: string;
  }): Promise<TagCreateOutcome>;
  /**
   * Applies the supplied tag fields (absent fields are left untouched) and
   * returns the ids of every task linked to the tag afterwards.
   */
  updateTag(input: {
    readonly tagId: string;
    readonly name?: string;
    readonly slug?: string;
    readonly color?: string;
    readonly confirmed?: boolean;
  }): Promise<{ readonly affectedTaskIds: string[] }>;
  /** Deletes a non-source tag together with its task links. */
  deleteHubTag(tagId: string): Promise<TagDeleteOutcome>;
  /** Reads the tags a merge/unify request names, for pre-flight validation. */
  getTagConsolidationCandidates(input: {
    readonly targetTagId: string;
    readonly sourceTagIds: readonly string[];
  }): Promise<TagConsolidationCandidates>;
  /**
   * Merges `sourceTagIds` into `targetTagId` atomically: alias chains are
   * repointed, task links are reassigned without duplicates, and the source
   * tags are removed. Re-validates its inputs inside the transaction.
   */
  mergeTags(input: {
    readonly targetTagId: string;
    readonly sourceTagIds: readonly string[];
    readonly newName: string | null;
    readonly newSlug: string | null;
    readonly newColor: string | null;
  }): Promise<TagMergeOutcome>;
  /**
   * Unifies `sourceTagIds` under `targetTagId` atomically, preserving
   * source-backed tags. Re-validates its inputs inside the transaction.
   */
  unifyTags(input: {
    readonly targetTagId: string;
    readonly sourceTagIds: readonly string[];
    readonly newName: string | null;
    readonly newSlug: string | null;
    readonly newColor: string | null;
  }): Promise<TagUnifyOutcome>;
  /** Task ids currently linked to a tag, used for post-commit evaluation. */
  listTaskIdsForTag(tagId: string): Promise<string[]>;
  /** The tag fields a source push needs. */
  getTagPushSubject(tagId: string): Promise<TagIdentityRow | null>;
  /** The tag plus every linked task a source removal writes back to. */
  getTagSourceRemovalContext(tagId: string): Promise<TagSourceRemovalContext>;

  /* Subtask templates --------------------------------------------- */
  /**
   * Inserts any missing built-in template. Safe to run concurrently: seeding
   * is serialized and already-present ids are left untouched.
   */
  ensureBuiltInSubtaskTemplates(
    seeds: readonly SubtaskTemplateSeed[],
    now: string,
  ): Promise<void>;
  listSubtaskTemplates(input: {
    readonly category: string | null;
    readonly type: string | null;
  }): Promise<SubtaskTemplateRow[]>;
  getSubtaskTemplate(templateId: string): Promise<SubtaskTemplateRow | null>;
  getSubtaskTemplateApplicationPlan(
    templateId: string,
  ): Promise<SubtaskTemplateApplicationPlan | null>;
  createSubtaskTemplate(input: {
    readonly id: string;
    readonly template: SubtaskTemplateWrite;
    readonly now: string;
  }): Promise<SubtaskTemplateRow>;
  updateSubtaskTemplate(input: {
    readonly id: string;
    readonly patch: SubtaskTemplatePatch;
    readonly now: string;
  }): Promise<SubtaskTemplateRow | null>;
  deleteSubtaskTemplate(templateId: string): Promise<SubtaskTemplateDeleteOutcome>;
  /**
   * Stamps out a workflow template's top-level tasks and their checklist
   * children in one transaction, so a partially applied workflow is never
   * durable.
   */
  applyWorkflowTemplate(input: {
    readonly templateId: string;
    readonly parentTaskId: string | null;
    readonly connectorType: string;
    readonly connectorInstanceId: string;
    readonly isLocalOnly: boolean;
    readonly sourceListId: string | null;
    readonly sourceListName: string | null;
    readonly now: string;
    readonly tasks: readonly TemplateWorkflowTaskInsert[];
  }): Promise<void>;
  /**
   * Creates a single template's checklist subtasks under an existing parent
   * in one transaction, deriving source identity and depth from the parent
   * that is read inside the same transaction.
   */
  applySingleTemplate(input: {
    readonly templateId: string;
    readonly parentTaskId: string;
    readonly now: string;
    readonly subtasks: readonly TemplateSubtaskInsert[];
  }): Promise<TemplateSubtaskApplicationOutcome>;

  /* Within-source list moves -------------------------------------- */
  getTaskMoveToListContext(taskId: string): Promise<TaskMoveToListTaskRow | null>;
  findTaskMoveToListBySource(
    connectorInstanceId: string,
    sourceId: string,
  ): Promise<TaskMoveToListTaskRow | null>;
  /**
   * Applies the local side of a completed within-source move. The connector
   * call, if any, has already happened by the time this runs.
   */
  finalizeTaskMoveToList(input: {
    readonly taskId: string;
    readonly sourceListId: string;
    readonly sourceId: string | null;
    readonly updatedAt: string;
  }): Promise<void>;
  /** Everything the cross-connector move preview reads from task storage. */
  getTaskMovePreviewSnapshot(taskId: string): Promise<TaskMovePreviewSnapshot | null>;

  /* Smart score ---------------------------------------------------- */
  readSmartScoreInputs(input: {
    readonly statuses: readonly string[];
  }): Promise<TaskSmartScoreSnapshot>;
}

/**
 * The task-core composition (L04 core plus L05 endpoint reads). Adapters build this atomically:
 * either every member resolves for a backend or the backend registers
 * nothing, so there is never a half-migrated task-core surface.
 */
export interface TaskCorePersistence {
  readonly collections: TaskCollectionReadRepository;
  readonly details: TaskDetailReadRepository;
  readonly creates: TaskCreateRepository;
  readonly occurrences: TaskOccurrenceMaterializationRepository;
  readonly mutations: TaskMutationRepository;
  readonly timeActivities: TaskTimeActivityRepository;
  readonly removals: TaskRemovalRepository;
  readonly taskReads: TaskReadRepository;
  readonly filterInputs: TaskFilterInputRepository;
  readonly queries: TaskQueryRepository;
  readonly policyIdentities: TaskPolicyIdentityRepository;
  readonly lifecycle: LocalTaskLifecycleRepository;
  readonly scoutDeletion: ScoutTaskHardDeleteRepository;
  readonly moves: TaskMoveRepository;
  readonly writeThroughMoves: WriteThroughTaskMoveRepository;
  readonly priorityEntities: PriorityEntityRepository;
  readonly sourceListNames: SourceListNameRepository;
  readonly transferIdentity: TaskTransferIdentityRepository;
  readonly quickSort: TaskQuickSortPersistenceRepository;
  readonly ancillary: TaskAncillaryRepository;
  readonly organization: TaskOrganizationRepository;
}

/* ------------------------------------------------------------------ *
 * Shared validated-value helpers (pure)
 * ------------------------------------------------------------------ */

export const TASK_STATUS_VALUES: readonly TaskStatus[] = [
  'todo',
  'in_progress',
  'done',
  'cancelled',
];

export const TASK_PRIORITY_VALUES: readonly TaskPriority[] = [
  'critical',
  'high',
  'medium',
  'low',
  'none',
];

export const TASK_PLANNING_HORIZON_VALUES = ['next', 'soon', 'later', 'someday'] as const;

export const TASK_LOCAL_DISPOSITION_VALUES: readonly LocalDisposition[] = [
  'active',
  'handled',
  'dismissed',
];

export const CLOSED_TASK_STATUSES: readonly string[] = ['done', 'cancelled'];

export const WAITING_MICRO_STATUSES: readonly string[] = [
  'waiting_on_someone',
  'blocked_external',
  'on_hold',
];

export const HIGH_PRIORITY_VALUES: readonly string[] = ['high', 'critical'];

/** Connector types whose tasks are always "assigned to me" by construction. */
export const SELF_ASSIGNED_CONNECTOR_TYPES: readonly string[] = [
  'microsoft-todo',
  'ms-todo',
  'local',
];
