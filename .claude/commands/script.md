---
description: S1 脚本：产出 beats[] 并重建 script.md
argument-hint: <slug>
---

参数：`$ARGUMENTS` = `<slug>`；项目文件 `projects/<slug>/project.json`。

1. 开头护栏：`! npm run cli -- gate script <slug>`（要求 `approve idea` 已人工确认）。
2. 读 `meta`、`idea`、`beats` 与 `script.md` 视图。
3. 只写 `beats[]` 的 `id`、`narration`、`onScreenText`、`sourceRefs`、`shapeOfInformation`；需要核对条目编号时交给 `clause-check` subagent。
4. 按 hook 的 findings 自修，必要时 `! npm run cli -- validate <slug>` 排查。
5. 末尾 `! npm run cli -- views <slug>` 重建视图。
6. 提示人工确认：由人在 TTY 里跑 `npm run cli -- approve script <slug>`，客户端不能代签。
