# C2 shared contract (all C2 slices write to this)

Source of truth for wording shared by workflow.md (S2b), skills/agents/relay (S2c) and hooks/scripts (S2a). Parent design: `../../12-13-claude-only-lean-workflow/design.md` § C2.

## Writing style

- State the goal, the reason, and what "done" means. Let the model choose the steps unless order matters.
- No booster words: MUST, NEVER, CRITICAL, IMPORTANT, Non-Negotiable, "mandatory", ALL-CAPS emphasis. Plain sentences.
- No rituals: no "ask permission to create a task", no "one question per message", no "convergence pass", no repeated "verify carefully".
- Documentation only when a decision is hard to reverse, surprising without context, and a real trade-off; otherwise a `Why:` code comment.
- Hard gates that stay (state once, plainly): commit, push, merge, branch deletion, destructive file operations, and publishing need an explicit user request.

## Task tiers (identical meaning everywhere; the model judges, criteria are guidance)

| Tier | Typical signals | Flow |
|---|---|---|
| small | local change, roughly ≤30 min, no interface / stored data / security impact | main session does it directly; a Trellis task is optional |
| medium | several files, or touches an interface or stored data, roughly 30 min–2 h | create a task, write goal + acceptance in `prd.md`; when no user decision is open, dispatch one implementer (`relay.implement_model`, default sonnet); main session reviews the diff once and accepts |
| large | cross-layer, migration, security boundary, several deliverables, >2 h or unknown | task with `prd.md` (+ `design.md`/`implement.md` when useful) split into disjoint slices, one writer per slice; fresh read-only plan review by `relay.plan_review_model` (default fable) before dispatch; user approves the plan; concurrent implementers (one per slice); main session integrates, runs the full checks, reviews once, accepts |

Ask the user only for decisions that are theirs (scope, behavior, risk, preference) — with a recommendation — as many as needed in one message; investigate everything the repo can answer.

## Relay config

`.trellis/config.yaml`:
```yaml
# relay:
#   implement_model: sonnet      # Agent model alias: sonnet | opus | haiku | fable
#   plan_review_model: fable
```
The relay skill reads these keys itself (no Python parser) and states the defaults in its text. Invocation override: `/trellis-relay impl=<alias> review=<alias>`. If the plan-review model is unavailable, stop and ask the user.

Relay backend: native background `Agent` calls with `subagent_type: trellis-implement` and `model: <implement_model>`. Dispatch prompt starts with `Active task: <task dir>` and names the slice's exclusive files. Implementers in a shared worktree run only targeted tests (no build/clean); the main session runs full build/test at integration. No separate relay-state files: progress lives in the task's `implement.md` checklist.

## Removed mechanisms

- UserPromptSubmit hook `inject-workflow-state.py` and PreToolUse Agent/Task hook `inject-subagent-context.py` (files deleted; settings entries removed; `update` scrubs stale entries).
- `implement.jsonl` / `check.jsonl` seeding in `task.py create`, the seed-only gate in `validate`/`start`, `start --allow-empty-context`.
- `trellis-check` agent (`.claude/agents/trellis-check.md`); `trellis-before-dev` skill (folded into the `trellis-implement` agent: it reads `prd.md`, then `design.md`/`implement.md` if present, then the relevant `.trellis/spec/**/index.md`).
- `[workflow-state:*]` blocks and platform marker blocks in workflow.md. The parser code that strips them stays as a tolerant no-op for old, user-modified workflow.md files.

## Kept

`task.py` lifecycle (`create`, `start` → `in_progress`, `finish`, `archive`), parent/child tasks, spec system, `trellis mem`, Channel (role cards in `.trellis/agents/`), SessionStart hook, `trellis-check` **skill** (short final-review checklist for the main session), `trellis-brainstorm`, `trellis-break-loop`, `trellis-update-spec`, `/trellis:continue`, `/trellis:finish-work`, `trellis-research` agent, `trellis-implement` agent.

## workflow.md header contract (parsers depend on it)

`# Development Workflow` … `## Phase Index` (compact summary, the part SessionStart injects — keep it ≤ 1.5 KB) … `## Phase 1: Plan`, `## Phase 2: Execute`, `## Phase 3: Finish`, each with `#### N.M Title` step headings that `get_context.py --mode phase --step N.M` returns. Steps may be renumbered/merged; keep step 1.1, 2.1, 3.3, 3.4 present (referenced by other text). Whole file ≤ 10 KB.

## Size targets

workflow.md ≤ 10 KB; relay SKILL.md ≤ 8 KB; SessionStart output ≤ 4 KB measured in this repo with stdin `{"session_id":"t","source":"startup"}` and an active task (today ≈ 7.9 KB).
