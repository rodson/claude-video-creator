import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { parseProject, type Project } from '../../src/schema/project';
import { readProject, writeProject } from '../../src/schema/io';
import { compileAll, compileProject } from '../../src/stages/compile';
import { compileTimeline } from '../../src/stages/timing';
import { renderSpec } from '../../src/stages/spec';

const SLUG = 't7-compile';
const words = [
  { text: '走步', start: 0, end: 0.6 },
  { text: '就是', start: 0.6, end: 1.2 },
  { text: '中枢脚', start: 1.2, end: 2 },
  { text: '移动', start: 2, end: 2.8 },
  { text: '例如', start: 2.8, end: 3.4 },
  { text: '接球', start: 3.4, end: 4 },
];

function fixture(): Project {
  return parseProject({
    version: 1,
    slug: SLUG,
    meta: { title: '走步规则', category: 'rule' },
    beats: [
      { id: 'beat-1', narration: '走步就是中枢脚移动', onScreenText: '走步' },
      { id: 'beat-2', narration: '例如接球', onScreenText: '接球' },
    ],
    narration: { audioRef: 'assets/narration.wav', duration: 4.5, transcript: { words } },
    shots: [
      { id: 'title-1', type: 'title', beatId: 'beat-1', variables: { text: '走步规则' } },
      { id: 'rule-1', type: 'rule', beatId: 'beat-1', variables: { text: '走步', clauseId: 'notes-1' }, sourceRefs: ['notes-1'] },
      { id: 'caption-1', type: 'caption', beatId: 'beat-2', variables: { text: '接球' } },
    ],
    sourceRefs: [{ id: 'notes-1', text: '走步：中枢脚不得移动', source: 'notes.txt:1' }],
    manualOverrides: [{ id: 'rule-1-text', reason: 'studio-edit' }],
  });
}

const dir = join('projects', SLUG);
const scene = (id: string) => join(dir, 'compositions', `${id}.html`);

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  writeProject(SLUG, fixture());
});

test('test_compile_is_byte_identical_on_repeat', () => {
  const p = compileTimeline(fixture());
  expect(compileAll(p)).toEqual(compileAll(p));
  const files = compileAll(p);
  expect(Object.keys(files)).toEqual(expect.arrayContaining(['index.html', 'compositions/rule-1.html', 'rule-1.motion.json', 'SPEC.md']));
  expect(files['index.html']).toContain('data-duration="4.5"');
  expect(files['index.html']).toContain('data-composition-variables');
  expect(files['index.html']).toContain('data-composition-id="rule-1"');
  expect(files['SPEC.md']).toBe(renderSpec(p));
  expect(JSON.parse(files['rule-1.motion.json']).duration).toBe(p.shots[1].duration);
});

test('test_surgical_patch_rewrites_only_affected_scene_files', () => {
  compileProject(SLUG);
  const before = readFileSync(scene('caption-1'), 'utf8');
  const result = compileProject(SLUG, { only: ['rule-1'] });
  expect(result.files).toContain('compositions/rule-1.html');
  expect(result.files).not.toContain('compositions/caption-1.html');
  expect(result.files).not.toContain('compositions/title-1.html');
  expect(readFileSync(scene('caption-1'), 'utf8')).toBe(before);
});

function element(html: string, id: string): { tag: string; body: string } {
  const m = html.match(new RegExp(`(<([a-zA-Z][\\w-]*)[^>]*\\bid="${id}"[^>]*>)([\\s\\S]*?)<\\/\\2>`));
  return { tag: m?.[1] ?? '', body: m?.[3] ?? '' };
}

test('test_manual_override_ids_untouched', () => {
  compileProject(SLUG);
  const path = scene('rule-1');
  const original = readFileSync(path, 'utf8');
  const edited = original
    .replace(/(<div[^>]*\bid="rule-1-text"[^>]*)(>)/, '$1 data-studio-edited="1"$2')
    .replace(/(id="rule-1-text"[^>]*>)走步(<\/div>)/, '$1中枢脚不得移动$2');
  expect(edited).not.toBe(original);
  writeFileSync(path, edited, 'utf8');
  compileProject(SLUG, { only: ['rule-1'] });
  const after = readFileSync(path, 'utf8');
  expect(element(after, 'rule-1-text').tag).toBe(element(edited, 'rule-1-text').tag);
  expect(element(after, 'rule-1-text').body).toBe(element(edited, 'rule-1-text').body);
});

test('test_root_duration_equals_narration_duration', () => {
  const result = compileProject(SLUG);
  expect(result.rootDuration).toBe(readProject(SLUG).narration!.duration);
  expect(readFileSync(join(dir, 'index.html'), 'utf8')).toContain(`data-duration="${result.rootDuration}"`);
});
