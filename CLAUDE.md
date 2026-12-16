# 项目纪律（Claude Code 客户端会话）

## 不可违反

- `projects/<slug>/project.json` 唯一事实来源：只改它的语义字段；`script.md`/`storyboard.md` 是 `views` 重建的只读视图，`compositions/*.html` 是编译产物，不可手改。
- 解说为时钟：`shots[].start`/`duration` 与 `timeline` 由词级时间编译，不手写秒数。
- 讲义条目逐字引用，`sourceRefs[].id` 精确指向；不改写条文、不联网查规则，中文术语不得改写。
- 一个片子只讲一个点；素材路径一律 `assets/...` 相对路径。
- 五个确认关卡 `idea | script | storyboard | materials | preview` 只能由人在 TTY 里跑 `approve` 确认，客户端不能代签。写 `project.json` 后的 validator findings 由 `.claude/settings.json` hooks 喂回，按 findings 自修。
- 模型、思考、会话续接、凭证归客户端；领域知识见 `basketball-video` skill，阶段工作流见 `.claude/commands/`。

## 命令地图（cwd = 仓库根）

`init → /idea → approve idea → /script → approve script → /storyboard → approve storyboard → /materials → ingest → approve materials → compile → preview → approve preview → qa/render`

| 阶段 | 客户端 | 确定性命令（`npm run cli -- ...`） |
| --- | --- | --- |
| S0 想法 | `/idea <slug>` | `init <slug>` → `gate idea <slug>` → `views <slug>` → `approve idea <slug>` |
| S1 脚本 | `/script <slug>` | `gate script <slug>` → `views <slug>` → `approve script <slug>` |
| S2 分镜 | `/storyboard <slug>` | `gate storyboard <slug>` → `views <slug>` → `approve storyboard <slug>` |
| S3 素材 | `/materials <slug>` | `gate materials <slug>` → `materials <slug>`；用户丢素材后 `ingest <slug>` → `approve materials <slug>` |
| 语义修订 | `/revise <slug> <指令>` | `gate preview <slug>` → `catch-up <slug>` → `revise <slug>` |
| 编译与交付 | — | `compile <slug>` → `preview <slug>` → `approve preview <slug>` → `qa <slug>` / `render <slug>` |

`validate <slug>` 供排查 findings；`hook PreToolUse|PostToolUse` 由 hooks 自动触发，无需手动调用。
