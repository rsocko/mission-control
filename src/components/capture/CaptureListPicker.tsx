'use client';

import { useId, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronDown, Clock, Search } from 'lucide-react';
import {
  groupSourceLists,
  readRecentSourceListIds,
  recordRecentSourceListId,
  type SourceListPickerGroup,
  type SourceListPickerList,
} from '@/lib/source-list-picker';

export function CaptureListPicker({
  lists,
  groups,
  selectedId,
  selectedName,
  required,
  disabled,
  onSelect,
}: {
  lists: SourceListPickerList[];
  groups: SourceListPickerGroup[];
  selectedId?: string;
  selectedName?: string;
  required: boolean;
  disabled: boolean;
  onSelect: (sourceId?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const labelId = useId();
  const sections = groupSourceLists({ lists, groups, search, recentIds });
  const label = lists.find((list) => list.sourceId === selectedId)?.name
    || selectedName
    || (required ? 'Choose a list' : 'Source default');

  function select(sourceId?: string) {
    if (sourceId) setRecentIds(recordRecentSourceListId(sourceId));
    onSelect(sourceId);
    setOpen(false);
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        setSearch('');
        if (nextOpen) setRecentIds(readRecentSourceListIds());
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={`Destination list: ${label}`}
          className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-left text-sm text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-50"
        >
          <span className="truncate">{label}</span>
          <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={12}
          aria-labelledby={labelId}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="z-[100] flex max-h-[min(360px,var(--radix-popover-content-available-height))] w-[var(--radix-popover-trigger-width)] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-1)] shadow-[var(--shadow-lg)]"
        >
          <span id={labelId} className="sr-only">Choose a destination list</span>
          <div className="input-glow m-2 flex shrink-0 items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-0)] px-3">
            <Search size={14} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
            <input
              type="search"
              aria-label="Search lists"
              placeholder="Search lists or groups..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="min-h-11 min-w-0 flex-1 border-none bg-transparent text-base text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
          </div>
          <div className="min-h-0 overflow-y-auto pb-1">
            {sections.map((section) => (
              <section key={section.id} aria-label={section.label}>
                <div className="sticky top-0 flex items-center gap-1.5 bg-[var(--surface-1)] px-3 pb-1 pt-2 text-xs font-semibold text-[var(--text-muted)]">
                  {section.recent && <Clock size={12} aria-hidden="true" />}
                  {section.label}
                </div>
                {section.lists.map((list) => (
                  <button
                    key={list.sourceId}
                    type="button"
                    aria-pressed={selectedId === list.sourceId}
                    onClick={() => select(list.sourceId)}
                    className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--surface-2)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]"
                  >
                    <span className="min-w-0 flex-1 truncate">{list.name}</span>
                    {selectedId === list.sourceId && <Check size={14} aria-hidden="true" className="shrink-0 text-[var(--accent)]" />}
                  </button>
                ))}
              </section>
            ))}
            {!required && !search.trim() && (
              <button
                type="button"
                aria-pressed={!selectedId}
                onClick={() => select()}
                className="min-h-11 w-full px-3 py-2 text-left text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-2)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]"
              >
                Source default
              </button>
            )}
            {sections.length === 0 && search.trim() && (
              <p role="status" className="px-3 py-4 text-center text-sm text-[var(--text-muted)]">No matching lists</p>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
