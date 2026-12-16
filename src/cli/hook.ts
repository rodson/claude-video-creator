import { postToolUseHook, preToolUseHook, type HookEvent, type HookResult } from './guards.js';

export class HookInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HookInputError';
  }
}

type HookEventName = 'PreToolUse' | 'PostToolUse';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toHookOutput(eventName: HookEventName, result: HookResult): string {
  if (result.decision === 'allow') return '{}';
  if (eventName === 'PreToolUse') {
    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: result.reason ?? '',
      },
    });
  }
  return JSON.stringify({
    decision: 'block',
    reason: result.reason ?? '',
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: result.feedback ?? '',
    },
  });
}

/** stdin JSON -> HookEvent -> hook JSON on stdout; irrelevant paths produce '{}'. */
export function runHook(eventName: HookEventName, stdinText: string): string {
  let payload: unknown;
  try {
    payload = JSON.parse(stdinText);
  } catch {
    throw new HookInputError('hook stdin 不是合法 JSON');
  }
  if (!isRecord(payload)) throw new HookInputError('hook stdin 必须是 JSON 对象');
  const toolInput = isRecord(payload.tool_input) ? payload.tool_input : {};
  const toolResponse = isRecord(payload.tool_response) ? payload.tool_response : {};
  const path = toolInput.file_path ?? toolResponse.filePath;
  if (typeof path !== 'string' || path.length === 0) throw new HookInputError('hook stdin 读不到 file_path');

  const event: HookEvent = {
    hook_event_name: eventName,
    tool_name: typeof payload.tool_name === 'string' ? payload.tool_name : '',
    tool_input: { ...toolInput, file_path: path },
  };
  const result = eventName === 'PreToolUse' ? preToolUseHook(event) : postToolUseHook(event);
  return toHookOutput(eventName, result);
}
