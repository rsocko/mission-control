'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { uiLogger } from '@/lib/client-logger';

type TodaySection = 'focus' | 'in-progress' | 'routines';
type StoredState = 'collapsed' | 'expanded' | 'unset';

const CHANGE_EVENT = 'mission-control:today-section-collapse-change';
const memoryState = new Map<TodaySection, StoredState>();
const reportedReadErrors = new Set<TodaySection>();

function storageKey(section: TodaySection) {
  return `mission-control:today-section:${section}`;
}

function readState(section: TodaySection): StoredState {
  const fallback = memoryState.get(section);
  if (fallback) return fallback;
  try {
    const stored = window.localStorage.getItem(storageKey(section));
    return stored === 'collapsed' || stored === 'expanded' ? stored : 'unset';
  } catch (error) {
    if (!reportedReadErrors.has(section)) {
      reportedReadErrors.add(section);
      uiLogger.warn('Failed to read Today section preference', { section, error });
    }
    return 'unset';
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function useTodaySectionCollapsed(section: TodaySection) {
  const getSnapshot = useCallback(() => readState(section), [section]);
  const state = useSyncExternalStore(subscribe, getSnapshot, () => 'unset' as const);

  const setCollapsed = useCallback((collapsed: boolean) => {
    const next = collapsed ? 'collapsed' : 'expanded';
    try {
      window.localStorage.setItem(storageKey(section), next);
      memoryState.delete(section);
    } catch (error) {
      memoryState.set(section, next);
      uiLogger.warn('Failed to save Today section preference', { section, error });
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, [section]);

  return { collapsed: state === 'collapsed', setCollapsed, hasPreference: state !== 'unset' };
}
