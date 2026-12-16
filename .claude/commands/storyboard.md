---
description: S2 分镜：把 beats 映射成带类型的 shots
argument-hint: <slug>
---

参数：`$ARGUMENTS` = `<slug>`；项目文件 `projects/<slug>/project.json`。

1. 开头护栏：`! npm run cli -- gate storyboard <slug>`（要求 `approve script` 已人工确认）。
2. 读 `beats[]`、`shots[]` 与 `storyboard.md` 视图；需要跑位拆解时交给 `tactic-breakdown` subagent。
3. 只写 `shots[]` 的 `id`、`type`、`template`、`beatId`、`variables`、`annotations`、`motionIntent`、`mediaRef`、`sourceRefs`；`start`/`duration`/`timeline` 与 `compositions/*.html` 不写，由 `compile` 生成。
4. 按 hook 的 findings 自修，必要时 `! npm run cli -- validate <slug>` 排查。
5. 末尾 `! npm run cli -- views <slug>` 重建视图。
6. 提示人工确认：由人在 TTY 里跑 `npm run cli -- approve storyboard <slug>`，客户端不能代签。
