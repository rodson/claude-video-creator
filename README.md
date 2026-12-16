# claude-video-creator

从一句话想法到 `out.mp4` 的篮球教学视频本机流水线。语义层由 Claude Code 客户端提供并落在唯一的 `project.json`；仓库只提供确定性的 TypeScript 工序（schema、validators、编译、素材接入、Studio 回流、QA/渲染闸门、确认关卡）与客户端原生配置。纯 TypeScript 编译器把 typed shots 编译成 HyperFrames 项目；HyperFrames Studio 是预览/编辑器，`check --json` 是出片闸门，`catch-up` 把 Studio 手改反解回 manifest。

## 环境

- Node 22.23.4+（本机 24.x 亦可）、ffmpeg/ffprobe 9.0.2、`hyperframes` CLI 钉在 `0.10.45`
- Claude Code 客户端 **v2.1.295+**（本机 `@anthropic-ai/claude-code 2.1.303`）：hook 的 `onFailure: "block"` 自该版本起支持；它把 hook 命令的 `exit 1` 变成 fail-closed。旧版本忽略该字段时，PreToolUse 的非零退出只报 "hook failed" 并照常走权限流程，不能保证"hook 坏掉时不静默放行"。
- `npm install` 后 `npm test` 跑全部 vitest 用例（测试注入假 `CommandRunner`，**不调用真实 API / ffmpeg / Chrome**）
- 语义层由你已在使用的 Claude Code 客户端提供，模型、思考、会话续接、凭证都由客户端负责；仓库不设 `model`、不设凭证，`.claude/settings.json` 只放 hooks。在仓库根启动客户端会话（cwd = 仓库根）。

## 准备素材（用户自己动手）

1. 按 `projects/<slug>/script.md` 的顺序**录一整条连续中文解说**，一次录完，不要按拍分文件；放到 `projects/<slug>/inbox/narration.wav`。
2. 按 `material-request.json` 的机位/角度/动作次数/最短时长/分辨率/帧率拍示范片段（1920×1080、30fps 恒定帧率、横屏），放到 `inbox/`。
3. 把**自己的讲义/笔记**原文放到 `inbox/knowledge/`；导入后按条目编号逐字引用，系统不联网查规则、不改写条文。
4. 中文字体由仓库附带的 Noto Sans SC（SIL OFL 1.1）自动复制到 `assets/fonts/`，无需自备。

## CLI（确定性命令集）

```bash
npm run cli -- <command> ...       # 等价于 npx tsx src/cli/main.ts <command> ...
```

| 命令 | 作用 |
| --- | --- |
| `init <slug> [--category ...] [--title ...]` | 写出最小合法的 `projects/<slug>/project.json`；已存在则拒绝覆盖 |
| `gate <stage> <slug>` | 阶段 slash 命令开头的护栏：`requireApproval(slug, previousGate(stage))`（`preview` 的前一关卡是 `materials`） |
| `approve <gate> <slug>` | `idea \| script \| storyboard \| materials \| preview` 五个关卡链式确认；真实 CLI 入口要求 TTY 人工确认，客户端非交互调用不能代签 |
| `materials <slug>` | `requireApproval('storyboard')` + 机械推导 `material-request.json` + 重建视图；**不跑 `ingestInbox`**（此刻 `inbox/` 还没有素材） |
| `ingest <slug>` | 用户把文件丢进 `inbox/` 之后调 `ingestInbox`（规范化、转写、讲义导入、字体）+ 重建视图；缺项精确报"补录/补拍什么" |
| `views <slug>` | 由 `project.json` 重建 `script.md` / `storyboard.md` 只读视图 |
| `validate <slug>` | 跑三个 validator，以 JSON 输出 `Finding[]`，有 findings 时非 0 退出（不做 hook 的阶段过滤） |
| `hook <PreToolUse\|PostToolUse>` | `.claude/settings.json` hooks 自动调用的 stdin → guard → hook JSON 适配，无需手动调用 |
| `compile <slug> [--only <id>...]` | `requireApproval('materials')`；由解说词级时间编译 `start`/`duration`，生成 `index.html`、`compositions/`、`*.motion.json`、`SPEC.md` |
| `preview <slug>` | `npx hyperframes preview --background`，输出 `http://localhost:<port>/#project/<slug>` 并确认 HTTP 200 |
| `catch-up <slug>` | `syncFromStudio` 回流 Studio 手改，并写 `projects/<slug>/.revise-baseline.json` 快照（非事实来源，仅供 `revise` 算差量） |
| `revise <slug>` | 确定性收尾：按 baseline 差量（保守 `only` 含受影响及下游镜头，结构性修改走全量）重编译、刷新 `SPEC.md` 与视图、删陈旧场景文件、删 baseline；缺 baseline 报错提示"先跑 catch-up" |
| `qa <slug>` | 前置 `preview` 关卡；`check --json`（含 `--caption-zone`）+ `snapshot --review`，写 `REVIEW.md` |
| `render <slug>` | 前置 `preview` 关卡；`render --quality delivery --output out.mp4` 后用 ffprobe 校验时长 |

没有 `idea` / `script` / `storyboard` CLI 命令：语义阶段是 `.claude/commands/` 里的 Claude Code slash 命令 `/idea`、`/script`、`/storyboard`、`/materials`、`/revise`，由客户端只改 `project.json` 的语义字段，再调上表的确定性命令收尾。五个人工关卡由 `setApproval` 链与各命令的 `requireApproval` 强制，`qa` / `render` 都要求 `preview` 关卡。

示例（在 Claude Code 会话里；`!` 前缀表示在客户端会话里执行 Bash，`/` 为 slash command）：`approve` 行不带 `!`，必须由人在真实终端（TTY）里输入 `y` 确认，客户端不能代签。

```text
! npm run cli -- init walking                 # 从 init 起，写出最小合法 project.json
/idea walking                                # 客户端访谈澄清，PostToolUse hook 自动把关
npm run cli -- approve idea walking           # TTY 人工确认
/script walking
npm run cli -- approve script walking
/storyboard walking
npm run cli -- approve storyboard walking
/materials walking                          # 先生成素材清单与自然语言拍摄要点
…用户录一整条解说、把文件丢进 inbox/…
! npm run cli -- ingest walking               # 丢素材之后才 ingest
npm run cli -- approve materials walking
! npm run cli -- compile walking
! npm run cli -- preview walking              # 在 Studio 里逐帧预览、手改
npm run cli -- approve preview walking
! npm run cli -- qa walking
! npm run cli -- render walking
```

语义修订：`/revise walking 把最后一拍换成条文编号` 固定走 `gate preview` → `catch-up` → 客户端只改 `project.json` 语义字段 → `npm run cli -- revise walking` 确定性收尾。`preview --context --json --context-fields selection`、Studio 手改、`catch-up` 回流、`check --json`、`snapshot --review` 的既有机制都不变。

`preview` 打开的是 HyperFrames Studio：`http://localhost:<port>/#project/<slug>`。v1 只有 Claude Code 客户端 + 确定性 CLI + Studio，没有本地 web 控制台。

## 设计要点

- `projects/<slug>/project.json` 是唯一事实来源；`script.md` / `storyboard.md` 是 `views` 产出的只读视图，`compositions/*.html` 是编译产物，客户端不得直接写（Studio 的人工改动不经过客户端工具）。
- 解说为时钟：`transcribe` 的词级时间推导 `shots[].start/duration` 与 `timeline`，`targetDuration` 只是软目标。
- 讲义条目逐字比对、素材记录 `provenance`/`license`、音乐音效走免费本地路径（`media-use resolve --local-only`）；一个片子只讲一个点，素材路径一律 `assets/...`。
- 客户端原生配置：`CLAUDE.md` 放不可违反的纪律与命令地图；`.claude/commands/` 放五个阶段/修订工作流；`.claude/agents/clause-check.md`、`tactic-breakdown.md` 放两个查证 subagent；`.claude/skills/basketball-video/SKILL.md` 放领域知识并索引阶段命令；`.claude/settings.json` 只放 hooks，不设 `model`、不设凭证、不改 `permissions`。
- hooks：两条 command hook 均为 `matcher: "Write|Edit|MultiEdit"`、`timeout: 60`、`onFailure: "block"`，事件名由 argv 决定。stdin 是 `{ session_id, tool_name, tool_input: { file_path }, tool_response? }`；`PostToolUse` 写 `project.json` 后跑三个 validator，用 `decision: block` + `hookSpecificOutput.additionalContext` 把 findings 喂回客户端自修；`PreToolUse` 用 `hookSpecificOutput.permissionDecision: "deny"` 拦住直接写 `compositions/*.html`。hook 命令坏掉时不静默放行。
- 配置的 config watcher 可能只监视会话启动时已有 settings 文件的目录：首次加入 `.claude/settings.json` 后，可能需要在 `/hooks` 里打开一次或重启客户端会话才能加载 hooks，这是人工验收步骤。
- 详见 `docs/superpowers/specs/2026-12-15-claude-code-client-integration-design.md`（架构权威）与 `docs/superpowers/specs/2026-12-15-basketball-video-pipeline-design.md`（确定性部分继续有效）；带真实素材/Chrome 的人工验收清单见 `docs/superpowers/plans/2026-12-15-walking-violation-acceptance-checklist.md`。

## 人工验收（客户端侧，需人操作，不自动化）

前置：Claude Code 客户端 v2.1.295+；`.claude/settings.json` 两条 command hook 的 `onFailure: "block"` 是 hook 命令失败按约定 `exit 1` 时仍能 fail-closed 的前提，低于该版本不能验收此行为。以下步骤不能由代码或测试证明，需人在客户端会话里做：

1. 打开 `/hooks` 一次或重启会话加载新配置。
2. 用 `/script <slug>` 故意写超长解说词，确认 validator findings 被喂回并自修。
3. 直接写 `compositions/*.html`，确认被 deny。
