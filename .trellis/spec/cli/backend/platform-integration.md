# Claude Code Installation Architecture

How Trellis installs into a project now that Claude Code is the only supported
host: the registry, the installed file set, the shared hooks, and the runtime
contracts those hooks depend on.

`PLATFORM_IDS` in `configurators/index.ts` holds one entry (`claude-code`), and
every derived list — managed directories, backup roots, configured-platform
detection, empty-dir cleanup — is computed from it. A file that only exists for
one host is written by `configurators/claude.ts`; anything shared between the
installer and the runtime hooks lives in `templates/shared-hooks/`.

---

## Architecture

- **Data registry**: `src/types/ai-tools.ts` — `AI_TOOLS` with `claude-code`
  (`configDir: ".claude"`, `cliFlag: "claude"`, `hasPythonHooks: true`,
  `templateContext: { cmdRefPrefix: "/trellis:", agentCapable: true, hasHooks: true }`).
- **Function registry**: `src/configurators/index.ts` — `PLATFORM_FUNCTIONS` has
  one entry, `"claude-code": { configure: configureClaude, collectTemplates: collectClaudeTemplates }`.
- **Configurator**: `src/configurators/claude.ts` — `collectClaudeTemplates()`
  is the single description of the file set; `configureClaude()` post-processes
  that map for the opt-in statusline and writes it.
- **Shared configurator helpers**: `src/configurators/shared.ts` — placeholder
  rendering, command/skill resolvers, template-map rendering and writing, shared
  hook collection. See `configurator-shared.md`.
- **Common templates**: `src/templates/common/` — commands (`start`,
  `continue`, `finish-work`), single-file skills (`before-dev`, `brainstorm`,
  `check`, `break-loop`, `update-spec`), and multi-file bundled skills
  (`trellis-channel`, `trellis-meta`, `trellis-session-insight`,
  `trellis-spec-bootstrap`).
- **Shared hooks**: `src/templates/shared-hooks/` — `session-start.py`,
  `inject-workflow-state.py`, `inject-subagent-context.py`. Distribution is
  driven by `SHARED_HOOKS_BY_PLATFORM`, which has one key.
- **Derived helpers**: `ALL_MANAGED_DIRS` (`[".trellis", ".claude"]`),
  `getConfiguredPlatforms()`, `isManagedPath()`, `isManagedRootDir()`,
  `getPlatformsWithPythonHooks()`.

Platform detection reads `.trellis/.template-hashes.json`, not the presence of a
native config directory: a platform counts only when a manifest key sits under
that platform's `configDir` and that path is in the platform's current template
map. A bare `.claude/` directory with no Trellis-owned files is not an install.

Retired platform directories live in `utils/managed-paths.ts`
(`RETIRED_PLATFORM_DIRS`). They are not installed by anything; the constant
exists so `trellis update` snapshots those roots before a retirement migration
removes files from them, and so empty-dir cleanup may run inside them.

---

## The installed file set

| Path | Source | Notes |
|------|--------|-------|
| `.claude/agents/trellis-{implement,check,research}.md` | `src/templates/claude/agents/` | Agent definitions, written as-is |
| `.claude/settings.json` | `src/templates/claude/settings.json` | Placeholder-resolved |
| `.claude/hooks/session-start.py` | `src/templates/shared-hooks/` | SessionStart |
| `.claude/hooks/inject-workflow-state.py` | `src/templates/shared-hooks/` | UserPromptSubmit |
| `.claude/hooks/inject-subagent-context.py` | `src/templates/shared-hooks/` | PreToolUse `Task` / `Agent` |
| `.claude/commands/trellis/{continue,finish-work}.md` | `src/templates/common/commands/` | `start` is filtered out — Claude is `agentCapable && hasHooks`, so SessionStart already injects the workflow overview |
| `.claude/skills/trellis-<name>/SKILL.md` | `src/templates/common/skills/` | Five workflow skills with YAML frontmatter |
| `.claude/skills/<bundled-skill>/**` | `src/templates/common/bundled-skills/` | Multi-file skills keep their own frontmatter and references |

`collectClaudeTemplates()` assembles that map from three calls:
`walkClaudeTemplateDir()` (agents + `settings.json`; the `commands/` and
`hooks/` subtrees of the template dir are skipped), `resolveCommands()` /
`collectSkillTemplates()` for the common templates, and
`collectSharedHooks(".claude/hooks", "claude")` for the three hook scripts.

`walkClaudeTemplateDir()` excludes build artifacts (`.js`, `.js.map`, `.d.ts`,
`.d.ts.map`, `.ts`, `__pycache__`) so a compiled `dist/` tree never leaks into a
user's project. Map keys are POSIX paths via `toPosix()`; keys become
`.template-hashes.json` keys, so a Windows-shaped key would split the manifest
by host OS.

### Opt-in statusline

`trellis init --with-statusline` is the one thing `collectClaudeTemplates()`
does not describe. `configureClaude()` post-processes the collected map before
its single write: it adds `.claude/hooks/statusline.py` and replaces the
`settings.json` entry through `injectStatusLine()` (parse → assign →
`JSON.stringify(null, 2) + "\n"`). The map is still the only description of the
default file set; the statusline is a post-processor, not a second installer.

That serialization has to match `preserveExistingClaudeStatusLine()` in
`commands/update.ts` byte for byte: update re-derives the expected
`settings.json` through the same parse/assign/stringify sequence, and a
different key position would make a fresh opted-in project report a phantom
`settings.json` change on its first `trellis update`. `test/configurators/platforms.test.ts`
names the file in `CONFIGURE_ONLY_PATHS` so the parity oracle expects exactly
one undescribed path.

---

## Adding or changing an installed file

1. **Shared content** — commands and single-file skills go in
   `src/templates/common/commands/` or `src/templates/common/skills/`, and reach
   `.claude/` through `resolveCommands()` / `resolveSkills()` /
   `collectSkillTemplates()`. No configurator edit is needed.
2. **Claude-only content** — agent definitions and hook config go in
   `src/templates/claude/`; `walkClaudeTemplateDir()` picks up `agents/*.md`
   and `settings.json` automatically.
3. **Hook scripts** — add the file under `src/templates/shared-hooks/`, extend
   `SharedHookName`, list it in `SHARED_HOOKS_BY_PLATFORM.claude`, and invoke it
   from `src/templates/claude/settings.json` (both halves are checked; see
   "Shared hooks" below).
4. **Placeholders** — `collectClaudeTemplates()` resolves them as it builds the
   map, and `configureClaude()` writes that same map, so init and update cannot
   disagree. A placeholder added to a template without going through the
   resolver makes `trellis update` report a diff on every run.
5. **Tests** — `test/configurators/platforms.test.ts` checks the file set
   against `configure` in both directions; `test/templates/claude.test.ts`
   checks `settings.json` content; `test/templates/shared-hooks.test.ts` checks
   the hook table and its registration. A bundled-skill reference must be
   asserted by name, because a missing third argument to `collectSkillTemplates()`
   ships zero bundled files while both paths still agree.

---

## Shared hooks: distribution and invocation

A hook script runs only when two independent things agree: the distribution
table puts the file on disk, and `settings.json` invokes it. Those cannot be
derived from one another, and a script on disk that nothing invokes looks
exactly like success — the file exists, the file-existence test passes, and the
feature does nothing.

### Signatures

```typescript
// templates/shared-hooks/index.ts
export type SharedHookName =
  | "session-start.py"
  | "inject-workflow-state.py"
  | "inject-subagent-context.py";
export type SharedHookPlatform = "claude";

export const SHARED_HOOKS_BY_PLATFORM: Record<
  SharedHookPlatform,
  readonly SharedHookName[]
>;

// configurators/shared.ts
export function collectSharedHooks(
  hooksPath: string,
  platform: SharedHookPlatform,
): Map<string, string>;
```

### Contracts

- `SharedHookPlatform` is a string union with one member, so a call site cannot
  pass a platform the table does not describe.
- Declaring a hook obliges `settings.json` to invoke `.claude/hooks/<hook>` on
  the matching event; a config that invokes an undeclared hook points at a file
  that will never exist on disk.
- `collectSharedHooks()` takes the same directory the config references. There
  is no cross-check beyond the substring test below, so a typo on one side is a
  test failure, not a runtime one.
- `statusLine` is not part of the default set. It is installed only through
  `--with-statusline`, from `templates/claude/hooks/statusline.py`.

### Validation and tests

`test/templates/shared-hooks.test.ts` asserts both directions: every declared
hook is invoked from `.claude/settings.json`, and no file in
`templates/shared-hooks/` is invoked without being declared. "Invoked" means a
non-`.md` file in the collected map contains `hooks/<hook-name>`; markdown is
excluded because reference tables name scripts without running them. The suite
also asserts that every hook name in the table resolves to a real file, so a
rename cannot turn the other assertions into no-ops.

The current wiring:

| Hook | Event | Matcher |
|------|-------|---------|
| `session-start.py` | `SessionStart` | `startup`, `clear`, `compact` |
| `inject-subagent-context.py` | `PreToolUse` | `Task`, `Agent` |
| `inject-workflow-state.py` | `UserPromptSubmit` | none |

---

## Active task resolution

Current-task state is session/window scoped. Every consumer — hook, script,
statusline — goes through `.trellis/scripts/common/active_task.py`; no consumer
reads `.trellis/.current-task` directly. Direct reads reintroduce multi-window
task pollution.

| Consumer | Surface |
|----------|---------|
| Python hooks and scripts | `common.active_task.resolve_active_task()` / `resolve_context_key()` |
| Existing Python callers | `common.paths.get_current_task()` / `get_current_task_abs()` / `get_current_task_source()` |

### Context-key precedence

As implemented in `active_task.py:resolve_context_key` (`:250-286`):

1. `TRELLIS_CONTEXT_ID` — explicit override for subprocesses.
2. From the hook payload: `session_id`, `sessionId`, or `sessionID`.
3. From the hook payload: `conversation_id` / `conversationId` / `conversationID`.
4. From the hook payload: `transcript_path` / `transcriptPath` / `transcript`
   when non-empty.
5. A verified platform-native session environment variable. The only name is
   `CLAUDE_CODE_SESSION_ID`, and the table is platform-scoped: a name only
   applies to the platform the resolver detected (`_iter_env_keys`).

There is no other path. Without one of these, `resolve_context_key()` returns
`None` and the caller degrades.

`_detect_platform()` reads the hook payload keys `_trellis_platform`,
`trellis_platform`, `platform`, `source`; with nothing to go on it returns
`"session"`, which yields an unprefixed context key. `_ENV_PLATFORM_ALIASES`
maps `claude-code` to `claude`, so a hook that names its host by id and
`task.py` reading the environment agree on one runtime filename.

The env table follows a provenance rule: every name records how it was checked,
and a name is never added by analogy with a neighbour. That rule, with the
four verification grades, is in `script-conventions.md` → "Session env var
names carry their provenance". The surviving entry records a live observation
in a Claude Code 2.1.221 bash child; `CLAUDE_SESSION_ID` was removed because it
was verified absent from that same environment.

### `CLAUDE_ENV_FILE`

Claude Code SessionStart hooks can append `export` lines to `CLAUDE_ENV_FILE`,
and later Bash tool calls in the conversation inherit them. `session-start.py`
appends `export TRELLIS_CONTEXT_ID=<context-key>` there so `task.py` sees the
session.

The append is deduped on the *last* matching line, not on "appears anywhere":
the shell applies later assignments over earlier ones, so an A → B → A switch
has to re-append. The value is `shlex.quote`d, the file is read with
`errors="replace"` (a non-UTF-8 byte would otherwise raise `UnicodeDecodeError`,
which is not an `OSError` and would escape the caller's guard), and every
`OSError` is swallowed so SessionStart continues. The helper is
`_last_context_key_export` (`shared-hooks/session-start.py:257`). Regression
coverage is `regression.test.ts` `[env-file-dedup]`.

`task.py start` has no hook stdin when it runs as a normal shell command. It
writes session-local state only when a context key is reachable — through
`TRELLIS_CONTEXT_ID`, through the inherited env-file export, or through the
platform-native environment variable. Without one it enters degraded mode: no
session pointer is written, `.trellis/.current-task` is not written, and
`task.json.status` may still move from `planning` to `in_progress`.

### Single-session fallback

`resolve_active_task(..., allow_single_session_fallback=True)` lets a caller
borrow the task from the only session file in `.trellis/.runtime/sessions/` when
exact context-key resolution misses (`_resolve_single_session_fallback`,
`active_task.py:413`). It refuses when the directory holds zero or two or more
session files, so two concurrent windows degrade rather than one inheriting the
other's pointer.

Today the only caller that opts in is `inject-subagent-context.py`, because a
sub-agent turn can arrive without the parent's session identity. Shell entry
points and hooks leave it at the default `False`.

---

## Sub-agent context injection (PreToolUse)

`inject-subagent-context.py` runs on `PreToolUse` for matcher `Task` and
`Agent`. It reads `tool_input.subagent_type`, keeps only
`trellis-implement` / `trellis-check` / `trellis-research`, and rewrites
`tool_input.prompt` with the role's context inlined.

### Contracts

- Task context order: jsonl entries (`implement.jsonl` or `check.jsonl`),
  then `prd.md`, then `design.md` if present, then `implement.md` if present.
  Research receives the resolved `Active task:` path and research context; it
  does not read implement/check manifests.
- Successful prompts for implement, check, and finish begin with
  `<!-- trellis-hook-injected -->`. Research prompts do not: research works
  without a task and the marker means "task context was injected".
- A task-required agent resolves through `resolve_active_task(...,
  allow_single_session_fallback=True)`. A child turn may arrive without the
  parent's session identity; borrowing the only live session file keeps the
  dispatch working, and the fallback refuses when 0 or 2+ session files exist.
- Output envelope is the Claude PreToolUse shape:

  ```json
  {"hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "allow",
    "updatedInput": {"...": "with prompt rewritten"}
  }}
  ```

  Any other `subagent_type`, a missing context, or a malformed payload exits 0
  with no output so the spawn proceeds untouched.

### Agent definitions

`trellis-implement.md` and `trellis-check.md` carry two blocks that pair with
the hook:

- **Recursion guard** — states that the reader is already the dispatched
  sub-agent, that any dispatch instruction in SessionStart context, breadcrumb,
  or `workflow.md` addresses the main session, and that further parallelism is a
  report-back item rather than a nested spawn.
- **Context loading protocol** — branches on the marker: present means context
  was injected; absent means read `Active task: <path>` from the dispatch
  prompt and load the jsonl entries and task artifacts directly. The fallback
  matters because the hook can be unavailable (hooks disabled, a resumed
  session, a fork distribution).

`regression.test.ts` `[issue-237]` asserts both agent templates carry the
guard heading; `test/templates/shared-hooks.test.ts` and the sub-agent suite
cover the marker and the PreToolUse envelope.

---

## Context injection limits

One implementation: `packages/cli/src/templates/shared-hooks/inject-subagent-context.py`.

### Signatures

- `common.config.get_context_injection_limits() -> dict[str, int]`
- `truncate_utf8(data: bytes, cap: int) -> bytes`
- `_is_binary_content(data: bytes) -> bool`

### Contracts

`.trellis/config.yaml` section (ships commented; defaults live in code):

```yaml
context_injection:
  max_file_bytes: 32768        # per implement.jsonl / check.jsonl referenced file
  max_artifact_bytes: 65536    # per task artifact (prd.md / design.md / implement.md)
  max_total_bytes: 131072      # whole payload; overflow degrades to index lines
```

- `0` disables that limit; negative or non-int values fall back to the default
  with a stderr warning.
- Notice strings (byte-frozen):
  - truncation: `\n[Trellis: truncated at {cap} bytes — read {path} for the full content]`
  - degradation: `[Trellis: not inlined (total context limit reached) — {path} ({size} bytes): {reason}]`
  - binary reference: `[Trellis: not inlined (binary file) — {path} ({size} bytes): {reason}]`
- Artifact reasons: `Requirements document` / `Technical design document` /
  `Execution plan document`.
- `=== path ===` headers and notices count toward `max_total_bytes`. Processing
  order is unchanged: jsonl entries first, then prd → design → implement.md.
- Truncation is UTF-8-safe: back off over continuation bytes and drop an
  incomplete lead byte.
- Referenced files are classified from bytes, not extensions. A NUL byte or
  invalid UTF-8 marks the file binary; binary bytes are never decoded or
  inlined, including when both caps are `0`. Only the binary-reference notice
  counts toward the budget.
- `task.py validate` emits non-blocking hygiene warnings: a code-file extension
  outside `.trellis/spec/`, `docs/`, `docs-site/`, or the task's own directory,
  and entries larger than `max_file_bytes`.

### Validation matrix

| Condition | Behavior |
|---|---|
| Referenced file unreadable | Skipped |
| File > `max_file_bytes` | Truncated + notice |
| Artifact > `max_artifact_bytes` | Truncated + notice |
| Next block would exceed `max_total_bytes` | Index line instead of content |
| NUL byte or invalid UTF-8 | Binary-reference notice only |
| Invalid config value | Default for that key + stderr warning |

### Tests

`packages/cli/test/scripts/context-injection-limits.integration.test.ts`
spawns the hook against a fixture matrix (at-cap, one over, UTF-8 straddle of
2- and 3-byte sequences, three-file total overflow, `0` disable, config
override, golden under-cap, validate warnings). `test/templates/trellis.test.ts`
asserts the `context_injection` section exists in the config template and is
fully commented.

---

## Planning artifacts and JSONL context

### Lifecycle

1. **Create** — `task.py create` writes `task.json` with `status = planning`,
   writes the default `prd.md`, and creates empty `implement.jsonl` /
   `check.jsonl` when a `.claude/` directory exists at the repo root
   (`_SUBAGENT_CONFIG_DIRS = (".claude",)` in `task_store.py`). Curation
   instructions are printed to the console, never written into the files.
2. **Plan** — the AI updates `prd.md`; complex tasks also get `design.md` and
   `implement.md`; spec/research references go into the jsonl manifests.
3. **Review / start** — `task.py start` is valid when the task's artifact gate
   is satisfied.
4. **Consume** — the PreToolUse hook reads context in the order jsonl → `prd.md`
   → `design.md` if present → `implement.md` if present.

### Row schema

- Placeholder row (`{"_example": "..."}`) — written by older Trellis versions.
  `task.py validate` rejects it; remediation is to delete the line or replace it
  with a curated row.
- Curated row: `{ "file": "<repo-relative-path>", "reason": "<one-line rationale>" }`.
  An optional `type: "directory"` marks a directory entry. Consumers ignore
  other fields; a row without `file` is skipped.

### Contracts

| Contract | Enforcer | Behavior |
|---|---|---|
| Task creation | `task_store.py` | Always creates `prd.md`; never creates `design.md` / `implement.md` |
| Lightweight gate | workflow-state / SessionStart / continue | PRD-only is valid for a clearly small task |
| Complex gate | workflow-state / SessionStart / continue | Requires `prd.md`, `design.md`, `implement.md` before `task.py start` |
| Empty-file tolerance | hook readers | Missing or empty jsonl still loads task artifacts |
| Context order | hook | jsonl → prd → design → implement |
| Archived self-references | `task_context.py` | Remap only exact `.trellis/tasks/<same-task-name>/...` references into the archive copy; other paths keep repo-root resolution |

Validation exits 1 on a placeholder row, a missing referenced file, or an
archived self-reference that is absent, traverses, or escapes the archive
directory. An empty jsonl exits 0 and `task.py list-context` prints
"(no curated entries yet)".

**Wrong** — treating file existence as readiness:

```python
def is_ready(task_dir: Path) -> bool:
    return (task_dir / "prd.md").is_file() and (task_dir / "implement.jsonl").is_file()
```

A lightweight PRD-only task and an incomplete complex task look identical, and a
seed-only jsonl is not curated context. The route depends on task intent,
artifact presence, and execution mode.

---

## Parent / child task tree

Use parent/child trees when a request contains several independently
verifiable deliverables. The hierarchy is about work structure and review
scope, not dependency scheduling.

```bash
python3 ./.trellis/scripts/task.py create "<title>" --description "<summary>" --slug <name> --parent <parent-dir>
python3 ./.trellis/scripts/task.py add-subtask <parent-dir> <child-dir>
python3 ./.trellis/scripts/task.py remove-subtask <parent-dir> <child-dir>
```

`create --parent` writes the child's `parent` field and appends the child
directory to the parent's `children`. `add-subtask` links two existing active
tasks and refuses a child that already has a different parent. `remove-subtask`
clears both sides. Archiving a child does not prune it from the parent; missing
active children count as completed. A dependency between children belongs in
each child's own planning artifacts, not in the tree.

---

## Workflow step detail loading

`.trellis/workflow.md` holds per-phase detail under `#### X.X` headings, with
variants in `[Platform Name, ...]` … `[/Platform Name, ...]` blocks.

```bash
python3 ./.trellis/scripts/get_context.py --mode phase                                   # Phase Index
python3 ./.trellis/scripts/get_context.py --mode phase --step 1.1                        # Step 1.1
python3 ./.trellis/scripts/get_context.py --mode phase --step 1.2 --platform claude-code  # filtered
```

`workflow_phase.py` maps a platform id to the label used in the markers
(`_PLATFORM_MARKER_LABELS = {"claude": "Claude Code"}`); matching is
case-insensitive and strips punctuation, so `claude-code` and `Claude Code`
both hit the Claude block. Lines outside any marker block are always kept.
`resolve_effective_platform()` accepts a config argument for signature
compatibility and reads nothing from it.

`get_context.py --mode phase` without `--step` returns the compact Phase Index
used by SessionStart. The filter is tolerant rather than strict: an unrecognised
platform name drops non-matching blocks without raising, and lines outside any
marker are always kept, so a project that carries an older `workflow.md` with
extra markers still gets a section rather than an error. That tolerance is why
`_PLATFORM_MARKER_LABELS` has to map the id to the exact label — a name that
does not match by punctuation-insensitive comparison silently yields an empty
section.

---

## Windows encoding

Every hook that prints JSON configures stdin/stdout/stderr for UTF-8 on
Windows. The default code page there (cp936, cp1252, …) raises
`UnicodeDecodeError` on the hook payload and `UnicodeEncodeError` on non-ASCII
output.

`session-start.py`, `inject-workflow-state.py`, and `inject-subagent-context.py`
each carry the same per-stream guard:

```python
if sys.platform.startswith("win"):
    import io as _io
    for _stream_name in ("stdin", "stdout", "stderr"):
        _stream = getattr(sys, _stream_name, None)
        if _stream is None:
            continue
        if hasattr(_stream, "reconfigure"):
            try:
                _stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass
        elif hasattr(_stream, "detach"):
            try:
                setattr(sys, _stream_name, _io.TextIOWrapper(_stream.detach(), encoding="utf-8", errors="replace"))
            except Exception:
                pass
```

`claude/hooks/statusline.py` carries its own copy for the same reason. Scripts
under `.trellis/scripts/` get the centralized version from
`common/__init__.py:configure_encoding()`.

`regression.test.ts` asserts the hook templates keep `ensure_ascii=False` at
their JSON output boundary. Each hook also guards the failure with a narrow
`except`, so a stream that refuses `reconfigure` cannot abort the hook.

---

## SessionStart payload

`session-start.py` emits compact orientation, not a copy of the reference
material:

```
<session-context>      fixed line about the session
<first-reply-notice>  one-time acknowledgment instruction (see below)
<migration-warning>   only when a legacy spec layout is detected
<current-state>       developer, git summary, active task
<trellis-workflow>    Phase Index with breadcrumb blocks, HTML comments, and standalone platform-marker lines stripped
<guidelines>          artifact read order + spec index paths
<task-status>         planning / in_progress status and artifact presence
<ready>               closing line
```

Order and content are pinned by `test/templates/shared-hooks.test.ts` (the
`<trellis-workflow>` block and the compact artifact guidance) and by
`regression.test.ts`, which asserts the `<guidelines>` and `<task-status>`
blocks and parses the emitted payload for the notice and update-hint lines.

### Size budget

Claude Code truncates `hookSpecificOutput.additionalContext` at roughly 20 KB;
past that it shows a ~2 KB preview and writes the rest to
`tool-results/hook-*-additionalContext.txt`, which no agent reads
proactively. Detailed workflow steps, task artifacts, and spec bodies are
therefore loaded on demand (`continue`, `get_context.py --mode phase`, the
PreToolUse hook), never inlined at SessionStart.

Measured on this repo with stdin `{"session_id":"t","source":"startup"}`:

| Block | Bytes |
|---|---:|
| `<session-context>` | 128 |
| `<first-reply-notice>` | 779 |
| `<current-state>` | 244 |
| `<trellis-workflow>` | 5860 |
| `<guidelines>` | 555 |
| `<task-status>` | 281 |
| `<ready>` | 104 |
| Whole `additionalContext` | 7963 |

When adding content, prefer a path or a one-action orientation over inline
reference text, and keep the total well inside the truncation threshold.

### Output schema

`session-start.py` emits the nested Claude shape plus a top-level mirror of the
same text:

```python
result = {
    "hookSpecificOutput": {
        "hookEventName": "SessionStart",
        "additionalContext": context_text,
    },
}
result["additional_context"] = context_text
```

Claude Code reads `hookSpecificOutput.additionalContext`. The mirror is kept
because `regression.test.ts` pins the emitted payload shape for existing
installs; dropping it is a payload change, not a cleanup.

### Adaptive first-reply notice

`<first-reply-notice>` sits near the top of the context and asks for a one-time
acknowledgment that SessionStart context loaded. The acknowledgment uses the
language of the user message that triggered the reply; if that message has no
clear natural language, an explicitly established project communication
language; otherwise exactly `Trellis SessionStart ✓`. It is emitted once per
session and never changes the language of the rest of the response. The
instruction must not hardcode a language, and the hook must not infer one from
OS locale, README frequency, or commit history.

### Update reminder

`session-start.py:_resolve_update_hint()` calls
`common.session_context.get_update_hint(repo_root, context_key)`, which returns
`"Trellis update available: {current} -> {latest}, run trellis update"` or
`None`. The hint is inserted as one line between the notice head and tail; with
no hint the notice is byte-identical to the plain constant.

- `context_key` is passed in, not re-resolved: the hook already read the
  session id from hook stdin, which is more reliable than the environment-only
  fallback chain.
- The once-per-session marker is `.trellis/.runtime/update-check-{safe_key}.marker`
  with the key truncated to 160 chars. Without a context key the marker falls
  back to `TERM_SESSION_ID` then `ppid-{n}` — window-scoped, which is why the
  key is threaded through.
- The marker is written before the version comparison, so a probe that finds no
  update costs one `trellis --version` per session rather than one per turn.
- A missing scripts directory, an import error, or any exception while probing
  leaves the payload untouched.

Regression coverage is `regression.test.ts` `[session-update-hint]`, asserted
against the rendered payload rather than the helper's return value.

---

## Per-turn breadcrumb (UserPromptSubmit)

`inject-workflow-state.py` runs on every prompt and emits a short
`<workflow-state>` block with the active task and the expected flow. It exists
because SessionStart fires once; after a long conversation the orientation can
fall out of context and the AI forgets the active task.

### Source of truth

Breadcrumb bodies live in `.trellis/workflow.md` as
`[workflow-state:STATUS]...[/workflow-state:STATUS]` blocks, parsed with
`[workflow-state:([A-Za-z0-9_-]+)]\s*\n(.*?)\n\s*[/workflow-state:\1]`. STATUS
is read from `task.json.status`, and the charset accepts custom hyphenated
statuses such as `in-review`.

The script holds no fallback text. When `workflow.md` is missing or a tag is
absent, `build_breadcrumb()` emits the header plus
`Refer to workflow.md for current step.` A generic line the user can see and
fix beats a hidden mirror that drifts from the markdown.

The full status-writer table, pseudo-statuses, reachability, and lifecycle
events are owned by `workflow-state-contract.md`; do not restate them here. One
rule from that contract belongs with the hook itself: a re-grounding hook emits
something every turn, because a silent exit on "nothing to say" removes the
reminder exactly when a new topic starts. Only a missing `.trellis/` — not a
Trellis project at all — is a legitimate no-op.

### Skip keyword

`prompt_injection.skip_keyword` (default `no-trellis`) mutes the breadcrumb for
that turn only: the hook exits 0 with empty stdout before resolving the task or
reading files. Matching is case-insensitive with
`(?<![\w-])<keyword>(?![\w-])`, so `no-trellisfoo` and `foo-no-trellis` do not
match while `path/no-trellis.md` does. A quoted empty string disables the
escape hatch. The keyword applies to this hook only; SessionStart and
sub-agent context injection ignore it.

### CWD robustness

The hook walks up from CWD with `find_trellis_root()` until it finds
`.trellis/`, so it works from a subdirectory or a drifted sub-agent CWD.

---

## Bootstrap and joiner tasks

`trellis init` generates a first-session task from checkout state:

| `.trellis/` exists? | `.trellis/.developer` exists? | Task |
|---|---|---|
| no | n/a | `00-bootstrap-guidelines` (creator flow) |
| yes | no | `00-join-<slug>` (joiner flow) |
| yes | yes | none (no-op) |

`.trellis/.developer` is the per-checkout signal because it is gitignored
(`gitignore.txt`), so a fresh clone starts without it and the first `init`
writes it. `workspace/<name>/` cannot serve that role: it is committed, so a
clone already has it.

### Two wiring points

`init()` has two paths that reach the end of initialization:

1. **Main dispatch** — after `createWorkflowStructure` +
   `init_developer.py`, reached when this is a first init or
   `--force` / `--skip-existing` is set.
2. **`handleReinit`** — reached when `.trellis/` exists and the user runs the
   default `trellis init --user <name>`; `init()` returns through
   `handleReinit` before main dispatch.

Both capture `.developer` existence *before* `init_developer.py` runs and use
that snapshot to decide whether joiner generation applies. Integration tests
that always pass `force: true` exercise only path 1, so at least one test must
run init without it.

---

## Common mistakes

### Template placeholder not resolved in collectTemplates

Symptom: `trellis update` reports the same `settings.json` or hook file as
changed on every run.

Cause: `collectClaudeTemplates()` puts a raw template into the map without
`resolvePlaceholders()`, while `configureClaude()` resolves it before writing.

Fix: resolve the placeholder where the map entry is created. Because the map is
the single description, init and update then agree by construction. The
separate `python3` → `python` literal rewrite is applied by
`renderTemplateMap()` on both paths, so that half cannot drift.

### Template listed in update but not created by init

Symptom: `trellis update` finds a "new file" on a freshly initialized project.

Cause: `collectTemplateFiles()` in `update.ts` names a file that `init` never
creates.

Fix: every listed file must be created during `init`. Files that are
project-specific do not belong in the update template list.

### Init-time settings.json injection serialized differently from update's preservation

Symptom: the first `trellis update` on a `--with-statusline` project rewrites
`.claude/settings.json` with zero actual changes.

Cause: init injected the key at a hand-picked position, update's preservation
step appends it. Key order is part of the content.

Fix: both paths use the same parse → assign → `stringify(null, 2)` sequence, and
a regression test asserts byte identity rather than deep equality.

### Project-type-conditional content not gated in init or update

Symptom: a backend-only project gets frontend spec stubs; deleting them and
running update recreates them.

Cause: `createSpecTemplates()` ignored `projectType`, and `collectTemplateFiles()`
included both spec sets unconditionally.

Fix: `"backend"` creates guides + backend, `"frontend"` guides + frontend,
`"fullstack"` / `"unknown"` both. Update gates each set on whether the
directory exists on disk.

### `__pycache__` in the template hooks directory

Symptom: `EISDIR: illegal operation on a directory, read` while reading the
template hooks directory.

Cause: running a hook script from `src/templates/` creates `__pycache__/`
there, and the directory walk treats it as a file entry.

Fix: delete the cache directory; run hooks from a temp copy or the installed
project copy. The Claude template walk excludes `__pycache__`, and
`copy-templates.js` skips it too, but the source tree should stay clean.

### Added an init-time trigger but forgot the `handleReinit` path

Symptom: the trigger fires with `--force` / `--skip-existing` or on an empty
directory, but the default `trellis init --user <name>` on an existing checkout
does nothing.

Fix: wire the trigger into both paths described in "Bootstrap and joiner tasks"
and capture pre-init filesystem state in each.

---

## Related specs

- `configurator-shared.md` — helper roster and the template-map contract.
- `script-conventions.md` — Python script standards, the byte-identical script
  trees, and the env-var provenance rule.
- `commands-platforms.md` — `trellis platforms` output.
- `commands-uninstall.md`, `uninstall-scrubbers.md` — the inverse operation.
- `workflow-state-contract.md` — breadcrumb parser, status writers, reachability.
