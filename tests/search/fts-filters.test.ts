import { beforeAll, describe, expect, it, vi } from 'vitest';
import { importInitializedSqliteDatabase } from '../helpers/initialized-sqlite-database';

describe('FTS authoritative filters', () => {
  let searchFTS: typeof import('@/lib/search/fts').searchFTS;
  let searchFTSFacets: typeof import('@/lib/search/fts').searchFTSFacets;

  beforeAll(async () => {
    process.env.MC_DB_PATH = ':memory:';
    vi.doUnmock('drizzle-orm');
    vi.resetModules();

    const database = await importInitializedSqliteDatabase();
    const fts = await import('@/lib/search/fts');
    const timestamp = '2030-01-01T00:00:00.000Z';
    const makeTask = (
      id: string,
      sourceListName: string,
      status: string,
      dueDate: string | null = null,
    ) => ({
      id,
      sourceId: `source-${id}`,
      connectorType: 'local',
      connectorInstanceId: 'local',
      title: 'Quarterly planning',
      status,
      priority: 'none',
      dueDate,
      sourceListName,
      metadata: {},
      syncStatus: 'synced' as const,
      createdAt: timestamp,
      updatedAt: timestamp,
      lastSyncedAt: timestamp,
    });

    await database.default.insert(database.schema.tasks).values([
      ...Array.from({ length: 55 }, (_, index) => (
        makeTask(`irrelevant-${index}`, 'Other project', 'todo')
      )),
      makeTask('filtered-match', 'Project Alpha', 'in_progress'),
      makeTask('completed-match', 'Project Alpha', 'done'),
      makeTask('recent-match', 'Project Alpha', 'todo', '2030-01-20T00:00:00.000Z'),
      makeTask('old-match', 'Project Alpha', 'todo', '2029-12-01T00:00:00.000Z'),
      {
        ...makeTask('github-issue-123', 'octo/repo', 'todo'),
        sourceId: 'octo/repo:123',
        connectorType: 'github-issues',
        title: 'Fix command palette lookup',
        metadata: { issueNumber: 123 },
      },
      {
        ...makeTask('local-task-123', 'Local', 'todo'),
        sourceId: 'local:123',
        title: 'Not a GitHub issue',
      },
      {
        ...makeTask('deleted-match', 'Project Alpha', 'todo'),
        connectorInstanceId: 'deleted-connector',
      },
      {
        ...makeTask('child-match', 'Project Alpha', 'todo'),
        parentId: 'filtered-match',
      },
      {
        ...makeTask('notification-match', 'Project Alpha', 'todo'),
        connectorType: 'outlook-email',
      },
      {
        ...makeTask('dismissed-match', 'Project Alpha', 'todo'),
        localDisposition: 'dismissed',
      },
      {
        ...makeTask('ranking-exact', 'Search ranking', 'todo'),
        title: 'Mercury launch',
        description: 'Exact title fixture',
      },
      {
        ...makeTask('ranking-prefix', 'Search ranking', 'todo'),
        title: 'Mercury launch checklist',
        description: 'Title prefix fixture',
      },
      {
        ...makeTask('ranking-title-body', 'Search ranking', 'todo'),
        title: 'Mercury readiness',
        description: 'Coordinate the launch window',
      },
      {
        ...makeTask('ranking-other', 'Search ranking', 'todo'),
        title: 'Review the Mercury launch',
        description: 'Other lexical fixture',
      },
      {
        ...makeTask('prefix-cross-field', 'Prefix fixture', 'todo'),
        title: 'Quokkaforest review',
        description: 'Coordinate zephyrcastle',
      },
      {
        ...makeTask('prefix-single-term', 'Prefix fixture', 'todo'),
        title: 'Quokkaforest alone',
      },
    ]);
    await database.default.insert(database.schema.notifications).values([
      ...Array.from({ length: 25 }, (_, index) => ({
        id: `triage-${index}`,
        sourceId: `triage-source-${index}`,
        connectorType: 'monitoring',
        connectorInstanceId: 'monitoring',
        title: 'Quarterly planning alert',
        body: 'Operational alert',
        category: 'sync',
        receivedAt: timestamp,
        sortAt: timestamp,
      })),
      {
        id: 'note-match',
        sourceId: 'note-source',
        connectorType: 'capture',
        connectorInstanceId: 'capture',
        title: 'Quarterly planning note',
        body: 'Meeting memo',
        category: 'capture',
        receivedAt: timestamp,
        sortAt: timestamp,
      },
    ]);

    searchFTS = fts.searchFTS;
    searchFTSFacets = fts.searchFTSFacets;
  }, 60_000);

  it('applies task filters before the result limit', async () => {
    const results = await searchFTS('Quarterly planning', {
      type: 'tasks',
      source: 'Project Alpha',
      status: 'in_progress',
      excludeDone: true,
      limit: 5,
    });

    expect(results.map((result) => result.id)).toEqual(['filtered-match']);
  });

  it('returns bounded facet counts from all matches before the result limit', async () => {
    const facets = await searchFTSFacets('Quarterly planning', {
      type: 'tasks',
      excludeDone: true,
      limit: 1,
    });

    expect(facets.sources).toEqual(expect.arrayContaining([
      { value: 'Other project', count: 55 },
      { value: 'Project Alpha', count: 5 },
    ]));
    expect(facets.statuses).toEqual(expect.arrayContaining([
      { value: 'todo', count: 59 },
      { value: 'in_progress', count: 1 },
    ]));
    expect(facets.sources.length).toBeLessThanOrEqual(50);
    expect(facets.statuses.length).toBeLessThanOrEqual(50);
  });

  it('does not constrain a facet by its own selected value', async () => {
    const facets = await searchFTSFacets('Quarterly planning', {
      type: 'tasks',
      source: 'Project Alpha',
      excludeDone: true,
      limit: 1,
    });

    expect(facets.sources).toEqual(expect.arrayContaining([
      { value: 'Other project', count: 55 },
      { value: 'Project Alpha', count: 5 },
    ]));
    expect(facets.statuses).toEqual(expect.arrayContaining([
      { value: 'todo', count: 4 },
      { value: 'in_progress', count: 1 },
    ]));
  });

  it('applies Universe visibility before the result limit', async () => {
    const results = await searchFTS('Quarterly planning', {
      type: 'tasks',
      source: 'Project Alpha',
      universeEligible: true,
      excludeConnectorInstanceIds: ['deleted-connector'],
      limit: 50,
    });

    expect(results.map((result) => result.id)).not.toEqual(expect.arrayContaining([
      'deleted-match',
      'child-match',
      'notification-match',
      'dismissed-match',
    ]));
    expect(results.map((result) => result.id)).toContain('filtered-match');

    const facets = await searchFTSFacets('Quarterly planning', {
      type: 'tasks',
      source: 'Project Alpha',
      universeEligible: true,
      excludeConnectorInstanceIds: ['deleted-connector'],
      limit: 1,
    });
    expect(facets.sources).toContainEqual({ value: 'Project Alpha', count: 4 });
  });

  it('applies date filters before the result limit', async () => {
    const recent = await searchFTS('Quarterly planning', {
      type: 'tasks',
      dateFrom: '2030-01-10T00:00:00.000Z',
      limit: 1,
    });
    const overdue = await searchFTS('Quarterly planning', {
      type: 'tasks',
      dueBefore: '2030-01-01T00:00:00.000Z',
      limit: 1,
    });

    expect(recent.map((result) => result.id)).toEqual(['recent-match']);
    expect(overdue.map((result) => result.id)).toEqual(['old-match']);

    const recentFacets = await searchFTSFacets('Quarterly planning', {
      type: 'tasks',
      dateFrom: '2030-01-10T00:00:00.000Z',
      limit: 1,
    });
    const overdueFacets = await searchFTSFacets('Quarterly planning', {
      type: 'tasks',
      dueBefore: '2030-01-01T00:00:00.000Z',
      limit: 1,
    });
    expect(recentFacets.sources).toContainEqual({ value: 'Project Alpha', count: 1 });
    expect(overdueFacets.sources).toContainEqual({ value: 'Project Alpha', count: 1 });
  });

  it('applies mobile notification kinds before the result limit', async () => {
    const notes = await searchFTS('Quarterly planning', {
      type: 'notifications',
      notificationKind: 'notes',
      limit: 1,
    });
    const triage = await searchFTS('Quarterly planning', {
      type: 'notifications',
      notificationKind: 'triage',
      limit: 50,
    });

    expect(notes.map((result) => result.id)).toEqual(['note-match']);
    expect(triage).toHaveLength(25);
    expect(triage.map((result) => result.id)).not.toContain('note-match');

    const noteFacets = await searchFTSFacets('Quarterly planning', {
      type: 'notifications',
      notificationKind: 'notes',
      limit: 1,
    });
    const triageFacets = await searchFTSFacets('Quarterly planning', {
      type: 'notifications',
      notificationKind: 'triage',
      limit: 1,
    });
    expect(noteFacets.sources).toEqual([{ value: 'capture', count: 1 }]);
    expect(triageFacets.sources).toEqual([{ value: 'monitoring', count: 25 }]);
  });

  it.each(['123', '#123'])('finds a GitHub issue by number with query %s', async (query) => {
    const results = await searchFTS(query, {
      type: 'tasks',
      excludeDone: true,
      limit: 5,
    });

    expect(results.map((result) => result.id)).toContain('github-issue-123');
    expect(results.map((result) => result.id)).not.toContain('local-task-123');
    expect(results.find((result) => result.id === 'github-issue-123')?.metadata.issueNumber).toBe(123);
  });

  it('ranks exact titles before title prefixes and other lexical matches', async () => {
    const results = await searchFTS('Mercury launch', {
      type: 'tasks',
      limit: 10,
    });

    expect(results.slice(0, 2).map((result) => result.id)).toEqual([
      'ranking-exact',
      'ranking-prefix',
    ]);
    expect(results.slice(2).map((result) => result.id)).toEqual(expect.arrayContaining([
      'ranking-other',
      'ranking-title-body',
    ]));
    expect(results.map((result) => result.metadata.titleMatchRank)).toEqual([0, 1, 2, 2]);
  });

  it('matches every word prefix in any order across fields, including facets', async () => {
    const results = await searchFTS('zephyr quokka', { type: 'tasks' });
    expect(results.map((result) => result.id)).toEqual(['prefix-cross-field']);
    const facets = await searchFTSFacets('zephyr quokka', { type: 'tasks' });
    expect(facets.sources).toContainEqual({ value: 'Prefix fixture', count: 1 });
    expect(await searchFTS('"quokkaforest zephyrcastle"', { type: 'tasks' })).toEqual([]);
  });
});
