# claude-video-creator

从一句话想法到 `out.mp4` 的篮球教学视频本机流水线。语义层由 Claude Agent SDK 产出并落在唯一的 `project.json`，纯 TypeScript 编译器把 typed shots 编译成 HyperFrames 项目；HyperFrames Studio 是预览/编辑器，`check --json` 是出片闸门，`catch-up` 把 Studio 手改反解回 manifest。

## 环境

- Node 22.23.4+（本机 24.x 亦可）、ffmpeg/ffprobe 9.0.2、`hyperframes` CLI 钉在 `0.10.45`
- `npm install` 后 `npm test` 跑全部 vitest 用例（测试注入假 runner，**不调用真实 API / ffmpeg / Chrome**）
- 凭证：本机个人使用执行 `ant auth login`，或设置 `ANTHROPIC_API_KEY`。默认模型 `claude-opus-5-5`、自适应思考、流式长输出。

## 准备素材（用户自己动手）

1. 按 `projects/<slug>/script.md` 的顺序**录一整条连续中文解说**，一次录完，不要按拍分文件；放到 `projects/<slug>/inbox/narration.wav`。
2. 按 `material-request.json` 的机位/角度/动作次数/最短时长/分辨率/帧率拍示范片段（1920×1080、30fps 恒定帧率、横屏），放到 `inbox/`。
3. 把**自己的讲义/笔记**原文放到 `inbox/knowledge/`；导入后按条目编号逐字引用，系统不联网查规则、不改写条文。
4. 中文字体由仓库附带的 Noto Sans SC（SIL OFL 1.1）自动复制到 `assets/fonts/`，无需自备。

## CLI

```bash
npx tsx src/cli/main.ts <command> <slug> [args...]
```

| 命令 | 作用 |
| --- | --- |
| `idea` / `script` / `storyboard` / `materials` | Agent SDK 分阶段产出语义层；每阶段后重建 `script.md` / `storyboard.md` 只读视图 |
| `approve <gate> <slug>` | 依次确认 `idea → script → storyboard → materials → preview` 五个关卡 |
| `compile` | 由解说词级时间编译 `start`/`duration`，生成 `index.html`、`compositions/`、`*.motion.json`、`SPEC.md` |
| `preview` | `npx hyperframes preview --background`，输出 `http://localhost:<port>/#project/<slug>` 并确认 HTTP 200 |
| `revise <slug> "<自然语言指令>"` | 先 `catch-up`，再改 `project.json`，只重编译受影响场景 |
| `catch-up` | 把 Studio 手改值反解回 `shots`/`timeline`，锁定元素 ID 记入 `manualOverrides[]` |
| `qa` | `check --json`（含 `--caption-zone`）+ `snapshot --review`，写 `REVIEW.md` |
| `render` | 前置 `preview` 关卡；`render --quality delivery --output out.mp4` 后用 ffprobe 校验时长 |

示例：

```bash
npx tsx src/cli/main.ts idea walking
npx tsx src/cli/main.ts approve idea walking
npx tsx src/cli/main.ts script walking
npx tsx src/cli/main.ts approve script walking
npx tsx src/cli/main.ts storyboard walking
npx tsx src/cli/main.ts approve storyboard walking
npx tsx src/cli/main.ts materials walking      # 写 material-request.json 并接入 inbox/
npx tsx src/cli/main.ts approve materials walking
npx tsx src/cli/main.ts compile walking
npx tsx src/cli/main.ts preview walking        # 在 Studio 里逐帧预览、手改
npx tsx src/cli/main.ts approve preview walking
npx tsx src/cli/main.ts qa walking
npx tsx src/cli/main.ts render walking
```

`preview` 打开的是 HyperFrames Studio：`http://localhost:<port>/#project/<slug>`。v1 只有 CLI + Studio，没有本地 web 控制台。

## 设计要点

- `projects/<slug>/project.json` 是唯一事实来源；`compositions/*.html` 是 build artifact，agent 不得直接写（Studio 人工改动例外）。
- 解说为时钟：`transcribe` 的词级时间推导 `shots[].start/duration` 与 `timeline`，`targetDuration` 只是软目标。
- 讲义条目逐字比对、素材记录 `provenance`/`license`、音乐音效走免费本地路径（`media-use resolve --local-only`）。
- 详见 `docs/superpowers/specs/2026-12-15-basketball-video-pipeline-design.md`；带真实素材/Chrome 的人工验收清单见 `docs/superpowers/plans/2026-12-15-walking-violation-acceptance-checklist.md`。
