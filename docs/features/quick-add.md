---
title: Quick Add
sidebar_label: Quick Add
---

# Quick Add

Quick Add creates tasks from the global toolbar without leaving the current view. Press `N` when focus is not in another input to focus the bar, or press `Ctrl+K` (`Cmd+K` on macOS) and use the **Create task** action in the command palette.

Both entry points use the same parser and create-preview behavior.

## Task grammar

| Syntax | Result | Example |
|--------|--------|---------|
| `#tag` | Adds one or more tags | `Draft launch notes #planning` |
| `!critical`, `!high`, `!medium`, `!low` | Sets priority | `Fix production alert !critical` |
| `!0` through `!3` | Sets priority from critical through low | `Review backlog !2` |
| `^1` through `^5` | Sets effort from XS through XL | `Refactor parser ^4` |
| `30m`, `1.5h` | Sets estimated duration | `Review proposal 30m` |
| `+Project` | Assigns an existing hub project | `Draft brief +Website` |
| `/due:<date>` | Sets a due date explicitly | `Send report /due:next Friday` |
| `*` | Adds the task to My Day | `Review daily plan *` |
| Recurrence phrase | Sets recurrence | `Review metrics every Monday` |

Typeahead menus resolve tags, priorities, effort, lists, and projects. Project names selected from typeahead are stored by project ID; an unknown `+Project` blocks creation instead of silently discarding the assignment.

Type `/` followed by part of a list name to choose a destination. Matches in the actual list name appear before matches found only in a group name, source, or other destination label. Matching is case-insensitive, with alphabetical ordering within each tier (lists before list-less sources). Typing `/` without search text keeps the default lists-first alphabetical order.

Duration-like text at a token boundary is recognized automatically. The older `~30m` form remains supported. To keep a duration literal in the title, press `Escape` while it is highlighted, click its × affordance, or type a backslash directly: `\30m`.

When the expanded task form is open, a value explicitly chosen in a picker takes precedence over a conflicting inline token. Tags selected in the picker replace parsed tag choices, while untouched fields continue to use detected inline metadata.

## Safe date detection

Explicit `/due:` commands apply immediately. A natural-language date at the end of ordinary text is offered as a suggestion:

```text
Buy a birthday gift next Saturday
```

Quick Add keeps the complete title while editing and shows **Use Next Saturday**. Clicking the suggestion applies it immediately; creating the task also accepts any visible date suggestion. The due date is then applied and, unless title preservation is enabled, the date phrase is removed from the saved title. Escape a date phrase with `\` or disable natural-language date suggestions to keep it as ordinary title text.

Date-escape backslashes are removed from the saved title, including after opening parentheses, brackets, braces, or quotes: `Review (\Nov 4-5)` saves as `Review (Nov 4-5)` without setting a due date. Literal backslashes in paths are preserved.

## Title preservation

By default, recognized metadata tokens are removed from the saved title after their values are applied. Enable **Preserve metadata tokens** under **Settings > Other > Quick Add parsing** to retain the original tokens in the title.

The same settings include **Natural-language date suggestions**, which can disable trailing-date detection while leaving explicit `/due:` commands available.

Preferences apply to the toolbar, Ctrl+K creation, desktop Settings, and mobile Settings.

## Multiple tasks

Quick Add supports:

- Newline-separated paste
- `;;` as an explicit inline separator
- Markdown task lists and tables
- Nested lists converted to parent tasks and subtasks
- Suggested splitting for recognized compound actions

Pending tasks appear as editable chips before creation.

After a task is saved, its suggestions remain available until you begin typing
the next task, dismiss them, or they time out.

Tag suggestions use existing tags whose names match the task or list, or tags
used on substantially similar task titles from the same source. They do not
create new tags or rely on source, list, or project popularity alone. Review
and apply suggestions explicitly.

Quick Add shows **Saving...** while a request is pending and stops waiting after
30 seconds. Failed items stay as pending chips with an error explaining what
happened. Press **Add** to retry them: each item keeps its creation ID, so a lost
response does not create another copy. A failure to add a saved task to My Day
is reported separately and does not requeue the task for creation.

Task creation acknowledges the local save before starting provider write-through
and project auto-include evaluation. These run independently after the response,
so a Microsoft To Do sync holding a project-rule lock does not keep Quick Add
in **Saving...**. Remote tasks remain pending for the sync worker until their
provider write succeeds; automatic project membership may appear shortly after
the save. Explicit project assignments are saved with the task.

## View context

The global bar inherits useful defaults from the active view. For example, tasks created from My Day are added to My Day, and list-filtered views use the active list unless the destination is changed.
