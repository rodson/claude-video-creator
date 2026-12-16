import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { parseProject, type Project } from '../../src/schema/project';
import { readProject, writeProject } from '../../src/schema/io';
import { run, type CliDeps } from '../../src/cli/main';
import { setApproval } from '../../src/cli/approvals';
import { baselinePath, writeBaseline } from '../../src/cli/revise';
import { renderSpec } from '../../src/stages/spec';
import type { CommandRunner } from '../../src/util/command';

const SLUG = 't10-cli';
const INIT_SLUG = 't10-cli-init';
const dir = join('projects', SLUG);
const initDir = join('projects', INIT_SLUG);
const scene = (id: string) => join(dir, 'compositions', `${id}.html`);

function fixture(): Project {
  return parseProject({
    version: 1, slug: SLUG, meta: { title: '走步', category: 'rule' },
    narration: {
      audioRef: 'assets/narration.wav', duration: 12,
      transcript: { words: [
        { text: '走步', start: 0, end: 2 },
        { text: '中枢脚', start: 2, end: 6 },
        { text: '条文编号', start: 6, end: 12 },
      ] },
    },
    beats: [
      { id: 'beat-1', narration: '走步', onScreenText: '走步' },
      { id: 'beat-2', narration: '中枢脚', onScreenText: '中枢脚' },
      { id: 'beat-3', narration: '条文编号', onScreenText: '条文编号' },
    ],
    shots: [
      { id: 'title-1', type: 'title', beatId: 'beat-1', variables: { text: '走步' } },
      { id: 'rule-1', type: 'rule', beatId: 'beat-2', variables: { text: '中枢脚', clauseId: 'notes-1' }, sourceRefs: ['notes-1'] },
      { id: 'caption-1', type: 'caption', beatId: 'beat-3', variables: { text: '条文编号' } },
    ],
    sourceRefs: [{ id: 'notes-1', text: '中枢脚', source: 'notes.txt:1' }],
  });
}

function deps() {
  const calls: string[][] = [];
  const out: string[] = [];
  const http: string[] = [];
  const commandRunner: CommandRunner = {
    async run(cmd, args) {
      calls.push([cmd, ...args]);
      if (args.includes('catch-up')) return { stdout: '{"ok":true}', stderr: '', code: 0 };
      if (args.includes('--since')) return { stdout: '{"edited":[]}', stderr: '', code: 0 };
      if (args.includes('timeline')) return { stdout: '{"clips":[]}', stderr: '', code: 0 };
      if (args.includes('preview')) return { stdout: '{"port":4173}', stderr: '', code: 0 };
      if (args.includes('transcribe')) {
        return { stdout: '{"words":[{"word":"走步","start":0,"end":2},{"word":"中枢脚","start":2,"end":6},{"word":"条文编号","start":6,"end":12}]}', stderr: '', code: 0 };
      }
      if (cmd === 'ffprobe') {
        return { stdout: JSON.stringify({ format: { duration: '12', size: '1000' }, streams: [{ codec_type: 'audio' }] }), stderr: '', code: 0 };
      }
      return { stdout: '{}', stderr: '', code: 0 };
    },
  };
  const cli: CliDeps = {
    commandRunner,
    confirm: () => true,
    out: line => out.push(line),
    httpCheck: async url => { http.push(url); return 200; },
  };
  return { cli, calls, out, http };
}

function approveThroughStoryboard(): void {
  for (const gate of ['idea', 'script', 'storyboard'] as const) {
    setApproval(SLUG, gate);
  }
}

function ingestCalls(calls: string[][]): string[][] {
  return calls.filter(c => c[0] === 'ffprobe' || c.includes('transcribe'));
}

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  writeProject(SLUG, fixture());
});

afterEach(() => {
  rmSync(initDir, { recursive: true, force: true });
});

test('test_cli_refuses_stage_until_previous_gate_approved', async () => {
  const { cli, out } = deps();
  expect(await run(['gate', 'script', SLUG], cli)).not.toBe(0);
  expect(out.join('\n')).toContain('idea');
  expect(await run(['approve', 'idea', SLUG], cli)).toBe(0);
  expect(await run(['gate', 'script', SLUG], cli)).toBe(0);
  const { cli: cli2, out: out2 } = deps();
  expect(await run(['gate', 'storyboard', SLUG], cli2)).not.toBe(0);
  expect(out2.join('\n')).toContain('script');
  expect(() => setApproval(SLUG, 'preview')).toThrow();
  expect(await run(['approve', 'script', SLUG], cli2)).toBe(0);
  expect(readProject(SLUG).approvals.script).toBe(true);
});

test('test_approve_refuses_without_tty_confirmation', async () => {
  const { cli, out } = deps();
  delete cli.confirm;
  expect(await run(['approve', 'idea', SLUG], cli)).not.toBe(0);
  expect(out.join('\n')).toContain('TTY');
  expect(readProject(SLUG).approvals.idea).toBe(false);
  cli.confirm = () => false;
  expect(await run(['approve', 'idea', SLUG], cli)).not.toBe(0);
  expect(readProject(SLUG).approvals.idea).toBe(false);
  cli.confirm = () => true;
  expect(await run(['approve', 'idea', SLUG], cli)).toBe(0);
  expect(readProject(SLUG).approvals.idea).toBe(true);
});

test('test_init_refuses_to_overwrite_existing_project', async () => {
  const before = readFileSync(join(dir, 'project.json'), 'utf8');
  const { cli, out } = deps();
  expect(await run(['init', SLUG], cli)).not.toBe(0);
  expect(readFileSync(join(dir, 'project.json'), 'utf8')).toBe(before);
  expect(out.join('\n')).toContain('拒绝覆盖');
  expect(await run(['init', INIT_SLUG, '--category', 'tactic', '--title', '战术'], cli)).toBe(0);
  const created = readProject(INIT_SLUG);
  expect(created).toMatchObject({ slug: INIT_SLUG, meta: { category: 'tactic', title: '战术' } });
  expect(created.approvals.idea).toBe(false);
});

test('test_materials_does_not_ingest_before_inbox_exists', async () => {
  const { cli, calls } = deps();
  approveThroughStoryboard();
  expect(await run(['materials', SLUG], cli)).toBe(0);
  expect(existsSync(join(dir, 'material-request.json'))).toBe(true);
  expect(existsSync(join(dir, 'script.md'))).toBe(true);
  expect(ingestCalls(calls)).toHaveLength(0);
  mkdirSync(join(dir, 'inbox'), { recursive: true });
  writeFileSync(join(dir, 'inbox', 'narration.wav'), 'placeholder', 'utf8');
  expect(await run(['ingest', SLUG], cli)).toBe(0);
  const after = ingestCalls(calls);
  expect(after.some(c => c[0] === 'ffprobe')).toBe(true);
  expect(after.some(c => c.includes('transcribe'))).toBe(true);
  expect(existsSync(join(dir, 'storyboard.md'))).toBe(true);
  expect(await run(['views', SLUG], cli)).toBe(0);
});

test('test_compile_only_rewrites_selected_scenes', async () => {
  const { cli } = deps();
  approveThroughStoryboard();
  setApproval(SLUG, 'materials');
  expect(await run(['compile', SLUG], cli)).toBe(0);
  const marker = '<!-- ONLY-MARKER -->';
  for (const id of ['title-1', 'rule-1', 'caption-1']) {
    writeFileSync(scene(id), `${readFileSync(scene(id), 'utf8')}${marker}`, 'utf8');
  }
  expect(await run(['compile', SLUG, '--only', 'caption-1'], cli)).toBe(0);
  expect(readFileSync(scene('title-1'), 'utf8')).toContain(marker);
  expect(readFileSync(scene('rule-1'), 'utf8')).toContain(marker);
  expect(readFileSync(scene('caption-1'), 'utf8')).not.toContain(marker);
});

test('test_validate_prints_findings_and_fails', async () => {
  const bad = readProject(SLUG);
  bad.beats[0].narration = '走步'.repeat(12);
  writeProject(SLUG, bad);
  const { cli, out } = deps();
  expect(await run(['validate', SLUG], cli)).not.toBe(0);
  expect(out.join('\n')).toContain('too_many_spoken_words');
  const findings = JSON.parse(out.at(-1)!);
  expect(Array.isArray(findings)).toBe(true);
  expect(findings.some((f: { code: string }) => f.code === 'too_many_spoken_words')).toBe(true);
});

test('test_revise_requires_baseline', async () => {
  const { cli, out } = deps();
  expect(await run(['revise', SLUG], cli)).not.toBe(0);
  expect(out.join('\n')).toContain('catch-up');
});

test('test_catch_up_writes_baseline', async () => {
  const { cli } = deps();
  expect(await run(['catch-up', SLUG], cli)).toBe(0);
  expect(existsSync(baselinePath(SLUG))).toBe(true);
  expect(JSON.parse(readFileSync(baselinePath(SLUG), 'utf8')).slug).toBe(SLUG);
});

test('test_revise_requires_materials_approval', async () => {
  const { cli, out } = deps();
  approveThroughStoryboard();
  expect(await run(['catch-up', SLUG], cli)).toBe(0);
  expect(existsSync(baselinePath(SLUG))).toBe(true);
  expect(await run(['revise', SLUG], cli)).not.toBe(0);
  expect(out.join('\n')).toContain('关卡 materials 未确认');
  expect(existsSync(baselinePath(SLUG))).toBe(true);
});

test('test_revise_uses_conservative_only_and_refreshes_spec', async () => {
  const { cli } = deps();
  approveThroughStoryboard();
  setApproval(SLUG, 'materials');
  expect(await run(['compile', SLUG], cli)).toBe(0);
  expect(await run(['catch-up', SLUG], cli)).toBe(0);
  const marker = '<!-- CLI-MARKER -->';
  for (const id of ['title-1', 'rule-1', 'caption-1']) {
    writeFileSync(scene(id), `${readFileSync(scene(id), 'utf8')}${marker}`, 'utf8');
  }
  const variables = readProject(SLUG);
  // A middle shot: conservative `only` must include this shot and all downstream shots.
  variables.shots.find(s => s.id === 'rule-1')!.variables.color = '#ff0000';
  writeProject(SLUG, variables);
  expect(await run(['revise', SLUG], cli)).toBe(0);
  expect(readFileSync(scene('title-1'), 'utf8')).toContain(marker);
  expect(readFileSync(scene('rule-1'), 'utf8')).not.toContain(marker);
  expect(readFileSync(scene('rule-1'), 'utf8')).toContain('--rule-1: #ff0000;');
  expect(readFileSync(scene('caption-1'), 'utf8')).not.toContain(marker);
  expect(readFileSync(join(dir, 'SPEC.md'), 'utf8')).toBe(renderSpec(readProject(SLUG)));
  expect(existsSync(baselinePath(SLUG))).toBe(false);

  // Structural change → full compile; scenes absent from the current project are removed.
  writeBaseline(SLUG, readProject(SLUG));
  const structural = readProject(SLUG);
  structural.shots = structural.shots.filter(s => s.id !== 'title-1');
  writeProject(SLUG, structural);
  for (const id of ['title-1', 'rule-1', 'caption-1']) {
    writeFileSync(scene(id), `${readFileSync(scene(id), 'utf8')}${marker}`, 'utf8');
  }
  writeFileSync(join(dir, 'title-1.motion.json'), '{}\n', 'utf8');
  expect(await run(['revise', SLUG], cli)).toBe(0);
  expect(existsSync(scene('title-1'))).toBe(false);
  expect(existsSync(join(dir, 'title-1.motion.json'))).toBe(false);
  expect(readFileSync(scene('rule-1'), 'utf8')).not.toContain(marker);
  expect(readFileSync(scene('caption-1'), 'utf8')).not.toContain(marker);
  expect(readFileSync(join(dir, 'SPEC.md'), 'utf8')).toBe(renderSpec(readProject(SLUG)));
  expect(existsSync(baselinePath(SLUG))).toBe(false);
});

test('test_preview_prints_studio_url_and_checks_http_200', async () => {
  const { cli, out, http, calls } = deps();
  expect(await run(['preview', SLUG], cli)).toBe(0);
  expect(out.join('\n')).toContain(`/#project/${SLUG}`);
  expect(http).toHaveLength(1);
  expect(http[0]).toContain('localhost:4173');
  expect(calls.some(c => c.includes('preview') && c.includes('--background'))).toBe(true);
  const broken = deps();
  broken.cli.httpCheck = async () => 503;
  expect(await run(['preview', SLUG], broken.cli)).not.toBe(0);
});
