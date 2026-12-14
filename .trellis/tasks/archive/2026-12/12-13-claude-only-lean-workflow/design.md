# Design — Claude-only lean Trellis + built-in relay

Parent task. Requirements and decisions live in `prd.md`; this file records the technical shape. Three child tasks implement it (C1 → C2 → C3), then a separately confirmed rollout (R). A Fable plan review (2026-12-13) was folded in; its findings are cited as [FR#n].

## Boundaries

| Child | Repo / write scope | Depends on |
|---|---|---|
| C1 strip-non-claude-platforms | Trellis fork: `packages/cli`, `packages/core`, `.trellis/scripts` + template mirror, README/CONTRIBUTING/package metadata | step 0 (manifest list generated on untouched code) |
| C2 lean-workflow-relay | Trellis fork: workflow, hooks, skills, agents, commands, init bootstrap text, relay skill; dogfood regeneration via `update --migrate` | C1 integrated (shared files) |
| C3 claudecode-rules-slim | `~/github/ClaudeCode.md`: three rule trees + `REVIEW.md` + `.trellis/spec/rules/review-regression-cases.md` | C2 relay text final |
| R rollout | global install of fork CLI + core; sync `CLAUDE.md`/`rules/` to `~/.claude`; remove user-level relay | C1–C3, explicit user go-ahead |

Historical upstream manifests (≤ 0.6.17) stay untouched (immutability guard `scripts/create-manifest.js:66–90`). Everything ships as one fork version `0.6.18-lean.1` with one retirement manifest that C1 creates and C2 appends to [FR over-eng]. Version selection works for 0.6.17 projects (`utils/compare-versions.ts:34–46`, `migrations/index.ts:85–89`).

## C1 — Remove non-Claude platforms

**Step 0 (before any deletion, on untouched code)** [FR#6]: in a temp dir run the current CLI `init -u t --claude --cursor --codex --gemini …` (every retired flag) and record every created file outside `.claude/` and `.trellis/`, plus `.trellis/scripts/common/cli_adapter.py`. This list (committed as `research/retired-files.txt`) is the source of the manifest's `delete` actions. File paths only — no directory entries [FR#5].

1. **Registry**: shrink `AITool`/`TemplateDir`/`CliFlag`/`AI_TOOLS` (`types/ai-tools.ts`) and `PLATFORM_FUNCTIONS` (`configurators/index.ts`) to `claude-code`; delete 21 configurators and 18 template dirs; strip non-Claude branches from `configurators/shared.ts`, `templates/extract.ts`, `templates/shared-hooks/index.ts`; delete `inject-shell-session-context.py`; init keeps `--claude` (default); `platforms` lists one entry; `utils/{cwd-guard,file-writer}.ts`, `types/migration.ts` platform mentions cleaned [FR#9].
2. **Hooks (Python)**: remove host tables and non-Claude envelopes from the three Claude hooks (C2 later deletes two of them).
3. **Python runtime** (both script trees, identical edits): delete `common/cli_adapter.py` and its registration in `templates/trellis/index.ts:44,104` [FR#9]; reduce `active_task.py` to Claude + `TRELLIS_CONTEXT_ID` + shell ticket; drop Codex dispatch mode from `task_store.py`/`config.py`/`config.yaml`.
4. **mem**: keep the Claude adapter only; remove six adapters, their paths, SQLite helpers used only by them, OpenCode child merging; `MEM_SOURCE_KINDS = ["claude"]`.
5. **channel**: remove Codex adapter, sandbox option, `agent-loader` union, `dev-parse-trace` Codex parsing.
6. **uninstall/ablate**: remove non-Claude entries from `utils/managed-removal.ts`, `utils/uninstall-scrubbers.ts`.
7. **Retirement migration** (D5):
   - Manifest `0.6.18-lean.1.json`: `delete` actions from step 0's list; `breaking: true`, `recommendMigrate: true`, `migrationGuide` (required by `regression.test.ts:9315`) so a plain `update` stops with "run `trellis update --migrate`" instead of bumping `.version` and skipping the migration forever (`update.ts:2330–2356`, `2710`) [FR#2].
   - **`keepIfModified`** manifest/item flag: `classifyMigrations` puts modified or unhashed items into a "listed, kept" bucket regardless of `-f` or the prompt (today's default is backup-then-delete, `update.ts:1795–1806, 1961–1963`); for kept items, also drop their hash keys so a later uninstall can't remove them [FR#3, nit].
   - Hash preservation already exists: `manifest-prune.ts:69–75` keeps every manifest `from`/`to`. Only add a regression test [FR over-eng].
   - `RETIRED_PLATFORM_DIRS` lives in `utils/managed-paths.ts`, used by `cleanupEmptyDirs` and `BACKUP_DIRS` (`update.ts:1259`) so retired dirs are backed up before deletion; never includes `.github` itself [FR#8].
   - `AGENTS.md`: unchanged — init keeps writing it, and it is not in the manifest [FR#7, see Key Decisions in prd].
8. **Distribution**: version `0.6.18-lean.1` in both `packages/cli` and `packages/core`. Remove the npm-latest check (`update.ts:1373–1386, 2115–2140`); `trellis upgrade` prints fork rebuild/install instructions (today a `-lean` version would fall through to npm `latest`, `upgrade.ts:52–54`) and the `--tag` option goes (`cli/index.ts:187–200`). `.github/workflows/publish.yml`: disabled (fork must not publish to npm) [FR nit].
9. **Tests**: delete the 18 platform-only test files, `core/test/mem/adapters-devin.test.ts`, and the docs-site drift tests `registry-invariants.test.ts:216–277` (CI clones the submodule; docs-site is out of scope) [FR#10]; trim shared suites; `regression.test.ts` is edited by a single serial slice [FR#9]. New tests: Claude-only init output; migration fixture (below); prune keeps migration paths; manifest `from` paths are files; `upgrade` never calls npm.
10. **Docs/meta**: README/README_CN/CONTRIBUTING*, package keywords, `copy-templates.js` comment. Dogfood dirs are **not** deleted by hand — this repo is the real-world migration test, run in C2 [FR#13].

Migration fixture (AC2): snapshot a project initialised at commit `833a5846` (0.6.17 release; the repo has no tags) with `--claude --codex --gemini`; edit one Codex file; add a foreign file under `.codex/`; add a `settings.json` containing the old hook entries. Assert: plain `update` exits non-zero with the migrate message; `update --migrate` and `update --migrate -f` both delete unmodified files, keep and list the edited one, keep the foreign file, back up retired dirs.

OS portability code (`process.platform`, Windows paths) stays.

## C2 — Lean workflow + built-in relay

Principles from the reference notes: goal + reason + done criteria; the model chooses the steps; one final review; no booster words; documentation only when a decision is hard to reverse, surprising, and a real trade-off — otherwise a `Why:` comment.

1. **Injection**: Claude settings keep only SessionStart. UserPromptSubmit (`inject-workflow-state.py`) and PreToolUse Agent/Task (`inject-subagent-context.py`) are removed from templates.
   - **Settings scrub** [FR#1]: `update.ts` gets a structured JSON pass over `.claude/settings.json` that removes hook entries whose command references either script. It runs whether or not the file was modified, and before the hook files are deleted. Reason: a stale entry points to a missing script → `python3` exits 2 → Claude Code treats that as blocking, dropping every prompt or Agent call. Tested.
   - Hook files are added to the retirement manifest as `delete` (with `keepIfModified`).
2. **SessionStart** slimmed to: current task + status, short workflow summary, spec index list, update hint. Target ≤ 4 KB measured in this repo with realistic stdin (`{"session_id":"t","source":"startup"}`) and an active task [FR AC4].
3. **workflow.md** rewritten to ≤ 10 KB; parser contract kept (`## Phase Index`, `## Phase N: …`, step headings, `get_context.py --mode phase --step`). The `[workflow-state:*]`/platform-marker filter code stays as a tolerant no-op so projects that keep a modified old `workflow.md` don't show raw markers [FR#11].
4. **Tiers** (D3/D4; criteria are guidance, the model judges):
   - small (local, ~≤30 min, no interface/data/security impact): main session inline; task optional.
   - medium: task + `prd.md` with goal and acceptance; once no user decision remains, one Sonnet implementer; main session reviews once and accepts.
   - large (cross-layer, migration, security boundary, several deliverables, >2 h or unknown): fine disjoint slices → fresh read-only Fable plan review → user approves → concurrent Sonnet implementers, one per slice → main session reviews once and accepts.
5. **Gates removed**: task-creation consent ritual, one-question-per-message, PRD convergence pass, jsonl seeding + seed-only gate in `task.py validate/start`, mandatory design/implement, self-fixing `trellis-check` agent, independent testing agent, dual perspectives. `task.py start` still sets `in_progress`. Commit/push/destructive actions still need an explicit user request.
6. **Skills/agents/commands**: `trellis-brainstorm` rewritten short (evidence first; ask only user-owned decisions, with recommendations, as many per message as needed; proceed when none remain). `trellis-before-dev` folded into the `trellis-implement` agent (reads `prd.md` + relevant spec index; dispatch prompt names the task path). `trellis-check` skill kept as a short final-review checklist; `trellis-check` agent deleted. `break-loop`, `update-spec`, `continue`, `finish-work`, bundled skills (`trellis-meta`, `trellis-channel`, `trellis-session-insight`), `trellis-research` agent, Channel role cards (`templates/trellis/agents/*`), spec guide templates, and `commands/init.ts` bootstrap text (`:409,508,692–700`) lose jsonl/check-agent/platform references and booster words [FR#9].
7. **trellis-relay**: bundled Claude skill `templates/common/bundled-skills/trellis-relay/SKILL.md`, ≤ 8 KB, written fresh from the tiers above. Backend: native background `Agent` calls (`subagent_type: trellis-implement`). Models: the skill reads `.trellis/config.yaml` `relay.implement_model` / `relay.plan_review_model` itself and states the defaults (sonnet / fable) in its text — no Python parser [FR AC5]. Accepted values are Agent aliases (sonnet/opus/haiku/fable); if the plan-review model is unavailable, stop and ask. Override: `/trellis-relay impl=<m> review=<m>`. Parallel implementers in one worktree run only targeted tests — no `build`/`clean` — and the main session runs the full build at integration [FR#9]. `config.yaml` template documents the `relay:` keys (commented defaults).
8. **Migration entries** appended to `0.6.18-lean.1.json` (file paths only): the two hook scripts, `.claude/agents/trellis-check.md`, `.claude/skills/trellis-before-dev/SKILL.md`.
9. **Dogfood**: build, then run `node packages/cli/bin/trellis.js update --migrate` on this repo; check that retired dirs go away (the locally modified `.codex/hooks/inject-subagent-context.py` must be listed and kept), `.claude/` matches templates, and sessions start without hook errors [FR#13].
10. **Final grep (AC1/AC4)** runs here, after C2, since C2 owns the remaining text files.

## C3 — User-level rules (ClaudeCode.md)

Follow that repo's `CLAUDE.md`: identical edits in `claude_md_Linux/**` and `claude_md_Windows/**` (only `rules/git-security.md` may differ), then incremental `claude_md_Linux_zh/**`; commits `docs(ccg): ...`; read its `REVIEW.md` before reviewing [FR#14].

- Remove `skills/trellis-relay/` from all three trees; fix references in `REVIEW.md:93` and `.trellis/spec/rules/review-regression-cases.md:202–208` [FR#14].
- `rules/agents.md`: Process Tiers, Parallelism, and the relay collaboration contract become a short pointer — in Trellis projects, tiers and delegation follow the project's `trellis-relay` skill; elsewhere, delegate when there's a clear benefit.
- `rules/testing.md`: keep TDD and honest verification reports; compress the two-failure checkpoint but keep the agy/other-model consultation (D6); drop the independent-testing section.
- `rules/tool-routing.md`: keep the agy boundary and GPT polishing (D6), compressed to their constraints.
- `rules/workflow.md`, `skill-routing.md`, `performance.md`, `CLAUDE.md`: remove relay routing, booster words, duplication.
- Hard gates keep their meaning: commit/push/merge/branch-delete authorization, destructive-operation confirmation, secrets, external publication, agy data-transfer limits. A mapping table in the C3 task records each gate's new location.
- Target: Linux `CLAUDE.md + rules/*.md` ≤ 28 KB (today ~56 KB).

## R — Rollout (separate confirmation)

1. `pnpm build`, then `pnpm pack` in `packages/core` and `packages/cli` (pnpm rewrites `workspace:*`), `npm i -g core.tgz cli.tgz` [FR#4]. Verify `trellis --version` and `npm ls -g @mindfoldhq/trellis-core` both show `0.6.18-lean.1`.
2. Copy `claude_md_Linux/CLAUDE.md` and `rules/` to `~/.claude/` (file copy, no `rsync --delete`; `~/.claude` holds other content such as cc-switch links); remove `~/.claude/skills/trellis-relay/` [FR AC7].
3. Projects: user runs `trellis update --migrate` per project when convenient. Until then, that project has no relay (accepted, see Key Decisions) [FR#15].

Rollback: `npm i -g @mindfoldhq/trellis@0.6.17` (pulls the matching official core); restore the previous ClaudeCode.md commit and re-copy; projects keep update's backups.

## Risks

- Upstream divergence is permanent (D1).
- Retirement list completeness: generated from a real all-platform init, plus `cli_adapter.py`; fixture test covers it.
- Planning discipline relies on SessionStart + skills after per-turn injection is gone (D4).
- Mixed files (`.codex/config.toml` with user keys) count as modified → listed and kept, never auto-deleted.
