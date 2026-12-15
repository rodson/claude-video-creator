import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { parseProject, type Project } from '../../src/schema/project';
import { readProject, writeProject } from '../../src/schema/io';
import { GATES } from '../../src/schema/project';
import { requireApproval, setApproval } from '../../src/cli/approvals';
import { run, type CliDeps } from '../../src/cli/main';
import { compileProject } from '../../src/stages/compile';
import { IngestError, ingestInbox } from '../../src/stages/ingest';
import { deriveMaterialRequest, writeMaterialRequest } from '../../src/stages/materials';
import { runQa } from '../../src/stages/qa';
import { verifyOutput } from '../../src/stages/render';
import type { AgentRunner } from '../../src/agent/orchestrator';
import type { CommandRunner } from '../../src/util/command';

const SLUG = 'walking-violation';
const dir = join('projects', SLUG);
const FIX = 'fixtures/walking-violation';
const scene = (id: string) => join(dir, 'compositions', `${id}.html`);

const notes = readFileSync(join(FIX, 'notes.txt'), 'utf8').split(/\r?\n/).filter(Boolean);
const narrationFixture = JSON.parse(readFileSync(join(FIX, 'narration.json'), 'utf8'));
const probe = JSON.parse(readFileSync(join(FIX, 'probe.json'), 'utf8'));
const timelineFixture = JSON.parse(readFileSync(join(FIX, 'timeline.json'), 'utf8'));
const studioEditSnippet = readFileSync(join(FIX, 'studio-edit.html'), 'utf8');

function fixtureProject(): Project {
  return parseProject({
    version: 1,
    slug: SLUG,
    meta: { title: '走步规则讲解', category: 'rule', audience: '篮球初学者', targetDuration: 50 },
    idea: { point: '中枢脚', clarifications: [{ question: '观众起点', answer: '知道走步但不清楚中枢脚' }] },
    beats: [
      { id: 'beat-1', narration: '走步就是中枢脚移动', onScreenText: '走步' },
      { id: 'beat-2', narration: '例如接球先确立一只脚', onScreenText: '接球' },
      { id: 'beat-3', narration: '再迈出同时看标线', onScreenText: '标线' },
      { id: 'beat-4', narration: '与圈注最后记住', onScreenText: '圈注' },
      { id: 'beat-5', narration: '条文编号一次', onScreenText: '条文编号' },
    ],
    shots: [
      { id: 'title-1', type: 'title', beatId: 'beat-1', variables: { text: '走步规则' } },
      { id: 'demo-1', type: 'demo', beatId: 'beat-2', mediaRef: 'demo-walking.mp4', variables: { src: 'assets/demo-walking.mp4' }, annotations: [{ camera: '侧面 45°', angle: '低机位', repetitions: 3 }] },
      { id: 'board-1', type: 'board', beatId: 'beat-3', variables: { playerNumbers: [1, 2, 3, 4, 5] } },
      { id: 'rule-1', type: 'rule', beatId: 'beat-4', variables: { text: notes[0], clauseId: 'notes-1' }, sourceRefs: ['notes-1'] },
      { id: 'caption-1', type: 'caption', beatId: 'beat-5', variables: { text: '条文编号' } },
    ],
    assets: [
      { id: 'music-1', kind: 'music', path: 'assets/music.wav', status: 'validated', provenance: 'local-only', license: 'local MusicGen' },
      { id: 'sfx-1', kind: 'sfx', path: 'assets/sfx.wav', status: 'validated', provenance: 'local-only', license: 'offline bundled SFX' },
    ],
    sourceRefs: notes.map((text, i) => ({ id: `notes-${i + 1}`, text, source: `notes.txt:${i + 1}` })),
  });
}

function fakeRunner(opts: { noAudio?: boolean } = {}): { runner: CommandRunner; calls: string[][] } {
  const calls: string[][] = [];
  const ok = (stdout = '{}') => ({ stdout, stderr: '', code: 0 });
  const runner: CommandRunner = {
    async run(cmd, args) {
      calls.push(args);
      if (args.includes('check')) return ok(JSON.stringify({ ok: true, browserSkipped: false, errors: [], warnings: [] }));
      if (args.includes('snapshot')) return ok(JSON.stringify({ snapshots: [{ time: 2.5, path: 'frames/2.5.png' }, { time: 20, path: 'frames/20.png' }] }));
      if (args.includes('catch-up')) return ok('{"ok":true}');
      if (args.includes('--since')) return ok('{"edited":["compositions/rule-1.html"]}');
      if (args.includes('timeline') && args.includes('--json')) return ok(JSON.stringify(timelineFixture));
      if (args.includes('preview')) return ok('{"port":4173}');
      if (args.includes('render')) return ok('{"ok":true}');
      if (args.includes('transcribe')) return ok(JSON.stringify(narrationFixture));
      if (cmd === 'ffprobe') {
        if (args.some(a => a.includes('out.mp4'))) {
          return ok(JSON.stringify({ format: { duration: String(readProject(SLUG).narration!.duration), size: '98765' }, streams: [{ codec_type: 'video' }, { codec_type: 'audio' }] }));
        }
        return ok(JSON.stringify(opts.noAudio
          ? { streams: probe.streams.filter((s: { codec_type: string }) => s.codec_type !== 'audio'), format: probe.format }
          : probe));
      }
      if (cmd === 'ffmpeg') return ok('');
      return ok();
    },
  };
  return { runner, calls };
}

const noopAgent: AgentRunner = { query: () => (async function* () { yield { type: 'result' }; })() };
const editingAgent: AgentRunner = {
  query: () => {
    const p = readProject(SLUG);
    p.shots.find(s => s.id === 'caption-1')!.variables.text = '条文编号已改';
    writeProject(SLUG, p);
    return (async function* () { yield { type: 'result' }; })();
  },
};

function deps(runner: CommandRunner, agent = noopAgent): CliDeps {
  const out: string[] = [];
  return {
    commandRunner: runner,
    agentRunner: agent,
    out: line => out.push(line),
    httpCheck: async () => 200,
    ...{ outLines: out },
  } as CliDeps & { outLines: string[] };
}

test('test_vertical_slice_full_pipeline', async () => {
  // Setup: fresh project + user-provided inbox material.
  rmSync(dir, { recursive: true, force: true });
  writeProject(SLUG, fixtureProject());
  mkdirSync(join(dir, 'inbox', 'knowledge'), { recursive: true });
  writeFileSync(join(dir, 'inbox', 'narration.wav'), 'placeholder-narration', 'utf8');
  writeFileSync(join(dir, 'inbox', 'demo-walking.mp4'), 'placeholder-video', 'utf8');
  writeFileSync(join(dir, 'inbox', 'knowledge', 'notes.txt'), `${notes.join('\n')}\n`, 'utf8');
  const { runner, calls } = fakeRunner();
  const cli = deps(runner);
  const outLines = (cli as CliDeps & { outLines: string[] }).outLines;

  // ① 五个 approvals 关卡依次生效
  expect(await run(['storyboard', SLUG], cli)).not.toBe(0);
  expect(outLines.join('\n')).toContain('script');
  expect(() => setApproval(SLUG, 'preview')).toThrow();
  for (const gate of GATES) {
    expect(await run(['approve', gate, SLUG], cli)).toBe(0);
    expect(readProject(SLUG).approvals[gate]).toBe(true);
  }
  expect(() => requireApproval(SLUG, 'preview')).not.toThrow();
  expect(await run(['preview', SLUG], cli)).toBe(0);
  expect(outLines.join('\n')).toContain(`/#project/${SLUG}`);

  // ② required 素材全 validated，缺项报告含 '补录'
  const request = writeMaterialRequest(SLUG);
  expect(request.items.filter(i => i.kind === 'narration')).toHaveLength(1);
  expect(deriveMaterialRequest(readProject(SLUG)).items.find(i => i.kind === 'knowledge')!.required).toBe(true);
  let findings: string[] = [];
  try { await ingestInbox(SLUG, fakeRunner({ noAudio: true }).runner); }
  catch (err) { expect(err).toBeInstanceOf(IngestError); findings = (err as IngestError).findings.map(f => f.message); }
  expect(findings.some(m => m.includes('补录'))).toBe(true);
  const ingested = await ingestInbox(SLUG, runner);
  expect(ingested.assets.filter(a => a.id === 'narration.wav' || a.id === 'demo-walking.mp4').every(a => a.status === 'validated')).toBe(true);
  expect(ingested.sourceRefs[0]).toMatchObject({ id: 'notes-1', text: notes[0] });
  expect(ingested.assets.find(a => a.kind === 'font')!.path).toBe('assets/fonts/NotoSansSC-Regular.woff2');
  expect(ingested.narration!.transcript.words[0]).toMatchObject({ text: '走步', start: 0 });

  // ③ transcript 推出不重叠时间线，重录一句后时间线跟着变
  const compiled = compileProject(SLUG);
  const before = readProject(SLUG);
  expect(compiled.rootDuration).toBe(before.narration!.duration);
  expect(before.shots.every((s, i) => i === 0 || s.start! >= before.shots[i - 1].start! + before.shots[i - 1].duration!)).toBe(true);
  expect(before.shots.at(-1)!.start! + before.shots.at(-1)!.duration!).toBe(before.narration!.duration);
  expect(before.timeline!.duration).toBe(before.narration!.duration);
  const rerecorded = readProject(SLUG);
  rerecorded.narration!.transcript.words = rerecorded.narration!.transcript.words.map(w => ({ ...w, start: w.start * 1.1, end: w.end * 1.1 }));
  rerecorded.narration!.duration = 49.5;
  writeProject(SLUG, rerecorded);
  compileProject(SLUG);
  const after = readProject(SLUG);
  expect(after.shots[1].start).not.toBe(before.shots[1].start);
  expect(after.timeline!.duration).toBe(49.5);

  // ④ check 结果无 error、中文 @font-face 存在、无静音/黑帧
  const report = await runQa(SLUG, runner);
  expect(report.ok).toBe(true);
  expect(report.findings.filter(f => f.severity === 'error' || /silent|black/i.test(f.code))).toHaveLength(0);
  expect(readFileSync(join(dir, 'index.html'), 'utf8')).toContain('@font-face');
  expect(readFileSync(scene('rule-1'), 'utf8')).toContain('assets/fonts/NotoSansSC-Regular.woff2');
  expect(readFileSync(join(dir, 'REVIEW.md'), 'utf8')).toContain('2.50s');

  // ⑤ Studio 手改 + catch-up + revise 后手改值仍在，只重写受影响文件
  const editedPath = scene('rule-1');
  writeFileSync(editedPath, readFileSync(editedPath, 'utf8').replace(/<\/div>\n<\/template>/, `${studioEditSnippet}\n</div>\n</template>`), 'utf8');
  expect(await run(['catch-up', SLUG], cli)).toBe(0);
  expect(readProject(SLUG).manualOverrides.map(o => o.id)).toContain('rule-caption');
  const lockedBefore = readFileSync(editedPath, 'utf8');
  expect(lockedBefore).toContain('id="rule-caption"');
  expect(await run(['revise', SLUG, '把最后一拍换成条文编号'], deps(runner, editingAgent))).toBe(0);
  expect(readFileSync(editedPath, 'utf8')).toBe(lockedBefore);
  expect(readFileSync(scene('caption-1'), 'utf8')).toContain('条文编号已改');
  expect(readProject(SLUG).manualOverrides.map(o => o.id)).toContain('rule-caption');

  // ⑥ ffprobe 时长 === 根 data-duration，解码帧与预览一致
  const root = readFileSync(join(dir, 'index.html'), 'utf8').match(/data-composition-duration="([\d.]+)"/)![1];
  expect(Number(root)).toBe(readProject(SLUG).narration!.duration);
  expect(await run(['render', SLUG], cli)).toBe(0);
  expect(outLines.join('\n')).toContain('out.mp4');
  await expect(verifyOutput(join(dir, 'out.mp4'), Number(root), runner)).resolves.toBeUndefined();
  expect(calls.some(c => c[0] === '-f' || c.includes('-f'))).toBe(true);
  expect(calls.some(c => c.includes('snapshot') && c.includes('--review'))).toBe(true);
});
