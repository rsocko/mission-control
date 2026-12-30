import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AIRecommendation } from '@/components/today/AIRecommendation';

describe('AIRecommendation', () => {
  it('renders recommendation Markdown as formatted content', () => {
    render(
      <AIRecommendation
        recommendation={`1. **Watch "Lost City of Z"** - Unwind after work.
2. **Review notifications** - Clear the unread items.`}
        onDismiss={vi.fn()}
      />,
    );

    const list = screen.getByRole('list');
    expect(list.tagName).toBe('OL');
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('Watch "Lost City of Z"', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.queryByText(/1\. \*\*Watch/)).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
  });

  it('dismisses the recommendation', () => {
    const onDismiss = vi.fn();
    render(<AIRecommendation recommendation="Take a break." onDismiss={onDismiss} />);

    const dismissButton = screen.getByRole('button', { name: 'Dismiss AI recommendation' });
    expect(dismissButton).toHaveClass('min-h-10', 'min-w-10');
    fireEvent.click(dismissButton);

    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('renders suggested items as navigable links', () => {
    render(
      <AIRecommendation
        recommendation={'1. **Complete [Shave](/tasks/task-1)**\n2. [Review unread notifications](/notifications)'}
        onDismiss={vi.fn()}
      />,
    );

    expect(screen.getByRole('link', { name: 'Shave' })).toHaveAttribute('href', '/tasks/task-1');
    expect(screen.getByRole('link', { name: 'Review unread notifications' })).toHaveAttribute(
      'href',
      '/notifications',
    );
  });

  it('opens each recommended task through the existing detail selection without navigating', () => {
    const onSelectTask = vi.fn();
    render(
      <AIRecommendation
        recommendation={'1. [First](/tasks/task-1)\n2. [Second](/tasks/task%2F2)\n3. [Third](/tasks/task-3)'}
        onDismiss={vi.fn()}
        onSelectTask={onSelectTask}
      />,
    );

    for (const title of ['First', 'Second', 'Third']) {
      expect(fireEvent.click(screen.getByRole('link', { name: title }))).toBe(false);
    }
    expect(onSelectTask.mock.calls).toEqual([['task-1'], ['task/2'], ['task-3']]);
  });

  it('preserves notification and modified-click navigation', () => {
    const onSelectTask = vi.fn();
    render(
      <AIRecommendation
        recommendation={'[Task](/tasks/task-1)\n\n[Notifications](/notifications)'}
        onDismiss={vi.fn()}
        onSelectTask={onSelectTask}
      />,
    );

    expect(fireEvent.click(screen.getByRole('link', { name: 'Notifications' }))).toBe(true);
    for (const modifier of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) {
      expect(fireEvent.click(screen.getByRole('link', { name: 'Task' }), { [modifier]: true })).toBe(true);
    }
    expect(onSelectTask).not.toHaveBeenCalled();
  });

  it('does not make invented model URLs clickable, including GFM autolinks', () => {
    render(
      <AIRecommendation
        recommendation={String.raw`[Invented task](https://your.link/to/task)

https://your.link/to/task

Escaped \[task\]\(https://your\.link/to/task\)

[Unrelated route](/settings)`}
        onDismiss={vi.fn()}
        onSelectTask={vi.fn()}
      />,
    );

    expect(screen.getByText('Invented task')).not.toHaveAttribute('href');
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('handles a malformed task ID without throwing or opening a different task', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onSelectTask = vi.fn();
    render(
      <AIRecommendation
        recommendation="[Task](/tasks/%E0%A4)"
        onDismiss={vi.fn()}
        onSelectTask={onSelectTask}
      />,
    );

    expect(fireEvent.click(screen.getByRole('link', { name: 'Task' }))).toBe(false);
    expect(onSelectTask).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('Invalid task link in AI recommendation', expect.any(URIError));
    warn.mockRestore();
  });
});
