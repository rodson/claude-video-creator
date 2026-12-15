import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PROJECT_ROOT, parseProject, type Project } from './project.js';

/** Deterministic JSON: keys in fixed (sorted) order, arrays keep their order. */
export function stableStringify(value: unknown): string {
  const normalize = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(normalize);
    if (v !== null && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v as Record<string, unknown>).sort()) {
        const child = (v as Record<string, unknown>)[key];
        if (child !== undefined) out[key] = normalize(child);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(normalize(value), null, 2);
}

export function projectPath(slug: string): string {
  return join(PROJECT_ROOT, slug, 'project.json');
}

export function readProject(slug: string): Project {
  return parseProject(JSON.parse(readFileSync(projectPath(slug), 'utf8')));
}

export function writeProject(slug: string, p: Project): void {
  const path = projectPath(slug);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${stableStringify(p)}\n`, 'utf8');
}
