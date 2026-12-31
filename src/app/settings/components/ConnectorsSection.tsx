'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { motion } from 'motion/react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  Plug, RefreshCw, Trash2, Loader2, Shield, Circle,
  Plus, AlertTriangle, FolderOpen, Zap, Save, Activity,
  Clock, Check, CheckCircle2, X, XCircle, RotateCcw,
  Eye, EyeOff, History, Bot, Copy, Power, Settings2, BellRing, Wrench,
} from 'lucide-react';
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  staggerContainer, fadeSlideUp,
} from '@/lib/motion';
import type { ConnectorConfig, SourceList } from './types';
import {
  getConnectorDisplayName,
  isFinanceConnectorType,
  isSourceListSelected,
} from './types';
import { ConnectorBrandIcon } from './ConnectorBrandIcon';
import {
  ConnectionStatus,
  type ConnectorHealthState,
} from './ConnectionStatus';
import { useConnectorHealth } from './useConnectorHealth';
import { SyncHealthBanner } from './SyncHealthBanner';
import { LabelHealthPanel } from './LabelHealthPanel';
import { OwlActionTypesSettings } from './OwlActionTypesSettings';
import { isMicroStatusSyncEnabled } from '@/lib/micro-status';
import { getConnectorNameUpdate } from '@/lib/connectors/display-name';
import {
  LEGACY_SCOUT_SETTINGS,
  SCOUT_SOURCE_TYPES,
  parseScoutSettings,
  type ScoutConnectorSettings,
  type ScoutSourceType,
} from '@/lib/connectors/scout/settings';
import { WorkTodoBridgePanel } from './WorkTodoBridgePanel';
import { defaultTyrionBridgeUrlForEnvironment } from '@/lib/connectors/monarch-money/constants';
import { FinanceConnectionWarning } from '@/components/finance/FinanceConnectionWarning';
import { ConnectorPushRules } from '@/components/settings/ConnectorPushRules';
import { AttributionPolicyReadiness } from './AttributionPolicyReadiness';
import {
  ConnectorClassificationBadge,
  ConnectorDataHandlingEditor,
} from './ConnectorDataClassification';
import { connectorBaselineClassification } from '@/lib/connectors/data-classification';
import {
  ConnectorActionFooter,
  ConnectorModalFooterContext,
} from './ConnectorModalFooter';

const SYNC_MODE_OPTIONS = [
  { value: 'poll', label: 'Polling' },
  { value: 'webhook', label: 'Webhook' },
  { value: 'manual', label: 'Manual Only' },
];

const POLL_INTERVAL_OPTIONS = [
  { value: 1, label: '1 min' },
  { value: 5, label: '5 min' },
  { value: 10, label: '10 min' },
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '60 min' },
];

const CAPABILITY_KEYS = ['read', 'write', 'delete', 'sync', 'lists', 'subtasks', 'tags', 'tagWriteBack'];
const LOCKED_CAPABILITIES = new Set(['read', 'sync', 'lists', 'subtasks']);
const TOGGLEABLE_CAPABILITIES = CAPABILITY_KEYS.filter(k => !LOCKED_CAPABILITIES.has(k));
const SCOUT_SOURCE_LABELS: Record<ScoutSourceType, string> = {
  email: 'Email',
  teams: 'Teams',
  meeting: 'Meetings',
  planner: 'Planner',
  'cross-source': 'Cross-source',
};

export type ConnectorSettingsTab = 'general' | 'sources' | 'notifications' | 'access' | 'advanced';

type ConnectorTabDefinition = {
  id: ConnectorSettingsTab;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
};

const CONNECTOR_TABS: Record<ConnectorSettingsTab, ConnectorTabDefinition> = {
  general: { id: 'general', label: 'General', icon: Settings2 },
  sources: { id: 'sources', label: 'Sources', icon: FolderOpen },
  notifications: { id: 'notifications', label: 'Alerts & rules', icon: BellRing },
  access: { id: 'access', label: 'Access & data', icon: Shield },
  advanced: { id: 'advanced', label: 'Advanced', icon: Wrench },
};

const CONNECTOR_TYPES_WITH_SOURCE_TABS = new Set([
  'github-issues',
  'home-assistant',
]);

const CONNECTOR_TYPES_WITH_NOTIFICATION_TABS = new Set([
  'github-issues',
  'home-assistant',
]);

function usesDefaultConnectorPanel(type: string) {
  return type !== 'scout'
    && type !== 'microsoft-todo-work'
    && type !== 'home-assistant'
    && type !== 'rymessage';
}

function getConnectorTabs(
  connector: ConnectorConfig,
  sourceLists: SourceList[],
): ConnectorTabDefinition[] {
  const tabs: ConnectorSettingsTab[] = ['general'];
  if (
    CONNECTOR_TYPES_WITH_SOURCE_TABS.has(connector.type)
    || (usesDefaultConnectorPanel(connector.type) && sourceLists.length > 0)
  ) {
    tabs.push('sources');
  }
  if (CONNECTOR_TYPES_WITH_NOTIFICATION_TABS.has(connector.type)) {
    tabs.push('notifications');
  }
  tabs.push('access');
  if (
    usesDefaultConnectorPanel(connector.type)
  ) {
    tabs.push('advanced');
  }
  return tabs.map(tab => CONNECTOR_TABS[tab]);
}

function asSettingsRecord(settings: unknown): Record<string, unknown> {
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    return settings as Record<string, unknown>;
  }
  if (typeof settings === 'string') {
    try {
      const parsed = JSON.parse(settings);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

// --- Connectors Section ----------------------------------------------------

function ConnectorsSection({
  connectors, sourceLists, loading, syncingConnectorIds, queuedSyncConnectorIds, onToggle, onSync, onDelete, onUpdate, onPurgeSourceList, onAdd, selectedConnector, onSelect,
  selectedTab = 'general', onTabChange, deletedConnectors, onRestore, onPermanentDelete, onTested,
}: {
  connectors: ConnectorConfig[];
  sourceLists: SourceList[];
  loading: boolean;
  syncingConnectorIds: ReadonlySet<string>;
  queuedSyncConnectorIds: ReadonlySet<string>;
  onToggle: (id: string, enabled: boolean) => void;
  onSync: (id?: string) => void;
  onDelete: (id: string) => void;
  onUpdate: (id: string, updates: Partial<ConnectorConfig>) => Promise<void>;
  onPurgeSourceList: (connectorId: string, sourceListId: string) => Promise<void>;
  onAdd: () => void;
  selectedConnector: string | null;
  onSelect: (id: string | null) => void;
  selectedTab?: ConnectorSettingsTab;
  onTabChange?: (tab: ConnectorSettingsTab) => void;
  deletedConnectors: ConnectorConfig[];
  onRestore: (id: string) => void;
  onPermanentDelete: (id: string) => void;
  /** Called after a manual "Test Connection" click so the connector list (and its
   * connection badge) refreshes with the latest test outcome. */
  onTested?: () => void | Promise<void>;
}) {
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [footerTarget, setFooterTarget] = useState<HTMLDivElement | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{ open: boolean; title: string; message: string; confirmLabel: string; variant: 'danger' | 'warning'; onConfirm: () => void }>({ open: false, title: '', message: '', confirmLabel: '', variant: 'danger', onConfirm: () => {} });
  const { getHealthState, refreshHealth } = useConnectorHealth(connectors);
  const selected = selectedConnector
    ? connectors.find(connector => connector.id === selectedConnector) ?? null
    : null;
  const selectedSourceLists = selected
    ? sourceLists.filter(sourceList => sourceList.connectorInstanceId === selected.id)
    : [];
  const selectedTabs = selected ? getConnectorTabs(selected, selectedSourceLists) : [];
  const activeTab = selectedTabs.some(tab => tab.id === selectedTab)
    ? selectedTab
    : selectedTabs[0]?.id ?? 'general';

  useEffect(() => {
    if (selected && activeTab !== selectedTab) {
      onTabChange?.(activeTab);
    }
  }, [activeTab, onTabChange, selected, selectedTab]);

  useEffect(() => {
    if (!loading && selectedConnector && !selected) {
      onSelect(null);
    }
  }, [loading, onSelect, selected, selectedConnector]);

  return (
    <>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-xl font-semibold text-[var(--text-primary)]">Connectors</h2>
          <p className="text-sm text-[var(--text-tertiary)] mt-1">
            Each connector syncs tasks and/or alerts.
          </p>
        </div>
        <motion.button
          onClick={onAdd}
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.97 }}
          className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-500 font-medium flex items-center gap-2 shadow-md shadow-blue-900/20"
        >
          <Plus size={14} /> Add Connector
        </motion.button>
      </div>

      <SyncHealthBanner />

      {loading ? (
        <div className="flex items-center justify-center gap-2 text-[var(--text-muted)] py-12">
          <Loader2 size={18} className="animate-spin" />
          <span className="text-sm">Loading connectors...</span>
        </div>
      ) : connectors.length === 0 ? (
        <motion.div {...fadeSlideUp} className="bg-[var(--surface-1)] border border-dashed border-[var(--border-strong)] rounded-xl p-10 text-center">
          <Plug size={32} className="mx-auto text-[var(--text-muted)] mb-3" />
          <p className="text-base text-[var(--text-tertiary)] mb-1">No connectors configured</p>
          <p className="text-sm text-[var(--text-muted)]">Click &quot;Add Connector&quot; to get started.</p>
        </motion.div>
      ) : (
        <div className="@container">
          <motion.div
            variants={staggerContainer}
            initial="hidden"
            animate="show"
            className="grid grid-cols-1 gap-3 @min-[720px]:grid-cols-2"
            role="list"
            aria-label="Configured connectors"
          >
            {connectors.map(conn => {
              const isSyncing = syncingConnectorIds.has(conn.id);
              const isQueued = queuedSyncConnectorIds.has(conn.id);
              const connSourceLists = sourceLists.filter(sl => sl.connectorInstanceId === conn.id);
              const healthState = getHealthState(conn);
              const displayName = getConnectorDisplayName(conn);
              const syncLabel = isQueued
                ? `${displayName} sync queued`
                : isSyncing
                  ? `${displayName} sync in progress`
                  : `Sync ${displayName}`;

              return (
                <motion.div
                  key={conn.id}
                  variants={fadeSlideUp}
                  layout
                  role="listitem"
                  className={`flex min-h-36 flex-col overflow-hidden rounded-xl border bg-[var(--surface-1)] transition-colors ${
                    !conn.enabled ? 'border-[var(--border)] opacity-60' :
                    selectedConnector === conn.id ? 'border-blue-500/40 ring-1 ring-blue-500/20' : 'border-[var(--border)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="flex flex-1 items-start gap-3 px-4 py-4">
                    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      conn.enabled ? 'bg-[var(--surface-2)]' : 'bg-[var(--surface-2)] opacity-50'
                    }`}>
                      <ConnectorBrandIcon type={conn.type} size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="min-w-0 truncate text-sm font-medium text-[var(--text-primary)]">{displayName}</span>
                        <ConnectionStatus connector={conn} healthState={healthState} />
                        <ConnectorClassificationBadge
                          classification={
                            conn.dataClassification?.effective
                            ?? connectorBaselineClassification(conn.type)
                          }
                        />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
                        {conn.enabled ? (
                          conn.type === 'scout' ? (
                            <>
                              <span className="flex items-center gap-1"><Zap size={10} /> MCP push</span>
                              <span>{connSourceLists.length} source{connSourceLists.length !== 1 ? 's' : ''}</span>
                            </>
                          ) : (
                            <>
                              <span className="flex items-center gap-1"><Clock size={10} /> {conn.syncMode}</span>
                              {conn.pollIntervalMinutes && <span>Every {conn.pollIntervalMinutes}min</span>}
                              <span>{connSourceLists.length} source{connSourceLists.length !== 1 ? 's' : ''}</span>
                            </>
                          )
                        ) : (
                          <span>Paused -- enable to {conn.type === 'scout' ? 'accept pushes' : 'activate syncing'}</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => onSelect(conn.id)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <Settings2 size={13} />
                      Configure
                    </button>
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/settings/sync-history?source=${encodeURIComponent(conn.id)}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        title={`View ${displayName} sync history`}
                        aria-label={`View ${displayName} sync history`}
                      >
                        <History size={13} />
                      </Link>
                      {conn.enabled && conn.type !== 'scout' && (
                        <button
                          type="button"
                          onClick={() => onSync(conn.id)}
                          disabled={isSyncing || isQueued}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border)] transition-colors hover:bg-[var(--surface-2)] disabled:opacity-50"
                          title={syncLabel}
                          aria-label={syncLabel}
                        >
                          {isQueued ? (
                            <Clock size={13} className="text-amber-400" />
                          ) : (
                            <RefreshCw size={13} className={isSyncing ? 'animate-spin text-blue-400' : 'text-[var(--text-muted)]'} />
                          )}
                        </button>
                      )}
                      <label className="relative inline-flex h-9 cursor-pointer items-center">
                        <input
                          type="checkbox"
                          checked={conn.enabled}
                          onChange={e => onToggle(conn.id, e.target.checked)}
                          className="peer sr-only"
                          aria-label={`${conn.enabled ? 'Disable' : 'Enable'} ${displayName} connector`}
                        />
                        <span className="h-5 w-9 rounded-full bg-[var(--surface-3)] after:absolute after:left-[2px] after:top-[10px] after:h-4 after:w-4 after:rounded-full after:bg-white after:content-[''] after:transition-transform peer-checked:bg-blue-600 peer-checked:after:translate-x-full" />
                      </label>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </motion.div>
        </div>
      )}

      {/* Recently Deleted */}
      {deletedConnectors.length > 0 && (
        <div className="mt-8">
          <h3 className="text-sm font-semibold text-[var(--text-tertiary)] uppercase tracking-wide mb-3 flex items-center gap-2">
            <Trash2 size={12} />
            Recently Deleted
          </h3>
          <p className="text-xs text-[var(--text-muted)] mb-3">
            Deleted connectors are kept for 7 days. Tasks and source lists remain in the database until permanently removed.
          </p>
          <div className="space-y-2">
            {deletedConnectors.map(conn => {
              const daysSinceDelete = conn.deletedAt
                ? Math.floor((Date.now() - new Date(conn.deletedAt).getTime()) / (1000 * 60 * 60 * 24))
                : 0;
              const daysRemaining = Math.max(0, 7 - daysSinceDelete);

              return (
                <div
                  key={conn.id}
                  className="flex items-center justify-between rounded-lg border border-red-900/30 bg-red-950/20 px-4 py-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="opacity-40">
                      <ConnectorBrandIcon type={conn.type} size={18} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm text-[var(--text-secondary)] truncate">{getConnectorDisplayName(conn)}</div>
                      <div className="text-xs text-[var(--text-muted)]">
                        Deleted {conn.deletedAt ? new Date(conn.deletedAt).toLocaleDateString() : 'recently'}
                        {daysRemaining > 0 && ` · ${daysRemaining}d until permanent removal`}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      onClick={() => onRestore(conn.id)}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600/30 transition-colors flex items-center gap-1.5"
                    >
                      <RotateCcw size={11} />
                      Restore
                    </motion.button>
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      onClick={() => {
                        setConfirmDialog({
                          open: true,
                          title: 'Permanently delete connector?',
                          message: `Permanently delete "${getConnectorDisplayName(conn)}"? This cannot be undone.`,
                          confirmLabel: 'Delete Forever',
                          variant: 'danger',
                          onConfirm: () => {
                            setConfirmDialog((d) => ({ ...d, open: false }));
                            onPermanentDelete(conn.id);
                          },
                        });
                      }}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600/20 text-red-400 hover:bg-red-600/30 transition-colors flex items-center gap-1.5"
                    >
                      <Trash2 size={11} />
                      Delete Forever
                    </motion.button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDialog.open}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmLabel={confirmDialog.confirmLabel}
        confirmVariant={confirmDialog.variant}
        onConfirm={confirmDialog.onConfirm}
        onCancel={() => setConfirmDialog((d) => ({ ...d, open: false }))}
      />

      <Dialog.Root
        open={Boolean(selected)}
        onOpenChange={open => {
          if (!open) {
            setConfirmDelete(null);
            onSelect(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="mc-overlay-backdrop fixed inset-0 z-50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
          {selected && (
            <Dialog.Content className="fixed left-1/2 top-1/2 z-50 grid h-[94dvh] w-[96vw] max-w-[1480px] -translate-x-1/2 -translate-y-1/2 grid-rows-[auto_auto_minmax(0,1fr)_auto] overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-0)] shadow-2xl focus:outline-none sm:h-[90dvh] sm:w-[94vw]">
              <header className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-4 py-4 sm:px-6">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-2)]">
                    <ConnectorBrandIcon type={selected.type} size={24} />
                  </span>
                  <div className="min-w-0">
                    <Dialog.Title className="truncate text-lg font-semibold text-[var(--text-primary)]">
                      {getConnectorDisplayName(selected)}
                    </Dialog.Title>
                    <Dialog.Description className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                      <ConnectionStatus
                        connector={selected}
                        healthState={getHealthState(selected)}
                      />
                      <span>{selected.type}</span>
                      <span aria-hidden="true">·</span>
                      <span>{selected.enabled ? 'Enabled' : 'Paused'}</span>
                    </Dialog.Description>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {selected.enabled && selected.type !== 'scout' && (
                    <button
                      type="button"
                      onClick={() => onSync(selected.id)}
                      disabled={syncingConnectorIds.has(selected.id) || queuedSyncConnectorIds.has(selected.id)}
                      className="hidden h-9 items-center gap-2 rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-2)] disabled:opacity-50 sm:inline-flex"
                    >
                      {queuedSyncConnectorIds.has(selected.id) ? (
                        <Clock size={13} className="text-amber-400" />
                      ) : (
                        <RefreshCw size={13} className={syncingConnectorIds.has(selected.id) ? 'animate-spin' : ''} />
                      )}
                      {queuedSyncConnectorIds.has(selected.id)
                        ? 'Queued'
                        : syncingConnectorIds.has(selected.id)
                          ? 'Syncing...'
                          : 'Sync now'}
                    </button>
                  )}
                  <label className="relative inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <span className="hidden sm:inline">{selected.enabled ? 'Enabled' : 'Paused'}</span>
                    <input
                      type="checkbox"
                      checked={selected.enabled}
                      onChange={event => onToggle(selected.id, event.target.checked)}
                      className="peer sr-only"
                    />
                    <span className="relative h-5 w-9 rounded-full bg-[var(--surface-3)] after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-blue-600 peer-checked:after:translate-x-full" />
                  </label>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close connector settings"
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <X size={18} />
                    </button>
                  </Dialog.Close>
                </div>
              </header>

              <div
                role="tablist"
                aria-label={`${getConnectorDisplayName(selected)} settings`}
                className="flex min-w-0 gap-1 overflow-x-auto border-b border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 sm:px-6"
              >
                {selectedTabs.map(tab => {
                  const Icon = tab.icon;
                  const current = tab.id === activeTab;
                  const tabIndex = selectedTabs.findIndex(candidate => candidate.id === tab.id);
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={current}
                      aria-controls={`connector-tab-${tab.id}`}
                      id={`connector-tab-trigger-${tab.id}`}
                      onClick={() => onTabChange?.(tab.id)}
                      onKeyDown={event => {
                        const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
                        if (!keys.includes(event.key)) return;
                        event.preventDefault();
                        const nextIndex = event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? selectedTabs.length - 1
                            : (tabIndex + (event.key === 'ArrowRight' ? 1 : -1) + selectedTabs.length)
                              % selectedTabs.length;
                        const nextTab = selectedTabs[nextIndex];
                        onTabChange?.(nextTab.id);
                        document.getElementById(`connector-tab-trigger-${nextTab.id}`)?.focus();
                      }}
                      className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        current
                          ? 'bg-blue-500/15 text-blue-300'
                          : 'text-[var(--text-tertiary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon size={14} />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div
                id={`connector-tab-${activeTab}`}
                role="tabpanel"
                aria-labelledby={`connector-tab-trigger-${activeTab}`}
                className="min-h-0 overflow-y-auto overscroll-contain"
              >
                <ConnectorModalFooterContext.Provider value={footerTarget}>
                  <ConnectorEditPanel
                    connector={selected}
                    sourceLists={selectedSourceLists}
                    onUpdate={onUpdate}
                    onPurgeSourceList={onPurgeSourceList}
                    onDelete={onDelete}
                    confirmDelete={confirmDelete}
                    setConfirmDelete={setConfirmDelete}
                    healthState={getHealthState(selected)}
                    onHealthRefresh={refreshHealth}
                    onTested={onTested}
                    activeTab={activeTab}
                  />
                </ConnectorModalFooterContext.Provider>
              </div>

              <footer className="flex min-h-16 items-center gap-3 border-t border-[var(--border)] bg-[var(--surface-1)] px-4 py-3 sm:px-6">
                <div ref={setFooterTarget} className="min-w-0 flex-1" />
                <Dialog.Close asChild>
                  <button
                    type="button"
                    className="ml-auto h-9 rounded-lg border border-[var(--border)] px-4 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-2)]"
                  >
                    Cancel
                  </button>
                </Dialog.Close>
              </footer>
            </Dialog.Content>
          )}
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

// --- Scout Connector Panel -------------------------------------------------

function ScoutEditPanel({
  connector, sourceLists, onUpdate, onDelete, confirmDelete, setConfirmDelete,
}: {
  connector: ConnectorConfig;
  sourceLists: SourceList[];
  onUpdate: (id: string, updates: Partial<ConnectorConfig>) => Promise<void>;
  onDelete: (id: string) => void;
  confirmDelete: string | null;
  setConfirmDelete: (id: string | null) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState<ScoutConnectorSettings>(
    () => parseScoutSettings(connector.settings, LEGACY_SCOUT_SETTINGS),
  );
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [worker, setWorker] = useState<{
    id: string;
    name: string;
    enabled: boolean;
    capabilities?: {
      scout?: {
        sourceTypes: string[];
        actions: string[];
        triggerTypes: string[];
        protectedCredentialStorage: boolean;
      };
    };
    providerConfig?: {
      scout?: {
        protocolVersion: string;
        skillVersion: string;
        onboarding: {
          status: 'pending_registration' | 'pending_approval' | 'approved' | 'claimed' | 'rejected';
        };
        connectivity: {
          scoutToMissionControl: string;
          missionControlToScout: string;
          detail?: string;
        };
        client?: { name: string; version: string };
        lastSeenAt?: string;
      };
    };
  } | null>(null);
  const [workerLoading, setWorkerLoading] = useState(true);
  const [workerBusy, setWorkerBusy] = useState(false);
  const [workerError, setWorkerError] = useState('');
  const [setupPrompt, setSetupPrompt] = useState('');
  const [promptCopied, setPromptCopied] = useState(false);
  const scoutWorker = worker?.providerConfig?.scout;
  const onboardingStatus = scoutWorker?.onboarding.status;

  const mcpSnippet = JSON.stringify({
    'mission-control': {
      type: 'streamable-http',
      url: 'https://mission-control.example/api/mcp',
    },
  }, null, 2);

  function handleCopy() {
    navigator.clipboard.writeText(mcpSnippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  useEffect(() => {
    let cancelled = false;
    fetch('/api/hub-projects?includeHidden=true')
      .then(async response => {
        if (!response.ok) throw new Error('Failed to load projects');
        return response.json() as Promise<{ projects?: Array<{ id: string; name: string }> }>;
      })
      .then(data => {
        if (!cancelled) setProjects(data.projects || []);
      })
      .catch(() => {
        if (!cancelled) setProjects([]);
      })
      .finally(() => {
        if (!cancelled) setProjectsLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const refreshWorker = async () => {
      try {
        const response = await fetch(
          `/api/scout/worker?connectorId=${encodeURIComponent(connector.id)}`,
          { cache: 'no-store' },
        );
        const body = await response.json() as {
          worker?: NonNullable<typeof worker> | null;
          error?: string;
        };
        if (!response.ok) throw new Error(body.error || 'Failed to load Scout work pickup');
        if (!cancelled) {
          setWorker(body.worker ?? null);
          setWorkerError('');
        }
      } catch (error) {
        if (!cancelled) {
          setWorkerError(error instanceof Error ? error.message : 'Failed to load Scout work pickup');
        }
      } finally {
        if (!cancelled) setWorkerLoading(false);
      }
    };
    void refreshWorker();
    const interval = window.setInterval(() => void refreshWorker(), 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [connector.id]);

  function updateDraft(updates: Partial<ScoutConnectorSettings>) {
    setDraft(current => ({ ...current, ...updates }));
    setDirty(true);
    setSaved(false);
    setSaveError('');
  }

  function toggleSource(sourceType: ScoutSourceType) {
    updateDraft({
      allowedSourceTypes: draft.allowedSourceTypes.includes(sourceType)
        ? draft.allowedSourceTypes.filter(value => value !== sourceType)
        : [...draft.allowedSourceTypes, sourceType],
    });
  }

  async function handleSave() {
    setSaving(true);
    setSaveError('');
    try {
      await onUpdate(connector.id, {
        settings: {
          ...asSettingsRecord(connector.settings),
          ...draft,
        },
      });
      setDirty(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Failed to save Scout settings');
    } finally {
      setSaving(false);
    }
  }

  async function configureWorker() {
    setWorkerBusy(true);
    setWorkerError('');
    setSetupPrompt('');
    try {
      const response = await fetch('/api/scout/worker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connectorId: connector.id,
          action: 'generate-setup',
        }),
      });
      const body = await response.json() as {
        worker?: NonNullable<typeof worker>;
        setupPrompt?: string;
        error?: string;
      };
      if (!response.ok || !body.worker || !body.setupPrompt) {
        throw new Error(body.error || 'Failed to load the Scout setup prompt');
      }

      setWorker(body.worker);
      setSetupPrompt(body.setupPrompt);
    } catch (error) {
      setWorkerError(error instanceof Error ? error.message : 'Failed to load the Scout setup prompt');
    } finally {
      setWorkerBusy(false);
    }
  }

  async function reviewWorker(action: 'approve' | 'reject') {
    setWorkerBusy(true);
    setWorkerError('');
    try {
      const response = await fetch('/api/scout/worker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectorId: connector.id, action }),
      });
      const body = await response.json() as {
        worker?: NonNullable<typeof worker>;
        error?: string;
      };
      if (!response.ok || !body.worker) {
        throw new Error(body.error || `Failed to ${action} Scout registration`);
      }
      setWorker(body.worker);
      if (action === 'reject') setSetupPrompt('');
    } catch (error) {
      setWorkerError(
        error instanceof Error ? error.message : `Failed to ${action} Scout registration`,
      );
    } finally {
      setWorkerBusy(false);
    }
  }

  async function disableWorker() {
    setWorkerBusy(true);
    setWorkerError('');
    try {
      const response = await fetch('/api/scout/worker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connectorId: connector.id,
          action: 'disable',
        }),
      });
      const body = await response.json() as {
        worker?: NonNullable<typeof worker> | null;
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || 'Failed to disable Scout work pickup');
      setWorker(body.worker ?? null);
      setSetupPrompt('');
    } catch (error) {
      setWorkerError(error instanceof Error ? error.message : 'Failed to disable Scout work pickup');
    } finally {
      setWorkerBusy(false);
    }
  }

  async function copySetupPrompt() {
    try {
      await navigator.clipboard.writeText(setupPrompt);
      setPromptCopied(true);
      setTimeout(() => setPromptCopied(false), 2000);
    } catch {
      setWorkerError('The setup prompt could not be copied. Select the prompt and copy it manually.');
    }
  }

  return (
    <div className="border-t border-[var(--border-subtle)] px-4 py-4 bg-[var(--surface-0)]">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left Column: About & MCP Config */}
        <div className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block">
              Landing Mode
            </label>
            <Select
              value={draft.landingMode}
              disabled={saving}
              onValueChange={value => updateDraft({
                landingMode: value as ScoutConnectorSettings['landingMode'],
              })}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="direct">Direct — create tasks immediately</SelectItem>
                <SelectItem value="triage">Triage — review every item</SelectItem>
                <SelectItem value="hybrid">Hybrid — route by confidence</SelectItem>
              </SelectContent>
            </Select>
            {draft.landingMode === 'hybrid' && (
              <div className="mt-3">
                <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span>Direct-push confidence</span>
                  <span className="tabular-nums">{Math.round(draft.hybridConfidenceThreshold * 100)}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={draft.hybridConfidenceThreshold}
                  disabled={saving}
                  onChange={event => updateDraft({
                    hybridConfidenceThreshold: Number(event.target.value),
                  })}
                  className="w-full accent-[var(--accent)]"
                  aria-label="Hybrid direct-push confidence threshold"
                />
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Items below this confidence go to Triage.
                </p>
              </div>
            )}
          </div>

          <div>
            <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block">How It Works</label>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Scout is a <strong>push-only</strong> AI agent connector. It scans your M365 environment
              (email, Teams, meetings, Planner) and pushes curated action items into Mission Control
              via MCP. No polling — tasks arrive as Scout finds them.
            </p>
          </div>

          <div>
            <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block">
              MCP Config Snippet
            </label>
            <p className="text-xs text-[var(--text-muted)] mb-2">
              Add this to your MCP client config (e.g. Copilot, Claude Desktop, etc.):
            </p>
            <div className="relative">
              <pre className="bg-[var(--surface-2)] border border-[var(--border-subtle)] rounded-lg p-3 text-xs font-mono text-[var(--text-secondary)] overflow-x-auto whitespace-pre">
                {mcpSnippet}
              </pre>
              <button
                onClick={handleCopy}
                className="absolute top-2 right-2 px-2 py-1 text-xs font-medium rounded bg-[var(--surface-3)] hover:bg-[var(--surface-4)] text-[var(--text-muted)] hover:text-[var(--text-secondary)] border border-[var(--border-subtle)] transition-colors"
              >
                {copied ? '✓ Copied' : 'Copy'}
              </button>
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block flex items-center gap-1.5">
              <Shield size={10} /> Capabilities
            </label>
            <div className="flex flex-wrap gap-1.5">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[12px] font-medium rounded-full bg-green-900/30 text-green-400 border border-green-800/40">
                <Check size={10} /> Push ingest
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[12px] font-medium rounded-full bg-green-900/30 text-green-400 border border-green-800/40">
                <Check size={10} /> Auto-tagging
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[12px] font-medium rounded-full bg-green-900/30 text-green-400 border border-green-800/40">
                <Check size={10} /> Dedup / cross-link
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[12px] font-medium rounded-full bg-zinc-800/50 text-zinc-500 border border-zinc-700/40">
                <X size={10} /> Write-back
              </span>
            </div>
          </div>
        </div>

        {/* Right Column: Source Lists & Status */}
        <div className="space-y-4">
          <div>
            <h4 className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-2">
              Allowed Sources
            </h4>
            <div className="grid grid-cols-2 gap-2">
              {SCOUT_SOURCE_TYPES.map(sourceType => (
                <label
                  key={sourceType}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] px-2.5 py-2 text-xs text-[var(--text-secondary)]"
                >
                  <input
                    type="checkbox"
                    checked={draft.allowedSourceTypes.includes(sourceType)}
                    disabled={saving}
                    onChange={() => toggleSource(sourceType)}
                    className="accent-[var(--accent)]"
                  />
                  {SCOUT_SOURCE_LABELS[sourceType]}
                </label>
              ))}
            </div>
            {draft.allowedSourceTypes.length === 0 && (
              <p className="mt-2 text-xs text-amber-400">All incoming Scout items will be skipped.</p>
            )}
          </div>

          <div>
            <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block">
              Default Project
            </label>
            <Select
              value={draft.autoProjectId || 'none'}
              onValueChange={value => updateDraft({ autoProjectId: value === 'none' ? null : value })}
              disabled={projectsLoading || saving}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder={projectsLoading ? 'Loading projects...' : 'No default project'} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No default project</SelectItem>
                {projects.map(project => (
                  <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Used when Scout does not provide a suggested project.
            </p>
          </div>

          <div>
            <h4 className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-2 flex items-center gap-1.5">
              <Zap size={10} /> Source Lists
            </h4>
            <div className="space-y-1.5">
              {sourceLists.map(sl => (
                <div key={sl.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] px-2.5 py-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 size={12} className="text-emerald-400 shrink-0" />
                    <span className="truncate text-xs text-[var(--text-primary)]">{sl.name}</span>
                    <span className="rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[9px] uppercase tracking-[0.08em] text-[var(--accent)] font-medium">
                      {sl.type}
                    </span>
                    <span className="text-xs text-[var(--text-muted)] tabular-nums ml-auto">{sl.taskCount}</span>
                  </div>
                </div>
              ))}
              {sourceLists.length === 0 && (
                <p className="text-xs text-[var(--text-muted)] italic">Source lists are auto-created on first push</p>
              )}
            </div>
          </div>

          {/* Connector metadata */}
          <div className="pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--text-muted)] space-y-1">
            <div>Mode: <code className="bg-[var(--surface-2)] px-1 py-0.5 rounded">push-only (MCP)</code></div>
            <div>Created: {new Date(connector.createdAt).toLocaleDateString()}</div>
            <div>ID: <code className="bg-[var(--surface-2)] px-1 py-0.5 rounded">{connector.id}</code></div>
          </div>
        </div>
      </div>

      <section className="mt-6 border-t border-[var(--border-subtle)] pt-5" aria-labelledby="scout-work-pickup-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--surface-2)] text-[var(--text-secondary)]">
                <Bot size={15} />
              </span>
              <div>
                <h4 id="scout-work-pickup-heading" className="text-sm font-semibold text-[var(--text-primary)]">
                  Delegated work pickup
                </h4>
                <p className="mt-0.5 text-xs leading-5 text-[var(--text-muted)]">
                  Let a scheduled Scout automation claim confirmed work from Mission Control.
                  Pickup happens on Scout&apos;s schedule, not immediately.
                </p>
              </div>
            </div>
          </div>
          {workerLoading ? (
            <span className="inline-flex min-h-9 items-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 size={13} className="animate-spin" />
              Checking worker
            </span>
          ) : (
            <div className="flex flex-wrap gap-2">
              {onboardingStatus === 'pending_approval' && (
                <>
                  <button
                    type="button"
                    disabled={workerBusy}
                    onClick={() => void reviewWorker('approve')}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[var(--accent-600)] px-3 text-xs font-medium text-white hover:bg-[var(--accent-500)] disabled:opacity-50"
                  >
                    {workerBusy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                    Approve registration
                  </button>
                  <button
                    type="button"
                    disabled={workerBusy}
                    onClick={() => void reviewWorker('reject')}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-red-800/60 px-3 text-xs font-medium text-red-300 hover:bg-red-950/40 disabled:opacity-50"
                  >
                    <X size={13} />
                    Reject
                  </button>
                </>
              )}
              {worker?.enabled && (
                <button
                  type="button"
                  disabled={workerBusy}
                  onClick={() => void disableWorker()}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-2)] disabled:opacity-50"
                >
                  <Power size={13} />
                  Disable pickup
                </button>
              )}
              <button
                type="button"
                disabled={workerBusy}
                onClick={() => void configureWorker()}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-2)] disabled:opacity-50"
              >
                {workerBusy ? <Loader2 size={13} className="animate-spin" /> : <Bot size={13} />}
                {worker ? 'Restart onboarding' : 'Generate onboarding prompt'}
              </button>
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 font-medium ${
            worker?.enabled
              ? 'border-emerald-800/50 bg-emerald-900/20 text-emerald-300'
              : 'border-[var(--border)] bg-[var(--surface-1)] text-[var(--text-muted)]'
          }`}>
            <Circle size={7} fill="currentColor" />
            {worker?.enabled
              ? 'Ready for delegated work'
              : onboardingStatus === 'pending_approval'
                ? 'Approval required'
                : onboardingStatus === 'approved'
                  ? 'Waiting for credential claim'
                  : onboardingStatus === 'pending_registration'
                    ? 'Waiting for Scout registration'
                    : onboardingStatus === 'rejected'
                      ? 'Registration rejected'
                      : 'Not configured'}
          </span>
          {worker?.enabled && (
            <span className="text-[var(--text-muted)]">
              Last contact: {scoutWorker?.lastSeenAt
                ? new Date(scoutWorker.lastSeenAt).toLocaleString()
                : 'waiting for the first identity check'}. Scheduled polling remains
              the guaranteed pickup path.
            </span>
          )}
        </div>

        {onboardingStatus === 'pending_approval' && worker?.capabilities?.scout && (
          <div className="mt-4 rounded-xl border border-amber-700/40 bg-amber-950/20 p-4">
            <div className="flex items-start gap-3">
              <Shield size={16} className="mt-0.5 shrink-0 text-amber-300" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-amber-100">
                  Review Scout&apos;s requested access
                </p>
                <p className="mt-1 max-w-3xl text-xs leading-5 text-amber-100/80">
                  {scoutWorker?.client
                    ? `${scoutWorker.client.name} ${scoutWorker.client.version} `
                    : 'This Scout runtime '}
                  verified outbound connectivity and confirmed protected MCP credential storage.
                  Mission Control cannot directly wake Scout; its schedule remains the recovery path.
                </p>
                <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-amber-200/70">Sources</dt>
                    <dd className="mt-0.5 text-amber-50">
                      {worker.capabilities.scout.sourceTypes.join(', ')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-amber-200/70">Actions</dt>
                    <dd className="mt-0.5 text-amber-50">
                      {worker.capabilities.scout.actions.join(', ')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-amber-200/70">Triggers</dt>
                    <dd className="mt-0.5 text-amber-50">
                      {worker.capabilities.scout.triggerTypes.join(', ')}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        )}

        {setupPrompt && (
          <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[var(--text-secondary)]">Scout onboarding prompt</p>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Contains a temporary registration token, never the durable MCP credential.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSetupPrompt('')}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-2)]"
                >
                  <EyeOff size={13} />
                  Hide
                </button>
                <button
                  type="button"
                  onClick={() => void copySetupPrompt()}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-2)]"
                >
                  {promptCopied ? <Check size={13} /> : <Copy size={13} />}
                  {promptCopied ? 'Copied' : 'Copy prompt'}
                </button>
              </div>
            </div>
            <textarea
              readOnly
              value={setupPrompt}
              aria-label="Scout automation setup prompt"
              className="mt-3 min-h-64 w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-0)] p-3 font-mono text-xs leading-5 text-[var(--text-secondary)] outline-none selection:bg-[var(--accent-500)]/30"
            />
          </div>
        )}

        {workerError && (
          <p role="alert" className="mt-3 text-xs text-red-400">{workerError}</p>
        )}
      </section>

      {/* Footer */}
      <ConnectorActionFooter>
        <div>
          <p className="text-xs text-[var(--text-muted)]">
            Disable the toggle above to reject future Scout pushes.
          </p>
          {saveError && <p className="mt-1 text-xs text-red-400">{saveError}</p>}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleSave}
            disabled={!dirty || saving}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50 transition-colors flex items-center gap-1.5"
          >
            {saving ? <Loader2 size={11} className="animate-spin" /> : saved ? <Check size={11} /> : <Save size={11} />}
            {saving ? 'Saving...' : saved ? 'Saved' : 'Save Settings'}
          </button>
          {confirmDelete === connector.id ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-red-400">Remove Scout connector?</span>
              <button onClick={() => onDelete(connector.id)}
                className="px-2 py-1 text-xs font-medium rounded bg-red-900/40 hover:bg-red-900/60 text-red-400 border border-red-800/40">
                Remove
              </button>
              <button onClick={() => setConfirmDelete(null)}
                className="px-2 py-1 text-xs font-medium rounded bg-[var(--surface-2)] hover:bg-[var(--surface-3)] text-[var(--text-secondary)] border border-[var(--border)]">
                Cancel
              </button>
            </div>
          ) : (
            <button onClick={(e) => { e.stopPropagation(); setConfirmDelete(connector.id); }}
              className="p-1.5 rounded-md hover:bg-red-900/20 text-[var(--text-muted)] hover:text-red-400 transition-colors"
              title="Remove connector">
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </ConnectorActionFooter>
    </div>
  );
}

type ConnectorEditPanelProps = {
  connector: ConnectorConfig;
  sourceLists: SourceList[];
  onUpdate: (id: string, updates: Partial<ConnectorConfig>) => Promise<void>;
  onPurgeSourceList: (connectorId: string, sourceListId: string) => Promise<void>;
  onDelete: (id: string) => void;
  confirmDelete: string | null;
  setConfirmDelete: (id: string | null) => void;
  healthState?: ConnectorHealthState;
  onHealthRefresh: (id: string) => void;
  onTested?: () => void | Promise<void>;
  activeTab?: ConnectorSettingsTab;
};

function GitHubConnectorEditPanel(props: ConnectorEditPanelProps) {
  return <DefaultConnectorEditPanel {...props} variant="github" />;
}

function FinanceConnectorEditPanel(props: ConnectorEditPanelProps) {
  return <DefaultConnectorEditPanel {...props} variant="finance" />;
}

function DocumentIntelligenceConnectorEditPanel(props: ConnectorEditPanelProps) {
  return <DefaultConnectorEditPanel {...props} variant="document-intelligence" />;
}

function RyMessageConnectorEditPanel({
  connector,
  onUpdate,
  onDelete,
  confirmDelete,
  setConfirmDelete,
  onTested,
}: ConnectorEditPanelProps) {
  const initial = asSettingsRecord(connector.settings);
  const [name, setName] = useState(getConnectorDisplayName(connector));
  const [baseUrl, setBaseUrl] = useState(
    typeof initial.companionBaseUrl === 'string' ? initial.companionBaseUrl : '',
  );
  const [trustedOrigin, setTrustedOrigin] = useState(
    typeof initial.trustedMissionControlOrigin === 'string'
      ? initial.trustedMissionControlOrigin
      : '',
  );
  const [trustedTaskOrigins, setTrustedTaskOrigins] = useState(
    Array.isArray(initial.trustedTaskOrigins)
      ? initial.trustedTaskOrigins.filter(
          (origin): origin is string => typeof origin === 'string',
        ).join('\n')
      : '',
  );
  const [credentialEnv, setCredentialEnv] = useState(
    typeof initial.credentialEnv === 'string'
      ? initial.credentialEnv
      : 'RYMESSAGE_COMPANION_ACTION_FEED_TOKEN',
  );
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; details?: string; error?: string } | null>(null);
  const [testedFingerprint, setTestedFingerprint] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');

  const settings = {
    ...initial,
    mode: 'companion',
    companionBaseUrl: baseUrl.trim().replace(/\/+$/, ''),
    trustedMissionControlOrigin: trustedOrigin.trim().replace(/\/+$/, ''),
    trustedTaskOrigins: trustedTaskOrigins
      .split(/[\n,]/)
      .map(origin => origin.trim())
      .filter(Boolean),
    credentialEnv: credentialEnv.trim() || 'RYMESSAGE_COMPANION_ACTION_FEED_TOKEN',
  };
  const fingerprint = JSON.stringify({
    companionBaseUrl: settings.companionBaseUrl,
    trustedMissionControlOrigin: settings.trustedMissionControlOrigin,
    trustedTaskOrigins: settings.trustedTaskOrigins,
    credentialEnv: settings.credentialEnv,
  });
  const initialFingerprint = JSON.stringify({
    companionBaseUrl: typeof initial.companionBaseUrl === 'string'
      ? initial.companionBaseUrl.replace(/\/+$/, '')
      : '',
    trustedMissionControlOrigin: typeof initial.trustedMissionControlOrigin === 'string'
      ? initial.trustedMissionControlOrigin.replace(/\/+$/, '')
      : '',
    trustedTaskOrigins: Array.isArray(initial.trustedTaskOrigins)
      ? initial.trustedTaskOrigins.filter(
          (origin): origin is string => typeof origin === 'string',
        )
      : [],
    credentialEnv: typeof initial.credentialEnv === 'string'
      ? initial.credentialEnv
      : 'RYMESSAGE_COMPANION_ACTION_FEED_TOKEN',
  });
  const connectionChanged = fingerprint !== initialFingerprint;
  const canSave = Boolean(name.trim())
    && Boolean(settings.companionBaseUrl)
    && Boolean(settings.trustedMissionControlOrigin)
    && (!connectionChanged || testedFingerprint === fingerprint);

  function updateConnection(setter: (value: string) => void, value: string) {
    setter(value);
    setTestResult(null);
    setTestedFingerprint(null);
    setSaveError('');
  }

  async function test() {
    setTesting(true);
    setTestResult(null);
    try {
      const response = await fetch('/api/connectors/test-pre-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'rymessage', connectorId: connector.id, settings }),
      });
      const data = await response.json() as { success?: boolean; details?: string; error?: string };
      const successful = response.ok && data.success === true;
      setTestResult({ ...data, success: successful });
      setTestedFingerprint(successful ? fingerprint : null);
      await onTested?.();
    } catch {
      setTestResult({ success: false, error: 'Connection test request failed' });
      setTestedFingerprint(null);
    } finally {
      setTesting(false);
    }
  }

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setSaveError('');
    try {
      await onUpdate(connector.id, {
        name: name.trim(),
        syncMode: 'poll',
        settings,
      });
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Failed to save connector');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border-t border-[var(--border)] bg-[var(--surface-0)]/50 px-4 py-5">
      <div className="grid gap-4 lg:grid-cols-2">
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Instance name
          <input value={name} onChange={event => { setName(event.target.value); setSaveError(''); }}
            className="input-glow mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none" />
        </label>
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Companion base URL
          <input type="url" value={baseUrl} onChange={event => updateConnection(setBaseUrl, event.target.value)}
            className="input-glow mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none" />
        </label>
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Mission Control trusted origin
          <input type="url" value={trustedOrigin} onChange={event => updateConnection(setTrustedOrigin, event.target.value)}
            className="input-glow mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none" />
          <span className="mt-1 block font-normal text-[var(--text-tertiary)]">Exact provisioned origin; no path, query, or fragment.</span>
        </label>
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Trusted task-link origins
          <textarea
            value={trustedTaskOrigins}
            onChange={event => updateConnection(setTrustedTaskOrigins, event.target.value)}
            placeholder={'https://github.com\nhttps://tasks.example.com'}
            rows={2}
            className="input-glow mt-1 w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <span className="mt-1 block font-normal text-[var(--text-tertiary)]">Optional. One exact HTTP(S) origin per line.</span>
        </label>
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Bearer credential environment variable
          <input value={credentialEnv} spellCheck={false} onChange={event => updateConnection(setCredentialEnv, event.target.value)}
            className="input-glow mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 font-mono text-sm text-[var(--text-primary)] focus:outline-none" />
          <span className="mt-1 block font-normal text-[var(--text-tertiary)]">Must be set in both web and worker runtimes.</span>
        </label>
      </div>

      <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] p-3 text-xs leading-5 text-[var(--text-tertiary)]">
        The bearer value is never stored here. Stop Companion before provisioning or rotating the principal, then update the environment variable in both Mission Control runtimes.
      </div>

      {testResult && (
        <div role="status" className={`mt-4 rounded-lg border p-3 text-sm ${
          testResult.success
            ? 'border-emerald-800/40 bg-emerald-950/30 text-emerald-300'
            : 'border-red-800/40 bg-red-950/30 text-red-300'
        }`}>
          {testResult.success ? testResult.details || 'Connection succeeded' : testResult.error || 'Connection failed'}
        </div>
      )}
      {saveError && <p role="alert" className="mt-3 text-sm text-red-400">{saveError}</p>}
      {connectionChanged && testedFingerprint !== fingerprint && (
        <p className="mt-3 text-xs text-amber-300">Test the updated connection before saving.</p>
      )}

      <ConnectorActionFooter>
        <div>
          {confirmDelete === connector.id ? (
            <div className="flex items-center gap-2">
              <button onClick={() => onDelete(connector.id)} className="rounded bg-red-900/40 px-3 py-2 text-xs font-medium text-red-300">Confirm remove</button>
              <button onClick={() => setConfirmDelete(null)} className="px-2 py-2 text-xs text-[var(--text-secondary)]">Cancel</button>
            </div>
          ) : (
            <button onClick={() => setConfirmDelete(connector.id)} className="px-2 py-2 text-xs text-red-400 hover:text-red-300">Remove connector</button>
          )}
        </div>
        <div className="flex gap-2">
          <button onClick={test} disabled={testing || !settings.companionBaseUrl || !settings.trustedMissionControlOrigin}
            className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm text-[var(--text-secondary)] disabled:opacity-50">
            {testing ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />}
            Test connection
          </button>
          <button onClick={save} disabled={saving || !canSave}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50">
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            Save changes
          </button>
        </div>
      </ConnectorActionFooter>
    </div>
  );
}

function HomeAssistantConnectorEditPanel({
  connector,
  sourceLists,
  onUpdate,
  onDelete,
  confirmDelete,
  setConfirmDelete,
  onTested,
  activeTab,
}: ConnectorEditPanelProps) {
  const initial = asSettingsRecord(connector.settings);
  const initialSources = asSettingsRecord(initial.sources);
  const initialDelivery = asSettingsRecord(initial.outboundDelivery);
  const initialActions = asSettingsRecord(initial.actions);
  const source = (key: string) => asSettingsRecord(initialSources[key]);
  const [name, setName] = useState(getConnectorDisplayName(connector));
  const [baseUrl, setBaseUrl] = useState(
    typeof initial.baseUrl === 'string' ? initial.baseUrl : 'http://homeassistant.local:8123',
  );
  const [accessToken, setAccessToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [pollInterval, setPollInterval] = useState(connector.pollIntervalMinutes || 5);
  const [sources, setSources] = useState({
    integrationHealth: source('integrationHealth').enabled !== false,
    entityAlerts: source('entityAlerts').enabled !== false,
    updates: source('updates').enabled !== false,
    persistentNotifications: source('persistentNotifications').enabled !== false,
    repairs: source('repairs').enabled !== false,
  });
  const [criticalUpdates, setCriticalUpdates] = useState(
    Array.isArray(source('updates').criticalEntityPatterns)
      ? (source('updates').criticalEntityPatterns as string[]).join(', ')
      : '',
  );
  const [criticalPersistent, setCriticalPersistent] = useState(
    Array.isArray(source('persistentNotifications').criticalNotificationPatterns)
      ? (source('persistentNotifications').criticalNotificationPatterns as string[]).join(', ')
      : '',
  );
  const [actionsEnabled, setActionsEnabled] = useState(initialActions.enabled === true);
  const [updatePush, setUpdatePush] = useState<'immediate' | 'daily_summary' | 'off'>(
    initialDelivery.updatePush === 'immediate' || initialDelivery.updatePush === 'off'
      ? initialDelivery.updatePush
      : 'daily_summary',
  );
  const [dailySummaryTime, setDailySummaryTime] = useState(
    typeof initialDelivery.dailySummaryTime === 'string' ? initialDelivery.dailySummaryTime : '08:00',
  );
  const [immediateCriticalUpdates, setImmediateCriticalUpdates] = useState(initialDelivery.immediateCriticalUpdates !== false);
  const [immediateIntegrationFailures, setImmediateIntegrationFailures] = useState(initialDelivery.immediateIntegrationFailures !== false);
  const [immediateActionNeededRepairs, setImmediateActionNeededRepairs] = useState(initialDelivery.immediateActionNeededRepairs !== false);
  const [immediateUrgentEntityAlerts, setImmediateUrgentEntityAlerts] = useState(initialDelivery.immediateUrgentEntityAlerts !== false);
  const [immediateCriticalPersistent, setImmediateCriticalPersistent] = useState(initialDelivery.immediateCriticalPersistentNotifications !== false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    details?: string;
    error?: string;
    sources?: Record<string, { available?: boolean; count?: number; error?: string }>;
  } | null>(null);
  const [testedConnectionFingerprint, setTestedConnectionFingerprint] = useState<string | null>(null);

  function markDirty() {
    setDirty(true);
    setSaveError('');
  }

  const patternList = (value: string) => value.split(',').map(item => item.trim()).filter(Boolean);
  const settings = {
    ...initial,
    schemaVersion: 2,
    baseUrl: baseUrl.trim().replace(/\/+$/, ''),
    sources: {
      ...initialSources,
      integrationHealth: { ...source('integrationHealth'), enabled: sources.integrationHealth },
      entityAlerts: { ...source('entityAlerts'), enabled: sources.entityAlerts },
      updates: {
        ...source('updates'),
        enabled: sources.updates,
        criticalEntityPatterns: patternList(criticalUpdates),
      },
      persistentNotifications: {
        ...source('persistentNotifications'),
        enabled: sources.persistentNotifications,
        criticalNotificationPatterns: patternList(criticalPersistent),
      },
      repairs: { ...source('repairs'), enabled: sources.repairs },
    },
    actions: { ...initialActions, enabled: actionsEnabled },
    outboundDelivery: {
      ...initialDelivery,
      updatePush,
      dailySummaryTime,
      immediateCriticalUpdates,
      immediateIntegrationFailures,
      immediateActionNeededRepairs,
      immediateUrgentEntityAlerts,
      immediateCriticalPersistentNotifications: immediateCriticalPersistent,
    },
  };
  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, '');
  const initialSourceEnabled = {
    integrationHealth: source('integrationHealth').enabled !== false,
    entityAlerts: source('entityAlerts').enabled !== false,
    updates: source('updates').enabled !== false,
    persistentNotifications: source('persistentNotifications').enabled !== false,
    repairs: source('repairs').enabled !== false,
  };
  const sourcesChanged = Object.entries(sources).some(
    ([key, enabled]) => initialSourceEnabled[key as keyof typeof initialSourceEnabled] !== enabled,
  );
  const connectionChanged = normalizedBaseUrl !== (
    typeof initial.baseUrl === 'string' ? initial.baseUrl.replace(/\/+$/, '') : ''
  ) || Boolean(accessToken.trim()) || sourcesChanged;
  const connectionFingerprint = JSON.stringify({
    baseUrl: normalizedBaseUrl,
    accessToken: accessToken.trim() || 'stored',
    sources,
  });
  const connectionTestCurrent = !connectionChanged
    || (testResult?.success === true && testedConnectionFingerprint === connectionFingerprint);
  const showGeneral = !activeTab || activeTab === 'general';
  const showSources = !activeTab || activeTab === 'sources';
  const showNotifications = !activeTab || activeTab === 'notifications';

  async function save() {
    if (!name.trim() || !connectionTestCurrent) return;
    setSaving(true);
    setSaveError('');
    try {
      await onUpdate(connector.id, {
        name: name.trim(),
        syncMode: 'poll',
        pollIntervalMinutes: pollInterval,
        capabilities: { ...connector.capabilities, write: actionsEnabled },
        settings,
        ...(accessToken.trim() ? { credentials: { accessToken: accessToken.trim() } } : {}),
      });
      setAccessToken('');
      setDirty(false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Failed to save connector');
    } finally {
      setSaving(false);
    }
  }

  async function test() {
    setTesting(true);
    setTestResult(null);
    try {
      const response = await fetch('/api/connectors/test-pre-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'home-assistant',
          connectorId: connector.id,
          settings,
          ...(accessToken.trim()
            ? { credentials: { accessToken: accessToken.trim() } }
            : {}),
        }),
      });
      const data = await response.json();
      const sourceAvailable = {
        integrationHealth: data.sources?.integrationHealth?.available === true,
        entityAlerts: data.sources?.states?.available === true,
        updates: data.sources?.states?.available === true,
        persistentNotifications: data.sources?.persistentNotifications?.available === true,
        repairs: data.sources?.repairs?.available === true,
      };
      const enabledReadable = Object.entries(sources).some(
        ([sourceKey, enabled]) => (
          enabled && sourceAvailable[sourceKey as keyof typeof sourceAvailable]
        ),
      );
      const successful = response.ok && data.success && enabledReadable;
      setTestResult(successful
        ? data
        : {
            ...data,
            success: false,
            error: data.error || 'None of the enabled notification sources are readable. Disable unavailable sources or update Home Assistant permissions.',
          });
      setTestedConnectionFingerprint(successful ? connectionFingerprint : null);
      await onTested?.();
    } catch {
      setTestResult({ success: false, error: 'Connection test request failed' });
      setTestedConnectionFingerprint(null);
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="border-t border-[var(--border)] bg-[var(--surface-0)]/50 px-4 py-5">
      {showGeneral && <div className="grid gap-4 lg:grid-cols-2">
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Instance name
          <input value={name} onChange={event => { setName(event.target.value); markDirty(); }}
            aria-invalid={!name.trim()}
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--text-primary)]" />
          {!name.trim() && <span className="mt-1 block text-xs text-red-400">Enter an instance name.</span>}
        </label>
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Home Assistant URL
          <input value={baseUrl} onChange={event => { setBaseUrl(event.target.value); markDirty(); setTestResult(null); setTestedConnectionFingerprint(null); }}
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--text-primary)]" />
        </label>
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Poll interval
          <Select value={String(pollInterval)} onValueChange={value => { setPollInterval(Number(value)); markDirty(); }}>
            <SelectTrigger className="mt-1 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {POLL_INTERVAL_OPTIONS.map(option => (
                <SelectItem key={option.value} value={String(option.value)}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Replace access token
          <span className="relative mt-1 block">
            <input type={showToken ? 'text' : 'password'} value={accessToken}
              onChange={event => { setAccessToken(event.target.value); markDirty(); setTestResult(null); setTestedConnectionFingerprint(null); }}
              placeholder={connector.hasCredentials ? 'Stored — leave blank to keep' : 'Long-lived access token'}
              autoComplete="new-password"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 pr-10 text-sm text-[var(--text-primary)]" />
            <button type="button" onClick={() => setShowToken(value => !value)}
              className="absolute inset-y-0 right-0 px-3 text-[var(--text-muted)]" aria-label={showToken ? 'Hide token' : 'Show token'}>
              {showToken ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </span>
        </label>
      </div>}

      {showSources && <fieldset className="mt-5">
        <legend className="text-xs font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">Notification sources</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {([
            ['integrationHealth', 'Integration health'],
            ['entityAlerts', 'Polled device rules'],
            ['updates', 'Updates'],
            ['persistentNotifications', 'Persistent'],
            ['repairs', 'Repairs'],
          ] as const).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] p-2.5 text-sm text-[var(--text-secondary)]">
              <input type="checkbox" checked={sources[key]} onChange={event => {
                setSources(current => ({ ...current, [key]: event.target.checked }));
                markDirty();
                setTestResult(null);
                setTestedConnectionFingerprint(null);
              }} className="h-4 w-4 accent-blue-500" />
              {label}
            </label>
          ))}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {([
            ['integrationHealth', 'integration-health', 'Integration health'],
            ['entityAlerts', 'entity-alerts', 'Polled device rules'],
            ['updates', 'updates', 'Updates'],
            ['persistentNotifications', 'persistent-notifications', 'Persistent notifications'],
            ['repairs', 'repairs', 'Repairs'],
          ] as const).map(([settingKey, sourceId, label]) => {
              const sourceList = sourceLists.find(item => (
                item.connectorInstanceId === connector.id && item.sourceId === sourceId
              ));
              const status = !sources[settingKey]
                ? 'disabled'
                : sourceList?.healthStatus ?? 'pending';
              const statusLabel = status === 'ok'
                ? 'Healthy'
                : status === 'failed'
                  ? 'Degraded'
                  : status === 'pending'
                    ? 'Pending first sync'
                    : 'Disabled';
              return (
                <div key={sourceId} className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate text-xs font-medium text-[var(--text-secondary)]" title={label}>
                      {label}
                    </span>
                    <span className={`shrink-0 text-xs font-medium ${
                      status === 'ok'
                        ? 'text-emerald-400'
                        : status === 'failed'
                          ? 'text-red-400'
                          : 'text-[var(--text-muted)]'
                    }`}>
                      {statusLabel}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs text-[var(--text-muted)]" title={sourceList?.healthError ?? undefined}>
                    {status === 'disabled'
                      ? 'Disabled in this connector.'
                      : status === 'failed'
                      ? sourceList?.healthError || 'The latest source check failed.'
                      : sourceList?.lastSuccessfulAt
                        ? `Last successful sync ${new Date(sourceList.lastSuccessfulAt).toLocaleString()}`
                        : 'No successful source sync recorded yet.'}
                  </p>
                </div>
              );
            })}
        </div>
      </fieldset>}

      {showNotifications && <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Routine update push
          <Select value={updatePush} onValueChange={value => { setUpdatePush(value as typeof updatePush); markDirty(); }}>
            <SelectTrigger className="mt-1 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="immediate">Immediate</SelectItem>
              <SelectItem value="daily_summary">Daily summary</SelectItem>
              <SelectItem value="off">No push</SelectItem>
            </SelectContent>
          </Select>
          <span className="mt-1 block font-normal text-[var(--text-muted)]">This changes outbound delivery only; items remain separate in Notifications.</span>
        </label>
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Daily summary time
          <input type="time" value={dailySummaryTime} disabled={updatePush !== 'daily_summary'}
            onChange={event => { setDailySummaryTime(event.target.value); markDirty(); }}
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--text-primary)] disabled:opacity-50" />
        </label>
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Critical update entity patterns
          <input value={criticalUpdates} onChange={event => { setCriticalUpdates(event.target.value); markDirty(); }}
            placeholder="update.home_assistant_core, update.router_*"
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--text-primary)]" />
        </label>
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Critical persistent notification IDs
          <input value={criticalPersistent} onChange={event => { setCriticalPersistent(event.target.value); markDirty(); }}
            placeholder="security_*, water_leak"
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--text-primary)]" />
        </label>
      </div>}

      {showNotifications && <fieldset className="mt-5">
        <legend className="text-xs font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">Immediate push overrides</legend>
        <div className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">
          {([
            [immediateCriticalUpdates, setImmediateCriticalUpdates, 'Critical updates'],
            [immediateIntegrationFailures, setImmediateIntegrationFailures, 'Integration failures'],
            [immediateActionNeededRepairs, setImmediateActionNeededRepairs, 'Action-needed repairs'],
            [immediateUrgentEntityAlerts, setImmediateUrgentEntityAlerts, 'Urgent device alerts'],
            [immediateCriticalPersistent, setImmediateCriticalPersistent, 'Critical persistent notifications'],
          ] as const).map(([checked, setter, label]) => (
            <label key={label} className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
              <input type="checkbox" checked={checked} onChange={event => { setter(event.target.checked); markDirty(); }}
                className="h-4 w-4 accent-amber-500" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>}

      {showGeneral && <label className="mt-5 flex gap-3 rounded-xl border border-amber-700/30 bg-amber-900/10 p-3">
        <input type="checkbox" checked={actionsEnabled} onChange={event => { setActionsEnabled(event.target.checked); markDirty(); }}
          className="mt-0.5 h-4 w-4 accent-amber-500" />
        <span>
          <span className="block text-sm font-medium text-[var(--text-primary)]">Allow source actions</span>
          <span className="block text-xs text-[var(--text-muted)]">Install, skip, dismiss, and ignore actions require confirmation.</span>
        </span>
      </label>}

      {(saveError || testResult) && (
        <div role="status" className={`mt-4 rounded-lg border p-3 text-sm ${
          testResult?.success
            ? 'border-emerald-800/40 bg-emerald-900/20 text-emerald-300'
            : 'border-red-800/40 bg-red-900/20 text-red-300'
        }`}>
          {saveError || testResult?.details || testResult?.error}
        </div>
      )}

      <ConnectorActionFooter>
        <button onClick={() => confirmDelete === connector.id ? onDelete(connector.id) : setConfirmDelete(connector.id)}
          className="flex items-center gap-1.5 text-xs text-red-400 hover:text-red-300">
          <Trash2 size={13} /> {confirmDelete === connector.id ? 'Confirm remove' : 'Remove connector'}
        </button>
        <div className="flex gap-2">
          <button onClick={test} disabled={testing}
            className="flex items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm text-[var(--text-secondary)] disabled:opacity-50">
            {testing ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />} Test connection
          </button>
          <button onClick={save} disabled={!dirty || saving || !name.trim() || !connectionTestCurrent}
            className="flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save
          </button>
        </div>
      </ConnectorActionFooter>
      {connectionChanged && !connectionTestCurrent && !testing && (
        <p className="mt-2 text-end text-xs text-[var(--text-muted)]" role="status">
          Test the changed connection or source selection successfully before saving.
        </p>
      )}
    </div>
  );
}

function ConnectorEditPanel(props: ConnectorEditPanelProps) {
  const footerTarget = React.useContext(ConnectorModalFooterContext);
  let panel: React.ReactNode;
  if (props.connector.type === 'scout') {
    panel = (
      <ScoutEditPanel
        connector={props.connector}
        sourceLists={props.sourceLists}
        onUpdate={props.onUpdate}
        onDelete={props.onDelete}
        confirmDelete={props.confirmDelete}
        setConfirmDelete={props.setConfirmDelete}
      />
    );
  } else if (props.connector.type === 'microsoft-todo-work') {
    panel = (
      <WorkTodoBridgePanel
        connector={props.connector}
        sourceLists={props.sourceLists}
        onUpdate={props.onUpdate}
        onDelete={props.onDelete}
      />
    );
  } else if (props.connector.type === 'github-issues') {
    panel = <GitHubConnectorEditPanel {...props} />;
  } else if (isFinanceConnectorType(props.connector.type)) {
    panel = <FinanceConnectorEditPanel {...props} />;
  } else if (props.connector.type === 'document-intelligence') {
    panel = <DocumentIntelligenceConnectorEditPanel {...props} />;
  } else if (props.connector.type === 'home-assistant') {
    panel = <HomeAssistantConnectorEditPanel {...props} />;
  } else if (props.connector.type === 'rymessage') {
    panel = <RyMessageConnectorEditPanel {...props} />;
  } else {
    panel = <DefaultConnectorEditPanel {...props} />;
  }

  const activeTab = props.activeTab;
  const defaultPanel = usesDefaultConnectorPanel(props.connector.type);
  const showPanel = !activeTab
    || activeTab === 'general'
    || (activeTab === 'sources' && (defaultPanel || props.connector.type === 'home-assistant'))
    || (activeTab === 'notifications' && (
      props.connector.type === 'github-issues'
      || props.connector.type === 'home-assistant'
    ))
    || (activeTab === 'access' && (defaultPanel || props.connector.type === 'home-assistant'))
    || (activeTab === 'advanced' && defaultPanel);

  return (
    <div className="mx-auto max-w-6xl">
      <ConnectorModalFooterContext.Provider value={showPanel ? footerTarget : null}>
        <div className={showPanel ? '' : 'hidden'} aria-hidden={!showPanel}>
          {panel}
        </div>
      </ConnectorModalFooterContext.Provider>
      <div
        className={!activeTab || activeTab === 'access' ? 'px-4 py-5 sm:px-6' : 'hidden'}
        aria-hidden={Boolean(activeTab && activeTab !== 'access')}
      >
        <ConnectorDataHandlingEditor
          connector={props.connector}
          onUpdate={props.onUpdate}
        />
      </div>
      <div
        className={!activeTab || activeTab === 'notifications' ? 'px-4 pb-5 sm:px-6' : 'hidden'}
        aria-hidden={Boolean(activeTab && activeTab !== 'notifications')}
      >
        <ConnectorPushRules connectorInstanceId={props.connector.id} />
      </div>
    </div>
  );
}

function DefaultConnectorEditPanel({
  connector, sourceLists, onUpdate, onPurgeSourceList, onDelete, confirmDelete, setConfirmDelete, healthState, onHealthRefresh, onTested, variant, activeTab,
}: {
  connector: ConnectorConfig;
  sourceLists: SourceList[];
  onUpdate: (id: string, updates: Partial<ConnectorConfig>) => Promise<void>;
  onPurgeSourceList: (connectorId: string, sourceListId: string) => Promise<void>;
  onDelete: (id: string) => void;
  confirmDelete: string | null;
  setConfirmDelete: (id: string | null) => void;
  healthState?: ConnectorHealthState;
  onHealthRefresh: (id: string) => void;
  onTested?: () => void | Promise<void>;
  variant?: 'default' | 'github' | 'finance' | 'document-intelligence';
  activeTab?: ConnectorSettingsTab;
}) {
  const [editSyncMode, setEditSyncMode] = useState(connector.syncMode);
  const [confirmPurgeSourceList, setConfirmPurgeSourceList] = useState<string | null>(null);
  const [purgingSourceList, setPurgingSourceList] = useState<string | null>(null);
  const [editInterval, setEditInterval] = useState(connector.pollIntervalMinutes || 5);
  const [editCaps, setEditCaps] = useState<Record<string, boolean>>(connector.capabilities || {});
  const [editName, setEditName] = useState(getConnectorDisplayName(connector));
  const [editNameChanged, setEditNameChanged] = useState(false);
  const connectorSettings = typeof connector.settings === 'string'
    ? JSON.parse(connector.settings)
    : ((connector.settings || {}) as Record<string, unknown>);
  const resolvedVariant = variant ?? (
    connector.type === 'github-issues'
      ? 'github'
      : isFinanceConnectorType(connector.type)
        ? 'finance'
        : connector.type === 'document-intelligence'
          ? 'document-intelligence'
          : 'default'
  );
  const isFinanceConnector = resolvedVariant === 'finance';
  const [editBridgeUrl, setEditBridgeUrl] = useState(
    typeof connectorSettings.bridgeUrl === 'string'
      ? connectorSettings.bridgeUrl
      : defaultTyrionBridgeUrlForEnvironment(process.env.NODE_ENV)
  );
  const isGitHubConnector = resolvedVariant === 'github';
  const [editingGitHubToken, setEditingGitHubToken] = useState(false);
  const [gitHubToken, setGitHubToken] = useState('');
  const [showGitHubToken, setShowGitHubToken] = useState(false);
  const [gitHubTokenRevision, setGitHubTokenRevision] = useState(0);
  const [editFetchNotifications, setEditFetchNotifications] = useState(
    typeof connectorSettings.fetchNotifications === 'boolean'
      ? connectorSettings.fetchNotifications
      : true
  );
  const supportsMicroStatusSync = connector.capabilities?.microStatusSync === true;
  const [editSyncMicroStatus, setEditSyncMicroStatus] = useState(
    isMicroStatusSyncEnabled(connectorSettings)
  );
  const [newRepoInput, setNewRepoInput] = useState('');
  const [addingRepo, setAddingRepo] = useState(false);
  const [repoError, setRepoError] = useState('');
  const currentRepos: string[] = Array.isArray(connectorSettings.repos) ? connectorSettings.repos : [];
  const [editRepos, setEditRepos] = useState<string[]>(currentRepos);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; latencyMs?: number; error?: string; details?: string } | null>(null);

  // GitHub token scope probe
  const [ghScopes, setGhScopes] = useState<Array<{ scope: string; label: string; description: string; granted: boolean; required: boolean }> | null>(null);
  const [ghScopeLoading, setGhScopeLoading] = useState(false);
  const [ghTokenType, setGhTokenType] = useState<'classic' | 'fine-grained' | 'unknown'>('unknown');

  // Document Intelligence module health
  const isDiConnector = resolvedVariant === 'document-intelligence';
  const diHealth = healthState?.data || null;
  const diHealthLoading = isDiConnector && !healthState;
  const showGeneral = !activeTab || activeTab === 'general';
  const showSources = !activeTab || activeTab === 'sources';
  const showNotifications = !activeTab || activeTab === 'notifications';
  const showAccess = !activeTab || activeTab === 'access';
  const showAdvanced = !activeTab || activeTab === 'advanced';

  useEffect(() => {
    if (!isGitHubConnector) return;
    let active = true;
    setGhScopeLoading(true);
    setGhScopes(null);
    fetch(`/api/connectors/${connector.id}/permissions`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (active && data?.scopes) {
          setGhScopes(data.scopes);
          setGhTokenType(data.tokenType || 'unknown');
        }
      })
      .catch(() => { /* silently fail — permissions section won't render */ })
      .finally(() => { if (active) setGhScopeLoading(false); });
    return () => { active = false; };
  }, [isGitHubConnector, connector.id, gitHubTokenRevision]);

  function markDirty() { setDirty(true); setSaved(false); }

  function toggleCap(key: string) {
    setEditCaps(prev => ({ ...prev, [key]: !prev[key] }));
    markDirty();
  }

  async function handleSave() {
    if (isGitHubConnector && editingGitHubToken && !gitHubToken.trim()) {
      setSaveError('Enter a GitHub personal access token or cancel token replacement.');
      return;
    }
    setSaving(true);
    setSaveError('');
    const updates: Partial<ConnectorConfig> = {
      name: getConnectorNameUpdate(connector, editName, editNameChanged),
      syncMode: editSyncMode,
      pollIntervalMinutes: editSyncMode === 'poll' ? editInterval : null,
      capabilities: editCaps,
    };

    if (supportsMicroStatusSync) {
      updates.settings = {
        ...connectorSettings,
        syncMicroStatus: editSyncMicroStatus,
      };
    }

    if (isFinanceConnector) {
      updates.settings = {
        ...connectorSettings,
        bridgeUrl: editBridgeUrl.trim(),
      };
    }

    if (isGitHubConnector) {
      if (editingGitHubToken) {
        updates.credentials = { token: gitHubToken.trim() };
      }
      updates.settings = {
        ...connectorSettings,
        ...(updates.settings || {}),
        fetchNotifications: editFetchNotifications,
        repos: editRepos,
      };
      updates.syncedLists = editRepos;
    }

    try {
      await onUpdate(connector.id, updates);
      if (isGitHubConnector && editingGitHubToken) {
        setGitHubToken('');
        setShowGitHubToken(false);
        setEditingGitHubToken(false);
        setGitHubTokenRevision(revision => revision + 1);
        setTestResult(null);
      }
      setDirty(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      if (isGitHubConnector) {
        setEditRepos(currentRepos);
        setNewRepoInput('');
        setRepoError('');
      }
      setSaveError(error instanceof Error ? error.message : 'Failed to save connector');
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch(`/api/connectors/${connector.id}/test`, { method: 'POST' });
      const data = await res.json();
      setTestResult(data);
      if (isDiConnector) {
        onHealthRefresh(connector.id);
      }
      // Refresh the connector list so the top-level badge picks up the persisted
      // test result immediately, instead of only showing it in this inline message.
      await onTested?.();
    } catch {
      setTestResult({ success: false, error: 'Request failed' });
    }
    setTesting(false);
    setTimeout(() => setTestResult(null), 8000);
  }

  async function handleAddRepo() {
    const repo = newRepoInput.trim();
    if (!repo) return;

    // Validate format
    if (!/^[^/]+\/[^/]+$/.test(repo)) {
      setRepoError('Use owner/repo format (e.g. facebook/react)');
      return;
    }

    // Check not already added
    if (editRepos.includes(repo)) {
      setRepoError('Repository already added');
      return;
    }

    // Validate repo exists via server-side API (keeps token out of the browser)
    setAddingRepo(true);
    setRepoError('');
    try {
      const res = await fetch(`/api/connectors/${connector.id}/validate-repo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo }),
      });
      const data = await res.json();
      if (!data.valid) {
        setRepoError(data.error || 'Repository not found');
        setAddingRepo(false);
        return;
      }
      setEditRepos(prev => [...prev, repo]);
      setNewRepoInput('');
      markDirty();
    } catch {
      setRepoError('Failed to validate repository');
    }
    setAddingRepo(false);
  }

  function handleRemoveRepo(repo: string) {
    setEditRepos(prev => prev.filter(candidate => candidate !== repo));
    setRepoError('');
    markDirty();
  }

  return (
    <div className="border-t border-[var(--border-subtle)] px-4 py-4 bg-[var(--surface-0)]">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Left Column: Config */}
        <div className={`space-y-4 ${showGeneral || showSources || showNotifications ? '' : 'hidden'}`}>
          {/* Display Name */}
          {showGeneral && <div>
            <label
              htmlFor={`connector-display-name-${connector.id}`}
              className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block"
            >
              Display Name
            </label>
            <input
              id={`connector-display-name-${connector.id}`}
              type="text"
              value={editName}
              onChange={e => { setEditName(e.target.value); setEditNameChanged(true); markDirty(); }}
              className="w-full px-3 py-1.5 bg-[var(--surface-0)] border border-[var(--border-strong)] rounded-lg text-sm text-[var(--text-primary)] focus:outline-none"
            />
          </div>}

          {isFinanceConnector && showGeneral && (
            <>
            <div>
              <label htmlFor={`tyrion-bridge-url-${connector.id}`} className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block">
                Tyrion Bridge API URL
              </label>
              <input
                id={`tyrion-bridge-url-${connector.id}`}
                type="url"
                maxLength={2048}
                required
                value={editBridgeUrl}
                onChange={(event) => { setEditBridgeUrl(event.target.value); markDirty(); }}
                className="w-full px-3 py-1.5 bg-[var(--surface-0)] border border-[var(--border-strong)] rounded-lg text-sm text-[var(--text-primary)] focus:outline-none"
              />
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Include the approved versioned gateway path; the bare operations UI and browser proxy are not connector APIs.
              </p>
            </div>
            <AttributionPolicyReadiness
              key={connector.id}
              connectorId={connector.id}
            />
            </>
          )}

          {/* Connector Feature Summary */}
          {showGeneral && <div>
           <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block">Feeds</label>
           <div className="flex flex-wrap gap-1.5">
             <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full border ${editCaps.read ? 'bg-green-900/30 text-green-400 border-green-800/40' : 'bg-zinc-800/50 text-white/70 border-zinc-700/40'}`}>
               {editCaps.read ? <Check size={10} /> : <X size={10} />} Alerts
             </span>
             <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full border ${editCaps.write ? 'bg-green-900/30 text-green-400 border-green-800/40' : 'bg-zinc-800/50 text-white/70 border-zinc-700/40'}`}>
               {editCaps.write ? <Check size={10} /> : <X size={10} />} Tasks
             </span>
             <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full border ${editCaps.write ? 'bg-green-900/30 text-green-400 border-green-800/40' : 'bg-zinc-800/50 text-white/70 border-zinc-700/40'}`}>
               {editCaps.write ? <Check size={10} /> : <X size={10} />} Write-back
             </span>
             {connector.type === 'outlook-calendar' && (
               <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full bg-amber-900/30 text-amber-400 border border-amber-800/40"><Check size={10} /> Timeline</span>
             )}
           </div>
           {editCaps.read && !editCaps.write && (
             <p className="mt-1.5 text-[12px] text-[var(--text-muted)]">
               Read-only — this connector surfaces alerts but cannot create or modify tasks.
             </p>
           )}
          </div>}

          {isGitHubConnector && showNotifications && (
            <div>
              <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block">
                Alerts
              </label>
              <label className="flex items-start gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] p-3 cursor-pointer hover:border-[var(--border-strong)] transition-colors">
                <input
                  type="checkbox"
                  checked={editFetchNotifications}
                  onChange={e => { setEditFetchNotifications(e.target.checked); markDirty(); }}
                  className="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)] bg-[var(--surface-0)] text-blue-600 focus:ring-2 focus:ring-blue-500/50"
                />
                <span className="min-w-0">
                  <span className="block text-sm text-[var(--text-primary)]">Sync GitHub notifications as alerts</span>
                  <span className="mt-1 block text-xs text-[var(--text-muted)]">
                    Pull review requests, mentions, CI activity, security alerts, and other notification threads into Mission Control alerts.
                  </span>
                </span>
              </label>
            </div>
          )}

          {supportsMicroStatusSync && showGeneral && (
            <div>
              <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block">
                Status reasons
              </label>
              <label className="flex items-start gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] p-3 cursor-pointer hover:border-[var(--border-strong)] transition-colors">
                <input
                  type="checkbox"
                  checked={editSyncMicroStatus}
                  onChange={e => { setEditSyncMicroStatus(e.target.checked); markDirty(); }}
                  className="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)] bg-[var(--surface-0)] text-blue-600 focus:ring-2 focus:ring-blue-500/50"
                />
                <span className="min-w-0">
                  <span className="block text-sm text-[var(--text-primary)]">Sync status reasons to source</span>
                  <span className="mt-1 block text-xs text-[var(--text-muted)]">
                    Write Mission Control micro-statuses as <code>mc:*</code> labels or categories. Existing source values are still read when this is off.
                  </span>
                </span>
              </label>
            </div>
          )}

          {isGitHubConnector && showSources && (
            <div>
              <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block">
                Repositories
              </label>
              <div className="space-y-1.5 mb-2">
                {editRepos.map(repo => (
                  <div key={repo} className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <FolderOpen size={11} className="text-[var(--text-muted)] shrink-0" />
                    <span className="min-w-0 flex-1 font-mono truncate">{repo}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveRepo(repo)}
                      aria-label={`Remove ${repo} from sync`}
                      title={`Remove ${repo} from sync`}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-red-500/10 hover:text-red-400"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
                {editRepos.length === 0 && (
                  <p className="text-xs text-[var(--text-muted)] italic">No repositories configured</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newRepoInput}
                  onChange={e => { setNewRepoInput(e.target.value); setRepoError(''); }}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddRepo(); } }}
                  placeholder="owner/repo"
                  className="flex-1 px-2.5 py-1.5 bg-[var(--surface-0)] border border-[var(--border-strong)] rounded-lg text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  disabled={addingRepo || !newRepoInput.trim()}
                  onClick={handleAddRepo}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 transition-colors flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {addingRepo ? <Loader2 size={10} className="animate-spin" /> : <Plus size={10} />}
                  Add
                </motion.button>
              </div>
              {repoError && (
                <p className="mt-1 text-xs text-red-400 flex items-center gap-1">
                  <AlertTriangle size={10} /> {repoError}
                </p>
              )}
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                Removing a repository stops future sync. Existing imported items are retained.
              </p>
            </div>
          )}

          {/* Sync Mode */}
          {showGeneral && <div>
            <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block">Sync Mode</label>
            <Select value={editSyncMode} onValueChange={(v) => { setEditSyncMode(v); markDirty(); }}>
              <SelectTrigger className="w-full px-3 py-1.5 bg-[var(--surface-0)] border border-[var(--border-strong)] rounded-lg text-sm text-[var(--text-primary)]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SYNC_MODE_OPTIONS.map(opt => (
                  <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>}

          {/* Poll Interval (only shown for poll mode) */}
          {showGeneral && editSyncMode === 'poll' && (
            <div>
              <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 block">Poll Interval</label>
              <Select value={String(editInterval)} onValueChange={(v) => { setEditInterval(Number(v)); markDirty(); }}>
                <SelectTrigger className="w-full px-3 py-1.5 bg-[var(--surface-0)] border border-[var(--border-strong)] rounded-lg text-sm text-[var(--text-primary)]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {POLL_INTERVAL_OPTIONS.map(opt => (
                    <SelectItem key={opt.value} value={String(opt.value)}>Every {opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Capabilities */}
          {showGeneral && <div>
            <label className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-1.5 flex items-center gap-1.5">
              <Shield size={10} /> Capabilities
            </label>
            {/* Always-on capabilities (read, sync) */}
            <div className="flex gap-1.5 mb-2">
              {[...LOCKED_CAPABILITIES].map(key => (
                <span key={key} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-[var(--surface-2)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                  <CheckCircle2 size={10} className="text-green-500" />
                  {key}
                </span>
              ))}
            </div>
            {/* Toggleable capabilities */}
            <div className="grid grid-cols-2 gap-1.5">
              {TOGGLEABLE_CAPABILITIES.map(key => (
                <label key={key} className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer hover:text-[var(--text-primary)] py-0.5">
                  <input
                    type="checkbox"
                    checked={!!editCaps[key]}
                    onChange={() => toggleCap(key)}
                    className="w-3.5 h-3.5 rounded border-[var(--border-strong)] bg-[var(--surface-0)] text-blue-600 focus:ring-blue-500/50 focus:ring-2 cursor-pointer"
                  />
                  {key}
                </label>
              ))}
            </div>
          </div>}
        </div>

        {/* Right Column: Sources & Info */}
        <div className={`space-y-4 ${showSources || showAccess || showAdvanced ? '' : 'hidden'}`}>
          {/* Synced Sources */}
          {showSources && <div>
            <h4 className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-2 flex items-center gap-1.5">
              <Zap size={10} /> Synced Sources
            </h4>
            <div className="space-y-1.5">
              {sourceLists.map(sl => {
                const selectedForSync = isSourceListSelected(connector, sl);

                return (
                  <div key={sl.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] px-2.5 py-2">
                    <div className="flex items-start gap-2">
                      {selectedForSync ? (
                        <CheckCircle2 size={12} className="text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <Circle size={12} className="text-[var(--text-muted)] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs text-[var(--text-primary)]">{sl.name}</span>
                          <span className="rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[9px] uppercase tracking-[0.08em] text-[var(--accent)] font-medium">
                            {sl.type}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs text-[var(--text-muted)]">
                          <span className="tabular-nums">{sl.taskCount} items</span>
                          <span className={selectedForSync ? 'text-emerald-400' : 'text-[var(--text-muted)]'}>
                            {selectedForSync ? 'Selected for sync' : 'Not syncing'}
                          </span>
                        </div>
                        {!selectedForSync && isGitHubConnector && (
                          <div className="mt-2">
                            {confirmPurgeSourceList === sl.id ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs text-red-400">Delete these items from Mission Control only?</span>
                                <button
                                  type="button"
                                  disabled={purgingSourceList === sl.id}
                                  onClick={async () => {
                                    setPurgingSourceList(sl.id);
                                    setSaveError('');
                                    try {
                                      await onPurgeSourceList(connector.id, sl.id);
                                      setConfirmPurgeSourceList(null);
                                    } catch (error) {
                                      setSaveError(error instanceof Error ? error.message : 'Failed to delete retained items');
                                    } finally {
                                      setPurgingSourceList(null);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 rounded bg-red-900/40 px-2 py-1 text-xs text-red-300 hover:bg-red-900/60 disabled:opacity-50"
                                >
                                  {purgingSourceList === sl.id ? <Loader2 size={10} className="animate-spin" /> : <Trash2 size={10} />}
                                  Delete from MC
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmPurgeSourceList(null)}
                                  className="rounded px-2 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmPurgeSourceList(sl.id)}
                                className="inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300"
                              >
                                <Trash2 size={10} />
                                Delete retained items from MC
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {sourceLists.length === 0 && (
                <p className="text-xs text-[var(--text-muted)] italic">Sources show up after your first sync</p>
              )}
            </div>
          </div>}

          {/* Authentication Status */}
          {showAccess && <div>
            <h4 className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-2 flex items-center gap-1.5">
              <Shield size={10} /> Authentication
            </h4>
            {isFinanceConnector ? (
              <div className="space-y-3">
                {healthState?.data?.recovery && (
                  <FinanceConnectionWarning
                    connectorId={connector.id}
                    recovery={healthState.data.recovery}
                    onVerified={() => onHealthRefresh(connector.id)}
                  />
                )}
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] p-3">
                  <p className="text-xs text-[var(--text-secondary)]">
                    Tyrion owns the Monarch connection. Mission Control syncs bounded transaction snapshots and sends category changes through the bridge.
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    No Monarch credentials are stored here. The connector service token remains server-side and is never returned to this browser.
                  </p>
                </div>
              </div>
            ) : isGitHubConnector ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[var(--text-secondary)]">
                    {connector.hasCredentials ? 'Credentials stored' : 'No credentials configured'}
                  </span>
                  {!editingGitHubToken && (
                    <button
                      type="button"
                      className="text-xs text-blue-400 hover:text-blue-300 underline"
                      onClick={() => setEditingGitHubToken(true)}
                    >
                      {connector.hasCredentials ? 'Replace token' : 'Add token'}
                    </button>
                  )}
                </div>
                {editingGitHubToken && (
                  <div className="space-y-2">
                    <label htmlFor="github-connector-token" className="block text-xs font-medium text-[var(--text-secondary)]">
                      New GitHub personal access token
                    </label>
                    <div className="relative">
                      <input
                        id="github-connector-token"
                        type={showGitHubToken ? 'text' : 'password'}
                        autoComplete="new-password"
                        disabled={saving}
                        value={gitHubToken}
                        onChange={event => {
                          setGitHubToken(event.target.value);
                          setSaveError('');
                          setTestResult(null);
                          markDirty();
                        }}
                        className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-0)] px-3 py-2 pr-10 text-sm text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                      />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setShowGitHubToken(value => !value)}
                        aria-label={showGitHubToken ? 'Hide token' : 'Show token'}
                        className="absolute inset-y-0 right-0 px-3 text-[var(--text-muted)]"
                      >
                        {showGitHubToken ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>
                    <p className="text-xs text-[var(--text-muted)]">Save changes, then test the connection. The current token is never shown.</p>
                    <button
                      type="button"
                      disabled={saving}
                      className="text-xs text-[var(--text-secondary)] underline"
                      onClick={() => {
                        setEditingGitHubToken(false);
                        setGitHubToken('');
                        setShowGitHubToken(false);
                        setSaveError('');
                      }}
                    >
                      Cancel token replacement
                    </button>
                  </div>
                )}
              </div>
            ) : connector.hasCredentials ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 size={10} /> Credentials stored
                </span>
                <button
                  className="text-xs text-blue-400 hover:text-blue-300 underline"
                  onClick={() => {
                    const accountType = (connector.settings?.accountType as string) || 'personal';
                    const authUrl = `/api/auth/microsoft/connect?instanceId=${encodeURIComponent(connector.id)}&accountType=${accountType}&connectorType=${encodeURIComponent(connector.type)}`;
                    window.open(authUrl, 'microsoft-oauth', 'width=600,height=700,popup=yes');
                  }}
                >Re-authenticate</button>
              </div>
            ) : isDiConnector ? (
              <span className="text-xs text-[var(--text-muted)] flex items-center gap-1">
                <Shield size={10} /> No connector credentials stored; server environment or unauthenticated access may be in use
              </span>
            ) : (
              <span className="text-xs text-amber-400 flex items-center gap-1">
                <AlertTriangle size={10} /> No credentials configured
              </span>
            )}
          </div>}

          {/* GitHub Token Permissions */}
          {isGitHubConnector && showAccess && (
            <div>
              <h4 className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-2 flex items-center gap-1.5">
                <Shield size={10} /> Token Permissions
              </h4>
              {ghScopeLoading ? (
                <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                  <Loader2 size={10} className="animate-spin" /> Detecting scopes…
                </div>
              ) : ghTokenType === 'fine-grained' ? (
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] p-3">
                  <p className="text-xs text-[var(--text-secondary)]">
                    Fine-grained token detected. Scope detection is not available for this token type.
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    If features like Projects v2 or Notifications aren&apos;t working, check your token&apos;s permissions on GitHub.
                  </p>
                </div>
              ) : ghScopes ? (
                <div className="space-y-1.5">
                  {ghScopes.map(scope => (
                    <div key={scope.scope} className="flex items-center gap-2 group" title={scope.description}>
                      {scope.granted ? (
                        <CheckCircle2 size={11} className="text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle size={11} className={`shrink-0 ${scope.required ? 'text-red-400' : 'text-[var(--text-muted)]'}`} />
                      )}
                      <span className={`text-xs ${scope.granted ? 'text-[var(--text-secondary)]' : scope.required ? 'text-red-300' : 'text-[var(--text-muted)]'}`}>
                        {scope.label}
                      </span>
                      <code className="text-xs text-[var(--text-muted)] bg-[var(--surface-2)] px-1 py-0.5 rounded opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                        {scope.scope}
                      </code>
                      {!scope.granted && !scope.required && (
                                              <span className="text-xs text-amber-400 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                          — {scope.description}
                        </span>
                      )}
                      {!scope.granted && scope.required && (
                        <span className="text-xs text-red-400">
                          Required
                        </span>
                      )}
                    </div>
                  ))}
                  {ghScopes.some(s => !s.granted) && (
                    <p className="text-xs text-[var(--text-muted)] mt-2 pt-1.5 border-t border-[var(--border-subtle)]">
                      Missing scopes limit available features.{' '}
                      <a
                        href="https://github.com/settings/tokens"
                        target="_blank"
                        rel="noopener"
                        className="text-blue-400 hover:text-blue-300 underline"
                      >
                        Update token on GitHub
                      </a>
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {/* GitHub Label Health */}
          {showAdvanced && isGitHubConnector && connector.enabled && (
            <LabelHealthPanel connectorId={connector.id} />
          )}

          {isDiConnector && (
            <div className={showAdvanced ? '' : 'hidden'} aria-hidden={!showAdvanced}>
              <OwlActionTypesSettings />
            </div>
          )}

          {/* OWL module health */}
          {showAdvanced && isDiConnector && connector.enabled && (
            <div>
              <h4 className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-2 flex items-center gap-1.5">
                <Activity size={10} /> OWL Health
              </h4>
              {diHealthLoading ? (
                <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                  <Loader2 size={10} className="animate-spin" /> Checking OWL modules…
                </div>
              ) : diHealth ? (
                <div className="space-y-1.5">
                  {/* Overall status */}
                  <div className="flex items-center gap-2 mb-2">
                    <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium border ${
                      diHealth.overall === 'healthy' ? 'bg-emerald-900/30 text-emerald-400 border-emerald-800/30' :
                      diHealth.overall === 'degraded' ? 'bg-amber-900/30 text-amber-400 border-amber-800/30' :
                      'bg-red-900/30 text-red-400 border-red-800/30'
                    }`}>
                      {diHealth.overall === 'healthy' ? <CheckCircle2 size={10} /> :
                       diHealth.overall === 'degraded' ? <AlertTriangle size={10} /> :
                       <XCircle size={10} />}
                      {diHealth.overall}
                    </span>
                    {diHealth.latencyMs !== undefined && (
                      <span className="text-xs text-[var(--text-muted)]">{diHealth.latencyMs}ms</span>
                    )}
                  </div>
                  {/* Per-module status */}
                  {diHealth.modules.map(mod => (
                    <div key={mod.name} className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] px-2.5 py-2">
                      {mod.status === 'healthy' ? (
                        <CheckCircle2 size={11} className="text-emerald-400 shrink-0" />
                      ) : mod.status === 'disabled' ? (
                        <Circle size={11} className="text-[var(--text-muted)] shrink-0" />
                      ) : mod.status === 'error' ? (
                        <XCircle size={11} className="text-red-400 shrink-0" />
                      ) : (
                        <AlertTriangle size={11} className="text-amber-400 shrink-0" />
                      )}
                      <div className="flex-1 min-w-0">
                        <span className={`text-xs ${mod.enabled ? 'text-[var(--text-secondary)]' : 'text-[var(--text-muted)]'}`}>
                          {mod.name}
                        </span>
                        {mod.detail && (
                          <span className="text-xs text-[var(--text-muted)] ml-2">— {mod.detail}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--text-muted)] italic">OWL health data unavailable</p>
              )}
            </div>
          )}

          {/* Connector metadata */}
          {showAdvanced && <div className="pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--text-muted)] space-y-1">
            <div>Created: {new Date(connector.createdAt).toLocaleDateString()}</div>
            <div>Updated: {new Date(connector.updatedAt).toLocaleDateString()}</div>
            <div>ID: <code className="bg-[var(--surface-2)] px-1 py-0.5 rounded">{connector.id.slice(0, 12)}</code></div>
          </div>}
        </div>
      </div>

      {/* Action Footer */}
      <ConnectorActionFooter>
        <div>
          <div className="flex items-center gap-2">
          <motion.button
            onClick={handleSave}
            disabled={!dirty || saving}
            whileTap={{ scale: 0.97 }}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-colors ${
              dirty
                ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-sm'
                : 'bg-[var(--surface-2)] text-[var(--text-muted)] cursor-not-allowed'
            }`}
          >
            {saving ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />}
            {saving ? 'Saving...' : 'Save Changes'}
          </motion.button>
          <motion.button
            onClick={handleTest}
            disabled={testing || saving || (isGitHubConnector && editingGitHubToken && gitHubToken.trim().length > 0)}
            whileTap={{ scale: 0.97 }}
            className="px-3 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-colors bg-[var(--surface-2)] hover:bg-[var(--surface-3)] text-[var(--text-secondary)] border border-[var(--border)] disabled:opacity-50"
          >
            {testing ? <Loader2 size={11} className="animate-spin" /> : <Activity size={11} />}
            {testing ? 'Testing...' : 'Test Connection'}
          </motion.button>
          </div>
          {saveError && <p className="mt-1 text-xs text-red-400">{saveError}</p>}
          {saved && (
            <motion.span initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} className="text-xs text-emerald-400 flex items-center gap-1">
              <CheckCircle2 size={11} /> Saved
            </motion.span>
          )}
          {testResult && (
            <motion.span initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}
              className={`text-xs flex items-center gap-1 ${testResult.success ? 'text-emerald-400' : 'text-red-400'}`}>
              {testResult.success ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
              {testResult.success
                ? `OK (${testResult.latencyMs}ms)${testResult.details ? ` — ${testResult.details}` : ''}`
                : testResult.error}
            </motion.span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {confirmDelete === connector.id ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-red-400">Remove connector? Tasks remain for 7 days.</span>
              <button onClick={() => onDelete(connector.id)}
                className="px-2 py-1 text-xs font-medium rounded bg-red-900/40 hover:bg-red-900/60 text-red-400 border border-red-800/40">
                Remove
              </button>
              <button onClick={() => setConfirmDelete(null)}
                className="px-2 py-1 text-xs font-medium rounded bg-[var(--surface-2)] hover:bg-[var(--surface-3)] text-[var(--text-secondary)] border border-[var(--border)]">
                Cancel
              </button>
            </div>
          ) : (
            <button onClick={(e) => { e.stopPropagation(); setConfirmDelete(connector.id); }}
              className="p-1.5 rounded-md hover:bg-red-900/20 text-[var(--text-muted)] hover:text-red-400 transition-colors"
              title="Remove connector">
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </ConnectorActionFooter>
    </div>
  );
}


export {
  ConnectorEditPanel,
  ConnectorsSection,
  DefaultConnectorEditPanel,
  DocumentIntelligenceConnectorEditPanel,
  FinanceConnectorEditPanel,
  GitHubConnectorEditPanel,
};
