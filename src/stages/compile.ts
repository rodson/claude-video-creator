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
  const audioKinds = new Set<string>();
  const beds = p.assets
    .filter(a => (a.kind === 'music' || a.kind === 'sfx') && a.status === 'validated' && !audioKinds.has(a.kind) && !!audioKinds.add(a.kind))
    .map(a => `<audio id="${a.kind}" src="${a.path}" data-start="0" data-duration="${duration}"></audio>`)
    .join('\n');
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
${beds}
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

const ALL_ELEMENT_RE = /<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*\sid="([^"]+)"(?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1>/g;

/** Attribute-aware element lookup: '>' inside a quoted attribute does not end the tag. */
export function lockedElement(html: string, id: string): { whole: string; tag: string; body: string } | undefined {
  const safe = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<([a-zA-Z][\\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*\\sid="${safe}"(?:[^>"']|"[^"]*"|'[^']*')*)>([\\s\\S]*?)<\\/\\1>`);
  const m = html.match(re);
  return m ? { whole: m[0], tag: `<${m[1]}${m[2]}>`, body: m[3] } : undefined;
}

/** Matching closing tag position for an opening tag, respecting same-tag nesting. */
function matchingClose(html: string, tagName: string, openEnd: number): number {
  const re = new RegExp(`<\\/?${tagName}\\b[^>]*>`, 'g');
  let depth = 1;
  for (const m of html.matchAll(re)) {
    if ((m.index ?? 0) < openEnd) continue;
    depth += m[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return m.index ?? -1;
  }
  return -1;
}

/** Nearest enclosing element in Studio HTML: where to re-insert an added element. */
function parentIdOf(html: string, id: string): string | undefined {
  const at = html.indexOf(`id="${id}"`);
  if (at < 0) return undefined;
  const el = lockedElement(html, id);
  const end = el ? html.indexOf(el.whole) + el.whole.length : at;
  const tags = [...html.slice(0, at).matchAll(ALL_ELEMENT_RE)];
  for (let i = tags.length - 1; i >= 0; i--) {
    const m = tags[i];
    const openEnd = (m.index ?? 0) + m[0].indexOf('>') + 1;
    if (matchingClose(html, m[1], openEnd) >= end) return m[3];
  }
  return undefined;
}

/** Insert a Studio-added element before its parent's real closing tag (nesting aware). */
function insertIntoParent(out: string, parentId: string, snippet: string): string | undefined {
  const at = out.indexOf(`id="${parentId}"`);
  if (at < 0) return undefined;
  const openStart = out.lastIndexOf('<', at);
  const openEnd = out.indexOf('>', at) + 1;
  if (openStart < 0 || openEnd <= 0) return undefined;
  const tagName = out.slice(openStart + 1).match(/^([a-zA-Z][\w-]*)/)?.[1] ?? 'div';
  const pos = matchingClose(out, tagName, openEnd);
  if (pos < 0) return undefined;
  return out.slice(0, pos) + snippet + out.slice(pos);
}

/** Surgical patch: locked IDs keep Studio values; added IDs are restored, deleted IDs stay deleted. */
export function patchLockedElements(generated: string, existing: string, lockedIds: string[]): string {
  let out = generated;
  for (const id of lockedIds) {
    const fromStudio = lockedElement(existing, id);
    const fresh = lockedElement(out, id);
    if (fromStudio && fresh) {
      out = out.replace(fresh.whole, () => fromStudio.whole);
    } else if (fromStudio) {
      const parentId = parentIdOf(existing, id);
      const inserted = parentId ? insertIntoParent(out, parentId, fromStudio.whole) : undefined;
      if (inserted) {
        out = inserted;
      } else if (out.includes('</template>')) {
        out = out.replace('</template>', () => `${fromStudio.whole}\n</template>`);
      } else if (out.includes('</body>')) {
        out = out.replace('</body>', () => `${fromStudio.whole}\n</body>`);
      }
    } else if (fresh) {
      // Studio deleted a generated element: honour the deletion instead of regenerating it.
      out = out.replace(fresh.whole, () => '');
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
    if (path.endsWith('.html') && lockedIds.length > 0) {
      try { output = patchLockedElements(content, readFileSync(target, 'utf8'), lockedIds); } catch { /* first compile */ }
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, output, 'utf8');
    files.push(path);
  }
  return { files, rootDuration: p.narration!.duration };
}
