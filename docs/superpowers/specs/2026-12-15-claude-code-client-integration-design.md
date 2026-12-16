# 以 Claude Code 客户端为 Agent 的接线改造 · 设计文档

日期：2026-12-15
状态：待人工审批
关联：[2026-12-15-basketball-video-pipeline-design.md](2026-12-15-basketball-video-pipeline-design.md) 的确定性部分继续有效，本文取代其中 §3 模型/凭证、§5.1 技术分工、§5.6 hooks 实现方式、§5.8.3 交互表面、§6 留给 builder 的 Agent SDK 条目。

## 1. 意图与为什么

用户判定原方案错了：**不要在这个仓库里单独实现 agent，直接依赖 Claude Code 客户端**。原实现用 `@anthropic-ai/claude-agent-sdk` 的 `query()` 自建编排层（会话、模型、凭证、hooks、subagents、system prompt 都由 TS 代码提供），等于把 Claude Code 已有的 harness 在本项目里又写了一遍：多一份要维护的 SDK options、多一层假 `AgentRunner` 测试替身、多一处与客户端行为可能漂移的真相。

改造后的形状：**Claude Code 客户端就是 agent**；仓库只提供两类东西——(1) 确定性的 TypeScript 工序（schema、validators、编译、素材接入、Studio 回流、QA/渲染闸门、确认关卡）；(2) 客户端的原生配置（`CLAUDE.md`、`.claude/commands/`、`.claude/agents/`、`.claude/skills/`、`.claude/settings.json` hooks）。语义层由用户在自己的 Claude Code 会话里用 `/命令` 和自然语言发起，确定性工序由客户端通过 Bash 调 CLI。

成功标准：一条片子仍能从一句话想法走到 `out.mp4`，五个确认关卡、讲义逐字比对、Studio 手改不被覆盖、QA/渲染 fail-closed 全部保持；但仓库里不再有 agent 运行时、SDK 依赖或自建 prompt 构造代码。

## 2. 目标 / 非目标 / 反目标

**目标**

- 删除自建 agent 层：`src/agent/` 整个目录、`@anthropic-ai/claude-agent-sdk` 依赖、`AgentRunner`/`sdkOptions`/`MODEL`/`SYSTEM_PROMPT`/`stagePrompt`/`revisePrompt`。
- 语义纪律与阶段指令落到 Claude Code 原生配置：常驻规则在 `CLAUDE.md`，阶段工作流在 `.claude/commands/`，领域知识在 `.claude/skills/basketball-video/SKILL.md`，两个查证 subagent 在 `.claude/agents/`，写文件前后的守卫在 `.claude/settings.json` hooks。
- CLI 变成可独立运行、可测试的确定性命令集，并补上真正的 argv 入口（`src/cli/main.ts` 目前只导出 `run()`，`npm run cli` 什么都不执行）。
- `project.json` 契约、`script.md`/`storyboard.md` 视图、编译产物、五个 `approvals`、素材推导、讲义导入、`catch-up` 回流、`qa`/`render` 闸门一律不改语义。
- 现有 vitest 覆盖不缩水：把测试里"假 agent"替身换成"客户端直接改 `project.json` + CLI 确定性收尾"，断言继续覆盖原有不变量。

**非目标**

- 不做 headless `claude -p`、不做 SDK 调用、不写会话 ID / 流式解析 / prompt 模板构造。
- 不改 `src/schema/`、`src/stages/`、`src/templates/`、`src/validators/`、`src/cli/approvals.ts` 的行为。
- 不建 web 控制台、不做上传端点、不改 HyperFrames 渲染契约、不引入第二套事实来源。
- 不在项目设置里强钉模型或凭证（客户端自己选 /model、自己登录）。

**反目标（技术上能跑通但算失败）**

- 换个名字继续做编排层：TS 里再出现 prompt 拼接、模型配置、session 管理，或 CLI 里 spawn Claude Code 客户端。
- 同一条纪律在 `CLAUDE.md`、命令、skill 里各写一份互相漂移的副本。
- hook 只打印警告不把 findings 喂回客户端自修，或 hook 命令挂了静默放行。
- 为了让测试通过而删掉端到端验收，或把五个确认关卡改成"客户端自觉"。
- 仓库留下 `src/agent/` 死代码、README 仍写 `ant auth login`、设计文档仍宣称 Agent SDK 是架构组件。

## 3. 约束

**Claude Code 原生配置契约**（已核对本机 `update-config` 技能给出的 schema）

- `.claude/settings.json` 是项目级、随仓库提交的配置。hooks 形状：`hooks.<PreToolUse|PostToolUse>` 为数组，元素 `{ "matcher": "Write|Edit|MultiEdit", "hooks": [{ "type": "command", "command": "...", "timeout": 60, ... }] }`。
- command hook 从 **stdin 读一段 JSON**：`{ session_id, tool_name, tool_input: { file_path, ... }, tool_response? }`；stdout 写回 hook JSON。项目源文件一律用绝对路径，`slugOf()` 现有的 `/(?:^|\/)projects\/([^/]+)\//` 匹配可直接沿用。
- PostToolUse 反馈用 `{"decision":"block","reason":"...","hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"<findings>"}}`——`decision: block` 在该事件上把 reason 喂回模型且回合继续，正是"validator 失败让 agent 自修"的语义。PreToolUse 拦阻用 `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}`（`permissionDecision` 字段，不是 `decision`）。无关路径输出 `{}`。
- command hook 默认 `onFailure: continue`；**两条 hook 都设 `onFailure: "block"`**，命令本身坏掉时不能静默放行（PreToolUse 拦住写操作，PostToolUse 把失败计入退出码 2）。
- hook 只覆盖 Claude Code 自己的 Write/Edit/MultiEdit 工具。**Studio 的人工改动不经过客户端工具，因此不会触发 hooks**；现有 `preToolUseHook` 里的 `actor: 'studio'` 例外字段是 SDK 时代的产物，迁到客户端后删除（纯函数仍保留"编译产物只有 compile 可写"这条规则）。
- 配置 watcher 可能只监视会话启动时已存在 settings 文件的目录；首次加入 `.claude/settings.json` 后，用户可能需要在 `/hooks` 里打开一次或重启客户端才能看到 hooks 生效。这是人工验收步骤，不能靠代码"证明"。

**项目既有约束**：Node 22.23.4+、ffmpeg/ffprobe 9.0.2、hyperframes CLI 0.10.45 钉住；`projects/` 与 `*.motion.json` 已在 `.gitignore` 中；测试不得调用真实 API / ffmpeg / Chrome（继续注入假 `CommandRunner`）。

**事实来源**：`projects/<slug>/project.json` 唯一；`script.md`/`storyboard.md`/`material-request.json` 是可重建视图；`compositions/*.html` 是编译产物。

## 4. 方案（已选 A）

| 方案 | 内容 | 取舍 | 结论 |
| --- | --- | --- | --- |
| **A. 客户端即 agent** | 删 SDK 编排；`CLAUDE.md` + `.claude/commands/` + `.claude/agents/` + `.claude/settings.json` hooks；CLI 只留确定性命令并补 argv 入口 | 会话、流式、模型、凭证、权限、subagents 全归客户端；仓库只维护可测试确定性代码与声明式配置。代价：五个人工关卡和阶段推进发生在交互式会话里，没有单条 `npm run cli idea walking` 一键命令 | **用户选定** |
| B. headless `claude -p` | 保留自研 CLI，把 `defaultAgentRunner` 换成 spawn `claude -p --output-format stream-json --resume` | 一键命令保住了，但仍要维护编排层（会话 ID、流解析、退出码），交互确认关卡与 headless 调用割裂，测试要 mock spawn | 未选：与"不用单独实现 agent"冲突 |
| C. 只写文档、代码留着 | 注明"请在 Claude Code 里手动操作"，`src/agent/` 不动 | 改动最小，但留死代码，README/spec/plan 与实际用法不一致 | 未选 |

选 A 还有一个成本理由：项目里已经有 `.claude/skills/basketball-video/SKILL.md`，`postToolUseHook`/`preToolUseHook` 也已经是纯函数，只需一个 stdin→stdout 适配层即可挂到客户端 hooks 上；`sdkOptions().agents` 的两个 subagent 提示词可以原样搬进 `.claude/agents/`。

## 5. 架构与实现细节

### 5.1 分工（改前 → 改后）

| 职责 | 改前 | 改后 |
| --- | --- | --- |
| agent 循环 / 会话 / 流式 | `query()` + `sdkOptions()` + `drain()` | Claude Code 客户端 |
| 模型 / 凭证 / 权限 | `MODEL='claude-opus-5-5'`、`ant auth login`、SDK options | 客户端 `/model` 与自己的登录；仓库不配置 |
| system prompt / 阶段 prompt | `prompts.ts` 的 `SYSTEM_PROMPT`、`stagePrompt`、`revisePrompt` | `CLAUDE.md`（常驻纪律）+ `.claude/commands/*.md`（每阶段工作流） |
| 领域知识 | `.claude/skills/basketball-video/SKILL.md`（已是原生 skill） | 不变，补一条"阶段命令见 `.claude/commands/`"的索引 |
| 讲义查证 / 战术拆解 subagents | `sdkOptions().agents` | `.claude/agents/clause-check.md`、`tactic-breakdown.md`（frontmatter 声明 name/description/tools） |
| 写文件前后守卫 | SDK `hooks` 选项 → `src/agent/hooks.ts` | `.claude/settings.json` command hooks → `src/cli/hook.ts` 适配 → `src/cli/guards.ts` 纯函数 |
| 确定性工序 | `src/cli/main.ts` 的 `run()`（无 argv 入口） | 同一个 `run()`，去掉 agent 分支，加 argv 入口 |

### 5.2 文件改动清单

**删除**：`src/agent/orchestrator.ts`、`src/agent/prompts.ts`、`src/agent/hooks.ts`（守卫纯函数迁至 `src/cli/guards.ts`）；`package.json` 的 `@anthropic-ai/claude-agent-sdk` 依赖并更新 `package-lock.json`；`CliDeps.agentRunner`、`AgentRunner` 类型注入、`STAGES`/`previousForStage` 分支。

**新增**：

```
CLAUDE.md                                  # 常驻纪律 + 命令地图
.claude/settings.json                      # 两个 command hooks
.claude/commands/idea.md                   # S0 想法
.claude/commands/script.md                 # S1 脚本
.claude/commands/storyboard.md             # S2 分镜
.claude/commands/materials.md              # S3 素材清单（自然语言拍摄要点）
.claude/commands/revise.md                 # 自然语言修订工作流
.claude/agents/clause-check.md             # 讲义条目查证
.claude/agents/tactic-breakdown.md         # 战术拆解
src/cli/guards.ts                          # 由旧 hooks.ts 迁入的两个纯函数 + slugOf
src/cli/hook.ts                            # 读 stdin JSON → 调 guard → 输出 hook JSON
tests/cli/hooks.test.ts                    # 适配层 + settings.json 契约测试
```

**改动**：`src/cli/main.ts`（命令表、argv 入口、确定性 `revise`）、`tests/agent/orchestrator.test.ts`（拆成守卫测试与视图测试，去掉 `fakeAgent`）、`tests/cli/main.test.ts`、`tests/e2e/vertical-slice.test.ts`（去掉 `noopAgent`/`editingAgent`）、`README.md`、设计文档、实现计划、人工验收清单。

**不动**：`src/schema/`、`src/stages/`（含 `views.ts`、`catchup.ts`、`compile.ts`、`qa.ts`、`render.ts`）、`src/templates/`、`src/validators/`、`src/cli/approvals.ts`、`src/util/command.ts`、`fixtures/`。

### 5.3 交互流程（用户会看到的）

```
在 Claude Code 会话里（cwd = 仓库根）：
  ! npm run cli -- init walking            → 确定性写出最小合法的 projects/walking/project.json
  /idea walking            → 客户端访谈澄清，只改 projects/walking/project.json 的 idea/clarifications
                             PostToolUse hook 自动跑三个 validator；有问题就把 findings 喂回自修
  ! npm run cli -- approve idea walking        （TTY 人工确认，见 §5.5）
  /script walking          → 产出 beats[]；hook 同样把关；命令末尾调 views 重建 script.md
  ! npm run cli -- approve script walking
  /storyboard walking      → 产出 typed shots（不写秒数）
  /materials walking       → 调 CLI 生成 material-request.json，再补自然语言拍摄要点
  …用户录一整条解说、把文件丢进 inbox/… 
  ! npm run cli -- ingest walking
    → ingestInbox：规范化、转写、讲义导入；缺项精确报"补录/补拍什么"
  ! npm run cli -- approve materials walking
  ! npm run cli -- compile walking   → 纯 TS 编译时间线/合成/SPEC.md
  ! npm run cli -- preview walking   → Studio 预览、手改
  ! npm run cli -- approve preview walking
  ! npm run cli -- qa walking / render walking
```

语义修订：`/revise walking 把最后一拍换成条文编号` → 先 `catch-up`，再由客户端改 `project.json`，最后 CLI 确定性收尾（见 §5.6）。`preview --context --json --context-fields selection`、Studio 手改、`catch-up` 回流、`check --json`、`snapshot --review` 的既有机制都不变。

### 5.4 hooks 契约

`.claude/settings.json` 只放 hooks，不放模型/凭证/权限覆盖；两条命令分别是 `npx tsx src/cli/main.ts hook PreToolUse` 与 `... hook PostToolUse`，`matcher: "Write|Edit|MultiEdit"`，`timeout: 60`，两条都带 `onFailure: "block"`。事件名由 argv 决定，不依赖 stdin 里是否带 `hook_event_name`。

`src/cli/hook.ts` 适配：从 stdin 读一次 JSON，取 `tool_input.file_path`（兼容 `tool_response.filePath`），组装 `HookEvent`，调用对应纯函数，把 `HookResult` 翻成 §3 的 hook JSON 打到 stdout；非相关路径输出 `{}`，退出码 0。stdin 非法、读不到 `file_path`、或内部抛错时输出明确错误到 **stderr** 并以非 0 退出，让两条 hook 的 `onFailure: block` 生效；因此 `hook` 子命令不经过 `run()` 那个"把错误 `out()` 到 stdout 并返回 1"的兜底 catch，由入口直接调适配函数。

`src/cli/guards.ts` 两个纯函数，规则如下（`src/validators/` 本身不改）：

- `postToolUseHook`：仅当路径以 `project.json` 结尾时，从路径解 slug，跑 `validateScript` / `validateStoryboard` / `validateKnowledge`；有**当前阶段可修的** findings 就返回 `block` + 拼好的 `code: message (ref)` 文本，供适配层塞进 `additionalContext`。
- **阶段过滤（必须）**：现有 validator 假设数据已齐，而 hook 会在每次写 `project.json` 时真的触发，若不区分阶段，客户端会收到自己无法合法修掉的 findings 并死循环：
  - 某 shot 尚无 `duration`（S2 分镜按设计不写秒数）时，该 shot 的 `text_hold_too_short` 暂不反馈；`compileTimeline` 落实解说时钟后由 `compile` 再检查。
  - `p.sourceRefs` 为空（讲义在 S3 `ingest` 才由 `importNotes` 导入）时，`missing_source_ref` 暂不反馈；一旦有条目就恢复逐字/精确命中检查（`clause_mismatch` 始终生效）。
  - 其余 findings（含 `too_many_spoken_words`、`variable_schema`、`silent_gap`、安全区）一律照常反馈自修。过滤只发生在 guards 层，validator 保持纯函数、返回完整 findings。
- `preToolUseHook`：仅当路径匹配 `compositions/[^/]+\.html` 时返回 `block`，理由"编译产物只能由 compileProject 生成；请改 project.json 或在 Studio 里手改"。删掉 `actor?: 'agent'|'studio'` 字段及其分支。

### 5.5 CLI 命令表（`npm run cli -- <command> ...`）

| 命令 | 行为 |
| --- | --- |
| `init <slug> [--category ...] [--title ...]` | 新增：`parseProject` 默认 + 最小合法骨架写出 `projects/<slug>/project.json`；已存在则拒绝覆盖。`/idea` 的第一步调它，保证关卡/hook 检查的不是不存在的文件 |
| `approve <gate> <slug>` | `setApproval` 保持关卡链；**真实 CLI 入口额外要求 TTY 人工确认**（`process.stdin.isTTY` + 输入确认），客户端通过 Bash 的非交互调用不能替人确认；`deps.confirm` 供 vitest 注入 |
| `gate <stage> <slug>` | 新增：`requireApproval(slug, previousGate(stage))`，阶段 slash 命令开头调用的护栏 |
| `materials <slug>` | `requireApproval('storyboard')` + `writeMaterialRequest` + `writeViews`，**不跑 `ingestInbox`**（此刻 `inbox/` 按设计还没有素材）；自然语言拍摄要点由 `/materials` 的客户端补写 |
| `ingest <slug>` | 新增：用户把文件丢进 `inbox/` 之后调 `ingestInbox`（含 `importNotes`、`transcribe`、字体与规范化）+ `writeViews`；缺项时 `IngestError` 精确报"补录/补拍什么" |
| `views <slug>` | `writeViews`，重建 `script.md` / `storyboard.md` |
| `validate <slug>` | 跑三个 validator，以 JSON 输出 `Finding[]`，有 findings 时非 0 退出；供命令/人工排查共用（不做阶段过滤，与 hook 的过滤分开） |
| `hook <PreToolUse\|PostToolUse>` | §5.4 的 stdin/stdout 适配 |
| `compile <slug> [--only <id>...]` | `compileProject(slug, { only })`；其余不变 |
| `catch-up <slug>` | `syncFromStudio`，并在 `projects/<slug>/.revise-baseline.json` 留一份 `project.json` 快照（`projects/` 已被 gitignore；非事实来源，仅供 `revise` 算差量） |
| `revise <slug>` | 确定性收尾，见 §5.6 |
| `preview` / `qa` / `render` | 不变，`qa`/`render` 仍需 `preview` 关卡 |

`main.ts` 末尾加入口：当文件被直接执行时 `run(process.argv.slice(2))` 并把返回码写进 `process.exitCode`；被 vitest import 时不执行。去掉 agent 分支和 `revise` 的 `agentRunner` 参数；`CliDeps` 只留 `commandRunner`/`httpCheck`/`out`/`confirm`。

**关卡的强制点**（回应"不能变成客户端自觉"）：`approve` 的 TTY 人工确认 + `setApproval` 的链式前置检查，使五个 `approvals` 无法被跳级或由客户端代签；`materials`/`ingest`/`compile`/`qa`/`render` 各自的 `requireApproval` 保证没有关卡就走不到编译、渲染与 `out.mp4`。`gate` 只是 slash 命令开头的提前护栏，不是唯一屏障；hooks 不去猜"客户端正在哪个阶段"，也不做审批感知，避免把守卫变成第二套状态机。

### 5.6 `revise` 的确定性化（本改造最需要明确的一处）

旧 `revise()` = `syncFromStudio` → `query(revisePrompt)` → 前后 shots 比对 → `compileProject({only})` → `writeViews`。客户端接手语义编辑后，"前后比对"不能靠 agent 内存，需要一个确定性的差量来源：**`catch-up` 写 baseline 快照，`revise` 读它并按 shot `id` 比对 stable JSON，得到 `only`，再 `compileProject({only})` + `writeViews`，成功后删 baseline**。baseline 缺失或 slug 不匹配时 `revise` 报错并提示"先跑 catch-up"，不静默全量重编译（与既有 fail-closed 风格一致）。

`/revise` 命令固定顺序：`gate`/`catch-up` → 客户端读 `project.json` 并按指令只改语义字段（镜头 id 稳定、`manualOverrides` 锁定值不覆盖、讲义逐字引用） → `npm run cli -- revise <slug>`。外科式补丁与 `patchLockedElements` 由 `compileProject` 负责，不重写。

**`only` 的覆盖范围（保守差量，不改 `src/stages/`）**：`compileTimeline` 是累计推时间，`compileProject({only})` 只重写受影响场景文件、跳过 `SPEC.md`、也不删被移除的场景文件；所以 `revise` 不能只传"变量变了的 id"。规则：

- baseline 与当前对比，`beats` 文本/顺序、shot `id` 集合/顺序任一有变（结构性修改）→ 不带 `only` 走全量 `compileProject`（`patchLockedElements` 仍保住 Studio 手改）。
- 仅变量/标注变化时 → `only` = 变化的 shot **及其之后所有 shot**（文字变化会改变 `minReadableSec`，从而推移下游时间），保证 `data-start`/`data-duration` 不陈旧。
- 两种情况下都在编译后用当前 `project.json` 重写 `SPEC.md`（调现有 `renderSpec`），并删除 baseline 中存在、当前已不存在的 `compositions/<id>.html` 与 `<id>.motion.json`。这些是 CLI 层写文件动作，不是给 `src/stages/` 加语义。

e2e 断言相应为：**变量级修订只重写受影响及下游场景文件**；结构性修订允许全量重写，但 Studio 锁定值必须仍在。

### 5.7 模型、凭证与 subagents

`README.md` 删除 `ant auth login` / `ANTHROPIC_API_KEY` / "默认模型 claude-opus-5-5、自适应思考、流式长输出"这些 SDK 时代说明；改为"语义层由你已在使用的 Claude Code 客户端提供，模型、思考、会话续接、凭证都由客户端负责"。`.claude/settings.json` 不设 `model`。两个 subagent 文件把 `sdkOptions().agents` 里的 description/prompt/tools（`clause-check`: Read/Grep；`tactic-breakdown`: Read）原样搬成 frontmatter + 正文，并沿用 skill 里"不联网、不改写条文、不改 project.json"的纪律。

### 5.8 纪律文本的落点（避免三份副本）

- `CLAUDE.md`：不可违反的短规则（唯一事实来源、编译产物不可手改、解说为时钟、讲义逐字引用、一个片子只讲一个点、素材路径 `assets/...`）+ 命令地图（各阶段 `/命令` 与对应 CLI 命令、五个 `approve` 顺序）。
- `.claude/commands/*.md`：每阶段的**工作流**（`/idea` 先 `init`，各命令先 `gate`，读哪些字段，写哪些字段，末尾跑 `views`/`materials`/`ingest`，人工确认提示），不复述领域知识。
- `.claude/skills/basketball-video/SKILL.md`：领域知识（投篮力学、技术拆解、战术记号、讲义引用纪律、时间/产物纪律），补一行"阶段工作流见 `.claude/commands/`"。
- `.claude/agents/*.md`：两个查证子任务的边界与工具限制。

## 6. 验证方式

**自动**

1. `npm test` 全绿；`npx tsc --noEmit` 通过。
2. `tests/cli/hooks.test.ts`：PostToolUse 坏 `project.json` → `decision: block`、`additionalContext` 含 `too_many_spoken_words` 与 beat id；干净 → `{}`；PreToolUse 写 `compositions/*.html` → `permissionDecision: deny`，写 `project.json` → `{}`；阶段过滤三条（无 `duration` 的 shot 不报 `text_hold_too_short`、`sourceRefs` 空时不报 `missing_source_ref`、有条目后逐字比对恢复）；非法 stdin → stderr + 非 0 退出；断言 `.claude/settings.json` 两个事件 / matcher / 命令齐备、**两条都带 `onFailure: "block"`**。
3. `tests/cli/main.test.ts`：`init` 写合法骨架且不覆盖已有项目；`gate` 未确认即拒绝；`materials` 不触发 `ingestInbox`、`ingest` 才触发；`approve` 关卡链与非交互不能代签；`validate` 输出 findings；`revise` 缺 baseline 报错；保守 `only`（变量级含下游、结构性全量、`SPEC.md` 刷新、陈旧场景文件删除）；`preview` HTTP 200 检查保留。
4. `tests/e2e/vertical-slice.test.ts`：把 `editingAgent` 换成测试内 `writeProject()`（模拟客户端改 `project.json`），`run(['catch-up', SLUG])` 留 baseline → 改 → `run(['revise', SLUG])`；保留原有 6 组端到端断言（关卡、素材、时间线、QA、Studio 手改不被覆盖、ffprobe 时长）。
5. 旧 `tests/agent/orchestrator.test.ts` 中 `test_views_are_generated_from_project_json_only` 与两个守卫断言迁移后继续存在；删除 `fakeAgent`/`stagePrompt`/`sdkOptions` 相关断言。
6. 按 `update-config` 的 hook 构造流程：用合成 stdin 直接 pipe-test 两条 hook 命令（查退出码与输出），再 `jq -e '.hooks.<event>[] | select(.matcher == "Write|Edit|MultiEdit") | .hooks[] | select(.type == "command") | .command' .claude/settings.json` 确认 schema。

**人工**

7. 在客户端里打开 `/hooks` 一次或重启会话加载新配置；`/script <slug>` 故意写超长解说词，确认 findings 被喂回并自修；直接写 `compositions/*.html` 被 deny。
8. 按人工验收清单（`docs/superpowers/plans/2026-12-15-walking-violation-acceptance-checklist.md`）跑垂直切片：从 `init` 起、`ingest` 在用户丢素材之后；其中第 5 条"用自然语言发起一次语义修改"改为通过 `/revise` 发起，验证 Studio 手改仍在、变量级修订只重编译受影响及下游场景。

## 7. 文档同步

- 原设计文档：在开头标注"架构修正见本文"；§3、§5.1、§5.6、§5.8.3、§6 的相关条目就地改写或标注被取代，§4 方案 A 与 §7 验收标准保持。
- 实现计划（`docs/superpowers/plans/2026-12-15-basketball-video-pipeline.md`）是已完成工作的历史记录，不重写任务；追加一节带日期的"架构修正"说明 Task 9/10 的 SDK 编排部分已被本次改造取代，新实施计划另起一份。
- `README.md`：环境/凭证、CLI 表、示例流程、设计要点全部按 §5.3 / §5.5 / §5.7 更新。
- 人工验收清单第 10 条的"不需要改 agent 层"改为"不需要改 manifest 结构或渲染层"。

## 8. 留给 builder 的决定

slash 命令文件名与 `$ARGUMENTS` 的具体写法；`.claude/commands/` 是否需要 `approve`/`status` 之类薄封装；`HookEvent` 类型的最终字段；`init` 的可选参数拼写与默认 `meta` 值；是否在 `.claude/settings.json` 里额外加 `permissions.allow` 减少提示；新实施计划的任务切分与 commit 粒度。
