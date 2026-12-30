import type { SuggestionGroups } from './types';

export function resolveSuggestionGroupColors(
  groups: ReadonlyArray<{ key: keyof SuggestionGroups; color: string }>,
  suggestions: SuggestionGroups,
): Partial<Record<keyof SuggestionGroups, string>> {
  const colors: Partial<Record<keyof SuggestionGroups, string>> = {};
  let previous = '';
  for (const { key, color } of groups) {
    if (suggestions[key].length === 0) continue;
    const resolved = color === previous ? 'neutral' : color;
    colors[key] = resolved;
    previous = resolved;
  }
  return colors;
}
