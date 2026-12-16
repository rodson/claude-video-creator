# 篮球教学视频 Agent 流水线（垂直切片）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让一条 45–60s 的走步规则讲解能从一句话想法走到 `out.mp4`，中途可预览、可修改，且人工改动不被 agent 重新生成覆盖。

**Architecture:** `project.json` 是唯一事实来源；Claude Agent SDK 在本机产出/修订语义层，纯 TS 编译器把 typed shots 编译成 HyperFrames 项目；用户录的一整条中文解说经 `transcribe` 得到词级时间，作为时钟推导 `shots[].start/duration`。Studio 是预览/编辑器，`check --json` 是出片闸门，`catch-up` 把人工改动反解回 manifest。

**Tech Stack:** TypeScript / Node 22.23.4+；`vitest`；`zod`；`@anthropic-ai/claude-agent-sdk`；`hyperframes` CLI 0.10.45（钉住）；ffmpeg/ffprobe 9.0.2；HyperFrames 自带 GSAP 与 `npx hyperframes transcribe` / `media-use resolve --local-only`；Three.js `shot3d` 延后。

**Spec:** `docs/superpowers/specs/2026-12-15-basketball-video-pipeline-design.md`

## Global Constraints

- 当前在 `main`：实现前先建 feature 分支；每个 Task 结束一次 commit。
- 钉住 Node 22.23.4+、ffmpeg 9.0.2、hyperframes CLI 0.10.45；语言 TypeScript/Node；视频 1920×1080 / 30fps / `language: zh-CN`。
- 模型 `claude-opus-5-5`，自适应思考，长输出流式；本机凭证用 `ant auth login` 或 `ANTHROPIC_API_KEY`；测试**不得**调用真实 API（注入 `AgentRunner`）。
- 解说为时钟：录一整条连续中文解说，`beats[]` 只有顺序与文字，`shots[].start`/`duration` 与 `timeline` 都是编译产物；`targetDuration` 是软目标；不做按拍分文件录音、不强制切分/补静音对齐；`npx hyperframes tts` 仅作草稿占位。
- 中文必须放 `assets/fonts/` 并用 `@font-face`；合成里素材路径一律 `assets/...` 相对路径，渲染期不联网。
- 合成禁止 `Date.now()`、未播种 `Math.random()`、网络请求、定时器、无限 repeat；timed element 都有 `class="clip"`、`data-start`、`data-duration` 与稳定 id，结尾注册 `window.__timelines[id]`。
- 校验数值：每拍约 19 个解说词、文字 ≥ 0.5s + 0.3s/字、主体 ≥ 画面 40%、关键文字在 80% 标题安全区 / 内容在 90% 动作安全区、每 2–4s 有新信息。
- `knowledge/` 只来自用户自己的讲义/笔记，条文逐字比对、不得改写，不联网查规则、不引入 FIBA/NBA 文本。
- 音乐/音效走免费本地路径（21 个离线自带音效、本地 MusicGen、`--local-only`），`assets[]` 记 `provenance`/`license`；不用付费 HeyGen。
- `project.json` 唯一事实来源；`compositions/*.html` 是 build artifact；只有 Studio 预览经用户确认后才交付渲染；v1 只有 CLI + Studio，无本地 web 控制台。
- v1 范围：一条走步规则讲解 + 两条复用验证；`shot3d`、四分类完整语料、批量变体、薄控制台、竖屏适配明确延后。

## Review Focus

1. 中文术语被转写错（"走步""中枢脚"）导致 beat 匹配不上时，应明确报错并点名 beat，不猜时间线 → Task 2: `test_unmatched_beat_does_not_guess_timing`。
2. Studio 手改过的锁定元素遇上叙事重排（镜头顺序与数量变化）时，手改值不能丢 → Task 8: `test_locked_id_survives_beat_reorder`。
3. `inbox/` 里出现竖屏、可变帧率、无音轨或重名素材时，要给出可操作的补拍/重命名信息，不静默产出错片 → Task 5: `test_vfr_portrait_or_duplicate_inbox_asset_reports_actionable_fix`。
4. 讲义中含相近措辞的多个条目时，`rule` 镜头必须精确命中条目，不模糊命中后改写条文 → Task 3: `test_rule_clause_verbatim_match_exact_entry`。
5. 预览未确认就请求渲染，或 `check --json` 返回 `browserSkipped: true` 时，都不能当作通过 → Task 11: `test_render_refused_before_preview_approval`、`test_browser_skipped_is_not_a_pass`。

---

### Task 1: 脚手架与 `project.json` 契约

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`
- Create: `src/schema/project.ts`, `src/schema/io.ts`
- Test: `tests/schema/project.test.ts`

**Interfaces:**
- Consumes: 无
- Produces: `type Project`（`version: 1`, `slug`, `meta{title,category,audience,language,width,height,fps,targetDuration}`, `idea`, `beats[]`, `narration?`, `shots[]`, `assets[]`, `sourceRefs[]`, `timeline?`, `manualOverrides[]`, `approvals`）；`type Beat`, `type Shot`（`type: 'demo'|'board'|'rule'|'shot3d'|'title'|'caption'`）, `type WordTime`, `type Transcript`, `type Narration`, `type Asset`, `type SourceRef`, `type Finding`；`parseProject(input: unknown): Project`, `readProject(slug: string): Project`, `writeProject(slug: string, p: Project): void`；常量 `PROJECT_ROOT = 'projects'`

- [ ] **Step 1: 写失败测试**

```ts
// tests/schema/project.test.ts
test_parse_project_accepts_typed_shots_and_rejects_unknown_shot_type
  expect(parseProject(valid).meta).toMatchObject({language:'zh-CN',width:1920,height:1080,fps:30})
  expect(parseProject(valid).shots[0].type).toBe('rule')
  expect(() => parseProject(withType('foobar'))).toThrow(/shot/)
test_read_write_project_round_trips_manual_overrides
  expect(readProject('t1').manualOverrides).toEqual([{id:'rule-caption',reason:'studio-edit'}])
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/schema/project.test.ts`，期望 FAIL `Cannot find module '../src/schema/project'`
- [ ] **Step 3: 实现** — `package.json` 钉住 `hyperframes: "0.10.45"`、`vitest`、`zod`、`@anthropic-ai/claude-agent-sdk`，`engines.node: ">=22.23.4"`，script `test: vitest run`；`src/schema/project.ts` 用 zod 定义上述类型与默认值；`src/schema/io.ts` 读写 `projects/<slug>/project.json`（UTF-8、稳定 2 空格缩进、键顺序固定）
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run tests/schema/project.test.ts`，期望 PASS（2 tests）
- [ ] **Step 5: Commit** — `git add ... && git commit -m "feat: project manifest schema and IO"`

### Task 2: 解说为时钟（词级时间 → 时间线）

**Files:**
- Create: `src/stages/timing.ts`
- Test: `tests/stages/timing.test.ts`

**Interfaces:**
- Consumes: `Project`, `Transcript`, `WordTime`, `Finding` (Task 1)
- Produces: `parseTranscript(input: unknown): Transcript`, `compileTimeline(project: Project): Project`（写回 `shots[].start`/`duration` 与 `timeline`，抛 `TimingError` 时带 `beatId`）

- [ ] **Step 1: 写失败测试**

```ts
test_compile_timeline_derives_non_overlapping_shots_from_word_times
  expect(shots.every((s,i) => i===0 || s.start >= shots[i-1].start + shots[i-1].duration)).toBe(true)
  expect(project.timeline.duration).toBe(narration.duration)
test_unmatched_beat_does_not_guess_timing
  expect(() => compileTimeline(withMistypedTerm)).toThrow(/beat-2/)
test_min_readable_time_0_5_plus_0_3_per_word
  expect(shot.duration).toBeGreaterThanOrEqual(0.5 + 0.3 * wordsOnScreen)
test_silent_gap_over_3s_is_reported
  expect(errors.map(f => f.code)).toContain('silent_stretch')
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/stages/timing.test.ts`，期望 FAIL `Cannot find module`
- [ ] **Step 3: 实现** — 算法：按 `beats[].narration` 顺序在 `transcript.words` 中做规范化（去标点/空白）子序列匹配，beat 窗口 = 首词 `start` 到末词 `end`；`shot.duration = max(窗口, minReadableSec)`，相邻不重叠，最后覆盖 `[0, narration.duration]`；>3s 无新信息产生 `silent_stretch` finding；匹配不到抛带 `beatId` 的 `TimingError`，不做模糊推断
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run tests/stages/timing.test.ts`，期望 PASS（4 tests）
- [ ] **Step 5: Commit** — `git commit -m "feat: narration-driven timeline compiler"`

### Task 3: 脚本/分镜/条文校验器

**Files:**
- Create: `src/validators/script.ts`, `src/validators/storyboard.ts`, `src/validators/knowledge.ts`
- Test: `tests/validators/rules.test.ts`

**Interfaces:**
- Consumes: `Project`, `Finding` (Task 1)及 `compileTimeline` 产出的 `start`/`duration` (Task 2)
- Produces: `validateScript(p: Project): Finding[]`, `validateStoryboard(p: Project): Finding[]`, `validateKnowledge(p: Project): Finding[]`；`Finding.code` 为 `too_many_spoken_words | text_hold_too_short | hero_too_small | outside_title_safe | outside_action_safe | missing_source_ref | clause_mismatch | silent_gap`

- [ ] **Step 1: 写失败测试**

```ts
test_19_spoken_words_per_beat → validateScript(...) contains 'too_many_spoken_words'
test_caption_text_hold_0_5_plus_0_3_per_word → contains 'text_hold_too_short'
test_storyboard_variable_schema_and_safe_zone_numbers → 40% / 80% / 90% 边界两侧分别 PASS / FAIL
test_rule_clause_verbatim_match_exact_entry → 相近措辞的两个条目不得命中错误条目，命中后逐字比对
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/validators/rules.test.ts`，期望 FAIL `Cannot find module`
- [ ] **Step 3: 实现** — 三个纯函数；`validateKnowledge` 用 `sourceRefs[].id` 精确取 `knowledge/` 条目并做全等文本比对（不做相似度/模糊命中），条文文字只能逐字引用；数值常量集中在 `src/validators/constants.ts`（`19`, `0.5`, `0.3`, `0.4`, `0.8`, `0.9`, `2`, `4`）
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run tests/validators/rules.test.ts`，期望 PASS（4 tests）
- [ ] **Step 5: Commit** — `git commit -m "feat: script, storyboard and knowledge validators"`

### Task 4: 素材清单推导（纯函数）

**Files:**
- Create: `src/stages/materials.ts`
- Test: `tests/stages/materials.test.ts`

**Interfaces:**
- Consumes: `Project` (Task 1)
- Produces: `type MaterialItem{id,kind,spec,required,provenance?}`, `type MaterialRequest{items: MaterialItem[]}`, `deriveMaterialRequest(p: Project): MaterialRequest`, `writeMaterialRequest(slug: string): MaterialRequest`

- [ ] **Step 1: 写失败测试**

```ts
test_request_contains_one_continuous_narration_and_demo_specs
  expect(items.filter(i => i.kind==='narration')).toHaveLength(1)
  expect(items.some(i => i.kind==='demo' && /机位|角度|最短时长|分辨率|帧率/.test(i.spec))).toBe(true)
test_request_marks_music_sfx_optional_with_provenance
  expect(items.filter(i => i.kind==='music'||i.kind==='sfx').every(i => !i.required && i.provenance)).toBe(true)
test_rule_category_requires_notes_entry
  expect(items.find(i => i.kind==='knowledge').required).toBe(true)
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/stages/materials.test.ts`，期望 FAIL
- [ ] **Step 3: 实现** — 从 `shots[].mediaRef`/`annotations`/`sourceRefs` 机械推导；narration 项固定一条（按 `script.md` 顺序一次录完）；demo 项给机位/角度/动作次数/最短时长/分辨率/帧率/是否收音；音乐音效为 optional 且带 `provenance='local-only'`；规则类要求讲义条目
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run tests/stages/materials.test.ts`，期望 PASS（3 tests）
- [ ] **Step 5: Commit** — `git commit -m "feat: derive material request from shots"`

### Task 5: 素材接入、规范化、转写与讲义导入

**Files:**
- Create: `src/util/command.ts`, `src/stages/ingest.ts`, `src/knowledge/import.ts`
- Test: `tests/stages/ingest.test.ts`

**Interfaces:**
- Consumes: `Project`, `Asset`, `SourceRef`, `Transcript` (Task 1), `MaterialRequest` (Task 4)
- Produces: `type CommandRunner{run(cmd: string, args: string[]): Promise<{stdout:string;stderr:string;code:number}>}`, `type Probe{duration:number;width:number;height:number;avgFrameRate:string;hasAudio:boolean}`, `parseProbe(json: unknown): Probe`, `validateAsset(probe: Probe, requirement: MaterialItem): Finding[]`, `ingestInbox(slug: string, runner?: CommandRunner): Promise<Project>`, `importNotes(slug: string, paths: string[], runner?: CommandRunner): Promise<SourceRef[]>`

- [ ] **Step 1: 写失败测试**

```ts
test_vfr_portrait_or_duplicate_inbox_asset_reports_actionable_fix
  expect(findings.map(f=>f.code)).toEqual(expect.arrayContaining(['vfr','wrong_orientation','duplicate_name']))
  expect(findings.every(f=>f.message.length>0)).toBe(true)
test_ingest_transcribes_narration_and_records_sha256
  expect(p.narration.transcript.words[0]).toMatchObject({text:'走步',start:expect.any(Number)})
  expect(p.assets[0].sha256).toMatch(/^[0-9a-f]{64}$/)
test_import_notes_is_entry_id_plus_verbatim_text
  expect(refs[0]).toMatchObject({id:'notes-1', text: originalLine})
test_chinese_font_is_copied_with_license
  expect(asset.path).toBe('assets/fonts/<name>.woff2'); expect(asset.license).toBeTruthy()
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/stages/ingest.test.ts`，期望 FAIL
- [ ] **Step 3: 实现** — `ingestInbox` 扫 `projects/<slug>/inbox/`，`ffprobe -show_streams -show_format -of json` → `parseProbe`；不合格项给可操作 `Finding`；合格素材 ffmpeg 转恒定帧率 H.264 代理到 `assets/`、记 sha256 与 `provenance`/`license`；把随仓库附带的开源中文字体从 `fixtures/fonts/` 复制到项目 `assets/fonts/` 并记 license；解说音频跑 `npx hyperframes transcribe` 并 `parseTranscript` 写回 `narration`；`importNotes` 从 `inbox/knowledge/` 按行/条目切分成 `{id,text,source}` 且**原文不改写**；测试用假 `CommandRunner` 与 fixtures，不跑真 ffmpeg
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run tests/stages/ingest.test.ts`，期望 PASS（4 tests）
- [ ] **Step 5: Commit** — `git commit -m "feat: inbox ingestion, probe, transcription and notes import"`

### Task 6: HyperFrames 镜头模板库

**Files:**
- Create: `src/templates/index.ts`, `src/templates/{demo,board,rule,title,caption,motion}.ts`
- Test: `tests/templates/scenes.test.ts`

**Interfaces:**
- Consumes: `Shot`, `Project` (Task 1), `start`/`duration` (Task 2)
- Produces: `type TemplateContext{project: Project; fontFacePath: string}`, `renderScene(shot: Shot, ctx: TemplateContext): string`, `generateMotionSidecar(shot: Shot): MotionDoc`（`{duration, assertions: Array<{kind,selector,bySec?,a?,b?}>}`）

- [ ] **Step 1: 写失败测试**

```ts
test_scene_html_has_clip_template_timeline_and_stable_ids
  expect(html).toContain('<template>'); expect(html).toContain('window.__timelines["rule-1"]')
  expect(attrs).toMatchObject({'class':'clip','data-start':expect.any(String),'data-duration':expect.any(String),'id':expect.any(String)})
test_caption_host_is_single_captions_track → /data-track-kind="captions"/ 只出现一次
test_chinese_font_face_and_relative_asset_paths → @font-face 指向 assets/fonts/，无 /assets/ 或 http
test_motion_sidecar_assertions_from_motion_intent → assertions 含 appearsBy / before / keepsMoving
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/templates/scenes.test.ts`，期望 FAIL
- [ ] **Step 3: 实现** — 先跑 `npx hyperframes catalog --query "title card / caption style" --json`，有合适项用 `npx hyperframes add <name> --json` 并在对应模板注释里记录名称，没有才手写；`demo` 用 `<video muted playsinline>` + `data-media-start`/`data-playback-rate` + ffmpeg 抽帧定格 + SVG 圈注；`board` 真实比例半场 SVG、5 球员点、逐拍 GSAP `fromTo`；`rule` 球场标线与违例动画、屏显条目编号；`title`/`caption` 变量化文案与颜色；所有模板共用 `data-var-text`/`data-var-src`/`var(--id)` 与 `src/templates/motion.ts` 的断言生成；`shot3d` 不实现
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run tests/templates/scenes.test.ts`，期望 PASS（4 tests）
- [ ] **Step 5: Commit** — `git commit -m "feat: typed HyperFrames scene templates"`

### Task 7: 确定性编译器与外科式补丁

**Files:**
- Create: `src/stages/compile.ts`, `src/stages/spec.ts`
- Test: `tests/stages/compile.test.ts`

**Interfaces:**
- Consumes: `Project` (Task 1), `compileTimeline` (Task 2), `renderScene`/`generateMotionSidecar` (Task 6)
- Produces: `compileAll(p: Project): Record<string,string>`（路径 → 文件内容，纯函数）, `compileProject(slug: string, opts?: {only?: string[]}): CompileResult`, `type CompileResult{files: string[]; rootDuration: number}`, `renderSpec(p: Project): string`

- [ ] **Step 1: 写失败测试**

```ts
test_compile_is_byte_identical_on_repeat → compileAll(p) 深相等两次
test_surgical_patch_rewrites_only_affected_scene_files → compileProject(slug,{only:['rule-1']}).files 不含其他场景
test_manual_override_ids_untouched → 锁定元素 id 的属性在编译前后字符串完全相同
test_root_duration_equals_narration_duration → result.rootDuration === p.narration.duration
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/stages/compile.test.ts`，期望 FAIL
- [ ] **Step 3: 实现** — `compileAll` 产出 `index.html`（`data-composition-variables`、`data-duration` = narration 时长、每场景一个 host、稳定 id）、`compositions/<shot.id>.html`、`<shot.id>.motion.json`、`SPEC.md`（数值化 LOOK/MOTION/SHOTS/BANNED/QA）；`compileProject` 先 `compileTimeline` 再 `compileAll`，按 `only` 与 `manualOverrides[]` 做外科式覆盖：跳过锁定元素 ID，镜头 ID 稳定、重排只改 `start`/`duration`，不重建未涉及文件；产物为可 diff 的 build artifact
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run tests/stages/compile.test.ts`，期望 PASS（4 tests）
- [ ] **Step 5: Commit** — `git commit -m "feat: deterministic compiler with surgical patching"`

### Task 8: Studio 改动回流（反编译）

**Files:**
- Create: `src/stages/catchup.ts`
- Test: `tests/stages/catchup.test.ts`

**Interfaces:**
- Consumes: `Project` (Task 1), `CommandRunner` (Task 5), `compileProject` (Task 7)
- Produces: `type TimelineJson{clips: Array<{id:string;absStart:number;absEnd:number;file:string;src?:string}>}`, `parseTimelineJson(json: unknown): TimelineJson`, `applyTimelineDiff(p: Project, timeline: TimelineJson, editedHtml: Map<string,string>): Project`, `syncFromStudio(slug: string, runner?: CommandRunner): Promise<Project>`, `applyTimelineEdits(slug: string, plan: object[], runner?: CommandRunner): Promise<{receipt: object}>`

- [ ] **Step 1: 写失败测试**

```ts
test_manual_values_round_trip_into_shots_and_timeline
  expect(out.shots.find(s=>s.id==='rule-1').duration).toBe(4.5)
  expect(out.timeline.duration).toBe(p.narration.duration)
  expect(out.manualOverrides).toEqual([{id:'rule-caption',reason:'studio-edit'}])
test_locked_id_survives_beat_reorder
  reorder + 增删镜头后，locked 元素的文案与时间值保持不变
test_catch_up_conflict_requires_override → 未带 --override 时抛 ConflictError 并输出 diff 文本
test_timeline_edit_plan_then_apply_and_undo → 命令序列为 --plan --json → apply → 可 undo receipt.json
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/stages/catchup.test.ts`，期望 FAIL
- [ ] **Step 3: 实现** — `syncFromStudio` 依次 `npx hyperframes catch-up [dir]`、`history --since mine --who <agent>`、`timeline --json`，读入被改 HTML；`applyTimelineDiff` 从 `absStart`/`absEnd`/`file`/`#id` 与 HTML diff 反解 `data-start`/`data-duration`/文案/颜色，**写回 `shots`/`timeline`**（不只记 ID），并把元素 ID 写入 `manualOverrides[]`；镜头 id 不随重排变化；冲突需显式 `--override` 并输出 diff；写操作由 `history begin --who <agent> --label ...` / `history end` 包住；`applyTimelineEdits` 包装 `timeline <verb> … --plan --json` / `timeline apply plan.json` / `timeline undo receipt.json`
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run tests/stages/catchup.test.ts`，期望 PASS（4 tests）
- [ ] **Step 5: Commit** — `git commit -m "feat: Studio catch-up reverse compiler"`

### Task 9: Agent SDK 编排、hooks 与领域技能

**Files:**
- Create: `src/agent/orchestrator.ts`, `src/agent/hooks.ts`, `src/agent/prompts.ts`, `src/stages/views.ts`, `.claude/skills/basketball-video/SKILL.md`
- Test: `tests/agent/orchestrator.test.ts`

**Interfaces:**
- Consumes: `readProject`/`writeProject` (Task 1), `validateScript`/`validateStoryboard`/`validateKnowledge` (Task 3), `deriveMaterialRequest` (Task 4), `compileProject` (Task 7), `syncFromStudio` (Task 8)
- Produces: `type Stage='idea'|'script'|'storyboard'|'materials'`, `type AgentRunner{query(prompt:string, options:unknown): AsyncIterable<unknown>}`, `runStage(stage: Stage, slug: string, runner?: AgentRunner): Promise<void>`, `revise(slug: string, instruction: string, runner?: AgentRunner): Promise<void>`, `postToolUseHook(event: HookEvent): HookResult`, `preToolUseHook(event: HookEvent): HookResult`, `writeViews(slug: string): void`

- [ ] **Step 1: 写失败测试**

```ts
test_post_tool_use_validator_failure_feeds_findings_back_to_agent
  expect(result).toMatchObject({decision:'block', feedback: expect.stringContaining('too_many_spoken_words')})
test_pre_tool_use_blocks_direct_compositions_write → decision 'block'，Studio 人工改动例外放行
test_stage_prompt_pins_one_idea_and_verbatim_sources → prompt 含 '一个点' 与 '逐字'
test_views_are_generated_from_project_json_only → 改 project.json 后 writeViews 重建的 script.md / storyboard.md 完全一致
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/agent/orchestrator.test.ts`，期望 FAIL
- [ ] **Step 3: 实现** — `query()` 驱动的可续接会话式 CLI，模型 `claude-opus-5-5`、自适应思考、流式（option 名以官方 TypeScript API 为准），subagents 仅用于讲义条目查证与战术拆解；`PostToolUse` 在写 `project.json` 后跑三个 validator，把 `Finding[]` 作为反馈塞回 agent 自修；`PreToolUse` 拦住直接写 `compositions/*.html`；`revise` 先 `syncFromStudio` 再改 `project.json` 并 `compileProject({only})`；`writeViews` 每个阶段后从 `project.json` 生成 `script.md` / `storyboard.md` 两个只读视图，不另立事实来源；`.claude/skills/basketball-video/SKILL.md` 写投篮力学要点、技术拆解、战术术语、讲义引用纪律；测试全用假 `AgentRunner`
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run tests/agent/orchestrator.test.ts`，期望 PASS（4 tests）
- [ ] **Step 5: Commit** — `git commit -m "feat: agent orchestration, hooks and domain skill"`

### Task 10: CLI 与确认关卡

**Files:**
- Create: `src/cli/main.ts`, `src/cli/approvals.ts`
- Test: `tests/cli/main.test.ts`

**Interfaces:**
- Consumes: `runStage`/`revise` (Task 9), `ingestInbox` (Task 5), `compileProject` (Task 7), `syncFromStudio` (Task 8), `runQa`/`runRender` (Task 11)
- Produces: `type Gate='idea'|'script'|'storyboard'|'materials'|'preview'`, `setApproval(slug:string, gate:Gate): void`, `requireApproval(slug:string, gate:Gate): void`, `run(argv: string[]): Promise<number>`；命令 `idea|script|storyboard|materials|compile|preview|qa|render|revise|catch-up|approve`

- [ ] **Step 1: 写失败测试**

```ts
test_cli_refuses_stage_until_previous_gate_approved → run(['storyboard',slug]) 返回非 0 且提示 'script'
test_revise_runs_catch_up_before_writing → 假 runner 的调用序列首个为 'catch-up'
test_preview_prints_studio_url_and_checks_http_200 → stdout 含 /#project/<slug>，且发起 HTTP 200 检查
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/cli/main.test.ts`，期望 FAIL
- [ ] **Step 3: 实现** — `run` 解析子命令；`approve <gate>` 写 `approvals` 落盘；每个阶段前 `requireApproval` 前一关卡；`materials` 命令调 `writeMaterialRequest(slug)` 与 `ingestInbox`；`preview` 调 `npx hyperframes preview --background` 并给出 `http://localhost:<port>/#project/<slug>`（确认 HTTP 200）；`render` 前置 `preview` 关卡；`qa`/`render` 委托 Task 11；`revise` 委托 Task 9；无 web 控制台
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run tests/cli/main.test.ts`，期望 PASS（3 tests）
- [ ] **Step 5: Commit** — `git commit -m "feat: CLI commands and approval gates"`

### Task 11: QA 与渲染闸门

**Files:**
- Create: `src/stages/qa.ts`, `src/stages/render.ts`, `src/stages/review.ts`
- Test: `tests/stages/qa-render.test.ts`

**Interfaces:**
- Consumes: `CommandRunner` (Task 5), `requireApproval` (Task 10)
- Produces: `type QaReport{ok:boolean; findings: Finding[]; snapshots: string[]}`, `runQa(slug: string, runner?: CommandRunner): Promise<QaReport>`, `runRender(slug: string, quality: 'draft'|'delivery', runner?: CommandRunner): Promise<{output:string;duration:number}>`, `verifyOutput(path:string, expectedDuration:number, runner?: CommandRunner): Promise<void>`

- [ ] **Step 1: 写失败测试**

```ts
test_browser_skipped_is_not_a_pass → {ok:false} 且 finding 'browser_skipped'
test_render_refused_before_preview_approval → 抛 ApprovalError
test_check_errors_reach_fix_loop_with_selectors → findings[0].ref 含 '#rule-1'
test_ffprobe_duration_mismatch_fails → verifyOutput 抛错且消息含两个时长
test_snapshot_review_writes_review_md → 生成 REVIEW.md 且含帧时间
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/stages/qa-render.test.ts`，期望 FAIL
- [ ] **Step 3: 实现** — `runQa` 跑 `npx hyperframes check --json`（含 `--caption-zone`）与 `snapshot --review --json`，把带 selector/文件/采样时间的 finding 解析成 `Finding[]`，写 `REVIEW.md`；`browserSkipped:true` 或任何 error 一律 `ok:false`；`runRender` 先 `requireApproval(slug,'preview')`，再 `render --quality draft|delivery --output out.mp4`；`verifyOutput` 用 ffprobe 比对根 `data-duration`、检查文件非空与解码帧抽检；>15s 片子要求有音乐/音效
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run tests/stages/qa-render.test.ts`，期望 PASS（5 tests）
- [ ] **Step 5: Commit** — `git commit -m "feat: check/snapshot QA gate and render verification"`

### Task 12: 垂直切片端到端验收

**Files:**
- Create: `fixtures/walking-violation/{narration.json,notes.txt,probe.json,studio-edit.html,timeline.json}`
- Create: `tests/e2e/vertical-slice.test.ts`
- Modify: `README.md`（用法与 `ant auth login` 说明）

**Interfaces:**
- Consumes: Task 1–11 全部公开接口
- Produces: 无新接口；验收脚本 `npx vitest run tests/e2e/vertical-slice.test.ts`

- [ ] **Step 1: 写失败测试（§7 六条验收）**

```ts
test_vertical_slice_full_pipeline
  ① 五个 approvals 关卡依次生效
  ② required 素材全 validated，缺项报告含 '补录'
  ③ transcript 推出不重叠时间线，重录一句后时间线跟着变
  ④ check 结果无 error、中文 @font-face 存在、无静音/黑帧
  ⑤ Studio 手改 + catch-up + revise 后手改值仍在，只重写受影响文件
  ⑥ ffprobe 时长 === 根 data-duration，解码帧与预览一致
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run tests/e2e/vertical-slice.test.ts`，期望 FAIL（缺 fixtures / 集成胶水）
- [ ] **Step 3: 实现** — 补 fixtures 与最小胶水（不新增架构）：用 ffmpeg 生成的小占位视频/音频、假 `CommandRunner` 返回 fixture `check --json`/`timeline --json`/ffprobe；`README.md` 写 CLI 用法、凭证 `ant auth login`、`npx hyperframes preview --background` 的 Studio URL 与"用户自己录一整条解说、把讲义放 inbox/knowledge/"；真实素材与真实 Chrome 的人工验收步骤写成 `docs/superpowers/plans/` 下的验收清单（含再用一条投篮技术讲解与一条战术讲解验证模板复用，不新增代码）
- [ ] **Step 4: 跑测试确认通过** — `npx vitest run && npx vitest run tests/e2e/vertical-slice.test.ts`，期望全 PASS
- [ ] **Step 5: Commit** — `git commit -m "test: walking-violation vertical slice acceptance"`

---

## 架构修正（2026-12-16 追加，改造设计文档日期 2026-12-15）

本文件是已完成工作的**历史记录**，上面的任务与 Global Constraints 一律不重写；此处只追加一条修正说明。

**Task 9（Agent SDK 编排、hooks 与领域技能）与 Task 10（CLI 与确认关卡）中的 SDK 编排部分已被本次改造取代**：删掉 `src/agent/` 与 `@anthropic-ai/claude-agent-sdk`，不再有 `query()` 编排、`AgentRunner`、`stagePrompt`/`revisePrompt` 或 SDK 会话；语义层由 Claude Code 客户端承担，纪律在 `CLAUDE.md`，阶段工作流在 `.claude/commands/`，查证 subagent 在 `.claude/agents/`，领域知识在 `.claude/skills/basketball-video/SKILL.md`，写文件前后守卫由 `.claude/settings.json` 的两条 command hook 经 `src/cli/hook.ts` 适配 `src/cli/guards.ts` 纯函数。CLI 变成有 argv 入口的确定性命令集（`npm run cli -- <command> ...`），由客户端通过 Bash 调用；五个确认关卡靠 `setApproval` 链 + 各命令 `requireApproval` 强制且 `approve` 需 TTY 人工确认；`revise` 由 `catch-up` baseline 差量确定性收尾。模型、思考、会话续接、凭证归客户端，仓库不配置。

`project.json` 契约、视图、编译产物、素材推导、讲义导入、`catch-up` 回流、`qa`/`render` 闸门等确定性部分（即其余 Task 的成果）继续有效。

架构权威：`docs/superpowers/specs/2026-12-15-claude-code-client-integration-design.md`；**新实施计划另起一份**：`docs/superpowers/plans/2026-12-15-claude-code-client-integration.md`。
