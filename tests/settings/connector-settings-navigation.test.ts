import { describe, expect, it, vi } from 'vitest';
import {
  buildConnectorSettingsHref,
  findOwlConnectorId,
  readConnectorSettingsState,
  updateConnectorSettingsHistory,
} from '@/app/settings/connector-settings-navigation';

describe('connector settings navigation', () => {
  it('resolves an enabled OWL connector, falls back to paused, and excludes deleted connectors', () => {
    const connectors = [
      { id: 'deleted', type: 'document-intelligence', enabled: true, deletedAt: '2026-01-01' },
      { id: 'paused', type: 'document-intelligence', enabled: false },
      { id: 'enabled', type: 'document-intelligence', enabled: true },
      { id: 'other', type: 'other', enabled: true },
    ];
    expect(findOwlConnectorId(connectors)).toBe('enabled');
    expect(findOwlConnectorId(connectors.slice(0, 2))).toBe('paused');
    expect(findOwlConnectorId([connectors[0], connectors[3]])).toBeNull();
  });

  it('replaces the type-based OWL link with an instance route and clears it on close', () => {
    const href = buildConnectorSettingsHref(
      'https://mission-control.test/settings/connectors?connectorType=document-intelligence&tab=advanced#owl-action-types',
      'owl-1',
      'advanced',
    );
    expect(href).toBe('/settings/connectors?tab=advanced&connector=owl-1#owl-action-types');
    expect(buildConnectorSettingsHref(`https://mission-control.test${href}`, null)).toBe('/settings/connectors');
  });

  it('reads connector and validated tab state', () => {
    expect(readConnectorSettingsState('?connector=github-1&tab=notifications')).toEqual({
      connectorId: 'github-1',
      tab: 'notifications',
    });
    expect(readConnectorSettingsState('?connector=github-1&tab=unknown')).toEqual({
      connectorId: 'github-1',
      tab: 'general',
    });
  });

  it('preserves unrelated query parameters when opening, changing, and closing', () => {
    const current = 'https://mission-control.test/settings/connectors?setting=sync#connector-list';
    const opened = buildConnectorSettingsHref(current, 'github-1', 'sources');
    expect(opened).toBe('/settings/connectors?setting=sync&connector=github-1&tab=sources#connector-list');
    expect(buildConnectorSettingsHref(
      `https://mission-control.test${opened}`,
      'github-1',
      'access',
    )).toBe('/settings/connectors?setting=sync&connector=github-1&tab=access#connector-list');
    expect(buildConnectorSettingsHref(
      `https://mission-control.test${opened}`,
      null,
    )).toBe('/settings/connectors?setting=sync#connector-list');
  });

  it('updates connector deeplinks without triggering an app-router navigation', () => {
    const pushState = vi.fn();
    const replaceState = vi.fn();
    const history = {
      state: { nextNavigation: 'preserved' },
      pushState,
      replaceState,
    };
    const current = 'https://mission-control.test/settings/connectors?setting=sync';

    expect(updateConnectorSettingsHistory(
      history,
      current,
      'github-1',
      'general',
    )).toBe('/settings/connectors?setting=sync&connector=github-1&tab=general');
    expect(pushState).toHaveBeenCalledWith(
      history.state,
      '',
      '/settings/connectors?setting=sync&connector=github-1&tab=general',
    );

    expect(updateConnectorSettingsHistory(
      history,
      current,
      'github-1',
      'access',
      true,
    )).toBe('/settings/connectors?setting=sync&connector=github-1&tab=access');
    expect(replaceState).toHaveBeenCalledWith(
      history.state,
      '',
      '/settings/connectors?setting=sync&connector=github-1&tab=access',
    );
  });
});
