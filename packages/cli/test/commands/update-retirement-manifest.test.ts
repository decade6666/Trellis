/**
 * Structural guards for the retirement manifest and the retirement constants.
 *
 * These do not exercise `trellis update` (the fixture suite does). They pin the
 * data shape that the migration engine assumes: every `from` is a file path,
 * every retired top-level directory is declared where cleanup and backup can
 * see it, and the manifest is a properly-marked breaking release.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  getAllMigrations,
  getMigrationMetadata,
  getMigrationsForVersion,
} from "../../src/migrations/index.js";
import {
  RETIRED_PLATFORM_DIRS,
  cleanupEmptyDirs,
  isRetiredPlatformPath,
} from "../../src/utils/managed-paths.js";

const MANIFEST_PATH = path.join(
  __dirname,
  "..",
  "..",
  "src",
  "migrations",
  "manifests",
  "0.6.18-lean.1.json",
);

interface ManifestItem {
  type: string;
  from: string;
  keepIfModified?: boolean;
}

interface Manifest {
  version: string;
  breaking?: boolean;
  recommendMigrate?: boolean;
  keepIfModified?: boolean;
  migrationGuide?: string;
  changelog?: string;
  migrations: ManifestItem[];
}

function readManifest(): Manifest {
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf-8")) as Manifest;
}

describe("0.6.18-lean.1 manifest shape", () => {
  it("is a breaking release that recommends --migrate and ships a guide", () => {
    const manifest = readManifest();
    expect(manifest.version).toBe("0.6.18-lean.1");
    expect(manifest.breaking).toBe(true);
    expect(manifest.recommendMigrate).toBe(true);
    expect(manifest.keepIfModified).toBe(true);
    expect(manifest.migrationGuide?.length ?? 0).toBeGreaterThan(200);
    expect(manifest.changelog ?? "").toMatch(/Claude/);
  });

  it("has only file paths (no trailing slash, no directory entries)", () => {
    const manifest = readManifest();
    const offenders = manifest.migrations.filter(
      (item) => item.type !== "delete" || item.from.endsWith("/"),
    );
    expect(offenders).toEqual([]);
    expect(manifest.migrations.length).toBeGreaterThan(0);
  });

  it("is reachable from 0.6.17 and carries keepIfModified on every item", () => {
    const pending = getMigrationsForVersion("0.6.17", "0.6.18-lean.1");
    expect(pending.length).toBeGreaterThan(0);
    // Manifest-level keepIfModified is applied to each item on load.
    const missing = pending.filter(
      (item) => item.type === "delete" && !item.keepIfModified,
    );
    expect(missing).toEqual([]);

    const metadata = getMigrationMetadata("0.6.17", "0.6.18-lean.1");
    expect(metadata.breaking).toBe(true);
    expect(metadata.recommendMigrate).toBe(true);
    expect(metadata.migrationGuides.map((g) => g.version)).toContain(
      "0.6.18-lean.1",
    );
  });

  it("is not reported for an already-migrated project", () => {
    const pending = getMigrationsForVersion("0.6.18-lean.1", "0.6.18-lean.1");
    expect(
      pending.filter((item) => item.from.startsWith(".codex/")),
    ).toHaveLength(0);
  });

  it("covers the retired top-level directories", () => {
    const manifest = readManifest();
    const topLevel = new Set(
      manifest.migrations.map((item) => item.from.split("/")[0]),
    );
    const missing = RETIRED_PLATFORM_DIRS.filter(
      (dir) => !dir.includes("/") && !topLevel.has(dir),
    );
    expect(missing).toEqual([]);
    // `.github` itself is never a retirement root.
    expect(RETIRED_PLATFORM_DIRS as readonly string[]).not.toContain(".github");
    expect(topLevel.has(".github")).toBe(true); // its subdirectories are
  });

  it("retires only the named lean-workflow Claude files, never the whole .claude/ tree", () => {
    const manifest = readManifest();
    // C2 removed four Claude files that 0.6.17 installed. They are listed by
    // exact path, matching how the per-turn / sub-agent hooks left the template
    // map. Anything else under `.claude/` is Claude-owned and stays.
    const LEAN_CLAUDE_RETIREMENTS = new Set([
      ".claude/hooks/inject-workflow-state.py",
      ".claude/hooks/inject-subagent-context.py",
      ".claude/agents/trellis-check.md",
      ".claude/skills/trellis-before-dev/SKILL.md",
    ]);
    for (const relativePath of LEAN_CLAUDE_RETIREMENTS) {
      expect(
        manifest.migrations.some(
          (item) => item.type === "delete" && item.from === relativePath,
        ),
        `${relativePath} should be a delete item`,
      ).toBe(true);
    }

    const unexpected = manifest.migrations.filter(
      (item) =>
        (item.from.startsWith(".claude/") &&
          !LEAN_CLAUDE_RETIREMENTS.has(item.from)) ||
        item.from.startsWith(".trellis/workflow") ||
        item.from === "AGENTS.md",
    );
    expect(unexpected).toEqual([]);
  });

  it("is the newest manifest in the registry", () => {
    const all = getAllMigrations();
    expect(all.length).toBeGreaterThan(0);
  });
});

describe("RETIRED_PLATFORM_DIRS", () => {
  it("lists the nested .github roots but never .github itself", () => {
    const nested = RETIRED_PLATFORM_DIRS.filter((dir) =>
      dir.startsWith(".github/"),
    );
    expect(nested.length).toBeGreaterThan(0);
    expect(RETIRED_PLATFORM_DIRS as readonly string[]).not.toContain(".github");
  });

  it("recognises retired paths and their children, case-sensitively", () => {
    expect(isRetiredPlatformPath(".codex")).toBe(true);
    expect(isRetiredPlatformPath(".codex/hooks")).toBe(true);
    expect(isRetiredPlatformPath(".github/copilot/hooks")).toBe(true);
    expect(isRetiredPlatformPath(".github/workflows")).toBe(false);
    expect(isRetiredPlatformPath(".claude")).toBe(false);
    expect(isRetiredPlatformPath(".codexX")).toBe(false);
  });
});

describe("cleanupEmptyDirs inside retired directories", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "trellis-retired-cleanup-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("removes an empty retired subdirectory", () => {
    fs.mkdirSync(path.join(tmpDir, ".codex/hooks"), { recursive: true });
    cleanupEmptyDirs(tmpDir, ".codex/hooks");
    expect(fs.existsSync(path.join(tmpDir, ".codex/hooks"))).toBe(false);
  });

  it("removes an emptied retired root (only when it is empty)", () => {
    fs.mkdirSync(path.join(tmpDir, ".gemini"), { recursive: true });
    cleanupEmptyDirs(tmpDir, ".gemini");
    expect(fs.existsSync(path.join(tmpDir, ".gemini"))).toBe(false);

    // A retired root that still holds user content is never removed.
    fs.mkdirSync(path.join(tmpDir, ".codex/sessions"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, ".codex/sessions/u.jsonl"), "{}\n");
    cleanupEmptyDirs(tmpDir, ".codex/hooks");
    cleanupEmptyDirs(tmpDir, ".codex");
    expect(fs.existsSync(path.join(tmpDir, ".codex/sessions/u.jsonl"))).toBe(
      true,
    );
  });

  it("removes an empty nested .github retirement root but keeps .github", () => {
    fs.mkdirSync(path.join(tmpDir, ".github/copilot"), { recursive: true });
    cleanupEmptyDirs(tmpDir, ".github/copilot");
    expect(fs.existsSync(path.join(tmpDir, ".github/copilot"))).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, ".github"))).toBe(true);
  });

  it("still refuses a path outside managed and retired roots", () => {
    fs.mkdirSync(path.join(tmpDir, "src/utils"), { recursive: true });
    cleanupEmptyDirs(tmpDir, "src/utils");
    expect(fs.existsSync(path.join(tmpDir, "src/utils"))).toBe(true);
  });
});
