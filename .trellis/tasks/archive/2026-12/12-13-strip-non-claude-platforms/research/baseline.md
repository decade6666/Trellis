# C1 baseline (worktree /home/decade/github/Trellis-c1, commit e9b186fe, clean)

- `pnpm install --frozen-lockfile && pnpm build`: PASS
- `pnpm test`: core 21 files / 399 passed, 1 skipped. cli 82 files: 1901 passed, 3 failed:
  - `regression.test.ts` "common/task_store.py is byte-identical in both trees" — dogfood copy committed in e9b186fe is the npm 0.6.17 build, missing post-release fix 36292d64. Fix in S1f by syncing `.trellis/scripts/common/task_store.py` from the template.
  - `templates/trellis.test.ts` two marketplace workflow tests — ENOENT, `marketplace` submodule not initialised in the worktree (environment).
- `pnpm lint`: PASS; `pnpm typecheck`: PASS
