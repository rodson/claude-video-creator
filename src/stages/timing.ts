import {
  TranscriptSchema,
  parseProject,
  type Finding,
  type Project,
  type Shot,
  type Transcript,
  type WordTime,
} from '../schema/project.js';

/** 文字 ≥ 0.5s + 0.3s/字；静默拉伸上限 3s。 */
export const MIN_READABLE_BASE = 0.5;
export const MIN_READABLE_PER_WORD = 0.3;
export const MAX_SILENT_STRETCH = 3;

/** Drop punctuation/whitespace so ASR word boundaries never split a Chinese term. */
export function normalizeText(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, '');
}

/** Accept HyperFrames transcribe output (`word` or `text`, nested or flat). */
export function parseTranscript(input: unknown): Transcript {
  const raw = (input ?? {}) as Record<string, unknown>;
  const container = (raw.transcript ?? raw) as Record<string, unknown>;
  const rawWords = Array.isArray(container.words) ? container.words : [];
  const words: WordTime[] = rawWords.map((item: unknown) => {
    const w = (item ?? {}) as Record<string, unknown>;
    const start = Number(w.start ?? 0);
    const end = Number(w.end ?? start);
    return {
      text: String(w.text ?? w.word ?? w.token ?? ''),
      start,
      end,
      ...(w.confidence === undefined ? {} : { confidence: Number(w.confidence) }),
    };
  });
  return TranscriptSchema.parse({
    words,
    text: String(raw.text ?? container.text ?? words.map(w => w.text).join('')),
    language: String(raw.language ?? container.language ?? 'zh-CN'),
  });
}

export class TimingError extends Error {
  readonly beatId?: string;
  readonly findings: Finding[];
  constructor(message: string, opts: { beatId?: string; findings?: Finding[] } = {}) {
    super(message);
    this.name = 'TimingError';
    this.beatId = opts.beatId;
    this.findings = opts.findings ?? [];
  }
}

export type BeatWindow = { beatId: string; start: number; end: number };

/**
 * Match each beat's authoritative narration text as an exact, ordered substring
 * of the normalized transcript. Character positions map back to word times.
 * No fuzzy/similarity matching: a mistyped Chinese term is an error, not a guess.
 */
export function matchBeatWindows(project: Project): BeatWindow[] {
  const words = project.narration?.transcript.words ?? [];
  const chars: number[] = [];
  const haystackParts: string[] = [];
  words.forEach((w, i) => {
    const normalized = normalizeText(w.text);
    haystackParts.push(normalized);
    for (let k = 0; k < normalized.length; k++) chars.push(i);
  });
  const haystack = haystackParts.join('');
  const windows: BeatWindow[] = [];
  let cursor = 0;
  for (const beat of project.beats) {
    const needle = normalizeText(beat.narration);
    const at = needle.length > 0 ? haystack.indexOf(needle, cursor) : -1;
    if (at < 0 || at + needle.length > chars.length) {
      const finding: Finding = {
        code: 'unmatched_beat',
        message: `beat "${beat.id}" 的解说词「${beat.narration}」无法在转写中逐字命中；中文术语（如「走步」「中枢脚」）可能被转写错，请重录这一句或修正转写后再编译`,
        beatId: beat.id,
        severity: 'error',
      };
      throw new TimingError(`beat ${beat.id}: narration not found in transcript (no fuzzy timing guess)`, {
        beatId: beat.id,
        findings: [finding],
      });
    }
    const firstWord = chars[at];
    const lastWord = chars[at + needle.length - 1];
    windows.push({ beatId: beat.id, start: words[firstWord].start, end: words[lastWord].end });
    cursor = at + needle.length;
  }
  return windows;
}

/** >3s with no new narration-driven information is a reportable silent stretch. */
export function detectSilentStretches(windows: BeatWindow[], duration: number): Finding[] {
  const findings: Finding[] = [];
  let cursor = 0;
  windows.forEach((w, i) => {
    const gap = Math.max(0, w.start - cursor);
    if (gap > MAX_SILENT_STRETCH) {
      findings.push({
        code: 'silent_stretch',
        message: `解说在 ${cursor.toFixed(2)}s–${w.start.toFixed(2)}s 有 ${gap.toFixed(2)}s 无新信息（>3s）；请补录这一句解说或缩短空白`,
        beatId: w.beatId,
        ref: `beat:${w.beatId}`,
        severity: 'error',
      });
    }
    cursor = Math.max(cursor, w.end);
    if (i === windows.length - 1) {
      const tail = Math.max(0, duration - cursor);
      if (tail > MAX_SILENT_STRETCH) {
        findings.push({
          code: 'silent_stretch',
          message: `最后一句解说结束后还有 ${tail.toFixed(2)}s 空白（>3s）；请补录解说或缩短录音`,
          beatId: w.beatId,
          severity: 'error',
        });
      }
    }
  });
  return findings;
}

export function minReadableSec(shot: Shot, beatText: string): { wordsOnScreen: number; seconds: number } {
  const onScreen = normalizeText(String(shot.variables.text ?? beatText ?? ''));
  const wordsOnScreen = shot.wordsOnScreen ?? onScreen.length;
  return {
    wordsOnScreen,
    seconds: shot.minReadableSec ?? MIN_READABLE_BASE + MIN_READABLE_PER_WORD * wordsOnScreen,
  };
}

/**
 * Narration is the clock: shots' start/duration are compiled from beat windows,
 * never authored. Shots never overlap and the timeline covers [0, duration].
 */
export function compileTimeline(project: Project): Project {
  if (!project.narration) throw new TimingError('missing narration transcript: record one continuous narration first');
  const windows = matchBeatWindows(project);
  const findings = detectSilentStretches(windows, project.narration.duration);
  if (findings.length > 0) {
    throw new TimingError(findings.map(f => f.message).join('; '), { findings });
  }
  const windowById = new Map(windows.map(w => [w.beatId, w]));
  const next: Project = structuredClone(project);
  let cursor = 0;
  next.shots = next.shots.map((shot, i) => {
    const beat = next.beats.find(b => b.id === shot.beatId) ?? next.beats[i];
    const window = beat ? windowById.get(beat.id) : undefined;
    const start = Math.max(window?.start ?? cursor, cursor);
    const readable = minReadableSec(shot, beat?.onScreenText ?? '');
    const duration = Math.max(window ? window.end - window.start : 0, readable.seconds);
    cursor = start + duration;
    return {
      ...shot,
      start,
      duration,
      minReadableSec: readable.seconds,
      wordsOnScreen: readable.wordsOnScreen,
    };
  });
  if (next.shots.length > 0) {
    const last = next.shots[next.shots.length - 1];
    last.duration = Math.max(last.duration!, project.narration.duration - last.start!);
  }
  next.timeline = {
    duration: project.narration.duration,
    clips: next.shots.map(s => ({ id: s.id, start: s.start!, duration: s.duration!, file: `compositions/${s.id}.html` })),
  };
  return parseProject(next);
}
