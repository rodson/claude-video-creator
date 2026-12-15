import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT } from '../schema/project.js';
import { readProject } from '../schema/io.js';
import { requireApproval } from '../cli/approvals.js';
import { defaultRunner, type CommandRunner } from '../util/command.js';

const DURATION_TOLERANCE = 0.1;

/** ffprobe duration === root data-duration, non-empty file, decode smoke test. */
export async function verifyOutput(path: string, expectedDuration: number, runner: CommandRunner = defaultRunner): Promise<void> {
  const probe = await runner.run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', path]);
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(probe.stdout || '{}') as Record<string, unknown>; } catch { /* malformed probe */ }
  const format = (raw.format ?? {}) as Record<string, unknown>;
  const actual = Number(format.duration ?? raw.duration ?? 0);
  const reportedSize = format.size;
  const size = reportedSize !== undefined ? Number(reportedSize) : (existsSync(path) ? statSync(path).size : 0);
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error(`成片是空文件 (empty / 0 bytes)：${path}`);
  }
  if (Math.abs(actual - expectedDuration) > DURATION_TOLERANCE) {
    throw new Error(`ffprobe 时长 ${actual.toFixed(2)}s 与根 data-duration ${expectedDuration.toFixed(2)}s 不一致`);
  }
  const decode = await runner.run('ffmpeg', ['-v', 'error', '-i', path, '-f', 'null', '-']);
  if (decode.code !== 0) throw new Error(`解码帧抽检失败：${decode.stderr || 'ffmpeg 非零退出'}`);
}

/** Render only after the preview gate is approved; verify the delivered mp4. */
export async function runRender(
  slug: string,
  quality: 'draft' | 'delivery',
  runner: CommandRunner = defaultRunner,
): Promise<{ output: string; duration: number }> {
  requireApproval(slug, 'preview');
  const p = readProject(slug);
  const duration = p.narration?.duration ?? p.timeline?.duration ?? 0;
  const output = 'out.mp4';
  await runner.run('npx', ['hyperframes', 'render', '--quality', quality, '--output', output, join(PROJECT_ROOT, slug)]);
  await verifyOutput(join(PROJECT_ROOT, slug, output), duration, runner);
  return { output, duration };
}
