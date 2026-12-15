import { escapeHtml, type SceneParts, type TemplateContext } from './motion.js';
import type { Shot } from '../schema/project.js';

/** rule: court line + violation animation; on-screen clause id is verbatim from knowledge/. */
export function renderRule(shot: Shot, _ctx: TemplateContext): SceneParts {
  const id = shot.id;
  const clauseId = escapeHtml(String(shot.variables.clauseId ?? shot.sourceRefs[0] ?? ''));
  const text = escapeHtml(String(shot.variables.text ?? ''));
  return {
    css: `.rule-court { width: 100%; height: 100%; }
.${id}-clause { font-family: "NotoSansSC", sans-serif; color: var(--${id}); font-size: 36px; }
.${id}-text { font-family: "NotoSansSC", sans-serif; color: var(--${id}); font-size: 64px; }`,
    html: `<svg class="rule-court" viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet" aria-label="球场标线与违例">
  <rect x="0" y="0" width="560" height="300" fill="#123c2a" stroke="#ffffff" stroke-width="2" />
  <rect x="0" y="75" width="115" height="150" fill="none" stroke="#ffffff" stroke-width="2" />
  <circle cx="115" cy="150" r="45" fill="none" stroke="#ffffff" stroke-width="2" />
  <circle id="${id}-marker" cx="200" cy="150" r="16" fill="var(--${id})" />
</svg>
<div class="${id}-clause" id="${id}-clause">${clauseId}</div>
<div class="${id}-text" id="${id}-text" data-var-text="text">${text}</div>`,
    script: `const tl = gsap.timeline({paused: true});
tl.fromTo("#${id}-marker", {x: 0, y: 0}, {x: 120, y: -20, duration: 0.8}, 0.2);
tl.fromTo("#${id}-text", {opacity: 0}, {opacity: 1, duration: 0.4}, 0.4);`,
  };
}
