'use client';

import { useEffect, useRef, useState } from 'react';
import { fetchAllTasks } from '@/lib/tasks/fetch-all';
import { parseDocumentTaskMetadata, type DocumentTask } from '@/app/doc-intelligence/document-workspace';
import { ACTION_COLORS, ACTION_ICONS } from '@/app/doc-intelligence/action-type-visuals';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  KNOWN_OWL_ACTION_TYPES,
  OWL_ACTION_COLORS,
  OWL_ACTION_ICONS,
  owlActionTypePreferencesSchema,
  resolveOwlActionType,
  type OwlActionTypePreference,
} from '@/lib/connectors/document-intelligence/action-type-preferences';

export function OwlActionTypesSettings() {
  const [entries, setEntries] = useState<OwlActionTypePreference[]>([]);
  const [open, setOpen] = useState(false);
  const loaded = useRef(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  useEffect(() => {
    if (window.location.hash === '#owl-action-types' && detailsRef.current) {
      detailsRef.current.open = true;
      detailsRef.current.scrollIntoView();
    }
  }, []);

  useEffect(() => {
    if (!open || loaded.current) return;
    let active = true;
    async function load() {
      setLoading(true);
      setMessage(null);
      try {
        const [response, tasks] = await Promise.all([
          fetch('/api/settings/owl-action-types'),
          fetchAllTasks<DocumentTask>('/api/tasks?source=document-intelligence'),
        ]);
        if (!response.ok) throw new Error('Settings request failed');
        const preferences = owlActionTypePreferencesSchema.parse(await response.json());
        const types = [...new Set([
          ...KNOWN_OWL_ACTION_TYPES,
          ...preferences.map((entry) => entry.type),
          ...tasks.map((task) => parseDocumentTaskMetadata(task.metadata).actionType)
            .filter((type): type is string => !!type),
        ])];
        if (active) {
          setEntries(types.map((type) => resolveOwlActionType(type, preferences)));
          loaded.current = true;
        }
      } catch {
        if (active) setMessage({ error: true, text: 'Could not load OWL action type settings. Reload to try again.' });
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [open]);

  function update(type: string, patch: Partial<OwlActionTypePreference>) {
    setEntries((current) => current.map((entry) => entry.type === type ? { ...entry, ...patch } : entry));
    setMessage(null);
  }

  async function save() {
    const parsed = owlActionTypePreferencesSchema.safeParse(entries);
    if (!parsed.success) {
      setMessage({ error: true, text: 'Enter a label for each action type (up to 80 characters).' });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch('/api/settings/owl-action-types', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });
      if (!response.ok) throw new Error('Save failed');
      setEntries(owlActionTypePreferencesSchema.parse(await response.json()));
      setMessage({ error: false, text: 'OWL action type settings saved.' });
    } catch {
      setMessage({ error: true, text: 'Could not save OWL action type settings. Try again.' });
    } finally {
      setSaving(false);
    }
  }

  const fieldClass = 'min-h-10 min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface-1)] px-2 text-sm text-[var(--text-primary)]';
  return (
    <details ref={detailsRef} id="owl-action-types" onToggle={(event) => setOpen(event.currentTarget.open)} className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-5">
      <summary className="min-h-10 cursor-pointer text-sm font-medium text-[var(--text-primary)]">
        <h3 className="inline text-sm font-semibold">OWL action types</h3>
      </summary>
      <p className="mt-1 text-xs text-[var(--text-tertiary)]">
        Choose how OWL types appear in Docs. New types start in Other; moving a type or changing its appearance never changes OWL. These settings are shared across OWL connectors.
      </p>
      {loading && <p role="status" className="mt-3 text-sm">Loading action types...</p>}
      {!loading && entries.length > 0 && (
        <fieldset disabled={saving} className="mt-4 space-y-3">
          {entries.map((entry) => {
            const Icon = ACTION_ICONS[entry.icon];
            return (
              <div key={entry.type} className="rounded-md border border-[var(--border)] p-3">
                <div className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
                  <Icon size={16} className={ACTION_COLORS[entry.color]} aria-hidden="true" />
                  <span className="min-w-0 break-all font-medium">{entry.type}</span>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--text-secondary)]">
                    Label
                    <input className={fieldClass} aria-label={`Label for ${entry.type}`} maxLength={80}
                      value={entry.label} onChange={(event) => update(entry.type, { label: event.target.value })} />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--text-secondary)]">
                    Icon
                    <Select value={entry.icon} disabled={saving}
                      onValueChange={(icon) => update(entry.type, { icon: icon as OwlActionTypePreference['icon'] })}>
                      <SelectTrigger className={fieldClass} aria-label={`Icon for ${entry.type}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{OWL_ACTION_ICONS.map((icon) => <SelectItem key={icon} value={icon}>{icon}</SelectItem>)}</SelectContent>
                    </Select>
                  </label>
                  <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--text-secondary)]">
                    Color
                    <Select value={entry.color} disabled={saving}
                      onValueChange={(color) => update(entry.type, { color: color as OwlActionTypePreference['color'] })}>
                      <SelectTrigger className={fieldClass} aria-label={`Color for ${entry.type}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{OWL_ACTION_COLORS.map((color) => <SelectItem key={color} value={color}>{color}</SelectItem>)}</SelectContent>
                    </Select>
                  </label>
                  <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--text-secondary)]">
                    Docs filter
                    <Select value={entry.grouped ? 'other' : 'separate'} disabled={saving}
                      onValueChange={(value) => update(entry.type, { grouped: value === 'other' })}>
                      <SelectTrigger className={fieldClass} aria-label={`Docs filter for ${entry.type}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="other">Other</SelectItem>
                        <SelectItem value="separate">Separate filter</SelectItem>
                      </SelectContent>
                    </Select>
                  </label>
                </div>
              </div>
            );
          })}
          <button type="button" disabled={saving} onClick={() => void save()}
            className="min-h-10 rounded-md bg-[var(--accent)] px-4 text-sm font-medium text-white disabled:opacity-50">
            {saving ? 'Saving...' : 'Save action types'}
          </button>
        </fieldset>
      )}
      {message && <p role={message.error ? 'alert' : 'status'} className="mt-3 text-sm text-[var(--text-secondary)]">{message.text}</p>}
    </details>
  );
}
