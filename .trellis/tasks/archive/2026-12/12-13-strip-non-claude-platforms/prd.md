# C1 删除非 Claude 平台与退役迁移

Parent: `.trellis/tasks/12-13-claude-only-lean-workflow` — authoritative requirements in its `prd.md` (D1, D5, R1–R3, AC1–AC3), technical design in `design.md` § C1, slices S1a–S1h and done-checks in `implement.md`.

Worktree: `/home/decade/github/Trellis-c1`, branch `feat/claude-only-c1`. Retired-file list: `research/retired-files.txt` in this task (step 0).

Done when: C1 slices complete, `pnpm build && pnpm test && pnpm lint && pnpm typecheck` pass relative to baseline, migration fixture test passes with and without `-f`, C1 spec files updated, main session reviewed the integrated diff once.
