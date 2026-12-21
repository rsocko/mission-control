import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InsightsAnalyticsRepository } from '@/db/persistence/analytics';

/**
 * The insights query layer reads through the composed `analytics.insights`
 * repository, so these cases stub that repository rather than a SQLite handle.
 * The timezone behaviour under test is unchanged: local period boundaries are
 * still resolved in this module and handed to persistence as instants.
 */

const mocks = vi.hoisted(() => ({
  countTasksCompletedIn: vi.fn(),
  countTopLevelTasksCreatedIn: vi.fn(),
  listCompletedTimestampsIn: vi.fn(),
  listCreatedTimestampsIn: vi.fn(),
  listCompletionSpansIn: vi.fn(),
  listCompletedTaskTimingsIn: vi.fn(),
  listTopLevelTaskCompletionsIn: vi.fn(),
  listCompletedTimestampsSince: vi.fn(),
  sourceBreakdownIn: vi.fn(),
  countCurrentTasksByPriority: vi.fn(),
  countCurrentTasksByStatus: vi.fn(),
  workActivityIn: vi.fn(),
  listOpenTaskCreatedTimestamps: vi.fn(),
  listPlanningFrictionEvents: vi.fn(),
  listMyDayPlanningEvents: vi.fn(),
  listTaskTagNames: vi.fn(),
  listActiveProjects: vi.fn(),
  countProjectTasksCompletedIn: vi.fn(),
  countProjectOpenTasks: vi.fn(),
  countProjectTopLevelTasksCreatedIn: vi.fn(),
  listActiveRoutines: vi.fn(),
  listRoutineCompletionsBetween: vi.fn(),
  listRoutineCompletionsInHalfOpenRange: vi.fn(),
  countRoutineCompletionsByDate: vi.fn(),
}));

const insights = mocks as unknown as InsightsAnalyticsRepository;

vi.mock('@/lib/persistence/worker-runtime', () => ({
  getWorkerPersistenceRepositories: async () => ({ analytics: { insights } }),
}));

vi.mock('@/lib/utils/date', () => ({
  getLocalToday: () => '2026-08-16',
  getLocalDateBoundsISO: (date: string) => ({
    dayStart: `${date}T04:00:00.000Z`,
    nextDayStart: `${date}T-next04:00:00.000Z`,
  }),
  parseStoredTimestamp: (timestamp: string) => Date.parse(
    /(?:Z|[+-]\d{2}:\d{2})$/i.test(timestamp) ? timestamp : `${timestamp}Z`,
  ),
  formatDateInLocalTimezone: (date: Date) => (
    date.toISOString() === '2026-08-17T01:00:00.000Z'
      ? '2026-08-16'
      : date.toISOString().slice(0, 10)
  ),
}));

describe('insights configured-timezone bucketing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.countTasksCompletedIn.mockResolvedValue(0);
    mocks.countTopLevelTasksCreatedIn.mockResolvedValue(0);
    mocks.listCompletedTimestampsIn.mockResolvedValue([]);
    mocks.listCreatedTimestampsIn.mockResolvedValue([]);
    mocks.listCompletionSpansIn.mockResolvedValue([]);
    mocks.listCompletedTaskTimingsIn.mockResolvedValue([]);
    mocks.listTopLevelTaskCompletionsIn.mockResolvedValue([]);
    mocks.listCompletedTimestampsSince.mockResolvedValue([]);
    mocks.sourceBreakdownIn.mockResolvedValue([]);
    mocks.countCurrentTasksByPriority.mockResolvedValue([]);
    mocks.countCurrentTasksByStatus.mockResolvedValue([]);
    mocks.workActivityIn.mockResolvedValue({ lists: [], tags: [], projects: [], sources: [] });
    mocks.listOpenTaskCreatedTimestamps.mockResolvedValue([]);
    mocks.listPlanningFrictionEvents.mockResolvedValue([]);
    mocks.listMyDayPlanningEvents.mockResolvedValue([]);
    mocks.listTaskTagNames.mockResolvedValue([]);
    mocks.listActiveProjects.mockResolvedValue([]);
    mocks.countProjectTasksCompletedIn.mockResolvedValue(0);
    mocks.countProjectOpenTasks.mockResolvedValue(0);
    mocks.countProjectTopLevelTasksCreatedIn.mockResolvedValue(0);
    mocks.listActiveRoutines.mockResolvedValue([]);
    mocks.listRoutineCompletionsBetween.mockResolvedValue([]);
    mocks.listRoutineCompletionsInHalfOpenRange.mockResolvedValue([]);
    mocks.countRoutineCompletionsByDate.mockResolvedValue([]);
  });

  it('fills missing priority and status buckets with zero counts', async () => {
    mocks.countCurrentTasksByPriority.mockResolvedValue([
      { value: 'high', count: 3 },
      { value: 'none', count: 1 },
    ]);
    mocks.countCurrentTasksByStatus.mockResolvedValue([
      { value: 'todo', count: 2 },
      { value: 'done', count: 2 },
    ]);
    const { computeInsightsSection } = await import('@/lib/stats/insights');

    const result = await computeInsightsSection('summary', 7);

    expect(result.taskBreakdown.byPriority).toEqual([
      { value: 'critical', count: 0, percentage: 0 },
      { value: 'high', count: 3, percentage: 75 },
      { value: 'medium', count: 0, percentage: 0 },
      { value: 'low', count: 0, percentage: 0 },
      { value: 'none', count: 1, percentage: 25 },
    ]);
    expect(result.taskBreakdown.byStatus).toEqual([
      { value: 'todo', count: 2, percentage: 50 },
      { value: 'in_progress', count: 0, percentage: 0 },
      { value: 'done', count: 2, percentage: 50 },
      { value: 'cancelled', count: 0, percentage: 0 },
    ]);
  }, 10_000);

  it('uses configured today and buckets bare UTC timestamps into local dates', async () => {
    mocks.countTasksCompletedIn.mockResolvedValue(1);
    mocks.listCompletedTimestampsIn.mockResolvedValue(['2026-08-17T01:00:00.0000000']);
    mocks.listCompletedTimestampsSince.mockResolvedValue(['2026-08-17T01:00:00.0000000']);
    const { computeInsightsSection } = await import('@/lib/stats/insights');

    const result = await computeInsightsSection('summary', 7);

    expect(result.periodEnd).toBe('2026-08-16');
    expect(result.trends.find(point => point.date === '2026-08-16')).toMatchObject({
      completed: 1,
    });
    expect(result.kpis.streak.value).toBe(1);
    expect(mocks.listCompletedTimestampsIn).toHaveBeenCalledWith({
      startInclusive: '2026-08-10T04:00:00.000Z',
      endExclusive: '2026-08-16T-next04:00:00.000Z',
    });
  });

  it('summarizes later due-date moves into task, list, and tag patterns', async () => {
    mocks.listPlanningFrictionEvents.mockResolvedValue([
      {
        taskId: 'task-1',
        eventType: 'due_date_pushed',
        occurredAt: '2026-08-14T12:00:00.000Z',
        previousValue: '2026-08-10',
        newValue: '2026-08-14',
        title: 'Plan launch',
        dueDate: '2026-08-20',
        pushCount: 3,
        sourceListName: 'Work',
      },
      {
        taskId: 'task-1',
        eventType: 'due_date_pushed',
        occurredAt: '2026-08-15T12:00:00.000Z',
        previousValue: '2026-08-14',
        newValue: '2026-08-20',
        title: 'Plan launch',
        dueDate: '2026-08-20',
        pushCount: 3,
        sourceListName: 'Work',
      },
    ]);
    mocks.listTaskTagNames.mockResolvedValue([
      { taskId: 'task-1', name: 'planning' },
      { taskId: 'task-1', name: 'priority:high' },
    ]);
    const { computeInsightsSection } = await import('@/lib/stats/insights');

    const result = await computeInsightsSection('summary', 7);

    expect(result.planningFriction).toMatchObject({
      signalsInPeriod: 2,
      affectedTaskCount: 1,
      pushesInPeriod: 2,
      pushedTaskCount: 1,
      totalDaysDeferred: 10,
      averageDaysPerPush: 5,
      dailySignals: expect.arrayContaining([
        { date: '2026-08-14', count: 1 },
        { date: '2026-08-15', count: 1 },
        { date: '2026-08-16', count: 0 },
      ]),
      topTasks: [expect.objectContaining({
        id: 'task-1',
        signalsInPeriod: 2,
        pushesInPeriod: 2,
        daysDeferredInPeriod: 10,
      })],
      topLists: [{ label: 'Work', count: 2 }],
      topTags: [{ label: 'planning', count: 2 }],
    });
  });

  it('builds timezone-aware hourly, weekday, and due-date productivity patterns', async () => {
    mocks.listCompletedTaskTimingsIn.mockResolvedValue([
      {
        completedAt: '2026-08-10T13:30:00.000Z',
        dueDate: '2026-08-10',
      },
      {
        completedAt: '2026-08-11T02:00:00.000Z',
        dueDate: '2026-08-09',
      },
      {
        completedAt: '2026-08-12T16:00:00.000Z',
        dueDate: null,
      },
    ]);
    mocks.countRoutineCompletionsByDate.mockImplementation(async ({ from, to }) => (
      from === '2026-08-10' && to === '2026-08-16'
        ? [
            { date: '2026-08-10', count: 2 },
            { date: '2026-08-11', count: 1 },
          ]
        : []
    ));
    const { computeInsightsSection } = await import('@/lib/stats/insights');

    const result = await computeInsightsSection(
      'activity',
      7,
      { timeZone: 'America/New_York' },
      new Date('2026-08-16T12:00:00.000Z'),
    );

    expect(result.productivity.hourly.find(entry => entry.hour === 9)?.taskCompletions).toBe(1);
    expect(result.productivity.hourly.find(entry => entry.hour === 22)?.taskCompletions).toBe(1);
    expect(result.productivity.hourly.find(entry => entry.hour === 12)?.taskCompletions).toBe(1);
    expect(result.productivity.weekdays.find(entry => entry.label === 'Mon')).toMatchObject({
      taskCompletions: 2,
      routineCompletions: 2,
      total: 4,
    });
    expect(result.productivity.timeliness).toEqual({
      onTime: 1,
      late: 1,
      withoutDueDate: 1,
      onTimeRate: 50,
    });
    expect(result.productivity.timeZone).toBe('America/New_York');
  });

  it('ranks organization activity and excludes synthetic tags', async () => {
    mocks.workActivityIn.mockResolvedValue({
      lists: [
        { key: 'personal', label: 'Personal', active: 2, closed: 1 },
        { key: 'work', label: 'Work', active: 6, closed: 4 },
      ],
      tags: [
        { key: 'real', label: 'planning', active: 1, closed: 3 },
        { key: 'synthetic', label: 'priority:high', active: 9, closed: 9 },
      ],
      projects: [],
      sources: [],
    });
    const { computeInsightsSection } = await import('@/lib/stats/insights');

    const result = await computeInsightsSection('activity', 7, {
      timeZone: 'America/New_York',
    });

    expect(result.workActivity.lists.map(item => item.label)).toEqual(['Work', 'Personal']);
    expect(result.workActivity.tags).toEqual([
      { key: 'real', label: 'planning', active: 1, closed: 3 },
    ]);
    expect(mocks.workActivityIn).toHaveBeenCalledWith({
      startInclusive: '2026-08-10T04:00:00.000Z',
      endExclusive: '2026-08-17T04:00:00.000Z',
    });
  });
});
