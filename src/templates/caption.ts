import { escapeHtml, type SceneParts, type TemplateContext } from './motion.js';
import type { Shot } from '../schema/project.js';

/**
 * Catalog candidate: `caption-highlight` (component, "Red background sweep behind
 * each active word"). Rejected: CDN GSAP + hardcoded word timing would create a
 * second clock; captions here sit on the single captions track and use word times
 * compiled from the narration transcript.
 */
export function renderCaption(shot: Shot, _ctx: TemplateContext): SceneParts {
  const id = shot.id;
  const text = escapeHtml(String(shot.variables.text ?? ''));
  return {
    css: `.${id}-caption { font-family: "NotoSansSC", sans-serif; color: var(--${id}); font-size: 64px; text-align: center; text-shadow: 0 4px 16px #000; }`,
    html: `<div class="${id}-caption" id="${id}-text" data-var-text="text">${text}</div>`,
    script: `const tl = gsap.timeline({paused: true});
tl.fromTo("#${id}-text", {opacity: 0}, {opacity: 1, duration: 0.2}, 0);`,
  };
}
