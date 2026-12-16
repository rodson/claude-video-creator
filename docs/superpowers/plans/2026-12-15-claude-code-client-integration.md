# Claude Code 客户端接线改造 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 去掉仓库里自建的 agent 运行时，让 Claude Code 客户端承担语义层，仓库只留确定性 CLI 工序与客户端原生配置，且原有端到端验收不缩水。

**Architecture:** 删除 `src/agent/` 与 `@anthropic-ai/claude-agent-sdk`，把两个 hook 纯函数迁成 `src/cli/guards.ts` 并由 `src/cli/hook.ts` 适配 `.claude/settings.json` command hooks；`src/cli/main.ts` 变成有 argv 入口的确定性命令集，语义阶段改由 `CLAUDE.md` / `.claude/commands/` / `.claude/agents/` 驱动。`project.json` 契约、编译、素材、QA/渲染闸门不变。

**Tech Stack:** TypeScript / Node 22.23.4+；`vitest`；`zod`；`tsx`；`hyperframes` CLI 0.10.45（钉住）；ffmpeg/ffprobe 9.0.2；Claude Code 项目配置（`.claude/settings.json` hooks、slash commands、subagents、`CLAUDE.md`）。

**Spec:** `docs/superpowers/specs/2026-12-15-claude-code-client-integration-design.md`

## Global Constraints

- 当前在 `main`：实现前先建 feature 分支；每个 Task 结束一次 commit。
- 钉住 Node 22.23.4+、ffmpeg 9.0.2、hyperframes CLI 0.10.45；`package.json` 移除 `@anthropic-ai/claude-agent-sdk` 后同步更新 `package-lock.json`。
- 测试不得调用真实 API / ffmpeg / Chrome；继续用注入的假 `CommandRunner`；`vitest` include 为 `tests/**/*.test.ts`。
- `projects/<slug>/project.json` 唯一事实来源；`script.md`/`storyboard.md` 是 `writeViews` 产出的只读视图；`compositions/*.html` 是编译产物；`projects/` 与 `*.motion.json` 已在 `.gitignore`。
- `src/schema/`、`src/stages/`、`src/templates/`、`src/validators/`、`src/cli/approvals.ts`、`src/util/command.ts` 的既有行为不改。
- Claude Code command hook：stdin 是 `{ session_id, tool_name, tool_input: { file_path }, tool_response? }`；`matcher: "Write|Edit|MultiEdit"`；两条都带 `timeout: 60` 与 `onFailure: "block"`；PostToolUse 反馈用 `decision: block` + `hookSpecificOutput.additionalContext`，PreToolUse 用 `hookSpecificOutput.permissionDecision: "deny"`。
- `.claude/settings.json` 只放 hooks，不设 `model`、不设凭证、不改 `permissions`；模型/思考/会话续接/凭证归客户端。
- 五个确认关卡 `idea | script | storyboard | materials | preview` 由 `setApproval` 链 + 各确定性命令的 `requireApproval` 强制，`approve` 需 TTY 人工确认。
- 讲义逐字引用、一个片子只讲一个点、解说为时钟、素材路径 `assets/...` 等纪律不变；中文术语不得改写。

## Review Focus

1. Claude Code 传的是**绝对路径** `file_path`（如 `/Users/.../projects/walking/project.json`），hook 必须正确解出 slug 而不是静默放行 → Task 1: `test_slug_of_absolute_claude_code_path_extracts_slug`。
2. PostToolUse 的 stdin 可能只给 `tool_response.filePath`，适配层仍应校验而不是报错 → Task 1: `test_hook_adapter_accepts_tool_response_filepath`。
3. 客户端用 Bash 非交互调用 `approve` 时不能代人工确认关卡 → Task 2: `test_approve_refuses_without_tty_confirmation`。
4. 对已存在的项目误跑 `init` 不得覆盖 `approvals` / Studio 回流值 → Task 2: `test_init_refuses_to_overwrite_existing_project`。
5. hook 命令崩溃或 stdin 非法时不能静默放行 → Task 3: `test_settings_hooks_fail_closed_and_bad_stdin_exits_nonzero`。

## File Map

| 文件 | 职责 |
| --- | --- |
| `src/cli/guards.ts` | 两个守卫纯函数 + `slugOf` + 阶段过滤（validator 不改） |
| `src/cli/hook.ts` | stdin JSON → guard → hook JSON 的适配，错误走 stderr/非 0 |
| `src/cli/revise.ts` | baseline 读写 + 保守 `only` 差量计划 |
| `src/cli/init.ts` | 最小合法 `project.json` 骨架 |
| `src/cli/main.ts` | 确定性命令表 + argv 入口（去掉 agent 分支） |
| `.claude/settings.json` | 两个 command hooks |
| `CLAUDE.md` | 常驻纪律 + 命令地图 |
| `.claude/commands/*.md` | 5 个阶段/修订工作流 |
| `.claude/agents/*.md` | 2 个查证 subagent |
| `tests/cli/{guards,hooks,main,settings,config}.test.ts`、`tests/e2e/vertical-slice.test.ts` | 契约与回归测试 |
| `README.md`、原设计文档、原实现计划、人工验收清单 | 文档同步 |

---

### Task 1: 守卫纯函数、hook 适配与 revise 差量计划

**Files:**
- Create: `src/cli/guards.ts`, `src/cli/hook.ts`, `src/cli/revise.ts`, `src/cli/init.ts`, `tests/cli/guards.test.ts`, `tests/cli/hooks.test.ts`, `tests/cli/revise.test.ts`
- Read-only 参考：`tests/agent/orchestrator.test.ts`（把 `test_views_are_generated_from_project_json_only` 复制到 `tests/cli/views.test.ts`；旧文件在 Task 2 删除）
- Test: `tests/cli/guards.test.ts`, `tests/cli/hooks.test.ts`, `tests/cli/revise.test.ts`, `tests/cli/views.test.ts`

**Interfaces:**
- Consumes: `readProject(slug)` / `writeProject(slug, p)` / `projectPath(slug)` / `stableStringify(v)` (`src/schema/io.ts`), `parseProject` / `Project` / `Finding` (`src/schema/project.ts`), `validateScript` / `validateStoryboard` / `validateKnowledge` (`src/validators/*.ts`), `renderSpec(p)` (`src/stages/spec.ts`), `writeViews(slug)` (`src/stages/views.ts`)
- Produces:
  - `export type HookEvent = { hook_event_name: 'PreToolUse' | 'PostToolUse'; tool_name: string; tool_input: Record<string, unknown> & { file_path?: string }; slug?: string }`
  - `export type HookResult = { decision: 'block' | 'allow'; feedback?: string; reason?: string }`
  - `export function slugOf(event: HookEvent): string | undefined`
  - `export function postToolUseHook(event: HookEvent): HookResult`
  - `export function preToolUseHook(event: HookEvent): HookResult`
  - `export class HookInputError extends Error`
  - `export function runHook(eventName: 'PreToolUse' | 'PostToolUse', stdinText: string): string`
  - `export type RevisePlan = { structural: boolean; only?: string[]; staleSceneIds: string[] }`
  - `export function planRevise(baseline: Project, current: Project): RevisePlan`
  - `export function baselinePath(slug: string): string`（`projects/<slug>/.revise-baseline.json`）
  - `export function writeBaseline(slug: string, p: Project): void`
  - `export class ReviseBaselineError extends Error`
  - `export function readBaseline(slug: string): Project`（缺失/slug 不匹配抛 `ReviseBaselineError`）
  - `export function initProject(slug: string, opts?: { category?: Project['meta']['category']; title?: string }): Project`

- [ ] **Step 1: 写失败测试**

`tests/cli/guards.test.ts` 用 `t1-guards` 作 slug 建 fixture（仿 `tests/agent/orchestrator.test.ts` 的 `fixture()`：一个 beat、一个 `rule` shot、`sourceRefs: ['notes-1']`）：

```ts
test('test_post_tool_use_validator_failure_feeds_findings_back_to_agent', () => { /* 超长 narration → decision block, feedback 含 too_many_spoken_words 与 beat-1；修复后 allow */ });
test('test_pre_tool_use_blocks_direct_compositions_write', () => { /* compositions/rule-1.html → block；project.json → allow */ });
test('test_slug_of_absolute_claude_code_path_extracts_slug', () => {
  expect(slugOf({ hook_event_name:'PostToolUse', tool_name:'Write',
    tool_input:{ file_path:`/Users/rodson/rodsoncode/claude-video-creator/projects/t1-guards/project.json` } })).toBe('t1-guards');
});
test('test_stage_filter_skips_unrepairable_findings', () => {
  // shot 无 duration 且 sourceRefs 为空 → 不报 text_hold_too_short / missing_source_ref
  // 导入 notes-1 后改写 shot.variables.text → clause_mismatch 照常反馈
});
```

`tests/cli/hooks.test.ts`：

```ts
test('test_hook_adapter_emits_post_tool_use_block_json', () => {
  const out = JSON.parse(runHook('PostToolUse', JSON.stringify({ tool_name:'Write', tool_input:{ file_path:`projects/t1-guards/project.json` } })));
  expect(out.decision).toBe('block');
  expect(out.hookSpecificOutput).toMatchObject({ hookEventName:'PostToolUse', additionalContext: expect.stringContaining('too_many_spoken_words') });
});
test('test_hook_adapter_accepts_tool_response_filepath', () => { /* 只给 tool_response.filePath 时同样解析出 slug 并校验 */ });
test('test_hook_adapter_emits_pre_tool_use_deny', () => { /* permissionDecision === 'deny'；project.json 路径输出 '{}' */ });
test('test_hook_adapter_rejects_invalid_stdin', () => { expect(() => runHook('PostToolUse', 'not-json')).toThrow(HookInputError); });
```

`tests/cli/revise.test.ts`：

```ts
test('test_plan_revise_marks_structural_changes', () => { /* beats 文本变 / 镜头 id 集合变 → structural true, only undefined, staleSceneIds 含被删 id */ });
test('test_plan_revise_includes_downstream_shots', () => { /* 只改 shot 2 的 variables → only 为 shot 2 及其之后所有 id */ });
test('test_read_baseline_rejects_missing_or_mismatched_slug', () => { /* 抛 ReviseBaselineError */ });
```

`tests/cli/views.test.ts`：从旧 `orchestrator.test.ts` 原样迁 `test_views_are_generated_from_project_json_only`。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/cli/guards.test.ts tests/cli/hooks.test.ts tests/cli/revise.test.ts tests/cli/views.test.ts`
Expected: FAIL（新模块不存在）。

- [ ] **Step 3: 实现 `guards.ts` 与 `hook.ts`**

`guards.ts`：由 `src/agent/hooks.ts` 迁入两个纯函数与 `slugOf`，删掉 `actor?: 'agent'|'studio'` 字段及其分支；`postToolUseHook` 里把三个 validator 的 findings 过一遍内部 `actionable(f, p)`：
`f.code === 'text_hold_too_short'` 且 `p.shots.some(s => '#'+s.id === f.ref && s.duration === undefined)` → 丢；
`f.code === 'missing_source_ref'` 且 `p.sourceRefs.length === 0` → 丢；其余保留。validator 文件不修改。

`hook.ts`：`runHook` 解析 stdin JSON，路径取 `tool_input.file_path ?? tool_response.filePath`，组装 `HookEvent`，调 `preToolUseHook`/`postToolUseHook`，按 Global Constraints 的两种形状输出 JSON 字符串；非相关路径 `'{}'`；非法 stdin 抛 `HookInputError`。

- [ ] **Step 4: 实现 `revise.ts` 与 `init.ts`**

`revise.ts`：`planRevise` 比较 `baseline.beats` 与 `current.beats`（`stableStringify`）、以及 shot `id` 序列；任一不同 → `{ structural: true, only: undefined, staleSceneIds }`；否则找出第一个与 baseline 该 id 的 stable JSON 不同的 shot，取其下标到末尾的 id 数组作 `only`（无变化则 `[]`）。`writeBaseline` 用 `stableStringify` 写到 `baselinePath`，`readBaseline` 用 `parseProject` 读并校验 `slug`。

`init.ts`：`initProject` 在 `projectPath(slug)` 已存在时抛错，否则 `parseProject({ version: 1, slug, meta: { category: opts.category ?? 'rule', title: opts.title ?? '' } })` + `writeProject`。

- [ ] **Step 5: 跑测试确认通过**

Run: `npx vitest run tests/cli/guards.test.ts tests/cli/hooks.test.ts tests/cli/revise.test.ts tests/cli/views.test.ts`
Expected: PASS。

- [ ] **Step 6: Commit**

```bash
git add src/cli/guards.ts src/cli/hook.ts src/cli/revise.ts src/cli/init.ts tests/cli/
git commit -m "feat: client hook guards, stdin adapter and deterministic revise plan"
```

---

### Task 2: CLI 重写与移除 SDK agent 层

**Files:**
- Modify: `src/cli/main.ts`, `package.json`, `package-lock.json`
- Delete: `src/agent/orchestrator.ts`, `src/agent/prompts.ts`, `src/agent/hooks.ts`, `tests/agent/orchestrator.test.ts`
- Test: `tests/cli/main.test.ts`, `tests/e2e/vertical-slice.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `runHook` / `HookInputError` / `planRevise` / `writeBaseline` / `readBaseline` / `initProject`；`initProject` 与 `renderSpec(p)`、`compileProject(slug, opts?)`、`syncFromStudio(slug, runner)`、`ingestInbox(slug, runner)`、`writeMaterialRequest(slug)`、`writeViews(slug)`、`requireApproval(slug, gate)` / `setApproval(slug, gate)` / `previousGate(gate)`
- Produces:
  - `export type CliDeps = { commandRunner?: CommandRunner; httpCheck?: (url: string) => Promise<number>; out?: (line: string) => void; confirm?: (message: string) => boolean }`
  - `export async function run(argv: string[], deps?: CliDeps): Promise<number>`
  - 命令集：`init | gate | approve | materials | ingest | views | validate | hook | compile | preview | catch-up | revise | qa | render`
  - `run(['hook', event])` 用 `readFileSync(0, 'utf8')` 读 stdin、调 `runHook` 输出；错误打 stderr 并 `process.exitCode = 1`，**不经过 `run()` 的兜底 catch**
  - 文件直接执行时调用 `run(process.argv.slice(2))` 并写 `process.exitCode`；被 vitest import 时不执行

- [ ] **Step 1: 写失败测试**

`tests/cli/main.test.ts` 换成确定性 deps（去掉 `AgentRunner`，`cli.confirm = () => true`），保留 `test_cli_refuses_stage_until_previous_gate_approved`（改断言 `gate <stage> <slug>` 与 `approve` 链）、`test_preview_prints_studio_url_and_checks_http_200`，新增：

```ts
test('test_approve_refuses_without_tty_confirmation', async () => { /* 无 confirm 的 deps → run(['approve','idea',SLUG]) 非 0，且 approvals.idea 仍为 false */ });
test('test_init_refuses_to_overwrite_existing_project', async () => { /* 已存在 → 非 0 且文件字节不变 */ });
test('test_materials_does_not_ingest_before_inbox_exists', async () => { /* materials 不出现 ingestInbox 的 ffprobe/transcribe 调用；ingest 才出现 */ });
test('test_validate_prints_findings_and_fails', async () => { /* 坏 project.json → 非 0，输出含 too_many_spoken_words */ });
test('test_revise_requires_baseline', async () => { /* 无 baseline → 非 0，提示先跑 catch-up */ });
test('test_revise_uses_conservative_only_and_refreshes_spec', async () => { /* 变量级改动 → 只重写变化 shot 及下游；structural → 全量；两者都刷新 SPEC.md 且删陈旧场景文件 */ });
test('test_catch_up_writes_baseline', async () => { /* run(['catch-up',SLUG]) 后 .revise-baseline.json 存在 */ });
```

`tests/e2e/vertical-slice.test.ts`：删 `import type { AgentRunner }`、`noopAgent`、`editingAgent` 与 `deps()` 的 `agent` 参数；第 ⑤ 段改为 `run(['catch-up', SLUG])` → 测试内 `writeProject()` 改 `caption-1.variables.text`（模拟客户端语义编辑） → `run(['revise', SLUG])`，其余 6 组断言保持（含 `id="rule-caption"` 未被覆盖、`caption-1.html` 含「条文编号已改」）；给 `deps` 加 `confirm: () => true`。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/cli/main.test.ts tests/e2e/vertical-slice.test.ts`
Expected: FAIL（新命令与 `confirm` 不存在，旧 `revise` 仍要求 `agentRunner`）。

- [ ] **Step 3: 重写 `main.ts`**

命令行为按 spec §5.5：`approve` 无 `deps.confirm` 即拒绝（消息含 TTY）；`init` 解析 `--category`/`--title` 后调 `initProject`；`gate` 调 `requireApproval(slug, previousGate(stage))`；`materials` = `requireApproval('storyboard')` + `writeMaterialRequest` + `writeViews`；`ingest` = `requireApproval('storyboard')` + `ingestInbox` + `writeViews`；`views` / `validate`（三 validator 的 `Finding[]` 以 JSON 输出，有 findings 非 0）；`compile [--only ...]`、`preview`、`qa`、`render` 保持；`catch-up` 调 `syncFromStudio` 后 `writeBaseline(slug, readProject(slug))`。

`revise` 收尾：`readBaseline` → `planRevise(baseline, readProject(slug))` → `compileProject(slug, plan.only ? { only: plan.only } : {})` → 用 `renderSpec(readProject(slug))` 重写 `SPEC.md` → 删 `plan.staleSceneIds` 对应的 `compositions/<id>.html` 与 `<id>.motion.json` → `writeViews` → 删 baseline 文件；缺 baseline 抛 `ReviseBaselineError` 并由 `run()` 兜底输出非 0。

`hook` 分支在入口处特判（不进 `run()` 的 try/catch）：`readFileSync(0, 'utf8')` → `runHook` → stdout；`HookInputError` 写 stderr 且退出码非 0。入口按 Interfaces 块处理 argv 与 TTY `confirm`（非 TTY 不传 `confirm`）。

- [ ] **Step 4: 删除 agent 层与 SDK 依赖**

删除 `src/agent/` 三个文件与 `tests/agent/orchestrator.test.ts`；`package.json` 去掉 `@anthropic-ai/claude-agent-sdk` 并 `npm install` 更新 `package-lock.json`。

- [ ] **Step 5: 跑测试确认通过**

Run: `npm test && npx tsc --noEmit`
Expected: PASS（全套 vitest + 无类型错误）；`grep -r 'claude-agent-sdk\|AgentRunner\|src/agent' src tests package.json` 无命中。

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "refactor: drop SDK agent orchestration for a deterministic Claude Code CLI"
```

---

### Task 3: `.claude/settings.json` hooks

**Files:**
- Create: `.claude/settings.json`, `tests/cli/settings.test.ts`
- Test: `tests/cli/settings.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `hook <PreToolUse|PostToolUse>` 命令；`update-config` 技能的 hook 构造/验证流程
- Produces: 项目级 `hooks.PreToolUse` / `hooks.PostToolUse`，两个命令分别为 `npx tsx src/cli/main.ts hook PreToolUse` 与 `npx tsx src/cli/main.ts hook PostToolUse`

- [ ] **Step 1: 写失败测试**

`tests/cli/settings.test.ts` 读 `.claude/settings.json` 并断言两个事件各有 `matcher === 'Write|Edit|MultiEdit'`、一个 `type: 'command'` 命令、`timeout: 60`、`onFailure: 'block'`，命令字符串与上面两个完全一致；另：

```ts
test('test_settings_hooks_fail_closed_and_bad_stdin_exits_nonzero', () => {
  // execFileSync('npx', ['tsx','src/cli/main.ts','hook','PostToolUse'], { input: 'not-json' })
  // → 抛错（非 0 退出），stderr 非空；stdout 不出现 '{"decision":"block"}' 之外的反馈
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/cli/settings.test.ts`
Expected: FAIL（`.claude/settings.json` 不存在）。

- [ ] **Step 3: 写 `.claude/settings.json` 并 pipe-test**

按 spec §5.4 写 JSON（只含 `hooks`）。用合成 stdin 直接测两条原始命令：`echo '{"tool_name":"Write","tool_input":{"file_path":"projects/t1-guards/project.json"}}' | npx tsx src/cli/main.ts hook PostToolUse`（检查退出码与输出），PreToolUse 用 `compositions/rule-1.html` 路径；再跑 `jq -e '.hooks.PostToolUse[] | select(.matcher == "Write|Edit|MultiEdit") | .hooks[] | select(.type == "command") | .command' .claude/settings.json`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/cli/settings.test.ts && jq -e '.hooks | has("PreToolUse") and has("PostToolUse")' .claude/settings.json`
Expected: PASS、jq 退出 0 并打印命令。

- [ ] **Step 5: Commit**

```bash
git add .claude/settings.json tests/cli/settings.test.ts
git commit -m "feat: project hooks for validator feedback and build-artifact guard"
```

---

### Task 4: Claude Code 原生指令配置

**Files:**
- Create: `CLAUDE.md`, `.claude/commands/idea.md`, `.claude/commands/script.md`, `.claude/commands/storyboard.md`, `.claude/commands/materials.md`, `.claude/commands/revise.md`, `.claude/agents/clause-check.md`, `.claude/agents/tactic-breakdown.md`, `tests/cli/config.test.ts`
- Modify: `.claude/skills/basketball-video/SKILL.md`
- Test: `tests/cli/config.test.ts`

**Interfaces:**
- Consumes: Task 2 命令集、Task 3 hooks；`sdkOptions().agents` 的两个 description/prompt/tools（从 git 历史 `src/agent/orchestrator.ts` 取原文）
- Produces: 命令名 `/idea /script /storyboard /materials /revise`；agent 名 `clause-check`（tools `Read, Grep`）、`tactic-breakdown`（tools `Read`）；`SKILL.md` 的"阶段工作流见 `.claude/commands/`"索引行

- [ ] **Step 1: 写失败测试**

`tests/cli/config.test.ts`：断言 `CLAUDE.md` 含 `唯一事实来源`、`逐字`、`解说为时钟`、`assets/`、`approve` 与五个 `/命令` 名；五个命令文件都存在、各含 `$ARGUMENTS` 或 slug 占位、`gate`，`idea.md` 含 `init`、`materials.md` 含 `ingest`、`revise.md` 含 `catch-up` 与 `revise`；两个 agent 文件的 frontmatter 解析出 `name`/`description`/`tools` 且正文含"不联网/不改写条文"或"不改 project.json"；`SKILL.md` 含 `.claude/commands/`。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/cli/config.test.ts`
Expected: FAIL（文件不存在）。

- [ ] **Step 3: 写配置文本**

按 spec §5.8 分工：`CLAUDE.md` 只放不可违反短规则 + 命令地图（`init → /idea → approve idea → /script → … → ingest → approve materials → compile → preview → approve preview → qa/render`）；命令文件只放工作流（先 `gate`，读/写哪些 `project.json` 字段，末尾 `views`/`materials`/`ingest`，提示人工确认），不复述领域知识；`/revise` 固定 `catch-up` → 改语义字段 → `revise <slug>`；两个 agent 把 `sdkOptions().agents` 原文搬进 frontmatter + 正文；skill 只补索引行。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/cli/config.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md .claude/ tests/cli/config.test.ts
git commit -m "feat: Claude Code commands, agent definitions and project discipline"
```

---

### Task 5: 文档同步与总验收

**Files:**
- Modify: `README.md`, `docs/superpowers/specs/2026-12-15-basketball-video-pipeline-design.md`, `docs/superpowers/plans/2026-12-15-basketball-video-pipeline.md`, `docs/superpowers/plans/2026-12-15-walking-violation-acceptance-checklist.md`

**Interfaces:**
- Consumes: Task 2 命令集、Task 3 hooks、Task 4 配置；新设计文档 `2026-12-15-claude-code-client-integration-design.md`

- [ ] **Step 1: 更新 README**

按 spec §5.3/§5.5/§5.7 重写：删 `ant auth login` / `ANTHROPIC_API_KEY` / "默认模型 claude-opus-5-5、自适应思考、流式长输出"，改成"语义层由 Claude Code 客户端提供"；CLI 表换成新命令集；示例流程从 `init` 起、`ingest` 在丢素材之后、`/命令` 与 `approve` 穿插；设计要点补 hooks 与 `.claude/` 配置说明。

- [ ] **Step 2: 标注历史文档**

原设计文档开头加"架构修正见 `2026-12-15-claude-code-client-integration-design.md`"，§3 模型/凭证、§5.1 技术分工、§5.6 hooks 实现方式、§5.8.3 交互表面、§6 Agent SDK 条目标注被取代；§4 方案 A 与 §7 验收标准保持。原实现计划追加带日期的"架构修正"一节，说明 Task 9/10 的 SDK 编排部分已被取代、新计划另起一份，不重写历史任务。人工验收清单第 5 条改由 `/revise` 发起、注明 `init`/`ingest` 顺序，第 10 条改"不需要改 manifest 结构或渲染层"。

- [ ] **Step 3: 总验收**

Run: `npm test && npx tsc --noEmit && jq -e '.hooks | has("PreToolUse") and has("PostToolUse")' .claude/settings.json`
Expected: 全绿；`grep -rn 'claude-agent-sdk\|ant auth login\|defaultAgentRunner' README.md src tests package.json` 无命中。

人工（写入交接说明，不自动化）：客户端打开 `/hooks` 一次或重启加载配置；`/script <slug>` 故意写超长解说词确认 findings 被喂回自修；直接写 `compositions/*.html` 被 deny。

- [ ] **Step 4: Commit**

```bash
git add README.md docs/
git commit -m "docs: sync README and historical specs with Claude Code client wiring"
```
