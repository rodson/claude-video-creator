import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { parseProject } from '../../src/schema/project';
import { readProject, writeProject } from '../../src/schema/io';
import { run, type CliDeps } from '../../src/cli/main';
import { setApproval } from '../../src/cli/approvals';
import type { AgentRunner } from '../../src/agent/orchestrator';
import type { CommandRunner } from '../../src/util/command';

const SLUG = 't10-cli';
const dir = join('projects', SLUG);

function deps() {
  const calls: string[][] = [];
  const out: string[] = [];
  const http: string[] = [];
  const commandRunner: CommandRunner = {
    async run(_cmd, args) {
      calls.push(args);
      if (args.includes('catch-up')) return { stdout: '{"ok":true}', stderr: '', code: 0 };
      if (args.includes('--since')) return { stdout: '{"edited":[]}', stderr: '', code: 0 };
      if (args.includes('timeline')) return { stdout: '{"clips":[]}', stderr: '', code: 0 };
      if (args.includes('preview')) return { stdout: '{"port":4173}', stderr: '', code: 0 };
      return { stdout: '{}', stderr: '', code: 0 };
    },
  };
  const agentRunner: AgentRunner = { query: () => (async function* () { yield { type: 'result' }; })() };
  const cli: CliDeps = {
    commandRunner,
    agentRunner,
    out: line => out.push(line),
    httpCheck: async url => { http.push(url); return 200; },
  };
  return { cli, calls, out, http };
}

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  writeProject(SLUG, parseProject({
    version: 1, slug: SLUG, meta: { title: '走步', category: 'rule' },
    narration: { audioRef: 'assets/narration.wav', duration: 4.5, transcript: { words: [{ text: '走步', start: 0, end: 4 }] } },
    beats: [{ id: 'beat-1', narration: '走步', onScreenText: '走步' }],
    shots: [{ id: 'rule-1', type: 'rule', beatId: 'beat-1', variables: { text: '走步', clauseId: 'notes-1' }, sourceRefs: ['notes-1'] }],
  }));
});

test('test_cli_refuses_stage_until_previous_gate_approved', async () => {
  const { cli, out } = deps();
  expect(await run(['script', SLUG], cli)).not.toBe(0);
  expect(out.join('\n')).toContain('idea');
  expect(await run(['approve', 'idea', SLUG], cli)).toBe(0);
  expect(await run(['script', SLUG], cli)).toBe(0);
  const { cli: cli2, out: out2 } = deps();
  expect(await run(['storyboard', SLUG], cli2)).not.toBe(0);
  expect(out2.join('\n')).toContain('script');
  expect(() => setApproval(SLUG, 'preview')).toThrow();
  expect(await run(['approve', 'script', SLUG], cli2)).toBe(0);
  expect(readProject(SLUG).approvals.script).toBe(true);
});

test('test_revise_runs_catch_up_before_writing', async () => {
  const { cli, calls } = deps();
  expect(await run(['revise', SLUG, '把第二拍换成接球'], cli)).toBe(0);
  const semantic = calls.filter(c => !c.includes('history'));
  expect(semantic[0]).toContain('catch-up');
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
