import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { parseProject, type Project } from '../../src/schema/project';
import { readProject } from '../../src/schema/io';
import { initProject } from '../../src/cli/init';
import { baselinePath, planRevise, readBaseline, ReviseBaselineError, writeBaseline } from '../../src/cli/revise';

const SLUG = 't1-revise';
const dir = join('projects', SLUG);

function fixture(): Project {
  return parseProject({
    version: 1,
    slug: SLUG,
    beats: [{ id: 'beat-1', narration: '走步就是中枢脚移动', onScreenText: '走步' }, { id: 'beat-2', narration: '接球后先确立中枢脚' }],
    shots: [
      { id: 'rule-1', type: 'rule', beatId: 'beat-1', variables: { text: '走步：中枢脚不得移动' } },
      { id: 'rule-2', type: 'rule', beatId: 'beat-2', variables: { text: '接球后先确立中枢脚' } },
      { id: 'caption-1', type: 'caption', beatId: 'beat-2', variables: { text: '中枢脚' } },
    ],
  });
}

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test('test_plan_revise_marks_structural_changes', () => {
  const baseline = fixture();
  const beatsChanged = structuredClone(baseline);
  beatsChanged.beats[0].narration = '走步就是中枢脚非法移动';
  expect(planRevise(baseline, beatsChanged)).toEqual({ structural: true, only: undefined, staleSceneIds: [] });

  const idsChanged = structuredClone(baseline);
  idsChanged.shots = idsChanged.shots.filter(s => s.id !== 'rule-2');
  const plan = planRevise(baseline, idsChanged);
  expect(plan.structural).toBe(true);
  expect(plan.only).toBeUndefined();
  expect(plan.staleSceneIds).toContain('rule-2');
});

test('test_plan_revise_includes_downstream_shots', () => {
  const baseline = fixture();
  const changed = structuredClone(baseline);
  changed.shots[1].variables.text = '条文编号已改';
  expect(planRevise(baseline, changed)).toEqual({
    structural: false, only: ['rule-2', 'caption-1'], staleSceneIds: [],
  });
  expect(planRevise(baseline, structuredClone(baseline)).only).toEqual([]);
});

test('test_read_baseline_rejects_missing_or_mismatched_slug', () => {
  expect(baselinePath(SLUG)).toBe(join('projects', SLUG, '.revise-baseline.json'));
  expect(() => readBaseline(SLUG)).toThrow(ReviseBaselineError);
  expect(() => readBaseline(SLUG)).toThrow(/catch-up/);
  writeBaseline(SLUG, parseProject({ version: 1, slug: 'other-slug' }));
  expect(() => readBaseline(SLUG)).toThrow(ReviseBaselineError);
  const own = parseProject({ version: 1, slug: SLUG });
  writeBaseline(SLUG, own);
  expect(readBaseline(SLUG)).toEqual(own);
});

test('test_init_project_writes_skeleton_and_refuses_overwrite', () => {
  const p = initProject(SLUG, { category: 'tactic', title: '战术' });
  expect(p).toMatchObject({ slug: SLUG, meta: { category: 'tactic', title: '战术' } });
  expect(readProject(SLUG)).toEqual(p);
  expect(() => initProject(SLUG)).toThrow();
});
