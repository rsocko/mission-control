import type {
  TaskQuickSortSuggestionInputs,
  TaskQuickSortSuggestionTask,
} from '@/lib/tasks/core/contracts';
import { tokenize as tokenizeWords } from '@/lib/word-insights/extract';

export interface TagRecommendation {
  id: string;
  name: string;
  confidence: number;
  reason: string;
}

interface RecommendationSignal {
  confidence: number;
  reason: string;
}

const MIN_CONTEXTUAL_CONFIDENCE = 0.45;
const MAX_RECOMMENDATIONS = 3;
const GENERIC_TASK_WORDS = new Set([
  'add', 'buy', 'check', 'create', 'fix', 'make', 'new', 'review', 'set', 'update',
]);

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function tokenize(value: string): Set<string> {
  return new Set(
    tokenizeWords(value).filter((token) => !GENERIC_TASK_WORDS.has(token)),
  );
}

function textContainsPhrase(text: string, phrase: string): boolean {
  const normalizedText = ` ${normalize(text)} `;
  const normalizedPhrase = normalize(phrase);
  return Boolean(normalizedPhrase) && normalizedText.includes(` ${normalizedPhrase} `);
}

function titleSimilarity(left: string, right: string): number {
  const leftTokens = tokenize(left);
  const rightTokens = tokenize(right);
  if (leftTokens.size < 2 || rightTokens.size < 2) return 0;
  const overlap = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  if (overlap < 2) return 0;
  return overlap / Math.max(leftTokens.size, rightTokens.size);
}

function recencyBoost(updatedAt: string, now: Date): number {
  const ageMs = now.getTime() - new Date(updatedAt).getTime();
  if (!Number.isFinite(ageMs) || ageMs < 0) return 0;
  const ageDays = ageMs / 86_400_000;
  if (ageDays <= 14) return 0.05;
  if (ageDays <= 45) return 0.03;
  if (ageDays <= 120) return 0.01;
  return 0;
}

function bestSignal(signals: RecommendationSignal[]): RecommendationSignal | null {
  return signals.sort((left, right) => right.confidence - left.confidence)[0] ?? null;
}

export function recommendTagsForTask(
  task: TaskQuickSortSuggestionTask,
  inputs: Pick<TaskQuickSortSuggestionInputs, 'tags' | 'taskTags' | 'projectAffinities'>,
  now = new Date(),
): TagRecommendation[] {
  const existingTaskTagIds = new Set(
    inputs.taskTags
      .filter((row) => row.taskId === task.id)
      .map((row) => row.tagId),
  );
  if (existingTaskTagIds.size > 0) return [];

  const peerAssignments = inputs.taskTags.filter((row) => (
    row.taskId !== task.id
    && row.connectorInstanceId === task.connectorInstanceId
  ));
  const seenTagNames = new Set<string>();
  return inputs.tags
    .filter((tag) => !existingTaskTagIds.has(tag.id))
    .map((tag): TagRecommendation | null => {
      const signals: RecommendationSignal[] = [];
      if (textContainsPhrase(task.title, tag.name)) {
        signals.push({ confidence: 0.92, reason: 'Tag name appears in the task title' });
      } else if (task.description && textContainsPhrase(task.description, tag.name)) {
        signals.push({ confidence: 0.82, reason: 'Tag name appears in the task description' });
      } else if (task.sourceListName && textContainsPhrase(task.sourceListName, tag.name)) {
        signals.push({ confidence: 0.78, reason: 'Tag matches the source list' });
      }

      const tagAssignments = peerAssignments.filter((row) => row.tagId === tag.id);
      const similarAssignments = tagAssignments
        .map((row) => ({ row, similarity: titleSimilarity(task.title, row.title) }))
        .filter(({ similarity }) => similarity >= 0.5)
        .sort((left, right) => right.similarity - left.similarity);
      if (similarAssignments.length > 0) {
        const { row, similarity } = similarAssignments[0];
        signals.push({
          confidence: Math.min(0.78, 0.5 + similarity * 0.25 + recencyBoost(row.updatedAt, now)),
          reason: 'Used on a similarly named task',
        });
      }

      const signal = bestSignal(signals);
      if (!signal || signal.confidence < MIN_CONTEXTUAL_CONFIDENCE) return null;
      return {
        id: tag.id,
        name: tag.name,
        confidence: Number(signal.confidence.toFixed(2)),
        reason: signal.reason,
      };
    })
    .filter((recommendation): recommendation is TagRecommendation => Boolean(recommendation))
    .sort((left, right) => (
      right.confidence - left.confidence
      || left.name.localeCompare(right.name)
    ))
    .filter((recommendation) => {
      const name = normalize(recommendation.name);
      if (seenTagNames.has(name)) return false;
      seenTagNames.add(name);
      return true;
    })
    .slice(0, MAX_RECOMMENDATIONS);
}
