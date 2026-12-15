import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PROJECT_ROOT, type Project } from '../schema/project.js';
import { readProject, stableStringify, writeProject } from '../schema/io.js';
import { generateMotionSidecar, renderScene } from '../templates/index.js';
import { compileTimeline } from './timing.js';
import { renderSpec } from './spec.js';

export type CompileResult = { files: string[]; rootDuration: number };

const FONT_PATH = 'assets/fonts/NotoSansSC-Regular.woff2';

function sceneIdOf(path: string): string | undefined {
  return path.match(/^compositions\/(.+)\.html$/)?.[1] ?? path.match(/^(.+)\.motion\.json$/)?.[1];
}

/** Root composition: one host per scene, one captions track, one continuous audio. */
export function renderRoot(p: Project, duration: number): string {
  const host = (id: string, start: number, len: number) =>
    `<div id="${id}" data-composition-id="${id}" data-composition-src="compositions/${id}.html" class="clip" data-start="${start}" data-duration="${len}"></div>`;
  const captions = p.shots.filter(s => s.type === 'caption');
  const others = p.shots.filter(s => s.type !== 'caption');
  const variables = [
    { id: 'title', type: 'string', default: p.meta.title },
    { id: 'language', type: 'string', default: p.meta.language },
  ];
  return `<!doctype html>
<html lang="zh-CN" data-composition-id="root" data-composition-duration="${duration}" data-width="${p.meta.width}" data-height="${p.meta.height}" data-fps="${p.meta.fps}" data-composition-variables='${JSON.stringify(variables)}'>
<head>
<meta charset="utf-8">
<style>
@font-face { font-family: "NotoSansSC"; src: url("${FONT_PATH}") format("woff2"); font-display: swap; }
body { margin: 0; font-family: "NotoSansSC", sans-serif; background: #101820; color: #ffffff; }
.clip { position: absolute; }
</style>
</head>
<body>
<audio id="narration" src="${p.narration?.audioRef ?? 'assets/narration.wav'}" data-start="0" data-duration="${duration}"></audio>
<div id="captions-track" data-track-kind="captions" class="clip" data-start="0" data-duration="${duration}">
${captions.map(s => `  ${host(s.id, s.start ?? 0, s.duration ?? 1)}`).join('\n')}
</div>
${others.map(s => host(s.id, s.start ?? 0, s.duration ?? 1)).join('\n')}
<script>
window.__timelines = window.__timelines || {};
window.__timelines["root"] = { duration: ${duration}, clips: ${JSON.stringify(p.shots.map(s => s.id))} };
</script>
</body>
</html>
`;
}

/** Pure: path → content, byte-identical on repeat. */
export function compileAll(p: Project): Record<string, string> {
  const duration = p.narration?.duration ?? p.timeline?.duration ?? 0;
  const ctx = { project: p, fontFacePath: FONT_PATH };
  const files: Record<string, string> = { 'index.html': renderRoot(p, duration) };
  for (const shot of p.shots) {
    files[`compositions/${shot.id}.html`] = renderScene(shot, ctx);
    files[`${shot.id}.motion.json`] = `${stableStringify(generateMotionSidecar(shot))}\n`;
  }
  files['SPEC.md'] = renderSpec(p);
  return files;
}

function lockedElement(html: string, id: string): { whole: string; tag: string; body: string } | undefined {
  const re = new RegExp(`(<([a-zA-Z][\\w-]*)[^>]*\\bid="${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>)([\\s\\S]*?)<\\/\\2>`);
  const m = html.match(re);
  return m ? { whole: m[0], tag: m[1], body: m[3] } : undefined;
}

/** Surgical patch: locked element IDs keep their Studio-edited attributes and text. */
export function patchLockedElements(generated: string, existing: string, lockedIds: string[]): string {
  let out = generated;
  for (const id of lockedIds) {
    const fromStudio = lockedElement(existing, id);
    const fresh = lockedElement(out, id);
    if (fromStudio && fresh) {
      out = out.replace(fresh.whole, () => fromStudio.whole);
    } else if (fromStudio) {
      // Studio added an element the template does not generate: keep it verbatim
      // inside the clip host instead of dropping it on the next compile.
      out = out.replace(/<\/div>\n<\/template>/, () => `${fromStudio.whole}\n</div>\n</template>`);
    }
  }
  return out;
}

/**
 * Timeline first (write back to project.json), then deterministic compile.
 * `only` restricts the rewrite to affected scene files; manualOverrides IDs are
 * patched from the existing file instead of regenerated.
 */
export function compileProject(slug: string, opts: { only?: string[] } = {}): CompileResult {
  const p = compileTimeline(readProject(slug));
  writeProject(slug, p);
  const dir = join(PROJECT_ROOT, slug);
  const affected = new Set(opts.only ?? p.shots.map(s => s.id));
  const lockedIds = p.manualOverrides.map(o => o.id);
  const files: string[] = [];
  for (const [path, content] of Object.entries(compileAll(p))) {
    const sceneId = sceneIdOf(path);
    if (sceneId && !affected.has(sceneId)) continue;
    if (opts.only && path === 'SPEC.md') continue;
    const target = join(dir, path);
    let output = content;
    if (sceneId && path.endsWith('.html') && lockedIds.length > 0) {
      try { output = patchLockedElements(content, readFileSync(target, 'utf8'), lockedIds); } catch { /* first compile */ }
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, output, 'utf8');
    files.push(path);
  }
  return { files, rootDuration: p.narration!.duration };
}
