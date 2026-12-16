import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stableStringify } from '../schema/io.js';
import { PROJECT_ROOT, parseProject, type Project } from '../schema/project.js';

export type RevisePlan = {
  structural: boolean;
  only?: string[];
  staleSceneIds: string[];
};

export class ReviseBaselineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReviseBaselineError';
  }
}

/** Baseline is a diff snapshot, never a second source of truth. */
export function baselinePath(slug: string): string {
  return join(PROJECT_ROOT, slug, '.revise-baseline.json');
}

export function writeBaseline(slug: string, p: Project): void {
  const path = baselinePath(slug);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${stableStringify(p)}\n`, 'utf8');
}

export function readBaseline(slug: string): Project {
  const path = baselinePath(slug);
  if (!existsSync(path)) throw new ReviseBaselineError(`缺少 ${path}，请先运行 catch-up ${slug}`);
  let p: Project;
  try {
    p = parseProject(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    throw new ReviseBaselineError(`${path} 不是有效的 project.json，请先运行 catch-up ${slug}`);
  }
  if (p.slug !== slug) throw new ReviseBaselineError(`baseline slug 不匹配：期望 ${slug}，实际 ${p.slug}；请先运行 catch-up ${slug}`);
  return p;
}

export function planRevise(baseline: Project, current: Project): RevisePlan {
  const staleSceneIds = baseline.shots
    .map(s => s.id)
    .filter(id => !current.shots.some(s => s.id === id));
  const ids = (p: Project) => p.shots.map(s => s.id);
  const structural = stableStringify(baseline.beats) !== stableStringify(current.beats)
    || stableStringify(ids(baseline)) !== stableStringify(ids(current));
  if (structural) return { structural: true, only: undefined, staleSceneIds };

  const baselineShots = new Map(baseline.shots.map(s => [s.id, stableStringify(s)]));
  const first = current.shots.findIndex(s => baselineShots.get(s.id) !== stableStringify(s));
  return {
    structural: false,
    only: first === -1 ? [] : current.shots.slice(first).map(s => s.id),
    staleSceneIds,
  };
}
