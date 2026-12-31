'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from '@/lib/toast';
import { settingsLogger } from '@/lib/client-logger';
import { loadConnectorData } from '@/lib/connectors/client';
import { useSyncStream } from '@/lib/hooks/useSyncStream';
import type { ConnectorConfig, ListGroup, SourceList } from './components/types';
import { resolveSourceListRefresh } from './source-list-renames';
import type { ContextAppearance } from '@/types';
import type { SensitivityClass } from '@/lib/ai/types';

export function useSettingsAdministration() {
  const queryClient = useQueryClient();
  const {
    progress: syncProgress,
    activeProgresses,
    queuedConnectorIds,
    triggerSync: triggerStreamSync,
  } = useSyncStream();
  const [connectors, setConnectors] = useState<ConnectorConfig[]>([]);
  const [sourceLists, setSourceLists] = useState<SourceList[]>([]);
  const [classificationDefaults, setClassificationDefaults] =
    useState<Record<string, SensitivityClass>>({});
  const [listGroups, setListGroups] = useState<ListGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedConnector, setSelectedConnector] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('connector');
  });
  const pendingRenamesRef = useRef<Map<string, string>>(new Map());
  const sourceListVersionRef = useRef(0);
  const syncRefetchKeyRef = useRef(syncProgress.refetchKey);

  const syncingConnectorIds = useMemo(() => {
    const connectorIds = new Set(
      activeProgresses
        .map(activeProgress => activeProgress.connectorId)
        .filter((connectorId): connectorId is string => connectorId !== null),
    );
    if (syncProgress.isSyncing && syncProgress.connectorId) {
      connectorIds.add(syncProgress.connectorId);
    }
    return connectorIds;
  }, [activeProgresses, syncProgress.connectorId, syncProgress.isSyncing]);

  const queuedSyncConnectorIds = useMemo(
    () => new Set(queuedConnectorIds),
    [queuedConnectorIds],
  );

  const fetchData = useCallback(async () => {
    const startedVersion = sourceListVersionRef.current;
    try {
      const [connectorData, groupsResponse] = await Promise.all([
        loadConnectorData({ includeDeleted: true }),
        fetch('/api/list-groups'),
      ]);
      if (!groupsResponse.ok) throw new Error(`Failed to load list groups (${groupsResponse.status})`);
      const groupsData = await groupsResponse.json();
      setConnectors(connectorData.connectors);
      setClassificationDefaults(connectorData.classificationDefaults);
      const resolvedLists = resolveSourceListRefresh(
        connectorData.sourceLists,
        pendingRenamesRef.current,
        startedVersion,
        sourceListVersionRef.current,
      );
      if (resolvedLists) setSourceLists(resolvedLists);
      setListGroups(groupsData.groups || []);
    } catch (error) {
      settingsLogger.error('Failed to fetch settings', { err: error });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void fetchData();
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [fetchData]);

  useEffect(() => {
    if (syncRefetchKeyRef.current === syncProgress.refetchKey) return;
    syncRefetchKeyRef.current = syncProgress.refetchKey;
    void fetchData();
  }, [fetchData, syncProgress.refetchKey]);

  const toggleConnector = useCallback(async (id: string, enabled: boolean) => {
    setConnectors(previous => previous.map(connector => (
      connector.id === id ? { ...connector, enabled } : connector
    )));
    await fetch('/api/connectors', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, enabled }),
    });
  }, []);

  const deleteConnector = useCallback(async (id: string) => {
    const connector = connectors.find(candidate => candidate.id === id);
    const deletedAt = new Date().toISOString();
    setConnectors(previous => previous.map(candidate => (
      candidate.id === id ? { ...candidate, deletedAt, enabled: false } : candidate
    )));
    setSelectedConnector(null);
    await fetch(`/api/connectors?id=${id}`, { method: 'DELETE' });
    toast.success(`"${connector?.name || 'Connector'}" removed. Tasks will be kept for 7 days.`);
  }, [connectors]);

  const restoreConnector = useCallback(async (id: string) => {
    setConnectors(previous => previous.map(connector => (
      connector.id === id ? { ...connector, deletedAt: null, enabled: true } : connector
    )));
    await fetch('/api/connectors', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, deletedAt: null, enabled: true }),
    });
  }, []);

  const permanentlyDeleteConnector = useCallback(async (id: string) => {
    setConnectors(previous => previous.filter(connector => connector.id !== id));
    await fetch(`/api/connectors?id=${id}&permanent=true`, { method: 'DELETE' });
  }, []);

  const updateConnector = useCallback(async (id: string, updates: Partial<ConnectorConfig>) => {
    const previous = connectors.find(connector => connector.id === id);
    const { credentials, ...publicUpdates } = updates;
    setConnectors(current => current.map(connector => (
      connector.id === id ? { ...connector, ...publicUpdates } : connector
    )));
    try {
      const response = await fetch('/api/connectors', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...updates }),
      });
      if (response.ok) {
        if (credentials && Object.keys(credentials).length > 0) {
          setConnectors(current => current.map(connector => (
            connector.id === id ? { ...connector, hasCredentials: true } : connector
          )));
        }
        return;
      }
      const data = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(data?.error || 'Failed to update connector');
    } catch (error) {
      if (previous) {
        setConnectors(current => current.map(connector => connector.id === id ? previous : connector));
      }
      throw error;
    }
  }, [connectors]);

  const purgeRetainedSourceList = useCallback(async (connectorId: string, sourceListId: string) => {
    const response = await fetch(
      `/api/connectors/${encodeURIComponent(connectorId)}/retained-lists/${encodeURIComponent(sourceListId)}`,
      { method: 'DELETE' },
    );
    const data = await response.json().catch(() => null) as { error?: string; deletedTasks?: number } | null;
    if (!response.ok) throw new Error(data?.error || 'Failed to delete retained repository items');
    await fetchData();
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['myDay'] }),
    ]);
    toast.success(`${data?.deletedTasks ?? 0} retained item${data?.deletedTasks === 1 ? '' : 's'} deleted from Mission Control`);
  }, [fetchData, queryClient]);

  const handleRenameList = useCallback((sourceListId: string, newName: string) => {
    sourceListVersionRef.current += 1;
    pendingRenamesRef.current.set(sourceListId, newName);
    setSourceLists(previous => previous.map(sourceList => (
      sourceList.id === sourceListId ? { ...sourceList, name: newName } : sourceList
    )));
    return async () => {
      sourceListVersionRef.current += 1;
      pendingRenamesRef.current.delete(sourceListId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'connectors'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'listGroups'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'tasks'] }),
        queryClient.invalidateQueries({ queryKey: ['myDay', 'connectors'] }),
        queryClient.invalidateQueries({ queryKey: ['myDay', 'items'] }),
      ]);
    };
  }, [queryClient]);

  const triggerSync = useCallback((connectorId?: string, options?: { full?: boolean }) => {
    triggerStreamSync(connectorId, options);
  }, [triggerStreamSync]);

  const createListGroup = useCallback(async (
    connectorInstanceId: string,
    name: string,
    icon?: string,
    iconColor?: string,
  ) => {
    const response = await fetch('/api/list-groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ connectorInstanceId, name, icon, iconColor }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Failed to create group (${response.status})`);
    }
    await fetchData();
  }, [fetchData]);

  const updateListGroup = useCallback(async (id: string, updates: Partial<ListGroup>) => {
    const response = await fetch(`/api/list-groups/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    if (!response.ok) throw new Error(`Failed to update group (${response.status})`);
    await fetchData();
  }, [fetchData]);

  const deleteListGroup = useCallback(async (id: string) => {
    const response = await fetch(`/api/list-groups/${id}`, { method: 'DELETE' });
    if (!response.ok) throw new Error(`Failed to delete group (${response.status})`);
    await fetchData();
  }, [fetchData]);

  const assignSourceListToGroup = useCallback(async (id: string, groupId: string | null) => {
    const response = await fetch(`/api/source-lists/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupId }),
    });
    if (!response.ok) throw new Error(`Failed to update source list (${response.status})`);
    await fetchData();
  }, [fetchData]);

  const updateSourceListAppearance = useCallback(async (
    id: string,
    appearance: ContextAppearance | null,
  ) => {
    const previous = sourceLists.find((sourceList) => sourceList.id === id);
    setSourceLists((current) => current.map((sourceList) => (
      sourceList.id === id ? { ...sourceList, appearance } : sourceList
    )));
    try {
      const response = await fetch(`/api/source-lists/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appearance }),
      });
      if (!response.ok) throw new Error('Failed to update source list appearance');
      await queryClient.invalidateQueries({ queryKey: ['dashboard', 'connectors'] });
    } catch (error) {
      if (previous) {
        setSourceLists((current) => current.map((sourceList) => (
          sourceList.id === id ? previous : sourceList
        )));
      }
      throw error;
    }
  }, [queryClient, sourceLists]);

  return {
    connectors,
    sourceLists,
    classificationDefaults,
    listGroups,
    loading,
    showAddModal,
    setShowAddModal,
    selectedConnector,
    setSelectedConnector,
    isSyncing: syncProgress.isSyncing,
    syncingConnectorIds,
    queuedSyncConnectorIds,
    fetchData,
    toggleConnector,
    deleteConnector,
    restoreConnector,
    permanentlyDeleteConnector,
    updateConnector,
    purgeRetainedSourceList,
    handleRenameList,
    triggerSync,
    createListGroup,
    updateListGroup,
    deleteListGroup,
    assignSourceListToGroup,
    updateSourceListAppearance,
  };
}
