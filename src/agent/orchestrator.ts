import { join } from 'node:path';
import { query, type Options } from '@anthropic-ai/claude-agent-sdk';
import { PROJECT_ROOT } from '../schema/project.js';
import { readProject } from '../schema/io.js';
import { deriveMaterialRequest } from '../stages/materials.js';
import { compileProject } from '../stages/compile.js';
import { syncFromStudio } from '../stages/catchup.js';
import { writeViews } from '../stages/views.js';
import type { CommandRunner } from '../util/command.js';
import { postToolUseHook, preToolUseHook, type HookEvent, type HookResult } from './hooks.js';
import { MODEL, SYSTEM_PROMPT, revisePrompt, stagePrompt } from './prompts.js';

export type Stage = 'idea' | 'script' | 'storyboard' | 'materials';

export type AgentRunner = {
  query(prompt: string, options: unknown): AsyncIterable<unknown>;
};

/** Real SDK driver: query({prompt, options}) with pinned model, adaptive thinking and streaming. */
export const defaultAgentRunner: AgentRunner = {
  query: (prompt, options) => query({ prompt, options: options as Options }) as AsyncIterable<unknown>,
};

function toSdkHook(result: HookResult, eventName: 'PreToolUse' | 'PostToolUse'): object {
  if (result.decision === 'block') {
    return {
      hookSpecificOutput: {
        hookEventName: eventName,
        ...(eventName === 'PreToolUse' ? { permissionDecision: 'deny' } : {}),
        permissionDecisionReason: result.reason,
        additionalContext: result.feedback,
      },
    };
  }
  return { hookSpecificOutput: { hookEventName: eventName, ...(eventName === 'PreToolUse' ? { permissionDecision: 'allow' } : {}) } };
}

const sdkHook = (fn: (event: HookEvent) => HookResult, eventName: 'PreToolUse' | 'PostToolUse') =>
  async (input: unknown) => toSdkHook(fn(input as HookEvent), eventName);

/** Options for a resumable, streaming session; subagents limited to the two allowed jobs. */
export function sdkOptions(slug: string, sessionId?: string): Record<string, unknown> {
  return {
    model: MODEL,
    thinking: { type: 'adaptive' },
    includePartialMessages: true,
    systemPrompt: SYSTEM_PROMPT,
    cwd: join(PROJECT_ROOT, slug),
    settingSources: ['project'],
    allowedTools: ['Read', 'Write', 'Edit', 'Bash'],
    ...(sessionId ? { resume: sessionId } : {}),
    hooks: {
      PreToolUse: [{ matcher: 'Write|Edit|MultiEdit', hooks: [sdkHook(preToolUseHook, 'PreToolUse')] }],
      PostToolUse: [{ matcher: 'Write|Edit|MultiEdit', hooks: [sdkHook(postToolUseHook, 'PostToolUse')] }],
    },
    agents: {
      'clause-check': {
        description: '查证用户讲义中的具体条目编号与原文，供规则镜头引用',
        prompt: '只从 knowledge/ 与 project.json 的 sourceRefs 精确取条目，逐字回报原文，不查网络、不改写条文。',
        tools: ['Read', 'Grep'],
      },
      'tactic-breakdown': {
        description: '把战术跑位拆成有序步骤与球员记号',
        prompt: '把战术拆解成按拍揭示的顺序步骤与 5 个球员记号，不改 project.json。',
        tools: ['Read'],
      },
    },
  };
}

async function drain(messages: AsyncIterable<unknown>): Promise<void> {
  for await (const _message of messages) { /* streaming session: consume all messages */ }
}

/** One stage in the resumable session, followed by regenerated read-only views. */
export async function runStage(stage: Stage, slug: string, runner: AgentRunner = defaultAgentRunner): Promise<void> {
  const p = readProject(slug);
  const specs = stage === 'materials'
    ? deriveMaterialRequest(p).items.map(i => `- [${i.kind}] ${i.spec}`).join('\n')
    : '';
  await drain(runner.query(stagePrompt(stage, p, specs), sdkOptions(slug)));
  writeViews(slug);
}

/** Natural-language revision: catch up Studio edits first, then surgically recompile. */
export async function revise(
  slug: string,
  instruction: string,
  runner: AgentRunner = defaultAgentRunner,
  commandRunner?: CommandRunner,
): Promise<void> {
  await syncFromStudio(slug, commandRunner);
  const before = readProject(slug);
  await drain(runner.query(revisePrompt(before, instruction), sdkOptions(slug)));
  const after = readProject(slug);
  const beforeById = new Map(before.shots.map(s => [s.id, s]));
  const only = after.shots
    .filter(s => JSON.stringify(beforeById.get(s.id)) !== JSON.stringify(s))
    .map(s => s.id);
  compileProject(slug, { only });
  writeViews(slug);
}
