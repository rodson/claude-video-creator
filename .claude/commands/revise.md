---
description: 自然语言语义修订：catch-up → 改语义字段 → 确定性 revise 收尾
argument-hint: <slug> <自然语言指令>
---

参数：`$ARGUMENTS`，第一段为 `<slug>`，其余为修订指令；项目文件 `projects/<slug>/project.json`。

1. 开头护栏：`! npm run cli -- gate preview <slug>`。
2. `! npm run cli -- catch-up <slug>`：先回流 Studio 手改并写入 baseline；顺序固定，不可跳过。
3. 读 `idea`、`beats`、`shots`；按指令只改语义字段，保持 `shots[].id` 稳定，不覆盖 `manualOverrides` 锁定值，不动编译字段与视图文件。
4. 按 hook 的 findings 自修，必要时 `! npm run cli -- validate <slug>` 排查。
5. 末尾 `! npm run cli -- revise <slug>` 做确定性收尾（差量重编译、刷新 `SPEC.md` 与视图、删除陈旧场景文件）。
6. 本命令不新增确认关卡；`gate preview` 已要求 `materials` 及前置关卡由人工确认过；`qa`/`render` 仍需 `approve preview`。
