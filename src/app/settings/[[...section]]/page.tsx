'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'motion/react';
import {
  Plug, RefreshCw, Tag, FlaskConical, Inbox, Layers,
  FolderTree, Settings2, Brain, Activity, Database, Star, Puzzle, HardDrive, Smartphone, Search, X,
  Info,
  Palette,
} from 'lucide-react';
import dynamic from 'next/dynamic';

const MobileSettings = dynamic(
  () => import('@/components/settings/MobileSettings').then(mod => mod.MobileSettings),
  {
    ssr: false,
    loading: () => (
      <div className="sm:hidden space-y-4 animate-pulse px-4 pt-4">
        <div className="h-8 w-28 rounded-lg bg-[var(--surface-2)]" />
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-12 rounded-2xl bg-[var(--surface-1)] border border-[var(--border)]" />
          ))}
        </div>
      </div>
    ),
  },
);
import { ListGroupsSection } from '../components/ListGroupsSection';
import {
  ConnectorsSection,
  type ConnectorSettingsTab,
} from '../components/ConnectorsSection';
import { SyncHistorySection } from '../components/SyncHistorySection';
import { TagReviewPanel } from '../components/TagReviewPanel';
import { IntegrationsSection } from '../components/IntegrationsSection';
import { AIProviderSection } from '../components/AIProviderSection';
import { GeneralSettingsSection } from '../components/GeneralSettingsSection';
import { AppModeSection } from '../components/AppModeSection';
import { AddConnectorModal } from '../components/AddConnectorModal';
import { TriageSourcesSection } from '../components/TriageSourcesSection';
import { ContentTypesSection } from '../components/ContentTypesSection';
import { StorageSection } from '../components/StorageSection';
import { DashboardKpiSettings } from '../components/DashboardKpiSettings';
import { ShortcutsSection } from '../components/ShortcutsSection';
import { NotificationEnrichmentSection } from '../components/NotificationEnrichmentSection';
import { RuntimeTelemetrySection } from '../components/RuntimeTelemetrySection';
import { AboutSection } from '../components/AboutSection';
import { ContextThemesSection } from '../components/ContextThemesSection';
import { PushNotificationSettings } from '@/components/settings/PushNotificationSettings';
import { PriorityEntitiesPanel } from '@/components/smart-score';
import { SETTINGS_SECTION_NAMES, type SettingsSection } from '../settings-search';
import { useSettingsAdministration } from '../useSettingsAdministration';
import { useSettingsSearchFocus } from '../useSettingsSearchFocus';
import { toast } from '@/lib/toast';
import {
  DesktopSettingsSubsections,
  MobileSettingsSubsectionJump,
} from '../components/SettingsSubsectionNavigation';
import {
  readConnectorSettingsState,
  updateConnectorSettingsHistory,
  findOwlConnectorId,
} from '../connector-settings-navigation';

type ActiveSection = SettingsSection;

// Map URL slugs to section IDs
const SLUG_TO_SECTION: Record<string, ActiveSection> = {
  'connectors': 'connectors',
  'sync-history': 'sync',
  'integrations': 'integrations',
  'list-groups': 'listGroups',
  'tags': 'tags',
  'content-types': 'contentTypes',
  'triage-sources': 'triageSources',
  'priority-entities': 'priorityEntities',
  'dashboard': 'dashboard',
  'context-themes': 'contextThemes',
  'shortcuts': 'shortcuts',
  'ai-provider': 'ai',
  'storage': 'storage',
  'app-mode': 'mode',
  'general': 'general',
  'notifications': 'notifications',
  'runtime': 'runtime',
  'about': 'about',
};

const SECTION_TO_SLUG: Record<ActiveSection, string> = Object.fromEntries(
  Object.entries(SLUG_TO_SECTION).map(([slug, section]) => [section, slug])
) as Record<ActiveSection, string>;

type NavItem = { id: ActiveSection; icon: React.ComponentType<{ size?: number; className?: string }>; label: string };
type NavGroup = { label: string; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Data Sources',
    items: [
      { id: 'connectors', icon: Plug, label: 'Connectors' },
      { id: 'sync', icon: RefreshCw, label: 'Sync History' },
      { id: 'integrations', icon: Puzzle, label: 'Integrations' },
      { id: 'notifications', icon: Inbox, label: 'Notifications' },
    ],
  },
  {
    label: 'Organization',
    items: [
      { id: 'listGroups', icon: FolderTree, label: 'List Groups' },
      { id: 'tags', icon: Tag, label: 'Tags' },
      { id: 'contentTypes', icon: Layers, label: 'Content Types' },
      { id: 'triageSources', icon: Inbox, label: 'Triage Sources' },
      { id: 'priorityEntities', icon: Star, label: 'Priority Entities' },
    ],
  },
  {
    label: 'Appearance',
    items: [
      { id: 'contextThemes', icon: Palette, label: 'Context Themes' },
      { id: 'dashboard', icon: Activity, label: 'Dashboard' },
      { id: 'shortcuts', icon: Smartphone, label: 'Taskbar Shortcuts' },
    ],
  },
  {
    label: 'System',
    items: [
      { id: 'ai', icon: Brain, label: 'AI & Agents' },
      { id: 'storage', icon: HardDrive, label: 'Storage & Cache' },
      { id: 'runtime', icon: Activity, label: 'Runtime Telemetry' },
      { id: 'mode', icon: FlaskConical, label: 'App Mode' },
      { id: 'general', icon: Settings2, label: 'Other' },
      { id: 'about', icon: Info, label: 'About' },
    ],
  },
];

export default function SettingsPage() {
  const params = useParams();
  const router = useRouter();
  const mobileContentRef = useRef<HTMLDivElement | null>(null);
  const [initialConnectorType, setInitialConnectorType] = React.useState<string | null>(null);

  // Derive active section from URL path
  const sectionSlug = Array.isArray(params.section) ? params.section[0] : undefined;
  const activeSection: ActiveSection = (sectionSlug && SLUG_TO_SECTION[sectionSlug]) || 'connectors';

  const navigateToSection = useCallback((id: ActiveSection) => {
    router.push(`/settings/${SECTION_TO_SLUG[id]}`);
  }, [router]);
  const {
    connectors, sourceLists, classificationDefaults, listGroups, loading,
    showAddModal, setShowAddModal,
    selectedConnector, setSelectedConnector, isSyncing,
    syncingConnectorIds, queuedSyncConnectorIds,
    fetchData, toggleConnector, deleteConnector, restoreConnector,
    permanentlyDeleteConnector, updateConnector, purgeRetainedSourceList,
    handleRenameList, triggerSync, createListGroup, updateListGroup,
    deleteListGroup, assignSourceListToGroup,
    updateSourceListAppearance,
  } = useSettingsAdministration();
  const [selectedConnectorTab, setSelectedConnectorTab] = useState<ConnectorSettingsTab>(
    () => typeof window === 'undefined'
      ? 'general'
      : readConnectorSettingsState(window.location.search).tab,
  );

  const updateConnectorRoute = useCallback((
    connectorId: string | null,
    tab: ConnectorSettingsTab,
    replace = false,
  ) => {
    if (typeof window === 'undefined') return;
    updateConnectorSettingsHistory(
      window.history,
      window.location.href,
      connectorId,
      tab,
      replace,
    );
  }, []);

  const selectConnector = useCallback((connectorId: string | null) => {
    setSelectedConnector(connectorId);
    setSelectedConnectorTab('general');
    updateConnectorRoute(connectorId, 'general');
  }, [setSelectedConnector, updateConnectorRoute]);

  const selectConnectorTab = useCallback((tab: ConnectorSettingsTab) => {
    setSelectedConnectorTab(tab);
    updateConnectorRoute(selectedConnector, tab, true);
  }, [selectedConnector, updateConnectorRoute]);

  useEffect(() => {
    if (activeSection !== 'connectors' || loading) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('connectorType') !== 'document-intelligence') return;
    const connectorId = findOwlConnectorId(connectors);
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      if (!connectorId) {
        toast.error('OWL connector unavailable. Check your connection, or add or restore one in Connectors.');
        updateConnectorRoute(null, 'general', true);
        return;
      }
      setSelectedConnector(connectorId);
      setSelectedConnectorTab('advanced');
      updateConnectorRoute(connectorId, 'advanced', true);
    });
    return () => { active = false; };
  }, [activeSection, connectors, loading, setSelectedConnector, updateConnectorRoute]);

  useEffect(() => {
    const syncFromHistory = () => {
      const state = readConnectorSettingsState(window.location.search);
      setSelectedConnector(state.connectorId);
      setSelectedConnectorTab(state.tab);
    };
    window.addEventListener('popstate', syncFromHistory);
    return () => window.removeEventListener('popstate', syncFromHistory);
  }, [setSelectedConnector]);

  const navigateToSearchResult = useCallback((section: SettingsSection, target: string) => {
    router.push(`/settings/${SECTION_TO_SLUG[section]}?setting=${encodeURIComponent(target)}`);
  }, [router]);
  const {
    mainContentRef,
    query: settingsQuery,
    setQuery: setSettingsQuery,
    results: settingsResults,
    selectResult: selectSearchResult,
  } = useSettingsSearchFocus({ activeSection, navigate: navigateToSearchResult });

  React.useEffect(() => {
    if (activeSection !== 'connectors') return;
    const requestedType = new URLSearchParams(window.location.search).get('add');
    if (!requestedType) return;
    queueMicrotask(() => {
      setInitialConnectorType(requestedType);
      setShowAddModal(true);
    });
  }, [activeSection, setShowAddModal]);

  const openAddConnector = useCallback(() => {
    setInitialConnectorType(null);
    setShowAddModal(true);
  }, [setShowAddModal]);

  const closeAddConnector = useCallback(() => {
    setShowAddModal(false);
    setInitialConnectorType(null);
    if (new URLSearchParams(window.location.search).has('add')) {
      router.replace('/settings/connectors');
    }
  }, [router, setShowAddModal]);

  const connectorAdded = useCallback(() => {
    const returnTarget = new URLSearchParams(window.location.search).get('return');
    setShowAddModal(false);
    setInitialConnectorType(null);
    void fetchData();
    if (returnTarget === 'ai') {
      router.push('/settings/ai-provider');
    }
  }, [fetchData, router, setShowAddModal]);

  return (
    <>
    {/* Mobile settings view (F-99, F-100, F-101) */}
    {activeSection === 'about' ? (
      <div className="flex-1 overflow-y-auto overscroll-y-contain px-4 pb-28 pt-4 sm:hidden">
        <AboutSection />
      </div>
    ) : activeSection === 'ai' ? (
      <div ref={mobileContentRef} className="flex-1 overflow-y-auto overscroll-y-contain px-4 pb-28 pt-4 sm:hidden">
        <MobileSettingsSubsectionJump section={activeSection} rootRef={mobileContentRef} />
        <AIProviderSection />
      </div>
    ) : (
      <MobileSettings onAddConnector={openAddConnector} />
    )}

    {/* Desktop settings view */}
    <div className="hidden sm:flex h-full">
      {/* Settings Sidebar */}
      <aside className="w-56 bg-[var(--surface-1)] border-r border-[var(--border)] p-4 overflow-y-auto flex-shrink-0">
        <div className="relative mb-4">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="search"
            value={settingsQuery}
            onChange={event => setSettingsQuery(event.target.value)}
            placeholder="Find a setting..."
            aria-label="Search settings"
            className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface-0)] pl-9 pr-8 text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
          />
          {settingsQuery && (
            <button
              type="button"
              onClick={() => setSettingsQuery('')}
              aria-label="Clear settings search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
            >
              <X size={12} />
            </button>
          )}
        </div>

        {settingsQuery.trim() ? (
          <div aria-live="polite">
            <h4 className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              {settingsResults.length} {settingsResults.length === 1 ? 'result' : 'results'}
            </h4>
            {settingsResults.length > 0 ? (
              <div className="space-y-0.5">
                {settingsResults.map(item => (
                  <button
                    type="button"
                    key={`${item.section}-${item.title}`}
                    onClick={() => selectSearchResult(item)}
                    className="w-full rounded-md px-3 py-2 text-left transition-colors hover:bg-[var(--surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50"
                  >
                    <span className="block text-sm text-[var(--text-primary)]">{item.title}</span>
                    <span className="block text-[11px] text-[var(--text-muted)]">
                      {item.sectionLabel} · {SETTINGS_SECTION_NAMES[item.section]}
                    </span>
                    {item.description && (
                      <span className="mt-0.5 block text-[11px] leading-4 text-[var(--text-tertiary)]">
                        {item.description}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              <p className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
                No settings match “{settingsQuery.trim()}”
              </p>
            )}
          </div>
        ) : (
          <>
          <nav className="space-y-4">
            {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <h4 className="text-[11px] font-semibold text-[var(--text-tertiary)] uppercase tracking-wider mb-1 px-3">
                {group.label}
              </h4>
              <div className="space-y-0.5">
                {group.items.map(item => {
                  const Icon = item.icon;
                  return (
                    <div key={item.id}>
                      <button
                        type="button"
                        onClick={() => navigateToSection(item.id)}
                        className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 ${
                          activeSection === item.id
                            ? 'font-medium text-blue-300 bg-blue-900/30'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--surface-2)]'
                        }`}
                      >
                        <Icon size={16} className={activeSection === item.id ? 'text-blue-400' : 'text-[var(--text-muted)]'} />
                        <span>{item.label}</span>
                      </button>
                      {activeSection === item.id && (
                        <DesktopSettingsSubsections section={item.id} rootRef={mainContentRef} />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            ))}
          </nav>

          <div className="mt-6 pt-4 border-t border-[var(--border)]">
          <h4 className="text-[11px] font-semibold text-[var(--text-tertiary)] uppercase tracking-wider mb-1 px-3">Quick Actions</h4>
          <button onClick={() => triggerSync()} disabled={isSyncing}
            className="w-full text-left flex items-center gap-2.5 px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-2)] rounded-md disabled:opacity-50">
            <RefreshCw size={14} className={isSyncing ? 'animate-spin text-blue-400' : 'text-[var(--text-muted)]'} />
            {isSyncing ? 'Syncing...' : 'Sync All Now'}
          </button>
          <button onClick={() => triggerSync(undefined, { full: true })} disabled={isSyncing}
            className="w-full text-left flex items-center gap-2.5 px-3 py-2 text-sm text-[var(--text-tertiary)] hover:bg-[var(--surface-2)] rounded-md disabled:opacity-50">
            <RefreshCw size={14} className="text-[var(--text-muted)]" />
            Force Full Sync
          </button>
          <button className="w-full text-left flex items-center gap-2.5 px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-2)] rounded-md">
            <Database size={14} className="text-[var(--text-muted)]" />
            Export Data
          </button>
          </div>
          </>
        )}
      </aside>

      {/* Main Content */}
      <main ref={mainContentRef} className={`flex-1 p-6 ${activeSection === 'tags' ? 'overflow-hidden' : 'overflow-y-auto'}`}>
        <div className={`${
          activeSection === 'tags'
            ? 'h-full min-h-0 w-full'
            : activeSection === 'listGroups'
              ? 'max-w-7xl'
              : 'max-w-4xl'
        }`}>
          <AnimatePresence mode="wait">
            {activeSection === 'dashboard' && (
              <motion.div key="dashboard" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <DashboardKpiSettings />
              </motion.div>
            )}
            {activeSection === 'contextThemes' && (
              <motion.div key="context-themes" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <ContextThemesSection />
              </motion.div>
            )}
            {activeSection === 'general' && (
              <motion.div key="general" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <GeneralSettingsSection />
              </motion.div>
            )}
            {activeSection === 'connectors' && (
              <motion.div key="connectors" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <ConnectorsSection
                  connectors={connectors.filter(c => !c.deletedAt)}
                  sourceLists={sourceLists}
                  loading={loading}
                  syncingConnectorIds={syncingConnectorIds}
                  queuedSyncConnectorIds={queuedSyncConnectorIds}
                  onToggle={toggleConnector}
                  onSync={triggerSync}
                  onDelete={(id) => {
                    deleteConnector(id);
                    setSelectedConnector(null);
                    updateConnectorRoute(null, 'general', true);
                  }}
                  onUpdate={updateConnector}
                  onTested={fetchData}
                  onPurgeSourceList={purgeRetainedSourceList}
                  onAdd={openAddConnector}
                  selectedConnector={selectedConnector}
                  onSelect={selectConnector}
                  selectedTab={selectedConnectorTab}
                  onTabChange={selectConnectorTab}
                  deletedConnectors={connectors.filter(c => c.deletedAt)}
                  onRestore={restoreConnector}
                  onPermanentDelete={permanentlyDeleteConnector}
                />
              </motion.div>
            )}
            {activeSection === 'sync' && (
              <motion.div key="sync" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <SyncHistorySection connectors={connectors} />
              </motion.div>
            )}
            {activeSection === 'priorityEntities' && (
              <motion.div key="priority-entities" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <PriorityEntitiesPanel />
              </motion.div>
            )}
            {activeSection === 'listGroups' && (
              <motion.div key="list-groups" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <ListGroupsSection
                  connectors={connectors}
                  sourceLists={sourceLists}
                  listGroups={listGroups}
                  loading={loading}
                  onCreateGroup={createListGroup}
                  onUpdateGroup={updateListGroup}
                  onDeleteGroup={deleteListGroup}
                  onAssignList={assignSourceListToGroup}
                  onRefresh={fetchData}
                  onRenameList={handleRenameList}
                  onUpdateAppearance={updateSourceListAppearance}
                />
              </motion.div>
            )}
            {activeSection === 'integrations' && (
              <motion.div key="integrations" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <IntegrationsSection />
              </motion.div>
            )}
            {activeSection === 'triageSources' && (
              <motion.div key="triageSources" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <TriageSourcesSection />
              </motion.div>
            )}
            {activeSection === 'contentTypes' && (
              <motion.div key="contentTypes" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <ContentTypesSection />
              </motion.div>
            )}
            {activeSection === 'notifications' && (
              <motion.div key="notifications" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <div data-settings-subsection="notification-enrichment" className="scroll-mt-6">
                  <NotificationEnrichmentSection />
                </div>
                <div className="mt-8">
                  <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-4">Push Notifications</h2>
                  <PushNotificationSettings />
                </div>
              </motion.div>
            )}
            {activeSection === 'storage' && (
              <motion.div key="storage" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <StorageSection />
              </motion.div>
            )}
            {activeSection === 'runtime' && (
              <motion.div key="runtime" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <RuntimeTelemetrySection />
              </motion.div>
            )}
            {activeSection === 'shortcuts' && (
              <motion.div key="shortcuts" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <ShortcutsSection />
              </motion.div>
            )}
            {activeSection === 'tags' && (
              <motion.div className="h-full min-h-0" key="tags" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <TagReviewPanel />
              </motion.div>
            )}
            {activeSection === 'ai' && (
              <motion.div key="ai" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <AIProviderSection />
              </motion.div>
            )}
            {activeSection === 'mode' && (
              <motion.div key="mode" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <AppModeSection />
              </motion.div>
            )}
            {activeSection === 'about' && (
              <motion.div key="about" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                <AboutSection />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

    </div>

    <AnimatePresence>
      {showAddModal && (
        <AddConnectorModal
          onClose={closeAddConnector}
          onAdded={connectorAdded}
          classificationDefaults={classificationDefaults}
          connectors={connectors}
          initialType={initialConnectorType}
        />
      )}
    </AnimatePresence>
    </>
  );
}
