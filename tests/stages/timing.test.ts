import { expect, test } from 'vitest';
import { parseProject, type Finding, type Project, type WordTime } from '../../src/schema/project';
import { TimingError, compileTimeline, parseTranscript } from '../../src/stages/timing';

const words: WordTime[] = [
  { text: '走步', start: 0, end: 0.6 },
  { text: '就是', start: 0.6, end: 1.2 },
  { text: '中枢脚', start: 1.2, end: 2.0 },
  { text: '移动', start: 2.0, end: 2.8 },
  { text: '例如', start: 2.8, end: 3.4 },
  { text: '接球', start: 3.4, end: 4.0 },
];

function fixture(overrides: Record<string, unknown> = {}): Project {
  return parseProject({
    version: 1,
    slug: 'timing',
    meta: { title: '走步', category: 'rule' },
    beats: [
      { id: 'beat-1', narration: '走步就是', onScreenText: '走步', sourceRefs: ['notes-1'] },
      { id: 'beat-2', narration: '中枢脚移动例如接球', onScreenText: '接球', sourceRefs: ['notes-1'] },
    ],
    narration: { audioRef: 'assets/narration.wav', transcript: parseTranscript({ words }), duration: 4.5 },
    shots: [
      { id: 'rule-1', type: 'rule', beatId: 'beat-1', variables: { text: '走步' }, sourceRefs: ['notes-1'] },
      { id: 'demo-1', type: 'demo', beatId: 'beat-2', variables: { text: '接球' } },
    ],
    sourceRefs: [{ id: 'notes-1', text: '走步规则', source: 'my-notes' }],
    ...overrides,
  });
}

test('test_compile_timeline_derives_non_overlapping_shots_from_word_times', () => {
  const out = compileTimeline(fixture());
  const shots = out.shots;
  expect(shots.every((s, i) => i === 0 || s.start! >= shots[i - 1].start! + shots[i - 1].duration!)).toBe(true);
  expect(shots[0].start).toBe(0);
  expect(shots[shots.length - 1].start! + shots[shots.length - 1].duration!).toBe(out.narration!.duration);
  expect(out.timeline!.duration).toBe(out.narration!.duration);
  expect(out.timeline!.clips.map(c => c.id)).toEqual(['rule-1', 'demo-1']);
});

test('test_unmatched_beat_does_not_guess_timing', () => {
  const mistyped = words.map(w => (w.text === '中枢脚' ? { ...w, text: '中枢角' } : w));
  const withMistypedTerm = fixture({
    narration: { audioRef: 'assets/narration.wav', transcript: parseTranscript({ words: mistyped }), duration: 4.5 },
  });
  expect(() => compileTimeline(withMistypedTerm)).toThrow(/beat-2/);
  try {
    compileTimeline(withMistypedTerm);
  } catch (err) {
    expect(err).toBeInstanceOf(TimingError);
    expect((err as TimingError).beatId).toBe('beat-2');
    expect((err as TimingError).findings[0].message).toContain('中枢脚');
  }
});

test('test_min_readable_time_0_5_plus_0_3_per_word', () => {
  const out = compileTimeline(fixture({
    shots: [{ id: 'rule-1', type: 'rule', beatId: 'beat-1', variables: { text: '中枢脚移动规则' } }],
  }));
  const shot = out.shots[0];
  expect(shot.wordsOnScreen).toBe(7);
  expect(shot.duration).toBeGreaterThanOrEqual(0.5 + 0.3 * shot.wordsOnScreen!);
  expect(shot.minReadableSec).toBe(0.5 + 0.3 * 7);
});

test('test_silent_gap_over_3s_is_reported', () => {
  const gappyWords: WordTime[] = [
    { text: '走步', start: 0, end: 1 },
    { text: '就是', start: 1, end: 2 },
    { text: '例如', start: 8, end: 8.5 },
    { text: '接球', start: 8.5, end: 9 },
  ];
  const gappy = fixture({
    beats: [
      { id: 'beat-1', narration: '走步就是', onScreenText: '走步' },
      { id: 'beat-2', narration: '例如接球', onScreenText: '接球' },
    ],
    narration: { audioRef: 'assets/narration.wav', transcript: parseTranscript({ words: gappyWords }), duration: 9.5 },
  });
  let errors: Finding[] = [];
  try {
    compileTimeline(gappy);
  } catch (err) {
    expect(err).toBeInstanceOf(TimingError);
    errors = (err as TimingError).findings;
  }
  expect(errors.map(f => f.code)).toContain('silent_stretch');
});
