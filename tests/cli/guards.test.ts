import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { parseProject, type Project } from '../../src/schema/project';
import { writeProject } from '../../src/schema/io';
import { postToolUseHook, preToolUseHook, slugOf } from '../../src/cli/guards';

const SLUG = 't1-guards';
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

function postEvent(): Parameters<typeof postToolUseHook>[0] {
  return {
    hook_event_name: 'PostToolUse', tool_name: 'Write',
    tool_input: { file_path: `projects/${SLUG}/project.json` }, slug: SLUG,
  };
}

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  writeProject(SLUG, fixture());
});

test('test_post_tool_use_validator_failure_feeds_findings_back_to_agent', () => {
  const p = fixture();
  p.beats[0].narration = '走步就是中枢脚移动'.repeat(3);
  writeProject(SLUG, p);
  const result = postToolUseHook(postEvent());
  expect(result).toMatchObject({ decision: 'block', feedback: expect.stringContaining('too_many_spoken_words') });
  expect(result.feedback).toContain('beat-1');
  writeProject(SLUG, fixture());
  expect(postToolUseHook(postEvent()).decision).toBe('allow');
});

test('test_pre_tool_use_blocks_direct_compositions_write', () => {
  const event = {
    hook_event_name: 'PreToolUse' as const, tool_name: 'Write',
    tool_input: { file_path: `projects/${SLUG}/compositions/rule-1.html` }, slug: SLUG,
  };
  expect(preToolUseHook(event)).toMatchObject({ decision: 'block' });
  expect(preToolUseHook({ ...event, tool_input: { file_path: `projects/${SLUG}/project.json` } }).decision).toBe('allow');
});

test('test_slug_of_absolute_claude_code_path_extracts_slug', () => {
  expect(slugOf({ hook_event_name: 'PostToolUse', tool_name: 'Write',
    tool_input: { file_path: `/Users/rodson/rodsoncode/claude-video-creator/projects/t1-guards/project.json` } })).toBe('t1-guards');
});

test('test_stage_filter_skips_unrepairable_findings', () => {
  const early = fixture();
  early.shots[0].duration = undefined;
  early.shots[0].sourceRefs = [];
  early.sourceRefs = [];
  writeProject(SLUG, early);
  const beforeNotes = postToolUseHook(postEvent());
  expect(beforeNotes.decision).toBe('allow');
  expect(beforeNotes.feedback ?? '').not.toContain('text_hold_too_short');
  expect(beforeNotes.feedback ?? '').not.toContain('missing_source_ref');

  const imported = fixture();
  imported.shots[0].duration = undefined;
  imported.shots[0].variables.text = '中枢脚可以移动';
  writeProject(SLUG, imported);
  const afterNotes = postToolUseHook(postEvent());
  expect(afterNotes.decision).toBe('block');
  expect(afterNotes.feedback).toContain('clause_mismatch');
  expect(afterNotes.feedback).not.toContain('text_hold_too_short');
});
