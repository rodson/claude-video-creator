import { expect, test } from 'vitest';
import { parseProject, type Project } from '../../src/schema/project';
import { validateKnowledge } from '../../src/validators/knowledge';
import { validateScript } from '../../src/validators/script';
import { validateStoryboard } from '../../src/validators/storyboard';

function project(overrides: Record<string, unknown> = {}): Project {
  return parseProject({
    version: 1,
    slug: 'rules',
    meta: { title: '走步', category: 'rule' },
    beats: [{ id: 'beat-1', narration: '走步就是中枢脚移动', onScreenText: '走步' }],
    shots: [{ id: 'caption-1', type: 'caption', beatId: 'beat-1', start: 0, duration: 5, variables: { text: '走步' } }],
    ...overrides,
  });
}

const codes = (findings: { code: string }[]) => findings.map(f => f.code);

test('test_19_spoken_words_per_beat', () => {
  const ok = project({ beats: [{ id: 'beat-1', narration: '走步就是中枢脚移动'.repeat(2) + '接', onScreenText: '走步' }] });
  expect(codes(validateScript(ok))).not.toContain('too_many_spoken_words');
  const tooLong = project({ beats: [{ id: 'beat-1', narration: '走步就是中枢脚移动'.repeat(3), onScreenText: '走步' }] });
  const findings = validateScript(tooLong);
  expect(codes(findings)).toContain('too_many_spoken_words');
  expect(findings.find(f => f.code === 'too_many_spoken_words')?.beatId).toBe('beat-1');
});

test('test_caption_text_hold_0_5_plus_0_3_per_word', () => {
  const p = project({
    shots: [{
      id: 'caption-1', type: 'caption', beatId: 'beat-1', start: 0, duration: 1,
      wordsOnScreen: 7, variables: { text: '中枢脚移动规则' },
    }],
  });
  const findings = validateStoryboard(p);
  expect(codes(findings)).toContain('text_hold_too_short');
  expect(findings.find(f => f.code === 'text_hold_too_short')?.message).toContain('2.6');
});

test('test_storyboard_variable_schema_and_safe_zone_numbers', () => {
  const boundary = (v: Record<string, unknown>) => project({
    shots: [{
      id: 'rule-1', type: 'rule', beatId: 'beat-1', start: 0, duration: 5,
      wordsOnScreen: 2, variables: { text: '走步', ...v },
    }],
  });
  const pass = codes(validateStoryboard(boundary({ heroFraction: 0.4, titleSafe: 0.8, actionSafe: 0.9 })));
  expect(pass).not.toContain('hero_too_small');
  expect(pass).not.toContain('outside_title_safe');
  expect(pass).not.toContain('outside_action_safe');
  const fail = codes(validateStoryboard(boundary({ heroFraction: 0.39, titleSafe: 0.81, actionSafe: 0.91 })));
  expect(fail).toEqual(expect.arrayContaining(['hero_too_small', 'outside_title_safe', 'outside_action_safe']));
  expect(codes(validateStoryboard(boundary({})))).toContain('variable_schema');
});

test('test_rule_clause_verbatim_match_exact_entry', () => {
  const refs = [
    { id: 'notes-1', text: '走步：中枢脚不得移动', source: 'notes.txt:1' },
    { id: 'notes-2', text: '走步：中枢脚可以移动', source: 'notes.txt:2' },
  ];
  const shot = (text: string, ids: string[]) => [{
    id: 'rule-1', type: 'rule', beatId: 'beat-1', start: 0, duration: 5,
    variables: { text }, sourceRefs: ids,
  }];
  const verbatim = validateKnowledge(project({ sourceRefs: refs, shots: shot('走步：中枢脚可以移动', ['notes-2']) }));
  expect(codes(verbatim)).not.toContain('clause_mismatch');
  expect(codes(verbatim)).not.toContain('missing_source_ref');
  const paraphrased = validateKnowledge(project({ sourceRefs: refs, shots: shot('走步：中枢脚能够移动', ['notes-2']) }));
  expect(codes(paraphrased)).toContain('clause_mismatch');
  expect(paraphrased.find(f => f.code === 'clause_mismatch')?.message).toContain('notes-2');
  expect(codes(validateKnowledge(project({ sourceRefs: refs, shots: shot('走步', []) })))).toContain('missing_source_ref');
  expect(codes(validateKnowledge(project({ sourceRefs: refs, shots: shot('走步', ['notes-404']) })))).toContain('missing_source_ref');
});
