import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { parseProject, type Project } from '../../src/schema/project';
import { writeProject } from '../../src/schema/io';
import { HookInputError, runHook } from '../../src/cli/hook';

const SLUG = 't1-hooks';
const dir = join('projects', SLUG);

function fixture(): Project {
  return parseProject({
    version: 1,
    slug: SLUG,
    meta: { title: '走步', category: 'rule' },
    beats: [{ id: 'beat-1', narration: '走步就是中枢脚移动'.repeat(3), onScreenText: '走步' }],
    shots: [{ id: 'rule-1', type: 'rule', beatId: 'beat-1', duration: 4, variables: { text: '走步：中枢脚不得移动', clauseId: 'notes-1' }, sourceRefs: ['notes-1'] }],
    sourceRefs: [{ id: 'notes-1', text: '走步：中枢脚不得移动', source: 'notes.txt:1' }],
  });
}

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  writeProject(SLUG, fixture());
});

test('test_hook_adapter_emits_post_tool_use_block_json', () => {
  const out = JSON.parse(runHook('PostToolUse', JSON.stringify({ tool_name: 'Write', tool_input: { file_path: `projects/${SLUG}/project.json` } })));
  expect(out.decision).toBe('block');
  expect(out.hookSpecificOutput).toMatchObject({ hookEventName: 'PostToolUse', additionalContext: expect.stringContaining('too_many_spoken_words') });
});

test('test_hook_adapter_accepts_tool_response_filepath', () => {
  const out = JSON.parse(runHook('PostToolUse', JSON.stringify({ tool_name: 'Write', tool_response: { filePath: `projects/${SLUG}/project.json` } })));
  expect(out.decision).toBe('block');
  expect(out.hookSpecificOutput).toMatchObject({ hookEventName: 'PostToolUse', additionalContext: expect.stringContaining('too_many_spoken_words') });
});

test('test_hook_adapter_emits_pre_tool_use_deny', () => {
  const out = JSON.parse(runHook('PreToolUse', JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: `projects/${SLUG}/compositions/rule-1.html` } })));
  expect(out.hookSpecificOutput).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' });
  expect(runHook('PreToolUse', JSON.stringify({ tool_name: 'Write', tool_input: { file_path: `projects/${SLUG}/project.json` } }))).toBe('{}');
});

test('test_hook_adapter_rejects_invalid_stdin', () => {
  expect(() => runHook('PostToolUse', 'not-json')).toThrow(HookInputError);
  expect(() => runHook('PostToolUse', JSON.stringify({ tool_name: 'Write' }))).toThrow(HookInputError);
});
