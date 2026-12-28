/**
 * Deep link URL generation for the OWL frontend.
 *
 * OWL frontend routes use a HashRouter:
 *   /#/actions/{action_id}       – one action, shown with its document or review item
 *   /#/eob?tab=unmatched         – unmatched EOB queue
 *   /#/statements                – statement tracker
 *   /#/metadata/{doc_id}         – document metadata detail
 */

export type DocHubLinkType = 'action' | 'eob' | 'statement' | 'document';

export interface DocHubLinkOptions {
  /** DI Hub base URL (e.g. http://localhost:8200) */
  baseUrl: string;
  /** Type of admin page to link to */
  type: DocHubLinkType;
  /** Resource ID (action_id, eob_id, or doc_id). Not required for 'statement'. */
  id?: string | number;
}

const LEGACY_ROUTE_MAPPINGS: Array<{
  pattern: RegExp;
  buildHash: (match: RegExpMatchArray) => string;
}> = [
  {
    pattern: /\/admin\/actions\/([^/]+)$/,
    buildHash: (match) => `#/actions/${match[1]}`,
  },
  { pattern: /\/admin\/eob\/[^/]+$/, buildHash: () => '#/eob?tab=unmatched' },
  { pattern: /\/admin\/statements$/, buildHash: () => '#/statements' },
  {
    pattern: /\/admin\/documents\/([^/]+)$/,
    buildHash: (match) => `#/metadata/${match[1]}`,
  },
];

// OWL's action route only accepts positive integer IDs.
const OWL_ACTION_ID = /^[1-9]\d*$/;

/**
 * Upgrade deep links persisted before OWL moved from server-rendered admin
 * pages to its HashRouter frontend. When the action ID is known, persisted
 * links to the general action queue are also pointed at that action.
 */
export function normalizeDocHubUrl(
  value: string | undefined,
  actionId?: string,
): string | undefined {
  if (!value) return undefined;

  try {
    const url = new URL(value);
    if (url.hash === '#/action-queue' && actionId && OWL_ACTION_ID.test(actionId)) {
      url.hash = `#/actions/${actionId}`;
      return url.toString();
    }

    for (const mapping of LEGACY_ROUTE_MAPPINGS) {
      const match = url.pathname.match(mapping.pattern);
      if (!match) continue;

      const basePath = url.pathname.slice(0, match.index);
      url.pathname = `${basePath}/`;
      url.search = '';
      url.hash = mapping.buildHash(match);
      return url.toString();
    }
  } catch {
    return value;
  }

  return value;
}

/**
 * Build an OWL frontend deep link URL.
 * Returns the full URL string, or null if required params are missing.
 */
export function buildDocHubUrl(options: DocHubLinkOptions): string | null {
  const { baseUrl, type, id } = options;

  if (!baseUrl) return null;

  const cleanBase = baseUrl.replace(/\/+$/, '');

  switch (type) {
    case 'action':
      if (!id) return null;
      return `${cleanBase}/#/actions/${encodeURIComponent(String(id))}`;
    case 'eob':
      if (!id) return null;
      return `${cleanBase}/#/eob?tab=unmatched`;
    case 'statement':
      return `${cleanBase}/#/statements`;
    case 'document':
      if (!id) return null;
      return `${cleanBase}/#/metadata/${encodeURIComponent(String(id))}`;
    default:
      return null;
  }
}

/**
 * Build a browser link to one OWL action from a connector's configured base URL.
 * Returns null unless the base is an http(s) URL and the ID is one OWL can route.
 */
export function buildOwlActionUrl(baseUrl: unknown, actionId: string): string | null {
  if (typeof baseUrl !== 'string' || !OWL_ACTION_ID.test(actionId)) return null;

  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return buildDocHubUrl({ baseUrl: url.toString(), type: 'action', id: actionId });
  } catch {
    return null;
  }
}

/**
 * Build a DI Hub URL for a task (action queue item).
 * Generates both the action link and document link.
 */
export function buildDocHubTaskLinks(
  baseUrl: string,
  actionId: string,
  documentId?: number | string,
): { actionUrl: string | null; documentUrl: string | null } {
  return {
    actionUrl: buildDocHubUrl({ baseUrl, type: 'action', id: actionId }),
    documentUrl: documentId
      ? buildDocHubUrl({ baseUrl, type: 'document', id: documentId })
      : null,
  };
}

/**
 * Build a DI Hub URL for an EOB alert.
 */
export function buildDocHubEobUrl(baseUrl: string, eobId: string | number): string | null {
  return buildDocHubUrl({ baseUrl, type: 'eob', id: eobId });
}

/**
 * Build a DI Hub URL for the statement tracker.
 */
export function buildDocHubStatementsUrl(baseUrl: string): string | null {
  return buildDocHubUrl({ baseUrl, type: 'statement' });
}
