import { generateText, Output } from 'ai';
import { z } from 'zod';
import { getLocalToday } from '@/lib/utils/date';
import {
  getAsyncAIModel,
  getAsyncAIRouteOutcome,
} from '../provider-runtime';
import type { AIRouteOutcome } from '../types';
import { getEnergyTagsForTasks } from './energy-tag-queries';
import { getAIWorkflowPersistence } from '../workflow-persistence';
import { getResolvedPriorityEntities } from '@/lib/priority-entities';
import {
  computeBatchSmartScores,
  createScoreInput,
  type ScoreInputTask,
  type ScoredTask,
  type SourceRanking,
} from '@/lib/smart-score';
import { getTaskCorePersistence } from '@/lib/tasks/core/runtime';
import type { TaskPriority } from '@/types';

function taskPriority(value: string): TaskPriority {
  if (value === 'critical' || value === 'high' || value === 'medium' || value === 'low') {
    return value;
  }
  return 'none';
}

function deadlineDescription(dueDate: string | null, today: string): string {
  if (!dueDate) return 'none';
  if (dueDate < today) return `overdue (${dueDate})`;
  if (dueDate === today) return 'due today';
  return `due ${dueDate}`;
}

function groupByTaskId<T extends { taskId: string }>(items: readonly T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const group = grouped.get(item.taskId) ?? [];
    group.push(item);
    grouped.set(item.taskId, group);
  }
  return grouped;
}

function escapeMarkdownText(value: string): string {
  return value.replace(/([\\`*_[\]{}()#+.!>|~-])/g, '\\$1').replace(/[\r\n]+/g, ' ');
}

function taskMarkdownLink(task: Pick<ScoreInputTask, 'id' | 'title'>): string {
  return `[${escapeMarkdownText(task.title)}](/tasks/${encodeURIComponent(task.id)})`;
}

const recommendationDetails = {
  strongestSignals: z.string().trim().min(1),
  action: z.string().trim().min(1),
};

const whatsNextOutputSchema = z.object({
  recommendations: z.array(z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('task'),
      taskId: z.string().min(1),
      ...recommendationDetails,
    }),
    z.object({
      kind: z.literal('notifications'),
      ...recommendationDetails,
    }),
    z.object({
      kind: z.literal('advice'),
      title: z.string().trim().min(1),
      ...recommendationDetails,
    }),
  ])).min(1).max(3),
});

export function formatWhatsNextRecommendation(
  output: unknown,
  tasks: readonly Pick<ScoreInputTask, 'id' | 'title'>[],
): string {
  const { recommendations } = whatsNextOutputSchema.parse(output);
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  return recommendations.map((recommendation, index) => {
    let title: string;
    if (recommendation.kind === 'task') {
      const task = tasksById.get(recommendation.taskId);
      if (!task) throw new Error('AI recommended a task outside the supplied candidates');
      title = taskMarkdownLink(task);
    } else if (recommendation.kind === 'notifications') {
      title = '[Review unread notifications](/notifications)';
    } else {
      title = escapeMarkdownText(recommendation.title);
    }
    return `${index + 1}. **${title}**\n`
      + `   - **Strongest signals:** ${escapeMarkdownText(recommendation.strongestSignals)}\n`
      + `   - **Action:** ${escapeMarkdownText(recommendation.action)}`;
  }).join('\n');
}

export function describeWhatsNextTask(
  task: ScoreInputTask,
  score: ScoredTask,
  today: string,
  energy: string | undefined,
): string {
  const breakdown = score.score;
  return [
    `- ${taskMarkdownLink(task)} | task ID: ${task.id}`,
    `importance: ${task.priority}`,
    `deadline: ${deadlineDescription(task.dueDate ?? null, today)} (${breakdown.urgency}/20)`,
    `Horizon: ${task.planningHorizon ?? 'not set'} (${breakdown.planningHorizon}/20)`,
    `momentum: ${breakdown.momentum}/10`,
    `effort: ${task.effort ?? 'not set'}`,
    `score confidence: ${breakdown.audit.confidence.level} (${breakdown.audit.confidence.percentage}%)`,
    `Smart Score: ${breakdown.total}`,
    energy ? `energy: ${energy}` : null,
    `source: ${task.connectorType}`,
  ].filter(Boolean).join(' | ');
}

export function excludeWhatsNextTasks<T extends { id: string }>(
  tasks: readonly T[],
  excludedTaskIds: readonly string[],
): T[] {
  const excluded = new Set(excludedTaskIds);
  return tasks.filter((task) => !excluded.has(task.id));
}

export async function whatsNext(context?: {
  timeAvailable?: number;
  energy?: 'high' | 'medium' | 'low';
  focus?: string;
  excludedTaskIds?: readonly string[];
}): Promise<{ recommendation: string; routing: AIRouteOutcome }> {
  const today = getLocalToday();
  const persistence = await getAIWorkflowPersistence();
  const taskCore = await getTaskCorePersistence();
  const [snapshot, entities] = await Promise.all([
    taskCore.organization.readSmartScoreInputs({ statuses: ['todo', 'in_progress'] }),
    getResolvedPriorityEntities(),
  ]);
  const unreadNotifications = await persistence.recommendations
    .listWhatsNextNotifications(new Date().toISOString(), 5);
  const tagsByTaskId = groupByTaskId(snapshot.taskTags);
  const projectsByTaskId = groupByTaskId(snapshot.taskProjects);
  const durationByTaskId = new Map(
    snapshot.estimatedDurations.map((entry) => [entry.taskId, entry.estimatedDuration]),
  );
  const momentumByTaskId = new Map(
    snapshot.momentumSignals.map((entry) => [entry.taskId, entry]),
  );
  const candidates = excludeWhatsNextTasks(snapshot.tasks, context?.excludedTaskIds ?? [])
    .map((task): ScoreInputTask => ({
      ...task,
      priority: taskPriority(task.priority),
      estimatedDuration: durationByTaskId.get(task.id) ?? null,
    }));
  const taskById = new Map(candidates.map((task) => [task.id, task]));
  const scoredTasks = computeBatchSmartScores(
    candidates.map((task) => createScoreInput(
      task,
      (tagsByTaskId.get(task.id) ?? []).map((tag) => ({ id: tag.tagId, name: tag.tagName })),
      (projectsByTaskId.get(task.id) ?? []).map((project) => ({
        id: project.projectId,
        name: project.projectName,
      })),
      {
        currentDate: today,
        ...momentumByTaskId.get(task.id),
      },
    )),
    entities,
    snapshot.sourceRankings as SourceRanking[],
  );
  const topScoredTasks = scoredTasks.slice(0, 20);
  const openTasks = topScoredTasks.flatMap((score) => {
    const task = taskById.get(score.taskId);
    return task ? [task] : [];
  });
  const scoreByTaskId = new Map(topScoredTasks.map((score) => [score.taskId, score]));
  const overdue = openTasks.filter(task => task.dueDate && task.dueDate < today);
  const critical = openTasks.filter(task => (
    task.priority === 'critical' || task.priority === 'high'
  ));
  const energyMap = await getEnergyTagsForTasks(openTasks.map(task => task.id));
  const route = await getAsyncAIModel('whats-next', {
    sources: [
      ...openTasks.map(task => task.connectorType),
      ...unreadNotifications.map(notification => notification.connectorType),
    ],
  });
  const suppliedTasks = openTasks.slice(0, 10);
  const taskContext = `
Available time: ${context?.timeAvailable || 'flexible'} minutes
Energy level: ${context?.energy || 'medium'}
Focus area: ${context?.focus || 'any'}
Today: ${today}

Overdue (${overdue.length}): ${overdue.slice(0, 3).map(task => `"${task.title}" (due ${task.dueDate})`).join(', ')}
Critical (${critical.length}): ${critical.slice(0, 3).map(task => `"${task.title}"`).join(', ')}
Open tasks: ${candidates.length} total
Unread notifications: ${unreadNotifications.length}
Notifications action: [Review unread notifications](/notifications)

Top tasks by Smart Score:
${suppliedTasks.map((task) => describeWhatsNextTask(
    task,
    scoreByTaskId.get(task.id)!,
    today,
    energyMap.get(task.id),
  )).join('\n')}
`;
  const result = await generateText({
    model: route.model,
    output: Output.object({ schema: whatsNextOutputSchema }),
    system: 'You are a "what\'s next" advisor. Given the user\'s context (time, energy, focus), recommend 1-3 specific next actions. Treat importance, deadline pressure, planning Horizon, effort, and Smart Score as distinct signals: Horizon expresses intent and must never be presented as a deadline. Match task energy demands to the user\'s current energy level. For each recommendation, briefly name the strongest signals that earned its place. Be direct and actionable. Return the requested structured output. For supplied tasks use kind "task" and copy the exact task ID, never a title or URL. Use kind "notifications" for notification review, or kind "advice" only for non-task actions. All explanation fields must be plain text, not Markdown or links. The application supplies task titles and links.',
    messages: [{ role: 'user', content: taskContext }],
  });

  return {
    recommendation: formatWhatsNextRecommendation(result.output, suppliedTasks),
    routing: getAsyncAIRouteOutcome(route, result.response),
  };
}
