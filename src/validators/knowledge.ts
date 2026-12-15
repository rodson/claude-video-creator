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
  for (const shot of p.shots) {
    if (shot.type !== 'rule') continue;
    const ref = `#${shot.id}`;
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
      const text = String(shot.variables.text ?? '');
      if (text !== entry.text && text !== entry.id) {
        findings.push({
          code: 'clause_mismatch',
          message: `规则镜头 ${shot.id} 的条文文字与讲义条目 ${id} 不逐字一致；原文「${entry.text}」，不得改写措辞`,
          ref, severity: 'error', beatId: shot.beatId,
        });
      }
    }
  }
  return findings;
}
