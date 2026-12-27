import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONNECTOR_ICON_PATHS,
  getConnectorIconPath,
  LOCAL_CONNECTOR_ICON_PATH,
  OWL_COMPACT_ICON_PATH,
  OWL_ICON_PATH,
  PAPERCLIP_COMPACT_CONNECTOR_ICON_PATH,
  PAPERCLIP_CONNECTOR_ICON_PATH,
} from '@/lib/constants/colors';
import { CONNECTOR_ICONS as SETTINGS_CONNECTOR_ICONS } from '@/app/settings/components/types';
import {
  CONNECTOR_ICONS,
  NOTIFICATION_SOURCE_ICONS,
} from '@/types/dashboard';

describe('connector icon mappings', () => {
  it('uses one leaf below 24px and two leaves from 24px upward', () => {
    expect(getConnectorIconPath('document-intelligence', 23)).toBe(OWL_COMPACT_ICON_PATH);
    expect(getConnectorIconPath('document-intelligence', 24)).toBe(OWL_ICON_PATH);
    expect(CONNECTOR_ICON_PATHS['document-intelligence']).toBe(OWL_ICON_PATH);

    const compactIcon = readFileSync(
      resolve(process.cwd(), 'public/icons/agents/owl-compact.svg'),
      'utf8',
    );
    const fullIcon = readFileSync(
      resolve(process.cwd(), 'public/icons/agents/owl.svg'),
      'utf8',
    );
    expect(compactIcon).not.toContain('fill="#328d60"');
    expect(fullIcon).toContain('fill="#328d60"');
    expect(compactIcon).toContain('fill="#3aa76d"');
    expect(fullIcon).toContain('fill="#3aa76d"');
  });

  it('uses the canonical Local connector icon for local tasks', () => {
    expect(CONNECTOR_ICON_PATHS.local).toBe(LOCAL_CONNECTOR_ICON_PATH);
    expect(CONNECTOR_ICONS.local).toBe(LOCAL_CONNECTOR_ICON_PATH);
  });

  it('uses the local Copilot icon for Scout', () => {
    expect(CONNECTOR_ICONS.scout).toBe('/icons/connectors/scout.svg');

    const icon = readFileSync(
      resolve(process.cwd(), 'public/icons/connectors/scout.svg'),
      'utf8',
    );
    expect(icon).toContain('viewBox="0 23.3 512.1 465.4"');
    expect(icon).toContain('stop-color:#00aeff');
    expect(icon).toContain('stop-color:#8c48ff');
    expect(icon).not.toContain('M18.365 10.283');
  });

  it('uses the vendored official Paperclip logo across connector surfaces', () => {
    expect(CONNECTOR_ICON_PATHS.paperclip).toBe(PAPERCLIP_CONNECTOR_ICON_PATH);
    expect(CONNECTOR_ICONS.paperclip).toBe(PAPERCLIP_CONNECTOR_ICON_PATH);
    expect(SETTINGS_CONNECTOR_ICONS.paperclip).toBe(PAPERCLIP_CONNECTOR_ICON_PATH);
    expect(NOTIFICATION_SOURCE_ICONS.paperclip).toBe(PAPERCLIP_CONNECTOR_ICON_PATH);

    const icon = readFileSync(
      resolve(process.cwd(), 'public/icons/connectors/paperclip.svg'),
      'utf8',
    );
    expect(icon).toContain('viewBox="0 0 48 48"');
    expect(icon).toContain('<rect width="48" height="48" rx="10" fill="#0A0A0A"/>');
    expect(icon).toContain('stroke="#FFFFFF"');
    expect(icon).toContain('d="m16 6-8.414 8.586');
  });

  it('uses Paperclip official standalone mark at compact sizes', () => {
    expect(getConnectorIconPath('paperclip', 18)).toBe(PAPERCLIP_COMPACT_CONNECTOR_ICON_PATH);
    expect(getConnectorIconPath('paperclip', 19)).toBe(PAPERCLIP_CONNECTOR_ICON_PATH);
    expect(getConnectorIconPath('github-issues', 14)).toBe('/icons/connectors/github.svg');

    const icon = readFileSync(
      resolve(process.cwd(), 'public/icons/connectors/paperclip-mark.svg'),
      'utf8',
    );
    expect(icon).toContain('viewBox="0 0 24 24"');
    expect(icon).toContain('@media (prefers-color-scheme: dark)');
    expect(icon).not.toContain('<rect');
    expect(icon).toContain('d="m16 6-8.414 8.586');
  });

  it('uses the Home Assistant logo across connector surfaces', () => {
    expect(CONNECTOR_ICON_PATHS['home-assistant']).toBe('/icons/connectors/home-assistant.svg');
    expect(CONNECTOR_ICONS['home-assistant']).toBe('/icons/connectors/home-assistant.svg');
    expect(SETTINGS_CONNECTOR_ICONS['home-assistant']).toBe('/icons/connectors/home-assistant.svg');
    expect(NOTIFICATION_SOURCE_ICONS['home-assistant']).toBe('/icons/connectors/home-assistant.svg');
    expect(readFileSync(
      resolve(process.cwd(), 'public/icons/connectors/home-assistant.svg'),
      'utf8',
    )).toContain('fill="#18bcf2"');
  });

  it.each(['finance-manager', 'monarch-money'])(
    'uses the Tyrion connector icon for %s surfaces',
    (connectorType) => {
      expect(CONNECTOR_ICON_PATHS[connectorType]).toBe('/icons/connectors/tyrion.svg');
      expect(CONNECTOR_ICONS[connectorType]).toBe('/icons/connectors/tyrion.svg');
    },
  );

  it('uses the optically cropped Stored Signal artwork', () => {
    const icon = readFileSync(
      resolve(process.cwd(), 'public/icons/connectors/local.svg'),
      'utf8',
    );

    expect(icon).toContain('viewBox="2 2 20 20"');
    expect(icon).toContain('stroke="#3b82f6"');
    expect(icon).toContain('stroke="#22d3ee"');
    expect(icon).not.toContain('<rect');
  });
});
