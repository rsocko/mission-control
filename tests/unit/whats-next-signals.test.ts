import { describe, expect, it } from 'vitest';
import {
  describeWhatsNextTask,
  excludeWhatsNextTasks,
  formatWhatsNextRecommendation,
} from '@/lib/ai/features/whats-next';
import type { ScoreInputTask, ScoredTask } from '@/lib/smart-score';

const TASK: ScoreInputTask = {
  id: 'task-1',
  title: 'Prepare launch',
  status: 'todo',
  priority: 'high',
  dueDate: null,
  planningHorizon: 'next',
  effort: 2,
  connectorType: 'local',
  connectorInstanceId: 'local',
  sourceListName: 'Product',
  createdAt: '2026-09-01T12:00:00.000Z',
  updatedAt: '2026-09-16T12:00:00.000Z',
};

const SCORE: ScoredTask = {
  taskId: TASK.id,
  score: {
    priority: 19,
    organizationalContext: 0,
    urgency: 0,
    planningHorizon: 20,
    momentum: 6,
    sourceTrust: 3,
    snoozePenalty: 0,
    total: 48,
    audit: {
      confidence: { level: 'medium', percentage: 70 },
      evidence: [],
      missingSignals: [],
      sessionFit: {
        estimatedDuration: null,
        effort: 2,
        status: 'todo',
        note: 'Duration and effort inform contextual planning, not Smart Score.',
      },
    },
  },
  matchedEntities: [],
};

describe('what is next signal explanations', () => {
  it('describes deadline pressure and Horizon as separate signals', () => {
    expect(describeWhatsNextTask(TASK, SCORE, '2026-09-17', 'high')).toBe(
      '- [Prepare launch](/tasks/task-1) | task ID: task-1 | importance: high | deadline: none (0/20) | '
      + 'Horizon: next (20/20) | momentum: 6/10 | effort: 2 | '
      + 'score confidence: medium (70%) | Smart Score: 48 | energy: high | source: local',
    );
  });

  describe('what is next recommendation task identity', () => {
    const details = {
      strongestSignals: 'High importance and next Horizon',
      action: 'Start with the launch checklist',
    };

    it('builds all three task titles and links from candidate identities, including duplicate titles', () => {
      const tasks = [
        TASK,
        { ...TASK, id: 'task/2', title: String.raw`Review [Q4]\plan` },
        { ...TASK, id: 'task-3' },
      ];
      const recommendation = formatWhatsNextRecommendation({
        recommendations: tasks.map((task) => ({ kind: 'task', taskId: task.id, ...details })),
      }, tasks);

      expect(recommendation).toContain('1. **[Prepare launch](/tasks/task-1)**');
      expect(recommendation).toContain(String.raw`2. **[Review \[Q4\]\\plan](/tasks/task%2F2)**`);
      expect(recommendation).toContain('3. **[Prepare launch](/tasks/task-3)**');
      expect(recommendation).toContain('   - **Strongest signals:** High importance and next Horizon');
      expect(recommendation).toContain('   - **Action:** Start with the launch checklist');
    });

    it('rejects unknown task IDs instead of guessing a task from a title or placeholder URL', () => {
      for (const taskId of ['missing-task', TASK.title, 'https://your.link/to/task']) {
        expect(() => formatWhatsNextRecommendation({
          recommendations: [{ kind: 'task', taskId, ...details }],
        }, [TASK])).toThrow('AI recommended a task outside the supplied candidates');
      }
    });

    it('keeps model-authored Markdown links inert in explanations and non-task advice', () => {
      const placeholder = '[Prepare launch](https://your.link/to/task)';
      const recommendation = formatWhatsNextRecommendation({
        recommendations: [
          { kind: 'task', taskId: TASK.id, ...details, action: placeholder },
          { kind: 'advice', title: placeholder, ...details },
        ],
      }, [TASK]);

      expect(recommendation).toContain('[Prepare launch](/tasks/task-1)');
      expect(recommendation).toContain(String.raw`\[Prepare launch\]\(https://your\.link/to/task\)`);
      expect(recommendation).not.toContain('](https://your.link/to/task)');
    });

    it('supports notification review and non-task advice when there are no task candidates', () => {
      expect(formatWhatsNextRecommendation({
        recommendations: [
          { kind: 'notifications', ...details },
          { kind: 'advice', title: 'Take a break', ...details },
        ],
      }, [])).toContain('1. **[Review unread notifications](/notifications)**');
    });

    it('rejects unstructured or empty model responses rather than returning broken recommendations', () => {
      for (const output of ['[Prepare launch](https://your.link/to/task)', { recommendations: [] }]) {
        expect(() => formatWhatsNextRecommendation(output, [TASK])).toThrow();
      }
    });
  });

  it('escapes task titles before placing them in Markdown links', () => {
    expect(describeWhatsNextTask(
      { ...TASK, id: 'task/2', title: String.raw`Review [Q4]\plan` },
      { ...SCORE, taskId: 'task/2' },
      '2026-09-17',
      undefined,
    )).toContain(String.raw`[Review \[Q4\]\\plan](/tasks/task%2F2)`);
  });

  it('omits tasks hidden from today from AI next-task candidates', () => {
    expect(excludeWhatsNextTasks(
      [TASK, { ...TASK, id: 'task-2', title: 'Second task' }],
      ['task-1'],
    ).map((task) => task.id)).toEqual(['task-2']);
  });
});
