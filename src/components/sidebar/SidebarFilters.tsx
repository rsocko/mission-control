'use client';

import React from 'react';
import Image from 'next/image';
import * as ContextMenu from '@radix-ui/react-context-menu';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Bot, Check, Globe, CheckCircle2, PanelLeftClose, PanelLeftOpen, Search, ChevronRight, Sun, ChevronsUpDown, ChevronsDownUp, FolderOpen, List, Flame, Star, Clock, User, Tag, Bookmark, Sparkles, Settings2, Eye, EyeOff, X, Hourglass, Inbox, CalendarDays, CalendarX2, Filter, Pencil, Pin, PinOff, Plus, Repeat, Trash2, MoreHorizontal } from 'lucide-react';
import { AnimatedCounter } from '@/components/ui/AnimatedCounter';
import { IconRenderer } from '@rsocko/icon-picker/renderer';
import {
  ConnectorIcon,
  resolveSourceListIconValue,
  SourceListIcon,
} from '@/components/sources/SourceIcons';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select';
import { isSyntheticTag } from '@/lib/utils/synthetic-tags';
import type {
  DashboardProjectViewModel as HubProject,
  DashboardTaskResponseViewModel as TaskResponse,
  DashboardTaskTagViewModel as TaskTag,
  EnabledSource,
  ListGroup,
  SavedQuickFilter,
  SavedView,
  SourceList,
} from '@/types/dashboard';
import { PRIORITY_COLORS, PRIORITY_LABELS, STATUS_COLORS, STATUS_LABELS } from '@/types/dashboard';
import type { SidebarMode } from '@/lib/hooks/useSidebarExpanded';
import { ViewInGraphLink } from '@/components/graph/ViewInGraphLink';
import type { GraphOrigin } from '@/lib/graph/graph-navigation';
import { taskFilterContextFromSavedView } from '@/lib/task-filter-context';
import {
  getQuickFilterVisibility,
  isQuickFilterVisible,
  QUICK_FILTERS,
  type QuickFilterIcon,
  type QuickFilterVisibility,
} from '@/lib/tasks/quick-filters';
import { SidebarNavItem } from './SidebarNavItem';
import { useTaskShortcuts } from '@/lib/hooks/useTaskShortcuts';
import {
  recordRecentTaskShortcut,
  taskShortcutFromList,
  taskShortcutFromSavedView,
  taskShortcutFromSource,
  type TaskShortcut,
} from '@/lib/navigation/task-shortcuts';

const TAG_DEFAULT_COUNT = 10;

const QUICK_FILTER_VISIBILITY_LABELS: Record<QuickFilterVisibility, string> = {
  always: 'Always',
  'when-not-empty': 'When not empty',
  hidden: 'Hidden',
};

function QuickFilterVisibilityIcon({ visibility }: { visibility: QuickFilterVisibility }) {
  if (visibility === 'always') return <Eye size={14} />;
  if (visibility === 'when-not-empty') return <Hourglass size={14} />;
  return <EyeOff size={14} />;
}

function matchesSourceListFilter(sourceList: SourceList, listFilter: string | null): boolean {
  return listFilter === sourceList.sourceId
    || listFilter === `${sourceList.connectorInstanceId}:${sourceList.sourceId}`;
}

interface SidebarFiltersProps {
  data: {
    taskResponse: TaskResponse;
    enabledSources: EnabledSource[];
    sourceLists: SourceList[];
    listGroups: ListGroup[];
    allTags: TaskTag[];
    projects: HubProject[];
    savedViews: SavedView[];
    savedQuickFilters?: SavedQuickFilter[];
    allSourceCounts: Record<string, number>;
    loading: boolean;
    quickFilterCountsAvailable?: boolean;
  };
  filters: {
    sourceFilter: string | null;
    listFilter: string | null;
    listGroupFilter: string | null;
    tagFilter: string[];
    quickFilter: string | null;
    projectFilter: string | null;
    priorityFilter: string[];
    statusFilter: string[];
    hiddenQuickFilters: string[];
    quickFilterVisibility: Record<string, QuickFilterVisibility>;
    activeSavedQuickFilterId?: string | null;
  };
  sidebar: {
    sidebarExpanded: boolean;
    sidebarMode: SidebarMode;
    collapsedSections: Set<string>;
    expandedSourceLists: Set<string>;
    collapsedListGroups: Set<string>;
    listSearch: string;
    tagSearch: string;
    tagsExpanded: boolean;
  };
  actions: {
    setSourceFilter: (v: string | null) => void;
    setListFilter: (v: string | null) => void;
    setListGroupFilter: (v: string | null) => void;
    setTagFilter: React.Dispatch<React.SetStateAction<string[]>>;
    setQuickFilter: (v: string | null) => void;
    setProjectFilter: (v: string | null) => void;
    setPriorityFilter: React.Dispatch<React.SetStateAction<string[]>>;
    setStatusFilter: React.Dispatch<React.SetStateAction<string[]>>;
    setSidebarExpanded: (v: boolean) => void;
    setSidebarMode: (mode: SidebarMode) => void;
    toggleSection: (section: string) => void;
    setExpandedSourceLists: React.Dispatch<React.SetStateAction<Set<string>>>;
    setCollapsedListGroups: React.Dispatch<React.SetStateAction<Set<string>>>;
    setListSearch: (v: string) => void;
    setTagSearch: (v: string) => void;
    setTagsExpanded: (v: boolean) => void;
    applyView: (view: SavedView) => void;
    editView?: (view: SavedView) => void;
    deleteView?: (id: string) => void;
    startNewQuickFilter?: () => void;
    applyQuickFilter?: (filter: SavedQuickFilter) => void;
    clearSavedQuickFilter?: () => void;
    editQuickFilter?: (filter: SavedQuickFilter) => void;
    deleteQuickFilter?: (id: string) => void;
    setQuickFilterVisibility: (filterId: string, visibility: QuickFilterVisibility) => void;
  };
  computed: {
    sourceHasLists: (sourceType: string) => boolean;
    getSourceListsForType: (sourceType: string) => SourceList[];
    graphOrigin?: GraphOrigin;
  };
}

export function SidebarFilters({ data, filters, sidebar, actions, computed }: SidebarFiltersProps) {
  const {
    taskResponse, enabledSources, sourceLists, listGroups, allTags,
    projects, savedViews, savedQuickFilters = [], allSourceCounts, loading,
    quickFilterCountsAvailable = true,
  } = data;
  const {
    sourceFilter, listFilter, listGroupFilter, tagFilter, quickFilter, projectFilter,
    priorityFilter, statusFilter,
    hiddenQuickFilters, quickFilterVisibility, activeSavedQuickFilterId,
  } = filters;
  const {
    sidebarExpanded, sidebarMode, collapsedSections, expandedSourceLists, collapsedListGroups,
    listSearch, tagSearch, tagsExpanded,
  } = sidebar;
  const {
    setSourceFilter, setListFilter, setListGroupFilter, setTagFilter, setQuickFilter, setProjectFilter,
    setPriorityFilter, setStatusFilter,
    setSidebarExpanded, setSidebarMode, toggleSection, setExpandedSourceLists, setCollapsedListGroups,
    setListSearch, setTagSearch, setTagsExpanded, applyView, editView, deleteView,
    startNewQuickFilter, applyQuickFilter, clearSavedQuickFilter,
    editQuickFilter, deleteQuickFilter,
    setQuickFilterVisibility,
  } = actions;
  const {
    sourceHasLists, getSourceListsForType,
    graphOrigin,
  } = computed;

  const [showFilterSettings, setShowFilterSettings] = React.useState(false);
  const { pinnedIds, togglePinned } = useTaskShortcuts();
  const visibleQuickFilters = QUICK_FILTERS.filter((filter) => isQuickFilterVisible(
    filter,
    taskResponse.stats,
    quickFilterVisibility,
    {
      activeFilter: quickFilter,
      countsAvailable: quickFilterCountsAvailable,
      loading,
      legacyHiddenFilters: hiddenQuickFilters,
    },
  ));
  const selectedSourceList = sourceLists.find(sourceList =>
    matchesSourceListFilter(sourceList, listFilter)
  );

  // Collapsed mini rail: show only icons for quick navigation
  if (sidebarMode === 'collapsed') {
    return (
      <aside
        aria-label="Task filters (collapsed)"
        className="hidden sm:flex w-12 bg-[var(--surface-1)] border-r border-[var(--border)] py-3 flex-col items-center gap-1 flex-shrink-0 transition-[width] duration-200 overflow-hidden"
      >
        {/* Expand button */}
        <button
          onClick={() => setSidebarMode('normal')}
          className="p-2 rounded-[var(--radius-md)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors duration-100 mb-2"
          aria-label="Expand sidebar"
          title="Expand sidebar"
        >
          <PanelLeftOpen size={16} />
        </button>

        <div className="w-6 h-px bg-[var(--border)] mb-2" />

        {/* Quick filter icons */}
        <button
          onClick={() => setSourceFilter(null)}
          className={`p-2 rounded-[var(--radius-md)] transition-colors duration-100 ${
            !sourceFilter ? 'text-[var(--accent)] bg-[var(--accent)]/10' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]'
          }`}
          title="All Sources"
          aria-label="All Sources"
        >
          <Globe size={16} />
        </button>

        {enabledSources.filter(s => !s.notificationOnly).slice(0, 5).map(src => (
          <button
            key={src.type}
            onClick={() => setSourceFilter(sourceFilter === src.type ? null : src.type)}
            className={`p-2 rounded-[var(--radius-md)] transition-colors duration-100 ${
              sourceFilter === src.type ? 'text-[var(--accent)] bg-[var(--accent)]/10' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]'
            }`}
            title={src.type}
            aria-label={`Filter by ${src.type}`}
          >
            <ConnectorIcon connectorType={src.type} size={16} />
          </button>
        ))}

        <div className="w-6 h-px bg-[var(--border)] my-2" />

        {/* Quick filter shortcuts */}
        {visibleQuickFilters
          .filter((filter) => ['today', 'overdue', 'high'].includes(filter.id))
          .map((filter) => (
            <button
              key={filter.id}
              onClick={() => setQuickFilter(quickFilter === filter.id ? null : filter.id)}
              className={`p-2 rounded-[var(--radius-md)] transition-colors duration-100 ${
                quickFilter === filter.id
                  ? `${filter.iconClassName} bg-[var(--surface-3)]`
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]'
              }`}
              title={filter.label}
              aria-label={filter.label}
            >
              <QuickFilterIcon icon={filter.icon} size={16} />
            </button>
          ))}

        {projects.length > 0 && (
          <>
            <div className="w-6 h-px bg-[var(--border)] my-2" />
            <button
              onClick={() => setProjectFilter(null)}
              className={`p-2 rounded-[var(--radius-md)] transition-colors duration-100 ${
                !projectFilter ? 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]'
              }`}
              title="Projects"
              aria-label="Projects"
            >
              <FolderOpen size={16} />
            </button>
          </>
        )}

        {allTags.length > 0 && (
          <>
            <div className="w-6 h-px bg-[var(--border)] my-2" />
            <button
              onClick={() => {}}
              className="p-2 rounded-[var(--radius-md)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors duration-100"
              title="Tags"
              aria-label="Tags"
            >
              <Tag size={16} />
            </button>
          </>
        )}

        {savedViews.length > 0 && (
          <>
            <div className="w-6 h-px bg-[var(--border)] my-2" />
            <button
              onClick={() => {}}
              className="p-2 rounded-[var(--radius-md)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors duration-100"
              title="Saved Views"
              aria-label="Saved Views"
            >
              <Bookmark size={16} />
            </button>
          </>
        )}
      </aside>
    );
  }

  return (
    <aside aria-label="Task filters" className={`hidden sm:flex flex-col ${showFilterSettings ? 'w-96' : sidebarExpanded ? 'w-80' : 'w-56'} bg-[var(--surface-1)] border-r border-[var(--border)] p-4 overflow-y-auto overflow-x-hidden flex-shrink-0 transition-[width] duration-200`}>
      {/* Sources Section */}
      <div className="mb-4">
        <div className="flex items-center justify-between mb-2">
          <button
            onClick={() => toggleSection('sources')}
            className="flex-1 flex items-center gap-1 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wide hover:text-[var(--text-secondary)] transition-colors"
          >
            <ChevronRight size={11} className={`transition-transform duration-150 ${collapsedSections.has('sources') ? '' : 'rotate-90'}`} />
            Sources
            {collapsedSections.has('sources') && sourceFilter && (
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] ml-1 flex-shrink-0" />
            )}
          </button>
          <button
            onClick={() => setSidebarMode(sidebarExpanded ? 'collapsed' : 'expanded')}
            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors duration-100"
            aria-label={sidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
            title={sidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
          >
            {sidebarExpanded ? <PanelLeftClose size={13} /> : <PanelLeftOpen size={13} />}
          </button>
        </div>
        {!collapsedSections.has('sources') && (
        <div className="space-y-1">
          <SidebarNavItem
            icon={<Globe size={14} className="text-blue-400" />}
            label="All Sources"
            count={Object.keys(allSourceCounts).length > 0
              ? Object.values(allSourceCounts).reduce((sum, c) => sum + c, 0)
              : taskResponse.stats.totalOpen
            }
            active={!sourceFilter}
            onClick={() => { setSourceFilter(null); setListFilter(null); }}
          />
          {enabledSources.filter(s => !s.notificationOnly).map((source) => {
            const hasLists = sourceHasLists(source.type);
            const isListsExpanded = expandedSourceLists.has(source.type);
            const showLists = isListsExpanded;
            const currentSourceLists = showLists ? getSourceListsForType(source.type) : [];
            const hasActiveChildList = sourceFilter === source.type && !!listFilter && !isListsExpanded;
            const sourceShortcut = taskShortcutFromSource(source);
            return (
            <div key={source.type} className="group">
              <SidebarNavItem
                icon={<ConnectorIcon connectorType={source.type} size={14} />}
                label={source.name}
                count={allSourceCounts[source.type] || 0}
                active={sourceFilter === source.type}
                suffix={hasActiveChildList ? <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] flex-shrink-0" /> : undefined}
                onClick={() => {
                  recordRecentTaskShortcut(sourceShortcut);
                  setSourceFilter(source.type);
                  setListFilter(null);
                  setListSearch('');
                  if (hasLists) {
                    setExpandedSourceLists((prev) => {
                      const next = new Set(prev);
                      if (sourceFilter === source.type) {
                        if (next.has(source.type)) next.delete(source.type);
                        else next.add(source.type);
                      } else {
                        next.add(source.type);
                      }
                      return next;
                    });
                  }
                }}
                overlayAction={(
                  <TaskShortcutPinButton
                    shortcut={sourceShortcut}
                    pinned={pinnedIds.has(sourceShortcut.id)}
                    onToggle={togglePinned}
                    revealClassName="group-hover/nav:opacity-100 group-focus-within/nav:opacity-100"
                  />
                )}
                action={hasLists ? (
                  <div className="flex shrink-0 items-center pr-1">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedSourceLists((prev) => {
                          const next = new Set(prev);
                          if (next.has(source.type)) next.delete(source.type);
                          else next.add(source.type);
                          return next;
                        });
                      }}
                      className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors duration-100 shrink-0"
                      aria-label={isListsExpanded ? 'Collapse lists' : 'Expand lists'}
                      title={isListsExpanded ? 'Collapse lists' : 'Expand lists'}
                    >
                      {isListsExpanded ? <ChevronsDownUp size={12} /> : <ChevronsUpDown size={12} />}
                    </button>
                  </div>
                ) : undefined}
              />
              {showLists && currentSourceLists.length > 0 && (
                <SourceListSection
                  source={source}
                  currentSourceLists={currentSourceLists}
                  listGroups={listGroups}
                  listSearch={listSearch}
                  listFilter={listFilter}
                  listGroupFilter={listGroupFilter}
                  collapsedListGroups={collapsedListGroups}
                  setListSearch={setListSearch}
                  setSourceFilter={setSourceFilter}
                  setListFilter={setListFilter}
                  setListGroupFilter={setListGroupFilter}
                  setCollapsedListGroups={setCollapsedListGroups}
                  pinnedIds={pinnedIds}
                  togglePinned={togglePinned}
                />
              )}
            </div>
            );
          })}
        </div>
        )}
      </div>

      {/* Quick Filters Section */}
      <div className="mb-4">
        <div className="flex items-center gap-1 mb-2">
          <button
            onClick={() => toggleSection('quickFilters')}
            className="flex-1 flex items-center gap-1 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wide hover:text-[var(--text-secondary)] transition-colors"
          >
            <ChevronRight size={11} className={`transition-transform duration-150 ${collapsedSections.has('quickFilters') ? '' : 'rotate-90'}`} />
            Quick Filters
            {collapsedSections.has('quickFilters') && quickFilter && (
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] ml-1 flex-shrink-0" />
            )}
          </button>
          <button
            onClick={() => setShowFilterSettings(!showFilterSettings)}
            className={`p-0.5 rounded transition-colors ${showFilterSettings ? 'text-[var(--accent)]' : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]'}`}
            title="Configure visible filters"
            aria-label="Configure visible filters"
          >
            <Settings2 size={11} />
          </button>
          {startNewQuickFilter ? (
            <button
              type="button"
              onClick={startNewQuickFilter}
              className="rounded p-0.5 text-[var(--text-tertiary)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-secondary)]"
              title="Save current filters as a quick filter"
              aria-label="Save current filters as a quick filter"
            >
              <Plus size={12} />
            </button>
          ) : null}
        </div>
        {showFilterSettings && (
          <div className="mb-2 space-y-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-2">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-1 text-xs uppercase tracking-wide text-[var(--text-tertiary)]">
              <span>Filter</span>
              <span className="text-right">Rule</span>
            </div>
            {QUICK_FILTERS.map((filter) => {
              const visibility = getQuickFilterVisibility(
                filter,
                quickFilterVisibility,
                hiddenQuickFilters,
              );
              const visibilityLabel = QUICK_FILTER_VISIBILITY_LABELS[visibility];

              return (
                <div key={filter.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-1 text-xs text-[var(--text-secondary)]">
                  <span className="min-w-0 truncate" title={filter.label}>{filter.label}</span>
                  <Select
                    value={visibility}
                    onValueChange={(nextVisibility) => setQuickFilterVisibility(
                      filter.id,
                      nextVisibility as QuickFilterVisibility,
                    )}
                  >
                    <SelectTrigger
                      variant="inline"
                      aria-label={`${filter.label} visibility: ${visibilityLabel}`}
                      title={visibilityLabel}
                      className="ml-auto w-10 shrink-0 justify-end"
                    >
                      <QuickFilterVisibilityIcon visibility={visibility} />
                    </SelectTrigger>
                    <SelectContent align="end" className="min-w-40">
                      <SelectItem value="always">Always</SelectItem>
                      <SelectItem value="when-not-empty">When not empty</SelectItem>
                      <SelectItem value="hidden">Hidden</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              );
            })}
          </div>
        )}
        {!collapsedSections.has('quickFilters') && (
        <div className="space-y-1">
          {visibleQuickFilters.map((filter) => (
            <SidebarNavItem
              key={filter.id}
              icon={(
                <QuickFilterIcon
                  icon={filter.icon}
                  size={14}
                  className={filter.iconClassName}
                />
              )}
              label={filter.label}
              count={taskResponse.stats[filter.statKey] ?? 0}
              active={quickFilter === filter.id}
              onClick={() => setQuickFilter(quickFilter === filter.id ? null : filter.id)}
            />
          ))}
          {savedQuickFilters.map((filter) => {
            const active = activeSavedQuickFilterId === filter.id;
            return (
              <div key={filter.id} className="group flex items-center">
                <div className="min-w-0 flex-1">
                  <SidebarNavItem
                    icon={(
                      <IconRenderer
                        value={filter.icon}
                        size={14}
                        color={filter.iconColor}
                        fallback={<Filter size={14} />}
                      />
                    )}
                    label={filter.name}
                    count={0}
                    active={active}
                    onClick={() => {
                      if (active) clearSavedQuickFilter?.();
                      else applyQuickFilter?.(filter);
                    }}
                  />
                </div>
                {editQuickFilter ? <button
                  type="button"
                  onClick={() => editQuickFilter(filter)}
                  className="rounded p-1 text-[var(--text-muted)] opacity-0 transition-[color,opacity] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] group-hover:opacity-100 group-focus-within:opacity-100"
                  aria-label={`Edit ${filter.name}`}
                  title={`Edit ${filter.name}`}
                >
                  <Pencil size={12} />
                </button> : null}
                {deleteQuickFilter ? <button
                  type="button"
                  onClick={() => deleteQuickFilter(filter.id)}
                  className="rounded p-1 text-[var(--text-muted)] opacity-0 transition-[color,opacity] hover:bg-red-500/10 hover:text-red-400 group-hover:opacity-100 group-focus-within:opacity-100"
                  aria-label={`Delete ${filter.name}`}
                  title={`Delete ${filter.name}`}
                >
                  <Trash2 size={12} />
                </button> : null}
              </div>
            );
          })}
        </div>
        )}
      </div>

      {/* Saved Views Section */}
      {savedViews.length > 0 && (
        <div className="mb-4">
          <button
            onClick={() => toggleSection('savedViews')}
            className="w-full flex items-center gap-1 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wide mb-2 hover:text-[var(--text-secondary)] transition-colors"
          >
            <ChevronRight size={11} className={`transition-transform duration-150 ${collapsedSections.has('savedViews') ? '' : 'rotate-90'}`} />
            Saved Views
          </button>
          {!collapsedSections.has('savedViews') && (
          <div className="space-y-1">
            {savedViews.map((view) => (
              <div key={view.id} className="flex items-center group">
                <div className="flex-1">
                  <SidebarNavItem
                    icon={(
                      <IconRenderer
                        value={view.icon}
                        size={14}
                        color={view.iconColor}
                        fallback={<Bookmark size={14} />}
                      />
                    )}
                    label={view.name}
                    count={0}
                    onClick={() => {
                      recordRecentTaskShortcut(taskShortcutFromSavedView(view));
                      applyView(view);
                    }}
                    overlayAction={(
                      <TaskShortcutPinButton
                        shortcut={taskShortcutFromSavedView(view)}
                        pinned={pinnedIds.has(`saved-view:${view.id}`)}
                        onToggle={togglePinned}
                        revealClassName="group-hover/nav:opacity-100 group-focus-within/nav:opacity-100"
                      />
                    )}
                    action={graphOrigin ? (
                      <ViewInGraphLink
                        context={view.filterContext ?? taskFilterContextFromSavedView(view.filters)}
                        origin={graphOrigin}
                        collectionLabel={view.name}
                        compact
                        onClick={(event) => {
                          event.stopPropagation();
                        }}
                        className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                      />
                    ) : undefined}
                  />
                </div>
                {editView ? (
                  <button
                    type="button"
                    onClick={() => editView(view)}
                    className="rounded p-1 text-[var(--text-muted)] opacity-0 transition-[color,opacity] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] group-hover:opacity-100 group-focus-within:opacity-100"
                    aria-label={`Edit ${view.name}`}
                    title={`Edit ${view.name}`}
                  >
                    <Pencil size={12} />
                  </button>
                ) : null}
                {deleteView ? (
                  <button
                    type="button"
                    onClick={() => deleteView(view.id)}
                    className="rounded p-1 text-[var(--text-muted)] opacity-0 transition-[color,opacity] hover:bg-red-500/10 hover:text-red-400 group-hover:opacity-100 group-focus-within:opacity-100"
                    aria-label={`Delete ${view.name}`}
                    title={`Delete ${view.name}`}
                  >
                    <Trash2 size={12} />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          )}
        </div>
      )}

      {/* Projects Section */}
      <div className="mb-4">
        <button
          onClick={() => toggleSection('projects')}
          className="w-full flex items-center gap-1 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wide mb-2 hover:text-[var(--text-secondary)] transition-colors"
        >
          <ChevronRight size={11} className={`transition-transform duration-150 ${collapsedSections.has('projects') ? '' : 'rotate-90'}`} />
          Projects
          {collapsedSections.has('projects') && projectFilter && (
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] ml-1 flex-shrink-0" />
          )}
        </button>
        {!collapsedSections.has('projects') && (
        <>
        {projects.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)] italic">No projects yet</p>
        ) : (
          <ProjectCategoryGroups
            projects={projects}
            projectFilter={projectFilter}
            setProjectFilter={setProjectFilter}
            collapsedSections={collapsedSections}
            toggleSection={toggleSection}
          />
        )}
        </>
        )}
      </div>

      {/* Priority Section */}
      <div className="mb-4">
        <div className="flex items-center justify-between mb-2">
          <button
            onClick={() => toggleSection('priority')}
            className="flex-1 flex items-center gap-1 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wide hover:text-[var(--text-secondary)] transition-colors"
          >
            <ChevronRight size={11} className={`transition-transform duration-150 ${collapsedSections.has('priority') ? '' : 'rotate-90'}`} />
            Priority
            {collapsedSections.has('priority') && priorityFilter.length > 0 && (
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] ml-1 flex-shrink-0" />
            )}
          </button>
          {priorityFilter.length > 0 && (
            <button
              onClick={() => setPriorityFilter([])}
              className="text-xs font-normal normal-case tracking-normal text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
            >
              <X size={10} className="inline" /> Clear
            </button>
          )}
        </div>
        {!collapsedSections.has('priority') && (
          <div className="flex flex-wrap gap-1">
            {(['critical', 'high', 'medium', 'low', 'none'] as const).map((p) => {
              const isActive = priorityFilter.includes(p);
              const count = priorityFilter.length === 0 ? taskResponse.facetCounts.priorities[p] ?? 0 : 0;
              return (
                <button
                  key={p}
                  onClick={() => setPriorityFilter((prev) =>
                    prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
                  )}
                  className={`rounded-full px-2 py-0.5 text-xs font-medium border transition-colors ${PRIORITY_COLORS[p]} ${
                    isActive ? 'ring-2 ring-[var(--accent)] border-[var(--accent)]' : 'hover:opacity-80'
                  }`}
                >
                  {PRIORITY_LABELS[p] !== '—' ? `${PRIORITY_LABELS[p]} ${p}` : 'None'}
                  {isActive ? <span className="ml-1"><Check size={10} /></span> : count > 0 ? <span className="ml-1 opacity-60">{count}</span> : null}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Status Section */}
      <div className="mb-4">
        <div className="flex items-center justify-between mb-2">
          <button
            onClick={() => toggleSection('status')}
            className="flex-1 flex items-center gap-1 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wide hover:text-[var(--text-secondary)] transition-colors"
          >
            <ChevronRight size={11} className={`transition-transform duration-150 ${collapsedSections.has('status') ? '' : 'rotate-90'}`} />
            Status
            {collapsedSections.has('status') && statusFilter.length > 0 && (
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] ml-1 flex-shrink-0" />
            )}
          </button>
          {statusFilter.length > 0 && (
            <button
              onClick={() => setStatusFilter([])}
              className="text-xs font-normal normal-case tracking-normal text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
            >
              <X size={10} className="inline" /> Clear
            </button>
          )}
        </div>
        {!collapsedSections.has('status') && (
          <div className="flex flex-wrap gap-1">
            {(['todo', 'in_progress', 'done', 'cancelled'] as const).map((s) => {
              const isActive = statusFilter.includes(s);
              const count = statusFilter.length === 0 ? taskResponse.facetCounts.statuses[s] ?? 0 : 0;
              return (
                <button
                  key={s}
                  onClick={() => setStatusFilter((prev) =>
                    prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]
                  )}
                  className={`rounded-full px-2 py-0.5 text-xs font-medium border transition-colors ${STATUS_COLORS[s] || ''} ${
                    isActive ? 'ring-2 ring-[var(--accent)] border-[var(--accent)]' : 'hover:opacity-80'
                  }`}
                >
                  {STATUS_LABELS[s]}
                  {isActive ? <span className="ml-1"><Check size={10} /></span> : count > 0 ? <span className="ml-1 opacity-60">{count}</span> : null}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Tags Section */}
      <div className="mb-4">
        <div className="flex items-center justify-between mb-2">
          <button
            onClick={() => toggleSection('tags')}
            className="flex-1 flex items-center gap-1 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wide hover:text-[var(--text-secondary)] transition-colors"
          >
            <ChevronRight size={11} className={`transition-transform duration-150 ${collapsedSections.has('tags') ? '' : 'rotate-90'}`} />
            Tags{sourceFilter && <span className="ml-1 normal-case font-normal text-[var(--text-muted)]">({listFilter && enabledSources.find(s => s.type === sourceFilter)?.tagScope === 'per-list' ? selectedSourceList?.name || sourceFilter : enabledSources.find(s => s.type === sourceFilter)?.name || sourceFilter})</span>}
            {collapsedSections.has('tags') && tagFilter.length > 0 && (
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] ml-1 flex-shrink-0" />
            )}
          </button>
          {tagFilter.length > 0 && (
            <button
              onClick={() => setTagFilter([])}
              className="text-xs font-normal normal-case tracking-normal text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
            >
              <X size={10} className="inline" /> Clear
            </button>
          )}
        </div>
        {!collapsedSections.has('tags') && (
        <div>
          {(allTags.length > TAG_DEFAULT_COUNT || tagSearch) && (
            <div className="relative mb-2">
              <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                placeholder="Filter tags..."
                value={tagSearch}
                onChange={(e) => setTagSearch(e.target.value)}
                className="w-full pl-6 pr-2 py-1 text-xs bg-[var(--surface-0)] border border-[var(--border)] rounded text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            </div>
          )}
          <div className="flex flex-wrap gap-1">
            {(() => {
              const sourceFilteredTags = sourceFilter
                ? allTags.filter((tag) => !isSyntheticTag(tag.name) && tag.sources?.includes(sourceFilter))
                : allTags.filter((tag) => !isSyntheticTag(tag.name));
              const sortedTags = [...sourceFilteredTags].sort((a, b) => (b.count || 0) - (a.count || 0));
              const searchedTags = tagSearch
                ? sortedTags.filter((tag) => tag.name.toLowerCase().includes(tagSearch.toLowerCase()))
                : sortedTags;
              const visibleTags = tagsExpanded || tagSearch ? searchedTags : searchedTags.slice(0, TAG_DEFAULT_COUNT);
              return (
                <>
                  {visibleTags.length === 0 && !tagSearch && (
                    <span className="text-xs text-[var(--text-muted)] italic">No tags for this source</span>
                  )}
                  {visibleTags.map((tag) => (
                    <button
                      key={tag.slug}
                      onClick={() => setTagFilter((prev) =>
                        prev.includes(tag.slug)
                          ? prev.filter((t) => t !== tag.slug)
                          : [...prev, tag.slug]
                      )}
                      className={`rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-xs font-medium border border-transparent text-[var(--text-secondary)] transition-colors ${
                        tagFilter.includes(tag.slug)
                          ? 'ring-2 ring-[var(--accent)] border-[var(--accent)]'
                          : 'hover:opacity-80'
                      }`}
                      style={tag.color ? {
                        backgroundColor: `${tag.color}30`,
                        color: `color-mix(in oklch, ${tag.color} 60%, white)`,
                      } : undefined}
                    >
                      {tag.name}
                    </button>
                  ))}
                  {!tagSearch && searchedTags.length > TAG_DEFAULT_COUNT && (
                    <button
                      onClick={() => setTagsExpanded(!tagsExpanded)}
                      className="text-xs px-2 py-0.5 text-[var(--accent-400)] hover:text-[var(--accent-300)] transition-colors"
                    >
                      {tagsExpanded ? '← Show less' : `+${searchedTags.length - TAG_DEFAULT_COUNT} more`}
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        </div>
        )}
      </div>
    </aside>
  );
}

function QuickFilterIcon({
  icon,
  size,
  className,
}: {
  icon: QuickFilterIcon;
  size: number;
  className?: string;
}) {
  const props = { size, className };
  const icons: Record<QuickFilterIcon, React.ReactNode> = {
    sun: <Sun {...props} />,
    inbox: <Inbox {...props} />,
    flame: <Flame {...props} />,
    calendar: <CalendarDays {...props} />,
    star: <Star {...props} />,
    clock: <Clock {...props} />,
    user: <User {...props} />,
    sparkles: <Sparkles {...props} />,
    completed: <CheckCircle2 {...props} />,
    repeat: <Repeat {...props} />,
    waiting: <Hourglass {...props} />,
    'no-date': <CalendarX2 {...props} />,
    delegated: <Bot {...props} />,
  };
  return icons[icon];
}

function TaskShortcutPinButton({
  shortcut,
  pinned,
  onToggle,
  visible = false,
  revealClassName = 'group-hover:opacity-100 group-focus-within:opacity-100',
}: {
  shortcut: TaskShortcut;
  pinned: boolean;
  onToggle: (shortcut: TaskShortcut) => boolean;
  visible?: boolean;
  revealClassName?: string;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onToggle(shortcut);
      }}
      className={`shrink-0 rounded p-1 transition-[color,opacity] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] focus-visible:opacity-100 ${
        pinned ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
      } ${visible ? 'opacity-100' : `opacity-0 ${revealClassName}`}`}
      aria-label={`${pinned ? 'Unpin' : 'Pin'} ${shortcut.label}`}
      title={`${pinned ? 'Unpin' : 'Pin'} ${shortcut.label} in task navigation`}
    >
      {pinned ? <PinOff size={12} /> : <Pin size={12} />}
    </button>
  );
}

function SourceListNavRow({
  source,
  sourceList,
  active,
  pinned,
  onSelect,
  onTogglePinned,
}: {
  source: EnabledSource;
  sourceList: SourceList;
  active: boolean;
  pinned: boolean;
  onSelect: () => void;
  onTogglePinned: (shortcut: TaskShortcut) => boolean;
}) {
  const shortcut = taskShortcutFromList(source, sourceList);
  const showDedicatedIcon = Boolean(resolveSourceListIconValue(sourceList))
    || (source.type === 'github-issues' && sourceList.type === 'repo');
  const menuClassName = 'z-50 min-w-40 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] p-1 shadow-xl';
  const itemClassName = 'flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-xs text-[var(--text-secondary)] outline-none data-[highlighted]:bg-[var(--surface-2)] data-[highlighted]:text-[var(--text-primary)] [@media(pointer:coarse)]:min-h-11';
  const pinAction = (
    <>
      {pinned ? <PinOff size={13} /> : <Pin size={13} />}
      {pinned ? 'Unpin from task navigation' : 'Pin to task navigation'}
    </>
  );
  return (
    <div className="flex items-center">
      <ContextMenu.Root>
        <ContextMenu.Trigger asChild>
          <button
            type="button"
            onClick={onSelect}
            className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              active
                ? 'bg-[var(--accent)]/15 text-[var(--accent)] font-medium'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span className="inline-flex min-w-0 items-center gap-1">
              {showDedicatedIcon && (
                <SourceListIcon connectorType={source.type} list={sourceList} />
              )}
              <span className="truncate">{sourceList.name}</span>
              {sourceList.selectedForSync === false && (
                <span className="shrink-0 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-xs uppercase tracking-wide text-amber-400">
                  Not syncing
                </span>
              )}
            </span>
            <AnimatedCounter
              value={sourceList.taskCount}
              className="ml-auto w-8 shrink-0 text-right text-xs tabular-nums text-[var(--text-muted)]"
            />
          </button>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content className={menuClassName} collisionPadding={8}>
            <ContextMenu.Item className={itemClassName} onSelect={() => onTogglePinned(shortcut)}>
              {pinAction}
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={`Actions for ${sourceList.name}`}
            title={`Actions for ${sourceList.name}`}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          >
            <MoreHorizontal size={14} aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={menuClassName} align="end" sideOffset={4} collisionPadding={8}>
            <DropdownMenu.Item className={itemClassName} onSelect={() => onTogglePinned(shortcut)}>
              {pinAction}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

// Sub-component for source list rendering within expanded sources
function SourceListSection({
  source,
  currentSourceLists,
  listGroups,
  listSearch,
  listFilter,
  listGroupFilter,
  collapsedListGroups,
  setListSearch,
  setSourceFilter,
  setListFilter,
  setListGroupFilter,
  setCollapsedListGroups,
  pinnedIds,
  togglePinned,
}: {
  source: EnabledSource;
  currentSourceLists: SourceList[];
  listGroups: ListGroup[];
  listSearch: string;
  listFilter: string | null;
  listGroupFilter: string | null;
  collapsedListGroups: Set<string>;
  setListSearch: (v: string) => void;
  setSourceFilter: (v: string | null) => void;
  setListFilter: (v: string | null) => void;
  setListGroupFilter: (v: string | null) => void;
  setCollapsedListGroups: React.Dispatch<React.SetStateAction<Set<string>>>;
  pinnedIds: Set<string>;
  togglePinned: (shortcut: TaskShortcut) => boolean;
}) {
  const knownGroupIds = new Set(listGroups.map((g) => g.id));
  const sourceListsByGroup = new Map<string, SourceList[]>();
  const ungroupedLists: SourceList[] = [];
  for (const sl of currentSourceLists) {
    if (sl.groupId && knownGroupIds.has(sl.groupId)) {
      const existing = sourceListsByGroup.get(sl.groupId) || [];
      sourceListsByGroup.set(sl.groupId, [...existing, sl]);
    } else {
      ungroupedLists.push(sl);
    }
  }
  const groups = [...listGroups]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .filter((g) => sourceListsByGroup.has(g.id))
    .map((g) => ({
      group: g,
      sourceLists: (sourceListsByGroup.get(g.id) || []).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name)),
    }));

  return (
    <div className="ml-1 mt-1 space-y-0.5">
      <div className="relative mb-2">
        <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
        <input
          type="text"
          placeholder="Filter lists..."
          value={listSearch}
          onChange={(e) => setListSearch(e.target.value)}
          className="w-full pl-6 pr-2 py-1 text-xs bg-[var(--surface-0)] border border-[var(--border)] rounded text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />
      </div>
      {groups.map(({ group, sourceLists: groupedLists }) => {
        const filteredLists = listSearch
          ? groupedLists.filter(sl => sl.name.toLowerCase().includes(listSearch.toLowerCase()))
          : groupedLists;
        if (filteredLists.length === 0) return null;
        const isCollapsed = listSearch ? false : collapsedListGroups.has(group.id);
        const isGroupActive = listGroupFilter === group.id;
        const groupTaskCount = groupedLists.reduce((sum, sl) => sum + sl.taskCount, 0);
        return (
          <div key={group.id} className="space-y-px">
            <div className={`flex w-full items-center gap-1 px-1 py-1 text-xs font-medium transition-colors border-b border-[var(--border-subtle)] ${
              isGroupActive ? 'bg-[var(--accent)]/10 text-[var(--accent)]' : 'text-[var(--text-primary)] hover:text-[var(--accent)]'
            }`}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const next = new Set(collapsedListGroups);
                  if (isCollapsed) {
                    next.delete(group.id);
                  } else {
                    next.add(group.id);
                  }
                  setCollapsedListGroups(next);
                }}
                className="shrink-0 rounded p-0.5 hover:bg-[var(--surface-2)]"
                aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${group.name}`}
                aria-expanded={!isCollapsed}
              >
                <ChevronRight size={10} className={`transition-transform duration-150 ${isCollapsed ? '' : 'rotate-90'}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isGroupActive) {
                    setListGroupFilter(null);
                    setListFilter(null);
                  } else {
                    setSourceFilter(source.type);
                    setListGroupFilter(group.id);
                    setListFilter(null);
                  }
                }}
                className="flex min-w-0 flex-1 items-center"
                aria-pressed={isGroupActive}
              >
                <span className="truncate">{group.name}</span>
                {groupTaskCount > 0 && (
                  <AnimatedCounter value={groupTaskCount} className="ml-auto w-8 shrink-0 text-right text-xs tabular-nums text-[var(--text-muted)]" />
                )}
              </button>
              {isGroupActive && (
                <button
                  onClick={(e) => { e.stopPropagation(); setListGroupFilter(null); }}
                  className="shrink-0 text-[var(--accent)] hover:text-[var(--text-primary)]"
                  title="Clear group filter"
                >×</button>
              )}
              {!isGroupActive && isCollapsed && listFilter && filteredLists.some(sl => matchesSourceListFilter(sl, listFilter)) && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] ml-1 flex-shrink-0" />
              )}
            </div>
            {!isCollapsed && (
              <div className="space-y-px pl-5">
                {filteredLists.map((sl) => (
                  <SourceListNavRow
                    key={sl.id}
                    source={source}
                    sourceList={sl}
                    active={matchesSourceListFilter(sl, listFilter)}
                    pinned={pinnedIds.has(`list:${sl.connectorInstanceId}:${sl.sourceId}`)}
                    onSelect={() => {
                      recordRecentTaskShortcut(taskShortcutFromList(source, sl));
                      setSourceFilter(source.type);
                      setListGroupFilter(null);
                      setListFilter(matchesSourceListFilter(sl, listFilter) ? null : sl.sourceId);
                    }}
                    onTogglePinned={togglePinned}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
      {(() => {
        const filteredUngrouped = listSearch
          ? ungroupedLists.filter(sl => sl.name.toLowerCase().includes(listSearch.toLowerCase()))
          : ungroupedLists;
        if (filteredUngrouped.length === 0) return null;
        const isCollapsed = listSearch ? false : (groups.length > 0 && collapsedListGroups.has('__ungrouped__'));
        return (
          <div className="space-y-px">
            {groups.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const next = new Set(collapsedListGroups);
                  if (isCollapsed) {
                    next.delete('__ungrouped__');
                  } else {
                    next.add('__ungrouped__');
                  }
                  setCollapsedListGroups(next);
                }}
                className="flex w-full items-center gap-1 border-b border-[var(--border-subtle)] px-1 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:text-[var(--accent)]"
                aria-expanded={!isCollapsed}
              >
                <ChevronRight size={10} className={`shrink-0 transition-transform duration-150 ${isCollapsed ? '' : 'rotate-90'}`} />
                <span>Other</span>
              </button>
            )}
            {!isCollapsed && (
              <div className={`${groups.length > 0 ? 'pl-5' : ''} space-y-px`}>
                {filteredUngrouped.map((sl) => (
                  <SourceListNavRow
                    key={sl.id}
                    source={source}
                    sourceList={sl}
                    active={matchesSourceListFilter(sl, listFilter)}
                    pinned={pinnedIds.has(`list:${sl.connectorInstanceId}:${sl.sourceId}`)}
                    onSelect={() => {
                      recordRecentTaskShortcut(taskShortcutFromList(source, sl));
                      setSourceFilter(source.type);
                      setListGroupFilter(null);
                      setListFilter(matchesSourceListFilter(sl, listFilter) ? null : sl.sourceId);
                    }}
                    onTogglePinned={togglePinned}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}

// Sub-component for project category grouping in the sidebar
function ProjectCategoryGroups({
  projects,
  projectFilter,
  setProjectFilter,
  collapsedSections,
  toggleSection,
}: {
  projects: HubProject[];
  projectFilter: string | null;
  setProjectFilter: (v: string | null) => void;
  collapsedSections: Set<string>;
  toggleSection: (section: string) => void;
}) {
  // Group projects by category
  const categorized = new Map<string, HubProject[]>();
  const uncategorized: HubProject[] = [];

  for (const project of projects) {
    if (project.category) {
      const existing = categorized.get(project.category) || [];
      categorized.set(project.category, [...existing, project]);
    } else {
      uncategorized.push(project);
    }
  }

  const categories = [...categorized.entries()]
    .sort(([a], [b]) => a.localeCompare(b));

  // If no categories exist, just render flat list
  if (categories.length === 0) {
    return (
      <div className="space-y-1">
        {uncategorized.map((project) => (
          <ProjectSidebarItem key={project.id} project={project} projectFilter={projectFilter} setProjectFilter={setProjectFilter} />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-1">
      {categories.map(([category, categoryProjects]) => {
        const sectionKey = `project-cat:${category}`;
        const isCollapsed = collapsedSections.has(sectionKey);
        return (
          <div key={category} className="space-y-0.5">
            <button
              onClick={() => toggleSection(sectionKey)}
              className="flex items-center gap-1.5 w-full px-2 py-1.5 text-xs font-bold uppercase tracking-[0.06em] text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors border-b border-[var(--border-subtle)]"
            >
              <ChevronRight size={10} className={`shrink-0 transition-transform duration-150 ${isCollapsed ? '' : 'rotate-90'}`} />
              <span className="text-xs leading-none"><FolderOpen size={11} className="inline" /></span>
              <span>{category}</span>
              {isCollapsed && projectFilter && categoryProjects.some(p => p.id === projectFilter) && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] ml-1 flex-shrink-0" />
              )}
            </button>
            {!isCollapsed && (
              <div className="pl-5 space-y-0.5">
                {categoryProjects.map((project) => (
                  <ProjectSidebarItem key={project.id} project={project} projectFilter={projectFilter} setProjectFilter={setProjectFilter} />
                ))}
              </div>
            )}
          </div>
        );
      })}
      {uncategorized.length > 0 && (
        <div className="space-y-0.5">
          <button
            onClick={() => toggleSection('project-cat:__other__')}
            className="flex items-center gap-1.5 w-full px-2 py-1.5 text-xs font-bold uppercase tracking-[0.06em] text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors border-b border-[var(--border-subtle)]"
          >
            <ChevronRight size={10} className={`shrink-0 transition-transform duration-150 ${collapsedSections.has('project-cat:__other__') ? '' : 'rotate-90'}`} />
            <span className="text-xs leading-none"><List size={11} className="inline" /></span>
            <span>Other</span>
          </button>
          {!collapsedSections.has('project-cat:__other__') && (
            <div className="pl-5 space-y-0.5">
              {uncategorized.map((project) => (
                <ProjectSidebarItem key={project.id} project={project} projectFilter={projectFilter} setProjectFilter={setProjectFilter} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ProjectSidebarItem({
  project,
  projectFilter,
  setProjectFilter,
}: {
  project: HubProject;
  projectFilter: string | null;
  setProjectFilter: (v: string | null) => void;
}) {
  const isSyncManagedProject = !!(project.metadata as Record<string, unknown> | undefined)?.syncManaged;
  return (
    <SidebarNavItem
      icon={isSyncManagedProject
        ? <Image src="/icons/connectors/github.svg" alt="GitHub" width={12} height={12} className="flex-shrink-0 opacity-80" />
        : project.icon
          ? <IconRenderer value={project.icon} size={16} color={project.color} />
          : <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: project.color }} />
      }
      label={project.name}
      count={0}
      active={projectFilter === project.id}
      onClick={() => setProjectFilter(projectFilter === project.id ? null : project.id)}
    />
  );
}
