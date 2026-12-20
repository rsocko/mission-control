import { describe, expect, it } from 'vitest';
import {
  recommendTagsForTask,
  type TagRecommendation,
} from '@/lib/tags/recommendations';
import type {
  TaskQuickSortSuggestionInputs,
  TaskQuickSortSuggestionTask,
} from '@/lib/tasks/core/contracts';

const task: TaskQuickSortSuggestionTask = {
  id: 'target',
  title: 'Prepare launch checklist',
  description: null,
  priority: 'none',
  dueDate: null,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  connectorType: 'local',
  connectorInstanceId: 'local',
  sourceListId: 'launch',
  sourceListName: 'Launch',
  assignee: null,
  snoozedUntil: null,
  effort: null,
};

function inputs(
  overrides: Partial<Pick<TaskQuickSortSuggestionInputs, 'tags' | 'taskTags' | 'projectAffinities'>>,
) {
  return {
    tags: [],
    taskTags: [],
    projectAffinities: [],
    ...overrides,
  };
}

function assignment(
  taskId: string,
  tagId: string,
  overrides: Partial<TaskQuickSortSuggestionInputs['taskTags'][number]> = {},
): TaskQuickSortSuggestionInputs['taskTags'][number] {
  return {
    taskId,
    tagId,
    title: `Task ${taskId}`,
    connectorInstanceId: 'local',
    sourceListId: 'launch',
    updatedAt: '2026-10-10T00:00:00.000Z',
    ...overrides,
  };
}

function names(recommendations: TagRecommendation[]) {
  return recommendations.map((recommendation) => recommendation.name);
}

describe('contextual tag recommendations', () => {
  it('prefers explicit title matches', () => {
    const recommendations = recommendTagsForTask(task, inputs({
      tags: [
        { id: 'tag-launch', name: 'Launch' },
        { id: 'tag-random', name: 'Random' },
      ],
    }), new Date('2026-10-17T00:00:00.000Z'));

    expect(recommendations).toEqual([{
      id: 'tag-launch',
      name: 'Launch',
      confidence: 0.92,
      reason: 'Tag name appears in the task title',
    }]);
  });

  it('does not suggest tags just because they are common in the same list or project', () => {
    const recommendations = recommendTagsForTask(task, inputs({
      tags: [{ id: 'tag-print', name: '3D Print' }],
      taskTags: [
        assignment('list-1', 'tag-print', { title: 'Print a spool holder' }),
        assignment('list-2', 'tag-print', { title: 'Print a storage box' }),
      ],
      projectAffinities: ['list-1', 'list-2'].map((taskId) => ({
        taskId,
        connectorInstanceId: 'local',
        sourceListId: 'launch',
        projectId: 'project-printing',
        projectName: 'Printing',
        projectColor: '#ffffff',
      })),
    }), new Date('2026-10-17T00:00:00.000Z'));

    expect(recommendations).toEqual([]);
  });

  it('does not suggest a tag solely from source popularity when no list is available', () => {
    const recommendations = recommendTagsForTask({ ...task, sourceListId: null }, inputs({
      tags: [{ id: 'tag-print', name: '3D Print' }],
      taskTags: [
        assignment('source-1', 'tag-print', { title: 'Print a spool holder' }),
        assignment('source-2', 'tag-print', { title: 'Print a storage box' }),
        assignment('source-3', 'other', { title: 'Buy printer filament' }),
      ],
    }));

    expect(recommendations).toEqual([]);
  });

  it('does not treat generic words or a single shared topic as similar titles', () => {
    const recommendations = recommendTagsForTask(
      { ...task, title: 'Buy new printer filament' },
      inputs({
        tags: [{ id: 'tag-print', name: '3D Print' }],
        taskTags: [
          assignment('peer-1', 'tag-print', { title: 'Buy new desk lamp' }),
          assignment('peer-2', 'tag-print', { title: 'Fix printer enclosure' }),
        ],
      }),
    );

    expect(recommendations).toEqual([]);
  });

  it('does not treat a short title contained in an unrelated long title as similar', () => {
    const recommendations = recommendTagsForTask(
      { ...task, title: 'Replace printer filament' },
      inputs({
        tags: [{ id: 'tag-print', name: '3D Print' }],
        taskTags: [assignment('peer', 'tag-print', {
          title: 'Replace printer filament sensor firmware calibration instructions',
        })],
      }),
    );

    expect(recommendations).toEqual([]);
  });

  it('matches a tag explicitly named in the description or source list', () => {
    const recommendations = recommendTagsForTask(
      { ...task, title: 'Prepare checklist', description: 'Plan the release' },
      inputs({
        tags: [
          { id: 'tag-release', name: 'Release' },
          { id: 'tag-launch', name: 'Launch' },
        ],
      }),
    );

    expect(names(recommendations)).toEqual(['Release', 'Launch']);
  });

  it('uses similar task titles when list evidence is sparse', () => {
    const recommendations = recommendTagsForTask(task, inputs({
      tags: [{ id: 'tag-release', name: 'Release' }],
      taskTags: [
        assignment('peer', 'tag-release', {
          title: 'Review launch checklist',
          sourceListId: 'other-list',
        }),
      ],
    }), new Date('2026-10-17T00:00:00.000Z'));

    expect(recommendations[0]).toMatchObject({
      id: 'tag-release',
      reason: 'Used on a similarly named task',
    });
  });

  it('does not recommend unrelated globally frequent tags', () => {
    const recommendations = recommendTagsForTask(task, inputs({
      tags: [{ id: 'tag-popular', name: 'Popular' }],
      taskTags: [
        assignment('global-1', 'tag-popular', {
          connectorInstanceId: 'other',
          sourceListId: 'other',
        }),
        assignment('global-2', 'tag-popular', {
          connectorInstanceId: 'other',
          sourceListId: 'other',
        }),
      ],
    }), new Date('2026-10-17T00:00:00.000Z'));

    expect(recommendations).toEqual([]);
  });

  it('deduplicates same-name tags from different sources', () => {
    const recommendations = recommendTagsForTask(task, inputs({
      tags: [
        { id: 'tag-launch-a', name: 'Launch' },
        { id: 'tag-launch-b', name: 'launch' },
      ],
    }));

    expect(recommendations).toHaveLength(1);
    expect(recommendations[0].name.toLowerCase()).toBe('launch');
  });

  it('skips tasks that already have tags', () => {
    expect(recommendTagsForTask(task, inputs({
      tags: [{ id: 'tag-launch', name: 'Launch' }],
      taskTags: [assignment('target', 'tag-launch')],
    }))).toEqual([]);
  });
});
