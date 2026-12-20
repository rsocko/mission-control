import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

interface MyDayTaskGroupProps {
  label: string;
  count: number;
  children: ReactNode;
}

export function MyDayTaskGroup({ label, count, children }: MyDayTaskGroupProps) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <section className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface-1)]">
      <button
        type="button"
        aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${label}`}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((current) => !current)}
        className="flex w-full cursor-pointer items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-0)] px-4 py-2 text-left transition-colors duration-75 select-none hover:bg-[var(--surface-1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]"
      >
        <ChevronRight
          size={14}
          className={`text-[var(--text-muted)] transition-transform duration-150 ${!collapsed ? 'rotate-90' : ''}`}
        />
        <span className="text-sm font-bold tracking-wide text-[var(--accent-400)] uppercase">{label}</span>
        <span className="text-xs text-[var(--text-muted)]">({count})</span>
      </button>
      {!collapsed && (
        <div className="divide-y divide-[var(--border-subtle)]">
          {children}
        </div>
      )}
    </section>
  );
}
