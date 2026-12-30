'use client';

import { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import {
  AlertCircle, AlertTriangle, Info, MessageCircle, Newspaper,
  ExternalLink, Plus, ArrowRight, CheckCircle, XCircle,
  Eye, EyeOff, Clock, X, Sparkles,
  Server, CheckSquare, DollarSign, Home, AtSign, Package, Truck,
  GitPullRequest, Shield, BarChart3, Zap, Archive, LoaderCircle, BellOff,
  RefreshCw,
  Unlink,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from '@/lib/toast';
import { Tooltip } from '@/components/ui/Tooltip';
import { IconRenderer } from '@rsocko/icon-picker/renderer';
import { formatTimeAgo } from '@/lib/utils/dashboard-helpers';
import { getConnectorIconPath } from '@/lib/constants/colors';
import type { InboundNotification, NotificationItem, NotificationAction } from '@/types';
import type {
  NotificationRichContent,
  NotificationPresentationTone,
} from '@/lib/notifications/providers';
import { resolveNotificationProvider } from '@/lib/notifications/providers';
import { isNotificationUnread } from '@/lib/notifications/lifecycle';
import {
  NOTIFICATION_LEVELS,
  NOTIFICATION_SOURCE_ICONS,
  NOTIFICATION_SOURCE_LABELS,
} from '@/types/dashboard';
import {
  formatNotificationCategoryLabel,
  formatNotificationTypeLabel,
} from '@/lib/notifications/categories';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { AssistantMarkdown } from '@/components/ai/AssistantMarkdown';
import { RyMessagePromotionDialog } from './RyMessagePromotionDialog';

interface NotificationActionExecutionResult {
  success: boolean;
  error?: string;
  result?: {
    type?: string;
    confirmation?: string;
    taskData?: Record<string, unknown>;
  };
}

interface RelatedNotificationTask {
  id: string;
  title: string;
}

function getRelatedTasks(notification: NotificationItem): RelatedNotificationTask[] {
  const value = notification.metadata?.relatedTasks;
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (
      item
      && typeof item === 'object'
      && !Array.isArray(item)
      && typeof item.id === 'string'
      && typeof item.title === 'string'
    ) {
      return [{ id: item.id, title: item.title }];
    }
    return [];
  });
}

function RelatedTasks({ notification, compact = false }: {
  notification: NotificationItem;
  compact?: boolean;
}) {
  const tasks = getRelatedTasks(notification);
  if (tasks.length === 0) return null;
  return (
    <div
      className={`pointer-events-auto flex flex-wrap items-center gap-1.5 ${compact ? 'mt-1.5' : 'mt-4'}`}
      aria-label="Tasks created from this notification"
    >
      <CheckSquare size={13} className="shrink-0 text-emerald-400" aria-hidden="true" />
      <span className="text-xs font-medium text-[var(--text-secondary)]">
        {tasks.length === 1 ? 'Created task' : `${tasks.length} created tasks`}
      </span>
      {tasks.map(task => (
        <a
          key={task.id}
          href={`/tasks?selected=${encodeURIComponent(task.id)}`}
          title={task.title}
          className="max-w-48 truncate rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50"
        >
          {task.title}
        </a>
      ))}
    </div>
  );
}

function promotionSeed(
  result: NotificationActionExecutionResult,
): React.ComponentProps<typeof RyMessagePromotionDialog>['seed'] | null {
  if (result.result?.type !== 'rymessage_promote') return null;
  const data = result.result.taskData;
  if (
    !data
    || typeof data.title !== 'string'
    || typeof data.actionId !== 'string'
    || typeof data.connectorId !== 'string'
    || typeof data.sourceNotificationId !== 'string'
  ) return null;
  return {
    title: data.title,
    body: typeof data.body === 'string' ? data.body : null,
    priority: typeof data.priority === 'string' ? data.priority : 'none',
    actionId: data.actionId,
    connectorId: data.connectorId,
    sourceNotificationId: data.sourceNotificationId,
  };
}

// ─── ICON MAPS ──────────────────────────────────────────────────────────────

const LEVEL_ICONS: Record<string, React.ComponentType<{ size?: number; className?: string }>> = {
  urgent: AlertCircle,
  action_needed: AlertTriangle,
  heads_up: Info,
  fyi: MessageCircle,
  digest: Newspaper,
};

const CATEGORY_ICONS: Record<string, React.ComponentType<{ size?: number; className?: string }>> = {
  system: Server,
  tasks: CheckSquare,
  development: GitPullRequest,
  finance: DollarSign,
  home: Home,
  social: AtSign,
  ai_insights: Sparkles,
  packages: Package,
  pr_review: GitPullRequest,
  security: Shield,
  analytics: BarChart3,
  shipping: Truck,
  automation: Zap,
};

const ACTION_ICONS: Record<string, React.ComponentType<{ size?: number; className?: string }>> = {
  open_url: ExternalLink,
  create_task: Plus,
  navigate: ArrowRight,
  approve: CheckCircle,
  reject: XCircle,
  paperclip_approve: CheckCircle,
  paperclip_reject: XCircle,
  run_workflow: Zap,
  dismiss: X,
  snooze: Clock,
  complete_task: CheckCircle,
  dismiss_reminder: X,
  remind_later: Clock,
  install_update: RefreshCw,
  skip_update: ArrowRight,
  dismiss_persistent_notification: X,
  restart_home_assistant: RefreshCw,
  ignore_repair: EyeOff,
  rymessage_promote: Plus,
  rymessage_mark_handled: CheckCircle,
  rymessage_unlink: Unlink,
  rymessage_dismiss: X,
};

function NotificationActionConfirmation({
  action,
  notification,
  onCancel,
  onConfirm,
}: {
  action: NotificationAction | null;
  notification: NotificationItem;
  onCancel: () => void;
  onConfirm: (input?: Record<string, unknown>) => void;
}) {
  const metadata = notification.metadata ?? {};
  const canBackup = action?.actionType === 'install_update' && metadata.supportsBackup === true;
  const isPaperclipDecision = action?.actionType === 'paperclip_approve'
    || action?.actionType === 'paperclip_reject';
  const [createBackup, setCreateBackup] = useState(false);
  const [decisionNote, setDecisionNote] = useState('');
  const cancel = () => {
    setCreateBackup(false);
    setDecisionNote('');
    onCancel();
  };
  const confirm = () => {
    const input = canBackup
      ? { createBackup }
      : isPaperclipDecision && decisionNote.trim()
        ? { decisionNote: decisionNote.trim() }
        : undefined;
    setCreateBackup(false);
    setDecisionNote('');
    onConfirm(input);
  };

  return (
    <ConfirmDialog
      open={action !== null}
      title={action ? `Confirm ${action.label.toLowerCase()}` : 'Confirm action'}
      message={
        action?.actionType === 'install_update'
          ? `Install ${String(metadata.latestVersion || 'this update')} on ${String(metadata.instanceName || 'Home Assistant')}? Home Assistant acceptance will be confirmed on the next poll.`
          : action?.actionType === 'restart_home_assistant'
            ? `Restart ${String(metadata.instanceName || 'Home Assistant')} now? Automations and connected devices may be briefly unavailable while it comes back online.`
          : action?.actionType === 'dismiss_persistent_notification'
            ? `Dismiss this notification in ${String(metadata.instanceName || 'Home Assistant')} and remove it from Mission Control?`
          : isPaperclipDecision
            ? `${action?.label || 'Apply this decision'} this Paperclip approval? Paperclip remains authoritative, and Mission Control will confirm the final state on the next poll.`
            : `${action?.label || 'Apply this action'} in ${String(metadata.instanceName || 'Home Assistant')}? Mission Control will confirm the final state on the next poll.`
      }
      confirmLabel={action?.label || 'Confirm'}
      confirmVariant={
        action?.actionType === 'restart_home_assistant'
        || action?.actionType === 'paperclip_reject'
          ? 'danger'
          : 'warning'
      }
      onCancel={cancel}
      onConfirm={confirm}
    >
      {canBackup && (
        <label className="flex items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-0)] p-2.5 text-xs text-[var(--text-secondary)]">
          <input type="checkbox" checked={createBackup} onChange={event => setCreateBackup(event.target.checked)}
            className="h-4 w-4 accent-blue-500" />
          Create a backup first
        </label>
      )}
      {isPaperclipDecision && (
        <label className="block text-xs font-medium text-[var(--text-secondary)]">
          Decision note <span className="font-normal text-[var(--text-muted)]">(optional)</span>
          <textarea
            value={decisionNote}
            onChange={event => setDecisionNote(event.target.value)}
            maxLength={1000}
            rows={3}
            placeholder="Add context for the requesting agent"
            className="mt-1.5 w-full resize-y rounded-md border border-[var(--border)] bg-[var(--surface-0)] px-3 py-2 text-sm font-normal text-[var(--text-primary)] outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
          />
        </label>
      )}
    </ConfirmDialog>
  );
}

// ─── TYPES ──────────────────────────────────────────────────────────────────

interface NotificationCardProps {
  notification: NotificationItem;
  isSelected?: boolean;
  compact?: boolean;
  panel?: boolean;
  onSelect?: () => void;
  onMarkRead?: () => void;
  onHandle?: () => void;
  onSnooze?: (duration: string) => void;
  onMute?: () => void;
  onExecuteAction?: (
    actionId: string,
    params?: Record<string, unknown>,
  ) => void | Promise<NotificationActionExecutionResult>;
}

interface PresentationMetadataChip {
  label?: string;
  value: string;
}

interface NotificationPresentation {
  subtitle?: string;
  sourceName?: string;
  subjectIcon?: string;
  subjectIconUrl?: string;
  repository?: string;
  subjectType?: string;
  entityNumber?: number;
  reasonLabel?: string;
  metadataChips?: Array<string | PresentationMetadataChip>;
  richContent?: NotificationRichContent;
}

function NotificationIdentity({
  sourceIcon,
  compactSourceIcon,
  subjectIcon,
  subjectIconUrl,
  sourceName,
  CategoryIcon,
  colorClass,
  size,
}: {
  sourceIcon?: string;
  compactSourceIcon?: string;
  subjectIcon?: string;
  subjectIconUrl?: string;
  sourceName: string;
  CategoryIcon: React.ComponentType<{ size?: number; className?: string }>;
  colorClass: string;
  size: 'card' | 'detail';
}) {
  const [failedSubjectIconUrl, setFailedSubjectIconUrl] = useState<string | null>(null);
  const mainSize = size === 'detail' ? 32 : 24;
  const wrapperClass = size === 'detail' ? 'h-8 w-8' : 'h-6 w-6';
  const badgeClass = size === 'detail' ? 'h-4 w-4' : 'h-3.5 w-3.5';
  const badgeSize = size === 'detail' ? 16 : 14;

  if (subjectIconUrl && failedSubjectIconUrl !== subjectIconUrl) {
    return (
      <div className={`relative shrink-0 ${wrapperClass}`} title={sourceName}>
        <Image
          src={subjectIconUrl}
          alt=""
          width={mainSize}
          height={mainSize}
          unoptimized
          onError={() => setFailedSubjectIconUrl(subjectIconUrl)}
          className={`${wrapperClass} rounded-md bg-[var(--surface-0)] object-contain`}
        />
        {sourceIcon && (
          <Image
            src={compactSourceIcon ?? sourceIcon}
            alt=""
            width={badgeSize}
            height={badgeSize}
            className={`absolute -bottom-1 -right-1 rounded border-2 border-[var(--surface-1)] bg-[var(--surface-1)] object-contain ${badgeClass}`}
          />
        )}
      </div>
    );
  }

  if (subjectIcon) {
    return (
      <div
        aria-hidden="true"
        className={`relative flex shrink-0 items-center justify-center rounded-md bg-sky-500/15 text-sky-400 ${wrapperClass}`}
        title={sourceName}
      >
        <IconRenderer
          value={subjectIcon}
          size={size === 'detail' ? 24 : 18}
          fallback={<CategoryIcon size={size === 'detail' ? 18 : 14} />}
        />
        {sourceIcon && (
          <Image
            src={compactSourceIcon ?? sourceIcon}
            alt=""
            width={badgeSize}
            height={badgeSize}
            className={`absolute -bottom-1 -right-1 rounded border-2 border-[var(--surface-1)] bg-[var(--surface-1)] object-contain ${badgeClass}`}
          />
        )}
      </div>
    );
  }

  if (sourceIcon) {
    return (
      <Image
        src={sourceIcon}
        alt=""
        title={sourceName}
        width={mainSize}
        height={mainSize}
        className={`${wrapperClass} shrink-0 rounded-md`}
      />
    );
  }

  return (
    <div
      title={sourceName}
      aria-label={sourceName}
      className={`${wrapperClass} flex shrink-0 items-center justify-center rounded-md bg-[var(--surface-2)] ${colorClass}`}
    >
      <CategoryIcon size={size === 'detail' ? 16 : 14} />
    </div>
  );
}

function WritebackStatus({ notification }: { notification: NotificationItem }) {
  const [status, setStatus] = useState(notification.syncState);
  const [retryable, setRetryable] = useState(false);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (status === 'synced') return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await fetch(
          `/api/notifications/writebacks?notificationId=${encodeURIComponent(notification.id)}`,
        );
        if (!response.ok) return;
        const result = await response.json();
        if (!cancelled) {
          setStatus(result.syncState);
          setRetryable(result.retryable === true);
        }
      } catch {
        // Keep the last durable state visible while the status endpoint is unavailable.
      }
    };
    void refresh();
    const interval = window.setInterval(() => void refresh(), 2_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [notification.id, status]);

  if (status === 'synced') return null;

  const retry = async () => {
    setRetrying(true);
    try {
      const response = await fetch('/api/notifications/writebacks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationIds: [notification.id] }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        toast.error('This provider update is not retryable');
        return;
      }
      setStatus('pending');
      toast.success('Provider update queued');
    } catch {
      toast.error('Could not retry provider update');
    } finally {
      setRetrying(false);
    }
  };

  return status === 'failed' && retryable ? (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        void retry();
      }}
      disabled={retrying}
      className="pointer-events-auto inline-flex items-center gap-1 rounded bg-red-900/30 px-1.5 py-0.5 text-xs text-red-300"
      aria-label="Retry failed provider update"
    >
      <RefreshCw size={10} className={retrying ? 'animate-spin' : ''} />
      Sync failed
    </button>
  ) : status === 'failed' ? (
    <span
      role="status"
      className="inline-flex items-center gap-1 rounded bg-red-900/30 px-1.5 py-0.5 text-xs text-red-300"
    >
      <XCircle size={10} />
      Provider update failed
    </span>
  ) : (
    <span
      role="status"
      className="inline-flex items-center gap-1 rounded bg-amber-900/30 px-1.5 py-0.5 text-xs text-amber-300"
    >
      <LoaderCircle size={10} className="animate-spin" />
      Provider update pending
    </span>
  );
}

const CURRENCY_FORMATTER = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});

function humanizeIdentifier(value: string): string {
  return value
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, character => character.toUpperCase())
    .replace(/\b(Ai|Api|Ci|Id|Pr|Url)\b/g, acronym => acronym.toUpperCase());
}

function formatCurrency(value: number): string {
  return CURRENCY_FORMATTER.format(value);
}

function getMetadataChips(
  presentation: NotificationPresentation,
  metadata: Record<string, unknown>,
): PresentationMetadataChip[] {
  const chips: PresentationMetadataChip[] = [];
  const configuredChips = presentation.metadataChips;

  if (Array.isArray(configuredChips)) {
    for (const chip of configuredChips) {
      if (chips.length === 4) break;

      if (typeof chip === 'string' && chip.trim()) {
        chips.push({ value: chip.trim() });
      } else if (
        chip &&
        typeof chip === 'object' &&
        typeof chip.value === 'string' &&
        chip.value.trim()
      ) {
        chips.push({
          label: typeof chip.label === 'string' ? chip.label : undefined,
          value: chip.value.trim(),
        });
      }
    }
  }

  if (
    chips.length === 0
    && presentation.subjectType
    && typeof presentation.entityNumber === 'number'
    && Number.isFinite(presentation.entityNumber)
  ) {
    chips.push({ value: `${humanizeIdentifier(presentation.subjectType)} #${presentation.entityNumber}` });
  }

  if (chips.length === 0 && presentation.reasonLabel) {
    chips.push({ value: presentation.reasonLabel });
  }

  const spent = typeof metadata.spent === 'number' && Number.isFinite(metadata.spent)
    ? metadata.spent
    : null;
  const budget = typeof metadata.budget === 'number' && Number.isFinite(metadata.budget)
    ? metadata.budget
    : typeof metadata.limit === 'number' && Number.isFinite(metadata.limit)
      ? metadata.limit
      : null;
  const ratio = typeof metadata.ratio === 'number' && Number.isFinite(metadata.ratio)
    ? metadata.ratio
    : spent !== null && budget !== null && budget > 0
      ? spent / budget
      : null;

  if (spent !== null && budget !== null && spent > budget) {
    chips.push({ value: `${formatCurrency(spent - budget)} over` });
  }
  if (ratio !== null) {
    chips.push({ value: `${Math.round(ratio * 100)}% used` });
  }
  if (
    typeof metadata.reviewerCount === 'number'
    && Number.isFinite(metadata.reviewerCount)
    && metadata.reviewerCount >= 0
  ) {
    chips.push({ value: `${metadata.reviewerCount} ${metadata.reviewerCount === 1 ? 'reviewer' : 'reviewers'}` });
  }
  if (
    typeof metadata.unreadCount === 'number'
    && Number.isFinite(metadata.unreadCount)
    && metadata.unreadCount >= 0
  ) {
    chips.push({ value: `${metadata.unreadCount} unread` });
  }
  if (Array.isArray(metadata.charges) && metadata.charges.length > 1) {
    chips.push({ value: `${metadata.charges.length} duplicate subscriptions` });
  }
  if (typeof metadata.dueDate === 'string' && metadata.dueDate.trim()) {
    chips.push({ label: 'Due', value: metadata.dueDate.trim() });
  }
  if (typeof metadata.connectorState === 'string' && metadata.connectorState.trim()) {
    chips.push({ label: 'Status', value: humanizeIdentifier(metadata.connectorState.trim()) });
  }

  return chips.slice(0, 4);
}

function useNotificationDisplay(notification: NotificationItem) {
  const providerFallback = useMemo(() => {
    const resolved = resolveNotificationProvider({
      id: notification.id,
      sourceId: notification.sourceId,
      connectorType: notification.connectorType,
      connectorInstanceId: notification.connectorInstanceId,
      title: notification.title,
      body: notification.body || undefined,
      level: notification.level,
      category: notification.category,
      templateKey: notification.templateKey || undefined,
      isRead: !isNotificationUnread(notification),
      isActionable: notification.isActionable,
      receivedAt: notification.receivedAt,
      hubProjectIds: [],
      tags: [],
      metadata: notification.metadata,
    } satisfies InboundNotification);
    return resolved?.presentation ?? null;
  }, [notification]);
  const presentation = {
    ...(providerFallback?.presentation ?? {}),
    ...(notification.presentation ?? {}),
  } as NotificationPresentation;
  const metadata = notification.metadata ?? {};
  const presentationSourceName = presentation.sourceName?.trim();
  const metadataSourceName = typeof metadata.sourceName === 'string'
    ? metadata.sourceName.trim()
    : null;
  const sourceName = presentationSourceName
    || metadataSourceName
    || NOTIFICATION_SOURCE_LABELS[notification.connectorType]
    || humanizeIdentifier(notification.connectorType)
    || 'Mission Control';
  const aiSummary = typeof metadata.aiSummary === 'string' ? metadata.aiSummary : null;
  const messageExcerpt = typeof metadata.messageExcerpt === 'string'
    && metadata.messageExcerpt.trim()
    ? metadata.messageExcerpt.trim()
    : null;
  const semanticType = notification.connectorType === 'rymessage'
    ? (
      typeof metadata.semanticType === 'string' && metadata.semanticType.trim()
        ? metadata.semanticType.trim()
        : typeof metadata.category === 'string' && metadata.category.trim()
          ? metadata.category.trim()
          : typeof metadata.actionType === 'string' && metadata.actionType.trim()
            ? metadata.actionType.trim()
            : null
    )
    : null;

  return {
    presentation,
    sourceName,
    displayTitle: providerFallback?.title || notification.title,
    displayBody: notification.connectorType === 'rymessage'
      ? messageExcerpt || providerFallback?.body || notification.body
      : aiSummary || (
        providerFallback && providerFallback.body !== undefined
          ? providerFallback.body
          : notification.body
      ),
    classificationLabel: semanticType
      ? formatNotificationTypeLabel(`rymessage.${semanticType}`)
      : formatNotificationCategoryLabel(notification.category),
    metadataChips: getMetadataChips(presentation, metadata),
    richContent: presentation.richContent,
  };
}

// ─── COMPONENT ──────────────────────────────────────────────────────────────

export function NotificationCard({
  notification,
  isSelected = false,
  compact = false,
  panel = false,
  onSelect,
  onMarkRead,
  onHandle,
  onSnooze,
  onMute,
  onExecuteAction,
}: NotificationCardProps) {
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [acceptedSourceActionFor, setAcceptedSourceActionFor] = useState<string | null>(null);
  const acceptedSourceAction = acceptedSourceActionFor === notification.id;
  const [confirmationAction, setConfirmationAction] = useState<NotificationAction | null>(null);
  const [promotion, setPromotion] = useState<React.ComponentProps<typeof RyMessagePromotionDialog>['seed'] | null>(null);
  const levelConfig = NOTIFICATION_LEVELS[notification.level] || NOTIFICATION_LEVELS.fyi;
  const LevelIcon = LEVEL_ICONS[notification.level] || Info;
  const CategoryIcon = CATEGORY_ICONS[notification.category] || CATEGORY_ICONS.system;
  const isUnread = isNotificationUnread(notification);
  const sourceIcon = NOTIFICATION_SOURCE_ICONS[notification.connectorType];
  const compactSourceIcon = getConnectorIconPath(notification.connectorType, 14) ?? sourceIcon;
  const {
    presentation,
    sourceName,
    displayTitle,
    displayBody,
    metadataChips,
    richContent,
    classificationLabel,
  } = useNotificationDisplay(notification);
  const presentationSubtitle = presentation.subtitle || null;
  const subjectIcon = presentation.subjectIcon?.trim() || undefined;
  const subjectIconUrl = presentation.subjectIconUrl?.trim() || undefined;
  const compactSecondaryText = notification.connectorType === 'rymessage'
    ? displayBody || richContent?.primaryText
    : null;
  const compactContextStats = notification.connectorType === 'rymessage'
    ? (richContent?.stats ?? []).filter(stat => (
        stat.label === 'Confidence'
        || (stat.label === 'Lifecycle' && stat.value !== 'Visible')
      )).slice(0, 2)
    : [];
  const taskUnavailable = notification.relatedTaskAvailability === 'unavailable';

  const primaryAction = useMemo(() =>
    notification.actions?.find(a => a.isPrimary),
    [notification.actions]
  );

  const secondaryActions = useMemo(() =>
    notification.actions?.filter(a => !a.isPrimary).slice(0, 3) || [],
    [notification.actions]
  );

  const aiSuggested = notification.aiSuggestedActionId;

  const executeInlineAction = async (
    action: NotificationAction,
    params?: Record<string, unknown>,
  ) => {
    if (!onExecuteAction) return;
    setPendingActionId(action.id);
    try {
      const result = params
        ? await onExecuteAction(action.id, params)
        : await onExecuteAction(action.id);
      if (result?.success === false) {
        toast.error(result.error || `${action.label} failed`);
      } else {
        const seed = result ? promotionSeed(result) : null;
        if (seed) {
          setPromotion(seed);
        } else if (
          (notification.connectorType === 'home-assistant'
            || notification.connectorType === 'paperclip')
          && action.requiresConfirmation
        ) {
          setAcceptedSourceActionFor(notification.id);
        }
        if (result?.result?.confirmation) {
          toast.success(result.result.confirmation);
        }
      }
    } catch {
      toast.error(`${action.label} failed`);
    } finally {
      setPendingActionId(null);
    }
  };

  const handleInlineAction = (
    action: NotificationAction,
    params?: Record<string, unknown>,
  ) => {
    if (action.requiresConfirmation) {
      setConfirmationAction(action);
      return;
    }
    void executeInlineAction(action, params);
  };

  return (
    <>
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      className={`
        group relative rounded-lg p-3 cursor-pointer transition-all duration-150
        bg-[var(--surface-1)] border-l-[3px] ${levelConfig.borderColor} border-y border-r border-y-[var(--border)]/40 border-r-[var(--border)]/40
        ${isSelected ? 'ring-1 ring-[var(--accent)]/50 bg-[var(--surface-2)]/40 shadow-lg shadow-black/30' : 'hover:bg-[var(--surface-2)]/50 hover:shadow-md hover:shadow-black/20'}
        ${isUnread ? 'shadow-[inset_0_0_0_1px_rgba(59,130,246,0.15)]' : 'opacity-60'}
      `}
    >
      {onSelect && (
        <button
          type="button"
          onClick={onSelect}
          aria-label={`Open ${displayTitle}`}
          aria-pressed={isSelected}
          className="absolute inset-0 z-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        />
      )}
      {/* Header row: source icon + title + level icon (top-right) */}
      <div className="pointer-events-none relative z-10 flex items-start gap-2.5">
        {/* Source icon */}
        <div className="flex-shrink-0 mt-0.5">
          <NotificationIdentity
            sourceIcon={sourceIcon}
            compactSourceIcon={compactSourceIcon}
            subjectIcon={subjectIcon}
            subjectIconUrl={subjectIconUrl}
            sourceName={sourceName}
            CategoryIcon={CategoryIcon}
            colorClass={levelConfig.color}
            size="card"
          />
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          {/* Title row */}
          <div className="flex items-center gap-1.5">
            {isUnread && (
              <div className="w-2 h-2 bg-blue-400 rounded-full flex-shrink-0 shadow-[0_0_4px_rgba(96,165,250,0.6)]" />
            )}
            <p className={`text-sm font-medium ${compact ? 'truncate' : 'line-clamp-2'} ${isUnread ? 'text-[var(--text-primary)] font-semibold' : 'text-[var(--text-secondary)]'}`}>
              {displayTitle}
            </p>
          </div>

          {/* Rich subtitle from presentation metadata */}
          {presentationSubtitle && (
            <p className="text-xs text-[var(--accent)] mt-0.5 truncate font-medium">
              {presentationSubtitle}
            </p>
          )}

          {(compact || panel) && compactSecondaryText && (
            <p className="mt-1 truncate text-xs leading-relaxed text-[var(--text-tertiary)]">
              {compactSecondaryText}
            </p>
          )}

          {/* Rows stay compact; full content belongs in the detail surface. */}
          {displayBody && !compact && (!richContent || notification.connectorType === 'rymessage') && (
            <p className="text-xs text-[var(--text-tertiary)] mt-1 leading-relaxed line-clamp-2">
              {displayBody}
            </p>
          )}

          {metadataChips.length > 0 && !compact && !richContent && (
            <div className="flex items-center gap-1.5 mt-2 flex-wrap" aria-label="Notification metadata">
              {metadataChips.map((chip, index) => (
                <span
                  key={`${chip.label || ''}-${chip.value}-${index}`}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-xs text-[var(--text-secondary)]"
                >
                  {chip.label && <span className="text-[var(--text-muted)]">{chip.label}:</span>}
                  {chip.value}
                </span>
              ))}
            </div>
          )}

          {richContent && !compact && !panel && <RichNotificationContent content={richContent} />}

          {/* Meta row: source + category + level + time */}
          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
            <span
              className="max-w-48 truncate text-xs font-medium text-[var(--text-secondary)]"
              title={sourceName}
            >
              {sourceName}
            </span>
            <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
            <span className="text-xs text-[var(--text-muted)] flex items-center gap-1">
              <CategoryIcon size={10} className="opacity-60" />
              {classificationLabel}
            </span>
            <span className={`inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded-md ${levelConfig.pillClass}`}>
              <LevelIcon size={10} />
              {levelConfig.label}
            </span>
            {compactContextStats.map(stat => (
              <span
                key={stat.label}
                className="text-xs text-[var(--text-muted)]"
                title={stat.label}
              >
                {stat.value}
              </span>
            ))}
            <span className="text-xs text-[var(--text-muted)]">
              {formatTimeAgo(notification.receivedAt)}
            </span>
            <WritebackStatus
              key={`${notification.id}:${notification.syncState}`}
              notification={notification}
            />
          </div>

          {taskUnavailable && !compact && (
            <div
              role="status"
              className="mt-2 flex items-center gap-1.5 text-xs text-amber-400"
            >
              <Unlink size={12} aria-hidden="true" />
              Related task is no longer available
            </div>
          )}
          {!compact && <RelatedTasks notification={notification} compact />}

          {/* Actions row — severity-colored buttons */}
          {!compact && (primaryAction || (!panel && secondaryActions.length > 0)) && (
            <div className="pointer-events-auto flex items-center gap-2 mt-2.5">
              {primaryAction && (
                <ActionButton
                  action={primaryAction}
                  isPrimary
                  levelConfig={levelConfig}
                  isAiSuggested={primaryAction.id === aiSuggested}
                  isLoading={pendingActionId === primaryAction.id}
                  disabled={pendingActionId !== null || (acceptedSourceAction && primaryAction.requiresConfirmation)}
                  onClick={() => void handleInlineAction(primaryAction)}
                />
              )}
              {!panel && secondaryActions.map(action => (
                action.actionType === 'remind_later' ? (
                  <RemindLaterButton
                    key={action.id}
                    action={action}
                    disabled={pendingActionId !== null || (acceptedSourceAction && action.requiresConfirmation)}
                    isLoading={pendingActionId === action.id}
                    onSelect={(duration) => void handleInlineAction(action, { duration })}
                  />
                ) : (
                  <ActionButton
                    key={action.id}
                    action={action}
                    levelConfig={levelConfig}
                    isAiSuggested={action.id === aiSuggested}
                    isLoading={pendingActionId === action.id}
                    disabled={pendingActionId !== null || (acceptedSourceAction && action.requiresConfirmation)}
                    onClick={() => void handleInlineAction(action)}
                  />
                )
              ))}
            </div>
          )}
        </div>

        {/* Top-right: Level severity icon (larger, color-coded) */}
        <div className={`flex-shrink-0 ${levelConfig.color}`}>
          <LevelIcon size={20} />
        </div>
      </div>

      {/* Bottom toolbar: read state, snooze, source controls, and disposition */}
      {!compact && !panel && (
      <div className="pointer-events-auto relative z-10 flex items-center gap-1 mt-2.5 pt-2 border-t border-[var(--border)]/50">
        {isUnread ? (
          <Tooltip content="Mark read">
            <button
              onClick={(e) => { e.stopPropagation(); onMarkRead?.(); }}
              aria-label="Mark notification as read"
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-blue-400 hover:bg-blue-900/20 transition-colors"
            >
              <Eye size={15} />
            </button>
          </Tooltip>
        ) : (
          <Tooltip content="Mark unread">
            <button
              onClick={(e) => { e.stopPropagation(); onMarkRead?.(); }}
              aria-label="Mark notification as unread"
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-blue-400 hover:bg-blue-900/20 transition-colors"
            >
              <EyeOff size={15} />
            </button>
          </Tooltip>
        )}
        <SnoozeMenu onSnooze={onSnooze} />
        {notification.connectorType === 'github-issues' && onMute && (
          <Tooltip content={notification.mutedAt ? 'Unmute' : 'Mute'}>
            <button
              onClick={(event) => { event.stopPropagation(); onMute(); }}
              aria-label={notification.mutedAt ? 'Unmute notification' : 'Mute notification'}
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-amber-400 hover:bg-amber-900/20 transition-colors"
            >
              <BellOff size={15} />
            </button>
          </Tooltip>
        )}
        <Tooltip content="Done — clear until new activity">
          <button
            onClick={(e) => { e.stopPropagation(); onHandle?.(); }}
            aria-label="Mark notification done"
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-emerald-400 hover:bg-emerald-900/20 transition-colors"
          >
            <Archive size={15} />
          </button>
        </Tooltip>
      </div>
      )}
      <NotificationActionConfirmation
        action={confirmationAction}
        notification={notification}
        onCancel={() => setConfirmationAction(null)}
        onConfirm={(input) => {
          const action = confirmationAction;
          setConfirmationAction(null);
          if (action) void executeInlineAction(action, input);
        }}
      />
    </motion.div>
    {promotion && <RyMessagePromotionDialog seed={promotion} onClose={() => setPromotion(null)} />}
    </>
  );
}

export interface NotificationDetailProps {
  notification: NotificationItem;
  onExecuteAction: (
    actionId: string,
    params?: Record<string, unknown>,
  ) => Promise<NotificationActionExecutionResult>;
  onMarkRead?: () => void | Promise<void>;
  onDismiss?: () => void | Promise<void>;
  onArchive?: () => void | Promise<void>;
  onSnooze?: (duration: string) => void | Promise<void>;
  onMute?: () => void | Promise<void>;
  onClose?: () => void;
  className?: string;
}

function HomeAssistantReleaseNotes({
  notification,
}: {
  notification: NotificationItem;
}) {
  const metadata = notification.metadata ?? {};
  const enabled = notification.connectorType === 'home-assistant'
    && metadata.haSource === 'updates'
    && metadata.supportsReleaseNotes === true;
  if (!enabled) return null;

  return (
    <HomeAssistantReleaseNotesLoader
      key={notification.id}
      notificationId={notification.id}
    />
  );
}

function HomeAssistantReleaseNotesLoader({
  notificationId,
}: {
  notificationId: string;
}) {
  const [requestKey, setRequestKey] = useState(0);
  const [state, setState] = useState<{
    status: 'loading' | 'loaded' | 'error';
    notes: string | null;
  }>({ status: 'loading', notes: null });

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/notifications/${encodeURIComponent(notificationId)}/release-notes`, {
      signal: controller.signal,
    })
      .then(async response => {
        if (!response.ok) throw new Error('Release notes request failed');
        const payload = await response.json() as { releaseNotes?: unknown };
        setState({
          status: 'loaded',
          notes: typeof payload.releaseNotes === 'string' && payload.releaseNotes.trim()
            ? payload.releaseNotes
            : null,
        });
      })
      .catch(error => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState({ status: 'error', notes: null });
      });

    return () => controller.abort();
  }, [notificationId, requestKey]);

  if (state.status === 'loaded' && !state.notes) return null;

  return (
    <section className="mt-5 border-t border-[var(--border)] pt-4" aria-labelledby="ha-release-notes-heading">
      <h3 id="ha-release-notes-heading" className="text-base font-semibold text-[var(--text-primary)]">
        What&apos;s changed
      </h3>
      {state.status === 'loading' && (
        <div className="mt-3 flex items-center gap-2 text-sm text-[var(--text-secondary)]" role="status">
          <LoaderCircle size={16} className="animate-spin" />
          Loading release notes…
        </div>
      )}
      {state.status === 'error' && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-[var(--text-secondary)]" role="alert">
          <span>Release notes couldn&apos;t be loaded.</span>
          <button
            type="button"
            onClick={() => {
              setState({ status: 'loading', notes: null });
              setRequestKey(key => key + 1);
            }}
            className="font-medium text-[var(--accent)] underline decoration-[var(--accent)]/50 underline-offset-2 hover:text-[var(--accent-soft)]"
          >
            Try again
          </button>
        </div>
      )}
      {state.status === 'loaded' && state.notes && (
        <div className="mt-3 max-w-[75ch] overflow-hidden text-[var(--text-secondary)]">
          <AssistantMarkdown>{state.notes}</AssistantMarkdown>
        </div>
      )}
    </section>
  );
}

export function NotificationDetail({
  notification,
  onExecuteAction,
  onMarkRead,
  onDismiss,
  onArchive,
  onSnooze,
  onMute,
  onClose,
  className = '',
}: NotificationDetailProps) {
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [acceptedSourceActionFor, setAcceptedSourceActionFor] = useState<string | null>(null);
  const acceptedSourceAction = acceptedSourceActionFor === notification.id;
  const [confirmationAction, setConfirmationAction] = useState<NotificationAction | null>(null);
  const [promotion, setPromotion] = useState<React.ComponentProps<typeof RyMessagePromotionDialog>['seed'] | null>(null);
  const levelConfig = NOTIFICATION_LEVELS[notification.level] || NOTIFICATION_LEVELS.fyi;
  const LevelIcon = LEVEL_ICONS[notification.level] || Info;
  const CategoryIcon = CATEGORY_ICONS[notification.category] || CATEGORY_ICONS.system;
  const sourceIcon = NOTIFICATION_SOURCE_ICONS[notification.connectorType];
  const compactSourceIcon = getConnectorIconPath(notification.connectorType, 16) ?? sourceIcon;
  const {
    presentation,
    sourceName,
    displayTitle,
    displayBody,
    metadataChips,
    richContent,
    classificationLabel,
  } = useNotificationDisplay(notification);
  const subjectIcon = presentation.subjectIcon?.trim() || undefined;
  const subjectIconUrl = presentation.subjectIconUrl?.trim() || undefined;
  const primaryAction = notification.actions?.find(action => action.isPrimary);
  const secondaryActions = notification.actions?.filter(action => !action.isPrimary).slice(0, 3) || [];
  const taskUnavailable = notification.relatedTaskAvailability === 'unavailable';

  const executeAction = async (
    action: NotificationAction,
    params?: Record<string, unknown>,
  ) => {
    setPendingActionId(action.id);
    try {
      const result = params
        ? await onExecuteAction(action.id, params)
        : await onExecuteAction(action.id);
      if (result.success) {
        const seed = promotionSeed(result);
        if (seed) {
          setPromotion(seed);
        } else if (
          result.result?.type !== 'create_task'
          && (notification.connectorType === 'home-assistant'
            || notification.connectorType === 'paperclip')
          && action.requiresConfirmation
        ) {
          setAcceptedSourceActionFor(notification.id);
        }
        if (result.result?.type !== 'create_task') {
          toast.success(
            result.result?.confirmation
            || (notification.connectorType === 'home-assistant'
              ? `${action.label} request accepted`
              : `${action.label} completed`),
          );
        }
      } else {
        toast.error(result.error || `${action.label} failed`);
      }
    } catch {
      toast.error(`${action.label} failed`);
    } finally {
      setPendingActionId(null);
    }
  };

  const handleAction = (
    action: NotificationAction,
    params?: Record<string, unknown>,
  ) => {
    if (action.requiresConfirmation) {
      setConfirmationAction(action);
      return;
    }
    void executeAction(action, params);
  };

  return (
    <>
    <div className={`flex min-h-0 flex-col bg-[var(--surface-1)] ${className}`}>
      <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <NotificationIdentity
            sourceIcon={sourceIcon}
            compactSourceIcon={compactSourceIcon}
            subjectIcon={subjectIcon}
            subjectIconUrl={subjectIconUrl}
            sourceName={sourceName}
            CategoryIcon={CategoryIcon}
            colorClass={levelConfig.color}
            size="detail"
          />
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[var(--text-secondary)]">{sourceName}</p>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {classificationLabel} · {formatTimeAgo(notification.receivedAt)}
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notification preview"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <div className="mb-3 flex items-center gap-2">
          <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs ${levelConfig.pillClass}`}>
            <LevelIcon size={11} />
            {levelConfig.label}
          </span>
          {isNotificationUnread(notification) && (
            <span className="text-xs font-medium text-blue-400">Unread</span>
          )}
          <WritebackStatus
            key={`${notification.id}:${notification.syncState}`}
            notification={notification}
          />
        </div>

        <h2 className="text-lg font-semibold leading-6 text-[var(--text-primary)]">
          {displayTitle}
        </h2>
        {presentation.subtitle && (
          <p className="mt-1 text-sm font-medium text-[var(--accent)]">{presentation.subtitle}</p>
        )}
        {displayBody && (
          <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[var(--text-secondary)]">
            {displayBody}
          </p>
        )}

        {metadataChips.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2" aria-label="Notification details">
            {metadataChips.map((chip, index) => (
              <span
                key={`${chip.label || ''}-${chip.value}-${index}`}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-xs text-[var(--text-secondary)]"
              >
                {chip.label && <span className="text-[var(--text-muted)]">{chip.label}:</span>}
                {chip.value}
              </span>
            ))}
          </div>
        )}

        {richContent && (
          <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface-0)] p-3">
            <RichNotificationContent content={richContent} />
          </div>
        )}

        {taskUnavailable && (
          <div
            role="status"
            className="mt-4 flex items-start gap-2 rounded-md border border-amber-800/40 bg-amber-950/20 px-3 py-2 text-sm text-amber-300"
          >
            <Unlink size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              The related task is no longer available. This notification remains for history,
              but task actions have been removed.
            </span>
          </div>
        )}
        <RelatedTasks notification={notification} />

        <HomeAssistantReleaseNotes notification={notification} />

        {(primaryAction || secondaryActions.length > 0) && (
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4">
            {primaryAction && (
              <ActionButton
                action={primaryAction}
                isPrimary
                levelConfig={levelConfig}
                isAiSuggested={primaryAction.id === notification.aiSuggestedActionId}
                isLoading={pendingActionId === primaryAction.id}
                disabled={pendingActionId !== null || (acceptedSourceAction && primaryAction.requiresConfirmation)}
                onClick={() => void handleAction(primaryAction)}
              />
            )}
            {secondaryActions.map(action => (
              action.actionType === 'remind_later' ? (
                <RemindLaterButton
                  key={action.id}
                  action={action}
                  disabled={pendingActionId !== null || (acceptedSourceAction && action.requiresConfirmation)}
                  isLoading={pendingActionId === action.id}
                  onSelect={(duration) => void handleAction(action, { duration })}
                />
              ) : (
                <ActionButton
                  key={action.id}
                  action={action}
                  levelConfig={levelConfig}
                  isAiSuggested={action.id === notification.aiSuggestedActionId}
                  isLoading={pendingActionId === action.id}
                  disabled={pendingActionId !== null || (acceptedSourceAction && action.requiresConfirmation)}
                  onClick={() => void handleAction(action)}
                />
              )
            ))}
          </div>
        )}
      </div>

      {(onMarkRead || onSnooze || onDismiss || onArchive || onMute) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] px-5 py-3">
          {onMarkRead && (
            <button
              type="button"
              onClick={() => void onMarkRead()}
              className="rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              {isNotificationUnread(notification) ? 'Mark read' : 'Mark unread'}
            </button>
          )}
          <SnoozeMenu onSnooze={onSnooze} label />
          {notification.connectorType === 'github-issues' && onMute && (
            <button
              type="button"
              onClick={() => void onMute()}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-[var(--text-muted)] transition-colors hover:bg-amber-900/20 hover:text-amber-400"
            >
              <BellOff size={13} />
              {notification.mutedAt ? 'Unmute' : 'Mute'}
            </button>
          )}
          {onArchive && (
            <button
              type="button"
              onClick={() => void onArchive()}
              title="Clear from the inbox; new source activity can bring it back"
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-secondary)]"
            >
              <Archive size={13} />
              Done
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={() => void onDismiss()}
              title="Remove as irrelevant; future source activity will not bring it back"
              className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-[var(--text-muted)] transition-colors hover:bg-red-900/20 hover:text-red-400"
            >
              <X size={13} />
              Dismiss
            </button>
          )}
        </div>
      )}
      <NotificationActionConfirmation
        action={confirmationAction}
        notification={notification}
        onCancel={() => setConfirmationAction(null)}
        onConfirm={(input) => {
          const action = confirmationAction;
          setConfirmationAction(null);
          if (action) void executeAction(action, input);
        }}
      />
    </div>
    {promotion && <RyMessagePromotionDialog seed={promotion} onClose={() => setPromotion(null)} />}
    </>
  );
}

const TONE_CLASSES: Record<NotificationPresentationTone, string> = {
  neutral: 'bg-[var(--surface-2)] border-[var(--border)] text-[var(--text-secondary)]',
  info: 'bg-blue-900/20 border-blue-800/30 text-blue-400',
  warning: 'bg-amber-900/20 border-amber-800/30 text-amber-400',
  danger: 'bg-red-900/20 border-red-800/30 text-red-400',
  success: 'bg-emerald-900/20 border-emerald-800/30 text-emerald-400',
};

const PROGRESS_CLASSES: Record<NotificationPresentationTone, string> = {
  neutral: 'bg-slate-500',
  info: 'bg-blue-500',
  warning: 'bg-amber-500',
  danger: 'bg-red-500',
  success: 'bg-emerald-500',
};

const TONE_TEXT_CLASSES: Record<NotificationPresentationTone, string> = {
  neutral: 'text-[var(--text-secondary)]',
  info: 'text-blue-400',
  warning: 'text-amber-400',
  danger: 'text-red-400',
  success: 'text-emerald-400',
};

function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function RichNotificationContent({ content }: { content: NotificationRichContent }) {
  const progressTone = content.progress?.tone || 'neutral';
  const progressMax = content.progress?.max && content.progress.max > 0
    ? content.progress.max
    : 1;
  const progressPercent = content.progress
    ? Math.min(100, Math.max(0, (content.progress.value / progressMax) * 100))
    : 0;

  return (
    <div className="mt-1.5 space-y-1.5">
      {(content.primaryText || content.secondaryText) && (
        <div className="space-y-1 text-xs">
          {content.primaryText && (
            <p className="whitespace-pre-wrap break-words font-medium leading-5 text-[var(--text-secondary)]">
              {content.primaryText}
            </p>
          )}
          {content.secondaryText && (
            <p className="whitespace-pre-wrap break-words leading-5 text-[var(--text-muted)]">
              {content.secondaryText}
            </p>
          )}
        </div>
      )}
      {content.progress && (
        <>
          <div className="relative h-1.5 rounded-full bg-[var(--surface-2)] overflow-hidden">
            <div
              className={`absolute inset-y-0 left-0 rounded-full transition-all duration-300 ${PROGRESS_CLASSES[progressTone]}`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className={`font-medium ${TONE_TEXT_CLASSES[progressTone]}`}>
              {content.progress.label}
            </span>
            {content.footerText && (
              <span className="text-[var(--text-muted)]">{content.footerText}</span>
            )}
          </div>
        </>
      )}
      {content.stats && content.stats.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap">
          {content.stats.map((stat, index) => (
            <span
              key={`${stat.label || ''}-${stat.value}-${index}`}
              className={`inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded-md border font-medium ${TONE_CLASSES[stat.tone || 'neutral']}`}
            >
              {!stat.label && <DollarSign size={10} />}
              {stat.label ? `${stat.label}: ${stat.value}` : stat.value}
            </span>
          ))}
        </div>
      )}
      {!content.progress && content.footerText && (
        <p className="break-words text-xs leading-5 text-[var(--text-muted)]">
          {content.footerText}
        </p>
      )}
      {content.links?.filter(link => isSafeExternalUrl(link.url)).map(link => (
        <a
          key={`${link.label}-${link.url}`}
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-[var(--accent)] hover:underline mt-0.5 mr-3"
          onClick={(event) => event.stopPropagation()}
        >
          <ExternalLink size={10} />
          {link.label}
        </a>
      ))}
    </div>
  );
}

// ─── SNOOZE MENU ────────────────────────────────────────────────────────────

const SNOOZE_OPTIONS = [
  { label: '30 min', value: '30m' },
  { label: '1 hour', value: '1h' },
  { label: '4 hours', value: '4h' },
  { label: 'Tomorrow', value: '1d' },
  { label: '3 days', value: '3d' },
  { label: '1 week', value: '1w' },
];

function SnoozeMenu({
  onSnooze,
  label = false,
}: {
  onSnooze?: (duration: string) => void | Promise<void>;
  label?: boolean;
}) {
  const [open, setOpen] = useState(false);

  if (!onSnooze) return null;

  return (
    <div className="relative flex items-center">
      <Tooltip content="Snooze">
        <button
          onClick={(e) => { e.stopPropagation(); setOpen(v => !v); }}
          aria-label="Snooze notification"
          className={label
            ? 'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-[var(--text-muted)] transition-colors hover:bg-amber-900/20 hover:text-amber-400'
            : 'p-1.5 rounded-md text-[var(--text-muted)] hover:text-amber-400 hover:bg-amber-900/20 transition-colors'
          }
        >
          <Clock size={15} />
          {label && <span>Snooze</span>}
        </button>
      </Tooltip>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -4 }}
            transition={{ duration: 0.12 }}
            className="absolute right-0 top-full mt-1 z-50 bg-[var(--surface-1)] border border-[var(--border)] rounded-lg shadow-xl shadow-black/40 py-1 min-w-[120px]"
          >
            {SNOOZE_OPTIONS.map(opt => (
              <button
                key={opt.value}
                onClick={(e) => { e.stopPropagation(); onSnooze(opt.value); setOpen(false); }}
                className="w-full text-left px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] transition-colors"
              >
                {opt.label}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const REMIND_LATER_OPTIONS = [
  { label: 'In 15 minutes', value: '15m' },
  { label: 'In 1 hour', value: '1h' },
  { label: 'Tomorrow morning', value: 'tomorrow_morning' },
] as const;

function RemindLaterButton({
  action,
  disabled,
  isLoading,
  onSelect,
}: {
  action: NotificationAction;
  disabled: boolean;
  isLoading: boolean;
  onSelect: (duration: typeof REMIND_LATER_OPTIONS[number]['value']) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          setOpen(value => !value);
        }}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:cursor-wait disabled:opacity-60"
      >
        {isLoading ? <LoaderCircle size={13} className="animate-spin" /> : <Clock size={13} />}
        {action.label}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -4 }}
            transition={{ duration: 0.12 }}
            role="menu"
            className="absolute left-0 top-full z-50 mt-1 min-w-40 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] py-1 shadow-xl shadow-black/40"
          >
            {REMIND_LATER_OPTIONS.map(option => (
              <button
                key={option.value}
                type="button"
                role="menuitem"
                onClick={(event) => {
                  event.stopPropagation();
                  setOpen(false);
                  onSelect(option.value);
                }}
                className="w-full px-3 py-1.5 text-left text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
              >
                {option.label}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}


function ActionButton({
  action,
  isPrimary = false,
  levelConfig,
  isAiSuggested = false,
  isLoading = false,
  disabled = false,
  onClick,
}: {
  action: NotificationAction;
  isPrimary?: boolean;
  levelConfig?: { buttonClass: string };
  isAiSuggested?: boolean;
  isLoading?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const Icon = ACTION_ICONS[action.actionType] || ArrowRight;

  const variantClasses = action.variant === 'danger'
    ? 'border border-red-500/30 bg-red-950/30 text-red-300 hover:bg-red-900/40 hover:text-red-200'
    : isPrimary
      ? (levelConfig?.buttonClass || 'bg-[var(--accent)] text-white hover:bg-blue-500 shadow-sm shadow-blue-900/30')
      : 'bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]/80 border border-[var(--border)]';

  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      disabled={disabled}
      className={`
        relative inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md transition-all duration-100 cursor-pointer
        ${variantClasses}
        ${isAiSuggested ? 'ring-1 ring-purple-500/40' : ''}
        disabled:cursor-wait disabled:opacity-60
      `}
    >
      {isLoading ? <LoaderCircle size={12} className="animate-spin" /> : <Icon size={12} />}
      <span>
        {isLoading && action.actionType === 'restart_home_assistant'
          ? 'Restarting…'
          : action.actionType === 'create_task'
            ? `${action.label.replace(/…$/, '')}…`
            : action.label}
      </span>
      {action.opensExternal && <ExternalLink size={9} className="opacity-60" />}
      {isAiSuggested && (
        <span className="absolute -top-1.5 -right-1.5 flex items-center gap-0.5 text-[9px] bg-purple-900/60 text-purple-300 px-1 py-0 rounded-full border border-purple-700/40">
          <Sparkles size={7} />
          AI
        </span>
      )}
    </button>
  );
}
