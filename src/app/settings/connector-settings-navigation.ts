import type { ConnectorSettingsTab } from './components/ConnectorsSection';

export function findOwlConnectorId(connectors: ReadonlyArray<{ id: string; type: string; enabled: boolean; deletedAt?: string | null }>): string | null {
  const available = connectors.filter(connector => connector.type === 'document-intelligence' && !connector.deletedAt);
  return (available.find(connector => connector.enabled) ?? available[0])?.id ?? null;
}

const CONNECTOR_SETTINGS_TABS = new Set<ConnectorSettingsTab>([
  'general',
  'sources',
  'notifications',
  'access',
  'advanced',
]);

export function readConnectorSettingsState(search: string): {
  connectorId: string | null;
  tab: ConnectorSettingsTab;
} {
  const params = new URLSearchParams(search);
  const tab = params.get('tab');
  return {
    connectorId: params.get('connector'),
    tab: tab && CONNECTOR_SETTINGS_TABS.has(tab as ConnectorSettingsTab)
      ? tab as ConnectorSettingsTab
      : 'general',
  };
}

export function buildConnectorSettingsHref(
  currentHref: string,
  connectorId: string | null,
  tab: ConnectorSettingsTab = 'general',
): string {
  const url = new URL(currentHref);
  url.searchParams.delete('connectorType');
  if (connectorId) {
    url.searchParams.set('connector', connectorId);
    url.searchParams.set('tab', tab);
  } else {
    url.searchParams.delete('connector');
    url.searchParams.delete('tab');
    if (url.hash === '#owl-action-types') url.hash = '';
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export function updateConnectorSettingsHistory(
  history: Pick<History, 'state' | 'pushState' | 'replaceState'>,
  currentHref: string,
  connectorId: string | null,
  tab: ConnectorSettingsTab = 'general',
  replace = false,
): string {
  const href = buildConnectorSettingsHref(currentHref, connectorId, tab);
  const method = replace ? history.replaceState : history.pushState;
  method.call(history, history.state, '', href);
  return href;
}
