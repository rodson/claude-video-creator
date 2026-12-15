import type { Shot } from '../schema/project.js';
import { escapeHtml, sceneVariables, type TemplateContext } from './motion.js';
import { renderBoard } from './board.js';
import { renderCaption } from './caption.js';
import { renderDemo } from './demo.js';
import { renderRule } from './rule.js';
import { renderTitle } from './title.js';

export { generateMotionSidecar } from './motion.js';
export type { MotionAssertion, MotionDoc, TemplateContext } from './motion.js';

const RENDERERS = {
  demo: renderDemo,
  board: renderBoard,
  rule: renderRule,
  title: renderTitle,
  caption: renderCaption,
};

/** Render one typed scene as a self-contained HyperFrames sub-composition. */
export function renderScene(shot: Shot, ctx: TemplateContext): string {
  if (shot.type === 'shot3d') {
    throw new Error(`shot3d template is deferred (spec §5.9): shot ${shot.id} has no renderer`);
  }
  const id = shot.id;
  const start = shot.start ?? 0;
  const duration = shot.duration ?? 1;
  const color = String(shot.variables.color ?? '#ffffff');
  const parts = RENDERERS[shot.type](shot, ctx);
  const captions = shot.type === 'caption' ? ' data-track-kind="captions"' : '';
  return `<!doctype html>
<html lang="zh-CN" data-composition-id="${id}" data-composition-duration="${duration}" data-composition-variables='${JSON.stringify(sceneVariables(shot))}'>
<head>
<meta charset="utf-8">
<style>
@font-face { font-family: "NotoSansSC"; src: url("${ctx.fontFacePath}") format("woff2"); font-display: swap; }
:root { --${id}: ${color}; }
.clip { position: relative; width: 100%; height: 100%; box-sizing: border-box; color: var(--${id}); font-family: "NotoSansSC", sans-serif; overflow: hidden; background: ${escapeHtml(String(shot.variables.background ?? '#101820'))}; }
${parts.css}
</style>
</head>
<body>
<template>
<div class="clip" id="${id}-host" data-start="${start}" data-duration="${duration}" data-var-text="${escapeHtml(String(shot.variables.text ?? ''))}" data-var-src="${escapeHtml(String(shot.variables.src ?? ''))}"${captions}>
${parts.html}
</div>
</template>
<script>
window.__timelines = window.__timelines || {};
${parts.script}
window.__timelines["${id}"] = tl;
</script>
</body>
</html>
`;
}
