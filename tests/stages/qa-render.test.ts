import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { parseProject } from '../../src/schema/project';
import { writeProject } from '../../src/schema/io';
import { ApprovalError, setApproval } from '../../src/cli/approvals';
import { runQa } from '../../src/stages/qa';
import { runRender, verifyOutput } from '../../src/stages/render';
import type { CommandRunner } from '../../src/util/command';

const SLUG = 't11-qa';
const dir = join('projects', SLUG);

type Overrides = {
  check?: unknown;
  snapshot?: unknown;
  probe?: unknown;
  ffmpegCode?: number;
};

const ok = (stdout: string) => ({ stdout, stderr: '', code: 0 });

function fake(overrides: Overrides = {}): { runner: CommandRunner; calls: string[][] } {
  const calls: string[][] = [];
  const runner: CommandRunner = {
    async run(cmd, args) {
      calls.push(args);
      if (args.includes('check')) return ok(JSON.stringify(overrides.check ?? { ok: true }));
      if (args.includes('snapshot')) return ok(JSON.stringify(overrides.snapshot ?? { snapshots: [{ time: 1.5, path: 'frames/1.png' }] }));
      if (args.includes('render')) return ok('{"ok":true}');
      if (cmd === 'ffprobe') return ok(JSON.stringify(overrides.probe ?? { format: { duration: '4.5', size: '1234' }, streams: [{ codec_type: 'video' }] }));
      if (cmd === 'ffmpeg') return { stdout: '', stderr: '', code: overrides.ffmpegCode ?? 0 };
      return ok('{}');
    },
  };
  return { runner, calls };
}

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  writeProject(SLUG, parseProject({
    version: 1, slug: SLUG, meta: { title: '走步', category: 'rule' },
    narration: { audioRef: 'assets/narration.wav', duration: 4.5, transcript: { words: [] } },
    assets: [{ id: 'music-1', kind: 'music', path: 'assets/music.wav', status: 'validated', provenance: 'local-only' }],
  }));
  mkdirSync(dir, { recursive: true });
});

test('test_browser_skipped_is_not_a_pass', async () => {
  const { runner, calls } = fake({ check: { ok: true, browserSkipped: true } });
  const report = await runQa(SLUG, runner);
  expect(report.ok).toBe(false);
  expect(report.findings.map(f => f.code)).toContain('browser_skipped');
  expect(calls.some(c => c.includes('check') && c.includes('--json') && c.includes('--caption-zone'))).toBe(true);
});

test('test_render_refused_before_preview_approval', async () => {
  const { runner, calls } = fake();
  await expect(runRender(SLUG, 'draft', runner)).rejects.toBeInstanceOf(ApprovalError);
  expect(calls.some(c => c.includes('render'))).toBe(false);
  for (const gate of ['idea', 'script', 'storyboard', 'materials', 'preview'] as const) setApproval(SLUG, gate);
  const result = await runRender(SLUG, 'delivery', runner);
  expect(result).toMatchObject({ output: 'out.mp4', duration: 4.5 });
  expect(calls.some(c => c.includes('render') && c.includes('--quality') && c.includes('delivery'))).toBe(true);
});

test('test_check_errors_reach_fix_loop_with_selectors', async () => {
  const { runner } = fake({ check: {
    ok: false,
    errors: [{ code: 'contrast_too_low', message: '对比度不足', selector: '#rule-1', file: 'compositions/rule-1.html', time: 2.5 }],
  } });
  const report = await runQa(SLUG, runner);
  expect(report.ok).toBe(false);
  expect(report.findings[0].ref).toContain('#rule-1');
  expect(report.findings[0].message).toContain('对比度不足');
  expect(readFileSync(join(dir, 'REVIEW.md'), 'utf8')).toContain('#rule-1');
});

test('test_ffprobe_duration_mismatch_fails', async () => {
  const { runner } = fake({ probe: { format: { duration: '6.0', size: '1234' }, streams: [{ codec_type: 'video' }] } });
  await expect(verifyOutput(join(dir, 'out.mp4'), 4.5, runner)).rejects.toThrow(/4\.5.*6\.0|6\.0.*4\.5/);
  const good = fake();
  await expect(verifyOutput(join(dir, 'out.mp4'), 4.5, good.runner)).resolves.toBeUndefined();
  const empty = fake({ probe: { format: { duration: '4.5', size: '0' }, streams: [] } });
  await expect(verifyOutput(join(dir, 'out.mp4'), 4.5, empty.runner)).rejects.toThrow(/空|empty/);
});

test('test_snapshot_review_writes_review_md', async () => {
  const { runner, calls } = fake({ snapshot: {
    snapshots: [{ time: 1.5, path: 'frames/1.png' }, { time: 3, path: 'frames/2.png' }],
  } });
  const report = await runQa(SLUG, runner);
  expect(report.snapshots).toEqual(['frames/1.png', 'frames/2.png']);
  expect(calls.some(c => c.includes('snapshot') && c.includes('--review'))).toBe(true);
  const review = readFileSync(join(dir, 'REVIEW.md'), 'utf8');
  expect(review).toContain('1.50s');
  expect(review).toContain('frames/1.png');
});
