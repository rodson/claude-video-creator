# 篮球教学视频 Agent 流水线 · 设计文档

日期：2026-12-15
状态：待人工审批

**架构修正见 [2026-12-15-claude-code-client-integration-design.md](2026-12-15-claude-code-client-integration-design.md)**（同日）：语义层改由 Claude Code 客户端承担，仓库只留确定性 CLI 工序与客户端原生配置。本文的确定性部分继续有效；§3 模型/凭证、§5.1 技术分工、§5.6 hooks 实现方式、§5.8.3 交互表面、§6 的 Agent SDK 条目已就地下方标注"已被取代"，§4 方案 A 与 §7 验收标准保持原样。下文"已被架构修正取代"/"已被取代"标注中的"（§x.y）"节号均指架构修正文档 `2026-12-15-claude-code-client-integration-design.md` 的章节，不是本文的章节。

## 1. 意图与为什么

用户是 Web 全栈开发 + 篮球视频创作者，内容类型是**投篮技术讲解、篮球技术教学、比赛战术讲解、篮球规则讲解**。这四类都是「讲解型」影片：观众看完要懂一个东西，主力画面是少量实拍示范 + 按讲解节奏逐步长出来的示意图与标注，而不是从大量素材里挑镜头卡点。

用户要的是一条从模糊想法到成片的流程：agent 帮助完善想法 → 定脚本 → 出分镜表 → 列出需要本人提供的素材 → 上传素材后自动剪辑合成视频；**成片必须能预览、能修改**。选中的路径是「本机编排 + HyperFrames 桌面应用当预览/编辑器」，即先用现成的可编辑时间线跑通闭环，而不是从第一天自建 Web 编辑器。

成功标准：一条片子从一句话想法走到 `out.mp4`，中途能在 Studio 里逐帧预览和手改，手改不会被下一轮 agent 生成冲掉；语义层（脚本/分镜）修改用自然语言发起，帧级修改在 Studio 里做；每次出片前有确定性校验把关。

## 2. 目标 / 非目标 / 反目标

**目标**

- 单一事实来源：一份 `project.json`（想法 + 脚本 + 分镜 + 素材状态 + 时间线）。agent 只改它，编译器只吃它。
- 四类内容共用一条流水线，差异只落在镜头模板库与知识校验上。
- 素材清单由分镜的 `mediaRef` 机械推导，精确到"需要什么机位/角度/时长/分辨率"，不是一段自由文本。
- 预览即编辑：`preview` 打开 Studio，人工改动可回流到 manifest，可回退。
- 渲染前 `check --json` 全绿；成片用 `ffprobe` 校验时长。

**非目标（v1 不做）**

- 自建 Web 编辑器、多用户、账号体系、云渲染、任务队列。
- 自动分析实拍素材做镜头检测/动作识别（后续可作为可选 CV 步骤）。
- 竖屏/多平台适配：v1 固定 1920×1080、30fps、中文解说。
- 自动发布到平台；HeyGen 等付费生成服务。
- Remotion 作为第二套渲染后端（见 §4 的取舍）。

**反目标（技术上成功但算失败）**

- agent 直接写 HTML/TSX 当作产出物：不可复现、不可校验、改一个字要重跑模型。
- 出现两套事实来源，或下一轮生成覆盖 Studio 里的人工改动。
- 规则讲解里编造条款、数据/出处不可追溯。
- 成片出现读不清的小字、静音长片、黑色空帧、主体只占画面一小块。
- 为了"把四个框架都用上"而维护两套时间线语义和两套模板库。

## 3. 约束

- 环境：空仓库（仅 `.git`）；Node 22.23.4、ffmpeg 9.0.2、hyperframes CLI 0.10.45。Node 22+ 与 FFmpeg 是硬依赖，CLI 版本在 `package.json` 里钉住。
- 语言：TypeScript/Node（本项目决定，依据用户给出的 JS 系技术栈与 Web 全栈背景）。
- 模型与凭证：默认 `claude-opus-5-5`，自适应思考，长输出用流式；本机个人使用可用 `ant auth login`（或 `ANTHROPIC_API_KEY`）。若日后把这套东西对外提供，按 Agent SDK 条款改用 API key 认证，不使用 claude.ai 登录/额度。
  - **已被架构修正取代（§5.7）**：模型、思考、会话续接、凭证都由 Claude Code 客户端负责，仓库不设 `model`、不设凭证、不做 SDK 认证；`.claude/settings.json` 只放 hooks。
- 中文排版：HyperFrames 自带字体基本只有拉丁字形，中文字体必须放 `assets/fonts/` 并用 `@font-face` 声明，否则 lint 报 `font_family_without_font_face`。
- HyperFrames 渲染契约：合成里禁止 `Date.now()`、未播种的 `Math.random()`、网络请求、定时器、无限 repeat；所有可见状态必须是时间轴时间的函数。
- 素材路径一律 `assets/...` 相对路径（子合成里也一样），渲染期不联网。
- 渲染时机：只有在 Studio 预览经用户确认后才做交付渲染；`check` 通过本身不构成渲染理由。
- 解说来源与时钟（**用户已定**）：由用户录**一整条连续中文解说**，用 `npx hyperframes transcribe` 得到词级时间戳，**解说为时钟**——画面逐拍揭示、字幕、镜头 `start`/`duration` 都由解说词时间推导，而不是先定秒数再让录音迁就。`targetDuration` 只是软目标，不是硬约束；不需要按拍分文件录音，也不做强制切分/补静音对齐。`npx hyperframes tts` 只作草稿占位，不作为最终音轨，避免中文术语发音错误。

## 4. 方案（已选 A）

| 方案 | 内容 | 取舍 | 结论 |
| --- | --- | --- | --- |
| **A. 本机编排 + HyperFrames Studio 预览/编辑** | Agent SDK 在本机产出 `project.json`，TS 编译器生成 HyperFrames 项目，`preview` 打开 Studio 作为预览与编辑器，`check`/`snapshot`/`render` 出片 | 几乎不用自建编辑器：`timeline` CLI、`history`/`catch-up`、`check --json`、`render --batch`、约 450 个 registry block、`media-use` 的本地转写/TTS/音效/节拍都是现成可编排接口；代价是预览与帧级修改在 HyperFrames 桌面应用里，素材上传与多项目管理需要另写薄控制台 | **用户选定** |
| B. 自建 Web 应用 + Remotion Player | Next.js 嵌 `<Player>`，`inputProps` 即 manifest，自建表单/时间线/上传/任务队列，`renderMedia` 出片 | 预览与修改完全长在自己的产品里，React 参数化最顺；但要自己实现编辑器、素材管理与 HyperFrames 已提供的布局/对比度/静态画面/音频检查，工作量为 A 的数倍 | 未选；若日后要做给别人用的产品，agent 层与 manifest 可原样复用，只换渲染适配层 |
| C. 四个框架全用 / agent 直接写视频代码 | agent 每次生成 HTML/TSX，Remotion 与 HyperFrames 双后端 | 两套模板库、两套时间线语义、两套 QA；生成物不可复现不可校验，预览与修改耦合在最贵的一环 | 剔除 |

**A 的关键理由**：用户明确要"预览、支持修改"，HyperFrames 的 Studio 是现成的可编辑时间线，且 `history`/`catch-up` 提供了人工改动回流机制，正好支撑"agent 生成 + 人工修改"的闭环；先把一条片子跑通，比先造编辑器更接近用户目标。

## 5. 架构与实现细节

### 5.1 技术分工

| 组件 | 职责 |
| --- | --- |
| `@anthropic-ai/claude-agent-sdk`（本机 `query()`） | 编排与语义：访谈澄清、脚本、分镜、素材清单措辞、按反馈修订 JSON。用内置 Read/Write/Edit/Bash、hooks、subagents、项目 `.claude/skills/` 领域知识 |
| HyperFrames | **唯一渲染后端**：`index.html` + `compositions/` 时间线、Studio 预览/编辑、`check --json`、`snapshot --review`、`render` |
| Three.js | 仅 `shot3d` 类型镜头：出手角度、抛物线、旋转等空间问题；通过 `hf-seek` 协议驱动 |
| ffmpeg / ffprobe | 素材规范化（恒定帧率 H.264 代理）、慢放/定格帧抽取、音轨规范化、成片时长与空文件校验 |
| Remotion | v1 不用；保留为未来的渲染适配器，契约不变 |

> **已被架构修正取代（§5.1）**：上表首行的 `@anthropic-ai/claude-agent-sdk`（本机 `query()`）编排已删除；访谈澄清、脚本、分镜、素材清单措辞与按反馈修订由 Claude Code 客户端会话里的 `CLAUDE.md`、`.claude/commands/`、`.claude/agents/`、`.claude/skills/` 与 `.claude/settings.json` hooks 承担，模型/凭证/会话归客户端。HyperFrames、Three.js、ffmpeg、Remotion 四行的确定性契约不变。

### 5.2 仓库布局

```
claude-video-creator/
  package.json                     # TypeScript, Node 22+, 钉住 hyperframes CLI
  src/
    agent/                         # query() 封装、system prompt、hooks、领域 skills
    stages/                        # idea / script / storyboard / materials / compile / qa / render
    schema/                        # project.json、shots 联合类型、素材元数据的 schema
    templates/                     # HyperFrames 合成模板（见 5.5）
    validators/                    # 节奏、字数、安全区、出处、素材状态
    cli/                           # 本机命令入口（名称留给 builder）
  knowledge/                       # 规则条文、战术术语、投篮要点，供引用校验
  projects/<slug>/                 # 每条视频一个工作目录
    project.json                   # 唯一事实来源
    SPEC.md                        # 数值化的导演简报（HyperFrames spec 模板）
    script.md / storyboard.md      # 由 project.json 生成的人类可读视图，非事实来源
    material-request.json          # 由 shots.mediaRef 机械推导
    inbox/                         # 用户丢进来的原始素材
    assets/                        # 规范化后的素材（含 fonts/）
    index.html, compositions/, *.motion.json, .hyperframes/
    renders/out.mp4
    REVIEW.md
  docs/superpowers/specs/2026-12-15-basketball-video-pipeline-design.md
```

> **已被架构修正取代（§5.2）**：上面布局里的 `src/agent/`（`query()` 封装、system prompt、hooks、领域 skills）已删除；语义层改由 Claude Code 客户端会话 + `.claude/commands/`、`.claude/agents/`、`.claude/skills/`、`.claude/settings.json` 承担，`src/cli/` 新增 `guards.ts`、`hook.ts`、`revise.ts`、`init.ts` 等确定性入口。`src/stages/`、`src/schema/`、`src/templates/`、`src/validators/` 与 `projects/<slug>/` 的确定性契约不变。

### 5.3 `project.json` 契约

顶层字段（具体 schema 由 builder 定义，语义固定）：

- `version`, `slug`, `meta`：`title`, `category`（`shooting|skill|tactic|rule`）, `audience`, `language: zh-CN`, `width/height/fps`（1920×1080/30）, `targetDuration`（软目标）
- `idea`：一句话要讲懂的"一个点" + 澄清问答记录（观众起点、错误认知、要用的具体例子）
- `beats[]`：`id`, `narration`（**权威文本**）, `onScreenText`, `sourceRefs[]`, `shapeOfInformation`（前后对比 / 逐步图示 / 顺序步骤 / 误区推翻 …）；beat 只有顺序与文字，没有写死的秒数
- `narration`：`audioRef`（一整条录音）, `transcript`（词级时间戳）, `duration`, `sha256`；由 `transcribe` 产出，是时间线的输入
- `shots[]`：**带类型的联合类型**，每种有自己的变量 schema：
  `demo` | `board` | `rule` | `shot3d` | `title` | `caption`；共通字段 `id`, `start`, `duration`, `template`, `variables`, `mediaRef`, `annotations`, `motionIntent`, `audio`, `sourceRefs`。**`start`/`duration` 是编译产物**：由对应 beat 的解说词时间 + 模板所需的最小可读时长推导，不由用户或 agent 手写
- `assets[]`：`id`, `kind`, `path`, `sha256`, `ffprobe`（时长/分辨率/fps/音轨）, `provenance`/`license`, `status: required|provided|validated|optional`
- `sourceRefs[]`：指向 `knowledge/` 的具体条目；规则类镜头必须非空且逐字匹配（见 §5.7）
- `timeline`：由 `narration.transcript` + `shots` 编译出的绝对秒数（不手写）
- `manualOverrides[]`：Studio 里被人工改过的元素 ID，compile 必须跳过；真实值仍写回 `shots`/`timeline`（见 §5.8）
- `approvals`：`idea | script | storyboard | materials | preview` 的人工确认状态

`script.md` / `storyboard.md` / `material-request.json` 都是从这份 JSON 渲染出的**视图**，任何时候可重新生成，不单独编辑。

### 5.4 阶段与关卡

| 阶段 | agent 做什么 | 确定性校验 / 人工关卡 |
| --- | --- | --- |
| S0 想法 | 访谈澄清，收敛到"一个点"、一个具体例子、观众起点 | 用户确认 `idea`；规则类必须指定所用的讲义条目（见 §5.7） |
| S1 脚本 | 产出 `beats[]`，含解说词文本、屏显文字、出处 | 一个片子只讲一个点；每拍约 19 个解说词；规则类每条说法逐字引自 `knowledge/`，不得改写；用户确认 `script.md`（此时只有顺序与文字，没有秒数） |
| S2 分镜 | 把 beats 映射成带类型的 shots，选模板与变量，**声明逐拍揭示关系** | 主体 ≥ 画面 40%、关键文字在 80% 标题安全区 / 内容在 90% 动作安全区、每镜头一个主体动作、变量过模板 schema、每拍的文字满足 0.5s + 0.3s/字的**最小可读时长**（作为约束记在 shot 上，待解说时钟落实）；用户确认 `storyboard.md`（顺序 + 镜头类型，不含绝对秒数） |
| S3 素材清单 | 用自然语言写清拍摄要点 | 从 `mediaRef` 机械推导 `material-request.json`：**一整条中文解说录音**（按 `script.md` 顺序念，一次录完）、实拍示范的机位/角度/动作次数/最短时长/分辨率/帧率/是否需收音、以及规则类所需的讲义条目；用户把文件丢进 `inbox/`；ffprobe 校验并规范化到 `assets/`（sha256 记录），解说音频跑 `transcribe` 得词级时间戳；缺项精确报出"补拍/补录什么"，所有 `required` 变 `validated` 才能进下一阶段 |
| S4 编译 | **无 LLM**：纯 TS 编译器 | 先用 `narration.transcript` 把每个 beat 的解说词时间解出来，结合 shot 的最小可读时长算出 `start`/`duration`（不重叠、覆盖全片、无 >3s 静默拉伸），写回 `project.json`；再由 `templates + variables → HyperFrames 项目`：`index.html` 声明 `data-composition-variables`，每个场景一个 host，`compositions/*.html` 内容放 `<template>`，timed element 都有 `class="clip"`/`data-start`/`data-duration`/稳定 id，结尾注册 `window.__timelines[id]`，一整条 `<audio>` 有 id，中文 `@font-face`；同时生成 `*.motion.json`（`appearsBy`/`before`/`staysInFrame`/`keepsMoving`，由 `motionIntent` 推导）与数值化 `SPEC.md`。产物是 build artifact，可重复生成、可 diff |
| S5 预览 | — | `npx hyperframes preview --background` → `http://localhost:<port>/#project/<slug>`（确认 HTTP 200）；Studio 可播放、改文案/变量/时间线；`preview --context --json --context-fields selection` 让 agent 定位"改这个"的指令 |
| S6 QA | 读 JSON 定位问题、修 HTML/JSON | `npx hyperframes check --json`（lint/runtime/layout/motion/contrast/craft/audio）修到无 error、逐条权衡 warning；`snapshot --review` 看帧并写 `REVIEW.md`；>15s 的片子必须有音乐/音效；`check --caption-zone` 守字幕带 |
| S7 渲染 | — | 用户确认预览后：`render --quality draft` 迭代、`--quality delivery --output out.mp4` 交付；`ffprobe` 时长与根 `data-duration` 一致、文件非空、解码帧抽检；批量变体用 `render --batch rows.json` |

### 5.5 模板库（差异主要落在这里）

先 `npx hyperframes catalog --query "<英文描述>" --json` 再 `add <name> --json`，能复用 registry 的 block/component 就不手写；每个模板把可换的文案/颜色/媒体声明为变量，并带一份默认 `*.motion.json` 断言。

- `demo`：实拍片段 `<video muted playsinline>` + `data-media-start` / `data-playback-rate`（慢放）、ffmpeg 抽帧做定格 `<img>`、SVG 圈注/箭头/引线随 GSAP `fromTo` 逐拍出现、字幕组。
- `board`：真实比例半场 SVG，5 个球员点 + 球，跑位/传球线逐拍揭示；球员编号与队色为变量，整张战术是数据而非手绘。
- `rule`：球场标线 + 违例动画（走步、二次运球等），屏上给出 `sourceRefs` 对应的条文出处；条文文字只能来自 `knowledge/`。
- `shot3d`：Three.js 用 `hf-seek` 监听 `e.detail.time`，`render(t)` 为纯函数；物理/轨迹先模拟成数组再查表，随机用播种 PRNG，重资源用 `window.__hf.buildReady` 注册 promise；只在确实需要空间感时使用。
- `title` / `caption`：所有字幕组挂在唯一的 `data-track-kind="captions"` host 上，字体走 `assets/fonts/` 的 `@font-face`；字幕与逐拍揭示的时间点来自 `narration.transcript`，不另设一套计时。

`demo` 的圈注坐标、慢放入出点由 `annotations` / `mediaRef` 变量生成；因此不引入"agent 手写 HTML"这一层。

### 5.6 三层修改与回流（本设计最关键的一回路）

1. **叙事层**（改脚本、换讲解顺序）与**镜头层**（换入出点、换标注、换模板）：CLI 用自然语言发起修订 → agent 只改 `project.json` → **只重编译受影响的场景文件**，不重建整个项目。
2. **帧级**（拖拽时间线、调文案与颜色）：Studio 里手工改；也可用 `timeline move|trim|split|set|duplicate|delete <ref> … --plan --json` 预览后执行，`timeline apply plan.json` 批量、`timeline undo receipt.json` 回退。
3. **回流政策**：agent 每次改动前先 `npx hyperframes catch-up [dir]` 与 `history --since mine --who <agent>`；把人工改过的**实际值**写回 `shots`/`timeline`、把对应元素 ID 写入 `manualOverrides[]`，compile 跳过这些 ID（细化的优先级与 ID 稳定性见 §5.8）；agent 若必须改被锁定元素，需要显式 `--override` 并先输出 diff。写操作前后用 `history begin --who <agent> --label "..."` / `history end` 包住，出错用 `history undo --who <agent>` 回退，绝不手工改回去。`project.json` 自身由 git 做版本与回退。

agent 的 hooks：`PostToolUse` 在每次写 `project.json` 后跑 validators，不通过就把具体错误作为反馈塞回 agent 让它自己修，而不是让人来看一堆 JSON；`PreToolUse` 拦住直接写 `compositions/*.html` 的尝试（编译产物只能由 compile 生成，Studio 的人工改动例外）。

> **hooks 实现方式已被架构修正取代（§3/§5.4）**：不再是 SDK `hooks` 选项，而是 `.claude/settings.json` 的两条 command hook（`matcher: "Write|Edit|MultiEdit"`、`timeout: 60`、`onFailure: "block"`）→ `npm run cli -- hook PreToolUse|PostToolUse` 的 stdin/stdout 适配 → `src/cli/guards.ts` 纯函数；`PostToolUse` 用 `decision: block` + `hookSpecificOutput.additionalContext` 把 findings 喂回客户端自修，`PreToolUse` 用 `hookSpecificOutput.permissionDecision: "deny"` 拦阻。Studio 的人工改动不经过客户端工具，因此 SDK 时代的 `actor: 'studio'` 例外字段已删除；"编译产物只有 compile 可写"这条规则不变。

### 5.7 领域知识

`.claude/skills/` 放投篮力学要点、技术教学拆解、战术术语与跑位记号；`knowledge/` 是可引用的结构化条目。**语料来源（用户已定）**：只来自用户自己的讲义/笔记——用户把文件放进 `inbox/knowledge/`，系统做一次条目化导入（编号、原文、出处标签），不联网查规则、不自行补充或改写条文，不引入 FIBA/NBA 官方文本作为隐含权威。规则类视频的每条说法必须能指到条目，agent 不靠记忆编条款。subagents 可用于"讲义条目查证"与"战术拆解"这类独立子任务。

**引用形式（本设计的决定）**：`rule` 镜头屏上显示的是讲义条目编号/出处 ID，条文文字必须逐字取自 `knowledge/` 对应条目，validator 做文本比对而不是只检查"非空"；agent 不得改写条文措辞。准确性由用户提供的讲义负责，不归模型侧。

### 5.8 已确定的实现决定（builder 视角复核后补充）

以下四项不再留给 builder 猜：

1. **Studio 回流的实际值也进 `project.json`**。`catch-up` 后从 `timeline --json` 与 HTML diff 反解被人工改过的 `data-start`/`data-duration`/文案/颜色，写回对应 `shots`/`timeline` 字段；`manualOverrides[]` 只记录"被锁定元素 ID + 锁定原因"，不是真实值的存放处。这样才能从 git-clean checkout 重新生成而保住人工改动，兑现"单一事实来源"。
2. **优先级与 ID 稳定性**：compile 是外科式补丁（只重写受影响场景文件），不是全量重建；镜头 `id` 稳定不变，叙事重排只改 `start`/`duration`，因此含锁定元素的文件可以被移动/延长而不丢锁定值。若某个文件里同时存在锁定元素和 agent 要改的元素，compile 只补该元素的属性、跳过锁定 ID；agent 若坚持改锁定值，必须 `--override` 并先输出 diff。验收第 4 条按此实现。
3. **交互表面（由选定方案 A 直接得出）**：v1 = CLI 命令 + HyperFrames Studio，**不建本地 web 控制台、不做上传端点**。素材靠 `inbox/` 目录；五个确认关卡与自然语言修订发生在一个可续接的流式会话式 CLI 中（Agent SDK sessions），`approvals` 落盘到 `project.json`。多项目管理只是 `projects/<slug>` 的目录列出与切换。薄控制台属于未来做产品时的事，列为非目标。
   - **已被架构修正取代（§5.3/§5.5/§5.6）**：交互表面是 Claude Code 客户端会话（`/idea`、`/script`、`/storyboard`、`/materials`、`/revise` 与自然语言）+ `npm run cli -- <command>` 确定性命令集 + HyperFrames Studio；没有 SDK 自建会话，也没有 `idea`/`script`/`storyboard` CLI 命令。五个关卡仍需人在 TTY 里 `approve` 确认（`setApproval` 链 + 各命令 `requireApproval` 强制），`approvals` 仍落盘到 `project.json`；语义修订经 `/revise` 发起，由 `catch-up` baseline 差量 + `revise` 确定性收尾。不建 web 控制台、不做上传端点、素材靠 `inbox/` 不变。
4. **音乐与音效来源**：v1 走免费本地路径——`npx hyperframes media-use resolve --local-only`、21 个离线自带音效、本地 MusicGen，`npx hyperframes tts` 仅作草稿占位；不用 HeyGen 付费项。`assets[]` 增加 `provenance`/`license` 字段记录来源；用户也可自备有授权的曲目作为 `optional` 素材替换。素材清单因此会额外列出音乐/音效的**可选项**，而不是要求用户必须提供。

### 5.9 v1 范围与延后项（用户已定）

**首版只跑通垂直切片**：一条 45–60s 的走步规则讲解，覆盖端到端闭环与 `rule` / `board` / `demo` / `caption` / `title` 模板，再用一条投篮技术讲解与一条战术讲解验证模板复用。定义完成 = §7 验收全过。

**明确延后**：`shot3d`（Three.js / `hf-seek` 确定性模拟）、四分类完整知识语料库、`render --batch` 批量变体、薄控制台与多用户、竖屏适配、自动素材分析。这些是同一契约上的扩展点，不需要改 agent 层或 manifest 结构；`shot3d` 在模板库里留好接口即可。

> **已被架构修正取代（§5.2/§5.3）**：仓库已无 `src/agent/`，"不需要改 agent 层"不再成立；语义层由 Claude Code 客户端会话承担，延后项仍是同一确定性契约（`src/stages/`、`src/schema/`、`src/templates/`、`src/validators/` 与 manifest 结构）上的扩展点。

## 6. 留给 builder 的决定

包管理器与 CLI 名称；schema 库（zod 或其他）；Agent SDK `query()` 的具体 option 名与 hook 事件形状（以官方 TypeScript API 为准，不凭记忆猜）；`transcribe` 的后端（Parakeet / whisper）与从词级时间戳推 `start`/`duration` 的具体算法；讲义条目化导入的切分规则；模板的配色/字号等视觉数值（写进 `SPEC.md`）；素材文件命名与代理编码参数；日志与错误码；字幕切分算法；registry block 的具体选用；反编译器对 HTML diff 的具体实现。

> **Agent SDK 条目已被架构修正取代**：`query()` option 名与 SDK hook 事件形状不再由 builder 决定，仓库里没有自建 agent 运行时；客户端 hook 契约固定为 `.claude/settings.json` 的 `hooks.<PreToolUse|PostToolUse>` 数组 + command hook stdin JSON（`tool_input.file_path`）/ stdout hook JSON，见架构修正文档 §3/§5.4。其余留给 builder 的决定不变。

## 7. 验证方式（第一片垂直切片）

用一条 45–60s 的**「走步规则讲解」**跑通全链路（覆盖 `rule` + `board` + 少量 `demo` + `caption` + 自己录的一整条解说 + 音效/音乐）。验收：

1. 一句话想法 → 澄清 → 脚本 → 分镜 → 素材清单，每一步人工确认关卡生效；清单明确要求"一整条连续解说录音"与所用讲义条目。
2. 按清单补素材后所有 `required` 变 `validated`；缺素材时报告能说清"补拍/补录什么"；讲义条目导入 `knowledge/` 后，规则类说法逐字比对通过。
3. `transcript` 的词级时间能解出全部 beat 的镜头时间：不重叠、覆盖全片、无 >3s 静默拉伸、文字满足最小可读时长；改一句解说词重录后，时间线跟着变而不是画面错位。
4. `check --json` 无 error，`snapshot --review` 的帧可读，中文字体正常，无静音/黑帧/小字。
5. Studio 里手改一处文案与一处时间线 → `catch-up` 回流 → 用自然语言发起一次语义修改 → 手改未被覆盖，只重编译受影响场景。
6. 交付渲染后 `ffprobe` 时长与根 `data-duration` 一致，解码帧与预览一致。

之后再用一条投篮技术讲解和一条战术讲解验证模板库复用，而不是先扩功能。
