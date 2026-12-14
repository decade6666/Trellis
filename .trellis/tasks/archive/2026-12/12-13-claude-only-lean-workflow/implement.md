# Implement — Claude-only lean Trellis + built-in relay

This task is **large** (D3): fine slices, Fable plan review (done 2026-12-13, folded into `design.md`), Sonnet implementers with one writer per slice, and a single review plus acceptance by the main session. Each child gets its own worktree and branch; C3's lives in the ClaudeCode.md repo. Nothing is committed, merged or pushed without a user request.

Rules for parallel implementers in one worktree: run only targeted `pnpm --filter <pkg> exec vitest run <files>` (and `python3 -m py_compile` for scripts). Never run `build`/`clean`, because `clean` wipes `dist` for everyone. Typecheck and full builds happen at integration, in the main session.

## Pre-flight (main session)

- [ ] Resolve the dirty main tree as the user decides (see prd Key Decisions K1).
- [ ] Baseline on clean `main`: `pnpm install && pnpm build && pnpm test && pnpm lint && pnpm typecheck`. Record pass/fail counts; pre-existing failures are not ours to fix.
- [ ] Step 0: generate `research/retired-files.txt` from a temp-dir `init` with every retired flag, then append `.trellis/scripts/common/cli_adapter.py` (design C1 step 0).

## C1 strip-non-claude-platforms

Parallel wave (disjoint ownership):

- [ ] **S1a registry** — `types/ai-tools.ts`, `configurators/**`, delete 18 non-Claude template dirs, `templates/{extract,template-utils}.ts`, `templates/markdown/agents.md`, `utils/{cwd-guard,file-writer}.ts`, `types/migration.ts` (comments only), `cli/index.ts` (init flags, `platforms`, upgrade `--tag`), `scripts/copy-templates.js`, compile-only edits in `commands/update.ts` (registry imports and the `"codex"`/`"zcode"` literals, no logic change). Tests: `test/{configurators,types}/**`, `test/templates/{extract,trellis,hook-timeouts}.test.ts`, the 15 platform template/configurator test files, `registry-invariants.test.ts` (incl. deleting docs-site drift tests).
- [ ] **S1b shared hooks** — `templates/shared-hooks/**` (host tables, envelopes, delete `inject-shell-session-context.py`), `test/templates/shared-hooks.test.ts`, `test/scripts/inject-workflow-state-kiro.integration.test.ts` (delete).
- [ ] **S1c init/uninstall/ablate** — `commands/{init,uninstall,ablate}.ts`, `utils/{managed-removal,uninstall-scrubbers,ablation-store}.ts`; tests `test/commands/{init*,uninstall*,ablate*,platforms*}`, `test/utils/{managed-removal,uninstall-scrubbers,ablation-store}*`.
- [ ] **S1d mem** — `packages/core/src/mem/**`, `packages/core/test/mem/**`, `commands/mem.ts`, `test/commands/mem-*`.
- [ ] **S1e channel** — `commands/channel/**`, `test/commands/channel*`.
- [ ] **S1f Python runtime** — `.trellis/scripts/**` and `templates/trellis/scripts/**` (identical edits), `templates/trellis/index.ts` (drop `cli_adapter.py`), `templates/trellis/config.yaml`, `test/scripts/**`.

Serial, after the wave:

- [ ] **S1g migration + distribution** — `commands/{update,upgrade}.ts` (logic: npm check removal, upgrade text, `keepIfModified`, bucket and hash-key drop), `utils/{manifest-prune,managed-paths,template-hash}.ts`, `migrations/index.ts` if needed, new `migrations/manifests/0.6.18-lean.1.json`, both `package.json` versions/keywords, `.github/workflows/publish.yml` (disable), README/README_CN/CONTRIBUTING*. Tests: `test/commands/update*`, `test/utils/{manifest-prune,template-hash}*`, migration fixture test (built from `833a5846`), manifest-path-is-file test, `upgrade` no-npm test.
- [ ] **S1h regression suite** — sole owner of `test/regression.test.ts`: remove or adapt the platform blocks (around 2767–8855, 8885–9410, 9535–9665, 9978–10785, 10915+), keep task/security/Windows/journal/version-notice regressions.
- [ ] **C1 integration (main session)** — `pnpm build && pnpm test && pnpm lint && pnpm typecheck`.

## C2 lean-workflow-relay (on top of integrated C1)

Parallel wave:

- [ ] **S2a hooks/settings/scripts** — `templates/shared-hooks/**`, `templates/claude/settings.json`, `configurators/claude.ts`, script trees: `task.py`, `common/{task_store,workflow_phase,session_context}.py` (jsonl seeding/gate removal; tolerant marker filter kept), `commands/update.ts` settings-scrub pass and its test, hook/script tests.
- [ ] **S2b workflow text** — `templates/trellis/workflow.md` (≤ 10 KB, header contract kept), `test/templates/trellis.test.ts` workflow assertions.
- [ ] **S2c skills/agents/commands + relay** — `templates/common/{skills,commands,bundled-skills}/**` (incl. new `trellis-relay/`), `templates/claude/agents/**`, `templates/trellis/agents/**`, `templates/markdown/spec/guides/*.md.txt`, `templates/trellis/config.yaml` (`relay:` comment block), `commands/init.ts` bootstrap text, `test/configurators/platforms.test.ts` bundled-skill list, template tests.

Serial:

- [ ] **S2d migration entries + regression** — append the C2 entries to `0.6.18-lean.1.json`; adapt C2-affected blocks of `regression.test.ts`.
- [ ] **C2 integration and dogfood (main session)** — full build/test/lint/typecheck; `node packages/cli/bin/trellis.js update --migrate` on this repo (design C2 §9); final greps.

## C3 claudecode-rules-slim (ClaudeCode.md, after C2 relay text is final)

- [ ] **S3a English trees** — `claude_md_Linux/**`, `claude_md_Windows/**` (identical edits), `REVIEW.md`, `.trellis/spec/rules/review-regression-cases.md`; gate mapping table in the C3 task.
- [ ] **S3b zh tree** (after S3a) — `claude_md_Linux_zh/**`.

## Done-checks

- **C1/C2 (AC1, AC2, AC4, AC5)**:
  - `pnpm build && pnpm test && pnpm lint && pnpm typecheck` pass; any difference from the baseline is only the deleted tests.
  - Platform grep with word-boundary identifier/path patterns (e.g. `\.codex\b|"codex"|--codex|codex\.ts`) over `packages/*/src .trellis/scripts`, compared against a committed allowlist (historical manifests, the retirement manifest, `RETIRED_PLATFORM_DIRS`).
  - Temp-dir `init -u t --claude -y` creates only `.claude/`, `.trellis/`, `AGENTS.md`.
  - The migration fixture test passes with and without `-f`.
  - Fresh-init `.claude/settings.json` has SessionStart only.
  - SessionStart in this repo with realistic stdin and an active task is ≤ 4 KB.
  - `wc -c templates/trellis/workflow.md` ≤ 10240.
  - `wc -c` of the relay SKILL.md ≤ 8192, and grep finds both default model names in it.
  - The booster grep `\b(MUST|Non-Negotiable|IMPORTANT|CRITICAL)\b` over `templates/common templates/claude/agents templates/trellis/agents templates/trellis/workflow.md`, excluding fenced code blocks, is empty.
  - `task.py create` writes no jsonl.
- **AC3**:
  - `node packages/cli/bin/trellis.js --version` shows `0.6.18-lean.1`.
  - The `update`/`upgrade` tests prove that no npm registry call is made.
- **AC6**:
  - `diff -rq claude_md_Linux claude_md_Windows` lists only `rules/git-security.md`.
  - The file list of `claude_md_Linux` equals that of `claude_md_Linux_zh`.
  - `cat claude_md_Linux/CLAUDE.md claude_md_Linux/rules/*.md | wc -c` ≤ 28672.
  - `grep -rn trellis-relay` over that repo, excluding `.trellis/tasks` and `.git`, finds no path or link.
  - The gate mapping table is complete.
- **AC7 (after R)**:
  - Both global packages report `0.6.18-lean.1`.
  - `diff -r ~/.claude/rules claude_md_Linux/rules` and `diff ~/.claude/CLAUDE.md claude_md_Linux/CLAUDE.md` are empty.
  - `~/.claude/skills/trellis-relay` is absent.

## Spec update (per child, before acceptance)

- **C1** updates these files under `.trellis/spec/cli/backend/`: `platform-integration`, `configurator-shared`, `commands-platforms`, `commands-mem`, `commands-channel`, `commands-update`, `commands-upgrade`, `migrations` (including `keepIfModified`), `uninstall-scrubbers`.
- **C2** updates `workflow-state-contract`, `commands-workflow`, `script-conventions`.

## Review and acceptance

For each child, the main session reviews the integrated diff once (correctness, scope, acceptance) and reports what was run, what was not run, and what failed. Spots that need explicit attention in that review:
- hash-based deletion and `keepIfModified`: modified or foreign files are never deleted;
- the settings scrub: it must not remove user hooks;
- the agy data-transfer limits in C3.

## R rollout — needs a separate explicit user go-ahead

Steps and rollback: `design.md` § R.
