# Uninstall Scrubbers

How `trellis uninstall` performs **paragraph-level deletion** on the structured config files Trellis shares with the user — `.claude/settings.json` and `AGENTS.md` — so that Trellis-emitted fields are removed while user-added neighbors stay intact.

Trellis ships for Claude Code only, so there is exactly one hooks-shaped scrubber (`.claude/settings.json`) and one managed-markdown-block scrubber (`AGENTS.md`). The earlier multi-platform scrubbers (`scrubOpencodePackageJson`, `scrubPiSettings`, `scrubCodexConfigToml`, flat-schema hooks) were removed together with their platforms.

The scrubbers live in `utils/uninstall-scrubbers.ts`. They are pure functions — they do no I/O, take a file's content as input, and return new content plus a `fullyEmpty` flag. Shared dispatch/planning lives in `utils/managed-removal.ts`; `commands/uninstall.ts:uninstall` retains permanent-removal UX and execution policy (see `commands-uninstall.md`).

---

## Overview

### Why paragraph-level, not whole-file delete

Most files Trellis writes are opaque (`.py`, `.md`, `.ts`) — `trellis uninstall` `unlink`s them outright. But two files are **shared** with the user:

| File | What's shared |
|------|----------------|
| `.claude/settings.json` | Trellis writes the `hooks` block and may opt in its status-line command; user may have set `env`, `model`, `permissions`, `version`, `enabledPlugins`, or another status line |
| `AGENTS.md` | Trellis writes a `<!-- TRELLIS:START -->` … `<!-- TRELLIS:END -->` block; user may have added their own instructions outside it |

If `uninstall` simply `rm`-ed these files, the user would lose their own config. If it **left** them alone, the dangling Trellis hook entries would point at deleted scripts and Claude Code would error on the next session.

The scrubbers walk each file's structure, drop only the Trellis-known parts, and report whether anything meaningful remains.

### Contract with the caller

The caller (`utils/managed-removal.ts:buildManagedRemovalPlan`) is responsible for:

- Reading the file off disk and passing its raw text to the scrubber.
- Comparing `fullyEmpty` from the result: if `true`, the file is queued for deletion; if `false`, the new content is written back.
- Identifying *which* paths count as "deleted by this uninstall" (passed in to the hooks scrubber as `deletedPaths`). This is the full list of POSIX paths from `.trellis/.template-hashes.json`.

Scrubbers themselves never touch the filesystem. They never log. They return.

---

## Scrubber interface

All scrubbers share a result shape:

```ts
interface ScrubResult {
  content: string;     // post-scrub text to write back
  fullyEmpty: boolean; // true → caller should delete the file instead of writing
}
```

Two distinct call shapes depending on whether the scrubber needs to know the uninstall delete-set:

| Shape | Used by |
|-----------|---------|
| `(content: string, deletedPaths: readonly string[]) → ScrubResult` | `utils/uninstall-scrubbers.ts:scrubHooksJson` |
| `(content: string, startMarker: string, endMarker: string) → ScrubResult` | `utils/uninstall-scrubbers.ts:scrubManagedMarkdownBlock` |

The hooks scrubber needs the delete-set because it identifies Trellis hook entries by **whether the entry's command refers to a path being deleted**. The markdown scrubber identifies Trellis content by the block markers.

### Universal invariants

Every scrubber holds the following:

- **Input may be malformed** — if `JSON.parse` throws, return `{ content, fullyEmpty: false }`. The caller's outer flow then writes the file back unchanged. We never half-rewrite.
- **Input may have unexpected shape** — if the parsed root isn't a plain object, return `{ content, fullyEmpty: false }`. Same reasoning.
- **Output is canonicalized** — the JSON scrubber re-`stringify`s with 2-space indent and a trailing newline, even if no change was made. This is intentional; user-written hand-formatting is acceptable collateral. Callers know.
- **No throws** — scrubbers must not propagate exceptions; surface "I couldn't scrub this" via `fullyEmpty: false` plus original `content`.
- **No side effects** — no `fs.*`, no `console.*`, no network. Pure function.
- **Idempotent** — running a scrubber on its own output must yield byte-identical content (modulo the JSON pretty-print canonicalization).

---

## Per-file scrubbers

### `utils/uninstall-scrubbers.ts:scrubHooksJson`

Scrubs the `hooks`-shaped `.claude/settings.json`. Claude Code nests hook entries as:

```text
hooks.{Event}.[ { matcher?, hooks: [ { command, ... } ] } ]
```

Algorithm:

1. If the top-level `statusLine` command ends in the exact Trellis-owned `.claude/hooks/statusline.py` path, remove it. Preserve every other status-line command.
2. Walk `root.hooks.{eventName}`. For each event array, drill one level into the matcher block's inner `hooks` array and drop entries whose command matches a deleted path.
3. If a matcher block's inner `hooks` becomes empty → drop the whole block.
4. If an event array becomes empty → `delete root.hooks[eventName]`.
5. If `root.hooks` becomes an empty object → `delete root.hooks`.
6. `fullyEmpty` is true iff `Object.keys(root).length === 0`.

User-defined keys outside `hooks` (`env`, `model`, `permissions`, `version`, `enabledPlugins`) are preserved verbatim — only the Trellis-claimed `hooks` subtree is touched.

#### Path matching is **last-token-only**, not substring

The helper `utils/uninstall-scrubbers.ts:commandMatchesDeletedPath` resolves the script path inside a hook command by taking the **trailing whitespace-delimited token** (with surrounding `'`/`"` stripped). It then compares that token to each deleted path with `===` or `endsWith("/" + p)` (so absolute paths match too).

Why not substring containment? A user-written hook like

```json
{ "command": "echo 'see .claude/hooks/session-start.py for context'" }
```

would naively match `".claude/hooks/session-start.py"` and be wrongly deleted. Last-token-only is stricter: the trailing token here is `context'`, not the deleted path.

This rule assumes the Trellis-emitted shape:

```text
<python-cmd> <manifest-relative-path>
```

(e.g. `python3 .claude/hooks/session-start.py`). Any future change to hook command emission (extra trailing args, different launcher) MUST update both the configurator and this scrubber.

#### Command field

`utils/uninstall-scrubbers.ts:getEntryCommand` reads the `command` field. Trellis only emits Claude's unified `command` shape; there is no `bash`/`powershell` fallback any more.

### `utils/uninstall-scrubbers.ts:scrubManagedMarkdownBlock`

Scrubs a managed markdown block out of a mixed file (used for `AGENTS.md`):

1. Find `startMarker`; if absent → return content unchanged with `fullyEmpty: false`.
2. Find `endMarker` after the start marker; if absent → same.
3. Slice out `[start, end + endMarker.length)`, collapse runs of 3+ newlines to two, trim trailing whitespace.
4. Normalize to a single trailing newline; `fullyEmpty` iff the result trims to empty.

Trellis claims exactly one region — `<!-- TRELLIS:START -->` … `<!-- TRELLIS:END -->` — so any user-authored content outside those markers survives.

---

## Marker format

Scrubbers identify Trellis content via two mechanisms — there is no single uniform marker syntax.

| Mechanism | Used by | Example |
|-----------|---------|---------|
| **Last-token path match** against `deletedPaths` | `scrubHooksJson` | Hook entry with `command = "python3 .claude/hooks/session-start.py"` matches because the trailing token is in the delete-set |
| **Delimited block markers** | `scrubManagedMarkdownBlock` | `<!-- TRELLIS:START -->` … `<!-- TRELLIS:END -->` in `AGENTS.md` |

### Why no "BEGIN TRELLIS / END TRELLIS" comment markers in JSON?

Earlier designs considered wrapping Trellis content in delimited comment blocks. We rejected that for JSON because **JSON can't carry inline comments inside arrays/objects in a way every parser preserves on round-trip**. Claude Code's `settings.json` writer re-`stringify`s on every save, which would either eat the markers or force us to ship a custom serializer. Neither is worth the maintenance. The configurator already produces structurally identifiable values (specific keys, specific paths), and recognizing those is sufficient — no markers needed.

For markdown (`AGENTS.md`) the delimited-block approach is used because markdown preserves HTML comments.

The cost of the hooks approach is **brittleness across Trellis versions**: when the configurator changes the path it emits, the scrubber must update in lockstep. See "Common pitfalls".

---

## Hash gate

Scrubbers themselves are **not hash-gated**. Decisions about whether a file may be touched at all are upstream:

- `utils/managed-removal.ts:buildManagedRemovalPlan` only considers manifest-listed files. Files outside the manifest are never seen by any scrubber.
- The PRD policy is "全删" — uninstall removes manifest-listed files whether or not the user has modified them. There is no per-file "user-modified, skip" branch like `update.ts` has.
- `--force` does not exist on `uninstall`; the only flags are `--yes` (skip prompt) and `--dry-run` (plan only).

Hash matching DOES affect `update.ts` flows (preserve user edits, `safe-file-delete` allowlist). It does NOT affect `uninstall`. If you are adding a scrubber and reaching for a hash gate, you are probably writing migration logic in the wrong place — see `migrations.md`.

---

## Boundaries

Scrubbers MUST NOT:

- Read or write the filesystem. All I/O lives in `commands/uninstall.ts`.
- Log. The orchestrator owns user-visible output.
- Touch any file beyond the one passed in. No git ops, no template fetches, no other-file writes.
- Decide whether a file is deletable. They report `fullyEmpty`; the caller decides what to do with that bit.
- Throw. Malformed or unexpected input → `{ content, fullyEmpty: false }` so the caller leaves the file alone.

Scrubbers ARE allowed to:

- Re-canonicalize JSON output (re-indent). Current implementation re-pretty-prints with 2-space indent.
- Drop blank-line runs created by markdown block removal.

---

## Common pitfalls

### Configurator emits a new hook path; scrubber doesn't know

**Symptom**: `trellis uninstall` leaves stale Trellis hook entries in `.claude/settings.json` because the scrubber's last-token match doesn't recognize the new emission.

**Cause**: the configurator and the scrubber agree only through the manifest delete-set and the `<python-cmd> <script-path>` command shape. There is no shared source of truth.

**Fix**: any PR that changes a hook command shape in `.claude/settings.json` MUST update the scrubber in the same commit. Add a regression test that round-trips configure → scrub → assert empty.

### Hook command with trailing args

**Symptom**: A future configurator emits `python3 .claude/hooks/session-start.py --verbose` and `commandMatchesDeletedPath` no longer matches because the trailing token is now `--verbose`, not the script path.

**Mitigation**: today, all hook commands are exactly two tokens (`<python-cmd> <script-path>`). If we ever add trailing args, `commandMatchesDeletedPath` needs to scan all tokens, not just the last. Update the helper and add a regression test.

### Duplicate matcher block

**Symptom**: `.claude/settings.json`'s `hooks.{Event}` array contains two matcher blocks that both target Trellis. After scrubbing, both should be removed.

**Mitigation**: `scrubHooksJson` filters per-entry independently. Duplicate Trellis entries are handled correctly. The schema is exactly two levels deep; the scrubber's per-entry filter doesn't recurse further but doesn't need to.

### Caller forgets to pass `deletedPaths`

**Symptom**: Hooks scrubber preserves all hook entries because the `deletedPaths` argument is empty.

**Mitigation**: TypeScript catches this — `scrubHooksJson` requires the argument. The plumbing in `utils/managed-removal.ts:buildManagedRemovalPlan` constructs `deletedPaths` from `Object.keys(hashes)` so every manifest entry is in the list. If a hook command refers to a script that is NOT in the manifest, we deliberately leave the entry alone (it might be user-added, even if it points at a Trellis-shaped path).

### Scrubber called on a file outside the manifest

**Symptom**: not a real symptom — `utils/managed-removal.ts:buildManagedRemovalPlan` only dispatches to scrubbers for paths that appear both in `.template-hashes.json` AND in `buildStructuredFileSpecs`. Files outside the manifest are never scrubbed.

**Rule**: do not bypass this gate. Adding "scrub any file with this shape" logic outside the manifest gate would risk modifying user files Trellis never wrote.

---

## Test conventions

Tests for scrubbers live alongside the implementation as pure-function tests — no `tmp` directories, no filesystem. Each scrubber test follows this shape:

1. **Fixture** — a string literal of the file content (with a Trellis section + a user-owned section).
2. **Call** — invoke the scrubber directly.
3. **Assert** — Trellis section is gone, user section is intact, `fullyEmpty` matches expectation.

### Required test cases per scrubber

| Case | What to assert |
|------|----------------|
| Pure Trellis content | After scrub, `fullyEmpty === true` |
| Mixed Trellis + user content | After scrub, `fullyEmpty === false`; user content survives byte-for-byte (modulo JSON re-pretty-print) |
| User-only content | After scrub, content is unchanged-ish (modulo re-stringify) and `fullyEmpty === false` |
| Empty file | `fullyEmpty === true` |
| Malformed input (broken JSON / weird shape) | Returns original content with `fullyEmpty: false` — never throws |
| Idempotency | `scrub(scrub(x)).content === scrub(x).content` |

### Scrubber-specific cases

- `scrubHooksJson`:
  - User hook entry whose command body merely *mentions* a deleted path inside an `echo` or comment argument → preserved (last-token rule).
  - Multiple deleted paths in `deletedPaths` → all matching entries dropped in one pass.
  - Exact Trellis Claude `statusLine` command → removed; user-owned status-line command → preserved.
- `scrubManagedMarkdownBlock`:
  - Managed block removed while user markdown before/after survives.
  - Only the managed block → `fullyEmpty === true`.
  - Malformed (missing end marker) → untouched.

### Cross-cutting integration test

`commands/uninstall.ts` integration tests cover the **full** init → uninstall round-trip: after `init({ claude: true })` followed by `uninstall({ yes: true })`, `.claude/` is either gone (if Trellis was the only writer) or contains only the user's pre-existing content. This catches regressions where a configurator change isn't mirrored in the scrubber.

---

## Reference

Source: `packages/cli/src/utils/uninstall-scrubbers.ts`

Caller: `packages/cli/src/utils/managed-removal.ts` (`buildStructuredFileSpecs`, `buildManagedRemovalPlan`)

Related specs:
- `commands-uninstall.md` — orchestration, plan-render-execute flow, prompts
- `migrations.md` — `safe-file-delete` and hash-gated removal during `update`
- `platform-integration.md` — the configurator side: where each scrubber-targeted file is emitted

---

## Potential TODOs surfaced while reading

- `commandMatchesDeletedPath` assumes the Trellis-emitted command has the exact shape `<python-cmd> <script-path>`. If we ever add launcher flags or wrappers, the helper needs a richer parser (full token scan, possibly drop known shell prefixes like `env VAR=val`).
- The hooks scrubber re-pretty-prints with 2-space indent on every call, even when no change was made. This silently rewrites user formatting (e.g. tab-indented JSON). Acceptable today; flag if users complain.
