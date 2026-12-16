import { readProject } from '../schema/io.js';
import type { Finding, Project } from '../schema/project.js';
import { validateKnowledge } from '../validators/knowledge.js';
import { validateScript } from '../validators/script.js';
import { validateStoryboard } from '../validators/storyboard.js';

export type HookEvent = {
  hook_event_name: 'PreToolUse' | 'PostToolUse';
  tool_name: string;
  tool_input: Record<string, unknown> & { file_path?: string };
  slug?: string;
};

export type HookResult = {
  decision: 'block' | 'allow';
  feedback?: string;
  reason?: string;
};

const allow = (): HookResult => ({ decision: 'allow' });

export function slugOf(event: HookEvent): string | undefined {
  const path = String(event.tool_input.file_path ?? '');
  return event.slug ?? path.match(/(?:^|\/)projects\/([^/]+)\//)?.[1];
}

/** Validators assume complete data; hooks fire on every project.json write. */
function actionable(f: Finding, p: Project): boolean {
  if (f.code === 'text_hold_too_short' && p.shots.some(s => `#${s.id}` === f.ref && s.duration === undefined)) return false;
  if (f.code === 'missing_source_ref' && p.sourceRefs.length === 0) return false;
  return true;
}

/** PostToolUse: after writing project.json, run validators and feed findings back. */
export function postToolUseHook(event: HookEvent): HookResult {
  const path = String(event.tool_input.file_path ?? '');
  if (!/project\.json$/.test(path)) return allow();
  const slug = slugOf(event);
  if (!slug) return allow();
  const p = readProject(slug);
  const findings = [...validateScript(p), ...validateStoryboard(p), ...validateKnowledge(p)]
    .filter(f => actionable(f, p));
  if (findings.length === 0) return allow();
  const feedback = findings
    .map(f => `${f.code}: ${f.message}${f.ref ? ` (${f.ref})` : ''}`)
    .join('\n');
  return {
    decision: 'block',
    reason: 'project.json 校验未通过，请按 findings 自行修订',
    feedback,
  };
}

/** PreToolUse: compiled HTML is compiler-owned; Studio edits never reach this hook. */
export function preToolUseHook(event: HookEvent): HookResult {
  const path = String(event.tool_input.file_path ?? '');
  if (!/compositions\/[^/]+\.html$/.test(path)) return allow();
  return {
    decision: 'block',
    reason: 'compositions/*.html 是编译产物，只能由 compileProject 生成；请改 project.json 或在 Studio 里手改',
  };
}
