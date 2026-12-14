import chalk from "chalk";

/**
 * `trellis upgrade` for the Claude-only fork.
 *
 * This fork is not published to npm and must not resolve `@mindfoldhq/trellis`
 * from the public registry: doing so would silently replace the fork with
 * upstream, reintroducing every platform this fork removed. So the command
 * never spawns npm and never infers an npm dist-tag from the version string.
 * It prints how to rebuild and install the fork from source instead.
 */

export interface UpgradeOptions {
  dryRun?: boolean;
}

/** The exact steps a fork user runs to install a new build. */
export const FORK_UPGRADE_STEPS = [
  "pnpm build",
  "pnpm pack --pack-destination . (inside packages/core and packages/cli)",
  "npm i -g ./mindfoldhq-trellis-core-*.tgz ./mindfoldhq-trellis-*.tgz",
] as const;

export function formatUpgradeInstructions(): string {
  return [
    "This build of Trellis is a Claude Code-only fork and is not published to npm.",
    "`trellis upgrade` does not contact npm or install the upstream package.",
    "",
    "To install a newer fork build:",
    ...FORK_UPGRADE_STEPS.map((step, index) => `  ${index + 1}. ${step}`),
    "",
    "Then verify:",
    "  trellis --version",
    "  npm ls -g @mindfoldhq/trellis-core",
  ].join("\n");
}

export async function upgrade(options: UpgradeOptions = {}): Promise<void> {
  console.log(chalk.cyan("Trellis upgrade"));
  console.log(formatUpgradeInstructions());
  if (options.dryRun) {
    console.log(chalk.gray("\nDry run: no changes made."));
  }
}
