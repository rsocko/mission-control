/**
 * Document Intelligence Connector Tests — Phase 2 (#715)
 *
 * Verifies alert dismissal writeback: MC dismiss → DI API sync,
 * task completion writeback, and error handling when DI is unreachable.
 */
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import type { ConnectorConfig, ConnectorCapabilities } from '@/types';

// Track all fetch calls for assertions
const fetchMock = vi.fn();
beforeAll(() => {
  global.fetch = fetchMock;
});

beforeEach(() => {
  fetchMock.mockReset();
  // Each call gets its own fresh Response to avoid "body already used" errors
  fetchMock.mockImplementation(() =>
    Promise.resolve(new Response(JSON.stringify([]), { status: 200 }))
  );
});

const BASE_CONFIG: ConnectorConfig = {
  id: 'di-test-1',
  type: 'document-intelligence',
  name: 'Test DI',
  enabled: true,
  syncMode: 'poll',
  capabilities: {
    read: true,
    write: true,
    delete: false,
    sync: true,
    subtasks: false,
    lists: true,
    tags: true,
    tagWriteBack: false,
  } as ConnectorCapabilities,
  credentials: { apiKey: 'test-key' },
  settings: {
    baseUrl: 'http://document-intelligence.example:8200',
    paperlessBaseUrl: 'http://paperless.example:8000',
    modules: { actionQueue: true, statements: true, eobMatching: true },
  },
  syncedLists: [],
};

describe('DocumentIntelligenceConnector', () => {
  async function createConnector(config = BASE_CONFIG) {
    const { DocumentIntelligenceConnector } = await import(
      '@/lib/connectors/document-intelligence/index'
    );
    const connector = new DocumentIntelligenceConnector();
    await connector.initialize(config);
    return connector;
  }

  describe('dismissAlert', () => {
    it('calls PATCH on DI API for EOB alerts', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.dismissAlert('eob-42');

      // Find the PATCH call (not the initialization calls)
      const patchCall = fetchMock.mock.calls.find(
        (call: unknown[]) => (call[1] as RequestInit)?.method === 'PATCH'
      );
      expect(patchCall).toBeDefined();
      expect(patchCall![0]).toContain('/api/action-queue/actions/42');
      expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toEqual({ status: 'dismissed' });
    });

    it('calls PATCH on DI API for action alerts', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.dismissAlert('action-99');

      const patchCall = fetchMock.mock.calls.find(
        (call: unknown[]) => (call[1] as RequestInit)?.method === 'PATCH'
      );
      expect(patchCall).toBeDefined();
      expect(patchCall![0]).toContain('/api/action-queue/actions/99');
    });

    it('skips writeback for statement alerts (informational)', async () => {
      const connector = await createConnector();

      await connector.dismissAlert('stmt-5');

      const patchCall = fetchMock.mock.calls.find(
        (call: unknown[]) => (call[1] as RequestInit)?.method === 'PATCH'
      );
      expect(patchCall).toBeUndefined();
    });

    it('throws when DI API returns error', async () => {
      const connector = await createConnector();
      fetchMock.mockResolvedValueOnce(new Response('Server Error', { status: 500 }));

      await expect(connector.dismissAlert('eob-42')).rejects.toThrow('OWL request failed');
    });
  });

  describe('completeTask', () => {
    it('calls PATCH with status "completed"', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.completeTask('act-1');

      const patchCall = fetchMock.mock.calls.find(
        (call: unknown[]) => (call[1] as RequestInit)?.method === 'PATCH'
      );
      expect(patchCall).toBeDefined();
      expect(patchCall![0]).toContain('/api/action-queue/actions/act-1');
      expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toEqual({ status: 'completed' });
    });
  });

  describe('updateTask', () => {
    it('writes back completed status to OWL', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.updateTask('act-1', { status: 'done' });

      const patchCall = fetchMock.mock.calls.find(
        (call: unknown[]) => (call[1] as RequestInit)?.method === 'PATCH'
      );
      expect(patchCall).toBeDefined();
      expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toEqual({ status: 'completed' });
    });

    it('writes back "dismissed" for cancelled status', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.updateTask('act-1', { status: 'cancelled' });

      const patchCall = fetchMock.mock.calls.find(
        (call: unknown[]) => (call[1] as RequestInit)?.method === 'PATCH'
      );
      expect(patchCall).toBeDefined();
      expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toEqual({ status: 'dismissed' });
    });

    it('writes back pending when a task is reopened', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.updateTask('act-1', { status: 'todo' });

      const patchCall = fetchMock.mock.calls.find(
        (call: unknown[]) => (call[1] as RequestInit)?.method === 'PATCH'
      );
      expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toEqual({ status: 'pending' });
    });

    it('writes due-date changes back to OWL', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.updateTask('act-1', { dueDate: '2026-10-31' });

      const patchCall = fetchMock.mock.calls.find(
        (call: unknown[]) => (call[1] as RequestInit)?.method === 'PATCH'
      );
      expect(patchCall).toBeDefined();
      expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toEqual({
        due_date: '2026-10-31',
      });
    });

    it('writes the action title without changing the document title, summary, or notes', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.updateTask('act-1', {
        title: 'Pay the corrected utility invoice',
        description: 'Confirm the adjusted balance, then submit payment.',
      });

      const patchCall = fetchMock.mock.calls.find(
        (call: unknown[]) => (call[1] as RequestInit)?.method === 'PATCH'
      );
      expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toEqual({
        title: 'Pay the corrected utility invoice',
      });
      expect(JSON.parse((patchCall![1] as RequestInit).body as string))
        .not.toHaveProperty('document_title');
      expect(JSON.parse((patchCall![1] as RequestInit).body as string))
        .not.toHaveProperty('summary');
      expect(JSON.parse((patchCall![1] as RequestInit).body as string))
        .not.toHaveProperty('notes');
    });

    it('clears the OWL due date with an explicit null', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.updateTask('act-1', { dueDate: null });

      const patchCall = fetchMock.mock.calls.find(
        (call: unknown[]) => (call[1] as RequestInit)?.method === 'PATCH'
      );
      expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toEqual({
        due_date: null,
      });
    });

    it('combines status and due-date changes in one OWL patch', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.updateTask('act-1', {
        status: 'todo',
        dueDate: '2026-11-01',
      });

      const patchCalls = fetchMock.mock.calls.filter(
        (call: unknown[]) => (call[1] as RequestInit)?.method === 'PATCH'
      );
      expect(patchCalls).toHaveLength(1);
      expect(JSON.parse((patchCalls[0][1] as RequestInit).body as string)).toEqual({
        status: 'pending',
        due_date: '2026-11-01',
      });
    });

    it('maps Mission Control priority to OWL urgency feedback', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.updateTask('act-1', { priority: 'critical' });

      const feedbackCall = fetchMock.mock.calls.find(
        (call: unknown[]) => String(call[0]).endsWith('/api/action-queue/actions/act-1/feedback')
      );
      expect(feedbackCall).toBeDefined();
      expect(JSON.parse((feedbackCall![1] as RequestInit).body as string)).toEqual({
        feedback_type: 'wrong_urgency',
        corrected_urgency: 'critical',
      });
    });

    it('rejects clearing priority because OWL requires urgency', async () => {
      const connector = await createConnector();

      await expect(connector.updateTask('act-1', { priority: 'none' }))
        .rejects.toThrow('OWL requires an urgency value');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects statuses OWL cannot represent', async () => {
      const connector = await createConnector();

      await expect(connector.updateTask('act-1', { status: 'in_progress' }))
        .rejects.toThrow('OWL does not support task status "in_progress"');
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('fetchTasks', () => {
    it('separates superseded actions from ordinary not-ready deletions in both projections', async () => {
      const base = {
        document_id: 42, document_title: 'Document', action_type: 'pay',
        urgency: 'medium', summary: 'Action', created_at: '2026-01-01T00:00:00Z',
      };
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify([
        { ...base, id: 'old', status: 'pending', action_ready: false, superseded_by_action_id: 'new' },
        { ...base, id: 'projected', status: 'dismissed', action_ready: false, superseded_by_action_id: 'new' },
        { ...base, id: 'legacy-ready', status: 'pending', action_ready: true, superseded_by_action_id: 'new' },
        { ...base, id: 'review', status: 'pending', action_ready: false },
      ]), { status: 200 }));
      const connector = await createConnector();
      expect((await Array.fromAsync(connector.fetchTasks(new Date()))).flat()).toEqual([]);
      expect(connector.getDeletedTaskSourceIds()).toEqual(['review']);
      expect(connector.getSupersededTaskSourceIds()).toEqual([
        { sourceId: 'old', supersededBy: 'new' },
        { sourceId: 'projected', supersededBy: 'new' },
        { sourceId: 'legacy-ready', supersededBy: 'new' },
      ]);
    });

    it('retains the OWL supersession error code on rejected writes', async () => {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
        error: { code: 'action_superseded', superseded_by_action_id: 'new' },
      }), { status: 409 }));
      const connector = await createConnector();
      await expect(connector.updateTask('old', { status: 'todo' })).rejects.toMatchObject({
        status: 409,
        code: 'action_superseded',
      });
    });

    it('backfills every OWL type behind the checkpoint and reconciles their lifecycle', async () => {
      const types = ['pay', 'respond', 'sign', 'schedule', 'file', 'archive', 'review',
        'task', 'renew', 'dispute', 'share', 'future_action'];
      const states = [
        ['pending', 'todo'],
        ['acknowledged', 'todo'],
        ['completed', 'done'],
        ['done', 'done'],
        ['dismissed', 'cancelled'],
        ['not_an_action', 'cancelled'],
        ['snoozed', 'todo'],
      ];
      const actions = types.flatMap((actionType) => states.map(([status]) => ({
        id: `${actionType}-${status}`,
        document_id: 10574,
        document_title: 'Auto Insurance Policy',
        title: 'Renew Auto Insurance Policy',
        action_type: actionType,
        action_ready: true,
        urgency: 'high',
        summary: 'Handle policy',
        status,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
        snoozed_until: '2027-01-01T00:00:00Z',
      })));
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(actions), { status: 200 }));
      const connector = await createConnector();

      const tasks = (await Array.fromAsync(
        connector.fetchTasks(new Date('2026-12-21T00:00:00Z')),
      )).flat();

      expect(tasks).toHaveLength(types.length * states.length);
      for (const actionType of types) {
        for (const [owlStatus, status] of states) {
          expect(tasks).toContainEqual(expect.objectContaining({
            sourceId: `${actionType}-${owlStatus}`,
            title: 'Renew Auto Insurance Policy',
            status,
            metadata: expect.objectContaining({ actionType, owlStatus }),
            ...(owlStatus === 'snoozed' ? { snoozedUntil: '2027-01-01T00:00:00Z' } : {}),
          }));
        }
      }
    });

    it('withdraws newly untrusted future types and admits them again when ready', async () => {
      const action = {
        id: 'future-1',
        document_id: 42,
        document_title: 'Future document',
        action_type: 'future_action',
        urgency: 'medium',
        summary: 'Future action',
        status: 'pending',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      };
      const connector = await createConnector();
      for (const ready of [true, false, true]) {
        fetchMock.mockResolvedValueOnce(new Response(JSON.stringify([
          { ...action, action_ready: ready, review_state: ready ? 'ready' : 'needs_review' },
        ]), { status: 200 }));

        const tasks = (await Array.fromAsync(
          connector.fetchTasks(new Date('2026-12-21T00:00:00Z')),
        )).flat();

        expect(tasks.map((task) => task.sourceId)).toEqual(ready ? ['future-1'] : []);
        expect(connector.getDeletedTaskSourceIds()).toEqual(ready ? [] : ['future-1']);
      }
    });

    it('maps DI actions to TaskItems with preview metadata', async () => {
      const actions = [{
        id: 'act-1',
        document_id: 42,
        document_title: 'Invoice #123',
        action_type: 'pay',
        urgency: 'high',
        due_date: '2026-07-30',
        amount: 250,
        correspondent: 'Acme Corp',
        summary: 'Pay invoice',
        status: 'pending',
        created_at: '2026-07-20T12:00:00Z',
        document_url: 'http://paperless.example:8000/documents/42',
      }];

      fetchMock.mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify(actions), { status: 200 }))
      );
      const connector = await createConnector();

      const tasks = (await Array.fromAsync(connector.fetchTasks())).flat();

      expect(tasks).toHaveLength(1);
      expect(tasks[0].metadata.previewUrl).toBe('http://paperless.example:8000/documents/42');
      expect(tasks[0].metadata.previewType).toBe('external');
      expect(tasks[0].metadata.previewLabel).toBe('View in Paperless-ngx');
    });

    it('gates explicit not-ready actions while preserving legacy rows without readiness fields', async () => {
      const baseAction = {
        document_id: 42,
        document_title: 'Invoice #123',
        action_type: 'pay',
        urgency: 'high',
        summary: 'Pay invoice',
        status: 'pending',
        created_at: '2026-07-20T12:00:00Z',
      };
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify([
        { ...baseAction, id: 'ready', action_ready: true, review_state: 'ready' },
        { ...baseAction, id: 'review', action_ready: false, review_state: 'needs_review' },
        { ...baseAction, id: 'legacy' },
      ]), { status: 200 }));
      const connector = await createConnector();

      const tasks = (await Array.fromAsync(connector.fetchTasks())).flat();

      expect(tasks.map((task) => task.sourceId)).toEqual(['ready', 'legacy']);
      expect(connector.getDeletedTaskSourceIds()).toEqual(['review']);
      expect(String(fetchMock.mock.calls[0][0])).toContain('include_not_ready=true');
    });

    it('paginates the flat OWL response by offset and retains terminal records', async () => {
      const firstPage = Array.from({ length: 100 }, (_, index) => ({
        id: `act-${index + 1}`,
        document_id: index + 1,
        document_title: `Invoice ${index + 1}`,
        action_type: 'pay',
        urgency: 'high',
        amount: 250,
        summary: 'Pay invoice',
        status: 'pending',
        created_at: '2026-07-20T12:00:00Z',
        updated_at: '2026-08-20T12:00:00Z',
      }));
      const secondPage = [{
          id: 'act-101',
          document_id: 101,
          document_title: 'Reply',
          action_type: 'respond',
          urgency: 'medium',
          summary: 'Reply to letter',
          status: 'completed',
          created_at: '2026-07-20T12:00:00Z',
          updated_at: '2026-08-21T12:00:00Z',
      }];
      fetchMock
        .mockResolvedValueOnce(new Response(JSON.stringify(firstPage), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(secondPage), { status: 200 }));
      const connector = await createConnector();

      const tasks = (await Array.fromAsync(
        connector.fetchTasks(new Date('2026-08-01T00:00:00Z')),
      )).flat();

      expect(tasks).toHaveLength(101);
      expect(tasks.at(-1)?.status).toBe('done');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[0][0])).toContain('status=all');
      expect(String(fetchMock.mock.calls[0][0])).toContain('offset=0');
      expect(String(fetchMock.mock.calls[1][0])).toContain('offset=100');
    });

    it('reconciles legacy actions without updated_at during incremental pulls', async () => {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify([{
        id: 'act-legacy',
        document_id: 44,
        document_title: 'Legacy bill',
        action_type: 'pay',
        urgency: 'low',
        summary: 'Legacy action completed after creation',
        status: 'completed',
        created_at: '2026-01-01T12:00:00Z',
      }]), { status: 200 }));
      const connector = await createConnector();

      const tasks = (await Array.fromAsync(
        connector.fetchTasks(new Date('2026-08-01T00:00:00Z')),
      )).flat();

      expect(tasks).toHaveLength(1);
      expect(tasks[0]).toMatchObject({
        sourceId: 'act-legacy',
        status: 'done',
      });
    });
  });

  describe('OWL task actions', () => {
    it('sends source-side snooze and classifier feedback payloads', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
      const connector = await createConnector();

      await connector.snoozeAction('act-1', '2026-08-23T13:00:00.000Z');
      await connector.submitActionFeedback('act-1', { feedback_type: 'not_an_action' });
      await connector.submitActionFeedback('act-1', {
        feedback_type: 'wrong_amount',
        corrected_amount: 125.5,
      });

      expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
        expect.stringContaining('/api/action-queue/actions/act-1/snooze'),
        expect.stringContaining('/api/action-queue/actions/act-1/feedback'),
        expect.stringContaining('/api/action-queue/actions/act-1/feedback'),
      ]);
      expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)).toEqual({
        until: '2026-08-23T13:00:00.000Z',
      });
      expect(JSON.parse((fetchMock.mock.calls[2][1] as RequestInit).body as string)).toEqual({
        feedback_type: 'wrong_amount',
        corrected_amount: 125.5,
      });
    });

    it('executes only same-action source mutations declared by OWL', async () => {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
        id: 'act-1',
        document_id: 42,
        document_title: 'Invoice',
        action_type: 'file',
        urgency: 'low',
        summary: 'File invoice',
        status: 'completed',
        action_ready: true,
        review_state: 'ready',
        created_at: '2026-08-20T12:00:00Z',
      }), { status: 200 }));
      const connector = await createConnector();

      const task = await connector.executeSourceAction('act-1', {
        id: 'file_document',
        label: 'File in Paperless',
        method: 'POST',
        url: '/api/action-queue/actions/act-1/file',
        revision: 'rev-2',
        idempotency_key: 'file-act-1-rev-2',
      });

      expect(task?.status).toBe('done');
      expect(String(fetchMock.mock.calls[0][0])).toContain('/api/action-queue/actions/act-1/file');
      expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST');
      expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)).toEqual({
        revision: 'rev-2',
        idempotency_key: 'file-act-1-rev-2',
      });
      await expect(connector.executeSourceAction('act-1', {
        id: 'bad',
        label: 'Bad',
        method: 'POST',
        url: 'https://attacker.example/api/action-queue/actions/act-1/file',
      })).rejects.toThrow('invalid action URL');
      await expect(connector.executeSourceAction('act-1', {
        id: 'check_payment',
        label: 'Check for payment',
        method: 'POST',
        url: '/api/action-queue/actions/act-1/confirm-payment-and-complete',
      })).rejects.toThrow('invalid action URL');
    });

    it('merges the atomic confirmation envelope payment check into the refreshed task', async () => {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
        action: {
          id: 'act-1',
          document_id: 42,
          document_title: 'Synthetic bill',
          action_type: 'pay',
          urgency: 'high',
          summary: 'Payment confirmed',
          status: 'completed',
          action_ready: true,
          review_state: 'ready',
          created_at: '2026-10-15T12:00:00Z',
          updated_at: '2026-10-17T18:30:00Z',
          source_actions: [],
        },
        payment_check: {
          state: 'confirmed',
          confirmed_at: '2026-10-17T18:30:00Z',
          candidates: [],
        },
      }), { status: 200 }));
      const connector = await createConnector();

      const task = await connector.executeSourceAction('act-1', {
        id: 'confirm_payment_and_complete',
        label: 'Confirm payment',
        method: 'POST',
        url: '/api/action-queue/actions/act-1/confirm-payment-and-complete',
        revision: 'rev-7',
        idempotency_key: 'confirm-act-1-rev-7',
      });

      expect(task).toMatchObject({
        status: 'done',
        metadata: {
          paymentCheck: {
            state: 'confirmed',
            confirmedAt: '2026-10-17T18:30:00Z',
          },
        },
      });
    });
  });

  describe('fetchTriageItems', () => {
    it('backfills old pending types but excludes untrusted and terminal records', async () => {
      const types = ['task', 'renew', 'dispute', 'share', 'future_action'];
      const actions = types.flatMap((actionType) => [
        { id: `${actionType}-ready`, action_ready: true, status: 'pending' },
        { id: `${actionType}-review`, action_ready: false, status: 'pending' },
        { id: `${actionType}-completed`, action_ready: true, status: 'completed' },
      ].map((state) => ({
        ...state,
        document_id: 10574,
        document_title: 'Auto Insurance Policy',
        action_type: actionType,
        urgency: 'high',
        summary: 'Handle policy',
        created_at: '2026-01-01T00:00:00Z',
      })));
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(actions), { status: 200 }));
      const connector = await createConnector();

      const items = await connector.fetchTriageItems(new Date('2026-12-21T00:00:00Z'));

      expect(items.map((item) => item.sourceId)).toEqual(types.map((type) => `${type}-ready`));
      expect(items.map((item) => item.rawMetadata.actionType)).toEqual(types);
    });

    it('paginates the complete pending action queue', async () => {
      const makeAction = (index: number) => ({
        id: `triage-${index}`,
        document_id: index,
        document_title: `Document ${index}`,
        action_type: 'review',
        urgency: 'medium',
        summary: `Review document ${index}`,
        status: 'pending',
        created_at: '2026-08-20T12:00:00Z',
        updated_at: '2026-08-20T12:00:00Z',
      });
      fetchMock
        .mockResolvedValueOnce(new Response(
          JSON.stringify(Array.from({ length: 100 }, (_, index) => makeAction(index))),
          { status: 200 },
        ))
        .mockResolvedValueOnce(new Response(JSON.stringify([makeAction(100)]), { status: 200 }));
      const connector = await createConnector();

      const items = await connector.fetchTriageItems();

      expect(items).toHaveLength(101);
      expect(String(fetchMock.mock.calls[0][0])).toContain('status=pending');
      expect(String(fetchMock.mock.calls[1][0])).toContain('offset=100');
    });
  });

  describe('fetchNotifications', () => {
    it('backfills active review candidates during incremental syncs with canonical OWL links', async () => {
      fetchMock
        .mockResolvedValueOnce(new Response(JSON.stringify([{
          id: 'review-1',
          document_id: 42,
          document_title: 'Uncertain invoice',
          action_type: 'future_action',
          urgency: 'medium',
          summary: 'Confirm whether this is payable',
          status: 'pending',
          action_ready: false,
          review_state: 'needs_review',
          action_url: '#/actions/review-1',
          needs_review_url: 'https://owl.example/needs-review/review-1',
          created_at: '2026-08-20T12:00:00Z',
        }]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));
      const connector = await createConnector();

      const notifications = await connector.fetchNotifications(
        new Date('2026-09-01T00:00:00Z'),
      );

      expect(String(fetchMock.mock.calls[0][0])).toContain('include_not_ready=true');
      expect(notifications).toContainEqual(expect.objectContaining({
        templateKey: 'owl_needs_review',
        actionUrl: 'http://document-intelligence.example:8200/#/actions/review-1',
      }));
    });

    it('returns a complete active review snapshot for lifecycle reconciliation', async () => {
      const baseAction = {
        document_id: 42,
        document_title: 'Uncertain invoice',
        action_type: 'pay',
        urgency: 'medium',
        summary: 'Confirm whether this is payable',
        status: 'pending',
        action_ready: false,
        created_at: '2026-08-20T12:00:00Z',
      };
      fetchMock
        .mockResolvedValueOnce(new Response(JSON.stringify([
          { ...baseAction, id: 'active-review', review_state: 'needs_review' },
          { ...baseAction, id: 'resolved-review', review_state: 'resolved_no_action' },
          { ...baseAction, id: 'superseded-review', review_state: 'needs_review', superseded_by_action_id: 'active-review' },
        ]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));
      const connector = await createConnector();

      await expect(connector.getActiveAlertSourceIds()).resolves.toEqual([
        'docintel-review-active-review',
      ]);
    });

    it('maps missing statements to notifications with preview metadata', async () => {
      const statements = [{
        id: 1,
        correspondent: 'First National Bank',
        correspondent_id: 7,
        expected_period: '2026-06',
        frequency: 'monthly',
        last_received_date: '2026-05-15',
        days_overdue: 20,
      }];

      // First call returns statements, second returns empty EOBs
      fetchMock
        .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(statements), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));

      const connector = await createConnector();
      const notifications = await connector.fetchNotifications();

      expect(notifications.length).toBeGreaterThanOrEqual(1);
      const stmtNotification = notifications.find(a => a.id.includes('stmt'));
      expect(stmtNotification).toBeDefined();
      expect(stmtNotification!.metadata.previewUrl).toContain('paperless.example');
      expect(stmtNotification!.metadata.previewType).toBe('external');
      expect(stmtNotification!.metadata.previewLabel).toBe('View in Paperless-ngx');
    });

    it('maps unmatched EOBs to notifications with preview metadata', async () => {
      const eobs = [{
        id: 1,
        provider: 'Dr. Smith',
        amount: 350,
        date_of_service: '2026-06-15',
        patient_responsibility: 125,
        document_url: 'http://paperless.example:8000/documents/99',
        created_at: '2026-07-01T10:00:00Z',
      }];

      // First call returns empty statements, second returns EOBs
      fetchMock
        .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(eobs), { status: 200 }));

      const connector = await createConnector();
      const notifications = await connector.fetchNotifications();

      expect(notifications.length).toBeGreaterThanOrEqual(1);
      const eobNotification = notifications.find(a => a.id.includes('eob'));
      expect(eobNotification).toBeDefined();
      expect(eobNotification!.metadata.previewUrl).toBe('http://paperless.example:8000/documents/99');
      expect(eobNotification!.metadata.previewType).toBe('external');
      expect(eobNotification!.metadata.previewLabel).toBe('View in Paperless-ngx');
    });
  });

  describe('testConnection', () => {
    it('succeeds when DI API is reachable', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify([]), { status: 200 })));
      const connector = await createConnector();
      const result = await connector.testConnection();
      expect(result.success).toBe(true);
    });

    it('fails when DI API is unreachable', async () => {
      // Use single-module config to avoid unhandled parallel rejections
      const singleModuleConfig = {
        ...BASE_CONFIG,
        settings: {
          ...BASE_CONFIG.settings,
          modules: { actionQueue: true, statements: false, eobMatching: false },
        },
      };
      fetchMock.mockImplementation(() => Promise.reject(new Error('ECONNREFUSED')));
      const connector = await createConnector(singleModuleConfig);
      const result = await connector.testConnection();
      expect(result.success).toBe(false);
      expect(result.message).toContain('Connection failed');
    });
  });
});
