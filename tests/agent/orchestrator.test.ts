import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { parseProject, type Project } from '../../src/schema/project';
import { writeProject } from '../../src/schema/io';
import { postToolUseHook, preToolUseHook } from '../../src/agent/hooks';
import { runStage, type AgentRunner } from '../../src/agent/orchestrator';
import { stagePrompt } from '../../src/agent/prompts';
import { writeViews } from '../../src/stages/views';

const SLUG = 't9-agent';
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

function fakeAgent(): { runner: AgentRunner; prompts: string[]; options: unknown[] } {
  const prompts: string[] = [];
  const options: unknown[] = [];
  const runner: AgentRunner = {
    query(prompt, opts) {
      prompts.push(prompt);
      options.push(opts);
      return (async function* () { yield { type: 'result', subtype: 'success' }; })();
    },
  };
  return { runner, prompts, options };
}

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  writeProject(SLUG, fixture());
});

test('test_post_tool_use_validator_failure_feeds_findings_back_to_agent', () => {
  const p = fixture();
  p.beats[0].narration = '走步就是中枢脚移动'.repeat(3);
  writeProject(SLUG, p);
  const result = postToolUseHook({
    hook_event_name: 'PostToolUse', tool_name: 'Write',
    tool_input: { file_path: `projects/${SLUG}/project.json` }, slug: SLUG,
  });
  expect(result).toMatchObject({ decision: 'block', feedback: expect.stringContaining('too_many_spoken_words') });
  expect(result.feedback).toContain('beat-1');
  writeProject(SLUG, fixture());
  expect(postToolUseHook({
    hook_event_name: 'PostToolUse', tool_name: 'Write',
    tool_input: { file_path: `projects/${SLUG}/project.json` }, slug: SLUG,
  }).decision).toBe('allow');
});

test('test_pre_tool_use_blocks_direct_compositions_write', () => {
  const event = {
    hook_event_name: 'PreToolUse' as const, tool_name: 'Write',
    tool_input: { file_path: `projects/${SLUG}/compositions/rule-1.html` }, slug: SLUG,
  };
  expect(preToolUseHook(event)).toMatchObject({ decision: 'block' });
  expect(preToolUseHook({ ...event, actor: 'studio' }).decision).toBe('allow');
  expect(preToolUseHook({ ...event, tool_input: { file_path: `projects/${SLUG}/project.json` } }).decision).toBe('allow');
});

test('test_stage_prompt_pins_one_idea_and_verbatim_sources', async () => {
  const { runner, prompts, options } = fakeAgent();
  await runStage('script', SLUG, runner);
  expect(prompts[0]).toContain('一个点');
  expect(prompts[0]).toContain('逐字');
  expect(stagePrompt('idea', fixture())).toContain('一个点');
  const opts = options[0] as Record<string, unknown>;
  expect(opts.model).toBe('claude-opus-5-5');
  expect(opts.thinking).toEqual({ type: 'adaptive' });
  expect(opts.includePartialMessages).toBe(true);
  expect(Object.keys(opts.hooks as object)).toEqual(expect.arrayContaining(['PreToolUse', 'PostToolUse']));
  expect(Object.keys(opts.agents as object)).toEqual(['clause-check', 'tactic-breakdown']);
  expect(readFileSync(join(dir, 'script.md'), 'utf8')).toContain('走步就是中枢脚移动');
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
