import { expect, test } from 'vitest';
import { PROJECT_ROOT, parseProject } from '../../src/schema/project';
import { readProject, writeProject } from '../../src/schema/io';

const valid = {
  version: 1,
  slug: 't1',
  meta: {
    title: '走步规则',
    category: 'rule',
    audience: '篮球初学者',
    language: 'zh-CN',
    width: 1920,
    height: 1080,
    fps: 30,
    targetDuration: 50,
  },
  idea: { point: '中枢脚', clarifications: [] },
  beats: [
    { id: 'beat-1', narration: '走步', onScreenText: '走步', sourceRefs: ['notes-1'] },
  ],
  shots: [
    {
      id: 'rule-1',
      type: 'rule',
      template: 'rule',
      beatId: 'beat-1',
      variables: { text: '走步' },
      sourceRefs: ['notes-1'],
    },
  ],
  assets: [],
  sourceRefs: [{ id: 'notes-1', text: '走步', source: 'my-notes' }],
  manualOverrides: [{ id: 'rule-caption', reason: 'studio-edit' }],
  approvals: { idea: true, script: false, storyboard: false, materials: false, preview: false },
};

test('test_parse_project_accepts_typed_shots_and_rejects_unknown_shot_type', () => {
  expect(parseProject(valid).meta).toMatchObject({ language: 'zh-CN', width: 1920, height: 1080, fps: 30 });
  expect(parseProject(valid).shots[0].type).toBe('rule');
  const withType = (type: string) => ({ ...valid, shots: [{ ...valid.shots[0], type }] });
  expect(() => parseProject(withType('foobar'))).toThrow(/shot/);
});

test('test_read_write_project_round_trips_manual_overrides', () => {
  expect(PROJECT_ROOT).toBe('projects');
  writeProject('t1-schema', parseProject(valid));
  expect(readProject('t1-schema').manualOverrides).toEqual([{ id: 'rule-caption', reason: 'studio-edit' }]);
});
