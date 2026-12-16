import { existsSync } from 'node:fs';
import { projectPath, writeProject } from '../schema/io.js';
import { parseProject, type Project } from '../schema/project.js';

export function initProject(
  slug: string,
  opts?: { category?: Project['meta']['category']; title?: string },
): Project {
  const path = projectPath(slug);
  if (existsSync(path)) throw new Error(`project.json 已存在，拒绝覆盖：${path}`);
  const p = parseProject({
    version: 1,
    slug,
    meta: { category: opts?.category ?? 'rule', title: opts?.title ?? '' },
  });
  writeProject(slug, p);
  return p;
}
