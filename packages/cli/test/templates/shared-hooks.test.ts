import { describe, expect, it } from "vitest";
import {
  SHARED_HOOKS_BY_PLATFORM,
  getSharedHookScripts,
  getSharedHookScriptsForPlatform,
  type SharedHookPlatform,
} from "../../src/templates/shared-hooks/index.js";
import { collectPlatformTemplates } from "../../src/configurators/index.js";

const ALL_HOOK_FILES = [
  "session-start.py",
  "inject-workflow-state.py",
  "inject-subagent-context.py",
] as const;

const EMPTY_EXCEPT_PASS_RE = /except[^\n]*:\n\s*pass\s*$/m;

describe("shared-hooks capability table", () => {
  it("declares Claude Code as the only platform", () => {
    expect(Object.keys(SHARED_HOOKS_BY_PLATFORM)).toEqual(["claude"]);
    expect([...SHARED_HOOKS_BY_PLATFORM.claude].sort()).toEqual(
      [
        "inject-subagent-context.py",
        "inject-workflow-state.py",
        "session-start.py",
      ].sort(),
    );
  });

  it("every capability-table entry names a real shared-hook file", () => {
    const realFiles = new Set(getSharedHookScripts().map((h) => h.name));
    for (const [platform, hooks] of Object.entries(SHARED_HOOKS_BY_PLATFORM)) {
      for (const hook of hooks) {
        expect(
          realFiles.has(hook),
          `${platform} declares ${hook} but no such file exists under shared-hooks/`,
        ).toBe(true);
      }
    }
  });

  it("every shared-hook file is distributed to at least one platform", () => {
    const distributed = new Set<string>();
    for (const hooks of Object.values(SHARED_HOOKS_BY_PLATFORM)) {
      for (const h of hooks) distributed.add(h);
    }
    for (const hook of getSharedHookScripts()) {
      expect(
        distributed.has(hook.name),
        `${hook.name} exists under shared-hooks/ but no platform installs it — dead template`,
      ).toBe(true);
    }
  });

  it("statusline.py is not distributed by default", () => {
    const realFiles = new Set(getSharedHookScripts().map((h) => h.name));
    expect(realFiles.has("statusline.py")).toBe(false);
    for (const [platform, hooks] of Object.entries(SHARED_HOOKS_BY_PLATFORM)) {
      expect(
        (hooks as readonly string[]).includes("statusline.py"),
        `${platform} must not install the generated statusline.py hook by default`,
      ).toBe(false);
    }
  });

  // A shared hook script only does something if the platform's own hook config
  // invokes it, and that config is a per-vendor file that cannot be derived.
  // Both sides of this test ARE derived — from SHARED_HOOKS_BY_PLATFORM and
  // from Claude's collectTemplates() — so a file added to the table without
  // wiring `.claude/settings.json` fails the build instead of silently
  // shipping a script nothing calls.
  describe("shared hooks are registered in the Claude settings config", () => {
    function claudeFiles(): Map<string, string> {
      const files = collectPlatformTemplates("claude-code");
      if (!files) {
        throw new Error("claude-code collects no templates");
      }
      return files;
    }

    function registrationsOf(hook: string): string[] {
      // Registration means a config invokes the script by path
      // (`.claude/hooks/<hook>`), which is what distinguishes it from docs
      // that merely name the file in a table. Hook configs are never markdown.
      return [...claudeFiles()]
        .filter(
          ([filePath, content]) =>
            !filePath.endsWith(hook) &&
            !filePath.endsWith(".md") &&
            content.includes(`hooks/${hook}`),
        )
        .map(([filePath]) => filePath);
    }

    for (const hook of ALL_HOOK_FILES) {
      it(`${hook} is invoked from .claude/settings.json`, () => {
        expect(
          registrationsOf(hook),
          `${hook} is declared for Claude but no Claude config invokes it — the script would be installed and never run`,
        ).toContain(".claude/settings.json");
      });
    }

    it("no shared hook file is invoked without being declared", () => {
      const declared = new Set<string>(SHARED_HOOKS_BY_PLATFORM.claude);
      for (const hook of getSharedHookScripts()) {
        if (declared.has(hook.name)) continue;
        expect(
          registrationsOf(hook.name),
          `${hook.name} exists but is not declared for Claude`,
        ).toHaveLength(0);
      }
    });
  });

  it("getSharedHookScriptsForPlatform returns exactly the declared set per platform", () => {
    for (const platform of Object.keys(
      SHARED_HOOKS_BY_PLATFORM,
    ) as SharedHookPlatform[]) {
      const names = getSharedHookScriptsForPlatform(platform)
        .map((h) => h.name)
        .sort();
      const expected = [...SHARED_HOOKS_BY_PLATFORM[platform]].sort();
      expect(names).toEqual(expected);
    }
  });

  it("shared-hooks directory only contains files enumerated by ALL_HOOK_FILES", () => {
    // Guards against a new shared hook being added without the capability
    // table being updated.
    const actual = new Set(getSharedHookScripts().map((h) => h.name));
    const expected = new Set<string>(ALL_HOOK_FILES);
    expect(actual).toEqual(expected);
  });

  it("shared hooks do not read legacy .current-task state", () => {
    for (const hook of getSharedHookScripts()) {
      expect(
        hook.content,
        `${hook.name} must use the session-scoped active task resolver`,
      ).not.toContain(".current-task");
      expect(hook.content).not.toContain("global fallback");
    }
  });

  it("shared session-start.py injects compact task artifact guidance", () => {
    const sessionStart = getSharedHookScripts().find(
      (h) => h.name === "session-start.py",
    );
    expect(
      sessionStart,
      "session-start.py is missing from shared-hooks/",
    ).toBeDefined();
    const content = sessionStart ? sessionStart.content : "";
    expect(content).toContain("<trellis-workflow>");
    expect(content).toContain("Task context order");
    expect(content).toContain("jsonl entries -> `prd.md`");
    expect(content).toContain(
      "Lightweight task can request start review with PRD-only",
    );
    expect(content).toContain("complex task must add");
    expect(content).not.toContain("Status: READY");
    expect(content).not.toContain("<workflow>");
  });

  it("generated session and workflow-state hooks document fail-open exception suppression", () => {
    for (const name of ["session-start.py", "inject-workflow-state.py"]) {
      const hook = getSharedHookScripts().find((h) => h.name === name);
      expect(hook, `${name} is missing from shared-hooks/`).toBeDefined();
      const content = hook?.content ?? "";

      expect(content).not.toContain("BaseException");
      expect(content).not.toMatch(EMPTY_EXCEPT_PASS_RE);
    }
  });

  it("Claude hooks emit the Claude-specific output envelopes", () => {
    const byName = new Map(
      getSharedHookScripts().map((h) => [h.name, h.content]),
    );

    // session-start.py: hookSpecificOutput + the legacy top-level mirror.
    const sessionStart = byName.get("session-start.py") ?? "";
    expect(sessionStart).toContain('"hookEventName": "SessionStart"');
    expect(sessionStart).toContain(
      'result["additional_context"] = context_text',
    );

    // inject-workflow-state.py: UserPromptSubmit, no other host's event name.
    const workflowState = byName.get("inject-workflow-state.py") ?? "";
    expect(workflowState).toContain('"hookEventName": "UserPromptSubmit"');
    expect(workflowState).not.toContain("BeforeAgent");

    // inject-subagent-context.py: single Claude PreToolUse envelope.
    const subagent = byName.get("inject-subagent-context.py") ?? "";
    expect(subagent).toContain('"hookEventName": "PreToolUse"');
    expect(subagent).toContain('"updatedInput": updated');
    expect(subagent).not.toContain("SubagentStart");
  });
});
