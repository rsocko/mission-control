import { describe, expect, it } from 'vitest';
import { resolveSuggestionGroupColors } from '@/components/today/suggestion-group-colors';
import { EMPTY_SUGGESTION_GROUPS, type SuggestionGroups } from '@/components/today/types';

describe('suggestion group colors', () => {
  it('separates adjacent matching colors after empty groups are removed', () => {
    const groups = [
      { key: 'yesterday', color: 'amber' },
      { key: 'overdue', color: 'red' },
      { key: 'recentlyDue', color: 'amber' },
      { key: 'repeatedlyRescheduled', color: 'amber' },
    ] as const;
    const item = {} as SuggestionGroups['overdue'][number];
    const suggestions = {
      ...EMPTY_SUGGESTION_GROUPS,
      yesterday: [item],
      recentlyDue: [item],
      repeatedlyRescheduled: [item],
    };

    expect(resolveSuggestionGroupColors(groups, suggestions)).toEqual({
      yesterday: 'amber',
      recentlyDue: 'neutral',
      repeatedlyRescheduled: 'amber',
    });
    expect(resolveSuggestionGroupColors(groups, { ...suggestions, overdue: [item] })).toEqual({
      yesterday: 'amber',
      overdue: 'red',
      recentlyDue: 'amber',
      repeatedlyRescheduled: 'neutral',
    });
  });
});
