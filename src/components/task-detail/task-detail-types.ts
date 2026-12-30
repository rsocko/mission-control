import type {
  LocalDisposition,
  PlanningHorizon,
  TaskEditPolicy,
  TaskStatus,
  TaskSourceModel,
} from '@/types';
import type { ReminderRelativeRule } from '@/lib/tasks/relative-reminder';
import type { RecurrenceControlState } from '@/lib/recurrence/editor-contract';

/** A tag that can be displayed on, added to, or removed from a task. */
export interface TaskTag {
  id: string;
  name: string;
  slug: string;
  color: string | null;
}

/** Tag-related capabilities reported by the task's connector. */
export interface TagConnectorCaps {
  tagWriteBack: boolean;
  tagCreationMode: 'freeform' | 'predefined';
  tagScope: 'global' | 'per-list';
}

/** Minimal subtask shape the panel tracks for counts and the subtask section. */
export interface Subtask {
  id: string;
  title: string;
  status: string;
  sourceId?: string;
  connectorType?: string;
  siblingOrder?: number | null;
}

/** Full task record backing the detail panel. */
export interface TaskDetail {
  id: string;
  title: string;
  description: string | null;
  status: string;
  microStatus: string | null;
  statusReason: string | null;
  priority: string;
  planningHorizon: PlanningHorizon | null;
  dueDate: string | null;
  connectorType: string;
  connectorInstanceId: string;
  syncStatus?: string;
  lastSyncedAt?: string;
  pushRetryCount?: number;
  sourceListId: string | null;
  sourceListName: string | null;
  sourceId: string | null;
  sourceUrl: string | null;
  assignee: string | null;
  createdAt: string;
  updatedAt: string;
  tagIds: string[];
  tags: TaskTag[];
  projectIds: string[];
  subtasks: Subtask[];
  subtaskOrderRevision?: number;
  metadata: string | null;
  estimatedDuration?: number | null;
  recurrence?: string | null;
  recurrenceMode?: 'schedule' | 'completion';
  recurrenceControl?: RecurrenceControlState;
  sourceRecurrenceWrite?: { available: boolean; pending: boolean };
  sourceListMovePending?: boolean;
  sourceListMoveRecoverable?: boolean;
  effort?: number | null;
  reminderAt?: string | null;
  reminderRelative?: ReminderRelativeRule | null;
  reminderDueTime?: string | null;
  reminderNagInterval?: 1 | 5 | 15 | null;
  reminderNagStopAt?: string | null;
  reminderNagSeriesId?: string | null;
  reminderNagSequence?: number;
  reminderTimezone?: string;
  snoozedUntil?: string | null;
  isInMyDay?: boolean;
  localDisposition: LocalDisposition;
  taskSourceModel: TaskSourceModel;
  editPolicy: TaskEditPolicy;
  supportedStatusValues?: TaskStatus[];
}

/** A list within the task's own source, used for same-source moves. */
export interface SourceList {
  id: string;
  sourceId: string;
  connectorInstanceId: string;
  name: string;
  taskCount: number;
  groupId: string | null;
}

/** Partial field payload reported back to hosts after a successful save. */
export interface TaskFieldUpdate {
  title?: string;
  tagIds?: readonly string[];
  [key: string]: unknown;
}

/** A Mission Control hub project a task can be assigned to. */
export interface HubProject {
  id: string;
  name: string;
  color: string;
  icon: string | null;
  category?: string | null;
  hidden?: boolean;
}

/** A connector instance that accepts newly created tasks. */
export interface WritableConnector {
  id: string;
  type: string;
  name: string;
}

/** Surface the panel is rendered in. */
export type TaskDetailMode = 'panel' | 'dialog' | 'workspace' | 'mobile';
export type TaskDetailCloseReason = 'dismiss' | 'task-removed';

/** Host request to open the expanded notes dialog for a task. */
export interface TaskNotesOpenRequest {
  requestId: number;
  taskId: string;
  mode: 'read' | 'edit';
}

/** Host request to reveal the Subtasks section after a task loads. */
export interface TaskSubtasksOpenRequest {
  requestId: number;
  taskId: string;
}

/** State backing the shared confirmation dialog. */
export interface TaskConfirmDialogState {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  variant: 'danger' | 'warning';
  onConfirm: () => void;
  alternateLabel?: string;
  onAlternate?: () => void;
}

/** An AI-suggested micro-status for the task. */
export interface MicroStatusSuggestion {
  status: string;
  reason: string;
}

/** Metadata fields the panel reads out of a task's JSON metadata blob. */
export interface TaskDetailMetadata {
  sourceNotificationId?: string;
  sourceNotificationConnectorType?: string;
  sourceNotificationTitle?: string;
  previewUrl?: string;
  previewType?: 'pdf' | 'iframe' | 'external' | 'image';
  previewLabel?: string;
  documentUrl?: string;
  documentTitle?: string;
  documentType?: string;
  documentId?: string | number;
  documentCreatedAt?: string;
  docHubUrl?: string;
  docHubDocumentUrl?: string;
  correspondent?: string;
  amount?: number;
  actionType?: string;
  actionSummary?: string;
  category?: string;
  urgency?: string;
  confidence?: number;
  actionReady?: boolean;
  reviewState?: string;
  reviewUrl?: string;
  primaryActionId?: string;
  primaryActionLabel?: string;
  primaryActionUrl?: string;
  sourceActions?: Array<{
    id: string;
    label: string;
    method: 'POST';
    url: string;
    revision?: string | number;
    idempotency_key?: string;
  }>;
  paymentCheck?: {
    state:
      | 'unchecked'
      | 'checking'
      | 'posted_match'
      | 'pending_match'
      | 'multiple_matches'
      | 'no_match'
      | 'partial_payment'
      | 'source_unavailable'
      | 'stale'
      | 'conflict'
      | 'possible_double_payment'
      | 'confirmed';
    checkedAt?: string;
    freshUntil?: string;
    source?: string;
    revision?: string | number;
    message?: string;
    confirmedAt?: string;
    searchContext?: {
      anchorDate?: string;
      windowStart?: string;
      windowEnd?: string;
      amountTolerance?: number;
      dateToleranceDays?: number;
      sourceAsOf?: string;
      searchedAt?: string;
      eligibleAccountCount?: number;
      candidatePoolSize?: number;
    };
    candidates: Array<{
      id: string;
      payee: string;
      amount: number;
      currency: string;
      transactionDate: string;
      status: 'posted' | 'pending';
      accountDisplayName: string;
      accountLastFour: string;
      confidence: number;
      score: number;
      matchReasons: string[];
      rank?: number;
      scoreGapBasisPoints?: number;
      receiptAssociation?: {
        status?: string;
        label?: string;
        receiptDate?: string;
        amount?: number;
        currency?: string;
      };
    }>;
  };
  owlStatus?: string;
  owlCreatedAt?: string;
  owlDisposition?: string;
  owlSnoozedUntil?: string;
  owlUpdatedAt?: string;
  recurrence?: string;
  linkedResources?: Array<{
    id?: string;
    applicationName?: string;
    displayName?: string;
    webUrl?: string;
  }>;
}

export interface TaskDetailPanelProps {
  taskId: string;
  onClose: (reason?: TaskDetailCloseReason) => void;
  onUpdate?: (fields?: TaskFieldUpdate) => void;
  onSubtaskCountChange?: (done: number, total: number) => void;
  availableTags?: TaskTag[];
  mode?: TaskDetailMode;
  onModeChange?: (mode: Exclude<TaskDetailMode, 'mobile'>) => void;
  isInMyDay?: boolean;
  onToggleMyDay?: () => void | Promise<void>;
  sourceLists?: SourceList[];
  onMoveToList?: (targetListId: string) => void;
  /** Let a host preserve its completion workflow, such as Today undo and events. */
  onComplete?: () => void | Promise<void>;
  /** Let a host preserve its deletion confirmation and undo workflow. */
  onDelete?: () => void | Promise<void>;
  autoOpenMoveDialog?: boolean;
  /** Called when the move dialog auto-opened via autoOpenMoveDialog is dismissed */
  onMoveDialogDismissed?: () => void;
  /** Disable the panel's own entrance animation when a parent transition owns it. */
  animatePanel?: boolean;
  /** Render dialog mode outside an ancestor that creates a containing block. */
  portalDialog?: boolean;
  /** Override the minimum resizable width when a host surface requires more coverage. */
  minPanelWidth?: number;
  /** Fill a host-owned pane instead of using the user's global side-panel width. */
  fillContainer?: boolean;
  /** Prioritize a live document preview and its metadata in document-oriented hosts. */
  documentFocusedLayout?: boolean;
  /** Move keyboard focus into the panel when it opens. */
  focusPanelOnMount?: boolean;
  /** Hide the separate-window action when this panel already owns a task window. */
  allowPopout?: boolean;
  /** Open the existing expanded Notes dialog after the requested task loads. */
  notesOpenRequest?: TaskNotesOpenRequest | null;
  /** Scroll the side panel to Subtasks after the requested task loads. */
  subtasksOpenRequest?: TaskSubtasksOpenRequest | null;
}

/** Parse a task's metadata blob, tolerating absent or malformed JSON. */
export function parseTaskMetadata(
  metadata: string | Record<string, unknown> | null | undefined,
): TaskDetailMetadata {
  if (!metadata) return {};
  if (typeof metadata === 'object' && !Array.isArray(metadata)) {
    return metadata as TaskDetailMetadata;
  }
  if (typeof metadata !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(metadata);
    return parsed && typeof parsed === 'object' ? parsed as TaskDetailMetadata : {};
  } catch {
    return {};
  }
}
