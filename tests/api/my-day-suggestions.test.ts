import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { importInitializedSqliteDatabase } from '../helpers/initialized-sqlite-database';

describe('GET /api/my-day suggestions', () => {
  let db: typeof import('@/db').default;
  let sqlite: typeof import('@/db').sqlite;
  let schema: typeof import('@/db/schema');
  let getMyDay: typeof import('@/app/api/my-day/route').GET;
  let postMyDay: typeof import('@/app/api/my-day/route').POST;
  let deleteMyDay: typeof import('@/app/api/my-day/route').DELETE;
  let hideSuggestion: typeof import('@/app/api/my-day/suggestions/not-today/route').POST;
  let restoreSuggestion: typeof import('@/app/api/my-day/suggestions/not-today/route').DELETE;
  let snoozeAttention: typeof import('@/app/api/my-day/suggestions/attention-snooze/route').POST;
  let restoreAttention: typeof import('@/app/api/my-day/suggestions/attention-snooze/route').DELETE;

  beforeAll(async () => {
    process.env.MC_DB_PATH = ':memory:';
    vi.doMock('@/lib/mode', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@/lib/mode')>();
      return {
        ...actual,
        getTimezone: () => 'America/New_York',
      };
    });
    vi.doUnmock('@/db');
    vi.doUnmock('@/db/schema');
    vi.doUnmock('drizzle-orm');
    vi.doUnmock('crypto');
    vi.doMock('@/lib/planning-signals', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@/lib/planning-signals')>();
      return {
        ...actual,
        getPlanningSignalRepository: async () => {
          throw new Error('Mutation routes must not open a second persistence connection');
        },
      };
    });
    vi.resetModules();

    const [dbModule, schemaModule, routeModule, notTodayRouteModule, attentionRouteModule] = await Promise.all([
      importInitializedSqliteDatabase(),
      import('@/db/schema'),
      import('@/app/api/my-day/route'),
      import('@/app/api/my-day/suggestions/not-today/route'),
      import('@/app/api/my-day/suggestions/attention-snooze/route'),
    ]);
    db = dbModule.default;
    sqlite = dbModule.sqlite;
    schema = schemaModule;
    getMyDay = routeModule.GET;
    postMyDay = routeModule.POST;
    deleteMyDay = routeModule.DELETE;
    hideSuggestion = notTodayRouteModule.POST;
    restoreSuggestion = notTodayRouteModule.DELETE;
    snoozeAttention = attentionRouteModule.POST;
    restoreAttention = attentionRouteModule.DELETE;

    const recent = '2026-08-04T12:00:00.000Z';
    const old = '2026-07-01T12:00:00.000Z';
    const task = (
      id: string,
      options: {
        dueDate?: string;
        priority?: string;
        parentId?: string;
        depth?: number;
        timestamp?: string;
        localDisposition?: 'active' | 'handled' | 'dismissed';
        connectorType?: string;
        status?: string;
        completedAt?: string;
        pushCount?: number;
      } = {},
    ) => ({
      id,
      sourceId: `source-${id}`,
      connectorType: options.connectorType ?? 'local',
      connectorInstanceId: options.connectorType ?? 'local',
      title: id,
      status: options.status ?? 'todo',
      localDisposition: options.localDisposition ?? 'active',
      priority: options.priority ?? 'none',
      dueDate: options.dueDate,
      pushCount: options.pushCount ?? 0,
      parentId: options.parentId,
      depth: options.depth ?? 0,
      metadata: {},
      syncStatus: 'synced',
      createdAt: options.timestamp ?? recent,
      updatedAt: options.timestamp ?? recent,
      lastSyncedAt: options.timestamp ?? recent,
      completedAt: options.completedAt,
    });

    await db.insert(schema.tasks).values([
      task('top-today', { dueDate: '2026-08-05', priority: 'high' }),
      task('child-today', {
        dueDate: '2026-08-05',
        priority: 'high',
        parentId: 'top-today',
        depth: 1,
      }),
      task('child-inconsistent-depth', {
        dueDate: '2026-08-05',
        priority: 'high',
        parentId: 'top-today',
        depth: 0,
      }),
      task('top-overdue', { dueDate: '2026-08-04', timestamp: old }),
      task('top-recently-due', { dueDate: '2026-08-03', timestamp: old }),
      task('top-too-old-for-recent', { dueDate: '2026-08-01', timestamp: old }),
      task('child-overdue', {
        dueDate: '2026-08-04',
        parentId: 'top-overdue',
        depth: 1,
        timestamp: old,
      }),
      task('top-week', { dueDate: '2026-08-07', timestamp: old }),
      task('top-week-boundary', { dueDate: '2026-08-12', timestamp: old }),
      task('top-outside-week', { dueDate: '2026-08-13', timestamp: old }),
      task('child-week', {
        dueDate: '2026-08-07',
        parentId: 'top-week',
        depth: 1,
        timestamp: old,
      }),
      task('top-carried', { timestamp: old }),
      task('top-rescheduled', { dueDate: '2026-08-09', timestamp: old, pushCount: 4 }),
      task('child-carried', {
        parentId: 'top-carried',
        depth: 1,
        timestamp: old,
      }),
      task('handled-today', {
        dueDate: '2026-08-05',
        priority: 'high',
        localDisposition: 'handled',
      }),
      task('dismissed-today', {
        dueDate: '2026-08-05',
        priority: 'high',
        localDisposition: 'dismissed',
      }),
      task('notification-today', {
        dueDate: '2026-08-05',
        priority: 'high',
        connectorType: 'monarch-money',
      }),
      task('completed-today', {
        status: 'done',
        completedAt: '2026-08-05T16:00:00.000Z',
      }),
      task('completed-microsoft-today', {
        status: 'done',
        completedAt: '2026-08-05T16:30:00.0000000',
        connectorType: 'microsoft-todo',
      }),
      task('completed-before-local-day', {
        status: 'done',
        completedAt: '2026-08-05T03:59:59.999Z',
      }),
      task('completed-child', {
        status: 'done',
        completedAt: '2026-08-05T17:30:00.000Z',
        parentId: 'top-today',
        depth: 1,
      }),
      task('completed-excluded', {
        status: 'done',
        completedAt: '2026-08-05T17:00:00.000Z',
      }),
      task('manual-suggestion'),
    ]);

    const myDayItem = (id: string, taskId: string, date: string, order: number) => ({
      id,
      taskId,
      date,
      order,
      addedAt: `${date}T12:00:00.000Z`,
    });
    await db.insert(schema.myDayItems).values([
      myDayItem('yesterday-top', 'top-today', '2026-08-04', 1),
      myDayItem('yesterday-child', 'child-today', '2026-08-04', 2),
      myDayItem('carried-top-1', 'top-carried', '2026-08-01', 1),
      myDayItem('carried-top-2', 'top-carried', '2026-08-02', 1),
      myDayItem('carried-top-3', 'top-carried', '2026-08-03', 1),
      myDayItem('carried-child-1', 'child-carried', '2026-08-01', 2),
      myDayItem('carried-child-2', 'child-carried', '2026-08-02', 2),
      myDayItem('carried-child-3', 'child-carried', '2026-08-03', 2),
      myDayItem('today-handled', 'handled-today', '2026-08-05', 1),
      myDayItem('today-dismissed', 'dismissed-today', '2026-08-05', 2),
      myDayItem('today-notification', 'notification-today', '2026-08-05', 3),
    ]);
    await db.insert(schema.myDayExclusions).values({
      id: 'exclude-completed',
      taskId: 'completed-excluded',
      date: '2026-08-05',
      removedAt: '2026-08-05T18:00:00.000Z',
    });
  }, 60_000);

  afterAll(() => {
    sqlite.close();
    vi.doUnmock('@/lib/mode');
    vi.doUnmock('@/lib/planning-signals');
    delete process.env.MC_DB_PATH;
  });

  it('records add and remove planning signals in the My Day transaction', async () => {
    const addResponse = await postMyDay(new Request('http://localhost/api/my-day', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: 'manual-suggestion', date: '2026-08-05' }),
    }));
    expect(addResponse.status).toBe(201);

    const addedItem = sqlite.prepare(
      'SELECT id FROM my_day_items WHERE task_id = ? AND date = ?',
    ).get('manual-suggestion', '2026-08-05') as { id: string };
    expect(addedItem.id).toBeTruthy();
    expect(sqlite.prepare(`
      SELECT event_type AS eventType, new_value AS date
      FROM task_history_events
      WHERE task_id = ? AND event_type IN ('my_day_committed', 'my_day_withdrawn')
      ORDER BY id
    `).all('manual-suggestion')).toEqual([
      { eventType: 'my_day_committed', date: '2026-08-05' },
    ]);

    const removeResponse = await deleteMyDay(new Request(
      `http://localhost/api/my-day?id=${addedItem.id}`,
      { method: 'DELETE' },
    ));
    expect(removeResponse.status).toBe(200);
    expect(sqlite.prepare(`
      SELECT event_type AS eventType, new_value AS date
      FROM task_history_events
      WHERE task_id = ? AND event_type IN ('my_day_committed', 'my_day_withdrawn')
      ORDER BY id
    `).all('manual-suggestion')).toEqual([
      { eventType: 'my_day_committed', date: '2026-08-05' },
      { eventType: 'my_day_withdrawn', date: '2026-08-05' },
    ]);
  });

  it('returns only top-level tasks in every suggestion group', async () => {
    const response = await getMyDay(new Request(
      'http://localhost/api/my-day?date=2026-08-05',
    ));
    const body = await response.json() as {
      items: Array<{
        id: string;
        taskId: string;
        isAutoIncluded: boolean;
        addedAt: string;
        completedAt: string | null;
      }>;
      suggestions: Record<string, Array<{ id: string }>>;
    };

    expect(response.status).toBe(200);
    expect(body.suggestions.yesterday.map(({ id }) => id)).toContain('top-today');
    expect(body.suggestions.recentlyDue.map(({ id }) => id)).toContain('top-recently-due');
    expect(body.suggestions.recentlyDue.map(({ id }) => id)).not.toContain('top-too-old-for-recent');
    expect(body.suggestions.overdue.map(({ id }) => id)).toContain('top-overdue');
    expect(body.suggestions.dueToday.map(({ id }) => id)).toContain('top-today');
    expect(body.suggestions.dueThisWeek.map(({ id }) => id)).toContain('top-week');
    expect(body.suggestions.dueThisWeek.map(({ id }) => id)).toContain('top-week-boundary');
    expect(body.suggestions.dueThisWeek.map(({ id }) => id)).not.toContain('top-outside-week');
    expect(body.suggestions.dueThisWeek.map(({ id }) => id)).not.toContain('top-today');
    expect(body.suggestions.highPriority.map(({ id }) => id)).toContain('top-today');
    expect(body.suggestions.aiRecommended.map(({ id }) => id)).toContain('top-today');
    expect(body.suggestions.aiRecommended[0]?.id).toBe('top-too-old-for-recent');
    expect(body.suggestions.recentlyAdded.map(({ id }) => id)).toContain('top-today');
    expect(body.suggestions.carriedForward.map(({ id }) => id)).toContain('top-carried');
    expect(body.suggestions.repeatedlyRescheduled.map(({ id }) => id))
      .not.toContain('top-rescheduled');
    expect(body.suggestions.needsAttention.map(({ id }) => id)).toContain('top-carried');
    expect(body.suggestions.needsAttention.map(({ id }) => id)).not.toContain('top-rescheduled');

    const suggestedIds = Object.values(body.suggestions)
      .flat()
      .map(({ id }) => id);
    expect(suggestedIds.some((id) => id.startsWith('child-'))).toBe(false);
    expect(body.items).toHaveLength(2);
    expect(body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        taskId: 'completed-today',
        isAutoIncluded: true,
        addedAt: '2026-08-05T16:00:00.000Z',
        completedAt: '2026-08-05T16:00:00.000Z',
      }),
      expect.objectContaining({
        taskId: 'completed-microsoft-today',
        isAutoIncluded: true,
        addedAt: '2026-08-05T16:30:00.0000000',
        completedAt: '2026-08-05T16:30:00.0000000',
      }),
    ]));
    expect(suggestedIds).not.toContain('handled-today');
    expect(suggestedIds).not.toContain('dismissed-today');
    expect(suggestedIds).not.toContain('notification-today');

    await getMyDay(new Request('http://localhost/api/my-day?date=2026-08-05'));
    const completedItems = sqlite.prepare(
      'SELECT task_id FROM my_day_items WHERE date = ? AND task_id LIKE ?',
    ).all('2026-08-05', 'completed-%') as Array<{ task_id: string }>;
    expect(completedItems.map(({ task_id }) => task_id).sort()).toEqual([
      'completed-microsoft-today',
      'completed-today',
    ]);

    const completedTodayItem = body.items.find(
      ({ taskId }) => taskId === 'completed-today',
    );
    if (!completedTodayItem) {
      throw new Error('Expected completed-today to be materialized in My Day');
    }
    const deleteResponse = await deleteMyDay(new Request(
      `http://localhost/api/my-day?id=${completedTodayItem.id}`,
      { method: 'DELETE' },
    ));
    expect(deleteResponse.status).toBe(200);

    const afterDeleteResponse = await getMyDay(new Request(
      'http://localhost/api/my-day?date=2026-08-05',
    ));
    const afterDeleteBody = await afterDeleteResponse.json() as {
      items: Array<{ taskId: string }>;
    };
    expect(afterDeleteBody.items.map(({ taskId }) => taskId)).not.toContain('completed-today');
    const removalExclusion = sqlite.prepare(
      'SELECT date FROM my_day_exclusions WHERE task_id = ?',
    ).get('completed-today') as { date: string };
    expect(removalExclusion.date).toBe('2026-08-05');

    const invalidDateResponse = await getMyDay(new Request(
      'http://localhost/api/my-day?date=2026-02-31',
    ));
    expect(invalidDateResponse.status).toBe(400);
  });

  it('combines attention reasons once and excludes future-dated tasks', async () => {
    const timestamp = '2026-08-04T12:00:00.000Z';
    const ids = ['attention-overlap', 'attention-future', 'attention-scheduled'];
    await db.insert(schema.tasks).values(ids.map((id) => ({
      id,
      sourceId: id,
      connectorType: 'local',
      connectorInstanceId: 'local',
      title: id,
      status: 'todo',
      priority: 'none',
      dueDate: id === 'attention-future' ? '2026-08-06' : null,
      pushCount: 3,
      createdAt: timestamp,
      updatedAt: timestamp,
      lastSyncedAt: timestamp,
    })));
    await db.insert(schema.taskSchedules).values({
      taskId: 'attention-scheduled',
      scheduledDate: '2026-08-06',
      isTimeBlocked: true,
    });
    await db.insert(schema.myDayItems).values(ids.flatMap((id) =>
      ['2026-08-01', '2026-08-02', '2026-08-03'].map((date) => ({
        id: `${id}-${date}`,
        taskId: id,
        date,
        order: 0,
        addedAt: timestamp,
      })),
    ));
    const insertSignal = sqlite.prepare(`
      INSERT INTO task_history_events (
        task_id, event_type, occurred_at, recorded_at, provenance
      ) VALUES (?, 'due_date_pushed', ?, ?, 'test')
    `);
    for (const id of ids) insertSignal.run(id, timestamp, timestamp);

    const response = await getMyDay(new Request('http://localhost/api/my-day?date=2026-08-05'));
    const body = await response.json() as {
      suggestions: { needsAttention: Array<{
        id: string;
        attentionReasons: string[];
        attentionIndicators: { planningSignals?: number; rescheduled?: number; myDayAppearancesAtLeast?: number; myDayAppearances?: number };
      }> };
    };
    const matches = body.suggestions.needsAttention.filter(({ id }) => id === 'attention-overlap');
    expect(matches).toHaveLength(1);
    expect(matches[0].attentionReasons).toEqual([
      '1 recent planning friction signal',
      'Rescheduled 3 times',
      'On My Day at least 3 times',
    ]);
    expect(matches[0].attentionIndicators).toEqual({
      planningSignals: 1,
      rescheduled: 3,
      myDayAppearancesAtLeast: 3,
      myDayAppearances: 3,
    });
    expect(body.suggestions.needsAttention.map(({ id }) => id))
      .not.toContain('attention-future');
    expect(body.suggestions.needsAttention.map(({ id }) => id))
      .not.toContain('attention-scheduled');
  });

  it('snoozes only attention suggestions, expires them, and wakes them on a new signal', async () => {
    const taskId = 'attention-overlap';
    const post = (untilAt: string | null) => snoozeAttention(new Request(
      'http://localhost/api/my-day/suggestions/attention-snooze',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId, untilAt }) },
    ));
    const read = async () => {
      const response = await getMyDay(new Request('http://localhost/api/my-day?date=2026-08-05'));
      expect(response.status).toBe(200);
      const body = await response.json() as { suggestions: Record<string, Array<{
        id: string;
        attentionSnooze?: { untilAt: string | null } | null;
      }>> };
      return body.suggestions;
    };

    expect((await post(null)).status).toBe(200);
    let groups = await read();
    expect(groups.needsAttention.find(task => task.id === taskId)?.attentionSnooze).toEqual({ untilAt: null });
    expect(groups.repeatedlyRescheduled.some(task => task.id === taskId)).toBe(true);

    sqlite.prepare(`INSERT INTO task_history_events (task_id, event_type, occurred_at, recorded_at, provenance)
      VALUES (?, 'snooze_extended', ?, ?, 'test')`).run(taskId, new Date().toISOString(), new Date().toISOString());
    groups = await read();
    expect(groups.needsAttention.find(task => task.id === taskId)?.attentionSnooze).toBeNull();

    const future = new Date(Date.now() + 86_400_000).toISOString();
    expect((await post(future)).status).toBe(200);
    expect((await read()).needsAttention.find(task => task.id === taskId)?.attentionSnooze).toEqual({ untilAt: future });
    sqlite.prepare('UPDATE attention_snoozes SET until_at = ? WHERE task_id = ?')
      .run('2000-01-01T00:00:00.000Z', taskId);
    expect((await read()).needsAttention.find(task => task.id === taskId)?.attentionSnooze).toBeNull();

    expect((await post(future)).status).toBe(200);
    sqlite.prepare(`INSERT INTO task_history_events (task_id, event_type, occurred_at, recorded_at, provenance)
      VALUES (?, 'due_date_pushed', ?, ?, 'test')`).run(taskId, new Date().toISOString(), new Date().toISOString());
    expect((await read()).needsAttention.find(task => task.id === taskId)?.attentionSnooze).toBeNull();
    expect((await post(future)).status).toBe(200);
    expect((await restoreAttention(new Request(
      `http://localhost/api/my-day/suggestions/attention-snooze?taskId=${taskId}`, { method: 'DELETE' },
    ))).status).toBe(200);
    expect((await read()).needsAttention.find(task => task.id === taskId)?.attentionSnooze).toBeNull();
    expect((await post('2000-01-01T00:00:00.000Z')).status).toBe(400);
    expect((await snoozeAttention(new Request('http://localhost/api/my-day/suggestions/attention-snooze', {
      method: 'POST', body: JSON.stringify({ taskId: 'missing-task', untilAt: null }),
    }))).status).toBe(404);
  });

  it('returns all attention matches and all overlapping reasons beyond 200', async () => {
    const timestamp = '2026-08-04T12:00:00.000Z';
    const ids = Array.from({ length: 205 }, (_, i) => `large-attention-${String(i).padStart(3, '0')}`);
    for (let offset = 0; offset < ids.length; offset += 25) {
      await db.insert(schema.tasks).values(ids.slice(offset, offset + 25).map(id => ({
        id, sourceId: id, connectorType: 'local', connectorInstanceId: 'local', title: id,
        status: 'todo', priority: 'none', pushCount: 2,
        createdAt: timestamp, updatedAt: timestamp, lastSyncedAt: timestamp,
      })));
    }
    const addDay = sqlite.prepare('INSERT INTO my_day_items (id, task_id, date, "order", added_at) VALUES (?, ?, ?, 0, ?)');
    const addSignal = sqlite.prepare(`INSERT INTO task_history_events
      (task_id, event_type, occurred_at, recorded_at, provenance) VALUES (?, 'due_date_pushed', ?, ?, 'test')`);
    sqlite.transaction(() => {
      for (const id of ids) {
        for (const date of ['2026-08-01', '2026-08-02', '2026-08-03']) addDay.run(`${id}-${date}`, id, date, timestamp);
        addSignal.run(id, timestamp, timestamp);
      }
    })();

    const response = await getMyDay(new Request('http://localhost/api/my-day?date=2026-08-05'));
    expect(response.status).toBe(200);
    const body = await response.json() as { suggestions: { needsAttention: Array<{
      id: string;
      attentionIndicators: { planningSignals?: number; rescheduled?: number; myDayAppearancesAtLeast?: number };
    }> } };
    const matches = body.suggestions.needsAttention.filter(task => task.id.startsWith('large-attention-'));
    expect(matches).toHaveLength(205);
    expect(matches.every(task => task.attentionIndicators.planningSignals === 1
      && task.attentionIndicators.rescheduled === 2
      && task.attentionIndicators.myDayAppearancesAtLeast === 3)).toBe(true);
    sqlite.transaction(() => {
      for (const id of ids) {
        sqlite.prepare('DELETE FROM my_day_items WHERE task_id = ?').run(id);
        sqlite.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      }
    })();
  }, 30_000);

  it('hides a task only from AI recommendations for the selected date', async () => {
    const hideResponse = await hideSuggestion(new Request(
      'http://localhost/api/my-day/suggestions/not-today',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: 'top-overdue', date: '2026-08-05' }),
      },
    ));
    expect(hideResponse.status).toBe(200);

    const hiddenResponse = await getMyDay(new Request(
      'http://localhost/api/my-day?date=2026-08-05',
    ));
    const hiddenBody = await hiddenResponse.json() as {
      suggestions: Record<string, Array<{ id: string }>>;
    };
    expect(hiddenBody.suggestions.aiRecommended.map(({ id }) => id)).not.toContain('top-overdue');
    expect(hiddenBody.suggestions.overdue.map(({ id }) => id)).toContain('top-overdue');

    const restoreResponse = await restoreSuggestion(new Request(
      'http://localhost/api/my-day/suggestions/not-today'
      + '?taskId=top-overdue&date=2026-08-05',
      { method: 'DELETE' },
    ));
    expect(restoreResponse.status).toBe(200);

    const restoredResponse = await getMyDay(new Request(
      'http://localhost/api/my-day?date=2026-08-05',
    ));
    const restoredBody = await restoredResponse.json() as {
      suggestions: Record<string, Array<{ id: string }>>;
    };
    expect(restoredBody.suggestions.aiRecommended.map(({ id }) => id)).toContain('top-overdue');
  });

  it('ranks critical overdue tasks first and uses horizon and due dates without adding tasks', async () => {
    const timestamp = '2026-09-01T12:00:00.000Z';
    const makeTask = (
      id: string,
      priority: string,
      planningHorizon: 'next' | 'soon' | null,
      dueDate: string | null,
    ) => ({
      id, sourceId: id, connectorType: 'local', connectorInstanceId: 'local',
      title: id, status: 'todo', priority, planningHorizon, dueDate,
      createdAt: timestamp, updatedAt: timestamp, lastSyncedAt: timestamp,
    });
    await db.insert(schema.tasks).values([
      makeTask('rank-critical-old', 'critical', 'soon', '2026-09-01'),
      makeTask('rank-critical-next', 'critical', 'next', '2026-09-08'),
      makeTask('rank-overdue', 'high', 'next', '2026-09-03'),
      makeTask('rank-today', 'high', 'next', '2026-09-10'),
      makeTask('rank-soon-undated', 'none', 'soon', null),
    ]);

    const response = await getMyDay(new Request('http://localhost/api/my-day?date=2026-09-10'));
    const body = await response.json() as {
      items: Array<{ taskId: string }>;
      suggestions: { aiRecommended: Array<{ id: string }> };
    };
    const ids = body.suggestions.aiRecommended.map(({ id }) => id);
    expect(response.status).toBe(200);
    expect(ids.indexOf('rank-critical-next')).toBeLessThan(ids.indexOf('rank-critical-old'));
    expect(ids.indexOf('rank-critical-old')).toBeLessThan(ids.indexOf('rank-overdue'));
    expect(ids.indexOf('rank-overdue')).toBeLessThan(ids.indexOf('rank-today'));
    expect(ids).toContain('rank-soon-undated');
    expect(body.items.some(({ taskId }) => taskId.startsWith('rank-'))).toBe(false);
  });

  it('excludes hidden recommendations before the candidate limit', async () => {
    const timestamp = '2026-10-01T12:00:00.000Z';
    const hiddenTasks = Array.from({ length: 205 }, (_, index) => {
      const id = `hidden-limit-${index}`;
      return {
        id, sourceId: id, connectorType: 'local', connectorInstanceId: 'local',
        title: id, status: 'todo', priority: 'critical', dueDate: '2026-10-01',
        createdAt: timestamp, updatedAt: timestamp, lastSyncedAt: timestamp,
      };
    });
    await db.insert(schema.tasks).values(hiddenTasks);
    await db.insert(schema.myDaySuggestionExclusions).values(hiddenTasks.map(({ id }) => ({
      id: `exclude-${id}`, taskId: id, date: '2026-10-02', excludedAt: timestamp,
    })));

    const response = await getMyDay(new Request('http://localhost/api/my-day?date=2026-10-02'));
    const body = await response.json() as { suggestions: { aiRecommended: Array<{ id: string }> } };
    expect(response.status).toBe(200);
    expect(body.suggestions.aiRecommended.some(({ id }) => id.startsWith('hidden-limit-'))).toBe(false);
    expect(body.suggestions.aiRecommended.some(({ id }) => id === 'rank-critical-next')).toBe(true);
  });
});
