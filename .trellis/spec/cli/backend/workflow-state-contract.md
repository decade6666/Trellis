# Workflow-State Contract

`.trellis/workflow.md` is both documentation and runtime input. Python readers
parse it, and `trellis update` replaces it as one managed file. This spec
describes what those readers depend on, what SessionStart injects, and which
`task.json.status` writers exist.

The per-turn breadcrumb is gone: there is no `UserPromptSubmit` hook, no
`[workflow-state:STATUS]` block, and no `<workflow-state>` injection. The marker
strings survive only as tolerant no-ops for old, user-modified `workflow.md`
files.

---

## Header contract

The file opens with `# Development Workflow` and carries these sections in
order:

```
# Development Workflow
## Phase Index                # the only part SessionStart injects
## Phase 1: Plan
#### 1.1 ...
## Phase 2: Execute
#### 2.1 ...
## Phase 3: Finish
#### 3.3 ...
#### 3.4 ...
```

- `## Phase Index` is a compact summary, self-sufficient because it is injected
  every session. Keep it at or under 1.5 KB.
- Step headings use `#### N.M Title`. `get_context.py --mode phase --step N.M`
  returns that heading and its body.
- Steps 1.1, 2.1, 3.3, and 3.4 are referenced by other text; keep them present
  when renumbering or merging.
- Whole file stays at or under 10 KB. Step bodies load on demand.

`packages/cli/test/templates/trellis.test.ts` enforces the size targets, the
heading set, and the absence of `[workflow-state:` blocks and platform marker
lines.

---

## Readers

### SessionStart (`shared-hooks/session-start.py`)

`_build_workflow_overview()` reads the range from `## Phase Index` up to (not
including) `## Phase 1: Plan`, then strips legacy blocks. The result goes
inside a `<trellis-workflow>` element of
`hookSpecificOutput.additionalContext`. Step bodies and spec files are not
inlined; the payload points at
`get_context.py --mode phase --step <X.Y>` and the spec indexes.

The rest of the payload is a `<session-context>` block: active task and status,
spec index paths, and an optional update hint. Measured on this repo, the whole
stdout is about 2 KB.

### Step extractor (`common/workflow_phase.py`)

- `get_phase_index()` returns the `## Phase Index` range, with legacy tag blocks
  stripped. It is what `--mode phase` with no `--step` prints.
- `get_step(step_id)` returns a `#### N.M` section. The body ends at the next
  `####`, the next `##`, or a `---` line at column 0.
- `filter_platform(content, platform)` keeps lines outside `[Name, ...]` blocks
  and lines inside blocks whose names match the platform. Current `workflow.md`
  has no marker blocks; the filter stays so an older user file still yields a
  section. `resolve_effective_platform()` maps the one supported platform id to
  its marker label (`claude` → `Claude Code`) and reads nothing from config.

`--platform` is optional on `get_context.py --mode phase`; without it the
content comes back unfiltered.

### Legacy tolerance

Current `workflow.md` ships no `[workflow-state:STATUS]` blocks and no
`[Name, ...]` platform marker blocks. Both readers still remove them from an
older file, so a project with a hand-edited workflow does not show raw markers:

- `session-start.py:_strip_breadcrumb_tag_blocks()` removes matched
  `[workflow-state:STATUS]...[/workflow-state:STATUS]` pairs, HTML comments, and
  standalone marker lines.
- `workflow_phase.get_phase_index()` removes the same tag pairs.
- `filter_platform` drops marker lines from step output.

The tag regex uses the `\1` backreference form
(`[workflow-state:([A-Za-z0-9_-]+)]...[/workflow-state:\1]`) so a mismatched
STATUS pair is not consumed. `regression.test.ts`
`[strip-breadcrumb] _strip_breadcrumb_tag_blocks only strips matched STATUS pairs`
covers the matched, mismatched, and nested cases.

---

## Update boundary

`trellis update` replaces `workflow.md` as one managed template file. It does
not merge individual tag blocks.

Reason: runtime-significant headings and platform markers live outside any tag
block. `get_phase_index()` looks for exact `## Phase Index` and `## Phase 1:
Plan` headings; `get_step()` looks for `#### N.M`, `## `, and `---` boundaries.
A partial update could leave those stale while the rest of the file looks
current. A hash-tracked pristine file updates whole; a user-edited file goes
through the normal modified-file path.

A non-native workflow chosen through `trellis workflow` or `trellis init
--workflow` is removed from `.trellis/.template-hashes.json`, so update treats
it as user-managed. See `commands-workflow.md`.

---

## Status writer table

`task.json.status` drives the SessionStart task line and `task.py list`. The
table lists every path that writes it. Adding a writer means updating this
table.

| # | Writer | File | Value | Trigger |
|---|--------|------|-------|---------|
| 1 | `cmd_create` | `templates/trellis/scripts/common/task_store.py` (`task_data`) | `planning` | `task.py create <title>` (also sets the session active-task pointer when session identity is available; `--no-start` skips that) |
| 2 | `_record_start_state` | `templates/trellis/scripts/task.py` | `in_progress` (only when the prior status was `planning`; the same write records `task.json.branch` when empty) | `task.py start <dir>` |
| 3 | `cmd_archive` | `templates/trellis/scripts/common/task_store.py` | `completed` (written immediately before the directory moves to `archive/YYYY-MM/`) | `task.py archive <dir>` |
| 4 | `emptyTaskRecord` | `packages/core/src/task/schema.ts` | `planning` (default) | TS callers via `utils/task-json.ts:emptyTaskJson` |
| 5 | `getBootstrapTaskJson` | `packages/cli/src/commands/init.ts` | `in_progress` (override) | `trellis init` creator path |
| 6 | `getJoinerTaskJson` | `packages/cli/src/commands/init.ts` | `in_progress` (override) | `trellis init` joiner path |
| 7 | migration-task builder via `emptyTaskJson` | `packages/cli/src/commands/update.ts` | `planning` (override on the factory) | `trellis update --migrate` for a breaking manifest with a `migrationGuide` |

No hook script writes `task.json.status`. `linear_sync.py` writes
`meta.linear_issue` only.

---

## Lifecycle events

Lifecycle events fire on task-management commands, not on every status change.

| Event | Emitted at | Status when fired |
|-------|------------|-------------------|
| `after_create` | end of `cmd_create` | `planning` (just written) |
| `after_start` | end of `cmd_start` | `in_progress` if the prior status was `planning`; otherwise unchanged. Re-running `start` does not re-fire the flip |
| `after_finish` | end of `cmd_finish` | unchanged — `finish` clears the active-task pointer only |
| `after_archive` | end of `cmd_archive` | `completed` (just written, then the directory moves) |

To detect "task done" in an external system, subscribe to `after_archive`.
`after_finish` means the session closed its pointer; the task may resume in
another session.

---

## Reachability

| Status | Reached by |
|--------|------------|
| `planning` | `task.py create`, before `task.py start` |
| `in_progress` | `task.py start`, from `planning` |
| `completed` | `task.py archive`, written just before the directory moves |

`task.json` may carry a status outside this set: `task.py list --status`
accepts free-form filters, and a user can edit the file. SessionStart prints
whatever status it reads (`status=unknown` if the file cannot be parsed).

---

## DO

- Edit workflows at the heading level: keep `# Development Workflow`,
  `## Phase Index`, the three `## Phase N:` sections, and the referenced
  `#### N.M` headings.
- Keep the Phase Index self-sufficient and short; it is the only injected part.
- Keep `workflow.md` on the whole-file update path.
- Add a row here when introducing a new `task.json.status` writer.

## DON'T

- Don't reintroduce `[workflow-state:*]` or `[Name, ...]` marker blocks; the
  native workflow ships neither.
- Don't add fallback text to the readers. They return empty and the caller
  degrades visibly.
- Don't subscribe to `after_finish` to detect task completion.
- Don't partially merge `workflow.md` in update.
- Don't rely on sub-agents being unable to see SessionStart text; the
  `trellis-implement` agent's recursion guard states that dispatch instructions
  address the main session.

---

## Touching this contract

Update this spec when the header or heading contract changes, a reader changes
what it parses, `trellis update` changes how it treats `workflow.md`, a new
`task.json.status` writer appears, or a lifecycle event is added.
