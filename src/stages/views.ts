import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT, type Project } from '../schema/project.js';
import { readProject } from '../schema/io.js';

/** Read-only views regenerated from project.json — never a second source of truth. */
export function renderScriptView(p: Project): string {
  return [
    `# 脚本 — ${p.meta.title || p.slug}`,
    '',
    `一个点：${p.idea.point || '(待澄清)'}`,
    '',
    '按 script.md 顺序一次录完一整条中文解说；以下是拍子顺序与文字，不含秒数。',
    '',
    ...p.beats.map((b, i) => `${i + 1}. [${b.id}] 解说：${b.narration}\n   屏显：${b.onScreenText}${b.sourceRefs.length ? `\n   引用：${b.sourceRefs.join(', ')}` : ''}`),
    '',
  ].join('\n');
}

export function renderStoryboardView(p: Project): string {
  return [
    `# 分镜 — ${p.meta.title || p.slug}`,
    '',
    '顺序 + 镜头类型 + 变量；绝对秒数由解说词级时间编译，不在此视图里。',
    '',
    ...p.shots.map((s, i) => [
      `${i + 1}. [${s.id}] ${s.type} → ${s.template || s.type}`,
      `   beat：${s.beatId ?? '(无)'}，变量：${JSON.stringify(s.variables)}`,
      `   素材：${s.mediaRef ?? '(无)'}，引用：${s.sourceRefs.join(', ') || '(无)'}`,
    ].join('\n')),
    '',
  ].join('\n');
}

export function writeViews(slug: string): void {
  const p = readProject(slug);
  const dir = join(PROJECT_ROOT, slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'script.md'), renderScriptView(p), 'utf8');
  writeFileSync(join(dir, 'storyboard.md'), renderStoryboardView(p), 'utf8');
}
