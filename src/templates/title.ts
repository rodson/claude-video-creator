import { escapeHtml, type SceneParts, type TemplateContext } from './motion.js';
import type { Shot } from '../schema/project.js';

/**
 * Catalog candidate: `titlecard-calm` (component, "A restrained title card").
 * Rejected: it loads GSAP from a CDN, which breaks the offline-render constraint;
 * hand-written deterministic equivalent using HyperFrames' bundled GSAP instead.
 */
export function renderTitle(shot: Shot, _ctx: TemplateContext): SceneParts {
  const id = shot.id;
  const text = escapeHtml(String(shot.variables.text ?? ''));
  return {
    css: `.${id}-kicker { font-family: "NotoSansSC", sans-serif; color: var(--${id}); font-size: 28px; letter-spacing: 0.2em; }
.${id}-headline { font-family: "NotoSansSC", sans-serif; color: var(--${id}); font-size: 116px; font-weight: 700; }`,
    html: `<div class="${id}-kicker" id="${id}-kicker">篮球教学</div>
<h1 class="${id}-headline" id="${id}-text" data-var-text="text">${text}</h1>`,
    script: `const tl = gsap.timeline({paused: true});
tl.fromTo("#${id}-kicker", {opacity: 0, y: 24}, {opacity: 1, y: 0, duration: 0.5}, 0);
tl.fromTo("#${id}-text", {opacity: 0, y: 40}, {opacity: 1, y: 0, duration: 0.6}, 0.25);`,
  };
}
