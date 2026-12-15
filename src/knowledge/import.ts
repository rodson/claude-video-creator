import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { PROJECT_ROOT, type SourceRef } from '../schema/project.js';
import type { CommandRunner } from '../util/command.js';

/** Split the user's own notes into numbered verbatim entries; never rewrite a line. */
export async function importNotes(slug: string, paths: string[], _runner?: CommandRunner): Promise<SourceRef[]> {
  const dir = join(PROJECT_ROOT, slug);
  const knowledgeDir = join(dir, 'knowledge');
  mkdirSync(knowledgeDir, { recursive: true });
  let files = paths;
  if (files.length === 0) {
    const inboxKnowledge = join(dir, 'inbox', 'knowledge');
    files = exists(inboxKnowledge)
      ? readdirSync(inboxKnowledge, { withFileTypes: true })
          .filter(e => e.isFile() && /\.(txt|md)$/i.test(e.name))
          .map(e => join(inboxKnowledge, e.name))
      : [];
  }
  const refs: SourceRef[] = [];
  for (const path of files.map(f => resolveNote(dir, f))) {
    const lines = readFileSync(path, 'utf8').split(/\r?\n/).filter(line => line.trim().length > 0);
    lines.forEach((line, i) => {
      const id = `notes-${refs.length + 1}`;
      refs.push({ id, text: line, source: `${basename(path)}:${i + 1}` });
      writeFileSync(join(knowledgeDir, `${id}.txt`), line, 'utf8');
    });
  }
  return refs;
}

function exists(path: string): boolean {
  try { readdirSync(path); return true; } catch { return false; }
}

function resolveNote(dir: string, path: string): string {
  if (path.startsWith('/')) return path;
  const inProject = join(dir, path);
  try { readFileSync(inProject); return inProject; } catch { return path; }
}
