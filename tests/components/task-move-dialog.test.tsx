import { useState } from 'react';
import { createPortal } from 'react-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskMoveDialog } from '@/components/task-detail/TaskMoveDialog';
import { MobileSheet } from '@/components/ui/MobileSheet';
import { ApiRequestError, getSafeTaskMoveErrorMessage } from '@/lib/api/tasks';

const mockPreviewTaskMove = vi.hoisted(() => vi.fn());
const mockExecuteTaskMove = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/tasks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/tasks')>();
  return {
    ...actual,
    previewTaskMove: mockPreviewTaskMove,
    executeTaskMove: mockExecuteTaskMove,
  };
});

function MobileMoveHarness() {
  const [moving, setMoving] = useState(false);
  const [open, setOpen] = useState(true);
  return (
    <MobileSheet isOpen={open} onClose={() => setOpen(false)} ariaLabel="Task details">
      <input aria-label="Task title" />
      <button onClick={() => setMoving(true)}>Move source</button>
      <button onClick={() => setOpen(false)}>Close task</button>
      {moving && createPortal(
        <TaskMoveDialog
          taskId="task-1"
          taskTitle="Private task title"
          sourceConnectorType="local"
          writableConnectors={[{
            id: 'inst-2',
            type: 'microsoft-todo',
            name: 'Microsoft To Do',
          }]}
          onClose={() => setMoving(false)}
          onSuccess={() => {}}
        />,
        document.body,
      )}
    </MobileSheet>
  );
}

describe('TaskMoveDialog errors', () => {
  it.each([
    ['GITHUB_WRITE_LEASE_BLOCKED', 'Contact an administrator before retrying'],
    ['GITHUB_WRITE_OUTCOME_UNKNOWN', 'Check GitHub and the original task before retrying'],
    ['GITHUB_WRITE_BLOCKED', 'Check the connector and its sync status'],
    ['TASK_MOVE_DESTINATION_CREATE_FAILED', 'Check the destination and original task'],
    ['TASK_MOVE_DESTINATION_UNAVAILABLE', 'Check its settings and connection'],
    ['TASK_MOVE_DESTINATION_NOT_SELECTED', 'Select it in the connector settings'],
    ['TASK_MOVE_SOURCE_NOT_READY', 'Wait for it to sync'],
  ])('provides safe recovery guidance for %s', (code, guidance) => {
    expect(getSafeTaskMoveErrorMessage(new ApiRequestError('private detail', 409, code)))
      .toContain(guidance);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockPreviewTaskMove.mockResolvedValue({
      task: {
        id: 'task-1',
        title: 'Private task title',
        connectorType: 'local',
        connectorInstanceId: 'local',
        sourceListId: 'inbox',
      },
      targetConnector: {
        id: 'inst-2',
        type: 'microsoft-todo',
        name: 'Microsoft To Do',
      },
      targetLists: [{ id: 'list-row-1', name: 'Tasks', sourceId: 'list-1' }],
      fieldMappings: [],
      subtasks: null,
      hasLossyFields: false,
      isNativeTransfer: false,
      nativeTransferNote: null,
      sourceActions: [{
        action: 'move',
        label: 'Move',
        description: 'Delete the original after creating the destination.',
      }],
      suggestion: null,
    });
    mockExecuteTaskMove.mockRejectedValue(new ApiRequestError(
      'Server detail that must stay hidden',
      500,
      'INTERNAL_ERROR',
      'd1a109ab',
    ));
  });

  it('keeps a portaled move dialog interactive above the mobile sheet', async () => {
    render(<MobileMoveHarness />);
    const opener = screen.getByRole('button', { name: 'Move source' });
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'Private task title' });
    const connector = within(dialog).getByRole('button', { name: /Microsoft To Do/i });
    await waitFor(() => expect(getComputedStyle(dialog).pointerEvents).toBe('auto'));
    expect(document.body.style.pointerEvents).toBe('none');
    expect(getComputedStyle(opener.closest('[role="dialog"]')!).pointerEvents).toBe('none');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    fireEvent.pointerDown(connector, { pointerType: 'touch' });
    fireEvent.click(connector);
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Tasks' }));
    await waitFor(() => expect(mockPreviewTaskMove).toHaveBeenCalledTimes(2));
    expect(within(dialog).getByRole('button', { name: /Review field mapping/i })).toBeEnabled();

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Private task title' })).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
    expect(document.body.style.pointerEvents).toBe('none');
    expect(screen.getByRole('dialog', { name: 'Task details' })).toBeInTheDocument();
  });

  it('traps focus in the move dialog and releases pointer blocking when both dialogs close', async () => {
    render(<MobileMoveHarness />);
    const opener = screen.getByRole('button', { name: 'Move source' });
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'Private task title' });
    const close = within(dialog).getByRole('button', { name: 'Close move dialog' });
    await waitFor(() => expect(close).toHaveFocus());
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(within(dialog).getByRole('button', { name: /Microsoft To Do/i })).toHaveFocus();

    fireEvent.click(close);
    await waitFor(() => expect(opener).toHaveFocus());
    expect(document.body.style.pointerEvents).toBe('none');

    fireEvent.click(screen.getByRole('button', { name: 'Close task' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe('none'));
  });

  it('dismisses only the move dialog when its backdrop is tapped', async () => {
    render(<MobileMoveHarness />);
    const opener = screen.getByRole('button', { name: 'Move source' });
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'Private task title' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Close move dialog' })).toHaveFocus());
    const backdrop = dialog.parentElement!;
    fireEvent.pointerDown(backdrop, { pointerType: 'touch', button: 0 });
    fireEvent.click(backdrop);

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.getByRole('dialog', { name: 'Task details' })).toBeInTheDocument();
  });

  it('shows a generic move error with a compact trace reference', async () => {
    render(
      <TaskMoveDialog
        taskId="task-1"
        taskTitle="Private task title"
        sourceConnectorType="local"
        writableConnectors={[{
          id: 'inst-2',
          type: 'microsoft-todo',
          name: 'Microsoft To Do',
        }]}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Microsoft To Do/i }));
    await screen.findByRole('button', { name: 'Tasks' });
    fireEvent.click(screen.getByRole('button', { name: 'Tasks' }));
    await waitFor(() => expect(mockPreviewTaskMove).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: /Review field mapping/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Continue/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Move Task/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't confirm whether the task was moved or copied. Check the destination and original task before retrying.",
    );
    expect(screen.getByText('INTERNAL_ERROR')).toBeInTheDocument();
    expect(screen.getByText('d1a109ab')).toBeInTheDocument();
    expect(screen.queryByText(/Server detail that must stay hidden/i)).not.toBeInTheDocument();
  });

  it('shows actionable GitHub identity errors with their code and reference', async () => {
    mockExecuteTaskMove.mockRejectedValueOnce(new ApiRequestError(
      'untrusted server detail',
      409,
      'GITHUB_IDENTITY_UNVERIFIED',
      'abcdef12',
    ));
    render(
      <TaskMoveDialog
        taskId="task-1"
        taskTitle="Private task title"
        sourceConnectorType="local"
        writableConnectors={[{ id: 'inst-2', type: 'microsoft-todo', name: 'Microsoft To Do' }]}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Microsoft To Do/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tasks' }));
    await waitFor(() => expect(mockPreviewTaskMove).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: /Review field mapping/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Continue/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Move Task/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Run a full GitHub sync');
    expect(screen.getByText('GITHUB_IDENTITY_UNVERIFIED')).toBeInTheDocument();
    expect(screen.getByText('abcdef12')).toBeInTheDocument();
    expect(screen.queryByText('untrusted server detail')).not.toBeInTheDocument();
  });

  it('disables the current source as a destination', async () => {
    mockPreviewTaskMove.mockResolvedValueOnce({
      task: {
        id: 'task-1',
        title: 'GitHub issue',
        connectorType: 'github-issues',
        connectorInstanceId: 'github-1',
        sourceListId: 'rsocko/mission-control',
      },
      targetConnector: {
        id: 'github-1',
        type: 'github-issues',
        name: 'GitHub',
      },
      targetLists: [
        { id: 'current-repo', name: 'rsocko/mission-control', sourceId: 'rsocko/mission-control' },
        { id: 'other-repo', name: 'rsocko/other', sourceId: 'rsocko/other' },
      ],
      fieldMappings: [],
      subtasks: null,
      hasLossyFields: false,
      isNativeTransfer: false,
      nativeTransferNote: null,
      sourceActions: [],
      suggestion: null,
    });

    render(
      <TaskMoveDialog
        taskId="task-1"
        taskTitle="GitHub issue"
        sourceConnectorType="github-issues"
        writableConnectors={[{
          id: 'github-1',
          type: 'github-issues',
          name: 'GitHub',
        }]}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /GitHub/i }));

    expect(await screen.findByRole('button', {
      name: /rsocko\/mission-control Current source/i,
    })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'rsocko/other' })).toBeEnabled();
    expect(mockPreviewTaskMove).toHaveBeenCalledTimes(1);
  });

  it('explains a same-source conflict returned during execution', async () => {
    mockExecuteTaskMove.mockRejectedValueOnce(new ApiRequestError(
      'This task is already in the selected destination',
      409,
      'SAME_SOURCE_DESTINATION',
    ));

    render(
      <TaskMoveDialog
        taskId="task-1"
        taskTitle="Private task title"
        sourceConnectorType="local"
        writableConnectors={[{
          id: 'inst-2',
          type: 'microsoft-todo',
          name: 'Microsoft To Do',
        }]}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Microsoft To Do/i }));
    await screen.findByRole('button', { name: 'Tasks' });
    fireEvent.click(screen.getByRole('button', { name: 'Tasks' }));
    await waitFor(() => expect(mockPreviewTaskMove).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: /Review field mapping/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Continue/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Move Task/i }));

    expect(await screen.findByText(
      /This task is already in that destination\. Choose a different source\./i,
    )).toBeInTheDocument();
  });

  it('shows a safe GitHub transfer rejection reason', async () => {
    mockExecuteTaskMove.mockRejectedValueOnce(new ApiRequestError(
      'GitHub could not transfer this issue: Old issue cannot be transferred from private repository to public repository',
      422,
      'GITHUB_NATIVE_TRANSFER_REJECTED',
    ));

    render(
      <TaskMoveDialog
        taskId="task-1"
        taskTitle="Private task title"
        sourceConnectorType="local"
        writableConnectors={[{
          id: 'inst-2',
          type: 'microsoft-todo',
          name: 'Microsoft To Do',
        }]}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Microsoft To Do/i }));
    await screen.findByRole('button', { name: 'Tasks' });
    fireEvent.click(screen.getByRole('button', { name: 'Tasks' }));
    await waitFor(() => expect(mockPreviewTaskMove).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: /Review field mapping/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Continue/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Move Task/i }));

    expect(await screen.findByText(
      /GitHub does not allow moving an issue from a private repository to a public repository\. Choose Copy to create it in the public repository and keep the private original\./i,
    )).toBeInTheDocument();
    expect(screen.queryByText(/We couldn't confirm whether the task was moved or copied/i)).not.toBeInTheDocument();
  });

  it('normalizes a legacy Document Intelligence instance name to OWL', () => {
    render(
      <TaskMoveDialog
        taskId="task-1"
        taskTitle="Private task title"
        sourceConnectorType="local"
        writableConnectors={[{
          id: 'owl-1',
          type: 'document-intelligence',
          name: 'Document Intelligence',
        }]}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'OWL' })).toBeInTheDocument();
    expect(screen.queryByText('Document Intelligence')).not.toBeInTheDocument();
  });

  it('uses a single scroll region for connectors and destination lists', async () => {
    mockPreviewTaskMove.mockResolvedValueOnce({
      task: {
        id: 'task-1',
        title: 'Private task title',
        connectorType: 'local',
        connectorInstanceId: 'local',
      },
      targetConnector: {
        id: 'inst-2',
        type: 'microsoft-todo',
        name: 'Microsoft To Do',
      },
      targetLists: Array.from({ length: 8 }, (_, index) => ({
        id: `list-row-${index}`,
        name: `List ${index}`,
        sourceId: `list-${index}`,
      })),
      fieldMappings: [],
      subtasks: null,
      hasLossyFields: false,
      isNativeTransfer: false,
      nativeTransferNote: null,
      sourceActions: [{
        action: 'move',
        label: 'Move',
        description: 'Delete the original after creating the destination.',
      }],
      suggestion: null,
    });

    const { container } = render(
      <TaskMoveDialog
        taskId="task-1"
        taskTitle="Private task title"
        sourceConnectorType="local"
        writableConnectors={[{
          id: 'inst-2',
          type: 'microsoft-todo',
          name: 'Microsoft To Do',
        }]}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Microsoft To Do/i }));
    await screen.findByRole('button', { name: 'List 7' });

    expect(container.querySelectorAll('.overflow-y-auto')).toHaveLength(1);
    expect(container.querySelector('.overflow-y-auto .overflow-y-auto')).not.toBeInTheDocument();
  });
});
