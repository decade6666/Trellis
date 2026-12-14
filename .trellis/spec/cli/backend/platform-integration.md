# Claude Code Installation Architecture

How Trellis installs into a project now that Claude Code is the only supported
host: the registry, the installed file set, the one shared hook, and the runtime
contracts it depends on.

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
- **Common templates**: `src/templates/common/` — commands (`continue`,
  `finish-work`), single-file skills (`brainstorm`, `check`, `break-loop`,
  `update-spec`), and multi-file bundled skills (`trellis-channel`,
  `trellis-meta`, `trellis-relay`, `trellis-session-insight`,
  `trellis-spec-bootstrap`).
- **Shared hooks**: `src/templates/shared-hooks/` — `session-start.py` only.
  Distribution is driven by `SHARED_HOOKS_BY_PLATFORM`, which has one key and
  one hook.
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
| `.claude/agents/trellis-{implement,research}.md` | `src/templates/claude/agents/` | Agent definitions, written as-is |
| `.claude/settings.json` | `src/templates/claude/settings.json` | Placeholder-resolved; `SessionStart` is the only hook event |
| `.claude/hooks/session-start.py` | `src/templates/shared-hooks/` | `SessionStart`, on `startup` / `clear` / `compact` |
| `.claude/commands/trellis/{continue,finish-work}.md` | `src/templates/common/commands/` | `start` is filtered out — SessionStart already injects the Phase Index |
| `.claude/skills/trellis-<name>/SKILL.md` | `src/templates/common/skills/` | Four workflow skills with YAML frontmatter |
| `.claude/skills/<bundled-skill>/**` | `src/templates/common/bundled-skills/` | Multi-file skills keep their own frontmatter and references |

`collectClaudeTemplates()` assembles that map from three calls:
`walkClaudeTemplateDir()` (agents + `settings.json`; the `commands/` and
`hooks/` subtrees of the template dir are skipped), `resolveCommands()` /
`collectSkillTemplates()` for the common templates, and
`collectSharedHooks(".claude/hooks", "claude")` for the one hook script.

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
export type SharedHookName = "session-start.py";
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

No current caller passes `True`; the option stays for a sub-agent turn that
arrives without the parent's session identity. Shell entry points and hooks
leave it at the default `False`.

---

## Sub-agent context

There is no sub-agent context hook. The `trellis-implement` agent loads its own
context from the dispatch prompt:

1. The dispatch prompt starts with `Active task: <task dir>`.
2. The agent reads `<task dir>/prd.md`, then `design.md` / `implement.md` if
   present.
3. The agent reads the relevant `.trellis/spec/<package>/<layer>/index.md` and
   follows its Pre-Development Checklist.

The agent definition carries a recursion guard (it is already the dispatched
sub-agent) and a "stay in your slice" rule. The main session names the files or
slice the agent owns; nothing is injected into the prompt by a hook.

`trellis-check` was removed as an agent. The `trellis-check` **skill** remains a
short final-review checklist for the main session. `trellis-before-dev` was
folded into `trellis-implement`'s own reading step.

---

## Planning artifacts

`task.py create` writes `task.json` (`status = planning`) and the default
`prd.md`. It does not create `design.md`, `implement.md`, or any `*.jsonl`.

Planning artifacts are chosen by task size:

- small — no task, or a task with only `prd.md`.
- medium — `prd.md` with goal and acceptance.
- large — `prd.md`, plus `design.md` / `implement.md` when they help
  implementers coordinate.

`task.py start` does not gate on artifact presence. The implementer reads
`prd.md`, then `design.md` / `implement.md` if present. There is no seed-only
gate and no `--allow-empty-context` flag.

### JSONL manifests

`implement.jsonl` / `check.jsonl` are no longer seeded by `task.py create`, and
no hook reads them. The `add-context` / `validate` / `list-context` subcommands
remain for projects that keep their own curated rows:

- Curated row: `{ "file": "<repo-relative-path>", "reason": "<one-line rationale>" }`.
  An optional `type: "directory"` marks a directory entry. A row without `file`
  is skipped.
- Placeholder row (`{"_example": "..."}`) — written by older Trellis versions.
  `task.py validate` rejects it; delete the line or replace it with a curated
  row.
- Validation exits 1 on a placeholder row, a missing referenced file, or an
  archived self-reference that is absent, traverses, or escapes the archive
  directory.
- `task.py validate` prints non-blocking hygiene warnings: a code-file extension
  outside `.trellis/spec/`, `docs/`, `docs-site/`, or the task's own directory,
  and an entry larger than `context_injection.max_file_bytes` (from
  `.trellis/config.yaml`; `0` disables the size warning).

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

`.trellis/workflow.md` holds per-phase detail under `#### N.M` headings. Current
`workflow.md` has no platform marker blocks; the reader keeps a tolerant filter
for older user files.

```bash
python3 ./.trellis/scripts/get_context.py --mode phase                                   # Phase Index
python3 ./.trellis/scripts/get_context.py --mode phase --step 1.1                        # Step 1.1
python3 ./.trellis/scripts/get_context.py --mode phase --step 1.1 --platform claude      # filtered
```

`workflow_phase.py` maps the one platform id to the label used in markers
(`_PLATFORM_MARKER_LABELS = {"claude": "Claude Code"}`); matching is
case-insensitive and strips punctuation, so `claude-code` and `Claude Code`
both hit a Claude block. Lines outside any marker block are always kept.
`resolve_effective_platform()` accepts a config argument for signature
compatibility and reads nothing from it.

`get_context.py --mode phase` without `--step` returns the compact Phase Index
that SessionStart injects. The filter is tolerant rather than strict: an
unrecognised platform name drops non-matching blocks without raising, and lines
outside any marker are always kept, so a project that carries an older
`workflow.md` with extra markers still gets a section rather than an error.
`--platform` is optional; without it the content is unfiltered. The full contract
is in `workflow-state-contract.md`.

---

## Windows encoding

Every hook that prints JSON configures stdin/stdout/stderr for UTF-8 on
Windows. The default code page there (cp936, cp1252, …) raises
`UnicodeDecodeError` on the hook payload and `UnicodeEncodeError` on non-ASCII
output.

`session-start.py` carries the per-stream guard:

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

`regression.test.ts` asserts the hook template keeps `ensure_ascii=False` at
its JSON output boundary. The hook also guards the failure with a narrow
`except`, so a stream that refuses `reconfigure` cannot abort the hook.

---

## SessionStart payload

`session-start.py` emits compact orientation, not a copy of the reference
material:

```
<session-context>     optional "Update:" line, the current task, and spec index paths
<trellis-workflow>    the Phase Index, with legacy tag blocks / HTML comments / marker lines stripped
```

That is the whole output. There is no first-reply notice, migration warning, git
summary, guidelines block, task-status block, or closing line; the hook reads
the active task status, the spec index list, and the optional update hint only.

Order and content are pinned by `test/templates/shared-hooks.test.ts` (the
`<trellis-workflow>` block) and by `regression.test.ts`, which parses the
emitted payload for the task line, spec indexes, and update-hint line.

### Size budget

Claude Code truncates `hookSpecificOutput.additionalContext` at roughly 20 KB;
past that it shows a ~2 KB preview. The hook targets 4 KB. Detailed workflow
steps, task artifacts, and spec bodies load on demand (`get_context.py --mode
phase`, the `trellis-implement` agent reading the task dir), never at
SessionStart.

Measured on this repo with stdin `{"session_id":"t","source":"startup"}` and no
active task: about 2 KB of stdout. Most of it is the Phase Index inside
`<trellis-workflow>`.

When adding content, prefer a path or a one-action orientation over inline
reference text.

### Output schema

`session-start.py` emits only the nested Claude shape:

```python
result = {
    "hookSpecificOutput": {
        "hookEventName": "SessionStart",
        "additionalContext": context_text,
    },
}
```

Claude Code reads `hookSpecificOutput.additionalContext`. The top-level
`additional_context` mirror from older releases is gone.

### Update reminder

`session-start.py:_resolve_update_hint()` calls
`common.session_context.get_update_hint(repo_root, context_key)`, which returns
`"Trellis update available: {current} -> {latest}, run trellis update"` or
`None`. The hint is one `Update:` line inside `<session-context>`; with no hint
the block is byte-identical to the plain constant.

- `context_key` is passed in, not re-resolved: the hook already read the
  session id from hook stdin, which is more reliable than the environment-only
  fallback chain.
- The once-per-session marker is `.trellis/.runtime/update-check-{safe_key}.marker`
  with the key truncated to 160 chars. Without a context key the marker falls
  back to `TERM_SESSION_ID` then `ppid-{n}` — window-scoped, which is why the
  key is threaded through.
- The marker is written before the version comparison, so a probe that finds no
  update costs one version check per session.
- A missing scripts directory, an import error, or any exception while probing
  leaves the payload untouched.

Regression coverage is `regression.test.ts`, asserted against the rendered
payload rather than the helper's return value.

---

## Removed injection surfaces

The `UserPromptSubmit` and `PreToolUse` hooks were deleted. `.claude/settings.json`
now registers `SessionStart` only. `trellis update` scrubs stale entries that
still point at the deleted scripts from `.claude/settings.json`; see
`commands-update.md`.

The per-turn breadcrumb (`inject-workflow-state.py`) and its skip-keyword
config (`prompt_injection.skip_keyword`) are gone. `prompt_injection` no longer
affects anything.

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
- `workflow-state-contract.md` — workflow.md header contract, readers, status
  writers, lifecycle events.
