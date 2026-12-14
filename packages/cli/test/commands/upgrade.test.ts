/**
 * `trellis upgrade` in the Claude-only fork.
 *
 * The fork must never resolve `@mindfoldhq/trellis` from the public npm
 * registry: a successful `npm i -g @mindfoldhq/trellis` would replace this
 * build with upstream and silently reintroduce every retired platform. These
 * tests pin that behavior: no child process, no registry request, and the
 * printed instructions describe rebuilding from source.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const childProcess = vi.hoisted(() => ({
  spawnSync: vi.fn(),
  execSync: vi.fn(),
  exec: vi.fn(),
}));

vi.mock("node:child_process", () => childProcess);

import {
  FORK_UPGRADE_STEPS,
  formatUpgradeInstructions,
  upgrade,
} from "../../src/commands/upgrade.js";

describe("upgrade command (Claude-only fork)", () => {
  let logSpy: ReturnType<typeof vi.spyOn>;
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    childProcess.spawnSync.mockClear();
    childProcess.execSync.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function output(): string {
    return logSpy.mock.calls
      .flat()
      .map((part) => String(part))
      .join("\n");
  }

  it("prints the rebuild-and-install steps instead of an npm install", async () => {
    await upgrade({});

    const text = output();
    expect(text).toContain("npm i -g ./mindfoldhq-trellis-core-*.tgz");
    expect(text).toContain("pnpm build");
    expect(text).toContain("pnpm pack");
    // Pointing at the npm package would install upstream, not this fork.
    expect(text).not.toMatch(/npm i(nstall)? -g @mindfoldhq\/trellis@/);
  });

  it("never spawns a child process", async () => {
    await upgrade({});
    await upgrade({ dryRun: true });

    expect(childProcess.spawnSync).not.toHaveBeenCalled();
    expect(childProcess.execSync).not.toHaveBeenCalled();
  });

  it("never requests the npm registry", async () => {
    await upgrade({});
    await upgrade({ dryRun: true });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("dry run says nothing was changed", async () => {
    await upgrade({ dryRun: true });
    expect(output()).toContain("no changes made");
  });

  it("instructions name both packages", () => {
    const text = formatUpgradeInstructions();
    expect(text).toContain("Claude Code-only fork");
    expect(text).toContain("trellis --version");
    for (const step of FORK_UPGRADE_STEPS) {
      expect(text).toContain(step);
    }
  });
});
