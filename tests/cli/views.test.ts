import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { parseProject, type Project } from '../../src/schema/project';
import { writeProject } from '../../src/schema/io';
import { writeViews } from '../../src/stages/views';

const SLUG = 't1-views';
const dir = join('projects', SLUG);

function fixture(): Project {
  return parseProject({
    version: 1,
    slug: SLUG,
    meta: { title: '走步', category: 'rule' },
    idea: { point: '中枢脚' },
    beats: [{ id: 'beat-1', narration: '走步就是中枢脚移动', onScreenText: '走步' }],
    shots: [{ id: 'rule-1', type: 'rule', beatId: 'beat-1', start: 0, duration: 4, variables: { text: '走步：中枢脚不得移动', clauseId: 'notes-1' }, sourceRefs: ['notes-1'] }],
    sourceRefs: [{ id: 'notes-1', text: '走步：中枢脚不得移动', source: 'notes.txt:1' }],
  });
}

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  writeProject(SLUG, fixture());
});

test('test_views_are_generated_from_project_json_only', () => {
  writeViews(SLUG);
  const script = readFileSync(join(dir, 'script.md'), 'utf8');
  const storyboard = readFileSync(join(dir, 'storyboard.md'), 'utf8');
  writeViews(SLUG);
  expect(readFileSync(join(dir, 'script.md'), 'utf8')).toBe(script);
  expect(readFileSync(join(dir, 'storyboard.md'), 'utf8')).toBe(storyboard);
  const changed = fixture();
  changed.beats[0].narration = '接球后先确立中枢脚';
  writeProject(SLUG, changed);
  writeViews(SLUG);
  expect(readFileSync(join(dir, 'script.md'), 'utf8')).not.toBe(script);
  expect(readFileSync(join(dir, 'script.md'), 'utf8')).toContain('接球后先确立中枢脚');
  writeProject(SLUG, fixture());
  writeViews(SLUG);
  expect(readFileSync(join(dir, 'script.md'), 'utf8')).toBe(script);
  expect(readFileSync(join(dir, 'storyboard.md'), 'utf8')).toBe(storyboard);
});
