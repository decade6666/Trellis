# Claude-only 精简 Trellis 工作流并内置 relay

## Goal

用户在约 18 个项目里使用的 Trellis 工作流：内置 `trellis-relay`，按任务规模把实现派给 Sonnet、把大任务的计划先交给 Fable 审查；去掉妨碍模型发挥的仪式性限制；只保留 Claude Code。用户级规则（`~/github/ClaudeCode.md`）按同一原则精简，和新 Trellis 保持一致。

用户原始请求：① 将用户级 skill `/trellis-relay` 加入，按时长、复杂度派发给指定模型执行和审核；② 当前流程过于繁琐、限制太多，参考 `harness减少ADR（架构决策记录）.md` 与 `programs减少限制性语言.md` 讨论优化方向；③ 清理其他 agent 的内容，仅保留 Claude Code。

## Background (evidence)

- 本仓库是 `decade6666/Trellis` fork，`main` 与上游 `f089cb32` 一致；实际安装的是 npm 官方 `@mindfoldhq/trellis@0.6.17`。
- 使用 Trellis 的项目在 `/mnt/d/Documents/GitHub/*` 和 `~/*`，多数带 `.agents/ .codex/`，CRF-Editor 系列带 `.gemini/`。
- 平台注册共 22 个：非 Claude 的 configurator 21 个、模板目录 18 个、mem adapter 6 个、channel adapter 1 个；平台专属测试文件 18 个，需修改的共享测试约 25–30 个。详见 `design.md` C1。
- Claude 端现有注入：SessionStart `session-start.py`；**每轮** UserPromptSubmit `inject-workflow-state.py`；PreToolUse Agent/Task `inject-subagent-context.py`。`workflow.md` 39 KB。
- 用户级规则维护源：`~/github/ClaudeCode.md`（软链到 `/mnt/d/Documents/GitHub/ClaudeCode.md`）。`claude_md_Linux/` 和 `claude_md_Windows/` 是唯一维护源，两者只允许 `rules/git-security.md` 不同；`claude_md_Linux_zh/` 是中文派生副本；`~/.claude` 当前与 `claude_md_Linux/` 逐字节一致。`CLAUDE.md + rules/` 约 56 KB，`skills/trellis-relay/SKILL.md` 47 KB。提交约定 `docs(ccg): ...`。
- 现有 relay：kickoff 时询问模型；后端按切片数和时长选择（Channel `claude -p` 或原生后台）；不会按时长/复杂度自动选模型。
- 参考笔记：能用代码表达的就不写文档；ADR 只在"难以逆转 + 脱离上下文反直觉 + 真实权衡"三条同时满足时写，局部反直觉用 `Why:` 注释；去掉验证仪式、冗余的中间审核、固定流程、强制子代理委派、助推词；写清目标 + 原因 + 完成标准；只在最后做一次核查。
- 参考项目 mini-trellis（`github.com/Tiger-zzZ/mini-trellis`，AGPL-3.0，只借鉴思路，不复制代码/文本）：只有一个 SessionStart hook；plan/task/session-insight 三个 skill；不规定开发流程；自报对比 Trellis 耗时 −38.4%、token −40.1%。

## Decisions (2026-12-13, user)

- **D1** 本 fork 作为个人发行版，从源码删除所有非 Claude Code 平台，接受与上游脱钩；由 fork 构建并全局安装，替代 npm 官方包，经 `trellis update` 分发到各项目。
- **D2** 用户级规则一并精简，改动落在 ClaudeCode.md 源码树（双树 + zh），遵守该仓库的约定；`trellis-relay` 从那里迁入 Trellis。
- **D3** 模型路由：执行默认一律 Sonnet；大任务切得更细，派发前由 Fable 审一遍计划。
- **D4** 精简程度：保留 Trellis 骨架（任务目录、`task.py`、`prd.md`、spec、mem、Channel、relay、SessionStart、commit/push/破坏性操作的硬门禁），去掉每轮注入、建任务征询、一次只问一问、PRD 收敛、jsonl 清单与子代理注入、强制 design/implement、自修复 check、独立测试代理、双视角审查、助推词。分档：小 → 直接做；中 → 写 `prd.md`，没有待定问题就派 Sonnet；大 → 细切片 → Fable 审计划 → 用户确认 → 并发派 Sonnet；最后由主会话审查一次并验收。
- **D5** 旧项目清理：fork 版 `trellis update --migrate` 只删除 Trellis 生成且未被修改的非 Claude 文件；改过的只列出来交给用户；非 Trellis 生成的文件不动；逐个项目手动运行。
- **D6** 用户级规则里 agy（Antigravity CLI）调用边界、GPT 回复润色、agy 前端审查、两次失败后的会诊都保留，只精简措辞。

## Requirements

- **R1 Claude-only CLI**（D1）：CLI、core、Python 运行时、hook 只支持 Claude Code；`init` 只生成 Claude 文件；mem 只读 Claude 会话；Channel 只有 claude provider。
- **R2 Retirement migration**（D5）：0.6.17 项目运行 `trellis update --migrate`，安全删除退役平台的文件，并能正确识别哪些被改过（不能因为平台注册被删而丢掉哈希证据）。
- **R3 Fork distribution**（D1）：版本 `0.6.18-lean.*`；不再提示或执行升级到 npm 官方版。
- **R4 Lean workflow**（D4）：只保留 SessionStart 注入；精简 `workflow.md`、skill、agent、命令；去掉 D4 列出的各项门禁。
- **R5 Built-in relay**（D3）：`trellis-relay` 作为 Trellis 内置 Claude skill，模型从 `.trellis/config.yaml` 的 `relay.implement_model`（默认 sonnet）和 `relay.plan_review_model`（默认 fable）读取，调用时可覆盖。
- **R6 User-level rules**（D2/D6）：ClaudeCode.md 的规则精简到约一半，删除其中的 relay skill，agents.md 的分级改为指向 Trellis relay，硬门禁全部保留。
- **R7 Rollout**：全局安装、本仓库 update、同步 `~/.claude`，执行前单独确认。

## Acceptance Criteria

- AC1（R1）build/test/lint/typecheck 通过（与基线相比只少了被删掉的测试）；用按词边界匹配标识符/路径的平台 grep 对照已提交的白名单，没有白名单以外的命中；在临时目录运行 `trellis init --claude` 只生成 `.claude/`、`.trellis/`、`AGENTS.md`。
- AC2（R2）fixture（取自 0.6.17 发布提交 `833a5846`，用 `--claude --codex --gemini` 初始化，改动一个 Codex 文件，加一个外来文件，再加一个含旧 hook 条目的 settings.json）：普通 `update` 以非零退出码退出并提示加 `--migrate`；`update --migrate` 不论带不带 `-f`，都删除未改动的文件，改过的文件列出且保留，外来文件保留，删除前先备份退役目录，settings.json 里的旧 hook 条目被清掉。
- AC3（R3）`trellis --version` 显示 `0.6.18-lean.*`；`update` 不请求 npm registry；`upgrade` 只打印 fork 的重建/安装说明。
- AC4（R4）新初始化项目的 `.claude/settings.json` 只有 SessionStart hook；SessionStart 输出 ≤ 4 KB（在本仓库用真实 stdin、有活动任务时测量）；`workflow.md` ≤ 10 KB；模板里没有 MUST/Non-Negotiable/IMPORTANT/CRITICAL 类助推词（代码引用除外）；`task.py create` 不生成 jsonl，`start` 没有上下文门禁。
- AC5（R5）`.claude/skills/trellis-relay/SKILL.md` ≤ 8 KB，并随 init/update 安装；skill 自己读取 `config.yaml` 的 `relay:` 段，正文写明默认值 sonnet/fable、三档规则和大任务的 Fable 计划审查。
- AC6（R6）`diff -rq claude_md_Linux claude_md_Windows` 只列出 `rules/git-security.md`；Linux 树 `CLAUDE.md + rules/*.md` ≤ 28 KB；三棵树都没有 `trellis-relay`；有一张硬门禁对照表，逐条写明每个门禁的新位置；zh 树与 Linux 树的文件列表一致；除 `.trellis/tasks` 外，仓库里没有任何 `trellis-relay` 路径或链接（包括 `REVIEW.md` 和 review spec）。
- AC7（R7）经用户确认后：全局 `trellis` 是 fork 版本；本仓库 update 成功；`~/.claude/CLAUDE.md` 和 `rules/` 与 `claude_md_Linux` 一致，全局 core 包也是 `0.6.18-lean.1`；回滚方法写在 `design.md` § R。

## Key Decisions (proposed; confirmed with the final plan)

- **K1（用户已决定）** 主工作区有一次未提交的 `trellis update` 0.6.14→0.6.17（13 个文件，19:38 写入）。开工前先把 `.trellis/config.yaml` 的 `packages:` 配置块（cli/core/docs-site，`default_package: cli`）恢复，再作为一个 chore 提交到 `main`，然后跑基线。
- **K2** `AGENTS.md` 保持现状：init 继续生成，不放进退役清单。
- **K3** 发布后，没运行 `update --migrate` 的项目暂时没有 relay（用户级副本已删除）；在该项目运行一次 update 即可恢复。
- **K4** 禁用 fork 里的 `.github/workflows/publish.yml`，防止误发布到 npm。
- **K5** relay 只用原生后台子代理，不走 Channel；模型配置在 `.trellis/config.yaml` 的 `relay:` 段。

## Out of Scope

- 向上游 mindfold-ai/Trellis 提 PR，或发布到 npm。
- `docs-site`、`marketplace` 子模块的内容。
- 修改历史迁移 manifest（≤0.6.17）。
- 批量升级 18 个项目（D5：逐个项目手动运行）。
- 删除用户级规则里的 agy/GPT 内容（D6）。

## Artifacts

`design.md`（技术设计，C1/C2/C3/R）、`implement.md`（切片、负责人、验证命令、完成标准）。子任务 C1/C2/C3 在计划获批后用 `task.py create --parent` 创建。
