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
  if (windows.length === 0 && duration > MAX_SILENT_STRETCH) {
    findings.push({ code: 'silent_stretch', message: `整条 ${duration.toFixed(2)}s 解说没有匹配到任何 beat；请补录解说或修正 beats`, severity: 'error' });
  }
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
  const duration = project.narration.duration;
  if (project.narration.transcript.words.length === 0 || project.beats.length === 0) {
    throw new TimingError('no narration clock: beats or transcript words are empty; cannot invent a timeline', {
      findings: [{ code: 'missing_narration_clock', message: '没有解说词级时间或 beats，不能推断时间线；请补录一整条解说并写出 beats', severity: 'error' }],
    });
  }
  const ids = new Set<string>();
  for (const shot of project.shots) {
    if (ids.has(shot.id)) {
      throw new TimingError(`duplicate shot id "${shot.id}"`, {
        findings: [{ code: 'duplicate_shot_id', message: `镜头 id ${shot.id} 重复；编译产物会互相覆盖，请改成唯一 id`, severity: 'error' }],
      });
    }
    ids.add(shot.id);
    if (shot.beatId && !project.beats.some(b => b.id === shot.beatId)) {
      throw new TimingError(`shot ${shot.id} references missing beat ${shot.beatId}`, {
        beatId: shot.beatId,
        findings: [{ code: 'unmatched_beat', message: `镜头 ${shot.id} 指向不存在的 beat ${shot.beatId}；请修正 beatId，不猜时间线`, beatId: shot.beatId, severity: 'error' }],
      });
    }
  }
  const windows = matchBeatWindows(project);
  const findings = detectSilentStretches(windows, duration);
  if (findings.length > 0) throw new TimingError(findings.map(f => f.message).join('; '), { findings });
  const windowById = new Map(windows.map(w => [w.beatId, w]));
  const next: Project = structuredClone(project);
  const desired: number[] = [];
  const mins: number[] = [];
  let cursor = 0;
  const shots = next.shots.map((shot, i) => {
    const beat = shot.beatId ? next.beats.find(b => b.id === shot.beatId) : next.beats[i];
    const window = beat ? windowById.get(beat.id) : undefined;
    const readable = minReadableSec(shot, beat?.onScreenText ?? '');
    const pref = Math.max(window ? window.end - window.start : 0, readable.seconds);
    const start = Math.max(Math.min(window?.start ?? cursor, duration), cursor);
    cursor = start + pref;
    desired.push(pref);
    mins.push(readable.seconds);
    return { ...shot, start, duration: pref, minReadableSec: readable.seconds, wordsOnScreen: readable.wordsOnScreen };
  });
  const totalMin = mins.reduce((a, b) => a + b, 0);
  if (totalMin > duration + 1e-6) {
    throw new TimingError(`镜头最小可读时长合计 ${totalMin.toFixed(2)}s 超过解说 ${duration.toFixed(2)}s；请缩短屏显文字或延长解说录音`, {
      findings: [{ code: 'duration_too_short', message: `解说 ${duration.toFixed(2)}s 装不下所有屏显文字（需 ${totalMin.toFixed(2)}s）；请缩短屏显文字或延长解说录音`, severity: 'error' }],
    });
  }
  if (cursor > duration + 1e-6 && shots.length > 0) {
    // Fit the film without breaking min readable time: distribute the slack by preference.
    const slack = duration - totalMin;
    const weights = desired.map((d, i) => Math.max(0, d - mins[i]));
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    let t = 0;
    shots.forEach((shot, i) => {
      shot.start = t;
      shot.duration = mins[i] + slack * (totalWeight > 0 ? weights[i] / totalWeight : 1 / shots.length);
      t += shot.duration;
    });
  }
  if (shots.length > 0) {
    const last = shots[shots.length - 1];
    last.duration = duration - last.start;
    for (const shot of shots) {
      if (shot.start < -1e-6 || shot.duration <= 0 || shot.start + shot.duration > duration + 1e-6 || shot.duration + 1e-6 < shot.minReadableSec!) {
        throw new TimingError(`镜头 ${shot.id} 的时间 (${shot.start.toFixed(2)}, ${shot.duration.toFixed(2)}) 越界或违反最小可读时长`, {
          findings: [{ code: 'shot_out_of_range', message: `镜头 ${shot.id} 超出根时长 ${duration.toFixed(2)}s 或不满足最小可读时长；请缩短屏显文字或延长解说`, severity: 'error' }],
        });
      }
    }
  }
  next.shots = shots;
  next.timeline = {
    duration,
    clips: shots.map(s => ({ id: s.id, start: s.start, duration: s.duration, file: `compositions/${s.id}.html` })),
  };
  return parseProject(next);
}
