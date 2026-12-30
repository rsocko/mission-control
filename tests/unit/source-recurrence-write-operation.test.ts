import { describe, expect, it, vi } from 'vitest';
import {
  executeSourceRecurrenceWrite,
  sourceRecurrenceFenceAllows,
  SourceRecurrenceWriteError,
} from '@/lib/recurrence/source-write-operation';

function store() {
  return {
    reserve: vi.fn().mockResolvedValue(true),
    releaseRejected: vi.fn().mockResolvedValue(true),
    commit: vi.fn().mockResolvedValue(true),
  };
}

describe('source recurrence write operation', () => {
  it('excludes moves and recurrence writes in both directions', () => {
    const synced = { syncStatus: 'synced', status: 'todo', metadata: {} };
    const move = { sourceListMoveWrite: { token: 'move', phase: 'reserved' } };
    const recurrence = { sourceRecurrenceWrite: { token: 'rule', phase: 'reserved' } };
    const pending = 'source_recurrence_pending';
    expect(sourceRecurrenceFenceAllows(synced, { syncStatus: pending, metadata: move },
      { action: 'reserve-move', token: 'move' })).toBe(true);
    expect(sourceRecurrenceFenceAllows(
      { ...synced, syncStatus: pending, metadata: move },
      { syncStatus: pending, metadata: recurrence }, { action: 'reserve', token: 'rule' },
    )).toBe(false);
    expect(sourceRecurrenceFenceAllows(
      { ...synced, syncStatus: pending, metadata: recurrence },
      { syncStatus: pending, metadata: move }, { action: 'reserve-move', token: 'move' },
    )).toBe(false);
    expect(sourceRecurrenceFenceAllows(
      { ...synced, syncStatus: pending, metadata: move },
      { syncStatus: 'synced', metadata: {} }, { action: 'resolve-move', token: 'wrong' },
    )).toBe(false);
    expect(sourceRecurrenceFenceAllows(synced, { sourceId: 'other' })).toBe(false);
    const dispatched = { sourceListMoveWrite: { token: 'move', phase: 'dispatching' } };
    expect(sourceRecurrenceFenceAllows(
      { ...synced, syncStatus: pending, metadata: move },
      { syncStatus: pending, metadata: dispatched }, { action: 'dispatch-move', token: 'move' },
    )).toBe(true);
    expect(sourceRecurrenceFenceAllows(
      { ...synced, syncStatus: pending, metadata: dispatched },
      { syncStatus: pending, metadata: dispatched }, { action: 'dispatch-move', token: 'move' },
    )).toBe(false);
  });

  it('only dispatches a reserved operation once', () => {
    const metadata = (phase: string) => ({ sourceRecurrenceWrite: { token: 'token', phase } });
    const current = { syncStatus: 'source_recurrence_pending', status: 'todo', metadata: metadata('reserved') };
    const patch = { syncStatus: 'source_recurrence_pending', metadata: metadata('dispatching') };
    const fence = { action: 'dispatch', token: 'token' } as const;
    expect(sourceRecurrenceFenceAllows(current, patch, fence)).toBe(true);
    expect(sourceRecurrenceFenceAllows({ ...current, metadata: metadata('dispatching') }, patch, fence)).toBe(false);
    expect(sourceRecurrenceFenceAllows(current, { ...patch, metadata: metadata('reserved') }, fence)).toBe(false);
  });

  it('reserves before dispatch and commits the verified response', async () => {
    const persistence = store();
    const write = vi.fn().mockResolvedValue('verified');
    await expect(executeSourceRecurrenceWrite(persistence, write))
      .resolves.toEqual({ status: 'committed' });
    expect(persistence.reserve.mock.invocationCallOrder[0])
      .toBeLessThan(write.mock.invocationCallOrder[0]);
    expect(persistence.commit).toHaveBeenCalledWith('verified');
  });

  it('does not dispatch when another operation holds the reservation', async () => {
    const persistence = store();
    persistence.reserve.mockResolvedValue(false);
    const write = vi.fn();
    await expect(executeSourceRecurrenceWrite(persistence, write))
      .resolves.toEqual({ status: 'busy' });
    expect(write).not.toHaveBeenCalled();
  });

  it('releases only a definitely rejected operation', async () => {
    const persistence = store();
    const write = vi.fn().mockRejectedValue(
      new SourceRecurrenceWriteError('Source rejected the write', 'not-written'),
    );
    await expect(executeSourceRecurrenceWrite(persistence, write)).resolves.toEqual({
      status: 'rejected',
      message: 'Source rejected the write',
    });
    expect(persistence.releaseRejected).toHaveBeenCalledOnce();
  });

  it.each(['unknown', 'commit-failure'] as const)(
    'retains the reservation on %s and does not retry',
    async (failure) => {
      const persistence = store();
      const write = failure === 'unknown'
        ? vi.fn().mockRejectedValue(new Error('timeout'))
        : vi.fn().mockResolvedValue('verified');
      if (failure === 'commit-failure') persistence.commit.mockRejectedValue(new Error('database'));

      await expect(executeSourceRecurrenceWrite(persistence, write))
        .resolves.toMatchObject({ status: 'unknown' });
      expect(write).toHaveBeenCalledOnce();
      expect(persistence.releaseRejected).not.toHaveBeenCalled();
    },
  );

  it('reports an unknown outcome if releasing a rejected write fails', async () => {
    const persistence = store();
    persistence.releaseRejected.mockRejectedValue(new Error('database'));
    await expect(executeSourceRecurrenceWrite(
      persistence,
      vi.fn().mockRejectedValue(new SourceRecurrenceWriteError('rejected', 'not-written')),
    )).resolves.toMatchObject({ status: 'unknown' });
  });
});
