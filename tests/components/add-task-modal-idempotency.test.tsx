import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AddTaskModal,
  preferExplicitPickerValue,
} from '@/components/add-task/AddTaskModal';
import { TooltipProvider } from '@/components/ui/Tooltip';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AddTaskModal submission guard', () => {
  it('lets mobile capture browse recent grouped lists before searching', async () => {
    let storedRecents = JSON.stringify(['later']);
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key: string) => key === 'mission-control:recent-move-targets' ? storedRecents : null),
      setItem: vi.fn((_key: string, value: string) => { storedRecents = value; }),
    });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/connectors/work/lists') {
        return new Response(JSON.stringify({
          sourceLists: [
            { sourceId: 'later', name: 'Later', groupId: 'work', sortOrder: 2 },
            { sourceId: 'today', name: 'Today', groupId: 'work', sortOrder: 1 },
            { sourceId: 'home', name: 'Home', groupId: null },
          ],
          groups: [{ id: 'work', name: 'Work lists', sortOrder: 1 }],
        }));
      }
      return new Response(JSON.stringify({ tags: [], projects: [], templates: [] }));
    }));
    const destination: ComponentProps<typeof AddTaskModal>['initialDestination'] = {
      id: 'work',
      label: 'Work',
      connectorType: 'microsoft-todo',
      account: 'work',
      color: '#3b82f6',
    };
    const onClose = vi.fn();
    render(
      <TooltipProvider>
        <AddTaskModal
          initialInput=""
          initialParsed={null}
          initialDestination={destination}
          destinations={[destination]}
          enableQuickAddSemantics
          onClose={onClose}
          onSubmit={vi.fn()}
        />
      </TooltipProvider>,
    );

    const trigger = await screen.findByRole('button', { name: /Choose a list/ });
    fireEvent.click(trigger);
    const search = screen.getByRole('searchbox', { name: 'Search lists' });
    expect(search).not.toHaveFocus();
    const picker = document.getElementById('add-task-list-options')!;
    expect(within(picker).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Later', 'Today', 'Later', 'Home', 'Default list',
    ]);

    fireEvent.change(search, { target: { value: 'work lists' } });
    expect(within(picker).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Today', 'Later',
    ]);
    fireEvent.click(within(picker).getByRole('button', { name: 'Today' }));
    expect(trigger).toHaveTextContent('Today');
    expect(trigger).toHaveFocus();
    expect(JSON.parse(storedRecents)).toEqual([
      'today', 'later',
    ]);

    fireEvent.click(trigger);
    const reopenedSearch = screen.getByRole('searchbox', { name: 'Search lists' });
    fireEvent.change(reopenedSearch, { target: { value: 'no matching list' } });
    expect(screen.getByText('No lists found')).toBeInTheDocument();
    fireEvent.keyDown(reopenedSearch, { key: 'Escape' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    fireEvent.pointerDown(screen.getByText('Steps'));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('uses explicit picker values, including clears, ahead of parsed tokens', () => {
    expect(preferExplicitPickerValue('high', 'low', true)).toBe('low');
    expect(preferExplicitPickerValue('project-inline', undefined, true)).toBeUndefined();
    expect(preferExplicitPickerValue(30, 60, true)).toBe(60);
    expect(preferExplicitPickerValue('weekly', undefined, true)).toBeUndefined();
    expect(preferExplicitPickerValue('high', 'low', false)).toBe('high');
    expect(preferExplicitPickerValue(undefined, 'low', false)).toBe('low');
  });

  it('applies Quick Add semantic tokens during mobile capture', async () => {
    const taskBodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/tasks') {
        taskBodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve(new Response(JSON.stringify({ id: 'task-1' })));
      }
      if (url === '/api/tags') {
        return Promise.resolve(new Response(JSON.stringify({
          tags: [{ id: 'tag-ops', name: 'ops', slug: 'ops', color: null }],
        })));
      }
      if (url === '/api/hub-projects') {
        return Promise.resolve(new Response(JSON.stringify({
          projects: [{ id: 'project-launch', name: 'Launch', color: '#3b82f6' }],
        })));
      }
      if (url === '/api/subtask-templates') {
        return Promise.resolve(new Response(JSON.stringify({ templates: [] })));
      }
      if (url === '/api/connectors/work/lists') {
        return Promise.resolve(new Response(JSON.stringify({ sourceLists: [] })));
      }
      return Promise.resolve(new Response(JSON.stringify({})));
    });
    vi.stubGlobal('fetch', fetchMock);

    const localDestination: ComponentProps<typeof AddTaskModal>['initialDestination'] = {
      id: 'local',
      label: 'Local',
      connectorType: 'local',
      account: null,
      color: '#64748b',
    };
    const workDestination: ComponentProps<typeof AddTaskModal>['initialDestination'] = {
      id: 'work',
      label: 'Work',
      connectorType: 'microsoft-todo',
      account: 'work',
      color: '#3b82f6',
    };

    render(
      <TooltipProvider>
        <AddTaskModal
          initialInput=""
          initialParsed={null}
          initialDestination={workDestination}
          destinations={[localDestination, workDestination]}
          enableQuickAddSemantics
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </TooltipProvider>,
    );

    const titleInput = screen.getByPlaceholderText('Task, date, #tag, !priority…');
    fireEvent.change(titleInput, {
      target: { value: 'Ship release !high #ops +Launch ^3 ~soon 30m weekly' },
    });

    await screen.findByText('#ops');
    await waitFor(() => expect(screen.getByText('+Launch')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Add Task' }));

    await waitFor(() => expect(taskBodies).toHaveLength(1));
    expect(taskBodies[0]).toEqual(expect.objectContaining({
      title: 'Ship release',
      priority: 'high',
      planningHorizon: 'soon',
      connectorType: 'microsoft-todo',
      connectorInstanceId: 'work',
      tags: ['tag-ops'],
      tagSlugs: [],
      projectIds: ['project-launch'],
      estimatedDuration: 30,
      effort: 3,
      recurrence: 'weekly',
    }));

    fireEvent.click(screen.getByRole('button', { name: 'Local' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Task' }));

    await waitFor(() => expect(taskBodies).toHaveLength(2));
    expect(taskBodies[1]).toEqual(expect.objectContaining({
      connectorType: 'local',
    }));
    expect(taskBodies[1]).not.toHaveProperty('connectorInstanceId');
  });

  it('lets explicit picker changes override conflicting inline tokens', async () => {
    const taskBodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/tasks') {
        taskBodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve(new Response(JSON.stringify({ id: 'task-1' })));
      }
      if (url === '/api/tags') {
        return Promise.resolve(new Response(JSON.stringify({
          tags: [{ id: 'tag-ops', name: 'ops', slug: 'ops', color: null }],
        })));
      }
      if (url === '/api/hub-projects') {
        return Promise.resolve(new Response(JSON.stringify({
          projects: [
            { id: 'project-launch', name: 'Launch', color: '#3b82f6' },
            { id: 'project-operations', name: 'Operations', color: '#3b82f6' },
          ],
        })));
      }
      if (url === '/api/subtask-templates') {
        return Promise.resolve(new Response(JSON.stringify({ templates: [] })));
      }
      if (url === '/api/recurrence/preview') {
        return Promise.resolve(new Response(JSON.stringify({
          status: 'supported',
          occurrences: [],
        })));
      }
      return Promise.resolve(new Response(JSON.stringify({})));
    });
    vi.stubGlobal('fetch', fetchMock);

    const destination: ComponentProps<typeof AddTaskModal>['initialDestination'] = {
      id: 'local',
      label: 'Local',
      connectorType: 'local',
      account: null,
      color: '#64748b',
    };

    render(
      <TooltipProvider>
        <AddTaskModal
          initialInput=""
          initialParsed={null}
          initialDestination={destination}
          destinations={[destination]}
          enableQuickAddSemantics
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </TooltipProvider>,
    );

    fireEvent.change(screen.getByPlaceholderText('Task, date, #tag, !priority…'), {
      target: {
        value: 'Ship release !high #ops +Launch ^3 ~soon 30m weekly *',
      },
    });
    await screen.findByText('+Launch');

    fireEvent.click(screen.getByRole('combobox', { name: 'Priority' }));
    fireEvent.click(await screen.findByRole('option', { name: /Low/ }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Horizon' }));
    fireEvent.click(await screen.findByRole('option', { name: /Later/ }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Project' }));
    fireEvent.click(await screen.findByRole('option', { name: /Operations/ }));
    fireEvent.click(screen.getByRole('button', { name: '1h' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Task recurrence' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Monthly' }));
    const myDay = screen.getByRole('checkbox', { name: 'Add to My Day' });
    fireEvent.click(myDay);
    fireEvent.click(myDay);
    fireEvent.click(screen.getByRole('button', { name: 'Add Task' }));

    await waitFor(() => expect(taskBodies).toHaveLength(1));
    expect(taskBodies[0]).toEqual(expect.objectContaining({
      title: 'Ship release',
      priority: 'low',
      planningHorizon: 'later',
      tags: ['tag-ops'],
      projectIds: ['project-operations'],
      estimatedDuration: 60,
      effort: 2,
      recurrence: 'monthly',
    }));
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/my-day')).toBe(false);
  });

  it('sends one task request when submit is triggered twice before React rerenders', async () => {
    let resolveTaskRequest: ((response: Response) => void) | undefined;
    const taskRequest = new Promise<Response>((resolve) => {
      resolveTaskRequest = resolve;
    });
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      void init;
      const url = String(input);
      if (url === '/api/tasks') return taskRequest;
      if (url === '/api/tags') {
        return Promise.resolve(new Response(JSON.stringify({ tags: [] })));
      }
      if (url === '/api/hub-projects') {
        return Promise.resolve(new Response(JSON.stringify({ projects: [] })));
      }
      if (url === '/api/subtask-templates') {
        return Promise.resolve(new Response(JSON.stringify({ templates: [] })));
      }
      return Promise.resolve(new Response(JSON.stringify({})));
    });
    vi.stubGlobal('fetch', fetchMock);

    const destination: ComponentProps<typeof AddTaskModal>['initialDestination'] = {
      id: 'local',
      label: 'Local',
      connectorType: 'local',
      account: null,
      color: '#64748b',
    };

    render(
      <TooltipProvider>
        <AddTaskModal
          initialInput="Create one task"
          initialParsed={null}
          initialDestination={destination}
          destinations={[destination]}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
          triageItemId="triage-item-1"
        />
      </TooltipProvider>,
    );

    const submit = screen.getByRole('button', { name: 'Add Task' });
    fireEvent.click(submit);
    fireEvent.click(submit);

    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/tasks')).toHaveLength(1);
    const taskCall = fetchMock.mock.calls.find(([url]) => url === '/api/tasks');
    expect(JSON.parse(String(taskCall?.[1]?.body))).toEqual(
      expect.objectContaining({ triageItemId: 'triage-item-1' }),
    );

    resolveTaskRequest?.(new Response(JSON.stringify({ id: 'task-1' })));
    await waitFor(() => expect(screen.queryByText('Adding...')).not.toBeInTheDocument());
  });

  it('includes entered subtasks in the task creation request', async () => {
    const taskBodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/tasks') {
        taskBodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve(new Response(JSON.stringify({ id: 'task-1' })));
      }
      if (url === '/api/tags') {
        return Promise.resolve(new Response(JSON.stringify({ tags: [] })));
      }
      if (url === '/api/hub-projects') {
        return Promise.resolve(new Response(JSON.stringify({ projects: [] })));
      }
      if (url === '/api/subtask-templates') {
        return Promise.resolve(new Response(JSON.stringify({ templates: [] })));
      }
      return Promise.resolve(new Response(JSON.stringify({})));
    });
    vi.stubGlobal('fetch', fetchMock);

    const destination: ComponentProps<typeof AddTaskModal>['initialDestination'] = {
      id: 'local',
      label: 'Local',
      connectorType: 'local',
      account: null,
      color: '#64748b',
    };

    render(
      <TooltipProvider>
        <AddTaskModal
          initialInput="Task with steps"
          initialParsed={null}
          initialDestination={destination}
          destinations={[destination]}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </TooltipProvider>,
    );

    const subtaskInput = screen.getByPlaceholderText('Add a step and press Enter...');
    fireEvent.change(subtaskInput, { target: { value: 'First step' } });
    fireEvent.keyDown(subtaskInput, { key: 'Enter' });
    fireEvent.change(subtaskInput, { target: { value: 'Second step' } });
    fireEvent.click(screen.getByRole('button', { name: '+ Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Task' }));

    await waitFor(() => expect(taskBodies).toHaveLength(1));
    expect(taskBodies[0]).toEqual(expect.objectContaining({
      subtasks: ['First step', 'Second step'],
    }));
  });

  it('shows the server error and preserves the form when task creation fails', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/tasks') {
        return Promise.resolve(new Response(
          JSON.stringify({ error: 'The selected connector does not support subtasks' }),
          { status: 400 },
        ));
      }
      if (url === '/api/tags') {
        return Promise.resolve(new Response(JSON.stringify({ tags: [] })));
      }
      if (url === '/api/hub-projects') {
        return Promise.resolve(new Response(JSON.stringify({ projects: [] })));
      }
      if (url === '/api/subtask-templates') {
        return Promise.resolve(new Response(JSON.stringify({ templates: [] })));
      }
      return Promise.resolve(new Response(JSON.stringify({})));
    });
    vi.stubGlobal('fetch', fetchMock);

    const destination: ComponentProps<typeof AddTaskModal>['initialDestination'] = {
      id: 'local',
      label: 'Local',
      connectorType: 'local',
      account: null,
      color: '#64748b',
    };

    render(
      <TooltipProvider>
        <AddTaskModal
          initialInput="Task that remains editable"
          initialParsed={null}
          initialDestination={destination}
          destinations={[destination]}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add Task' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The selected connector does not support subtasks',
    );
    expect(screen.getByPlaceholderText('What needs to be done?')).toHaveValue(
      'Task that remains editable',
    );
  });

  it('defers a preselected project assignment to the caller when requested', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/tasks') {
        return Promise.resolve(new Response(JSON.stringify({ id: 'task-1' })));
      }
      if (url === '/api/tags') {
        return Promise.resolve(new Response(JSON.stringify({ tags: [] })));
      }
      if (url === '/api/hub-projects') {
        return Promise.resolve(new Response(JSON.stringify({
          projects: [{ id: 'project-1', name: 'Project 1', color: '#3b82f6' }],
        })));
      }
      if (url === '/api/subtask-templates') {
        return Promise.resolve(new Response(JSON.stringify({ templates: [] })));
      }
      void init;
      return Promise.resolve(new Response(JSON.stringify({})));
    });
    vi.stubGlobal('fetch', fetchMock);
    const destination: ComponentProps<typeof AddTaskModal>['initialDestination'] = {
      id: 'local',
      label: 'Local',
      connectorType: 'local',
      account: null,
      color: '#64748b',
    };

    render(
      <TooltipProvider>
        <AddTaskModal
          initialInput="Create project task"
          initialParsed={null}
          initialDestination={destination}
          destinations={[destination]}
          initialProjectId="project-1"
          deferProjectAssignment
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add Task' }));

    await waitFor(() => {
      const taskCall = fetchMock.mock.calls.find(([url]) => url === '/api/tasks');
      expect(JSON.parse(String(taskCall?.[1]?.body))).toEqual(
        expect.objectContaining({ projectIds: [] }),
      );
    });
  });

  it('retains batch organization and clears task-specific fields when adding another task', async () => {
    const taskBodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/tasks') {
        taskBodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve(new Response(JSON.stringify({ id: `task-${taskBodies.length}` })));
      }
      if (url === '/api/tags') {
        return Promise.resolve(new Response(JSON.stringify({
          tags: [{ id: 'tag-1', name: '3dprint', slug: '3dprint', color: null }],
        })));
      }
      if (url === '/api/hub-projects') {
        return Promise.resolve(new Response(JSON.stringify({
          projects: [{ id: 'project-1', name: '3D Models', color: '#3b82f6' }],
        })));
      }
      if (url === '/api/subtask-templates') {
        return Promise.resolve(new Response(JSON.stringify({ templates: [] })));
      }
      return Promise.resolve(new Response(JSON.stringify({})));
    });
    vi.stubGlobal('fetch', fetchMock);
    const destination: ComponentProps<typeof AddTaskModal>['initialDestination'] = {
      id: 'local',
      label: 'Local',
      connectorType: 'local',
      account: null,
      color: '#3b82f6',
    };

    render(
      <TooltipProvider>
        <AddTaskModal
          initialInput=""
          initialParsed={null}
          initialDestination={destination}
          destinations={[destination]}
          initialProjectId="project-1"
          prefill={{
            title: 'First task',
            description: 'Only for the first task',
            tags: ['3dprint', 'new-tag'],
            dueDate: '2026-09-10',
            priority: 'high',
            planningHorizon: 'soon',
          }}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </TooltipProvider>,
    );

    await screen.findByText('3dprint');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Add another' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Task' }));

    const titleInput = screen.getByPlaceholderText('What needs to be done?');
    await waitFor(() => expect(titleInput).toHaveValue(''));
    fireEvent.change(titleInput, { target: { value: 'Second task' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Task' }));

    await waitFor(() => expect(taskBodies).toHaveLength(2));
    expect(taskBodies[1]).toEqual(expect.objectContaining({
      title: 'Second task',
      priority: 'none',
      planningHorizon: null,
      tags: ['tag-1'],
      tagSlugs: ['new-tag'],
      projectIds: ['project-1'],
    }));
    expect(taskBodies[1]).not.toHaveProperty('description');
    expect(taskBodies[1]).not.toHaveProperty('dueDate');
  });
});
