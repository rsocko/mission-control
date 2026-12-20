import {
  canonicalizeLegacyRecurrence,
  type CanonicalRecurrenceRuleV1,
} from '@/lib/recurrence/canonical';
import type { GraphTodoTask } from './types';

type GraphRecurrence = NonNullable<GraphTodoTask['recurrence']>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * An edit changes only the pattern. Preserve the provider's original range,
 * including its end and recurrence timezone, rather than silently unbounding it.
 */
export function buildSourceRecurrencePattern(
  existing: CanonicalRecurrenceRuleV1,
  requested: string | null,
): GraphRecurrence | null {
  const { source } = existing;
  if (source.owner !== 'connector'
    || source.connectorType !== 'microsoft-todo'
    || source.support.status !== 'supported'
    || !isRecord(source.raw)
    || !isRecord(source.raw.pattern)
    || !isRecord(source.raw.range)) {
    throw new Error('This source recurrence cannot be edited safely');
  }
  if (Object.keys(source.raw).some((key) => key !== 'pattern' && key !== 'range')
    || Object.keys(source.raw.pattern).some((key) => ![
      'type', 'interval', 'daysOfWeek', 'firstDayOfWeek', 'dayOfMonth', 'month', 'index',
    ].includes(key))) {
    throw new Error('The source recurrence contains unrecognized fields');
  }
  if (requested === null) return null;

  const start = source.raw.range.startDate;
  if (typeof start !== 'string' || start !== existing.semantics.start.date) {
    throw new Error('The source recurrence start date is unavailable');
  }
  const rule = canonicalizeLegacyRecurrence({
    recurrence: requested,
    mode: 'schedule',
    startDate: start,
    timezone: existing.semantics.timezone.id,
    seriesIdentity: existing.series.identity,
  });
  const pattern = rule.semantics.pattern;
  let graphPattern: GraphRecurrence['pattern'];
  switch (pattern.type) {
    case 'daily':
      graphPattern = { type: 'daily', interval: pattern.interval };
      break;
    case 'weekly':
      graphPattern = {
        type: 'weekly',
        interval: pattern.interval,
        daysOfWeek: [...pattern.daysOfWeek],
        ...(typeof source.raw.pattern.firstDayOfWeek === 'string'
          ? { firstDayOfWeek: source.raw.pattern.firstDayOfWeek }
          : {}),
      };
      break;
    case 'monthly':
      graphPattern = {
        type: 'absoluteMonthly',
        interval: pattern.interval,
        dayOfMonth: pattern.dayOfMonth,
      };
      break;
    case 'yearly':
      graphPattern = {
        type: 'absoluteYearly',
        interval: pattern.interval,
        dayOfMonth: pattern.dayOfMonth,
        month: pattern.month,
      };
      break;
    default:
      throw new Error('The requested recurrence is not supported by Microsoft To Do');
  }
  const range = source.raw.range;
  if (typeof range.type !== 'string') {
    throw new Error('The source recurrence range is unavailable');
  }
  return { pattern: graphPattern, range: { ...range, type: range.type } };
}
