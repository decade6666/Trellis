# `tl mem` — AI Session Memory (Claude Code only)

How Trellis indexes, searches, and extracts dialogue from on-disk Claude Code
session files.

The retrieval engine lives in `@mindfoldhq/trellis-core/mem` (`packages/core/src/mem/`);
`packages/cli/src/commands/mem.ts` is a thin CLI wrapper over it. See "Package
boundary" below before "Subcommand surface".

> **Scope**: this fork is Claude Code only. The Codex, Devin CLI, Grok,
> OpenCode, Pi Agent, and ZCode adapters were retired together with their
> platform configurators; `MEM_SOURCE_KINDS` is `["claude"]`.

---

## Overview

`tl mem` is an offline reader over **local Claude Code session stores**. It does
not attach to running CLIs or talk to any remote service — it parses the files
Claude already drops on disk:

| Platform    | Session root                                    |
| ----------- | ----------------------------------------------- |
| Claude Code | `~/.claude/projects/<sanitized-cwd>/<id>.jsonl` |

For every session, `mem` can: list metadata (id / cwd / time), grep cleaned
dialogue across all of them, drill into a single session for a token-budgeted
context window around hits, or dump full cleaned dialogue. The cleaned form
strips Trellis injection tags so search hits aren't dominated by
session-start preamble.

The retrieval domain does **not** depend on the rest of the Trellis runtime (no
`configurators/`, no Python scripts) and does **not** depend on the CLI: it uses
only `node:fs / node:path / node:os` and is free of `zod`, `console.*`, and
`process.exit`. The CLI exposes it through a single `runMem(args)` entry point
invoked from the `trellis` Commander wire.

> **Audience for this spec**: contributors extending `mem` — new subcommands,
> new flags, or changes to the Claude reader. The goal is to keep the cleaning
> pipeline, filtering semantics, and ranking heuristics consistent.

---

## Package boundary

`mem` is split between `@mindfoldhq/trellis-core` and the CLI. See
`trellis-core-sdk.md` for the general rule; the `mem`-specific split:

**Core owns** (`packages/core/src/mem/`, public surface at the
`@mindfoldhq/trellis-core/mem` subpath — **not** the root barrel):

- the persisted-session reader for Claude Code (`adapters/claude.ts`)
- search, relevance scoring, excerpt selection (`search.ts`)
- dialogue cleaning (`dialogue.ts`), filtering (`filter.ts`)
- dialogue-context extraction (`context.ts`), brainstorm-phase slicing
  (`phase.ts`), project aggregation (`projects.ts`)
- the orchestration entry points (`sessions.ts`), `searchMemSessions`,
  `readMemContext`, `extractMemDialogue`, `listMemProjects`, plus their
  input/output types and `MemSessionNotFoundError`
- the platform dispatch table (`platforms.ts`) and low-level JSONL / path
  helpers under `packages/core/src/mem/internal/` (private — the CLI must not
  deep-import them)

**CLI owns** (`packages/cli/src/commands/mem.ts`):

- `runMem`, argv parsing (`parseArgv`), and CLI flag → `MemFilter` translation
- terminal rendering: `printSessions`, `shortDate`, `shortPath`, row formatting
- `--json` output shaping (preserving the stable JSON field names)
- `process.exit` codes and `die`

The CLI imports core through the public subpath only:

```ts
import { searchMemSessions } from "@mindfoldhq/trellis-core/mem";
```

Core search/context/extract results carry a `warnings` array. List/projects
preserve their array return types and accept an optional `onWarning` sink. The
CLI decides how to print warnings and what exit code to use; core never prints
or exits.

---

## Subcommand surface

Entry point: `commands/mem.ts:runMem` dispatches on `argv.cmd` after
`commands/mem.ts:parseArgv`, then calls the matching core `@mindfoldhq/trellis-core/mem`
API and renders the result. The cross-cutting `--platform / --since / --until /
--cwd / --global / --limit` flags are parsed by the CLI and translated into a
core `MemFilter`.

| Subcommand               | Function                      | Purpose                                                                                                                                                            |
| ------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `list`                   | `commands/mem.ts:cmdList`     | List session metadata sorted by recency, capped at `--limit` (default 50). Default subcommand when none given.                                                     |
| `search <kw>`            | `commands/mem.ts:cmdSearch`   | Multi-token AND grep over cleaned dialogue across all matching sessions; ranks by weighted relevance score; emits per-session excerpts.                            |
| `context <id>`           | `commands/mem.ts:cmdContext`  | Drill-down on a single session: top-N hit turns + N turns of context on either side, char-budgeted. With no `--grep`, returns the first N turns (session opening). |
| `extract <id>`           | `commands/mem.ts:cmdExtract`  | Dump full cleaned dialogue for one session; `--grep` filters turns by AND-substring.                                                                               |
| `projects`               | `commands/mem.ts:cmdProjects` | Aggregate distinct cwds with last-active timestamp + per-platform counts. AI uses this as a directory of project paths before picking a `--cwd` for `search`.      |
| `help` / `--help` / `-h` | `commands/mem.ts:cmdHelp`     | Print full flag reference.                                                                                                                                         |

### Flags

Cross-cutting (`buildFilter`):

| Flag                     | Default         | Notes                                                                                                                                                                |
| ------------------------ | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--platform claude\|all` | `all`           | Validated by the CLI against the `MemSourceFilter` union (hand-written guard, no zod). Unknown value (including every retired platform) → exit 2.                    |
| `--since YYYY-MM-DD`     | none            | Inclusive lower bound. Parsed by `new Date(value)`; invalid → exit 2.                                                                                                |
| `--until YYYY-MM-DD`     | none            | Inclusive upper bound; parser appends `T23:59:59.999Z` so a date string covers the whole UTC day.                                                                    |
| `--cwd <path>`           | `process.cwd()` | Project scope. Resolved with `path.resolve`. Combined with `--global` → `--global` wins.                                                                             |
| `--global`               | off             | Drops cwd scoping (`f.cwd = undefined`).                                                                                                                             |
| `--limit N`              | `50`            | Cap on output rows. Internally bumped to `1_000_000` for `search` candidate gathering and `findSessionById` so the limit only controls _display_, not search recall. |

Subcommand-specific:

| Flag            | Subcommands          | Default               | Notes                                                                                                                                     |
| --------------- | -------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `--grep KW`     | `extract`, `context` | none                  | Multi-token AND. `extract` filters turns by substring; `context` ranks turns and shows top hits. Required-non-empty for `context --grep`. |
| `--turns N`     | `context`            | `3`                   | Number of hit turns to surface.                                                                                                           |
| `--around M`    | `context`            | `1`                   | Turns of context on either side of each hit; deduped via `Set`.                                                                           |
| `--max-chars N` | `context`            | `6000` (~1500 tokens) | Total char budget. Per-turn cap is `floor(N/2)`; turns exceeding it are head-truncated with `…[+X chars]`.                                |
| `--json`        | all                  | off                   | Machine-readable output for AI consumption.                                                                                               |

---

## Platform indexing

The Claude adapter lives in `packages/core/src/mem/adapters/claude.ts` and
exports three dialogue functions plus its phase collector:

| Platform | List                                             | Extract                 | Search         | Phase collector               |
| -------- | ------------------------------------------------ | ----------------------- | -------------- | ----------------------------- |
| Claude   | `core/mem/adapters/claude.ts:claudeListSessions` | `claudeExtractDialogue` | `claudeSearch` | `collectClaudeTurnsAndEvents` |

`core/mem/platforms.ts:MEM_PLATFORMS` is the one descriptor table.
`core/mem/sessions.ts:listAll` fans out over `MEM_SOURCE_KINDS` and merges
results sorted by `updated ?? created` descending; the same module's
`extractDialogue` / `searchSession` helpers dispatch through `MEM_PLATFORMS` on
`s.platform`.

### Claude Code

- **Layout**: `~/.claude/projects/<sanitized-cwd>/<sessionId>.jsonl`. The cwd is
  sanitized as `cwd.replace(/[/\\:_.]/g, "-")` — every path separator, drive
  colon, `_`, and `.` becomes `-`. When `--cwd` is set, `mem` resolves the
  single project directory directly; if that derived dir does not exist (a
  future Claude naming-scheme change), it falls back to scanning every project
  dir and applies the per-session `sameProject` check so a scope miss never
  silently returns 0.
- **Index**: when present, `<projectDir>/sessions-index.json` provides
  `cwd / created / title` per session id, saving a JSONL scan. Missing fields
  fall back to scanning the first 100 events (`findInJsonl`) for a `cwd`, then
  the very first event (`readJsonlFirst`) for a creation timestamp.
- **Updated**: `fs.statSync(filePath).mtime`.
- **Cleaning** (`core/mem/adapters/claude.ts:claudeExtractDialogue`):
  - User turns: `type === "user"` AND `message.role === "user"` AND
    `content` is a string (Array content = tool_result, dropped).
  - Assistant turns: `type === "assistant"` AND `message.role === "assistant"`
    AND `content` is array of blocks; only `block.type === "text"` blocks kept.
    `thinking` and `tool_use` blocks dropped wholesale.
  - **Compaction**: when a `user` event has `isCompactSummary === true`, the
    pre-compact turns are kept in the pool and a `[compaction boundary]` marker
    turn (carrying the summary text as marker content) is inserted at that
    point. Claude keeps writing to the same file, so replacing the earlier turns
    would lose searchable history; the marker keeps the boundary visible while
    the summary is excluded from search scoring (see `DialogueTurn.kind`).

---

### `SessionInfo` contract

List functions emit items conforming to the `MemSessionInfo` type
(`core/mem/types.ts`):

| Field      | Required     | Source                                                |
| ---------- | ------------ | ----------------------------------------------------- |
| `platform` | yes          | always `"claude"`                                     |
| `id`       | yes          | session id (the JSONL filename minus `.jsonl`)        |
| `title`    | optional     | Claude index `title`                                  |
| `cwd`      | optional     | Claude index `cwd`, else first event carrying a `cwd` |
| `created`  | optional ISO | Claude index `created`, else first-event timestamp    |
| `updated`  | optional ISO | `fs.statSync(file).mtime`                             |
| `filePath` | yes          | absolute path to the session JSONL                    |

---

## Filtering & overlap semantics

The single most important invariant in `mem.ts`:

> **Sessions are filtered by interval overlap, not by single-point `created` comparison.**

### `inRange` vs `inRangeOverlap`

| Helper                              | Semantics                                                                                      | Use site                                               |
| ----------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `core/mem/filter.ts:inRange`        | Single-point: `f.since ≤ t ≤ f.until`. Pass-through if `iso` undefined or unparseable.         | Internal-only; **not used for session list filtering** |
| `core/mem/filter.ts:inRangeOverlap` | Interval: keep iff session lifetime `[start, end]` overlaps query window `[f.since, f.until]`. | Used by `claudeListSessions`                           |

### Why overlap is mandatory

Long-lived sessions cross day boundaries. A Claude session created on 2026-04-01
but still receiving messages on 2026-04-05 must show up under
`--since 2026-04-03`. With single-point `inRange(created, f)` it would be
silently dropped despite being demonstrably active inside the window. Audit
trail: `task.05-08-mem-since-cross-day-filter`.

**Rule**: when touching the list filter, both `start` and `end` go through
`inRangeOverlap`. Never short-circuit on a single timestamp. If a session only
exposes one timestamp, pass it as both `start` and `end` — `inRangeOverlap` is
defined to handle that degenerate case.

### `sameProject` semantics

`core/mem/filter.ts:sameProject` returns true iff target is undefined (no scope),
or if `path.resolve(sessionCwd) === path.resolve(target)`, or if the session
cwd is a descendant directory (`startsWith(target + sep)`). Sessions whose cwd
is unknown are dropped under cwd scoping but kept under `--global`.

---

## Cleaning pipeline

Before any search or display, raw turn text passes through:

1. **`core/mem/dialogue.ts:stripInjectionTags`** — case-insensitive removal of
   `<tag>...</tag>` blocks for every entry in `INJECTION_TAGS`. Also strips
   AGENTS.md preamble (`^# AGENTS\.md instructions for...` until the next
   blank-line + capital/CJK boundary). Collapses runs of `\n` to `\n\n` and
   trims.
2. **`core/mem/dialogue.ts:isBootstrapTurn`** — applied AFTER tag stripping. Drops
   the entire turn when:
   - `cleaned.startsWith("# AGENTS.md instructions for")`, OR
   - `originalLength > 4000` AND `cleaned` begins with `<INSTRUCTIONS>` (case
     insensitive). The size threshold avoids false-dropping a tiny user reply
     that happens to start with `<INSTRUCTIONS>`.
3. **Compaction handling** — Claude `isCompactSummary` events insert a
   `[compaction boundary]` marker (see the Claude section above).

### Why the pipeline matters for search

Once turns are cleaned, search reduces to **multi-token AND substring matching
on lowercased text** — `searchInDialogue` does not need a tokenizer or stemmer.
The cleaning pipeline is what makes plain `String.prototype.includes` viable:
Trellis injection tags would otherwise dominate every match.

If you need to add a new injection tag (e.g. a new Trellis hook adds
`<my-new-tag>`), append it to the `INJECTION_TAGS` array and add a fixture-based
test. Do not write ad-hoc stripping logic; the tag list is shared.

`INJECTION_TAGS` currently covers:

```
system-reminder, task-status, ready, current-state, workflow,
workflow-state, guidelines, instructions, command-name, command-message,
command-args, local-command-stdout, local-command-stderr,
permissions instructions, collaboration_mode, environment_context,
auto_compact_summary, user_instructions
```

---

## Search relevance scoring

`core/mem/search.ts:searchInDialogue` returns a `SearchHit` with per-role hit
counts and excerpts. `core/mem/search.ts:relevanceScore` is the ranker:

```
score(hit) = (3 * user_count + asst_count) / total_turns
```

### Weight rationale

- **User hits weighted ×3**: the user's own words anchor topic intent. An
  assistant repeating "session insight" twenty times in elaboration scores
  lower than the user mentioning it twice — assistant elaboration is downstream
  of what the user actually cared about.
- **Normalized by `total_turns`**: a tight 18-hit short session must outrank a
  sprawling 58-hit long session. Without normalization, every long session
  would dominate.

### Tie-breaking (`cmdSearch`)

```
1. score (descending)
2. raw count (descending)
3. updated ?? created (descending) — recency
```

### Excerpt selection

Within a turn, hit positions are scored by:

1. **Coverage** — distinct query tokens visible in the chunk (descending).
2. **Anchor rarity** — `1 / tokenFreq[anchorToken]` (descending). A chunk
   anchored on the rarest matching token best signals where the user actually
   talked about the topic; chunks anchored on common tokens (project name,
   "the") are mostly noise.
3. **Earliest start** — final stable tie-break.

Chunks come from `core/mem/search.ts:chunkAround` — paragraph-aligned by `\n\n`
on either side of the hit, falling back to a centered char window if the
natural paragraph exceeds `maxChars` (default `400`). Truncation is reported
via the `truncated` flag and surfaces as leading / trailing `…` in the snippet.

User-role excerpts are emitted **before** assistant excerpts in the final list
(see the `[...userExcerpts, ...asstExcerpts]` concatenation in
`searchInDialogue`). With `maxExcerpts = 3` (default), a turn with three user
hits and ten assistant hits will surface only user excerpts.

### Chunk dedup

`seenStarts` set prevents adjacent hit positions inside the same paragraph
from generating multiple overlapping excerpts. Two hits in one paragraph
collapse to one chunk.

---

## Boundaries — what `mem.ts` does NOT do

- **No live process attach**: only reads files already on disk. Sessions
  in-flight may be partially indexed (the JSONL is append-only, so reads are
  consistent at line granularity).
- **No global cross-cwd implicit search**: by default everything is cwd-scoped
  to `process.cwd()`. Cross-project queries require explicit `--global` or the
  `projects` subcommand to discover other cwds first.
- **No write path**: `mem` never modifies session files, indexes, or any other
  state. It is a strict reader.
- **No transitive dependency on Trellis runtime**: `core/mem/` does not import
  from `configurators/`, `migrations/`, `templates/`, or `.trellis/scripts`,
  and does not depend on the CLI package. It uses only
  `node:fs / node:path / node:os` — no `zod`, no `console.*`, no
  `process.exit`. There are no SQLite-based readers any more (the retired
  ZCode / Devin / OpenCode adapters carried the only SQLite machinery).
- **No sub-agent child merging**: only OpenCode populated a native `parent_id`,
  and its adapter is retired. `MemSessionInfo` no longer carries `parent_id`,
  `searchMemSessions` no longer takes `includeChildren`, and `readMemContext`
  no longer merges children.

---

## Search index gaps (known limitations)

`mem search` / `mem extract --grep` / `mem context --grep` operate on the
**cleaned dialogue text only** — user messages plus assistant `text` blocks,
post-`stripInjectionTags`. The following raw-JSONL fields are deliberately
excluded from the search index:

| Excluded field                              | Where it lives                              | Example value the index misses                 |
| ------------------------------------------- | ------------------------------------------- | ---------------------------------------------- |
| `tool_use.name`                             | Claude assistant blocks (`type:"tool_use"`) | `"Skill"`, `"Bash"`, `"Read"`                  |
| `tool_use.input.*`                          | same                                        | `{"skill":"res-literature-search","args":"…"}` |
| `tool_use.id`                               | same                                        | `toolu_01XYZ…`                                 |
| `tool_result.content`                       | Claude user blocks (`type:"tool_result"`)   | command stdout, file contents                  |
| `thinking` blocks                           | Claude assistant blocks (`type:"thinking"`) | extended-thinking text                         |
| `cwd`, `gitBranch`, `version`, `entrypoint` | top-level event metadata                    | `feat/v0.6.0-beta`, `2.1.132`                  |

**User-visible consequence**: queries phrased in terms of _what tool / skill /
agent was invoked_ return false-negatives even when the conversation used that
tool heavily. For example, `trellis mem search "Skill"` against a session that
called `Skill` 40 times will return 0 hits — the tool name lives in
`tool_use.name`, which is dropped at extraction time.

This is **by design**: the dialogue cleaner exists to make `String.includes`
relevance ranking work on conversational text. Indexing tool metadata would
flood every assistant turn with `Skill`/`Read`/`Bash`/`Edit`/etc. and destroy
signal-to-noise. The right tool for tool-usage queries is **raw `grep` over
the JSONL files**:

```bash
# What skills did this session invoke?
grep -oE '"name":"Skill","input":\{[^}]+\}' \
  ~/.claude/projects/-Users-…-Trellis/<session-id>.jsonl

# Cross-session skill usage in a project
grep -hoE '"skill":"[a-z0-9-]+"' \
  ~/.claude/projects/-Users-…-Trellis/*.jsonl | sort | uniq -c
```

**Decision rule** for choosing between `trellis mem` and raw `grep`:

| Searching for                                                       | Tool                     |
| ------------------------------------------------------------------- | ------------------------ |
| User/assistant said something / discussed a topic / made a decision | `trellis mem search`     |
| What tool / skill / agent / sub-agent was used                      | `grep` over JSONL        |
| Tool call frequency / parameters                                    | `grep` + `jq` over JSONL |
| Cross-session topic recall (concepts in dialogue)                   | `trellis mem search`     |

A future enhancement could add an opt-in `--include-tools` flag to
`extractDialogue` that emits synthetic `[tool: <name>]` turns or surfaces
tool metadata as a separate result stream, but the current scope does not.
Document the limitation, point users at `grep`, do not silently lower
relevance quality on the conversational path.

---

## Phase slicing (`--phase`)

`trellis mem extract <id> --phase <brainstorm|implement|all>` slices the cleaned
dialogue by Trellis brainstorm windows, allowing the high-density discussion
turns (user thinking, AI proposals being rejected, decision rationale) to be
extracted independently from implementation work.

### Three values

| `--phase`       | Behavior                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `all` (default) | Pre-existing behavior — full cleaned dialogue, unchanged.                                                                                         |
| `brainstorm`    | Returns only turns inside `[task.py create, task.py start)` windows.                                                                              |
| `implement`     | Returns turns OUTSIDE every brainstorm window (i.e., turns the user spent doing the actual work, plus session warm-up before the first `create`). |

### Boundary signal

A brainstorm window is bounded by `task.py` invocations recovered from raw
Claude shell-call events (which the dialogue cleaner discards):

- **Window start**: an assistant `tool_use` block with `name === "Bash"` whose
  `input.command` matches `task.py create`.
- **Window end**: the next `task.py start` shell call in the same session.

The detection is performed by `core/mem/adapters/claude.ts:collectClaudeTurnsAndEvents` —
a single pass that produces both the cleaned `DialogueTurn[]` (semantically
identical to `claudeExtractDialogue`) AND a list of `task.py` events with their
`turnIndex` (the cleaned-turn index AT THE TIME the shell call was seen).

### Regex compatibility

`core/mem/phase.ts:parseTaskPyCommandsAll` parses Bash commands. It must
cover every shape Trellis users actually write:

```
\b(?:python3?|py(?:\s+-3)?)?\s*\S*[/\\]?task\.py\s+(create|start)\b
```

Concretely supported invokers + path forms:

- `python ./.trellis/scripts/task.py create "title"`
- `python3 ./.trellis/scripts/task.py create my-task`
- `py -3 .trellis/scripts/task.py create ...` (Windows launcher)
- `python3 .trellis\\scripts\\task.py start ...` (JSONL-double-escaped backslash)
- `python3 .trellis\scripts\task.py start ...` (single backslash)
- `task.py start <task-dir>` (PATH + chmod +x, no invoker prefix)
- `python3 /Users/.../task.py create ...` (absolute path)

The parser also captures `--slug FOO` / `--slug=FOO` for create events and the
positional task-dir for start events. False-positive guard: `task.py` must
appear at the start of the command, after whitespace, or after a path
separator — never embedded inside a flag value like `--slug=task.py-create-x`.

### Shell-arg parsing in `task.py` boundary detection

Boundary detection runs against real Bash command strings copy-pasted by the
AI from a shell prompt, not against a synthesized argv. The parser stack —
`core/mem/phase.ts:parseTaskPyCommandsAll` → `parseTaskPyCommand` →
`splitShellArgs` → `slugFromTaskDir` — has to absorb several real-world
Bash idioms that surface in dogfood JSONL streams.

| Pattern (real-world)                                                                                             | Edge                                               | Required handling                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SMOKE=$(python3 task.py create demo --slug demo)`                                                               | trailing `)` glued onto last arg                   | `splitShellArgs` strips trailing `; \| & ( )` from each token before yielding                                                                               |
| `SMOKE=$(task.py create …); task.py start "$SMOKE"`                                                              | TWO `task.py` calls in one Bash command            | `parseTaskPyCommandsAll` returns ALL matches, not just the first                                                                                            |
| `EOF\nWith --slug, task.py start runs after create…` (heredoc commit message body containing the literal phrase) | prose, not a command                               | False-positive guard: token after `task.py` must be a known subcommand at a word boundary; surrounding context must look like an invocation, not a sentence |
| `python3 .trellis/scripts/task.py start .trellis/tasks/05-08-foo`                                                | task-dir has `MM-DD-` prefix from `task.py create` | `slugFromTaskDir` strips a leading `MM-DD-` so a `create --slug foo` pairs with this `start` via slug match                                                 |
| `--slug=foo` vs `--slug foo`                                                                                     | `=` vs space                                       | `splitShellArgs` is whitespace-only; the `=` form is captured by the equals branch in `parseTaskPyCommand`                                                  |

The "two-call" case is the load-bearing one: a brainstorm window opens on the
first `task.py create` inside the same Bash command and closes on the
second `task.py start`, so missing the second call would silently drop the
window. `parseTaskPyCommandsAll` was added in 0.6.0-beta.5 specifically to
fix that drop after a real `--phase brainstorm` dogfood run on this repo
returned 0 windows on a session that contained 6 tasks.

When extending the parser:

- New surface forms (e.g., `tl task create` if Trellis ever ships a wrapper)
  must be added to the `task.py` regex AND must round-trip through the same
  shell-token cleanup; do not handle quoting separately.
- Token edge-stripping (`;|&()`) is the canonical place for shell metacharacter
  cleanup. Don't push it into the slug regex or `slugFromTaskDir` — keeping
  it at the tokenizer means future call sites get the cleanup for free.
- The "prose vs invocation" heuristic ("bare-word + space + capital letter")
  is intentionally conservative: false negatives (drop a real call inside a
  weird heredoc) are recoverable via `--phase all` fallback; false positives
  (treat prose as an invocation) corrupt the window labeling and have no
  recovery short of re-running with `--phase all`.

### Pairing strategy (multi-task sessions)

A single Claude session often contains N `[create, start)` pairs as the user
moves through several tasks. Pairing in
`core/mem/phase.ts:buildBrainstormWindows`:

1. **Slug match wins**: any create with an explicit `--slug` is paired with
   the first unmatched start whose `taskDir`'s last segment equals that slug,
   regardless of position.
2. **FIFO fallback**: remaining creates pair with the next unmatched start
   appearing AFTER them in event order.
3. **Output order**: windows are sorted by `startTurn` ascending (so output
   reflects chronological session flow).

Each window emits a label: the explicit slug if known, else
`slugFromTaskDir(start.taskDir)`, else `window-N`.

### Multi-window output format

`--phase brainstorm` with multiple windows emits a separator before each
group:

```
--- task: <slug-or-label> ---

## Human

...
```

In `--json` mode, the output adds:

```json
{
  "phase": "brainstorm",
  "windows": [{ "label": "demo", "startTurn": 1, "endTurn": 3 }, ...],
  "total_turns": 5,
  "groups": [{ "label": "demo", "turns": [...] }, ...],
  "turns": [...]   // flat concatenation of all groups, for legacy parsers
}
```

`groups` is the structured form (one entry per window). `turns` is a flat
concatenation kept for backwards compatibility with consumers that parsed the
pre-`--phase` output.

### Fallback matrix

| Condition                                                              | `--phase brainstorm`                                     | `--phase implement`       |
| ---------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------- |
| Both `create` and `start` found, paired                                | Slice `[start, end)` of each window                      | Turns NOT in any window   |
| `create` found, no following `start`                                   | `[create, totalTurns)` (window kept open to session end) | Turns before any `create` |
| `start` found, no preceding `create` (task created in earlier session) | `[0, start)`                                             | Turns at or after `start` |
| Neither found                                                          | Full dialogue + stderr warning                           | Empty + stderr warning    |
| `start.turnIndex < create.turnIndex` (event interleave anomaly)        | Window discarded                                         | (no impact)               |

Warnings are emitted to stderr (`console.error`) so they don't pollute the
machine-readable stdout used by `--json` consumers.

### Combining with `--grep`

`--phase` runs FIRST, then `--grep` filters turns within the resulting slice.
Order matters: `--grep KW --phase brainstorm` searches only inside the
brainstorm windows, not the entire session.

### Common pitfall: tool_use is dropped during cleaning

`claudeExtractDialogue` discards the `tool_use` carrier blocks because their
text is not user/assistant dialogue. Boundary signals live in those blocks, so
phase slicing CANNOT post-filter cleaned turns — the signals would already be
gone. The implementation does its own raw-JSONL pass
(`collectClaudeTurnsAndEvents`) that builds turns and tracks shell-call events
together. When adding a new boundary signal, follow this pattern: read raw
events in a single pass, do not consume the cleaned `DialogueTurn[]`.

### Compaction and the task.py event list

`collectClaudeTurnsAndEvents` keeps pre-compaction turns in the pool (Claude
appends to the same file), so those `turnIndex` values remain valid and the
event list does not need rebuilding. This differs from platforms whose
compaction collapses history; Claude only inserts a marker. If Claude ever
stops retaining pre-compact turns, the same rule would apply: any boundary
detector that rebuilds a `turns` accumulator on compaction must also reset or
rebuild its event accumulator from the same effective entries.

---

## Common pitfalls

When extending or refactoring `mem.ts`:

### Single-point `inRange` for session list filtering

**Wrong**: `if (!inRange(created, f)) continue;` — drops cross-day sessions.
**Correct**: `if (!inRangeOverlap(created, updated, f)) continue;` — see
`core/mem/adapters/claude.ts:claudeListSessions` for the canonical pattern.

### Bypassing `stripInjectionTags`

Adding raw turn text to `searchInDialogue` skips injection-tag removal and
inflates hit counts on every Trellis-using session. Always run text through
`stripInjectionTags` _before_ the bootstrap check, and pass the
post-strip text into `isBootstrapTurn` along with `originalLength` so the size
threshold is computed against the raw input.

### Mishandling compaction

Claude compaction inserts a `[compaction boundary]` marker instead of
discarding earlier turns. The marker is intentional — it makes compaction
visible to readers and surfaces correctly in `extract` output while staying out
of search scoring.

### Forgetting to advance `from` past the matched token

In `searchInDialogue`, `from = idx + tok.length` is required to avoid an
infinite loop when a token has length zero. The `tokens.filter(Boolean)` guard
in `kw.toLowerCase().split(/\s+/).filter(Boolean)` ensures empty tokens are
dropped before this loop.

### `readJsonl` chunked streaming + `0x7b` fast-reject

`core/mem/internal/jsonl.ts:readJsonl` is the canonical JSONL reader. It is
**not** `fs.readFileSync` + `data.split("\n")` — that pattern allocated the
entire file (tens of MB on long Claude sessions) as one string and could not
honor the `"stop"` short-circuit until the whole file was already in memory.

Current implementation:

1. **Chunked sync streaming** via `fs.openSync` + `fs.readSync` with a
   256 KB buffer. Lines are reassembled across chunk boundaries via a
   `leftover` string; only one chunk's worth of bytes is resident at a time.
2. **Byte-prefix fast-reject** — skip any line whose first byte is not `0x7b`
   (`{`) before paying the `JSON.parse` cost. Blank lines, occasional
   preambles, and partial writes from a still-running CLI all get rejected
   cheaply.
3. **`"stop"` short-circuit** — the visitor closure can return `"stop"` to
   signal "I have what I need" (used by `readJsonlFirst` and
   `findInJsonl(maxLines<100)`). The reader closes the file and returns
   immediately, never reading further chunks.

Measured impact on a 36 MB Claude session (Trellis dogfood):

| Operation                                | Before (full read + split) | After (chunked + 0x7b skip) |
| ---------------------------------------- | -------------------------- | --------------------------- |
| `trellis mem list`                       | ~3.5s                      | ~0.67s                      |
| `trellis mem extract --phase brainstorm` | ~5.8s                      | ~0.73s                      |

Rules for extending:

- Every reader MUST go through `readJsonl` / `readJsonlFirst` /
  `findInJsonl`. Never reintroduce `fs.readFileSync` for a session file.
- Don't replace the `0x7b` fast-reject with a regex test or a `trim`
  comparison — the byte-level check is the cheapest filter.
- Keep the visitor closure pure-synchronous. Async closures would force the
  read loop into `for await`, which on `fs.openSync` handles is more
  expensive than a sync chunk read and breaks the `"stop"` short-circuit.

### Mock `node:os` BEFORE importing the adapter

Module-load constants in `core/mem/internal/paths.ts` (`CLAUDE_PROJECTS`)
capture `os.homedir()` once. Core tests must mock `node:os` via `vi.hoisted`
and `vi.mock("node:os", ...)` _before_
`await import("../../src/mem/adapters/claude.js")`. See
`packages/core/test/mem/adapters.test.ts` for the canonical pattern.

### Adding a source kind

`MemSourceKind` is now the single-member union `"claude"`. Adding a platform
back requires touching:

| Site                                             | What                                                       |
| ------------------------------------------------ | ---------------------------------------------------------- |
| `MemSourceKind` (`core/mem/types.ts`)            | union member                                               |
| `core/mem/platforms.ts:MEM_PLATFORMS`            | descriptor for the new kind                                |
| `core/mem/internal/paths.ts`                     | session-root constants                                     |
| `core/mem/projects.ts` `by_platform` aggregation | new key with default `0` (derived from `MEM_SOURCE_KINDS`) |
| CLI `cmdHelp`                                    | mention in the `--platform` line                           |

`MEM_PLATFORMS` is a `Record<MemSourceKind, MemPlatformAdapter>`, so the
compiler fails if a kind is added to the union without a descriptor.

---

## Runtime validation (no zod)

`core/mem/` does **not** use `zod` — `@mindfoldhq/trellis-core` keeps a
zero-dependency surface (see `trellis-core-sdk.md`). External session shapes
are modeled as loose TypeScript `interface`s with every field optional, and
the adapter guards fields at the point of use with plain `typeof` /
`Array.isArray` checks. The public domain types live in `core/mem/types.ts`:

| Type                                                                 | Domain                                                          |
| -------------------------------------------------------------------- | --------------------------------------------------------------- |
| `MemSourceKind` / `MemSourceFilter`                                  | `"claude"` (+ `"all"` for filters)                              |
| `MemSessionInfo`                                                     | unified session metadata                                        |
| `DialogueRole` / `DialogueTurn`                                      | `"user" \| "assistant"` and a cleaned turn                      |
| `SearchExcerpt` / `SearchHit` / `MemSearchMatch` / `MemSearchResult` | search output                                                   |
| `MemFilter`                                                          | normalized cross-cutting filter (CLI flags translate into this) |
| `MemContextTurn` / `MemContextResult`                                | dialogue-context window output                                  |
| `BrainstormWindow` / `MemDialogueGroup` / `MemExtractResult`         | phase-slicing output                                            |
| `MemProjectSummary`                                                  | project aggregation output                                      |
| `MemWarning`                                                         | structured warning returned to the CLI                          |

The loose per-platform event interfaces (`ClaudeEvent`, `ClaudeMessage`,
`ClaudeBlock`, …) stay local to the adapter file.

### Validation rules

- **Stay loose**: external event interfaces keep every field optional, so an
  upstream format addition never breaks parsing — unknown fields are simply
  ignored.
- **Guard at use**: check `typeof x === "string"` / `Array.isArray(x)` before
  consuming a field; never assume shape.
- **Keep schema-mismatch silent**: `readJsonl` skips lines that fail
  `JSON.parse`. Don't log per-line warnings — production session files contain
  legitimately diverse event shapes (tool_result, errors, telemetry) that we
  don't care about. Surface a structured `MemWarning` only for whole-operation
  conditions the caller should know about.

---

## Output formatting

Formatting is CLI-only — these helpers live in `packages/cli/src/commands/mem.ts`,
never in core:

| Helper                          | Purpose                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------- |
| `commands/mem.ts:shortDate`     | `iso.slice(0, 16).replace("T", " ")` — minute-precision local-looking timestamp |
| `commands/mem.ts:shortPath`     | replaces `$HOME` with `~`; `(no cwd)` when undefined                            |
| `commands/mem.ts:printSessions` | tabular human-readable dump shared by `cmdList`                                 |

Every subcommand supports `--json`. JSON output is structurally stable and is
the contract for AI agents consuming `mem` output. The CLI maps core's
camelCase result fields to the stable user-visible JSON names (`platform`,
`by_platform`, `is_hit`, `total_turns`, …). If you change a field name in JSON
output (e.g. rename `hit_count` → `total_hits`), assume an AI somewhere is
parsing it and version the change.

---

## Test conventions

Tests follow the package boundary: pure retrieval logic is tested in core,
CLI-wrapper behavior is tested in the CLI.

Core tests (`packages/core/test/mem/`):

| File                | What it covers                                                                                                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `helpers.test.ts`   | filtering / cleaning / search primitives: `inRange`, `inRangeOverlap`, `sameProject`, `stripInjectionTags`, `isBootstrapTurn`, `chunkAround`, `searchInDialogue`, `relevanceScore` |
| `adapters.test.ts`  | Claude `claudeListSessions` / `claudeExtractDialogue` / `claudeSearch` against synthetic JSONL fixtures with mocked `os.homedir()`, plus `claudeProjectDirFromCwd` sanitization    |
| `phase.test.ts`     | `parseTaskPyCommand(sAll)`, `buildBrainstormWindows`, `collectClaudeTurnsAndEvents`                                                                                                |
| `cross-day.test.ts` | cross-day session must survive `--since` later than `created`; pins the `inRangeOverlap` contract                                                                                  |
| `api.test.ts`       | the public orchestration API (`listMemSessions`, `searchMemSessions`, `readMemContext`, `extractMemDialogue`, `listMemProjects`) returning structured results + warnings           |

CLI tests (`packages/cli/test/commands/`):

| File                      | What it covers                                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `mem-helpers.test.ts`     | CLI-only helpers: `parseArgv`, CLI flag → `MemFilter` translation, `shortDate`, `shortPath`               |
| `mem-integration.test.ts` | end-to-end `runMem` with stdout capture, `--json` output shape, exit behavior, retired-platform rejection |

### Fixture pattern (core adapter tests)

Mandatory for any new reader test in `packages/core/test/mem/`:

1. **`vi.hoisted` block** mints a tmpdir for `fakeHome`. This runs _before_
   module resolution so `core/mem/internal/paths.ts`'s `os.homedir()`-derived
   constants capture the fake value.
2. **`vi.mock("node:os", ...)`** preserves the rest of the `os` API
   (`tmpdir`, `EOL`, etc.) — Vitest itself uses them. Spread `actual` and only
   override `homedir`.
3. **`await import("../../src/mem/adapters/claude.js")`** _after_ the mock is
   set up.
4. **Per-test fixture seeding**: write minimal JSONL / JSON files into
   `<fakeHome>/.claude/projects/...`.
5. **`utimesSync`** is the canonical way to anchor `mtime` for `updated`
   assertions — `fs.statSync(file).mtime` is what the adapter reads.
6. **`afterEach`** cleans up its own fixture files; tests must be isolated
   from each other within the suite.

### What new tests must cover

When adding a feature to `mem`:

- A new core filter / cleaning / search primitive → `core/test/mem/helpers.test.ts`.
- A new injection tag → `helpers.test.ts` `stripInjectionTags` test asserting
  the tag is removed AND a paragraph adjacent to the tag survives intact.
- A change to the Claude reader → a block in `core/test/mem/adapters.test.ts`
  mirroring the existing Claude group.
- A bug fix touching filtering → `core/test/mem/cross-day.test.ts` style
  regression: a fixture with a known boundary case + the assertion that pins
  the fix.
- A new shell-arg form picked up by the phase parser →
  `core/test/mem/phase.test.ts` fixture with the exact literal the AI emitted
  (`SMOKE=$(...)`, heredoc-embedded prose, etc.) plus an assertion on the
  resulting window count and slug labels. The dogfood case studies live under
  `.trellis/tasks/05-08-mem-phase-slice/` and
  `.trellis/tasks/05-09-mem-phase-multi/`.
- A new CLI flag or output change → `mem-helpers.test.ts` for parsing +
  `mem-integration.test.ts` for end-to-end behavior.

### What tests must NOT do

- Don't assert on whole stdout block in human-readable mode — the format
  changes (line spacing, padding). Assert on `--json` output instead.
- Don't write fixtures outside `fakeHome`. The adapter's path constants only
  know about `HOME`-derived paths; tests using `os.tmpdir()` directly will not
  be exercised by the parser.
- Don't import the core adapter without the `node:os` mock in place — the
  constants would lock onto the real `~/.claude` and your test would either
  pass by accident or pollute the developer's actual session store.
- Don't move pure retrieval assertions into the CLI suite. If a CLI test would
  only exercise core logic, write it in `packages/core/test/mem/` instead.

---

## Public API surface

### Core — `@mindfoldhq/trellis-core/mem`

The reusable retrieval API, importable by the CLI, daemons, and future SDK
consumers. Exposed only on the `/mem` subpath — **not** the root barrel.

| Export                                                                                                                                                      | Use                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `listMemSessions`, `searchMemSessions`, `readMemContext`, `extractMemDialogue`, `listMemProjects`                                                           | five orchestration entry points; search/context/extract return `warnings`, list/projects accept `onWarning` |
| `MemSessionNotFoundError`                                                                                                                                   | typed error for `context` / `extract` against an unknown session id                                         |
| `MemSessionInfo`, `MemFilter`, `DialogueTurn`, `SearchHit`, `MemSearchResult`, `MemContextResult`, `MemExtractResult`, `MemProjectSummary`, `MemWarning`, … | input/output types (see `core/mem/types.ts`)                                                                |

Internal core modules (`filter.ts`, `search.ts`, `dialogue.ts`, `context.ts`,
`phase.ts`, `platforms.ts`, the adapter, and everything under `internal/`) are
exercised directly by `packages/core/test/mem/**` but are **not** part of the
published subpath surface — the CLI must not deep-import them.

### CLI — `packages/cli/src/commands/mem.ts`

| Export                                                       | Use                                             |
| ------------------------------------------------------------ | ----------------------------------------------- |
| `runMem(args)`                                               | Entry point — `trellis mem ...` calls into this |
| `parseArgv(argv)` and the CLI flag → `MemFilter` translation | argv parsing — used by `mem-helpers.test.ts`    |
| `shortDate`, `shortPath`                                     | terminal formatting — tested directly           |

The CLI wrapper composes the core API, renders results, maps warnings to
stderr, and owns exit codes.

---

## Reference

- `packages/core/src/mem/` — retrieval engine (Claude adapter, search, context, phase, projects)
- `packages/core/src/mem/index.ts` — `@mindfoldhq/trellis-core/mem` public surface
- `packages/cli/src/commands/mem.ts` — CLI wrapper (`runMem`, argv parsing, rendering)
- `packages/core/test/mem/` — core retrieval tests (helpers, adapters, phase, cross-day, api)
- `packages/cli/test/commands/mem-helpers.test.ts` — CLI argv / formatting tests
- `packages/cli/test/commands/mem-integration.test.ts` — end-to-end `runMem`
- `.trellis/tasks/05-14-mem-core-channel-reuse/` — the mem-core extraction task
- `.trellis/tasks/05-08-mem-since-cross-day-filter/` — historical context for
  the `inRangeOverlap` switch
- `.trellis/tasks/05-08-mem-phase-slice/` — historical context for the
  `--phase` flag and `[task.py create, start)` boundary signal
