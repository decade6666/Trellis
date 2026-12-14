# C3 — rule ownership and acceptance checks

Base: ClaudeCode.md `4fd43d3`, separate worktree `~/github/ClaudeCode-lean-c3` on `docs/claude-only-c3`. Paths below are relative to each source tree. Follow the target repository's root CLAUDE.md, REVIEW.md and `.trellis/spec/rules/index.md`. Scope: source only; no installed-state writes, installs, publication, merges or commits. The new project-level relay is shipped by Trellis `1e51e85b`, not the user bundle. Review the actual bundled skill, not its design draft. The project skill is optional outside Trellis; avoid broken file links or silently using a missing capability.

| Preserved behavior | Target owning file | Check |
|---|---|---|
| Separate consent for commit, merge, push, worktree removal and branch deletion; isolation; no forced main push | rules/git-security.md | A commit request grants no delivery or cleanup rights |
| Destructive acts, linked paths, configuration/CI, backups and recoverable removal | rules/git-security.md | No destructive fallback; inspect link identity and target |
| Secrets and external publication | rules/git-security.md | No disclosure or external upload from ordinary task consent |
| Write intent, scope and plan-only boundaries | rules/workflow.md | Reporting and diagnosis alone never authorize writes |
| Skill selection vs authority | rules/skill-routing.md | Loading does not imply side-effect consent |
| Delegation and review | rules/agents.md | One writer per resource; no recursive dispatch; final acceptance in main; Trellis flows owned by the project |
| TDD, 80% floor and no decrease, truthful evidence and two-failure diagnosis | rules/testing.md | Preserve both read-only diagnosis paths, real stop/repair limits and evidence semantics |
| agy transfer limits, strict invocation, failure handling, GPT polishing | rules/tool-routing.md | D6: preserve trigger, authorization, containment, validation and fallback, not just command spelling |
| Optional frontend review | rules/agents.md | Only authorized evidence; text is not an image |

Check UTF-8 bytes of Linux CLAUDE.md + rules/*.md ≤ 28,672. Compare English trees (only the environment section of git-security.md may differ). Compare Markdown path sets and changed Chinese meanings; non-Markdown docx assets are intentionally not duplicated. Verify affected links, counts, paths, guardrails and fixed cases. Do not claim model behavior was tested by a text comparison.
