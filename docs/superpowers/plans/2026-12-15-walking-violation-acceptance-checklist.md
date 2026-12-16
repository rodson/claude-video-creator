# 走步规则讲解 · 人工验收清单（真实素材 + 真实 Chrome）

自动化测试 `npx vitest run tests/e2e/vertical-slice.test.ts` 使用 fixture 与假 `CommandRunner`，覆盖 §7 六条验收的结构性行为。以下为**真实素材与真实 Chrome** 的人工验收步骤，不新增代码。

前置：语义层由 Claude Code 客户端提供（模型、思考、会话续接、凭证归客户端，仓库不配置）；客户端需 **v2.1.295+**（本机 `@anthropic-ai/claude-code 2.1.303`），`.claude/settings.json` 两条 command hook 的 `onFailure: "block"` 是 hook 命令失败按约定 `exit 1` 时仍 fail-closed 的前提，低于该版本不能验收此行为；在客户端里打开 `/hooks` 一次或重启会话加载 `.claude/settings.json` 配置；ffmpeg/ffprobe 9.0.2、`npx hyperframes preview --background` 可用、Chrome 可启动。

顺序：先 `npm run cli -- init walking-violation`，阶段语义工作由 `/idea`、`/script`、`/storyboard`、`/materials` 发起；`materials` 只生成素材清单，用户把文件丢进 `inbox/` 之后才 `npm run cli -- ingest walking-violation`。

## A. 一条 45–60s 走步规则讲解（垂直切片）

1. [ ] 自己录一整条连续中文解说（按 `script.md` 顺序一次录完），讲义原文放 `projects/walking-violation/inbox/knowledge/`；示范片段按 `material-request.json` 的机位/角度/次数/时长/分辨率/帧率拍摄并放 `inbox/`。
2. [ ] 五个 `approve` 关卡按顺序由人在 TTY 里确认（客户端不能代签）；每一步确认 `script.md`/`storyboard.md` 只有顺序与文字、没有秒数。
3. [ ] `ingest` 后所有 `required` 变 `validated`（`materials` 只生成清单）；故意缺一条素材时报告能说清"补录/补拍/重命名什么"；讲义条目导入后规则说法逐字比对通过。
4. [ ] `transcript` 词级时间解出的镜头不重叠、覆盖全片、无 >3s 静默拉伸；重录一句后画面跟着走而不是错位。
5. [ ] `preview` 打开 Studio `http://localhost:<port>/#project/walking-violation`，逐帧看 `snapshot --review` 的帧与 `REVIEW.md`：中文字体正常、无黑帧/静音/小字、`check --json`（含 `--caption-zone`）无 error。
6. [ ] （§7 验收第 5 条）在 Studio 里手改一处文案与一处时间线 → 用 `/revise walking-violation <自然语言指令>` 发起一次语义修改（固定顺序：`gate preview` → `catch-up` → 客户端只改 `project.json` 语义字段 → `npm run cli -- revise walking-violation` 确定性收尾）→ 手改未被覆盖，变量级修订只重编译受影响及下游场景。
7. [ ] 用户确认预览后 `render`；`ffprobe` 时长 === 根 `data-duration`，解码帧抽检与预览一致，文件非空。

## B. 模板库复用验证（不新增代码）

8. [ ] 用同一套 CLI 做一条**投篮技术讲解**（`shooting` 类）：复用 `demo` 的圈注/慢放/抽帧定格与 `caption`，确认 `annotations`/`mediaRef` 变量化生效、投篮力学要点只讲一个点。
9. [ ] 用同一套 CLI 做一条**比赛战术讲解**（`tactic` 类）：复用 `board` 的真实比例半场 SVG、5 球员点与逐拍 GSAP `fromTo`，确认 `playerNumbers`/队色是变量、跑位线按拍揭示。
10. [ ] 两条都不需要改 manifest 结构或渲染层；若发现必须改架构，记为 v1 范围外问题。

## C. 明确延后（本次不验收）

`shot3d`（Three.js / `hf-seek`）、四分类完整知识语料库、`render --batch` 批量变体、薄控制台与多用户、竖屏适配、自动素材分析。
