# `trellis upgrade` Command

How `trellis upgrade` behaves in this Claude Code-only fork.

This command is intentionally separate from `trellis update`:

- `trellis upgrade` tells the user how to install a newer **CLI binary**.
- `trellis update` updates a **project's bundled Trellis files** under
  `.trellis/` and `.claude/`.

---

## User-facing contract

```text
trellis upgrade [--dry-run]
```

Behavior:

- **Never installs anything and never contacts npm.** The fork is distributed
  from source; resolving `@mindfoldhq/trellis` from the public registry would
  replace this build with upstream and silently reintroduce every platform the
  fork removed.
- Prints the rebuild-and-install steps (`FORK_UPGRADE_STEPS` in
  `commands/upgrade.ts`):
  1. `pnpm build`
  2. `pnpm pack --pack-destination .` in `packages/core` and `packages/cli`
  3. `npm i -g ./mindfoldhq-trellis-core-*.tgz ./mindfoldhq-trellis-*.tgz`
- Prints verification commands (`trellis --version`,
  `npm ls -g @mindfoldhq/trellis-core`).
- `--dry-run` adds a "no changes made" line; the command mutates nothing in
  either mode, so the flag is purely informational.

There is no `--tag` flag. The pre-fork version picked an npm dist-tag from the
version string (`beta` / `rc` / `latest`); that inference is gone and must not
return — even a hypothetical `0.6.18-lean.1` would have fallen through to
`latest` and installed upstream.

---

## Implementation

- `commands/upgrade.ts` exports `FORK_UPGRADE_STEPS`, `formatUpgradeInstructions()`,
  and `upgrade(options)`.
- The command takes no injectable runner. It has no `node:child_process` import
  and no `fetch` call, so there is nothing to spawn or request.
- `cli/index.ts` wires `upgrade` with only `--dry-run`.

---

## Update hints

Any user-facing hint that previously said:

```text
npm install -g @mindfoldhq/trellis@latest
```

should now say `trellis upgrade`, which prints the fork instructions above.
This applies to CLI startup warnings and `trellis update` downgrade guidance.
The `trellis update` run itself no longer checks npm for a newer CLI, so there
is no "behind npm" banner to point at `trellis upgrade` in the first place.

---

## Test requirements (`test/commands/upgrade.test.ts`)

- The printed instructions contain the tarball install line and `pnpm build`;
  they do **not** contain `npm i(nstall) -g @mindfoldhq/trellis@`.
- `upgrade()` never calls `spawnSync`/`execSync` (child process is mocked).
- `upgrade()` never calls `fetch`.
- `--dry-run` reports no changes made.
- `formatUpgradeInstructions()` names both packages and the verification
  commands.
