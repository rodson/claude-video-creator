import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT, type Finding } from '../schema/project.js';
import { readProject } from '../schema/io.js';
import { defaultRunner, type CommandRunner } from '../util/command.js';
import { parseSnapshots, writeReview } from './review.js';

export type QaReport = { ok: boolean; findings: Finding[]; snapshots: string[] };

const err = (code: string, message: string, ref = ''): Finding => ({ code, message, ref, severity: 'error' });

function tryJson(text: string): Record<string, unknown> | undefined {
  if (!text.trim()) return undefined;
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' ? v as Record<string, unknown> : undefined;
  } catch { return undefined; }
}

/** browserSkipped may be nested under runtime/summary in real check --json output. */
function deepBrowserSkipped(value: unknown, depth = 0): boolean {
  if (depth > 4 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(v => deepBrowserSkipped(v, depth + 1));
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (/^browser_?skipped$/i.test(key) && (val === true || val === 'true' || val === 1)) return true;
    if (typeof val === 'object' && deepBrowserSkipped(val, depth + 1)) return true;
  }
  return false;
}

/** Fail closed: any ambiguity is an error, never a pass. */
export function parseCheckJson(json: unknown, opts: { exitCode?: number; parseFailed?: boolean } = {}): Finding[] {
  const generic: Finding[] = [];
  if (opts.exitCode !== undefined && opts.exitCode !== 0) {
    generic.push(err('check_failed', `check --json 退出码 ${opts.exitCode}；请修复 CLI/Chrome 后重跑，不能当作通过`));
  }
  if (opts.parseFailed || json === undefined || json === null || typeof json !== 'object') {
    generic.push(err('check_unparseable', 'check --json 没有返回可解析 JSON；没有真实校验证据，不能当作通过'));
  }
  const raw = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  if (raw.ok === false || raw.success === false) generic.push(err('check_not_ok', 'check --json 报告 ok:false'));
  if (deepBrowserSkipped(raw)) generic.push(err('browser_skipped', 'check 未启动浏览器（browserSkipped），不能当作通过；请修复 Chrome/预览环境后重跑'));
  const summary = (raw.summary ?? {}) as Record<string, unknown>;
  const errorCount = Number(raw.errorCount ?? summary.errorCount ?? 0);
  if (Number.isFinite(errorCount) && errorCount > 0) generic.push(err('check_errors', `check --json 报告 ${errorCount} 个 error`));
  const findings: Finding[] = [];
  const checks = Array.isArray(raw.checks) ? raw.checks : [];
  for (const item of checks) {
    const c = (item ?? {}) as Record<string, unknown>;
    if (c.status === 'failed' || c.ok === false || c.passed === false || c.severity === 'error') {
      findings.push(err('check_failed_item', `检查项 ${String(c.name ?? c.code ?? 'unknown')} 未通过：${String(c.message ?? '')}`, String(c.selector ?? c.file ?? '')));
    }
  }
  const groups: Array<[string, Finding['severity']]> = [
    ['errors', 'error'], ['warnings', 'warning'], ['findings', 'error'], ['issues', 'error'],
  ];
  for (const [key, defaultSeverity] of groups) {
    const list = Array.isArray(raw[key]) ? raw[key] : [];
    for (const item of list) {
      const i = (typeof item === 'string' ? { message: item } : item ?? {}) as Record<string, unknown>;
      findings.push({
        code: String(i.code ?? key),
        message: String(i.message ?? i.detail ?? i.code ?? key),
        ref: String(i.selector ?? i.ref ?? i.file ?? i.path ?? ''),
        severity: i.severity === 'warning' ? 'warning' : defaultSeverity,
      });
    }
  }
  return [...findings, ...generic];
}

/** QA gate: check --json + snapshot --review, >15s needs a real local audio bed. */
export async function runQa(slug: string, runner: CommandRunner = defaultRunner): Promise<QaReport> {
  const dir = join(PROJECT_ROOT, slug);
  const check = await runner.run('npx', ['hyperframes', 'check', '--json', '--caption-zone', dir]);
  const snapshot = await runner.run('npx', ['hyperframes', 'snapshot', '--review', '--json', dir]);
  const checkJson = tryJson(check.stdout);
  const findings = parseCheckJson(checkJson, { exitCode: check.code, parseFailed: checkJson === undefined });
  const snapshotJson = tryJson(snapshot.stdout);
  if (snapshot.code !== 0 || snapshotJson === undefined) {
    findings.push(err('snapshot_failed', `snapshot --review 退出码 ${snapshot.code} / 输出不可解析；没有采样帧证据，不能当作通过`));
  }
  const snapshots = parseSnapshots(snapshotJson);
  if (snapshots.length === 0) findings.push(err('no_snapshots', 'snapshot --review 没返回采样帧；需要真实浏览器取证'));
  const p = readProject(slug);
  const duration = p.narration?.duration ?? p.timeline?.duration ?? 0;
  if (duration > 15) {
    const beds = p.assets.filter(a => (a.kind === 'music' || a.kind === 'sfx') && a.status === 'validated');
    let indexHtml = '';
    try { indexHtml = readFileSync(join(dir, 'index.html'), 'utf8'); } catch { /* no compiled root yet */ }
    if (beds.length === 0 || !beds.some(a => indexHtml.includes(`id="${a.kind}"`))) {
      findings.push(err('missing_audio_bed', '片子 >15s：assets[] 里没有 validated 的本地音乐/音效，或根合成没有对应 <audio>；请用 npx hyperframes media-use resolve --local-only 补一条音轨并重新 compile'));
    }
  }
  writeReview(slug, findings, snapshots);
  return {
    ok: findings.every(f => f.severity !== 'error'),
    findings,
    snapshots: snapshots.map(s => s.path),
  };
}
