import { escapeHtml, type SceneParts, type TemplateContext } from './motion.js';
import type { Shot } from '../schema/project.js';

/**
 * demo: real footage (muted, seek-safe media attributes), an ffmpeg-extracted
 * freeze frame, and SVG annotations that reveal with GSAP.
 * Registry candidate considered: none (offline footage + annotations are project data).
 */
export function renderDemo(shot: Shot, _ctx: TemplateContext): SceneParts {
  const id = shot.id;
  const src = String(shot.variables.src ?? 'assets/placeholder.mp4');
  const text = escapeHtml(String(shot.variables.text ?? ''));
  const annotation = shot.annotations[0] as Record<string, unknown> | undefined;
  const cx = Number(annotation?.x ?? 960);
  const cy = Number(annotation?.y ?? 540);
  const r = Number(annotation?.r ?? 120);
  return {
    css: `.demo-video { width: 100%; height: 100%; object-fit: cover; }
.${id}-annotation { position: absolute; inset: 0; width: 100%; height: 100%; }
.caption { font-family: "NotoSansSC", sans-serif; color: var(--${id}); font-size: 56px; }`,
    html: `<video class="demo-video" muted playsinline src="${escapeHtml(src)}" data-media-start="0" data-playback-rate="0.5" data-var-src="src"></video>
<img class="freeze-frame" src="assets/frames/${id}.jpg" alt="ffmpeg 抽帧定格" />
<svg class="${id}-annotation" id="${id}-annotation" viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid meet">
  <circle id="${id}-circle" cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--${id})" stroke-width="8" />
  <path id="${id}-arrow" d="M ${cx + r} ${cy} L ${cx + r + 160} ${cy - 80}" fill="none" stroke="var(--${id})" stroke-width="8" />
</svg>
<div class="caption" id="${id}-text" data-var-text="text">${text}</div>`,
    script: `const tl = gsap.timeline({paused: true});
tl.fromTo("#${id}-circle", {opacity: 0, scale: 0.8}, {opacity: 1, scale: 1, duration: 0.4}, 0.2);
tl.fromTo("#${id}-arrow", {opacity: 0}, {opacity: 1, duration: 0.3}, 0.6);`,
  };
}
