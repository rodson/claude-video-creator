---
description: S3 素材清单：推导清单、写拍摄要点、接入 inbox 素材
argument-hint: <slug>
---

参数：`$ARGUMENTS` = `<slug>`；项目文件 `projects/<slug>/project.json`。

1. 开头护栏：`! npm run cli -- gate materials <slug>`（要求 `approve storyboard` 已人工确认）。
2. 读 `shots[].mediaRef`、`shots[].annotations` 与 `script.md` 视图。
3. `! npm run cli -- materials <slug>` 由 CLI 机械推导 `material-request.json` 并重建视图；不要手写该清单文件。
4. 按 `material-request.json` 的 `items` 用自然语言向用户写清拍摄/录制要点和要放进 `inbox/` 的文件，不写清单字段。
5. 用户把文件丢进 `inbox/` 后跑 `! npm run cli -- ingest <slug>`（自动重建视图）；缺项按 `IngestError` 精确提示补录/补拍。
6. 提示人工确认：由人在 TTY 里跑 `npm run cli -- approve materials <slug>`，客户端不能代签。
