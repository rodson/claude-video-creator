import type { Finding, Project } from '../schema/project.js';

/**
 * Pure knowledge check. `sourceRefs` in project.json IS the indexed copy of the
 * user's notes (importNotes writes verbatim entries there). Look up by exact id,
 * compare text for exact equality — no similarity or fuzzy matching, so clauses
 * with near-identical wording can never be confused.
 */
export function validateKnowledge(p: Project): Finding[] {
  const findings: Finding[] = [];
  const byId = new Map(p.sourceRefs.map(r => [r.id, r]));
  for (const beat of p.beats) {
    for (const id of beat.sourceRefs) {
      if (!byId.has(id)) {
        findings.push({ code: 'missing_source_ref', message: `beat ${beat.id} 指向不存在的讲义条目 ${id}；请导入讲义或修正条目编号`, ref: `beat:${beat.id}`, beatId: beat.id, severity: 'error' });
      }
    }
  }
  for (const shot of p.shots) {
    if (shot.type !== 'rule') continue;
    const ref = `#${shot.id}`;
    const beat = p.beats.find(b => b.id === shot.beatId);
    if (beat && beat.sourceRefs.length > 0 && !shot.sourceRefs.some(id => beat.sourceRefs.includes(id))) {
      findings.push({
        code: 'clause_mismatch',
        message: `规则镜头 ${shot.id} 命中了 beat ${beat.id} 未指定的条目 (${shot.sourceRefs.join(', ')})；脚本指定 ${beat.sourceRefs.join(', ')}，相近措辞不得模糊命中`,
        ref, severity: 'error', beatId: beat.id,
      });
    }
    if (shot.sourceRefs.length === 0) {
      findings.push({
        code: 'missing_source_ref',
        message: `规则镜头 ${shot.id} 没有指定讲义条目编号 (sourceRefs)，请指向 knowledge/ 中的具体条目`,
        ref, severity: 'error', beatId: shot.beatId,
      });
      continue;
    }
    for (const id of shot.sourceRefs) {
      const entry = byId.get(id);
      if (!entry) {
        findings.push({
          code: 'missing_source_ref',
          message: `规则镜头 ${shot.id} 指向的讲义条目 ${id} 不存在；请导入讲义或修正条目编号`,
          ref, severity: 'error', beatId: shot.beatId,
        });
        continue;
      }
      if (typeof shot.variables.clauseId === 'string' && !shot.sourceRefs.includes(shot.variables.clauseId)) {
        findings.push({
          code: 'clause_mismatch',
          message: `规则镜头 ${shot.id} 屏显条目编号 ${shot.variables.clauseId} 与 sourceRefs 不一致 (${shot.sourceRefs.join(', ')})`,
          ref, severity: 'error', beatId: shot.beatId,
        });
      }
    }
    const entries = shot.sourceRefs.map(id => byId.get(id)).filter((e): e is NonNullable<typeof e> => e !== undefined);
    const text = String(shot.variables.text ?? '');
    if (text.length > 0 && entries.length > 0 && !entries.some(e => text === e.text || text === e.id)) {
      findings.push({
        code: 'clause_mismatch',
        message: `规则镜头 ${shot.id} 的条文文字与所引条目 (${shot.sourceRefs.join(', ')}) 都不逐字一致；不得改写讲义措辞`,
        ref, severity: 'error', beatId: shot.beatId,
      });
    }
  }
  return findings;
}
