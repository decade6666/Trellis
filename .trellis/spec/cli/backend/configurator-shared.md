# Configurator Shared Helpers

How `packages/cli/src/configurators/shared.ts` is structured: what it exports, what each helper guarantees, and the template-map contract that keeps `trellis init` and `trellis update` in agreement.

`configurators/claude.ts` is the only configurator, so the helpers here are not shared between platforms. They are shared between the two code paths that write the same files — `configureClaude()` at init and `collectPlatformTemplates()` at update — and that is the drift they exist to prevent:

- If the two paths render `{{PYTHON_CMD}}` differently, update's hash compare reports a phantom diff after every install.
- If the file set is described twice, the two descriptions disagree and update silently stops managing whichever file only one of them names (see "Template maps" below).

A helper belongs in `shared.ts` when it is needed by both the init write path and the update collect path, or when it is a pure template operation that the configurator would otherwise re-implement.

---

## Public helper roster

### Python command resolution

`setResolvedPythonCommand(cmd)` — called once by `commands/init.ts` after probing the host (`python` / `python3` / `py -3`). All later renders pick up the resolved value.

`resetResolvedPythonCommand()` — test helper. Unit tests that render without going through init call it in `beforeEach` / `afterEach` so module state does not leak between cases.

`getPythonCommandForPlatform(platform?)` — returns the resolved command if init has run; otherwise the static default (`python` on Windows, `python3` elsewhere). The optional `platform` argument exists for unit tests; production callers omit it, because passing it bypasses the resolved cache.

`replacePythonCommandLiterals(content)` — line-wise replacement of literal `python3` with the resolved command, skipping shebang lines. Idempotent, and a no-op when the resolved command is `python3`. It is applied to whole maps by `renderTemplateMap()`, so `.py`, `.md`, `.json`, and `.toml` content all get the right command without per-file calls. A writer that does not produce a platform map — `configurators/workflow.ts` writing `.trellis/` content — calls it directly.

### Placeholder substitution

`resolvePlaceholders(content, context?)` — the standard renderer.

| Placeholder | Source | Notes |
|---|---|---|
| `{{PYTHON_CMD}}` | `getPythonCommandForPlatform()` | Also handled by `replacePythonCommandLiterals` on every map write |
| `{{CMD_REF:name}}` | `ctx.cmdRefPrefix` | Claude's prefix is `/trellis:` |
| `{{EXECUTOR_AI}}` | `ctx.executorAI` | Prompt prose describing the executor |
| `{{USER_ACTION_LABEL}}` | `ctx.userActionLabel` | UI label for user-invocable actions |
| `{{CLI_FLAG}}` | `ctx.cliFlag` | `claude`, used in `--platform` examples |
| `{{#AGENT_CAPABLE}}…{{/AGENT_CAPABLE}}` | `ctx.agentCapable` | Kept iff true |
| `{{^AGENT_CAPABLE}}…{{/AGENT_CAPABLE}}` | `ctx.agentCapable` | Kept iff false |
| `{{#HAS_HOOKS}}…{{/HAS_HOOKS}}` | `ctx.hasHooks` | Kept iff true |
| `{{^HAS_HOOKS}}…{{/HAS_HOOKS}}` | `ctx.hasHooks` | Kept iff false |

Without a context it resolves `{{PYTHON_CMD}}` only. That mode is for content where the other placeholders never appear; passing the context is the default for anything derived from `templates/common/`. After conditional blocks are removed, blank-line runs of three or more are collapsed to two so a stripped block does not leave a five-line gap.

Adding a placeholder means adding its regex constant, a substitution in `resolvePlaceholders`, and a test in `test/configurators/shared.test.ts`.

### Template wrapping

`wrapWithSkillFrontmatter(name, content)` — prefixes a skill body with `---\nname: <name>\ndescription: "<desc>"\n---\n\n`. The description comes from the module-private `SKILL_DESCRIPTIONS` registry, keyed by the bare skill name (the `trellis-` prefix is stripped before lookup). A missing description throws at init. That is deliberate: a skill shipped without a description cannot be matched by the AI, so failing loudly beats shipping it silently.

`SKILL_DESCRIPTIONS` currently covers `start`, `continue`, `finish-work`, `before-dev`, `brainstorm`, `check`, `break-loop`, and `update-spec`. Adding a workflow skill under `templates/common/skills/` requires adding its description here.

### High-level template resolvers

These return `ResolvedTemplate[]` (`{ name, content }`) and are the entry points the configurator uses. Do not stitch `getCommandTemplates()` + `resolvePlaceholders()` + `wrapWithSkillFrontmatter()` by hand: that re-implements the filter and skip rules.

`filterCommands(templates, ctx)` — private. Removes `start` when `ctx.agentCapable && ctx.hasHooks`.

`resolveCommands(ctx)` — command templates as plain commands, filtered and placeholder-resolved. Claude is `agentCapable && hasHooks`, so `start` is dropped: SessionStart injects the workflow overview, and a user-facing `/trellis:start` would duplicate it. The emitted set is `continue` and `finish-work`.

`resolveSkills(ctx)` — the five single-file workflow skills (`before-dev`, `brainstorm`, `check`, `break-loop`, `update-spec`), each emitted as `trellis-<name>` with skill frontmatter and resolved placeholders. `start` is not among them; it is a command, and it is filtered on Claude.

`resolveBundledSkills(ctx)` — multi-file built-in skills under `templates/common/bundled-skills/` (`trellis-channel`, `trellis-meta`, `trellis-session-insight`, `trellis-spec-bootstrap`) as `ResolvedSkillFile[]`. Each entry carries a POSIX relative path under the skill name, such as `trellis-meta/references/core/template-pipeline.md`. Bundled `SKILL.md` files own their frontmatter, so this helper does not wrap them. Pass the result to `collectSkillTemplates()` as its third argument; omitting it ships no bundled files.

### Map builders

`collectSkillTemplates(skillsRoot, skills, bundledSkills?)` — single-file skills as `<skillsRoot>/<name>/SKILL.md`, plus bundled files at their relative paths under `<skillsRoot>/`.

`collectSharedHooks(hooksPath, platform)` — the hook scripts from `templates/shared-hooks/` that `platform` registers, keyed under `hooksPath`. The list comes from `SHARED_HOOKS_BY_PLATFORM` via `getSharedHookScriptsForPlatform()`. The configurator never hand-picks hook files: that table is also what `shared-hooks.test.ts` checks the hook config against (see `platform-integration.md` → "Shared hooks: distribution and invocation").

`renderTemplateMap(files)` — applies `replacePythonCommandLiterals` to every value of a map. The one place the Windows rewrite runs; `writeTemplateMap()` and `collectPlatformTemplates()` both go through it, which is what makes their bytes equal by construction.

`writeTemplateMap(cwd, files)` — renders through `renderTemplateMap()`, then writes every entry under `cwd`, creating parent directories. Keys are split on `/`, so a key must be POSIX. Idempotent.

---

## Template maps — the file set, described once

### 1. Scope / trigger

A configurator used to be described twice: `configure()` wrote files to disk and `collectTemplates` returned the same set for `trellis update` to diff. Two descriptions of one thing disagree eventually, and a one-sided edit ships silently. There is now exactly one description per configurator, and the parity oracle in `test/configurators/platforms.test.ts` enforces it in both directions.

### 2. Signatures

```typescript
// configurators/claude.ts
export function collectClaudeTemplates(): Map<string, string>;

export async function configureClaude(
  cwd: string,
  options?: PlatformConfigureOptions,
): Promise<void>;

// configurators/index.ts
interface PlatformFunctions {
  configure: (cwd: string, options?: PlatformConfigureOptions) => Promise<void>;
  collectTemplates?: () => Map<string, string>;
}

// configurators/shared.ts
export function renderTemplateMap(files: Map<string, string>): Map<string, string>;
export function writeTemplateMap(cwd: string, files: Map<string, string>): Promise<void>;

// configurators/index.ts
export function configurePlatform(
  platformId: AITool,
  cwd: string,
  options?: PlatformConfigureOptions,
): Promise<void>;
export function collectPlatformTemplates(
  platformId: AITool,
): Map<string, string> | undefined;
```

### 3. Contracts

**Map key** — a POSIX relative path from the project root, including the config-dir prefix (`.claude/settings.json`, `.claude/skills/trellis-check/SKILL.md`). Never absolute, never backslashed: `writeTemplateMap()` splits on `/`, and the same string is the hash key in `.template-hashes.json`, so a Windows-shaped key would produce a different manifest on Windows than on macOS. A key built from `path.join` goes through `toPosix()` first (`claude.ts` does this in `walkClaudeTemplateDir`).

**Map value** — the file's final content before the `python3` → `python` rewrite. Do not call `replacePythonCommandLiterals` per entry; `renderTemplateMap()` does it for the whole map on both paths.

**`collectTemplates` purity** — it takes no `cwd`, so it cannot read or write the project. Update gets the same answer regardless of project state. It may read bundled templates off the package's own directory, which is what `walkClaudeTemplateDir()` does.

**Configure derivation** — `configureClaude()` takes the map from
`collectClaudeTemplates()`, applies its opt-in residual to that map, and writes
it through `writeTemplateMap()`. It does not restate the file list.

**Residual** — work that survives after the shared writer and cannot be expressed as a path→content pair. A residual may act on the collected map before the single write (Claude's statusline adds one entry and replaces another) or after it (a side effect such as creating an intentionally empty directory). Either way it never adds a second description of the file set. Claude's residual is the statusline, and the file it adds is named in `CONFIGURE_ONLY_PATHS` so the oracle expects it.

**Nothing else may decide what installs.** No second directory walk, no extra write inside `configure` for a file the map could carry, and no "and also copy this one file" in `commands/init.ts`. Migrations name specific paths — that is their job, deleting or renaming files a previous version installed, which is a different question. Tests may assert specific paths; they are not the source of them.

### 4. Validation and error matrix

Every row is a build failure, not a runtime one. All live in `test/configurators/platforms.test.ts` unless noted.

| Condition | Failure |
|---|---|
| `configure` writes a path `collectTemplates` does not hold | "configurePlatform writes no file collectTemplates does not describe" — unless the path is in `CONFIGURE_ONLY_PATHS` |
| `collectTemplates` holds a path `configure` does not write | "configurePlatform writes collected templates byte-for-byte" |
| Contents differ between the two paths | Same test, byte compare |
| Contents differ only under `setResolvedPythonCommand("python")` | "agree under Windows python rendering" — the case a Linux/macOS run cannot see, because the rewrite is a no-op there |
| Running `configure` twice changes any byte | "`<id>` is not idempotent" |
| A declared shared hook has no invocation in the config | `test/templates/shared-hooks.test.ts` — see `platform-integration.md` |
| Registry entry omits `collectTemplates` | No failure. `collectPlatformTemplates` returns `undefined`, update skips the platform, and detection can never see it. Silent, which is why the entry has one |

One exemption exists: `CONFIGURE_ONLY_PATHS = new Set([".claude/hooks/statusline.py"])`. It is opt-in only and deliberately outside `collectTemplates`, because an entry there would force-install the statusline on every project. `regression.test.ts` `[statusline-opt-in]` locks it. Known consequence: init records the file in the manifest, `pruneOrphanManifestKeys` later drops it as an orphan (it is in neither `collectTemplates` nor a migration), so an opted-in statusline stops updating after the first `trellis update` and uninstall leaves it behind.

### 5. Good / base / bad

- **Good** — a new agent template is added under `src/templates/claude/agents/`. `walkClaudeTemplateDir()` picks it up, and both paths inherit it with no configurator edit.
- **Base** — a genuinely flag-dependent file. `configureClaude()` adds the extra entry to the collected map before writing, with a comment naming why `collectTemplates` cannot carry it.
- **Bad** — `configure` opens its own write for "just one more file" that the map could have carried. That file is then invisible to update: never hash-tracked, never updated, never uninstalled. The reverse assertion exists to catch exactly this.

### 6. Tests required

1. `test/configurators/platforms.test.ts` — the whole-registry assertions in §4 derive the platform list from `PLATFORM_IDS`, so they cover every registered platform. Do not add a per-platform copy.
2. `test/templates/claude.test.ts` — assert the *content* of what is emitted (which agents, which commands, `settings.json` shape). Assert against resolver output, not the map, so a rename in the map cannot pass silently.
3. If the change adds a residual, test the residual's own effect (a directory exists, a file is present), never the file set.
4. If a path must be exempt from the parity oracle, add it to `CONFIGURE_ONLY_PATHS` with a comment stating why and what the consequence is.

### 7. Wrong vs correct

Wrong:

```typescript
export async function configureFoo(cwd: string): Promise<void> {
  for (const agent of getAllAgents()) {
    await writeFile(path.join(cwd, ".foo/agents", `${agent.name}.md`), agent.content);
  }
  await writeFile(path.join(cwd, ".foo/config.json"), getConfig());
}

export function collectFooTemplates(): Map<string, string> {
  const files = new Map<string, string>();
  for (const agent of getAllAgents()) {
    files.set(`.foo/agents/${agent.name}.md`, agent.content);
  }
  return files; // config.json described nowhere
}
```

The file set is written down twice, and `config.json` is untracked on disk.

Correct:

```typescript
export function collectFooTemplates(): Map<string, string> {
  const files = new Map<string, string>();
  for (const agent of getAllAgents()) {
    files.set(`.foo/agents/${agent.name}.md`, agent.content);
  }
  files.set(".foo/config.json", resolvePlaceholders(getConfig()));
  return files;
}

export async function configureFoo(cwd: string, options?: PlatformConfigureOptions): Promise<void> {
  await writeTemplateMap(cwd, collectFooTemplates());
  // residual only — never a second file description
}
```

---

## Cross-path invariants

- **The file set is described once.** `collectClaudeTemplates()` is that description; `configureClaude()` writes it. See "Template maps".
- **`replacePythonCommandLiterals` runs once per map, in `renderTemplateMap`.** Both `writeTemplateMap()` and `collectPlatformTemplates()` go through it, so the rewrite cannot land on one path only.
- **Skill descriptions live in `SKILL_DESCRIPTIONS`.** Adding a workflow skill requires adding its entry; the wrapper throws at init when it is missing.
- **Bundled skills own their frontmatter.** `wrapWithSkillFrontmatter` is not applied to `resolveBundledSkills()` output. `collectSkillTemplates()` takes bundled files as a separate third argument for this reason.
- **Hook files come from `collectSharedHooks(hooksPath, platform)`.** The platform argument drives inclusion from `SHARED_HOOKS_BY_PLATFORM`; a hand-written file list would bypass the table the hook test checks.
- **`start` is filtered by the shared resolver.** A configurator that calls `getCommandTemplates()` directly re-introduces `start` on a hook-bearing host and skips placeholder resolution.

---

## Boundaries

`shared.ts` does not:

- **Read user input.** Init prompts, `--user`, `--force`, project-type detection — all in `commands/init.ts` and the configurator body.
- **Touch the network.** Everything operates on bundled templates loaded from `templates/common/index.ts` and `templates/shared-hooks/index.ts`.
- **Mutate the registry.** `types/ai-tools.ts:AI_TOOLS` is read-only from here.
- **Decide capability flags.** `agentCapable` / `hasHooks` come from the `TemplateContext` in `AI_TOOLS`.
- **Touch user-owned spec content.** `.trellis/spec/`, `.trellis/.developer`, `.trellis/tasks/`, `.trellis/workspace/`, and `.trellis/.current-task` belong to `commands/update.ts` migration logic, not to configurators.
- **Cache anything but the resolved Python command.** The single module-level variable exists because init runs once and configurators are called repeatedly afterward. Anything else with cross-call lifetime belongs at the init call site.

---

## Common pitfalls

### Adding host-specific behavior to `shared.ts`

Wrong:

```typescript
// In shared.ts
export function wrapClaudeAgent(name: string, content: string): string {
  return `---\nname: ${name}\ntype: claude-agent\n---\n${content}`;
}
```

Correct: that wrapping belongs in `configurators/claude.ts`. Promote a helper here only when both the init and update paths need it.

### Re-listing files inside `configure`

Wrong:

```typescript
export async function configureFoo(cwd: string): Promise<void> {
  await writeTemplateMap(cwd, collectFooTemplates());
  await writeFile(path.join(cwd, ".foo/extra.json"), getExtra()); // "just one more file"
}
```

Correct: put `.foo/extra.json` in `collectFooTemplates()` and delete the extra write. A residual runs after the writer and does something a map cannot express; it never adds a described file. The parity oracle fails on this shape.

### Calling `getCommandTemplates()` directly

Wrong:

```typescript
for (const cmd of getCommandTemplates()) { // includes start.md unconditionally
  files.set(`.claude/commands/trellis/${cmd.name}.md`, cmd.content);
}
```

Correct:

```typescript
for (const cmd of resolveCommands(ctx)) {
  files.set(`.claude/commands/trellis/${cmd.name}.md`, cmd.content);
}
```

`resolveCommands` applies the `start` filter and placeholder resolution.

### Missing skill description

Adding `templates/common/skills/foo.md` without a `SKILL_DESCRIPTIONS` entry throws at init. Add the entry, and a test asserting `wrapWithSkillFrontmatter("trellis-foo", "...")` does not throw.

### Reading `process.platform` inside a configurator helper

Wrong:

```typescript
const pythonCmd = process.platform === "win32" ? "python" : "python3";
```

Correct:

```typescript
const pythonCmd = getPythonCommandForPlatform();
```

The direct read ignores the resolved cache. On a Windows host where init resolved to `py -3`, the wrong form writes `python` and the hook fails at runtime.

### Missing `replacePythonCommandLiterals` outside a map

Platform configurators cannot hit this: everything they emit goes through `renderTemplateMap()`. It still applies to writers that do not produce a map.

Wrong:

```typescript
// configurators/workflow.ts
await writeFile(path.join(cwd, PATHS.WORKFLOW_GUIDE_FILE), workflowMd);
```

Correct:

```typescript
await writeFile(
  path.join(cwd, PATHS.WORKFLOW_GUIDE_FILE),
  replacePythonCommandLiterals(workflowMd),
);
```

### Caching at module scope

Wrong: a second module-level `let` memoizing derived values.

Correct: configurators are called from `configurePlatform()` and `collectPlatformTemplates()`. Pass derived values through arguments. The only module state is `resolvedPythonCommand`, which exists because init runs in a different process from the tests that exercise rendering.

---

## Test conventions

- `test/configurators/shared.test.ts` — `replacePythonCommandLiterals`, `getPythonCommandForPlatform`, `resolvePlaceholders` (substitutions, conditionals, blank-line cleanup, edge cases), and the template collectors.
- `test/configurators/index.test.ts` — `PLATFORM_IDS`, `CONFIG_DIRS`, `ALL_MANAGED_DIRS`, `isManagedPath`, `isManagedRootDir`, `resolveCliFlag`.
- `test/configurators/platforms.test.ts` — the `configure` ⟷ `collectTemplates` parity oracle (both directions, both rendering modes, idempotency) plus Claude content checks.
- `test/templates/claude.test.ts` — `settings.json` and agent content.

When adding a helper:

1. Add a unit test exercising the contract directly (input → output, error cases, idempotency).
2. If it produces map entries, the parity oracle already covers init/update agreement. Add a regression test only for behavior the oracle cannot see.
3. If it introduces a placeholder, add it to `resolvePlaceholders` and to `test/configurators/shared.test.ts`.

When removing a helper, delete its call sites first, then remove the export, then run `pnpm typecheck` and `pnpm test`.
