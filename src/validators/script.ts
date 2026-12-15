import { normalizeText } from '../stages/timing.js';
import type { Finding, Project } from '../schema/project.js';
import { NEW_INFO_MAX_SEC, NEW_INFO_MIN_SEC, WORDS_PER_BEAT } from './constants.js';

/** Pure script checks: words per beat and the 2–4s new-information cadence. */
export function validateScript(p: Project): Finding[] {
  const findings: Finding[] = [];
  for (const beat of p.beats) {
    const spoken = normalizeText(beat.narration).length;
    if (spoken > WORDS_PER_BEAT) {
      findings.push({
        code: 'too_many_spoken_words',
        message: `beat "${beat.id}" 有 ${spoken} 个解说词，超过每拍约 ${WORDS_PER_BEAT} 个；请拆拍或删减`,
        beatId: beat.id,
        ref: `beat:${beat.id}`,
        severity: 'error',
      });
    }
  }
  const timed = p.shots.filter(s => s.start !== undefined).sort((a, b) => a.start! - b.start!);
  for (let i = 1; i < timed.length; i++) {
    const gap = timed[i].start! - timed[i - 1].start!;
    if (gap > NEW_INFO_MAX_SEC) {
      findings.push({
        code: 'silent_gap',
        message: `镜头 ${timed[i - 1].id} → ${timed[i].id} 间隔 ${gap.toFixed(2)}s 没有新信息；应每 ${NEW_INFO_MIN_SEC}–${NEW_INFO_MAX_SEC}s 有新信息`,
        ref: `#${timed[i].id}`,
        beatId: timed[i].beatId,
        severity: 'error',
      });
    }
  }
  return findings;
}
