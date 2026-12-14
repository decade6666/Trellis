import { describe, expect, it } from "vitest";
import {
  scriptsInit,
  commonInit,
  commonPaths,
  commonDeveloper,
  commonGitContext,
  commonTaskQueue,
  commonTaskUtils,
  commonActiveTask,
  getDeveloperScript,
  initDeveloperScript,
  taskScript,
  getContextScript,
  addSessionScript,
  workflowMdTemplate,
  gitignoreTemplate,
  getAllScripts,
  getAllAgents,
  implementAgentTemplate,
  checkAgentTemplate,
  configYamlTemplate,
} from "../../src/templates/trellis/index.js";

// =============================================================================
// Template Constants — module-level string exports
// =============================================================================

describe("trellis template constants", () => {
  const allTemplates = {
    scriptsInit,
    commonInit,
    commonPaths,
    commonDeveloper,
    commonGitContext,
    commonTaskQueue,
    commonTaskUtils,
    commonActiveTask,
    getDeveloperScript,
    initDeveloperScript,
    taskScript,
    getContextScript,
    addSessionScript,
    workflowMdTemplate,
    gitignoreTemplate,
  };

  function stepSection(step: string): string {
    const pattern = new RegExp(
      `#### ${step.replace(".", "\\.")}[^\\n]*\\n([\\s\\S]*?)(?=\\n#### |\\n## |$)`,
    );
    const match = pattern.exec(workflowMdTemplate);
    if (!match) {
      throw new Error(`workflow.md step ${step} must exist`);
    }
    return match[1];
  }

  it("all templates are non-empty strings", () => {
    for (const [name, content] of Object.entries(allTemplates)) {
      expect(content.length, `${name} should be non-empty`).toBeGreaterThan(0);
    }
  });

  it("Python scripts contain valid Python syntax indicators", () => {
    // scriptsInit (__init__.py) only has docstrings, so use scripts with actual code
    const pyScripts = [
      commonInit,
      commonPaths,
      commonActiveTask,
      getDeveloperScript,
      taskScript,
    ];
    for (const script of pyScripts) {
      expect(
        script.includes("import") ||
          script.includes("def ") ||
          script.includes("class ") ||
          script.includes("#"),
      ).toBe(true);
    }
  });

  it("scriptsInit is a Python docstring module", () => {
    expect(scriptsInit).toContain('"""');
  });

  it("workflowMdTemplate is markdown", () => {
    expect(workflowMdTemplate).toContain("#");
  });

  it("workflow.md stays within the lean size target", () => {
    expect(Buffer.byteLength(workflowMdTemplate, "utf-8")).toBeLessThanOrEqual(
      10 * 1024,
    );
  });

  it("workflow.md keeps the parser header contract", () => {
    expect(workflowMdTemplate).toMatch(/^# Development Workflow$/m);
    expect(workflowMdTemplate).toContain("\n## Phase Index\n");
    expect(workflowMdTemplate).toContain("\n## Phase 1: Plan\n");
    expect(workflowMdTemplate).toContain("\n## Phase 2: Execute\n");
    expect(workflowMdTemplate).toContain("\n## Phase 3: Finish\n");
    // Phase Index precedes Phase 1: SessionStart injects the range between them.
    expect(workflowMdTemplate.indexOf("## Phase Index")).toBeLessThan(
      workflowMdTemplate.indexOf("## Phase 1: Plan"),
    );
  });

  it("workflow.md Phase Index stays self-sufficient and under 1.5 KB", () => {
    const start = workflowMdTemplate.indexOf("## Phase Index");
    const end = workflowMdTemplate.indexOf("## Phase 1: Plan");
    const indexSection = workflowMdTemplate.slice(start, end);
    expect(Buffer.byteLength(indexSection, "utf-8")).toBeLessThanOrEqual(1536);
    // Orientation the model needs before any step body loads.
    expect(indexSection).toContain("small");
    expect(indexSection).toContain("medium");
    expect(indexSection).toContain("large");
    expect(indexSection).toContain("### Active Task Routing");
    expect(indexSection).toContain("trellis-relay");
  });

  it("workflow.md keeps the referenced step headings", () => {
    for (const step of ["1.1", "2.1", "3.3", "3.4"]) {
      expect(
        new RegExp(`^#### ${step.replace(".", "\\.")} `, "m").test(
          workflowMdTemplate,
        ),
        `step ${step} heading must exist`,
      ).toBe(true);
    }
    expect(stepSection("1.1")).toContain("prd.md");
    expect(stepSection("3.3")).toContain("trellis-update-spec");
    expect(stepSection("3.4")).toContain("Only commit on an explicit request");
  });

  it("workflow.md drops per-turn breadcrumb blocks and platform markers", () => {
    expect(workflowMdTemplate).not.toContain("[workflow-state:");
    // No platform marker blocks (`[Claude Code, ...]` / `[/Claude Code, ...]`).
    expect(workflowMdTemplate).not.toMatch(/^\[[A-Za-z][^[\]\n]*\]\s*$/m);
    expect(workflowMdTemplate).not.toMatch(/^\[\/[A-Za-z][^[\]\n]*\]\s*$/m);
  });

  it("workflow.md avoids booster words", () => {
    expect(workflowMdTemplate).not.toMatch(
      /\b(MUST|NEVER|CRITICAL|IMPORTANT|Non-Negotiable|mandatory)\b/,
    );
  });

  it("workflow.md states the hard gates once", () => {
    expect(workflowMdTemplate).toContain(
      "Commit, push, merge, branch deletion, destructive file operations, and publishing each happen only on an explicit user request.",
    );
  });

  it("workflow.md documents parent child task responsibilities", () => {
    expect(workflowMdTemplate).toContain(
      "Parent tasks group independently verifiable children",
    );
    expect(workflowMdTemplate).toContain("--parent <parent-dir>");
  });

  it("workflow.md points execution at the relay skill", () => {
    expect(workflowMdTemplate).toContain(
      "The `trellis-relay` skill runs the medium and large flows.",
    );
    expect(stepSection("2.1")).toContain("relay.implement_model");
  });

  it("gitignoreTemplate contains ignore patterns", () => {
    expect(gitignoreTemplate).toContain(".developer");
    expect(gitignoreTemplate).toContain("__pycache__");
  });
});

// =============================================================================
// getAllScripts — pure function assembling pre-loaded strings
// =============================================================================

describe("getAllScripts", () => {
  it("returns a Map", () => {
    const scripts = getAllScripts();
    expect(scripts).toBeInstanceOf(Map);
  });

  it("contains expected script entries", () => {
    const scripts = getAllScripts();
    expect(scripts.has("__init__.py")).toBe(true);
    expect(scripts.has("common/__init__.py")).toBe(true);
    expect(scripts.has("common/paths.py")).toBe(true);
    expect(scripts.has("common/active_task.py")).toBe(true);
    expect(scripts.has("task.py")).toBe(true);
    expect(scripts.has("get_developer.py")).toBe(true);
  });

  it("has at least one entry", () => {
    const scripts = getAllScripts();
    expect(scripts.size).toBeGreaterThan(0);
  });

  it("all values are non-empty strings", () => {
    const scripts = getAllScripts();
    for (const [key, value] of scripts) {
      expect(value.length, `${key} should be non-empty`).toBeGreaterThan(0);
    }
  });

  it("values match the exported constants", () => {
    const scripts = getAllScripts();
    expect(scripts.get("__init__.py")).toBe(scriptsInit);
    expect(scripts.get("common/__init__.py")).toBe(commonInit);
    expect(scripts.get("task.py")).toBe(taskScript);
  });

  it("does not contain multi_agent entries", () => {
    const scripts = getAllScripts();
    for (const [key] of scripts) {
      expect(key, `${key} should not be a multi_agent script`).not.toContain(
        "multi_agent",
      );
    }
  });
});

// =============================================================================
// getAllAgents — channel runtime agent definitions dispatched at init/update.
// agent-loader.ts loads `.trellis/agents/<name>.md` and requires `---` YAML
// frontmatter at the top with a flat `name: <name>` field. These tests pin the
// contract so a future template edit can't silently break channel spawn.
// =============================================================================

describe("getAllAgents", () => {
  it("ships implement and check agents", () => {
    const agents = getAllAgents();
    expect(agents.has("implement.md")).toBe(true);
    expect(agents.has("check.md")).toBe(true);
  });

  it("values match exported constants", () => {
    const agents = getAllAgents();
    expect(agents.get("implement.md")).toBe(implementAgentTemplate);
    expect(agents.get("check.md")).toBe(checkAgentTemplate);
  });

  it("each agent body starts with `---` frontmatter and a matching name field", () => {
    const agents = getAllAgents();
    for (const [file, content] of agents) {
      expect(
        content.startsWith("---\n"),
        `${file} must start with --- frontmatter`,
      ).toBe(true);
      // Frontmatter must close on a `---\n` line.
      const frontmatterClose = content.indexOf("\n---\n", 4);
      expect(
        frontmatterClose,
        `${file} must have a closing --- frontmatter line`,
      ).toBeGreaterThan(0);
      const frontmatter = content.slice(4, frontmatterClose);
      // The agent's `name:` field must match the file basename so
      // `trellis channel spawn --agent <name>` resolves correctly.
      const expectedName = file.replace(/\.md$/, "");
      const nameLine = frontmatter
        .split("\n")
        .find((line) => /^name\s*:/.test(line));
      expect(nameLine, `${file} must declare a name field`).toBeTruthy();
      expect(
        nameLine?.split(":")[1]?.trim(),
        `${file} name field should equal "${expectedName}"`,
      ).toBe(expectedName);
    }
  });
});

// =============================================================================
// config.yaml — context_injection section (issue #441)
// =============================================================================

describe("configYamlTemplate: context_injection section", () => {
  it("documents the context_injection block, fully commented out", () => {
    expect(configYamlTemplate).toContain("context_injection:");
    expect(configYamlTemplate).toContain("#   max_file_bytes: 32768");
    expect(configYamlTemplate).toContain("#   max_artifact_bytes: 65536");
    expect(configYamlTemplate).toContain("#   max_total_bytes: 131072");
    // Every context_injection line must be commented — the section ships
    // inert by default (matches the codex.dispatch_mode precedent).
    const lines = configYamlTemplate.split("\n");
    const start = lines.findIndex((l) => l.includes("context_injection:"));
    expect(start).toBeGreaterThan(-1);
    for (const line of lines.slice(start, start + 4)) {
      expect(line.trimStart().startsWith("#")).toBe(true);
    }
  });
});
