---
title: My Day
sidebar_label: My Day
sidebar_position: 2
route: /today
---

# My Day

A focused daily planner that combines auto-populated tasks with manual curation and AI-powered scheduling.

## Purpose

Answer "what should I work on today?" without scanning every list. My Day surfaces the tasks that matter today — by due date, calendar context, and AI suggestion — then lets you schedule and focus on them one at a time.

## Layout

```
┌─────────────────────────────────────────┬───────────────────┐
│  Main Panel                             │  Sidebar           │
│                                         │                    │
│  Energy Level Selector                  │  AI Suggestions    │
│  ─────────────────────                  │  - "Add to Day"    │
│                                         │                    │
│  Scheduled Timeline (time blocks)       │  What's Next       │
│  ─────────────────────                  │  (AI recommend)    │
│                                         │                    │
│  My Day Tasks (reorderable list)        │  Suggestion groups │
│  ☐ Task with estimated duration         │                    │
│  ☐ Task with estimated duration         │                    │
│                                         │                    │
│  Calendar Events (read-only context)    │                    │
└─────────────────────────────────────────┴───────────────────┘
```

### Responsive Utility Panels

Desktop My Day reuses the existing **Plan & Focus** and **Notifications**
panels as independently collapsible utility panes:

- Plan & Focus (shown as **Suggested** in the utility rail) is open by default;
  Notifications starts collapsed with its attention badge visible.
- Either pane, both panes, or neither pane can remain open. The saved choice is
  restored on later visits.
- The utility rail remains available on desktop so either pane can be opened or
  collapsed without navigating away from My Day.
- When task detail is open, wide workspaces keep the last-used open pane visible
  beside the detail panel so suggested tasks can be evaluated before adding them
  to My Day.
- Constrained task-detail layouts temporarily hide saved panes and let either
  one open as an overlay. Closing task detail restores the saved pane choices.

The interaction reference is
[`docs/mockups/mockup-my-day-notifications-panels.html`](../mockups/mockup-my-day-notifications-panels.html).
The mockup's panel content is representative; the shipped Plan & Focus and
Notifications components retain their existing visual styling and behavior.

## Key Behaviors

### Auto-Population
Tasks appear in My Day automatically when:
- Microsoft To Do tasks due today, subject to synchronization and daily exclusions
- Completed during that day, even if they were not previously added
- Manually pinned via "Add to My Day" from any view
- Part of a recurring routine scheduled for today

Cancelled tasks already associated with the day appear in a separate collapsed section. They are not treated as open or complete, are not auto-added from due-today tasks, and do not affect the completion percentage.

### Suggested for Today
- The shortlist uses deterministic task signals, not AI: critical overdue tasks
  rank first, followed by other overdue and due-today tasks; priority, planning
  horizon, and due date refine the ordering.
- Five suggestions are shown initially; **Show more** reveals additional
  candidates. **Not today** hides a suggestion from this shortlist for the day.
- Hover, focus, or select a suggestion's help icon to see its ranking signals.
- Suggestions never add a task to My Day without an explicit action.

### Energy Level
- Selector at top: Low / Medium / High / Peak
- Influences AI suggestions ("What's Next" adjusts for energy)
- Persists for the day

### Scheduling
- **Schedule modal** — Assign a time slot and duration to any task
- **Timeline view** — Visual time blocks showing scheduled tasks alongside calendar events
- **Drag to resize** — Adjust scheduled task duration directly on timeline
- **Unschedule** — Remove time assignment, keep in day list

### AI Features
- **What's Next** — AI analyzes remaining tasks, energy level, and time to suggest the optimal next task
- Recommended task titles open the existing task detail panel without leaving My Day. Task links are built by the application from validated recommendation task IDs, not AI-generated URLs; notification review keeps its own destination.
- **Plan My Day** — AI generates a full day plan with time allocations and ordering
- **Day Plan** — Rendered as an actionable plan you can accept or modify

### Planning Friction
- **Needs Attention** combines recent planning friction, tasks added to My Day
  at least three times, and open tasks whose due date has moved later at least
  twice. Each task appears once with compact indicators for its matching reasons.
- Use the Signals, Moved, and My Day icons in the single-row toolbar to filter and rank the full
  matching set by that reason; reasons may overlap. Signals cover the last 90
  days, while reschedules and My Day appearances are lifetime measures. Click
  the selected icon again to restore the complete list. Labels appear on hover;
  the toolbar has no visible labels or counts.
  The Insights link shares this row; there is no description paragraph above it.
  Task-row Add controls remain visible without hovering.
- Snooze an item for one day, one week, a chosen time, or until a new planning
  signal. A new signal also ends a timed snooze early. Select the alarm-clock filter to
  find and restore hidden items. Snoozing only affects Needs Attention, not the
  task or its other suggestions.
- A compact reschedule count appears on affected task rows
- Initial due-date assignment, removing a date, and moving a date earlier do not count
- This stays in the planning surface rather than creating interruptive notifications
- New completion-anchored recurring occurrences start with no reschedule count
  or inherited snooze; the completed occurrence retains its history.

### Focus Mode
- **Start Focus** — Select a task to enter focus mode with timer
- **Focus Timer** — Countdown timer for the active task
- **Complete from focus** — Mark done without leaving focus mode

### Task Actions
- **Reorder** — Drag to prioritize within the day
- **Remove from Day** — Remove without completing
- **Complete** — Optimistic completion with animation
- **Set priority / status / due date** — Inline modifications
- **Move to list** — Reassign to a different source list
- **Save as template** — Capture task structure for reuse

### Quick Add Context
When on My Day, the global quick-add bar automatically sets `addToMyDay: true` so new tasks are immediately added to today's list.

## Data Sources

- Tasks: Filtered from all connected sources (due today + manually added)
- Calendar events: Microsoft Graph calendar connector
- Suggested for Today: task priority, due date, planning horizon, and reschedule count
- Planning friction: lifetime `pushCount` plus immutable task-history signals for later due-date moves, missed My Day and Focus commitments, elapsed time blocks, overdue transitions, and snooze extensions
- Microsoft To Do commitments: current My Day state plus a bounded three-day historical observation window when the Substrate response confirms the requested `CommittedDay`
- Needs Attention links to the Planning friction report in Insights. Tasks due or scheduled after the selected day are excluded; their history is retained, and they may reappear when that date arrives. My Day appearances and reschedule counts are lifetime measures, not necessarily recent missed commitments.

## Related

- [Design: My Day Enhancements](../design/proposed/my-day-enhancements.md)
- [Architecture: AI Engine](../architecture/ai-engine.md)
