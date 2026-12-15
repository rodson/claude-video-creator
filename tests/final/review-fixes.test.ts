import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { parseProject, type Finding, type Project } from '../../src/schema/project';
import { readProject, writeProject } from '../../src/schema/io';
import { GATES } from '../../src/schema/project';
import { setApproval, requireApproval, ApprovalError } from '../../src/cli/approvals';
import { run, type CliDeps } from '../../src/cli/main';
import { compileAll, compileProject, patchLockedElements } from '../../src/stages/compile';
import { ConflictError, applyTimelineDiff, parseTimelineJson, syncFromStudio } from '../../src/stages/catchup';
import { IngestError, ingestInbox } from '../../src/stages/ingest';
import { runQa } from '../../src/stages/qa';
import { runRender, verifyOutput } from '../../src/stages/render';
import { compileTimeline } from '../../src/stages/timing';
import { validateKnowledge } from '../../src/validators/knowledge';
import type { CommandRunner } from '../../src/util/command';

const SLUG = 'final-fixes';
const dir = join('projects', SLUG);

const CLAUSE = '走步：中枢脚不得移动';
const NEAR = '走步：中枢脚可以移动';

function project(overrides: Record<string, unknown> = {}): Project {
  return parseProject({
    version: 1, slug: SLUG, meta: { title: '走步', category: 'rule' },
    narration: { audioRef: 'assets/narration.wav', duration: 4.5, transcript: { words: [{ text: '走步', start: 0, end: 4 }] } },
    beats: [{ id: 'beat-1', narration: '走步', onScreenText: '走步' }],
    shots: [{ id: 'rule-1', type: 'rule', beatId: 'beat-1', variables: { text: CLAUSE, clauseId: 'notes-1' }, sourceRefs: ['notes-1'] }],
    sourceRefs: [{ id: 'notes-1', text: CLAUSE, source: 'notes.txt:1' }, { id: 'notes-2', text: NEAR, source: 'notes.txt:2' }],
    ...overrides,
  });
}

type FakeOpts = {
  check?: unknown; snapshot?: unknown; checkCode?: number; snapshotCode?: number;
  renderCode?: number; previewCode?: number; catchupStdout?: string; catchupCode?: number;
  probe?: unknown; probeCode?: number; ffmpegCode?: number; snapshotStdout?: string;
};

function fake(opts: FakeOpts = {}): { runner: CommandRunner; calls: string[][] } {
  const calls: string[][] = [];
  const ok = (stdout = '{}') => ({ stdout, stderr: '', code: 0 });
  const runner: CommandRunner = {
    async run(cmd, args) {
      calls.push(args);
      if (args.includes('check')) return { stdout: JSON.stringify(opts.check ?? { ok: true, browserSkipped: false, errors: [] }), stderr: '', code: opts.checkCode ?? 0 };
      if (args.includes('snapshot')) return { stdout: opts.snapshotStdout ?? JSON.stringify(opts.snapshot ?? { snapshots: [{ time: 1.5, path: 'frames/1.png' }] }), stderr: '', code: opts.snapshotCode ?? 0 };
      if (args.includes('render')) return { stdout: '', stderr: 'render failed: Chrome crash', code: opts.renderCode ?? 0 };
      if (args.includes('preview')) return { stdout: '{"port":4173}', stderr: 'command not found', code: opts.previewCode ?? 0 };
      if (args.includes('catch-up')) return { stdout: opts.catchupStdout ?? '{"ok":true}', stderr: '', code: opts.catchupCode ?? 0 };
      if (args.includes('--since')) return ok('{"edited":[]}');
      if (args.includes('timeline')) return ok('{"clips":[]}');
      if (args.includes('transcribe')) return ok('{"words":[{"word":"走步","start":0,"end":4}]}');
      if (cmd === 'ffprobe') return { stdout: JSON.stringify(opts.probe ?? { format: { duration: '4.5', size: '1234' }, streams: [{ codec_type: 'video' }, { codec_type: 'audio' }] }), stderr: '', code: opts.probeCode ?? 0 };
      if (cmd === 'ffmpeg') return { stdout: '', stderr: '', code: opts.ffmpegCode ?? 0 };
      return ok();
    },
  };
  return { runner, calls };
}

function cli(runner: CommandRunner): CliDeps {
  return { commandRunner: runner, out: () => {}, httpCheck: async () => 200 };
}

function approveAll() { for (const gate of GATES) setApproval(SLUG, gate); }

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  writeProject(SLUG, project());
  mkdirSync(join(dir, 'inbox'), { recursive: true });
});

// Finding 1 — QA must fail closed on alternate check shapes / command failures.
test('final_finding_1_qa_fails_closed_on_alternate_check_shapes', async () => {
  const { runner } = fake({
    check: { ok: false, runtime: { browserSkipped: true }, summary: { errorCount: 2 } },
    checkCode: 1, snapshotCode: 1, snapshotStdout: '',
  });
  const report = await runQa(SLUG, runner);
  expect(report.ok).toBe(false);
  expect(report.findings.map(f => f.code)).toEqual(expect.arrayContaining(['browser_skipped', 'check_failed', 'snapshot_failed']));
  expect(readFileSync(join(dir, 'REVIEW.md'), 'utf8')).toContain('browser_skipped');
});

// Finding 2 — render must require an all-green check.
test('final_finding_2_render_requires_green_check', async () => {
  approveAll();
  const { runner, calls } = fake({ check: { ok: false, browserSkipped: true }, checkCode: 1 });
  expect(await run(['render', SLUG], cli(runner))).not.toBe(0);
  expect(calls.some(c => c.includes('render'))).toBe(false);
  await expect(runRender(SLUG, 'delivery', runner)).rejects.toThrow(/check|QA|browser/i);
});

// Finding 3 — a Studio drag on the clip host must not corrupt clause text.
test('final_finding_3_host_studio_edit_does_not_corrupt_text', () => {
  const p = project();
  const generated = compileAll(p)['compositions/rule-1.html'];
  const edited = generated.replace('id="rule-1-host" data-start="0" data-duration="1"', 'id="rule-1-host" data-start="1" data-duration="2.2"');
  expect(edited).not.toBe(generated);
  const out = applyTimelineDiff(p, parseTimelineJson({ clips: [{ id: 'rule-1', absStart: 1, absEnd: 3.2, file: 'compositions/rule-1.html' }] }), new Map([['compositions/rule-1.html', edited]]));
  expect(out.shots[0].variables.text).toBe(CLAUSE);
  expect(out.manualOverrides.map(o => o.id)).toContain('rule-1-host');
});

// Finding 4 — a mistyped beatId or empty clock is not a guess.
test('final_finding_4_mistyped_beat_id_is_not_guessed', () => {
  expect(() => compileTimeline(project({
    shots: [{ id: 'rule-1', type: 'rule', beatId: 'beat-typo', variables: { text: CLAUSE } }],
  }))).toThrow(/beat-typo/);
  expect(() => compileTimeline(project({ beats: [], shots: [] }))).toThrow(/beat|解说|transcript/i);
});

// Finding 5 — no clip past root duration; duplicate ids are refused.
test('final_finding_5_no_clip_past_root_duration_and_no_duplicate_ids', () => {
  const longText = '中枢脚'.repeat(7);
  const shot = (id: string) => ({ id, type: 'caption', beatId: 'beat-1', variables: { text: longText } });
  expect(() => compileTimeline(project({ shots: [shot('c-1'), shot('c-2'), shot('c-3')] }))).toThrow(/缩短屏显文字|延长解说|duration/i);
  expect(() => compileTimeline(project({ shots: [shot('same'), shot('same')] }))).toThrow(/duplicate|重复|same/i);
});

// Finding 6 — Studio edits on root hosts in index.html survive compile.
test('final_finding_6_locked_root_host_survives_compile', () => {
  writeProject(SLUG, project({ manualOverrides: [{ id: 'rule-1', reason: 'studio-edit' }] }));
  compileProject(SLUG);
  const path = join(dir, 'index.html');
  const original = readFileSync(path, 'utf8');
  const edited = original.replace(/(<div id="rule-1"[^>]*data-start=")[\d.]+(" data-duration=")[\d.]+(")/, '$11.25$22.5$3');
  expect(edited).toContain('data-start="1.25"');
  writeFileSync(path, edited, 'utf8');
  compileProject(SLUG);
  expect(readFileSync(path, 'utf8')).toContain('data-start="1.25" data-duration="2.5"');
});

// Finding 7 — quoted '>', nested added elements, regex ids and deletions.
test('final_finding_7_html_reverse_compile_edge_cases', () => {
  const generated = '<template><div class="clip"><div id="outer"><div id="rule-1-text" data-var-text="text">走步</div></div></div></template>';
  const withQuotedGt = generated.replace('id="rule-1-text"', 'data-note="中枢脚 > 移动" id="rule-1-text"');
  expect(patchLockedElements(generated, withQuotedGt, ['rule-1-text'])).toContain('data-note="中枢脚 > 移动"');
  const nested = '<template><div class="clip"><div id="outer"><div id="rule-1-text">走步</div><div id="studio-added">X</div></div></div></template>';
  const reinserted = patchLockedElements(generated, nested, ['studio-added']);
  expect(reinserted).toContain('<div id="studio-added">X</div>');
  expect(reinserted.indexOf('id="studio-added"')).toBeLessThan(reinserted.indexOf('</div></div></div></template>'));
  const deleted = '<template><div class="clip"><div id="outer"></div></div></template>';
  expect(patchLockedElements(generated, deleted, ['rule-1-text'])).not.toContain('id="rule-1-text"');
  const dotted = project({ shots: [{ id: 'rule.1', type: 'rule', beatId: 'beat-1', variables: { text: CLAUSE, color: '#ffffff' }, sourceRefs: ['notes-1'] }] });
  const dottedHtml = compileAll(dotted)['compositions/rule.1.html'].replace('--rule.1: #ffffff;', '--rule.1: #ff0000;');
  const out = applyTimelineDiff(dotted, parseTimelineJson({ clips: [{ id: 'rule.1', absStart: 0, absEnd: 4.5, file: 'compositions/rule.1.html' }] }), new Map([['compositions/rule.1.html', dottedHtml]]));
  expect(out.shots[0].variables.color).toBe('#ff0000');
});

// Finding 8 — missing required assets, failing ffprobe, N/A duration.
test('final_finding_8_ingest_reports_missing_assets_and_probe_failures', async () => {
  writeProject(SLUG, project({ shots: [
    { id: 'rule-1', type: 'rule', beatId: 'beat-1', variables: { text: CLAUSE, clauseId: 'notes-1' }, sourceRefs: ['notes-1'] },
    { id: 'demo-1', type: 'demo', beatId: 'beat-1', mediaRef: 'demo-walking.mp4', variables: { src: 'assets/demo-walking.mp4' } },
  ] }));
  let findings: Finding[] = [];
  try { await ingestInbox(SLUG, fake().runner); } catch (err) { findings = (err as IngestError).findings; }
  expect(findings.map(f => f.code)).toContain('missing_required');
  expect(findings.some(f => f.message.includes('补录'))).toBe(true);
  expect(findings.some(f => f.message.includes('补拍'))).toBe(true);
  writeFileSync(join(dir, 'inbox', 'narration.wav'), 'x', 'utf8');
  const failed = fake({ probeCode: 1, probe: {} });
  let probeFindings: Finding[] = [];
  try { await ingestInbox(SLUG, failed.runner); } catch (err) { probeFindings = (err as IngestError).findings; }
  expect(probeFindings.map(f => f.code)).toContain('probe_failed');
  const na = fake({ probe: { streams: [{ codec_type: 'audio' }], format: { duration: 'N/A', size: '10' } } });
  let naFindings: Finding[] = [];
  try { await ingestInbox(SLUG, na.runner); } catch (err) { naFindings = (err as IngestError).findings; }
  expect(naFindings.some(f => /补录|时长/.test(f.message))).toBe(true);
});

// Finding 9 — failed render must not deliver a stale out.mp4.
test('final_finding_9_failed_render_is_not_a_pass', async () => {
  approveAll();
  const { runner, calls } = fake({ renderCode: 1 });
  await expect(runRender(SLUG, 'delivery', runner)).rejects.toThrow(/render 失败|Chrome/);
  expect(calls.filter(c => c[0] === '-v' || c.includes('-f'))).toHaveLength(0);
});

// Finding 10 — preview command failure and conflicting approvals.
test('final_finding_10_preview_code_and_approval_chain', async () => {
  const { runner } = fake({ previewCode: 127 });
  expect(await run(['preview', SLUG], cli(runner))).not.toBe(0);
  const p = readProject(SLUG);
  p.approvals.preview = true;
  writeProject(SLUG, p);
  expect(() => requireApproval(SLUG, 'preview')).toThrow(ApprovalError);
  expect(await run(['render', SLUG], cli(fake().runner))).not.toBe(0);
});

// Finding 11 — real CLI conflict text/nonzero exit is detectable.
test('final_finding_11_catchup_conflict_text_output', async () => {
  const { runner } = fake({ catchupStdout: 'CONFLICT: compositions/rule-1.html changed in Studio and by agent', catchupCode: 2 });
  let caught: unknown;
  try { await syncFromStudio(SLUG, runner); } catch (err) { caught = err; }
  expect(caught).toBeInstanceOf(ConflictError);
  expect((caught as ConflictError).diff).toContain('CONFLICT');
});

// Finding 12 — >15s needs a real audio bed in the composition, on the render path too.
test('final_finding_12_audio_bed_is_in_composition_and_checked', async () => {
  const p = project({
    narration: { audioRef: 'assets/narration.wav', duration: 45, transcript: { words: [{ text: '走步', start: 0, end: 44 }] } },
    assets: [{ id: 'music-1', kind: 'music', path: 'assets/music.wav', status: 'required', provenance: 'local-only' }],
  });
  writeProject(SLUG, p);
  const bad = await runQa(SLUG, fake().runner);
  expect(bad.findings.map(f => f.code)).toContain('missing_audio_bed');
  const fixed = readProject(SLUG);
  fixed.assets[0].status = 'validated';
  writeProject(SLUG, fixed);
  expect(compileAll(fixed)['index.html']).toContain('id="music"');
  writeFileSync(join(dir, 'index.html'), compileAll(fixed)['index.html'], 'utf8');
  const good = await runQa(SLUG, fake().runner);
  expect(good.findings.map(f => f.code)).not.toContain('missing_audio_bed');
});

// Finding 13 — beat sourceRefs pin the entry; multiple refs are allowed.
test('final_finding_13_beat_source_refs_pin_rule_clause', () => {
  const wrong = project({
    beats: [{ id: 'beat-1', narration: '走步', onScreenText: '走步', sourceRefs: ['notes-1'] }],
    shots: [{ id: 'rule-1', type: 'rule', beatId: 'beat-1', variables: { text: NEAR, clauseId: 'notes-2' }, sourceRefs: ['notes-2'] }],
  });
  expect(validateKnowledge(wrong).map(f => f.code)).toContain('clause_mismatch');
  const multi = project({
    shots: [{ id: 'rule-1', type: 'rule', beatId: 'beat-1', variables: { text: NEAR, clauseId: 'notes-2' }, sourceRefs: ['notes-1', 'notes-2'] }],
  });
  expect(validateKnowledge(multi).map(f => f.code)).not.toContain('clause_mismatch');
});
