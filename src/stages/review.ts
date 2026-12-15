import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT, type Finding } from '../schema/project.js';

export type Snapshot = { time: number; path: string };

export function parseSnapshots(json: unknown): Snapshot[] {
  const raw = (json ?? {}) as Record<string, unknown>;
  const list = Array.isArray(raw.snapshots) ? raw.snapshots : Array.isArray(raw.frames) ? raw.frames : [];
  return list.map(item => {
    const s = (item ?? {}) as Record<string, unknown>;
    return {
      time: Number(s.time ?? s.timestamp ?? s.sec ?? 0),
      path: String(s.path ?? s.file ?? s.src ?? ''),
    };
  }).filter(s => s.path.length > 0);
}

/** Human-readable review of sampled frames and check findings. */
export function renderReviewMd(findings: Finding[], snapshots: Snapshot[]): string {
  return [
    '# REVIEW — 逐帧人工复核',
    '',
    '## 采样帧（snapshot --review）',
    ...snapshots.map(s => `- ${s.time.toFixed(2)}s → ${s.path}`),
    '',
    '## check 结果',
    ...(findings.length
      ? findings.map(f => `- [${f.severity}] ${f.code}: ${f.message}${f.ref ? ` (${f.ref})` : ''}`)
      : ['- 无 error / warning']),
    '',
    '逐条权衡 warning；修复后重跑 check --json，preview 经人工确认后才可渲染。',
    '',
  ].join('\n');
}

export function writeReview(slug: string, findings: Finding[], snapshots: Snapshot[]): void {
  writeFileSync(join(PROJECT_ROOT, slug, 'REVIEW.md'), renderReviewMd(findings, snapshots), 'utf8');
}
