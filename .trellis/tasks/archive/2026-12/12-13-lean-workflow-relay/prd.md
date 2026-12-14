# C2 精简工作流并内置 relay

Parent: `.trellis/tasks/12-13-claude-only-lean-workflow` — requirements `prd.md` (D3, D4, R4, R5, AC1, AC4, AC5), design `design.md` § C2, slices S2a–S2d and done-checks in `implement.md`.

Depends on: C1 integrated (shared hooks, claude configurator, script trees, regression suite). Starts on top of the C1 branch.

Done when: C2 slices complete, full build/test/lint/typecheck pass, dogfood `update --migrate` on this repo succeeds, final platform and booster greps pass, C2 spec files updated, main session reviewed once.
