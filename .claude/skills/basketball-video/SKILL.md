---
name: basketball-video
description: 篮球教学视频语义层领域知识：投篮力学要点、技术教学拆解、战术术语与跑位记号、讲义引用纪律。用于 idea/script/storyboard 阶段。
---

# 篮球教学视频领域知识

阶段工作流见 `.claude/commands/`。

## 适用内容

投篮技术讲解、篮球技术教学、比赛战术讲解、篮球规则讲解。四类都是「讲解型」影片：少量实拍示范 + 按讲解节奏逐步长出来的示意图与标注，不是从大量素材里挑镜头卡点。

## 投篮力学要点（用于 technical 拆解，不作为规则条文）

- 出手链条：脚步站位 → 屈膝蓄力 → 躯干稳定 → 手臂与手腕释放 → 随球动作（follow-through）。
- 讲一个点时只选一条因果链，不把发力、弧度、旋转、脚步一次全讲完。
- 示范镜头要能看清关节角度：机位/角度由 `annotations` 机械推导，慢放与定格由 `data-playback-rate` 和 ffmpeg 抽帧实现。
- 3D 空间感（出手角度、抛物线）留到延后的 `shot3d` 模板，v1 不用。

## 技术教学拆解

- 一拍一个主体动作，逐拍揭示用 `motionIntent`（appearsBy / before / staysInFrame / keepsMoving）声明。
- 常见误区要显式推翻，但不能引入讲义之外的权威文本。
- 屏显字数决定最短可读时长：0.5s + 0.3s/字；主体 ≥ 画面 40%，关键文字在 80% 标题安全区。

## 战术术语与跑位记号

- 半场战术板用真实比例 SVG（28m × 15m），5 个球员点 + 球，`playerNumbers` 是变量，不是手绘。
- 跑位线、传球线、掩护与切入按拍出现；球员编号与队色都从 `variables` 取。
- 术语（掩护、挡拆、空切、弱侧、强弱侧转移）只是记号，规则判定仍逐字引用讲义。

## 讲义引用纪律（最重要）

- 语料只来自用户自己的讲义/笔记，放在 `inbox/knowledge/`，导入后按条目编号索引，**原文不改写**。
- 规则镜头的 `sourceRefs[].id` 精确指向条目；屏显条文文字必须与该条目全等，validator 做逐字比对。
- 相近措辞的多个条目不得模糊命中；查证交给 `clause-check` subagent，战术拆解交给 `tactic-breakdown` subagent。
- 不联网查规则，不引入 FIBA/NBA 官方文本作为隐含权威；准确性由用户讲义负责，不归模型侧。

## 时间与产物纪律

- 用户录一整条连续中文解说，`transcribe` 的词级时间是唯一时钟；`targetDuration` 只是软目标。
- `shots[].start`/`duration`、`timeline` 都是编译产物，agent 不写秒数。
- `project.json` 唯一事实来源；`compositions/*.html` 是 build artifact，只有 Studio 的人工改动例外。
