import type { Project, Shot } from '../schema/project.js';

export type MotionKind = 'appearsBy' | 'before' | 'staysInFrame' | 'keepsMoving';
export type MotionAssertion = {
  kind: MotionKind;
  selector: string;
  bySec?: number;
  a?: string;
  b?: string;
};
export type MotionDoc = { duration: number; assertions: MotionAssertion[] };
export type TemplateContext = { project: Project; fontFacePath: string };
export type SceneParts = { css: string; html: string; script: string };

/** Deterministic assertions derived from the declarative motionIntent on a shot. */
export function generateMotionSidecar(shot: Shot): MotionDoc {
  const assertions: MotionAssertion[] = [
    { kind: 'staysInFrame', selector: `#${shot.id}-host` },
    ...shot.motionIntent.map(intent => ({
      kind: intent.kind,
      selector: intent.selector || `#${shot.id}-text`,
      ...(intent.bySec === undefined ? {} : { bySec: intent.bySec }),
      ...(intent.a === undefined ? {} : { a: intent.a }),
      ...(intent.b === undefined ? {} : { b: intent.b }),
    })),
  ];
  return { duration: shot.duration ?? 0, assertions };
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Variables advertised to Studio as data-composition-variables. */
export function sceneVariables(shot: Shot): Array<{ id: string; type: string; default: string }> {
  return [
    { id: 'text', type: 'string', default: String(shot.variables.text ?? '') },
    { id: 'src', type: 'string', default: String(shot.variables.src ?? '') },
    { id: 'color', type: 'string', default: String(shot.variables.color ?? '#ffffff') },
  ];
}
