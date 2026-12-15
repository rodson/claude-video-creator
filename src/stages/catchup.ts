import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT, parseProject, type Project } from '../schema/project.js';
import { readProject, stableStringify, writeProject } from '../schema/io.js';
import { compileAll, compileProject } from './compile.js';
import { defaultRunner, type CommandRunner } from '../util/command.js';

export type TimelineJson = {
  clips: Array<{ id: string; absStart: number; absEnd: number; file: string; src?: string }>;
};

export class ConflictError extends Error {
  readonly diff: string;
  constructor(message: string, diff: string) {
    super(message);
    this.name = 'ConflictError';
    this.diff = diff;
  }
}

export function parseTimelineJson(json: unknown): TimelineJson {
  const raw = (json ?? {}) as Record<string, unknown>;
  const clips = Array.isArray(raw.clips) ? raw.clips : [];
  return {
    clips: clips.map(item => {
      const c = (item ?? {}) as Record<string, unknown>;
      const id = String(c.id ?? c.ref ?? '').replace(/#.*$/, '');
      const absStart = Number(c.absStart ?? c.start ?? 0);
      const absEnd = Number(c.absEnd ?? c.end ?? absStart + Number(c.duration ?? 0));
      return {
        id,
        absStart,
        absEnd,
        file: String(c.file ?? c.src ?? `compositions/${id}.html`),
        ...(c.src === undefined ? {} : { src: String(c.src) }),
      };
    }),
  };
}

type Element = { tag: string; body: string; attrs: Record<string, string> };

export function extractElements(html: string): Map<string, Element> {
  const out = new Map<string, Element>();
  // Attribute-aware: '>' inside quoted attribute values must not end the tag.
  const re = /<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*\sid="([^"]+)"(?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1>/g;
  for (const m of html.matchAll(re)) {
    const attrs = Object.fromEntries([...m[2].matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map(a => [a[1], a[2]]));
    out.set(m[3], { tag: `<${m[1]}${m[2]}>`, body: m[4], attrs });
  }
  return out;
}

/** IDs whose tag or text differs from the compiler's output = Studio hand edits. */
export function changedElementIds(expected: string, actual: string): string[] {
  const before = extractElements(expected);
  const after = extractElements(actual);
  return [...after.entries()]
    .filter(([id, el]) => {
      const prev = before.get(id);
      return !prev || prev.tag !== el.tag || prev.body !== el.body;
    })
    .map(([id]) => id);
}

function tryJson(text: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text || '{}');
    return value && typeof value === 'object' ? value as Record<string, unknown> : undefined;
  } catch { return undefined; }
}

/**
 * Reverse-compile Studio edits into project.json: absolute seconds → shots/timeline,
 * HTML diff → verbatim text/colour and locked element IDs. Pure.
 */
export function applyTimelineDiff(p: Project, timeline: TimelineJson, editedHtml: Map<string, string>): Project {
  const next: Project = structuredClone(p);
  const generated = compileAll(next);
  const overrides = new Map(next.manualOverrides.map(o => [o.id, o]));
  const htmlById = new Map<string, string>();
  for (const [file, html] of editedHtml) {
    htmlById.set(file, html);
    const shotId = file.match(/compositions\/(.+)\.html$/)?.[1];
    if (shotId) htmlById.set(shotId, html);
    for (const id of changedElementIds(generated[file] ?? '', html)) {
      overrides.set(id, { id, reason: 'studio-edit' });
    }
  }
  for (const clip of timeline.clips) {
    const id = clip.id.replace(/#.*$/, '');
    const shot = next.shots.find(s => s.id === id) ?? next.shots.find(s => clip.file.includes(s.id));
    if (!shot) continue;
    shot.start = clip.absStart;
    shot.duration = clip.absEnd - clip.absStart;
    const html = htmlById.get(clip.file) ?? htmlById.get(id) ?? htmlById.get(`compositions/${id}.html`);
    if (!html) continue;
    const elements = extractElements(html);
    for (const [elementId, el] of elements) {
      if (!overrides.has(elementId)) continue;
      // Only leaf text is screen text; a container's inner markup is never a clause.
      const body = el.body.trim();
      if (el.attrs['data-var-text'] !== undefined && body.length > 0 && !body.includes('<') && !elementId.endsWith('-host')) {
        shot.variables.text = body;
      }
      if (el.attrs['data-start'] !== undefined) shot.start = Number(el.attrs['data-start']);
      if (el.attrs['data-duration'] !== undefined) shot.duration = Number(el.attrs['data-duration']);
      if (el.attrs['data-var-src'] !== undefined) shot.variables.src = el.attrs['data-var-src'];
    }
    const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const color = html.match(new RegExp(`--${escapedId}:\\s*([^;]+);`))?.[1];
    if (color) shot.variables.color = color.trim();
  }
  next.timeline = {
    duration: p.narration?.duration ?? Math.max(0, ...timeline.clips.map(c => c.absEnd)),
    clips: next.shots.map(s => ({ id: s.id, start: s.start ?? 0, duration: s.duration ?? 1, file: `compositions/${s.id}.html` })),
  };
  next.manualOverrides = [...overrides.values()];
  return parseProject(next);
}

const hf = (...args: string[]): string[] => ['hyperframes', ...args];

/** catch-up → history → timeline --json → read edited HTML → reverse compile. */
export async function syncFromStudio(
  slug: string,
  runner: CommandRunner = defaultRunner,
  opts: { override?: boolean } = {},
): Promise<Project> {
  const dir = join(PROJECT_ROOT, slug);
  await runner.run('npx', hf('history', 'begin', '--who', 'agent', '--label', 'catch-up'));
  try {
    const catchup = await runner.run('npx', hf('catch-up', dir, ...(opts.override ? ['--override'] : [])));
    const status = tryJson(catchup.stdout);
    const conflict = status?.conflict === true || /CONFLICT/i.test(catchup.stdout) || /conflict/i.test(catchup.stderr) || catchup.code !== 0;
    if (conflict && !opts.override) {
      throw new ConflictError(
        'catch-up 冲突：Studio 与 agent 改了同一元素，请先查看 diff 并显式传 --override 再同步',
        String(status?.diff ?? catchup.stdout),
      );
    }
    const history = await runner.run('npx', hf('history', '--since', 'mine', '--who', 'agent', '--json'));
    const edited = (tryJson(history.stdout)?.edited ?? []) as string[];
    const timelineResult = await runner.run('npx', hf('timeline', '--json'));
    const timeline = parseTimelineJson(tryJson(timelineResult.stdout) ?? {});
    const editedHtml = new Map<string, string>();
    for (const file of edited) {
      try { editedHtml.set(file, readFileSync(join(dir, file), 'utf8')); } catch { /* file removed in Studio */ }
    }
    writeProject(slug, applyTimelineDiff(readProject(slug), timeline, editedHtml));
    compileProject(slug);
    await runner.run('npx', hf('history', 'end'));
    return readProject(slug);
  } catch (err) {
    await runner.run('npx', hf('history', 'end'));
    throw err;
  }
}

/** `timeline <verb> … --plan --json` → apply plan.json → receipt.json (undoable). */
export async function applyTimelineEdits(
  slug: string,
  plan: object[],
  runner: CommandRunner = defaultRunner,
): Promise<{ receipt: object }> {
  const dir = join(PROJECT_ROOT, slug);
  await runner.run('npx', hf('history', 'begin', '--who', 'agent', '--label', 'timeline-edits'));
  try {
    const steps: object[] = [];
    for (const entry of plan) {
      const e = entry as Record<string, unknown>;
      const args = ['timeline', String(e.verb ?? 'move')];
      if (e.ref !== undefined) args.push(String(e.ref));
      for (const [key, value] of Object.entries(e)) {
        if (key !== 'verb' && key !== 'ref' && value !== undefined) args.push(`--${key}`, String(value));
      }
      args.push('--plan', '--json');
      const result = await runner.run('npx', hf(...args));
      steps.push(tryJson(result.stdout) ?? {});
    }
    const planPath = join(dir, 'timeline-plan.json');
    writeFileSync(planPath, `${stableStringify({ steps })}\n`, 'utf8');
    const applied = await runner.run('npx', hf('timeline', 'apply', planPath, '--json'));
    const receipt = tryJson(applied.stdout) ?? {};
    writeFileSync(join(dir, 'receipt.json'), `${stableStringify(receipt)}\n`, 'utf8');
    await runner.run('npx', hf('history', 'end'));
    return { receipt };
  } catch (err) {
    await runner.run('npx', hf('history', 'end'));
    throw err;
  }
}

export async function undoTimelineEdits(slug: string, runner: CommandRunner = defaultRunner): Promise<object> {
  const receiptPath = join(PROJECT_ROOT, slug, 'receipt.json');
  const result = await runner.run('npx', hf('timeline', 'undo', receiptPath, '--json'));
  return tryJson(result.stdout) ?? {};
}
