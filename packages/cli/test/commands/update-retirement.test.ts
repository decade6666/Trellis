/**
 * Retirement migration (`0.6.18-lean.1`) and fork distribution guarantees.
 *
 * The fixture is a trimmed snapshot of a real `trellis init -u t -y --claude
 * --codex --gemini` run on 0.6.17 (the last upstream release). Only the files
 * the retirement manifest actually touches are kept; large template bodies are
 * replaced by placeholders because classification compares content against the
 * recorded hash, not against upstream bytes.
 *
 * Covers:
 *  - a plain `trellis update` stops and asks for --migrate;
 *  - `--migrate` and `--migrate -f` delete unmodified retired files, keep and
 *    list edited ones (dropping their hash), and leave foreign files alone;
 *  - retired directories are backed up before deletion;
 *  - update makes no npm registry request.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("figlet", () => ({
  default: { textSync: vi.fn(() => "TRELLIS") },
}));

vi.mock("inquirer", () => ({
  default: { prompt: vi.fn().mockResolvedValue({ proceed: true }) },
}));

vi.mock("node:child_process", () => ({
  execSync: vi.fn().mockImplementation((cmd: string) => {
    const py = process.platform === "win32" ? "python" : "python3";
    return cmd === `${py} --version` ? "Python 3.11.12" : "";
  }),
}));

import { update } from "../../src/commands/update.js";
import inquirer from "inquirer";
import { DIR_NAMES } from "../../src/constants/paths.js";
import { VERSION } from "../../src/constants/version.js";
import { loadHashes } from "../../src/utils/template-hash.js";

const FIXTURE_DIR = path.join(
  __dirname,
  "..",
  "fixtures",
  "project-0.6.17-trimmed",
);

/** Files the update fixture project ships and the retirement migration owns. */
const UNMODIFIED_RETIRED = [
  ".codex/hooks.json",
  ".codex/agents/trellis-check.toml",
  ".gemini/settings.json",
  ".gemini/agents/trellis-check.md",
  ".gemini/commands/trellis/continue.toml",
  ".agents/skills/trellis-check/SKILL.md",
];

/** The file the test edits before migrating; it must survive. */
const EDITED_RETIRED = ".codex/config.toml";

/** A file Trellis never wrote under a retired directory; it must survive. */
const FOREIGN_RETIRED = ".codex/sessions/user.jsonl";

describe("0.6.18-lean.1 retirement migration", () => {
  let tmpDir: string;
  let exitSpy: ReturnType<typeof vi.spyOn>;

  function projectFile(relativePath: string): string {
    return path.join(tmpDir, relativePath);
  }

  function logOutput(): string {
    return vi
      .mocked(console.log)
      .mock.calls.flat()
      .map((part) => String(part))
      .join("\n");
  }

  function stageFixture(): void {
    fs.cpSync(FIXTURE_DIR, tmpDir, { recursive: true });
    // The fixture is a 0.6.17 project; keep that stamp even if the manifest's
    // own version later moves.
    expect(fs.readFileSync(projectFile(".trellis/.version"), "utf-8")).toBe(
      "0.6.17",
    );
  }

  function editOneAndAddForeignFile(): void {
    fs.appendFileSync(
      projectFile(EDITED_RETIRED),
      "\n# local edit that must survive the retirement\n",
    );
    fs.mkdirSync(path.dirname(projectFile(FOREIGN_RETIRED)), {
      recursive: true,
    });
    fs.writeFileSync(projectFile(FOREIGN_RETIRED), '{"user":"session"}\n');
  }

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "trellis-retire-"));
    vi.spyOn(process, "cwd").mockReturnValue(tmpDir);
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    const noop = () => {};
    vi.spyOn(console, "log").mockImplementation(noop);
    vi.spyOn(console, "error").mockImplementation(noop);
    vi.spyOn(console, "warn").mockImplementation(noop);
    exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation(() => undefined as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("a plain update stops and asks for --migrate, changing nothing", async () => {
    stageFixture();
    editOneAndAddForeignFile();

    // Real `process.exit(1)` stops the process. The mock throws instead of
    // returning so the test can prove the run really halted at the gate —
    // with a returning mock, update() would keep writing files.
    exitSpy.mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code ?? ""})`);
    }) as never);

    await expect(update({})).rejects.toThrow("process.exit(1)");

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(logOutput()).toContain("trellis update --migrate");
    // Nothing was deleted, and the version stamp did not move.
    for (const relativePath of UNMODIFIED_RETIRED) {
      expect(fs.existsSync(projectFile(relativePath))).toBe(true);
    }
    expect(fs.readFileSync(projectFile(".trellis/.version"), "utf-8")).toBe(
      "0.6.17",
    );
  });

  it("update --dry-run previews without exiting or touching files", async () => {
    stageFixture();
    editOneAndAddForeignFile();

    await update({ dryRun: true });

    expect(exitSpy).not.toHaveBeenCalled();
    for (const relativePath of UNMODIFIED_RETIRED) {
      expect(fs.existsSync(projectFile(relativePath))).toBe(true);
    }
  });

  it("update --migrate deletes unmodified retired files, keeps the edited and foreign ones, and backs up", async () => {
    stageFixture();
    editOneAndAddForeignFile();
    const editedBefore = fs.readFileSync(projectFile(EDITED_RETIRED), "utf-8");

    // No `-f`, no `-s`: the modified file must not be prompted about either.
    // The only prompt allowed in plain --migrate is the final "Proceed?"
    // confirm; a per-file migration prompt would carry name "choice".
    vi.mocked(inquirer.prompt).mockClear();

    await update({ migrate: true });

    expect(exitSpy).not.toHaveBeenCalled();
    const promptedNames = vi
      .mocked(inquirer.prompt)
      .mock.calls.map((call) => {
        const questions = call[0] as unknown;
        const question = Array.isArray(questions) ? questions[0] : questions;
        return (question as { name?: string }).name;
      })
      .filter((name) => name !== undefined);
    expect(promptedNames).not.toContain("choice");

    for (const relativePath of UNMODIFIED_RETIRED) {
      expect(fs.existsSync(projectFile(relativePath)), relativePath).toBe(
        false,
      );
    }
    // Edited file: kept with its local content, and listed in the report.
    expect(fs.readFileSync(projectFile(EDITED_RETIRED), "utf-8")).toBe(
      editedBefore,
    );
    expect(logOutput()).toContain(EDITED_RETIRED);
    // Foreign file: never touched.
    expect(fs.existsSync(projectFile(FOREIGN_RETIRED))).toBe(true);

    // The kept file's manifest key is gone so a later uninstall cannot delete it.
    const hashes = loadHashes(tmpDir);
    expect(hashes).not.toHaveProperty(EDITED_RETIRED);
    expect(hashes).not.toHaveProperty(".codex/hooks.json");

    // Retired directories were snapshotted before deletion.
    const entries = fs.readdirSync(path.join(tmpDir, DIR_NAMES.WORKFLOW));
    const backupDirs = entries.filter((e) => e.startsWith(".backup-"));
    expect(backupDirs).toHaveLength(1);
    const backupDir = path.join(
      tmpDir,
      DIR_NAMES.WORKFLOW,
      backupDirs[0] as string,
    );
    expect(fs.existsSync(path.join(backupDir, EDITED_RETIRED))).toBe(true);
    expect(fs.existsSync(path.join(backupDir, ".gemini/settings.json"))).toBe(
      true,
    );

    // Version advanced to the fork build.
    expect(fs.readFileSync(projectFile(".trellis/.version"), "utf-8")).toBe(
      VERSION,
    );
  });

  it("update --migrate -f behaves the same: force never deletes a modified retired file", async () => {
    stageFixture();
    editOneAndAddForeignFile();
    const editedBefore = fs.readFileSync(projectFile(EDITED_RETIRED), "utf-8");

    await update({ migrate: true, force: true });

    expect(fs.readFileSync(projectFile(EDITED_RETIRED), "utf-8")).toBe(
      editedBefore,
    );
    expect(fs.existsSync(projectFile(FOREIGN_RETIRED))).toBe(true);
    expect(fs.existsSync(projectFile(".gemini/settings.json"))).toBe(false);
    expect(loadHashes(tmpDir)).not.toHaveProperty(EDITED_RETIRED);
  });

  it("update --migrate -s keeps the modified file too (skip-all must not change semantics)", async () => {
    stageFixture();
    editOneAndAddForeignFile();

    await update({ migrate: true, skipAll: true });

    expect(fs.existsSync(projectFile(EDITED_RETIRED))).toBe(true);
    expect(logOutput()).toContain(EDITED_RETIRED);
    // Unmodified retirement still happens — the flag only concerns prompts.
    expect(fs.existsSync(projectFile(".gemini/settings.json"))).toBe(false);
  });

  it("update --migrate retires the lean-workflow Claude files and scrubs their hook entries", async () => {
    stageFixture();

    // 0.6.17 wired the per-turn and sub-agent hooks in `.claude/settings.json`.
    // Add a user-owned hook, then modify the file so it is a "changed" file
    // (kept under skipAll) rather than an auto-update overwrite — the scrub is
    // the only code path that removes stale entries from a kept settings file.
    const settingsPath = projectFile(".claude/settings.json");
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf-8")) as {
      hooks: Record<string, unknown[]>;
    };
    settings.hooks.PreToolUse = [
      ...(settings.hooks.PreToolUse ?? []),
      {
        matcher: "Bash",
        hooks: [{ type: "command", command: "echo user-owned" }],
      },
    ];
    fs.writeFileSync(
      settingsPath,
      JSON.stringify(settings, null, 2) + "\n",
      "utf-8",
    );

    // Edit one retired hook so it must be kept and listed, while the other is
    // deleted as an unmodified template file.
    const editedHook = ".claude/hooks/inject-workflow-state.py";
    fs.appendFileSync(projectFile(editedHook), "\n# local edit\n");

    await update({ migrate: true, skipAll: true });

    // Unmodified retired Claude files are gone.
    for (const relativePath of [
      ".claude/hooks/inject-subagent-context.py",
      ".claude/agents/trellis-check.md",
      ".claude/skills/trellis-before-dev/SKILL.md",
    ]) {
      expect(fs.existsSync(projectFile(relativePath)), relativePath).toBe(false);
    }
    // The edited hook is kept and listed in the report.
    expect(fs.existsSync(projectFile(editedHook))).toBe(true);
    expect(logOutput()).toContain(editedHook);

    // Settings keeps SessionStart and the user's own hook, drops the stale
    // Trellis hook entries.
    const after = JSON.parse(fs.readFileSync(settingsPath, "utf-8")) as {
      hooks: Record<string, { matcher?: string; hooks?: { command?: string }[] }[]>;
    };
    expect(after.hooks.SessionStart).toBeDefined();
    expect(after.hooks.UserPromptSubmit).toBeUndefined();
    const preToolUse = after.hooks.PreToolUse ?? [];
    expect(preToolUse.map((entry) => entry.matcher)).toEqual(["Bash"]);
    const rawSettings = fs.readFileSync(settingsPath, "utf-8");
    expect(rawSettings).not.toContain("inject-workflow-state.py");
    expect(rawSettings).not.toContain("inject-subagent-context.py");
    expect(rawSettings).toContain("echo user-owned");
  });

  it("makes no npm registry request", async () => {
    stageFixture();
    editOneAndAddForeignFile();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    await update({ dryRun: true });

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
