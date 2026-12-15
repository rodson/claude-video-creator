import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { parseProject, type Project } from '../../src/schema/project';
import { readProject, writeProject } from '../../src/schema/io';
import { compileAll, compileProject } from '../../src/stages/compile';
import {
  ConflictError,
  applyTimelineDiff,
  applyTimelineEdits,
  parseTimelineJson,
  syncFromStudio,
  undoTimelineEdits,
} from '../../src/stages/catchup';
import type { CommandRunner } from '../../src/util/command';

const SLUG = 't8-catchup';
const dir = join('projects', SLUG);
const scene = (id: string) => join(dir, 'compositions', `${id}.html`);

function fixture(): Project {
  return parseProject({
    version: 1,
    slug: SLUG,
    meta: { title: '走步', category: 'rule' },
    beats: [
      { id: 'beat-1', narration: '走步就是中枢脚移动', onScreenText: '走步' },
      { id: 'beat-2', narration: '例如接球', onScreenText: '接球' },
    ],
    narration: {
      audioRef: 'assets/narration.wav', duration: 5,
      transcript: { words: [
        { text: '走步', start: 0, end: 0.6 }, { text: '就是', start: 0.6, end: 1.2 },
        { text: '中枢脚', start: 1.2, end: 2 }, { text: '移动', start: 2, end: 2.8 },
        { text: '例如', start: 2.8, end: 3.4 }, { text: '接球', start: 3.4, end: 4 },
      ] },
    },
    shots: [
      { id: 'rule-1', type: 'rule', beatId: 'beat-1', variables: { text: '走步', clauseId: 'notes-1' }, sourceRefs: ['notes-1'] },
      { id: 'caption-1', type: 'caption', beatId: 'beat-2', variables: { text: '接球' } },
    ],
  });
}

/** Studio hand-edit: add a locked caption element with its own text and timing. */
function studioEdit(p: Project): string {
  const generated = compileAll(p)['compositions/rule-1.html'];
  return generated.replace(
    /(<div class="rule-1-text" id=")rule-1-text("[^>]*)(>)走步(<\/div>)/,
    '$1rule-caption$2 data-start="2" data-duration="4.5" data-studio-edited="1"$3中枢脚不得移动$4',
  );
}

function element(html: string, id: string): { tag: string; body: string } {
  const m = html.match(new RegExp(`(<([a-zA-Z][\\w-]*)[^>]*\\bid="${id}"[^>]*>)([\\s\\S]*?)<\\/\\2>`));
  return { tag: m?.[1] ?? '', body: m?.[3] ?? '' };
}

function fakeRunner(overrides: Record<string, unknown> = {}): { runner: CommandRunner; calls: string[][] } {
  const calls: string[][] = [];
  const ok = (stdout = '') => ({ stdout, stderr: '', code: 0 });
  const runner: CommandRunner = {
    async run(_cmd, args) {
      calls.push(args);
      const a = args[0] === 'hyperframes' ? args.slice(1) : args;
      if (a.includes('catch-up')) return ok(JSON.stringify(overrides.catchup ?? { ok: true }));
      if (a[0] === 'history' && a.includes('--since')) return ok(JSON.stringify(overrides.history ?? { edited: ['compositions/rule-1.html'] }));
      if (a[0] === 'timeline' && a.includes('--plan')) return ok(JSON.stringify(overrides.plan ?? { id: 'plan-1', steps: [] }));
      if (a[0] === 'timeline' && a[1] === 'apply') return ok(JSON.stringify(overrides.receipt ?? { id: 'receipt-1', undo: 'timeline undo receipt.json' }));
      if (a[0] === 'timeline' && a[1] === 'undo') return ok('{"ok":true}');
      if (a[0] === 'timeline') return ok(JSON.stringify(overrides.timeline ?? {
        clips: [{ id: 'rule-1', absStart: 2, absEnd: 6.5, file: 'compositions/rule-1.html' }],
      }));
      return ok('{}');
    },
  };
  return { runner, calls };
}

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  writeProject(SLUG, fixture());
  mkdirSync(join(dir, 'compositions'), { recursive: true });
  writeFileSync(scene('rule-1'), studioEdit(fixture()), 'utf8');
});

test('test_manual_values_round_trip_into_shots_and_timeline', () => {
  const p = fixture();
  const timeline = parseTimelineJson({ clips: [{ id: 'rule-1', absStart: 2, absEnd: 6.5, file: 'compositions/rule-1.html' }] });
  const out = applyTimelineDiff(p, timeline, new Map([[ 'compositions/rule-1.html', studioEdit(p) ]]));
  expect(out.shots.find(s => s.id === 'rule-1')!.duration).toBe(4.5);
  expect(out.shots.find(s => s.id === 'rule-1')!.start).toBe(2);
  expect(out.timeline!.duration).toBe(p.narration!.duration);
  expect(out.manualOverrides).toEqual([{ id: 'rule-caption', reason: 'studio-edit' }]);
  expect(out.timeline!.clips.find(c => c.id === 'rule-1')!.duration).toBe(4.5);
});

test('test_locked_id_survives_beat_reorder', async () => {
  const { runner } = fakeRunner();
  const synced = await syncFromStudio(SLUG, runner);
  expect(synced.manualOverrides).toEqual([{ id: 'rule-caption', reason: 'studio-edit' }]);
  const before = element(readFileSync(scene('rule-1'), 'utf8'), 'rule-caption');
  expect(before.body).toBe('中枢脚不得移动');
  // Narrative reorder: shots reordered and one added, ids unchanged.
  const reordered = readProject(SLUG);
  reordered.shots = [
    reordered.shots[1],
    { ...reordered.shots[0] },
    parseProject({ version: 1, slug: SLUG, shots: [{ id: 'board-1', type: 'board', beatId: 'beat-2', variables: { playerNumbers: [1, 2, 3, 4, 5] } }] }).shots[0],
  ];
  writeProject(SLUG, reordered);
  const result = compileProject(SLUG, { only: ['rule-1'] });
  expect(result.files).toContain('compositions/rule-1.html');
  const after = element(readFileSync(scene('rule-1'), 'utf8'), 'rule-caption');
  expect(after.tag).toBe(before.tag);
  expect(after.body).toBe(before.body);
  expect(after.tag).toContain('data-start="2"');
  expect(after.tag).toContain('data-duration="4.5"');
});

test('test_catch_up_conflict_requires_override', async () => {
  const diff = '--- a/compositions/rule-1.html\n+++ b/compositions/rule-1.html\n@@ -1 +1 @@\n-走步\n+中枢脚不得移动';
  const { runner, calls } = fakeRunner({ catchup: { ok: false, conflict: true, diff } });
  let caught: unknown;
  try { await syncFromStudio(SLUG, runner); } catch (err) { caught = err; }
  expect(caught).toBeInstanceOf(ConflictError);
  expect((caught as ConflictError).message).toContain('--override');
  expect((caught as ConflictError).diff).toContain('+++ b/compositions/rule-1.html');
  expect(calls.some(c => c.includes('history') && c.includes('begin'))).toBe(true);
  const withOverride = fakeRunner({ catchup: { ok: true } });
  const out = await syncFromStudio(SLUG, withOverride.runner, { override: true });
  expect(out.manualOverrides).toEqual([{ id: 'rule-caption', reason: 'studio-edit' }]);
  expect(withOverride.calls.some(c => c.includes('--override'))).toBe(true);
});

test('test_timeline_edit_plan_then_apply_and_undo', async () => {
  const { runner, calls } = fakeRunner();
  const { receipt } = await applyTimelineEdits(SLUG, [
    { verb: 'move', ref: '#rule-1', to: 3 },
    { verb: 'trim', ref: '#caption-1', to: 4 },
  ], runner);
  expect(receipt).toMatchObject({ id: 'receipt-1' });
  expect(JSON.parse(readFileSync(join(dir, 'receipt.json'), 'utf8'))).toMatchObject({ id: 'receipt-1' });
  const planCall = calls.find(c => c.includes('--plan'));
  expect(planCall).toContain('--json');
  expect(calls.findIndex(c => c.includes('--plan'))).toBeLessThan(calls.findIndex(c => c.includes('apply')));
  expect(calls.some(c => c.includes('history') && c.includes('end'))).toBe(true);
  await undoTimelineEdits(SLUG, runner);
  expect(calls.some(c => c.includes('timeline') && c.includes('undo') && c.some(a => a.includes('receipt.json')))).toBe(true);
});
