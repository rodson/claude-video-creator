import { normalizeText } from '../stages/timing.js';
import type { Finding, Project, Shot } from '../schema/project.js';
import {
  ACTION_SAFE_FRACTION,
  HERO_MIN_FRACTION,
  TEXT_HOLD_BASE_SEC,
  TEXT_HOLD_PER_WORD_SEC,
  TITLE_SAFE_FRACTION,
} from './constants.js';

/** Per-shot-type variable schema (spec §5.5 "变量过模板 schema"). */
export const REQUIRED_VARIABLES: Record<Shot['type'], string[]> = {
  demo: ['src'],
  board: ['playerNumbers'],
  rule: ['text', 'clauseId'],
  shot3d: [],
  title: ['text'],
  caption: ['text'],
};

/** Pure storyboard checks: variable schema, readable text hold, safe zones, hero size. */
export function validateStoryboard(p: Project): Finding[] {
  const findings: Finding[] = [];
  for (const shot of p.shots) {
    const v = shot.variables;
    const ref = `#${shot.id}`;
    const missing = REQUIRED_VARIABLES[shot.type].filter(key => v[key] === undefined);
    if (missing.length > 0) {
      findings.push({
        code: 'variable_schema',
        message: `镜头 ${shot.id} (${shot.type}) 缺少模板变量：${missing.join(', ')}`,
        ref,
        beatId: shot.beatId,
        severity: 'error',
      });
    }
    const wordsOnScreen = shot.wordsOnScreen ?? normalizeText(String(v.text ?? '')).length;
    const requiredSec = shot.minReadableSec ?? TEXT_HOLD_BASE_SEC + TEXT_HOLD_PER_WORD_SEC * wordsOnScreen;
    if ((shot.duration ?? 0) < requiredSec) {
      findings.push({
        code: 'text_hold_too_short',
        message: `镜头 ${shot.id} 屏显 ${wordsOnScreen} 字需至少 ${requiredSec.toFixed(1)}s（0.5s + 0.3s/字），当前 ${(shot.duration ?? 0).toFixed(2)}s`,
        ref,
        beatId: shot.beatId,
        severity: 'error',
      });
    }
    if (typeof v.heroFraction === 'number' && v.heroFraction < HERO_MIN_FRACTION) {
      findings.push({
        code: 'hero_too_small',
        message: `镜头 ${shot.id} 主体仅占画面 ${(v.heroFraction * 100).toFixed(0)}%，需 ≥ ${HERO_MIN_FRACTION * 100}%`,
        ref, severity: 'error', beatId: shot.beatId,
      });
    }
    if (typeof v.titleSafe === 'number' && v.titleSafe > TITLE_SAFE_FRACTION) {
      findings.push({
        code: 'outside_title_safe',
        message: `镜头 ${shot.id} 关键文字占用 ${(v.titleSafe * 100).toFixed(0)}%，超出 ${TITLE_SAFE_FRACTION * 100}% 标题安全区`,
        ref, severity: 'error', beatId: shot.beatId,
      });
    }
    if (typeof v.actionSafe === 'number' && v.actionSafe > ACTION_SAFE_FRACTION) {
      findings.push({
        code: 'outside_action_safe',
        message: `镜头 ${shot.id} 内容占用 ${(v.actionSafe * 100).toFixed(0)}%，超出 ${ACTION_SAFE_FRACTION * 100}% 动作安全区`,
        ref, severity: 'error', beatId: shot.beatId,
      });
    }
  }
  return findings;
}
