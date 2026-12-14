import { describe, expect, it, afterEach } from "vitest";
import {
  collectSkillTemplates,
  getPythonCommandForPlatform,
  renderTemplateMap,
  replacePythonCommandLiterals,
  resolveBundledSkills,
  resolveCommands,
  resolvePlaceholders,
  resolveSkills,
  wrapWithSkillFrontmatter,
} from "../../src/configurators/shared.js";
import { AI_TOOLS } from "../../src/types/ai-tools.js";
import type { TemplateContext } from "../../src/types/ai-tools.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const claudeCtx: TemplateContext = {
  cmdRefPrefix: "/trellis:",
  executorAI: "Bash scripts or Task calls",
  userActionLabel: "Slash commands",
  agentCapable: true,
  hasHooks: true,
  cliFlag: "claude",
};

const noHooksCtx: TemplateContext = {
  ...claudeCtx,
  agentCapable: false,
  hasHooks: false,
};

// ---------------------------------------------------------------------------
// replacePythonCommandLiterals — platform-mocked unit tests
// ---------------------------------------------------------------------------

describe("replacePythonCommandLiterals", () => {
  const originalPlatform = process.platform;

  afterEach(() => {
    // Restore original platform descriptor
    Object.defineProperty(process, "platform", { value: originalPlatform });
  });

  function mockPlatform(platform: string) {
    Object.defineProperty(process, "platform", { value: platform });
  }

  it("replaces python3 with python on win32", () => {
    mockPlatform("win32");
    expect(replacePythonCommandLiterals("run python3 script.py")).toBe(
      "run python script.py",
    );
  });

  it("replaces multiple occurrences on win32", () => {
    mockPlatform("win32");
    expect(replacePythonCommandLiterals("python3 a.py && python3 b.py")).toBe(
      "python a.py && python b.py",
    );
  });

  it("preserves shebang lines on win32", () => {
    mockPlatform("win32");
    const input = "#!/usr/bin/env python3\npython3 script.py";
    const result = replacePythonCommandLiterals(input);
    expect(result).toBe("#!/usr/bin/env python3\npython script.py");
  });

  it("does not replace python3 on non-Windows platforms", () => {
    mockPlatform("linux");
    expect(replacePythonCommandLiterals("run python3 script.py")).toBe(
      "run python3 script.py",
    );
  });

  it("preserves shebang lines on non-Windows platforms", () => {
    mockPlatform("darwin");
    const input = "#!/usr/bin/env python3\npython3 script.py";
    expect(replacePythonCommandLiterals(input)).toBe(input);
  });

  it("is idempotent on win32", () => {
    mockPlatform("win32");
    const once = replacePythonCommandLiterals("python3 script.py");
    const twice = replacePythonCommandLiterals(once);
    expect(once).toBe("python script.py");
    expect(twice).toBe("python script.py");
  });

  it("handles empty string", () => {
    mockPlatform("win32");
    expect(replacePythonCommandLiterals("")).toBe("");
  });

  it("handles multiline content with mixed shebangs and commands", () => {
    mockPlatform("win32");
    const input = [
      "#!/usr/bin/env python3",
      "# comment about python3",
      'exec python3 "$0" "$@"',
      "python3 ./.trellis/scripts/task.py",
    ].join("\n");
    const expected = [
      "#!/usr/bin/env python3",
      "# comment about python",
      'exec python "$0" "$@"',
      "python ./.trellis/scripts/task.py",
    ].join("\n");
    expect(replacePythonCommandLiterals(input)).toBe(expected);
  });
});

// ---------------------------------------------------------------------------
// getPythonCommandForPlatform
// ---------------------------------------------------------------------------

describe("getPythonCommandForPlatform", () => {
  it("returns python on Windows", () => {
    expect(getPythonCommandForPlatform("win32")).toBe("python");
  });

  it("returns python3 on macOS and Linux", () => {
    expect(getPythonCommandForPlatform("darwin")).toBe("python3");
    expect(getPythonCommandForPlatform("linux")).toBe("python3");
  });
});

describe("resolvePlaceholders", () => {
  // -----------------------------------------------------------------------
  // Legacy behavior (no context)
  // -----------------------------------------------------------------------

  describe("without context (legacy)", () => {
    it("resolves {{PYTHON_CMD}}", () => {
      const result = resolvePlaceholders("run {{PYTHON_CMD}} script.py");
      const expected =
        process.platform === "win32"
          ? "run python script.py"
          : "run python3 script.py";
      expect(result).toBe(expected);
    });

    it("leaves other placeholders untouched when no context", () => {
      const input = "See {{CMD_REF:brainstorm}} and {{EXECUTOR_AI}}";
      expect(resolvePlaceholders(input)).toBe(input);
    });
  });

  describe("{{CMD_REF:name}}", () => {
    it("resolves with /trellis: prefix", () => {
      const result = resolvePlaceholders(
        "See {{CMD_REF:brainstorm}} for details",
        claudeCtx,
      );
      expect(result).toBe("See /trellis:brainstorm for details");
    });

    it("handles multiple CMD_REF in one template", () => {
      const input =
        "{{CMD_REF:start}} then {{CMD_REF:brainstorm}} then {{CMD_REF:check}}";
      expect(resolvePlaceholders(input, claudeCtx)).toBe(
        "/trellis:start then /trellis:brainstorm then /trellis:check",
      );
    });

    it("handles hyphenated command names", () => {
      expect(resolvePlaceholders("{{CMD_REF:finish-work}}", claudeCtx)).toBe(
        "/trellis:finish-work",
      );
    });
  });

  describe("simple substitutions", () => {
    it("resolves {{EXECUTOR_AI}}", () => {
      expect(
        resolvePlaceholders("| `[AI]` | {{EXECUTOR_AI}} |", claudeCtx),
      ).toBe("| `[AI]` | Bash scripts or Task calls |");
    });

    it("resolves {{USER_ACTION_LABEL}}", () => {
      expect(
        resolvePlaceholders("| `[USER]` | {{USER_ACTION_LABEL}} |", claudeCtx),
      ).toBe("| `[USER]` | Slash commands |");
    });

    it("resolves {{PYTHON_CMD}} alongside context placeholders", () => {
      const result = resolvePlaceholders(
        "{{PYTHON_CMD}} ./.trellis/scripts/task.py and {{CMD_REF:start}}",
        claudeCtx,
      );
      const py = process.platform === "win32" ? "python" : "python3";
      expect(result).toBe(
        `${py} ./.trellis/scripts/task.py and /trellis:start`,
      );
    });
  });

  describe("conditional blocks", () => {
    describe("{{#AGENT_CAPABLE}}", () => {
      const template = [
        "Before",
        "{{#AGENT_CAPABLE}}",
        "Call Implement Agent",
        "{{/AGENT_CAPABLE}}",
        "After",
      ].join("\n");

      it("includes block when agentCapable=true", () => {
        const result = resolvePlaceholders(template, claudeCtx);
        expect(result).toContain("Call Implement Agent");
        expect(result).toContain("Before");
        expect(result).toContain("After");
      });

      it("removes block when agentCapable=false", () => {
        const result = resolvePlaceholders(template, noHooksCtx);
        expect(result).not.toContain("Call Implement Agent");
        expect(result).toContain("Before");
        expect(result).toContain("After");
      });
    });

    describe("{{^AGENT_CAPABLE}} (negated)", () => {
      const template = [
        "{{^AGENT_CAPABLE}}",
        "Implement the changes directly",
        "{{/AGENT_CAPABLE}}",
      ].join("\n");

      it("removes block when agentCapable=true", () => {
        const result = resolvePlaceholders(template, claudeCtx);
        expect(result).not.toContain("Implement the changes directly");
      });

      it("includes block when agentCapable=false", () => {
        const result = resolvePlaceholders(template, noHooksCtx);
        expect(result).toContain("Implement the changes directly");
      });
    });

    describe("{{#HAS_HOOKS}} / {{^HAS_HOOKS}}", () => {
      const template = [
        "{{#HAS_HOOKS}}",
        "code-spec context is auto-injected by hook",
        "{{/HAS_HOOKS}}",
        "{{^HAS_HOOKS}}",
        "read specs manually before coding",
        "{{/HAS_HOOKS}}",
      ].join("\n");

      it("hasHooks=true gets hook text", () => {
        const result = resolvePlaceholders(template, claudeCtx);
        expect(result).toContain("auto-injected by hook");
        expect(result).not.toContain("read specs manually");
      });

      it("hasHooks=false gets manual text", () => {
        const result = resolvePlaceholders(template, noHooksCtx);
        expect(result).not.toContain("auto-injected by hook");
        expect(result).toContain("read specs manually");
      });
    });
  });

  describe("blank line cleanup", () => {
    it("collapses 3+ consecutive blank lines to 2", () => {
      const template =
        "A\n\n{{#AGENT_CAPABLE}}\nRemoved\n{{/AGENT_CAPABLE}}\n\nB";
      const result = resolvePlaceholders(template, noHooksCtx);
      expect(result).not.toMatch(/\n{3,}/);
      expect(result).toContain("A");
      expect(result).toContain("B");
    });
  });

  describe("{{CLI_FLAG}}", () => {
    it("substitutes to the platform's cliFlag value", () => {
      const input = "--platform {{CLI_FLAG}}";
      expect(resolvePlaceholders(input, claudeCtx)).toBe("--platform claude");
    });

    it("leaves {{CLI_FLAG}} literal when no context is provided", () => {
      const input = "--platform {{CLI_FLAG}}";
      expect(resolvePlaceholders(input)).toBe(input);
    });

    it("works alongside {{PYTHON_CMD}} in a realistic init-context invocation", () => {
      const input =
        '{{PYTHON_CMD}} ./.trellis/scripts/task.py init-context "$TASK_DIR" <type> --platform {{CLI_FLAG}}';
      const py = process.platform === "win32" ? "python" : "python3";
      expect(resolvePlaceholders(input, claudeCtx)).toBe(
        `${py} ./.trellis/scripts/task.py init-context "$TASK_DIR" <type> --platform claude`,
      );
    });
  });

  describe("edge cases", () => {
    it("handles empty content", () => {
      expect(resolvePlaceholders("", claudeCtx)).toBe("");
    });

    it("handles content with no placeholders", () => {
      const plain = "# Just a heading\n\nSome text.";
      expect(resolvePlaceholders(plain, claudeCtx)).toBe(plain);
    });

    it("does not resolve unknown placeholders", () => {
      const input = "{{UNKNOWN}} and {{#UNKNOWN_FLAG}}x{{/UNKNOWN_FLAG}}";
      expect(resolvePlaceholders(input, claudeCtx)).toBe(input);
    });
  });
});

// ---------------------------------------------------------------------------
// Template collectors — Claude context
// ---------------------------------------------------------------------------

describe("template collectors", () => {
  const ctx = AI_TOOLS["claude-code"].templateContext;

  it("resolveCommands returns the command templates and ships no `start`", () => {
    const names = resolveCommands(ctx).map((c) => c.name);
    expect(names).not.toContain("start");
    expect(names).toContain("finish-work");
    expect(names).toContain("continue");
  });

  it("resolveSkills prefixes names and adds SKILL.md frontmatter", () => {
    const skills = resolveSkills(ctx);
    expect(skills.length).toBeGreaterThan(0);
    for (const skill of skills) {
      expect(skill.name.startsWith("trellis-")).toBe(true);
      expect(skill.content.startsWith("---\nname: ")).toBe(true);
    }
  });

  it("wrapWithSkillFrontmatter throws on an unknown skill name", () => {
    expect(() => wrapWithSkillFrontmatter("trellis-nope", "body")).toThrow(
      /Missing skill description/,
    );
  });

  it("resolveBundledSkills returns multi-file skill entries", () => {
    const files = resolveBundledSkills(ctx);
    expect(files.some((f) => f.relativePath === "trellis-meta/SKILL.md")).toBe(
      true,
    );
  });

  it("collectSkillTemplates maps skills and bundled files under the root", () => {
    const files = collectSkillTemplates(
      ".claude/skills",
      resolveSkills(ctx),
      resolveBundledSkills(ctx),
    );
    expect(files.has(".claude/skills/trellis-check/SKILL.md")).toBe(true);
    expect(files.has(".claude/skills/trellis-meta/SKILL.md")).toBe(true);
    expect(files.has(".claude/skills/trellis-relay/SKILL.md")).toBe(true);
    // before-dev folded into the implement agent; the skill no longer ships.
    expect(files.has(".claude/skills/trellis-before-dev/SKILL.md")).toBe(false);
  });

  it("renderTemplateMap rewrites python3 across every entry", () => {
    const rendered = renderTemplateMap(
      new Map([
        ["a.md", "python3 x"],
        ["b.md", "python3 y"],
      ]),
    );
    const py = process.platform === "win32" ? "python" : "python3";
    expect(rendered.get("a.md")).toBe(`${py} x`);
    expect(rendered.get("b.md")).toBe(`${py} y`);
  });
});
