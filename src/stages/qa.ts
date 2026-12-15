import { join } from 'node:path';
import { PROJECT_ROOT, type Finding } from '../schema/project.js';
import { readProject } from '../schema/io.js';
import { defaultRunner, type CommandRunner } from '../util/command.js';
import { parseSnapshots, writeReview } from './review.js';

export type QaReport = { ok: boolean; findings: Finding[]; snapshots: string[] };

function tryJson(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text || '{}');
    return v && typeof v === 'object' ? v as Record<string, unknown> : {};
  } catch { return {}; }
}

/** check --json → findings carrying selector/file/sample time for the fix loop. */
export function parseCheckJson(json: unknown): Finding[] {
  const raw = (json ?? {}) as Record<string, unknown>;
  const findings: Finding[] = [];
  if (raw.browserSkipped === true) {
    findings.push({
      code: 'browser_skipped',
      message: 'check 未启动浏览器（browserSkipped: true），不能当作通过；请修复 Chrome/预览环境后重跑',
      severity: 'error',
    });
  }
  const groups: Array<[string, Finding['severity']]> = [
    ['errors', 'error'], ['warnings', 'warning'], ['findings', 'error'], ['issues', 'error'],
  ];
  for (const [key, defaultSeverity] of groups) {
    const list = Array.isArray(raw[key]) ? raw[key] : [];
    for (const item of list) {
      const i = (typeof item === 'string' ? { message: item } : item ?? {}) as Record<string, unknown>;
      const severity = (i.severity === 'warning' ? 'warning' : defaultSeverity) as Finding['severity'];
      findings.push({
        code: String(i.code ?? key),
        message: String(i.message ?? i.detail ?? i.code ?? key),
        ref: String(i.selector ?? i.ref ?? i.file ?? i.path ?? ''),
        severity,
      });
    }
  }
  return findings;
}

/** QA gate: check --json + snapshot --review, >15s needs a local music/SFX bed. */
export async function runQa(slug: string, runner: CommandRunner = defaultRunner): Promise<QaReport> {
  const dir = join(PROJECT_ROOT, slug);
  const check = await runner.run('npx', ['hyperframes', 'check', '--json', '--caption-zone', dir]);
  const snapshot = await runner.run('npx', ['hyperframes', 'snapshot', '--review', '--json', dir]);
  const findings = parseCheckJson(tryJson(check.stdout));
  const snapshots = parseSnapshots(tryJson(snapshot.stdout));
  const p = readProject(slug);
  const duration = p.narration?.duration ?? p.timeline?.duration ?? 0;
  if (duration > 15 && !p.assets.some(a => a.kind === 'music' || a.kind === 'sfx')) {
    findings.push({
      code: 'missing_audio_bed',
      message: '片子 >15s 但 assets[] 没有音乐/音效；请用 npx hyperframes media-use resolve --local-only 补一条本地音轨',
      severity: 'error',
    });
  }
  writeReview(slug, findings, snapshots);
  return {
    ok: findings.every(f => f.severity !== 'error'),
    findings,
    snapshots: snapshots.map(s => s.path),
  };
}
