import { ApiErrors } from '@/lib/api-error';
import { getWorkerPersistenceRepositories } from '@/lib/persistence/worker-runtime';
import { planningFrictionEventTypes } from '@/lib/planning-signals';

async function repository() {
  const { dailyPlanning } = await getWorkerPersistenceRepositories();
  if (!dailyPlanning) throw new Error('Daily planning persistence is unavailable');
  return dailyPlanning.myDay;
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { taskId?: unknown; untilAt?: unknown };
    const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : '';
    if (!taskId) return ApiErrors.badRequest('taskId is required');
    const now = new Date();
    let untilAt: string | null = null;
    if (body.untilAt !== null) {
      if (typeof body.untilAt !== 'string') return ApiErrors.badRequest('untilAt must be an ISO timestamp or null');
      const parsed = new Date(body.untilAt);
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== body.untilAt || parsed <= now) {
        return ApiErrors.badRequest('untilAt must be a future ISO timestamp');
      }
      untilAt = parsed.toISOString();
    }
    const saved = await (await repository()).snoozeAttention({
      taskId,
      now: now.toISOString(),
      untilAt,
      eventTypes: planningFrictionEventTypes(),
    });
    if (!saved) return ApiErrors.notFound('Task');
    return Response.json({ success: true });
  } catch (error) {
    return ApiErrors.internal('Failed to snooze attention suggestion', error);
  }
}

export async function DELETE(request: Request) {
  try {
    const taskId = new URL(request.url).searchParams.get('taskId')?.trim() ?? '';
    if (!taskId) return ApiErrors.badRequest('taskId is required');
    await (await repository()).restoreAttention(taskId);
    return Response.json({ success: true });
  } catch (error) {
    return ApiErrors.internal('Failed to restore attention suggestion', error);
  }
}
