import { z } from 'zod';

export const OWL_ACTION_ICONS = ['file', 'payment', 'response', 'folder', 'archive', 'sign', 'calendar', 'check'] as const;
export const OWL_ACTION_COLORS = ['slate', 'green', 'blue', 'amber', 'purple', 'cyan', 'orange'] as const;

export const owlActionTypePreferenceSchema = z.object({
  type: z.string().min(1).max(200),
  label: z.string().trim().min(1).max(80),
  icon: z.enum(OWL_ACTION_ICONS),
  color: z.enum(OWL_ACTION_COLORS),
  grouped: z.boolean(),
}).strict();

export const owlActionTypePreferencesSchema = z.array(owlActionTypePreferenceSchema).max(500)
  .refine((entries) => new Set(entries.map((entry) => entry.type)).size === entries.length, 'Duplicate action type');

export type OwlActionTypePreference = z.infer<typeof owlActionTypePreferenceSchema>;

const DEFAULTS: OwlActionTypePreference[] = [
  { type: 'pay', label: 'Pay', icon: 'payment', color: 'green', grouped: false },
  { type: 'respond', label: 'Respond', icon: 'response', color: 'blue', grouped: false },
  { type: 'file', label: 'File', icon: 'folder', color: 'amber', grouped: false },
  { type: 'archive', label: 'Archive', icon: 'archive', color: 'slate', grouped: false },
  { type: 'review', label: 'Review', icon: 'file', color: 'purple', grouped: false },
  { type: 'sign', label: 'Sign', icon: 'sign', color: 'cyan', grouped: false },
  { type: 'schedule', label: 'Schedule', icon: 'calendar', color: 'orange', grouped: false },
];

export const KNOWN_OWL_ACTION_TYPES = DEFAULTS.map((entry) => entry.type);
export const OTHER_ACTION_FILTER = 'other';
export const actionTypeFilterValue = (type: string) => `type:${type}`;

export function resolveOwlActionType(type: string, preferences: OwlActionTypePreference[]): OwlActionTypePreference {
  const saved = preferences.find((entry) => entry.type === type);
  if (saved) return saved;
  const known = DEFAULTS.find((entry) => entry.type === type);
  if (known) return known;
  const label = type.replace(/[-_]+/g, ' ').trim().replace(/\b\w/g, (letter) => letter.toUpperCase());
  return { type, label: label || type, icon: 'file', color: 'slate', grouped: true };
}

export function getOwlActionTypeOptions(counts: Record<string, number>, preferences: OwlActionTypePreference[]) {
  const types = [...new Set([...KNOWN_OWL_ACTION_TYPES, ...Object.keys(counts), ...preferences.map((entry) => entry.type)])];
  const resolved = types.map((type) => resolveOwlActionType(type, preferences));
  const separate = resolved.filter((entry) => !entry.grouped);
  const otherCount = resolved.filter((entry) => entry.grouped)
    .reduce((count, entry) => count + (Object.hasOwn(counts, entry.type) ? counts[entry.type] : 0), 0);
  return { separate, otherCount, hasOther: resolved.some((entry) => entry.grouped) };
}
