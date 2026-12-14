# `trellis uninstall` Command

Source: `packages/cli/src/commands/uninstall.ts`

How the command removes every Trellis-written file from a project, scrubs the two structured files in place, and prunes empty managed directories — without touching user-authored neighbors.

---

## Overview

`trellis uninstall` is the inverse of `trellis init` / `trellis update`: it removes what Trellis wrote and leaves what it did not.

- **Manifest is authoritative.** The record of "what trellis wrote" is `.trellis/.template-hashes.json`. Files outside it are never touched, regardless of where they live — user-added scripts under `.claude/hooks/`, user-authored `AGENTS.md` content outside the managed block, anything else in `.claude/`.
- **No user-modification gate.** A manifest-listed file is removed whether or not the user edited it. Update's warn-and-preserve semantics do not apply; the user's intent is full removal.
- **Two file classes.** Manifest entries are either opaque content files (scripts, markdown, agent definitions), unlinked outright, or structured config files that are passed through a scrubber first: `.claude/settings.json` and `AGENTS.md`. A scrubber that finds nothing meaningful left returns `fullyEmpty: true` and the file is deleted rather than rewritten.
- **`.trellis/` is removed unconditionally once execution proceeds.** Tasks, runtime state, workspace journal, config — all of it. A pre-execution guard warns about, and for scripted `--yes` runs can fail closed on, uncommitted specs/tasks/workspace files. See *Dirty-Data Guard* below and [Filesystem Safety](./filesystem-safety.md).
- **Idempotent.** Re-running on a project with no `.trellis/` is a friendly no-op. Re-running after a partial failure picks up whatever is still on disk.
- **Best-effort cleanup.** Permission errors on individual `unlink` / `rmdir` calls are swallowed; the command does not abort halfway. The summary reports counts, not per-file failures.

For the content of each scrubber, see `uninstall-scrubbers.md`.

---

## Command entry

Wired in `cli/index.ts`:

```
trellis uninstall [-y|--yes] [--dry-run]
```

| Flag | Type | Effect |
|------|------|--------|
| `-y, --yes` | boolean | Skip the `Continue?` confirmation prompt |
| `--dry-run` | boolean | Print the plan and exit without modifying anything |

There is no `--platform` or `--keep-config` flag. The manifest is a flat `Record<posixPath, sha256>` and does not partition by platform or feature; the design is all-or-nothing. `UninstallOptions` in `commands/uninstall.ts` mirrors the two flags.

---

## Plan composition

The command builds a plan, prints it, optionally prompts, then executes. Plan composition is a pure function of `cwd` and manifest contents.

### Pre-checks

1. **Homedir guard.** `isCwdHomedir()` refuses to run in the user's home directory unless `TRELLIS_ALLOW_HOMEDIR=1`; a manifest poisoned by a buggy install would otherwise unlink global runtime data.
2. **`.trellis/` must exist.** If missing, print a gray "not installed" message and return cleanly (exit 0). This is the idempotent re-run path.
3. **Manifest must be non-empty.** `loadHashes(cwd)` returns `{}` when the manifest is missing or unreadable. Without it there is no way to distinguish trellis-owned files from user-owned ones, so the command exits 1 with a message telling the user they may delete `.trellis/` manually.
4. **Manifest self-heal.** `pruneOrphanManifestKeys(cwd, getConfiguredPlatforms(cwd), hashes)` removes manifest keys that no current configurator and no migration owns, before planning. This is what stops a poisoned entry such as `.claude/projects/<session>.jsonl` from reaching the deletion list.

### Planner — `utils/managed-removal.ts:buildManagedRemovalPlan`

Inputs: `cwd`, the pruned `hashes`. For every POSIX path:

1. Resolve the absolute path via `path.join(cwd, ...posixPath.split("/"))`.
2. Look up the path in the structured-file dispatch table.
3. **No spec match** → `PlannedDeletion`, with `missing: true` when the file is absent so the summary can count it as skipped.
4. **Spec match, file absent** → `PlannedDeletion { missing: true }`; the scrubber is not invoked.
5. **Spec match, file present** → read it, run the scrubber. `fullyEmpty: true` becomes a `PlannedDeletion`; otherwise a `PlannedModification` carrying the post-scrub content and the dispatch entry's `reason`.

`removeTrellisDir` is set to `true` unconditionally; `.trellis/` existence was checked before planning.

The same planner serves reversible ablation with `strictPaths: true`. `uninstall` uses the default compatibility mode so its established best-effort behavior does not change; strict containment, leaf-symlink handling, and malformed-mixed-file refusal belong to `trellis ablate`.

### Structured-file dispatch table — `buildStructuredFileSpecs`

A `Map<posixPath, StructuredFileSpec>` built once per invocation:

| Manifest path | Scrubber | Reason |
|---|---|---|
| `.claude/settings.json` | `scrubHooksJson` | Strip Trellis hooks; preserve user fields |
| `AGENTS.md` | `scrubManagedMarkdownBlock` | Strip the Trellis managed block; preserve user instructions |

`AGENTS.md` is a mixed-ownership markdown file: Trellis owns only `<!-- TRELLIS:START -->` … `<!-- TRELLIS:END -->` (markers exported from `utils/managed-paths.ts`), and everything outside the block belongs to the user. The scrubber strips the block, keeps the rest, and falls through to deletion only when nothing user-authored remains. Before this spec existed, `AGENTS.md` had no dispatch row and the plain-deletion path unlinked it whole.

The `scrub` callback receives `(content, deletedPaths)`; `deletedPaths` is the full set of manifest-listed POSIX paths for this run, used by the hooks scrubber to recognize Trellis-managed command strings without matching user hooks that merely mention a path.

**Per-file scrub semantics live in `uninstall-scrubbers.md`; do not duplicate them here.** A new structured file means one new row here plus a scrubber there.

### Plan rendering — `commands/uninstall.ts:renderPlan`

Two-column output: **Will be deleted (N entries)** including a synthetic `WORKFLOW/` line for `.trellis/`, and **Will be modified (N files)** with each modification's `reason`. A gray footer counts manifest entries already missing from disk. The rendering is cosmetic; the plan object drives execution.

---

## Confirmation and dry run

1. **`--dry-run`** — print "Dry run — no files were modified." and return. No prompt, no mutation.
2. **`--yes`** — skip the prompt, execute.
3. **Otherwise** — `Continue? [Y/n]`, default `Y`.

**Non-TTY guard.** When stdin is not a TTY and neither flag is set, the command refuses to prompt and exits non-zero, instructing the user to pass `--yes` or `--dry-run`. Answering "no" prints a yellow cancellation line and returns with no partial execution.

---

## Execution — `utils/managed-removal.ts:executeManagedRemovalPlan`

Phases, ordered so an interrupted run leaves a more recoverable state:

### Phase 1 — Modifications

Write each `PlannedModification.result.content` with `fs.writeFileSync`. Doing this before deletions means a later crash still leaves the structured files with their Trellis fragments stripped while user data inside them survives.

### Phase 2 — File deletions

`fs.unlinkSync` each non-missing `PlannedDeletion`. Errors are swallowed. The POSIX parent of every deleted file is collected as a candidate for emptiness pruning.

### Phase 3 — Drop `.trellis/`

`fs.rmSync(trellisDir, { recursive: true, force: true })`. The gates all ran earlier: pre-checks, the dirty-data guard, the confirmation prompt.

### Phase 4 — Prune empty managed sub-directories

For each candidate, `cleanupEmptyDirs(cwd, dirPosix)` from `utils/managed-paths.ts` walks bottom-up and removes directories that became empty. It refuses to remove a managed root directory, because `update` needs those to persist. It also accepts retired platform directories (`RETIRED_PLATFORM_DIRS`) as prunable, so a project that came through a retirement migration does not keep empty shells of those directories.

### Phase 5 — Prune empty managed root directories

`ALL_MANAGED_DIRS` minus `.trellis` (handled in Phase 3) is walked deepest-first by slash count. Each empty directory is `rmdirSync`'d, then the loop walks upward while parents are empty. Deepest-first matters: `.claude/skills` must go before `.claude`, or the parent rmdir fails on a non-empty directory.

Returns `{ deletedFiles, modifiedFiles, deletedDirs }` for the summary line.

---

## `.trellis/` handling

`.trellis/` is removed whole — no `--keep-config`, no `--keep-tasks`:

| Subdirectory | Status |
|---|---|
| `.trellis/scripts/` | Removed (template-managed) |
| `.trellis/spec/` | Removed (user specs; protected during update, gone here) |
| `.trellis/tasks/` | Removed (user data) |
| `.trellis/workspace/` | Removed (journals) |
| `.trellis/.runtime/` | Removed (session state) |
| `.trellis/config.yaml` | Removed |
| `.trellis/.developer` | Removed |
| `.trellis/.current-task` | Removed |
| `.trellis/.template-hashes.json` | Removed |

This is deliberately destructive for user data. The plan prints `WORKFLOW/ (entire directory — including your specs, task PRDs, journals, and memory)` before the prompt, and the command creates no backup. A "soft uninstall" that leaves orphan `.trellis/` content is a worse state than either endpoint: the leftovers reference removed scripts and sub-agent configs. There is no half-Trellis mode.

### Dirty-data guard — `collectUncommittedTrellisData`

`.trellis/spec/`, `.trellis/tasks/`, and `.trellis/workspace/` are user-authored and deleted with no backup. `uninstall()` calls `collectUncommittedTrellisData(cwd)` after rendering the plan and before the prompt. It runs `git status --porcelain -- .trellis/spec .trellis/tasks .trellis/workspace` and returns modified, staged, and untracked paths. A non-git repo or a missing `git` returns `[]`, and the guard is a no-op.

- **Hits** print a red warning (up to 20 paths, then "… and N more").
- **Interactive runs** see the warning; the existing prompt is the abort point.
- **`--dry-run`** shows the warning but never fails closed.
- **Scripted `--yes` runs fail closed**: with uncommitted data and no `--dry-run`, the command exits 1 before any write, unlink, or rm — unless `TRELLIS_ALLOW_DIRTY_UNINSTALL=1` is set, mirroring the homedir bypass.

---

## Boundaries

### What `uninstall` does not do

- **Touch a file outside `.template-hashes.json`.** User-added scripts in `.claude/hooks/`, user-defined agents, pre-existing `AGENTS.md` content outside the managed block — all preserved. Test `#7` covers the first; `test/commands/init-uninstall-overdelete.integration.test.ts` covers the markdown case.
- **Mutate user-authored sections of structured config.** Scrubbers strip only Trellis-emitted entries; other `settings.json` keys (`env`, `model`, `permissions`, `enabledPlugins`) survive. Test `#8`.
- **Touch git history.** No `git add`, no `git commit`, no `git rm`. The user commits the post-uninstall state.
- **Reverse migrations.** If a user installed an older version and migrated, uninstall removes the current manifest's files and reconstructs nothing.

### Best-effort cleanup

Phases 2, 4, and 5 use try/catch with empty handlers. The summary under-reports if an error fires. Aborting halfway would leave a worse state than finishing.

When a user reports a file surviving uninstall, check: was it in the manifest (if not, it was never Trellis-owned), was it blocked by permissions or AV, and was it inside a structured file that scrubbed to non-empty?

### Manifest as the scope contract

- In manifest, no structured spec → unlink.
- In manifest, structured spec, scrub returns `fullyEmpty` → unlink.
- In manifest, structured spec, content remains → write back the trimmed content.
- Not in manifest → invisible.

The corollary: a new structured config file requires both manifest tracking (automatic through `collectPlatformTemplates`) and a `StructuredFileSpec` row. Without the row, the file is unlinked whole and any user neighbors go with it.

---

## Common pitfalls

### 1. "Per-platform uninstall" does not exist

There is no `--platform` flag. The manifest is a flat path→hash record, so inferring ownership by prefix would be a guess. Removing one part of an install while keeping the rest is not a supported operation; uninstall is a single-shot full removal.

### 2. Adding a structured config file without a scrubber

**Symptom**: a user's custom keys in a newly managed JSON file are gone after uninstall — the file was unlinked because the planner had no spec.

**Cause**: the manifest tracks the file, but `buildStructuredFileSpecs` lacks a row, so the planner takes the plain-deletion branch.

**Fix**: add the spec row and its scrubber in the same change; see `uninstall-scrubbers.md` for the contract.

### 3. Forgetting that `cleanupEmptyDirs` refuses root dirs

**Symptom**: an empty `.claude/` survives.

**Cause**: `cleanupEmptyDirs` refuses anything in `ALL_MANAGED_DIRS` because `update` needs those roots. Phase 5 is the uninstall-only fixup.

**Fix**: already handled. If Phase 5 changes, preserve the deepest-first sort or nested managed directories leak.

### 4. Manifest drift after manual edits

**Symptom**: the plan shows "skipped N entries" for files the user deleted by hand; the structured-file phase still works.

**Cause**: working as designed — missing entries are recorded and skipped.

There is no "manifest is stale, run update first" warning; uninstall is the exit hatch and requires no prior intervention.

### 5. Hooks-JSON command matching is structural, not substring

The scrubber matches the trailing whitespace-delimited token of each `command`. A user hook whose body merely echoes a deleted path (`echo "see .claude/hooks/session-start.py"`) is preserved, because its trailing token is not the manifest path. See `uninstall-scrubbers.md` for the full matching contract; changing command shapes means changing the scrubber and its tests, not `uninstall.ts`.

---

## Test conventions

Tests live in `packages/cli/test/commands/uninstall.integration.test.ts`. Each runs `init({ yes: true, claude: true, force: true })` in a fresh tmpdir, then exercises one path.

Two behaviors have dedicated files: the `AGENTS.md` block-scrub fix is in `init-uninstall-overdelete.integration.test.ts`, and the dirty-data guard is in `uninstall-dirty-guard.integration.test.ts` (skipped when `git` or `python3` is unavailable, since it shells out to real `git status`).

| # | Scenario | What it pins down |
|---|---|---|
| 1 | `.trellis/` missing | Friendly no-op exit |
| 2 | `.trellis/` present, manifest missing | Error exit with a manual-cleanup hint |
| 3 | init → uninstall | Project is byte-clean afterwards |
| 4 | `--dry-run` | No filesystem mutation |
| 5 | Prompt `n` | Aborts with no mutation |
| 6 | User-modified manifest file | Still removed — manifest membership beats modification state |
| 7 | User-added file in a managed dir | Survives — manifest is the scope boundary |
| 8 | `.claude/settings.json` with extra user fields | Scrubber preserves user fields, strips Trellis hooks |

Do not mock `fs` for these tests; they use real tmpdirs. `beforeEach` makes a tmpdir and chdirs into it; `afterEach` restores `cwd` and removes it. That catches path and permission bugs a mocked fs would hide.

---

## Reference symbols

| Symbol | Location |
|---|---|
| `uninstall` | `commands/uninstall.ts:uninstall` |
| `UninstallOptions` | `commands/uninstall.ts:UninstallOptions` |
| `collectUncommittedTrellisData` | `commands/uninstall.ts:collectUncommittedTrellisData` (exported) |
| `buildStructuredFileSpecs` | `utils/managed-removal.ts:buildStructuredFileSpecs` |
| `buildManagedRemovalPlan` | `utils/managed-removal.ts:buildManagedRemovalPlan` |
| `executeManagedRemovalPlan` | `utils/managed-removal.ts:executeManagedRemovalPlan` |
| `StructuredFileSpec`, `PlannedDeletion`, `PlannedModification`, `ManagedRemovalPlan` | `utils/managed-removal.ts` |
| `renderPlan` | `commands/uninstall.ts:renderPlan` |
| `loadHashes` | `utils/template-hash.ts:loadHashes` |
| `pruneOrphanManifestKeys` | `utils/manifest-prune.ts:pruneOrphanManifestKeys` |
| `cleanupEmptyDirs`, `RETIRED_PLATFORM_DIRS`, `isRetiredPlatformPath` | `utils/managed-paths.ts` |
| `ALL_MANAGED_DIRS`, `isManagedRootDir`, `getConfiguredPlatforms` | `configurators/index.ts` |
| `TRELLIS_ALLOW_DIRTY_UNINSTALL` | checked by `dirtyUninstallBypassEnabled` in `commands/uninstall.ts` |
| `TRELLIS_ALLOW_HOMEDIR` | `utils/cwd-guard.ts` |
| Scrubbers | `utils/uninstall-scrubbers.ts` — see `uninstall-scrubbers.md` |
