# `trellis platforms` Command

Machine-readable report of which platforms are configured (active) in the
current project. Downstream tooling (docs, dashboards, other CLIs) can read
this instead of hand-maintaining a marker-file table that drifts as paths are
renamed.

Trellis installs for Claude Code only, so the report has one possible entry.
The command keeps the general shape — an array, sourced from the registry — so
a consumer written against it does not need to special-case a single-platform
world.

---

## User-facing contract

```text
trellis platforms [--json]
```

Behavior:

- Reads `getConfiguredPlatforms(cwd)` (`configurators/index.ts`) to find every
  platform with at least one Trellis-owned template recorded under its private
  `configDir`. A native config directory alone does not count. Template
  ownership comes from `.trellis/.template-hashes.json`, while each platform's
  distinct file layout comes from its `collectTemplates()` registry entry.
  `configurators/index.ts` supplies `displayName` (`AI_TOOLS[id].name`) and
  `configDir` (`AI_TOOLS[id].configDir`) from `types/ai-tools.ts`.
- `--json` prints `{"platforms": [{id, displayName, configDir}, ...]}` via
  `JSON.stringify(..., null, 2)`.
- Without `--json`, prints a human list: `  <displayName> (<id>) — <configDir>`
  per line, or `No platforms configured in this project.` when the list is
  empty.
- Both output modes exit 0, including the empty-list case — an empty result is
  not an error.

## Failure behavior

- On any thrown error, print `Error: <message>` and exit 1.
- When `DEBUG` or `TRELLIS_DEBUG` is set, also print the error stack.
- The command is a thin read over the same registry data `init` and `update`
  use, so a new entry in `AI_TOOLS` plus its `collectTemplates()` shows up here
  with no command change. See
  [platform-integration.md](./platform-integration.md).

## Test requirements

`packages/cli/test/commands/platforms.integration.test.ts` spawns the built CLI
binary, because `src/cli/index.ts` has import-time side effects that make a
direct unit import brittle. It covers:

- `--json` reports `id` / `displayName` / `configDir` sourced from the real
  `AI_TOOLS` registry (not hardcoded), which currently means exactly one
  `claude-code` entry with `configDir: ".claude"`.
- `--json` reports an empty `platforms` array (not an error) when the manifest
  records no Trellis-owned files.
- Human output lists `displayName` and `configDir` for the configured platform.
