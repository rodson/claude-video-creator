import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import {
  PROJECT_ROOT,
  ProbeSchema,
  parseProject,
  type Asset,
  type Finding,
  type Probe,
  type Project,
} from '../schema/project.js';
import { readProject, writeProject } from '../schema/io.js';
import { importNotes } from '../knowledge/import.js';
import { deriveMaterialRequest, type MaterialItem } from '../stages/materials.js';
import { parseTranscript } from './timing.js';
import { defaultRunner, type CommandRunner } from '../util/command.js';

export type { Probe } from '../schema/project.js';

export class IngestError extends Error {
  readonly findings: Finding[];
  constructor(message: string, findings: Finding[]) {
    super(message);
    this.name = 'IngestError';
    this.findings = findings;
  }
}

const FONT_NAME = 'NotoSansSC-Regular.woff2';
const FONT_LICENSE = 'SIL Open Font License 1.1 (Google Inc.) — assets/fonts/OFL-1.1.txt';

/** ffprobe -show_streams -show_format -of json → the five fields we validate. */
export function parseProbe(json: unknown): Probe {
  const raw = (json ?? {}) as { streams?: Record<string, unknown>[]; format?: Record<string, unknown> };
  const streams = Array.isArray(raw.streams) ? raw.streams : [];
  const video = streams.find(s => s.codec_type === 'video') ?? {};
  const audio = streams.find(s => s.codec_type === 'audio') ?? {};
  const finite = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  return ProbeSchema.parse({
    duration: finite(raw.format?.duration ?? video.duration ?? audio.duration ?? 0),
    width: finite(video.width ?? 0),
    height: finite(video.height ?? 0),
    avgFrameRate: String(video.avg_frame_rate ?? video.r_frame_rate ?? '0/0'),
    hasAudio: streams.some(s => s.codec_type === 'audio'),
  });
}

export function frameRateValue(rate: string): number {
  if (rate.includes('/')) {
    const [num, den] = rate.split('/').map(Number);
    return den > 0 ? num / den : 0;
  }
  return Number(rate) || 0;
}

/** Pure checks with actionable fixes — no silent production of a broken clip. */
export function validateAsset(probe: Probe, requirement: MaterialItem): Finding[] {
  const findings: Finding[] = [];
  const expectedFps = Number((requirement.spec.match(/帧率：(\d+)fps/) ?? [])[1] ?? 0);
  const resolution = requirement.spec.match(/分辨率：(\d+)×(\d+)/);
  const minDuration = Number((requirement.spec.match(/最短时长：([\d.]+)s/) ?? [])[1] ?? 0);
  const rate = frameRateValue(probe.avgFrameRate);
  const isVfr = probe.avgFrameRate === '0/0' || /var|n\/a/i.test(probe.avgFrameRate) || rate === 0;
  if (requirement.kind === 'demo') {
    if (isVfr) {
      findings.push({
        code: 'vfr',
        message: '可变帧率：ffprobe 未给出恒定 avg_frame_rate；请按清单补拍为恒定帧率（30fps），或用 ffmpeg -r 30 转成 CFR 后再放入 inbox/',
        severity: 'error',
      });
    } else if (expectedFps > 0 && Math.abs(rate - expectedFps) > 0.01) {
      findings.push({ code: 'wrong_fps', message: `帧率 ${rate.toFixed(2)}fps 与清单要求 ${expectedFps}fps 不符；请补拍或转成 ${expectedFps}fps`, severity: 'error' });
    }
    if (probe.width < probe.height || probe.width === 0 || probe.height === 0) {
      findings.push({
        code: 'wrong_orientation',
        message: `竖屏或无视频轨（${probe.width}×${probe.height}）；v1 固定横屏 1920×1080，请按清单补拍横屏素材`,
        severity: 'error',
      });
    } else if (resolution && (probe.width !== Number(resolution[1]) || probe.height !== Number(resolution[2]))) {
      findings.push({ code: 'wrong_resolution', message: `分辨率 ${probe.width}×${probe.height} 与清单 ${resolution[1]}×${resolution[2]} 不符；请补拍或先转成目标分辨率`, severity: 'error' });
    }
    if (minDuration > 0 && probe.duration < minDuration) {
      findings.push({ code: 'too_short', message: `素材只有 ${probe.duration.toFixed(1)}s，短于清单最短时长 ${minDuration.toFixed(1)}s；请补拍足够动作次数`, severity: 'error' });
    }
  }
  if (requirement.kind === 'narration' && !probe.hasAudio) {
    findings.push({
      code: 'missing_audio',
      message: '解说文件没有音轨；请按 script.md 顺序补录一整条连续中文解说（不要按拍分文件）后放回 inbox/',
      severity: 'error',
    });
  }
  return findings;
}

function walk(dir: string): string[] {
  if (!existsDir(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

function existsDir(path: string): boolean {
  try { readdirSync(path); return true; } catch { return false; }
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function assetKind(file: string): Asset['kind'] | undefined {
  const name = basename(file).toLowerCase();
  if (/narration|解说|voice|\.(wav|mp3|m4a|aac|flac)$/.test(name)) return 'narration';
  if (/\.(mp4|mov|mkv|avi|webm)$/.test(name)) return 'demo';
  return undefined;
}

/** Copy the repo's bundled OFL Chinese font into assets/fonts/ and record its license. */
export function installChineseFont(slug: string): Asset {
  const srcDir = join('fixtures', 'fonts');
  const dstDir = join(PROJECT_ROOT, slug, 'assets', 'fonts');
  mkdirSync(dstDir, { recursive: true });
  copyFileSync(join(srcDir, FONT_NAME), join(dstDir, FONT_NAME));
  copyFileSync(join(srcDir, 'OFL-1.1.txt'), join(dstDir, 'OFL-1.1.txt'));
  return {
    id: `font:${FONT_NAME}`,
    kind: 'font',
    path: `assets/fonts/${FONT_NAME}`,
    sha256: sha256(join(dstDir, FONT_NAME)),
    provenance: 'repo-fixtures',
    license: FONT_LICENSE,
    status: 'validated',
  };
}

/**
 * Scan projects/<slug>/inbox/, probe everything, refuse bad assets with actionable
 * findings, normalise good ones into assets/, transcribe the narration, import notes
 * and install the Chinese font — then write the single source of truth back.
 */
export async function ingestInbox(slug: string, runner: CommandRunner = defaultRunner): Promise<Project> {
  const p = readProject(slug);
  const request = deriveMaterialRequest(p);
  const inbox = join(PROJECT_ROOT, slug, 'inbox');
  const knowledgePrefix = join(inbox, 'knowledge') + '/';
  const files = walk(inbox).filter(f => !f.startsWith(knowledgePrefix));
  const findings: Finding[] = [];

  const byStem = new Map<string, string[]>();
  for (const file of files) {
    const stem = basename(file, extname(file)).toLowerCase();
    byStem.set(stem, [...(byStem.get(stem) ?? []), basename(file)]);
  }
  for (const [stem, names] of byStem) {
    if (names.length > 1) {
      findings.push({
        code: 'duplicate_name',
        message: `inbox/ 里 ${names.join('、')} 重名（同名 ${stem}）；请重命名成唯一名字（如 ${stem}-a / ${stem}-b）后重新接入`,
        ref: names.join(','),
        severity: 'error',
      });
    }
  }

  const probed: { file: string; kind: Asset['kind']; probe: Probe; requirement: MaterialItem }[] = [];
  for (const file of files) {
    const kind = assetKind(file);
    if (!kind) continue;
    const name = basename(file);
    const exact = kind === 'demo'
      ? request.items.find(i => i.kind === 'demo' && i.spec.includes(name))
      : undefined;
    const requirement = kind === 'narration'
      ? request.items.find(i => i.kind === 'narration')
      : exact ?? request.items.find(i => i.kind === 'demo');
    if (!requirement) continue;
    if (kind === 'demo' && !exact) {
      findings.push({
        code: 'unexpected_asset',
        message: `${name} 不在 material-request.json 的 demo 清单里；请按清单重命名或补拍对应片段后再接入`,
        ref: name, severity: 'error',
      });
    }
    const result = await runner.run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
    if (result.code !== 0 || !result.stdout.trim()) {
      findings.push({
        code: 'probe_failed',
        message: `${name}：ffprobe 退出码 ${result.code} / 无输出，无法探测；请补录或补拍一个可解码的文件（${result.stderr || '无错误输出'}）`,
        ref: name, severity: 'error',
      });
      continue;
    }
    let probe: Probe;
    try { probe = parseProbe(JSON.parse(result.stdout)); }
    catch (e) {
      findings.push({ code: 'probe_failed', message: `${name}：ffprobe 输出无法解析（${String(e)}）；请补录或补拍一个可解码的文件`, ref: name, severity: 'error' });
      continue;
    }
    probed.push({ file, kind, probe, requirement });
    for (const f of validateAsset(probe, requirement)) {
      findings.push({ ...f, ref: name, message: `${name}：${f.message}` });
    }
    if (kind === 'narration' && probe.duration <= 0) {
      findings.push({ code: 'bad_duration', message: `${name}：ffprobe 时长无效（N/A 或 0）；请补录一整条连续中文解说并确认音轨有可读取的时长`, ref: name, severity: 'error' });
    }
  }
  for (const item of request.items.filter(i => i.required && (i.kind === 'narration' || i.kind === 'demo'))) {
    if (!probed.some(x => x.requirement === item)) {
      findings.push({
        code: 'missing_required',
        message: item.kind === 'narration'
          ? '缺一整条连续中文解说录音：请按 script.md 顺序一次录完并补录到 inbox/narration.wav'
          : `缺清单要求的实拍示范 ${item.id}：请按 ${item.spec} 补拍后放 inbox/`,
        ref: item.id, severity: 'error',
      });
    }
  }
  if (findings.length > 0) {
    throw new IngestError(`inbox 素材不合格（${findings.length} 项），未写入 project.json：${findings.map(f => f.code).join(', ')}`, findings);
  }

  const assets = new Map(p.assets.map(a => [a.id, a]));
  const lateFindings: Finding[] = [];
  for (const { file, kind, probe } of probed) {
    const name = basename(file);
    const ext = kind === 'narration' ? '.wav' : '.mp4';
    const outPath = `assets/${basename(file, extname(file))}${ext}`;
    mkdirSync(join(PROJECT_ROOT, slug, 'assets'), { recursive: true });
    const ffmpegArgs = kind === 'narration'
      ? ['-y', '-i', file, '-c:a', 'pcm_s16le', join(PROJECT_ROOT, slug, outPath)]
      : ['-y', '-i', file, '-c:v', 'libx264', '-r', String(p.meta.fps), '-pix_fmt', 'yuv420p', join(PROJECT_ROOT, slug, outPath)];
    const normalized = await runner.run('ffmpeg', ffmpegArgs);
    if (normalized.code !== 0) {
      lateFindings.push({ code: 'normalize_failed', message: `${name}：ffmpeg 规范化失败（${normalized.stderr || '非零退出'}）；请补录或补拍可解码素材`, ref: name, severity: 'error' });
    }
    assets.set(name, {
      id: name,
      kind,
      path: outPath,
      sha256: sha256(file),
      ffprobe: probe,
      provenance: 'user-inbox',
      license: kind === 'narration' ? 'user-recorded (本人录音)' : 'user-shot (本人拍摄)',
      status: 'validated',
    });
  }
  assets.set(`font:${FONT_NAME}`, installChineseFont(slug));
  p.assets = [...assets.values()];

  const narration = probed.find(a => a.kind === 'narration');
  if (narration) {
    const result = await runner.run('npx', ['hyperframes', 'transcribe', narration.file, '--json']);
    if (result.code !== 0) {
      lateFindings.push({ code: 'transcribe_failed', message: `解说转写失败（${result.stderr || '非零退出'}）；请补录清晰的一整条中文解说后重跑`, ref: basename(narration.file), severity: 'error' });
    }
    const transcript = parseTranscript(JSON.parse(result.stdout || '{}'));
    p.narration = {
      audioRef: assets.get(basename(narration.file))!.path,
      transcript,
      duration: narration.probe.duration,
      sha256: assets.get(basename(narration.file))!.sha256,
    };
  }
  if (lateFindings.length > 0) throw new IngestError(`素材规范化/转写失败：${lateFindings.map(f => f.code).join(', ')}`, lateFindings);
  p.sourceRefs = await importNotes(slug, [], runner);
  writeProject(slug, p);
  return parseProject(p);
}

