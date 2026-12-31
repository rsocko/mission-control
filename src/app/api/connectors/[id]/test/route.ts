import { NextResponse } from 'next/server';
import { MonarchBridgeClient, MonarchBridgeError } from '@/lib/connectors/monarch-money/client';
import { describeTyrionConnectionError } from '@/lib/connectors/monarch-money/connection-error';
import { getDocumentIntelligenceBaseUrl, getDocumentIntelligenceApiKey } from '@/lib/connectors/document-intelligence';
import { trustedFinanceMutationActor } from '@/lib/connectors/monarch-money/finance-request';
import { normalizeFinanceProviderAlias } from '@/lib/finance-insights/provider';
import { getCorePersistenceRepositories } from '@/lib/persistence/runtime';
import logger from '@/lib/logger';
import { isDemoMode } from '@/lib/mode';
import { createHAClient } from '@/lib/connectors/home-assistant/ha-client';
import {
  normalizeHomeAssistantSettings,
  readHomeAssistantCredentials,
} from '@/lib/connectors/home-assistant/settings';
import { createCompanionActionClient } from '@/lib/connectors/rymessage/companion-action-client';
import { getGitHubConnectorToken } from '@/lib/connectors/github-issues/credentials';
import {
  normalizeTrustedOrigin,
  normalizeTrustedOrigins,
} from '@/lib/connectors/rymessage/action-contract-v2';

/**
 * POST /api/connectors/[id]/test
 * Tests connectivity for a given connector by pinging its external API.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const connector = await getCorePersistenceRepositories().connectors.get(id);

    if (!connector) {
      return NextResponse.json(
        { success: false, error: 'Connector not found' },
        { status: 404 }
      );
    }

    const isFinanceConnector = normalizeFinanceProviderAlias(connector.type) !== null;
    if (isFinanceConnector && !trustedFinanceMutationActor(request)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // In demo mode, simulate a successful connection test
    if (isDemoMode()) {
      const demoDetails: Record<string, string> = {
        'microsoft-todo': '5 lists accessible',
        'github-issues': 'Authenticated as demo-user',
        'outlook-calendar': 'Connection OK — 3 calendars found',
        'outlook-email': 'Connection OK — Inbox accessible',
        'rymessage': 'RyMessage reachable at localhost',
        finance: 'Tyrion bridge reachable — authenticated',
        'finance-manager': 'Tyrion bridge reachable — authenticated',
        'monarch-money': 'Tyrion bridge reachable — authenticated',
        'home-assistant': '42 service domains accessible',
        'document-intelligence': 'OWL healthy — 3 Paperless-ngx modules active',
      };
      const demoResult = {
        success: true,
        latencyMs: 87 + Math.floor(Math.random() * 200),
        details: demoDetails[connector.type] || 'Connection OK',
      };
      await persistTestResult(id, demoResult);
      return NextResponse.json(demoResult);
    }

    if (isFinanceConnector) {
      const start = Date.now();
      try {
        // Provider I/O happens outside every transaction; only the redacted
        // badge below is persisted afterwards.
        const health = await new MonarchBridgeClient(connector).getHealth();
        const financeResult = health.authenticated
          ? {
              success: true,
              latencyMs: Date.now() - start,
              details: 'Tyrion bridge reachable and authenticated with Monarch',
            }
          : {
              success: false,
              latencyMs: Date.now() - start,
              error: 'Tyrion is reachable, but its Monarch session is not authenticated yet',
            };
        await persistTestResult(id, financeResult);
        return NextResponse.json(financeResult);
      } catch (error) {
        const code = error instanceof MonarchBridgeError ? error.code : 'bridge_unavailable';
        const financeErrorResult = {
          success: false,
          latencyMs: Date.now() - start,
          error: describeTyrionConnectionError({ code }),
        };
        await persistTestResult(id, financeErrorResult);
        return NextResponse.json(financeErrorResult);
      }
    }

    const credentials = connector.credentials as Record<string, string> | null;
    const settings = connector.settings ?? null;
    const result = await testConnector(connector.type, credentials || {}, settings || {});
    await persistTestResult(id, result);

    return NextResponse.json(result);
  } catch {
    const failureResult = { success: false, error: 'Connector test failed. Check credentials and try again.' };
    await persistTestResult(id, failureResult);
    return NextResponse.json(failureResult, { status: 500 });
  }
}

/**
 * Persist the outcome of a manual "Test Connection" click on the connector row so the
 * settings UI's connection badge can reflect real, current status instead of only
 * "credentials are stored" (which stays green even after a token expires).
 */
async function persistTestResult(
  connectorId: string,
  result: { success: boolean; error?: string },
): Promise<void> {
  try {
    await getCorePersistenceRepositories().connectors.recordTestResult({
      connectorId,
      status: result.success ? 'success' : 'failed',
      error: result.success ? null : (result.error || 'Connection test failed'),
      testedAt: new Date().toISOString(),
    });
  } catch {
    // Non-fatal — the test result is still returned to the caller even if we
    // can't persist it for the badge. Nothing about the failure is logged
    // beyond the route identity, so no credential or provider body can leak.
    logger.error(
      { route: 'connector_test', failure: 'badge_persistence' },
      'Failed to persist connector test result',
    );
  }
}

async function testConnector(
  type: string,
  credentials: Record<string, string>,
  settings: Record<string, unknown>
): Promise<{
  success: boolean;
  latencyMs: number;
  error?: string;
  details?: string;
  sources?: Record<string, { available: boolean; error?: string }>;
}> {
  const start = Date.now();

  try {
    switch (type) {
      case 'microsoft-todo': {
        const token = credentials.accessToken || credentials.access_token;
        if (!token) {
          return { success: false, latencyMs: 0, error: 'No access token configured' };
        }
        const res = await fetch('https://graph.microsoft.com/v1.0/me/todo/lists', {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(10000),
        });
        const latencyMs = Date.now() - start;
        if (res.ok) {
          const data = await res.json();
          return { success: true, latencyMs, details: `${data.value?.length || 0} lists accessible` };
        }
        if (res.status === 401) {
          return { success: false, latencyMs, error: 'Token expired or invalid ? re-authenticate' };
        }
        return { success: false, latencyMs, error: `HTTP ${res.status}: ${res.statusText}` };
      }

      case 'github-issues': {
        const token = getGitHubConnectorToken(credentials, settings)
          || credentials.accessToken || credentials.access_token;
        if (!token) {
          return { success: false, latencyMs: 0, error: 'No access token configured' };
        }
        const res = await fetch('https://api.github.com/user', {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
          },
          signal: AbortSignal.timeout(10000),
        });
        const latencyMs = Date.now() - start;
        if (res.ok) {
          const data = await res.json();
          return { success: true, latencyMs, details: `Authenticated as ${data.login}` };
        }
        if (res.status === 401) {
          return { success: false, latencyMs, error: 'Token expired or invalid' };
        }
        return { success: false, latencyMs, error: `HTTP ${res.status}: ${res.statusText}` };
      }

      case 'outlook-calendar':
      case 'outlook-email': {
        const token = credentials.accessToken || credentials.access_token;
        if (!token) {
          return { success: false, latencyMs: 0, error: 'No access token configured' };
        }
        const endpoint = type === 'outlook-calendar'
          ? 'https://graph.microsoft.com/v1.0/me/calendars'
          : 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox';
        const res = await fetch(endpoint, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(10000),
        });
        const latencyMs = Date.now() - start;
        if (res.ok) {
          return { success: true, latencyMs, details: 'Connection OK' };
        }
        if (res.status === 401) {
          return { success: false, latencyMs, error: 'Token expired ? re-authenticate' };
        }
        return { success: false, latencyMs, error: `HTTP ${res.status}: ${res.statusText}` };
      }

      case 'rymessage': {
        if (settings.mode !== 'companion') {
          return {
            success: false,
            latencyMs: Date.now() - start,
            error: 'RyMessage only supports Companion ActionV2 mode',
          };
        }
        const baseUrl = typeof settings.companionBaseUrl === 'string'
          ? settings.companionBaseUrl.trim().replace(/\/+$/, '')
          : '';
        const trustedMissionControlOrigin = normalizeTrustedOrigin(
          settings.trustedMissionControlOrigin,
        );
        const trustedTaskOrigins = normalizeTrustedOrigins(settings.trustedTaskOrigins);
        const credentialEnv = typeof settings.credentialEnv === 'string'
          ? settings.credentialEnv
          : 'RYMESSAGE_COMPANION_ACTION_FEED_TOKEN';
        const credential = process.env[credentialEnv];
        if (!baseUrl || !trustedMissionControlOrigin || !trustedTaskOrigins || !credential) {
          return {
            success: false,
            latencyMs: Date.now() - start,
            error: 'RyMessage Companion ActionV2 configuration is incomplete',
          };
        }
        await createCompanionActionClient({
          baseUrl,
          credential,
          maxRetries: 0,
          trustedMissionControlOrigin,
          trustedTaskOrigins,
        }).fetchPageV2(null);
        return {
          success: true,
          latencyMs: Date.now() - start,
          details: `RyMessage Companion ActionV2 reachable at ${baseUrl}`,
        };
      }

      case 'home-assistant': {
        const normalized = normalizeHomeAssistantSettings(settings);
        const { accessToken } = readHomeAssistantCredentials(credentials, settings);
        if (!accessToken) {
          return { success: false, latencyMs: 0, error: 'No Home Assistant access token configured' };
        }
        const result = await createHAClient({
          baseUrl: normalized.baseUrl,
          accessToken,
        }).testConnection();
        const latencyMs = Date.now() - start;
        if (!result.ok) {
          return { success: false, latencyMs, error: result.error || 'Connection failed' };
        }
        const sourceProbes = Object.values(result.sources || {});
        const available = sourceProbes.filter(source => source.available).length;
        return {
          success: true,
          latencyMs,
          details: `Connected — ${available} of ${sourceProbes.length} source APIs available`,
          sources: result.sources,
        };
      }

      case 'document-intelligence': {
        const baseUrl = getDocumentIntelligenceBaseUrl(settings);
        const apiKey = getDocumentIntelligenceApiKey(credentials, settings);
        const headers: HeadersInit = apiKey
          ? { Accept: 'application/json', Authorization: `Bearer ${apiKey}`, 'X-API-Key': apiKey }
          : { Accept: 'application/json' };

        const res = await fetch(`${baseUrl}/health`, {
          headers,
          signal: AbortSignal.timeout(10000),
        });
        const latencyMs = Date.now() - start;
        if (res.ok) {
          const data = await res.json();
          const status = data.status || 'unknown';
          const moduleCount = data.modules ? Object.keys(data.modules).length : 0;
          const detail = moduleCount > 0
            ? `OWL ${status} — ${moduleCount} Paperless-ngx module${moduleCount !== 1 ? 's' : ''} reporting`
            : `OWL ${status}`;
          return { success: status !== 'unhealthy', latencyMs, details: detail };
        }
        if (res.status === 401 || res.status === 403) {
          return { success: false, latencyMs, error: 'Authentication failed -- check API key' };
        }
        return { success: false, latencyMs, error: `HTTP ${res.status}: ${res.statusText}` };
      }

      default: {
        const latencyMs = Date.now() - start;
        return { success: false, latencyMs, error: `No test available for connector type: ${type}` };
      }
    }
  } catch (err: unknown) {
    const latencyMs = Date.now() - start;
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('timeout') || message.includes('abort')) {
      return { success: false, latencyMs, error: 'Connection timed out (10s)' };
    }
    return { success: false, latencyMs, error: message };
  }
}
