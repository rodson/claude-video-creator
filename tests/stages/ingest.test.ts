import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { parseProject, type Finding } from '../../src/schema/project';
import { readProject, writeProject } from '../../src/schema/io';
import { importNotes } from '../../src/knowledge/import';
import { IngestError, ingestInbox, parseProbe, validateAsset } from '../../src/stages/ingest';
import { deriveMaterialRequest } from '../../src/stages/materials';
import type { CommandRunner } from '../../src/util/command';

const BAD = 't5-bad';
const GOOD = 't5-good';
const originalLine = '走步：中枢脚不得移动';

const video = (width: number, height: number, avgFrameRate = '30/1', audio = true) => ({
  streams: [
    { codec_type: 'video', width, height, avg_frame_rate: avgFrameRate, r_frame_rate: '30/1' },
    ...(audio ? [{ codec_type: 'audio' }] : []),
  ],
  format: { duration: '6.0' },
});
const audioOnly = (audio = true) => ({
  streams: audio ? [{ codec_type: 'audio' }] : [{ codec_type: 'video', width: 1920, height: 1080, avg_frame_rate: '30/1' }],
  format: { duration: '6.0' },
});

const probes: Record<string, unknown> = {
  'demo-vfr.mp4': video(1920, 1080, '0/0'),
  'demo-portrait.mp4': video(1080, 1920),
  'demo-walking.mp4': video(1920, 1080),
  'demo-walking.mov': video(1920, 1080),
  'narration.wav': audioOnly(true),
};
const badProbes = { ...probes, 'narration.wav': audioOnly(false) };

function runnerFor(table: Record<string, unknown>): { runner: CommandRunner; calls: string[][] } {
  const calls: string[][] = [];
  const runner: CommandRunner = {
    async run(cmd, args) {
      calls.push([cmd, ...args]);
      if (cmd === 'ffprobe') return { stdout: JSON.stringify(table[basename(args[args.length - 1])!] ?? audioOnly()), stderr: '', code: 0 };
      if (cmd === 'npx' && args.includes('transcribe')) {
        return {
          stdout: JSON.stringify({
            words: [{ word: '走步', start: 0, end: 0.6 }, { word: '就是', start: 0.6, end: 1.2 }],
            text: '走步就是',
          }),
          stderr: '', code: 0,
        };
      }
      return { stdout: '', stderr: '', code: 0 };
    },
  };
  return { runner, calls };
}

const baseProject = () => parseProject({
  version: 1,
  slug: 't5',
  meta: { title: '走步', category: 'rule' },
  beats: [{ id: 'beat-1', narration: '走步就是', onScreenText: '走步' }],
  shots: [{ id: 'demo-1', type: 'demo', beatId: 'beat-1', mediaRef: 'demo-walking.mp4', variables: { src: 'assets/demo-walking.mp4' } }],
});

function inboxFile(slug: string, name: string, content = 'fixture-bytes') {
  const path = join('projects', slug, 'inbox', name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

beforeAll(() => {
  for (const slug of [BAD, GOOD]) {
    rmSync(join('projects', slug), { recursive: true, force: true });
    writeProject(slug, baseProject());
  }
  for (const name of Object.keys(badProbes)) inboxFile(BAD, name);
  inboxFile(GOOD, 'narration.wav');
  inboxFile(GOOD, 'demo-walking.mp4');
  const notesDir = join('projects', GOOD, 'inbox', 'knowledge');
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(join(notesDir, 'notes.txt'), `${originalLine}\n接球后先确立中枢脚\n`, 'utf8');
});

test('test_vfr_portrait_or_duplicate_inbox_asset_reports_actionable_fix', async () => {
  const { runner } = runnerFor(badProbes);
  let findings: Finding[] = [];
  try {
    await ingestInbox(BAD, runner);
  } catch (err) {
    expect(err).toBeInstanceOf(IngestError);
    findings = (err as IngestError).findings;
  }
  expect(findings.map(f => f.code)).toEqual(expect.arrayContaining(['vfr', 'wrong_orientation', 'duplicate_name', 'missing_audio']));
  expect(findings.every(f => f.message.length > 0)).toBe(true);
  expect(findings.some(f => /补拍|补录|重命名/.test(f.message))).toBe(true);
  expect(readProject(BAD).assets).toHaveLength(0);
  const demoReq = deriveMaterialRequest(baseProject()).items.find(i => i.kind === 'demo')!;
  expect(parseProbe(video(1080, 1920)).width).toBe(1080);
  expect(validateAsset(parseProbe(video(1080, 1920)), demoReq).map(f => f.code)).toContain('wrong_orientation');
});

test('test_ingest_transcribes_narration_and_records_sha256', async () => {
  const { runner, calls } = runnerFor(probes);
  const p = await ingestInbox(GOOD, runner);
  expect(p.narration!.transcript.words[0]).toMatchObject({ text: '走步', start: expect.any(Number) });
  expect(p.assets[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(p.assets.every(a => a.status === 'validated')).toBe(true);
  expect(calls.some(c => c.includes('transcribe'))).toBe(true);
  expect(calls.some(c => c[0] === 'ffprobe' && c.includes('-show_streams'))).toBe(true);
});

test('test_import_notes_is_entry_id_plus_verbatim_text', async () => {
  const { runner } = runnerFor(probes);
  const refs = await importNotes(GOOD, ['inbox/knowledge/notes.txt'], runner);
  expect(refs[0]).toMatchObject({ id: 'notes-1', text: originalLine });
  expect(refs[1].text).toBe('接球后先确立中枢脚');
  expect(readFileSync(join('projects', GOOD, 'knowledge', 'notes-1.txt'), 'utf8')).toBe(originalLine);
});

test('test_chinese_font_is_copied_with_license', async () => {
  const { runner } = runnerFor(probes);
  const p = await ingestInbox(GOOD, runner);
  const font = p.assets.find(a => a.kind === 'font')!;
  expect(font.path).toBe('assets/fonts/NotoSansSC-Regular.woff2');
  expect(font.license).toBeTruthy();
  expect(readFileSync(join('projects', GOOD, font.path))).toEqual(readFileSync('fixtures/fonts/NotoSansSC-Regular.woff2'));
});
