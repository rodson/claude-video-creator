import { escapeHtml, type SceneParts, type TemplateContext } from './motion.js';
import type { Shot } from '../schema/project.js';

/** board: true-proportion half court (28m × 15m at 20px/m), 5 numbered players, GSAP fromTo reveals. */
export function renderBoard(shot: Shot, _ctx: TemplateContext): SceneParts {
  const id = shot.id;
  const numbers = Array.isArray(shot.variables.playerNumbers)
    ? shot.variables.playerNumbers as number[]
    : [1, 2, 3, 4, 5];
  const players = numbers.slice(0, 5).map((n, i) =>
    `<g id="${id}-player-${i + 1}" class="player" transform="translate(${120 + i * 90}, ${220 - (i % 2) * 60})">
      <circle r="18" fill="var(--${id})" />
      <text x="0" y="7" text-anchor="middle" font-size="18" fill="#101820">${n}</text>
    </g>`).join('\n');
  return {
    css: `.board { width: 100%; height: 100%; }
.board .player text { font-family: "NotoSansSC", sans-serif; }
.${id}-label { font-family: "NotoSansSC", sans-serif; color: var(--${id}); font-size: 44px; }`,
    html: `<svg class="board" viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet" aria-label="半场战术板">
  <rect x="0" y="0" width="560" height="300" fill="#123c2a" stroke="#ffffff" stroke-width="2" />
  <line x1="0" y1="150" x2="560" y2="150" stroke="#ffffff" stroke-width="2" />
  <rect x="0" y="75" width="115" height="150" fill="none" stroke="#ffffff" stroke-width="2" />
  <path d="M 0 45 A 160 160 0 0 1 0 255" fill="none" stroke="#ffffff" stroke-width="2" />
  <circle cx="115" cy="150" r="45" fill="none" stroke="#ffffff" stroke-width="2" />
  <path id="${id}-pass-line" d="M 120 220 L 300 120" fill="none" stroke="var(--${id})" stroke-width="4" stroke-dasharray="12 8" />
  ${players}
</svg>
<div class="${id}-label" id="${id}-text" data-var-text="text">${escapeHtml(String(shot.variables.text ?? ''))}</div>`,
    script: `const tl = gsap.timeline({paused: true});
tl.fromTo("#${id}-pass-line", {opacity: 0, drawSVG: 0}, {opacity: 1, duration: 0.6}, 0);
${numbers.slice(0, 5).map((_, i) => `tl.fromTo("#${id}-player-${i + 1}", {opacity: 0, x: -40}, {opacity: 1, x: 0, duration: 0.4}, ${(i * 0.35).toFixed(2)});`).join('\n')}`,
  };
}
