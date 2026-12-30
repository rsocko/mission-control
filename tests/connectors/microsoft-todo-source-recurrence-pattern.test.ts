import { describe, expect, it } from 'vitest';
import { mapMicrosoftTodoRecurrence } from '@/lib/connectors/microsoft-todo/recurrence-mapper';
import { buildSourceRecurrencePattern } from '@/lib/connectors/microsoft-todo/source-recurrence-pattern';

const source = {
  pattern: { type: 'weekly', interval: 2, daysOfWeek: ['monday'], firstDayOfWeek: 'sunday' },
  range: {
    type: 'endDate',
    startDate: '2026-03-02',
    endDate: '2027-01-01',
    recurrenceTimeZone: 'Pacific Standard Time',
  },
};

function rule(recurrence = source) {
  return mapMicrosoftTodoRecurrence({
    recurrence,
    connectorType: 'microsoft-todo',
    connectorInstanceId: 'connector',
    providerTaskId: 'task',
    createdAt: '2026-03-01T00:00:00Z',
    timezone: 'UTC',
    legacyLabel: 'biweekly',
  });
}

describe('Microsoft source recurrence pattern', () => {
  it('preserves the original bounded range and week boundary when editing', () => {
    expect(buildSourceRecurrencePattern(rule(), 'weekly (monday, friday)')).toEqual({
      pattern: {
        type: 'weekly',
        interval: 1,
        daysOfWeek: ['monday', 'friday'],
        firstDayOfWeek: 'sunday',
      },
      range: source.range,
    });
  });

  it('returns an explicit null when removing a supported rule', () => {
    expect(buildSourceRecurrencePattern(rule(), null)).toBeNull();
  });

  it('refuses unsupported or lossy source rules and invalid requested rules', () => {
    const unsupported = rule({
      ...source,
      pattern: { ...source.pattern, type: 'relativeMonthly' },
    });
    expect(() => buildSourceRecurrencePattern(unsupported, 'daily')).toThrow();
    expect(() => buildSourceRecurrencePattern(rule(), 'every 0 days')).toThrow();
  });

  it('refuses unknown provider-specific pattern fields', () => {
    const raw = {
      ...source,
      pattern: { ...source.pattern, unknownProviderField: 'important' },
    };
    expect(() => buildSourceRecurrencePattern(rule(raw), 'daily')).toThrow();
  });
});
