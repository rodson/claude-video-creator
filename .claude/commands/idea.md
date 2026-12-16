---
description: S0 想法：访谈澄清并收敛 idea 字段
argument-hint: <slug>
---

参数：`$ARGUMENTS` = `<slug>`；项目文件 `projects/<slug>/project.json`。

1. 项目未初始化时先跑 `! npm run cli -- init <slug>`（已存在则跳过；`init` 拒绝覆盖）。
2. 开头护栏：`! npm run cli -- gate idea <slug>`。
3. 读 `meta`、`idea.point`、`idea.example`、`idea.clarifications`；必要时向用户访谈提问。
4. 只写 `idea.point`、`idea.example`、`idea.clarifications`（`question`/`answer`）；写 `project.json` 后按 hook 的 findings 自修，必要时 `! npm run cli -- validate <slug>` 排查。
5. 末尾 `! npm run cli -- views <slug>` 重建视图。
6. 提示人工确认：由人在 TTY 里跑 `npm run cli -- approve idea <slug>`，客户端不能代签。
