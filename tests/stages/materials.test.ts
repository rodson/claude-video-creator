import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseProject } from '../../src/schema/project';
import { writeProject } from '../../src/schema/io';
import { deriveMaterialRequest, writeMaterialRequest } from '../../src/stages/materials';

const p = parseProject({
  version: 1,
  slug: 'walking',
  meta: { title: '走步规则', category: 'rule', language: 'zh-CN', width: 1920, height: 1080, fps: 30 },
  beats: [
    { id: 'beat-1', narration: '走步就是中枢脚移动', onScreenText: '走步' },
    { id: 'beat-2', narration: '接球后先落中枢脚', onScreenText: '接球' },
  ],
  shots: [
    {
      id: 'demo-1', type: 'demo', beatId: 'beat-1', mediaRef: 'demo-walking.mp4',
      variables: { src: 'assets/demo-walking.mp4' },
      annotations: [{ camera: '侧面 45°', angle: '低机位', repetitions: 3, recordAudio: false }],
    },
    { id: 'rule-1', type: 'rule', beatId: 'beat-2', variables: { text: '走步', clauseId: 'notes-1' }, sourceRefs: ['notes-1'] },
  ],
  sourceRefs: [{ id: 'notes-1', text: '走步：中枢脚不得移动', source: 'notes.txt:1' }],
});

test('test_request_contains_one_continuous_narration_and_demo_specs', () => {
  const items = deriveMaterialRequest(p).items;
  expect(items.filter(i => i.kind === 'narration')).toHaveLength(1);
  expect(items.find(i => i.kind === 'narration')!.spec).toContain('一次录完');
  expect(items.some(i => i.kind === 'demo' && /机位|角度|最短时长|分辨率|帧率/.test(i.spec))).toBe(true);
  writeProject('t4-materials', p);
  expect(writeMaterialRequest('t4-materials').items).toEqual(items);
  expect(JSON.parse(readFileSync('projects/t4-materials/material-request.json', 'utf8')).items).toEqual(items);
});

test('test_request_marks_music_sfx_optional_with_provenance', () => {
  const optional = deriveMaterialRequest(p).items.filter(i => i.kind === 'music' || i.kind === 'sfx');
  expect(optional.length).toBeGreaterThanOrEqual(2);
  expect(optional.every(i => !i.required && i.provenance)).toBe(true);
  expect(optional.every(i => i.provenance === 'local-only')).toBe(true);
});

test('test_rule_category_requires_notes_entry', () => {
  const item = deriveMaterialRequest(p).items.find(i => i.kind === 'knowledge');
  expect(item!.required).toBe(true);
  expect(item!.spec).toContain('notes-1');
});
