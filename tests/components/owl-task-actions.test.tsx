import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwlTaskActions } from '@/components/task-detail/OwlTaskActions';
import { getTaskStatusOptions } from '@/components/task-detail/TaskPropertiesSection';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('OWL task lifecycle controls', () => {
  it('displays a future type and saves other corrections without reclassifying it', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      task: {
        status: 'todo',
        metadata: { actionType: 'future_action', urgency: 'low' },
        updatedAt: '2026-12-21T12:00:00Z',
        syncStatus: 'synced',
      },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <OwlTaskActions
        taskId="future-1"
        metadata={{ actionType: 'future_action', urgency: 'high' }}
        onTaskUpdate={vi.fn()}
      />,
    );

    expect(screen.getByRole('combobox', { name: 'OWL action type' })).toHaveTextContent('future_action');
    expect(screen.getByRole('button', { name: 'Save source corrections' })).toBeDisabled();
    fireEvent.click(screen.getByRole('combobox', { name: 'OWL urgency' }));
    fireEvent.click(screen.getByRole('option', { name: 'P3 · Low' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save source corrections' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith('/api/tasks/future-1/owl', expect.objectContaining({
      body: JSON.stringify({ action: 'correct', field: 'urgency', value: 'low' }),
    }));
  });

  it('exposes only OWL-supported statuses with source-specific labels', () => {
    expect(getTaskStatusOptions(
      'document-intelligence',
      ['todo', 'done', 'cancelled'],
    ).map(({ value, label }) => ({ value, label }))).toEqual([
      { value: 'todo', label: 'To Do' },
      { value: 'done', label: 'Done' },
      { value: 'cancelled', label: "Won't do" },
    ]);
  });

  it('sends no-action classifier feedback and announces success', async () => {
    const onTaskUpdate = vi.fn();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      task: {
        status: 'cancelled',
        statusReason: 'not_planned',
        snoozedUntil: null,
        priority: 'high',
        metadata: { owlStatus: 'not_an_action' },
        updatedAt: '2026-08-22T13:00:00.000Z',
        syncStatus: 'synced',
      },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <OwlTaskActions
        taskId="task-1"
        metadata={{ actionType: 'pay', urgency: 'high', amount: 50 }}
        onTaskUpdate={onTaskUpdate}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'No action needed' }));

    expect(await screen.findByText('Marked as no action needed in OWL.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/tasks/task-1/owl', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ action: 'not_an_action' }),
    }));
    expect(onTaskUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }));
  });

  it('surfaces remote correction failures without reporting success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      error: 'Paperless mutation failed',
    }), { status: 502 })));
    render(
      <OwlTaskActions
        taskId="task-1"
        metadata={{ actionType: 'pay', urgency: 'high', amount: 50 }}
        onTaskUpdate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('combobox', { name: 'OWL urgency' }));
    fireEvent.click(screen.getByRole('option', { name: 'P3 · Low' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save source corrections' }));

    await waitFor(() => {
      expect(screen.getByText('Paperless mutation failed')).toBeInTheDocument();
    });
    expect(screen.queryByText('1 source correction saved in OWL.')).not.toBeInTheDocument();
  });

  it('saves changed OWL fields as one correction batch', async () => {
    const onTaskUpdate = vi.fn();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      task: {
        status: 'todo',
        statusReason: null,
        snoozedUntil: null,
        priority: 'high',
        metadata: { actionType: 'sign', urgency: 'critical', amount: 75 },
        updatedAt: '2026-08-24T13:00:00.000Z',
        syncStatus: 'synced',
      },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <OwlTaskActions
        taskId="task-1"
        metadata={{ actionType: 'pay', urgency: 'high', amount: 50 }}
        onTaskUpdate={onTaskUpdate}
      />,
    );

    fireEvent.click(screen.getByRole('combobox', { name: 'OWL action type' }));
    fireEvent.click(screen.getByRole('option', { name: 'Sign' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'OWL urgency' }));
    fireEvent.click(screen.getByRole('option', { name: 'P0 · Critical' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '75' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save source corrections' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/tasks/task-1/owl', expect.objectContaining({
      body: JSON.stringify({ action: 'correct', field: 'action_type', value: 'sign' }),
    }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/tasks/task-1/owl', expect.objectContaining({
      body: JSON.stringify({ action: 'correct', field: 'urgency', value: 'critical' }),
    }));
    expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/tasks/task-1/owl', expect.objectContaining({
      body: JSON.stringify({ action: 'correct', field: 'amount', value: 75 }),
    }));
    expect(onTaskUpdate).toHaveBeenCalledOnce();
    expect(await screen.findByText('3 source corrections saved in OWL.')).toBeInTheDocument();
  });

  it('renders source-only controls without duplicating Mission Control completion', async () => {
    const onTaskUpdate = vi.fn();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      task: {
        status: 'done',
        statusReason: 'completed',
        snoozedUntil: null,
        priority: 'low',
        metadata: { owlStatus: 'completed' },
        updatedAt: '2026-08-24T13:00:00.000Z',
        syncStatus: 'synced',
      },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <OwlTaskActions
        taskId="task-1"
        metadata={{
          actionType: 'file',
          primaryActionLabel: 'Open filing instructions',
          primaryActionUrl: 'https://owl.example/instructions',
          reviewUrl: 'https://owl.example/needs-review/task-1',
          sourceActions: [{
            id: 'file_document',
            label: 'File in Paperless',
            method: 'POST',
            url: '/api/action-queue/actions/task-1/file',
          }],
        }}
        onTaskUpdate={onTaskUpdate}
      />,
    );

    expect(screen.getByRole('link', { name: 'Open filing instructions' })).toHaveAttribute(
      'href',
      'https://owl.example/instructions',
    );
    expect(screen.getByRole('link', { name: 'Review/correct in OWL' })).toHaveAttribute(
      'href',
      'https://owl.example/needs-review/task-1',
    );
    expect(screen.getByText(/Done becomes completed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark done in OWL' })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'File in Paperless' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/tasks/task-1/owl',
      expect.objectContaining({
        body: JSON.stringify({
          action: 'source_action',
          sourceActionId: 'file_document',
        }),
      }),
    ));
  });

  it('shows posted payment evidence and confirms only through the atomic OWL action', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      task: {
        status: 'done',
        statusReason: 'completed',
        snoozedUntil: null,
        priority: 'high',
        metadata: {
          actionType: 'pay',
          paymentCheck: { state: 'confirmed', candidates: [] },
          owlStatus: 'completed',
        },
        updatedAt: '2026-10-17T18:30:00.000Z',
        syncStatus: 'synced',
      },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <OwlTaskActions
        taskId="task-1"
        metadata={{
          actionType: 'pay',
          paymentCheck: {
            state: 'posted_match',
            checkedAt: '2026-10-17T18:00:00.000Z',
            source: 'Tyrion Bill Matching',
            candidates: [{
              id: 'candidate-1',
              payee: 'Synthetic Electric',
              amount: 128.45,
              currency: 'USD',
              transactionDate: '2026-10-16',
              status: 'posted',
              accountDisplayName: 'Household checking',
              accountLastFour: '1234',
              confidence: 0.94,
              score: 0.91,
              matchReasons: ['Payee match', 'Amount match'],
            }],
          },
          sourceActions: [
            {
              id: 'check_payment',
              label: 'Check for payment',
              method: 'POST',
              url: '/api/action-queue/actions/task-1/check-payment',
            },
            {
              id: 'confirm_payment_and_complete',
              label: 'Confirm payment',
              method: 'POST',
              url: '/api/action-queue/actions/task-1/confirm-payment-and-complete',
            },
          ],
        }}
        onTaskUpdate={vi.fn()}
      />,
    );

    expect(screen.getByText('Posted payment found')).toBeInTheDocument();
    expect(screen.getByText('Synthetic Electric')).toBeInTheDocument();
    expect(screen.getByText(/Oct 16, 2026/)).toBeInTheDocument();
    expect(screen.getByText('$128.45')).toBeInTheDocument();
    expect(screen.getByText(/Household checking.*1234/)).toBeInTheDocument();
    expect(screen.getByText('Confidence 94%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm payment' }));
    expect(screen.getByText('Confirm this posted transaction as payment?')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm paid' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/tasks/task-1/owl',
      expect.objectContaining({
        body: JSON.stringify({
          action: 'source_action',
          sourceActionId: 'confirm_payment_and_complete',
        }),
      }),
    ));
  });

  it('points an older OWL queue link at this action', () => {
    render(
      <OwlTaskActions
        taskId="task-1"
        sourceId="731"
        metadata={{ docHubUrl: 'https://owl.example/#/action-queue' }}
        onTaskUpdate={vi.fn()}
      />,
    );

    expect(screen.getByRole('link', { name: /Review\/correct in OWL/i }))
      .toHaveAttribute('href', 'https://owl.example/#/actions/731');
  });

  it('does not offer payment confirmation for pending evidence', () => {
    render(
      <OwlTaskActions
        taskId="task-1"
        metadata={{
          actionType: 'pay',
          paymentCheck: {
            state: 'pending_match',
            candidates: [{
              id: 'candidate-1',
              payee: 'Synthetic Electric',
              amount: 128.45,
              currency: 'USD',
              transactionDate: '2026-10-17',
              status: 'pending',
              accountDisplayName: 'Household checking',
              accountLastFour: '1234',
              confidence: 0.88,
              score: 0.84,
              matchReasons: ['Payee match'],
            }],
          },
          sourceActions: [{
            id: 'check_payment',
            label: 'Check for payment',
            method: 'POST',
            url: '/api/action-queue/actions/task-1/check-payment',
          }],
        }}
        onTaskUpdate={vi.fn()}
      />,
    );

    expect(screen.getByText('Pending transaction found')).toBeInTheDocument();
    expect(screen.getByText(/cannot confirm that the bill was paid/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm payment' })).not.toBeInTheDocument();
  });
});
