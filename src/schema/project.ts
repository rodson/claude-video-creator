import { z } from 'zod';

/** Root of all per-video working directories. */
export const PROJECT_ROOT = 'projects';

export const SHOT_TYPES = ['demo', 'board', 'rule', 'shot3d', 'title', 'caption'] as const;
export const CATEGORIES = ['shooting', 'skill', 'tactic', 'rule'] as const;
export const ASSET_KINDS = ['narration', 'demo', 'image', 'font', 'music', 'sfx', 'knowledge', 'other'] as const;
export const ASSET_STATUSES = ['required', 'provided', 'validated', 'optional'] as const;
export const GATES = ['idea', 'script', 'storyboard', 'materials', 'preview'] as const;
export const MOTION_KINDS = ['appearsBy', 'before', 'staysInFrame', 'keepsMoving'] as const;

export const WordTimeSchema = z.object({
  text: z.string(),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  confidence: z.number().min(0).max(1).optional(),
});
export type WordTime = z.infer<typeof WordTimeSchema>;

export const TranscriptSchema = z.object({
  words: z.array(WordTimeSchema).default([]),
  text: z.string().default(''),
  language: z.string().default('zh-CN'),
});
export type Transcript = z.infer<typeof TranscriptSchema>;

export const ProbeSchema = z.object({
  duration: z.number().nonnegative(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  avgFrameRate: z.string(),
  hasAudio: z.boolean(),
});
export type Probe = z.infer<typeof ProbeSchema>;

export const NarrationSchema = z.object({
  audioRef: z.string().default(''),
  transcript: TranscriptSchema.default(() => TranscriptSchema.parse({})),
  duration: z.number().positive(),
  sha256: z.string().optional(),
});
export type Narration = z.infer<typeof NarrationSchema>;

/** A validator or QA finding. `code` is open: stages add their own codes. */
export const FindingSchema = z.object({
  code: z.string(),
  message: z.string(),
  ref: z.string().optional(),
  beatId: z.string().optional(),
  severity: z.enum(['error', 'warning']).default('error'),
});
export type Finding = z.infer<typeof FindingSchema>;

export const SourceRefSchema = z.object({
  id: z.string(),
  text: z.string(),
  source: z.string().default(''),
});
export type SourceRef = z.infer<typeof SourceRefSchema>;

export const ManualOverrideSchema = z.object({
  id: z.string(),
  reason: z.string().default('studio-edit'),
});
export type ManualOverride = z.infer<typeof ManualOverrideSchema>;

export const ApprovalsSchema = z.object({
  idea: z.boolean().default(false),
  script: z.boolean().default(false),
  storyboard: z.boolean().default(false),
  materials: z.boolean().default(false),
  preview: z.boolean().default(false),
});
export type Approvals = z.infer<typeof ApprovalsSchema>;

export const MetaSchema = z.object({
  title: z.string().default(''),
  category: z.enum(CATEGORIES).default('rule'),
  audience: z.string().default(''),
  language: z.string().default('zh-CN'),
  width: z.number().int().positive().default(1920),
  height: z.number().int().positive().default(1080),
  fps: z.number().int().positive().default(30),
  targetDuration: z.number().positive().default(50),
});
export type Meta = z.infer<typeof MetaSchema>;

export const IdeaSchema = z.object({
  point: z.string().default(''),
  example: z.string().optional(),
  clarifications: z
    .array(z.object({ question: z.string(), answer: z.string() }))
    .default([]),
});
export type Idea = z.infer<typeof IdeaSchema>;

/** Beats hold order and words only — never absolute seconds. */
export const BeatSchema = z.object({
  id: z.string(),
  narration: z.string(),
  onScreenText: z.string().default(''),
  sourceRefs: z.array(z.string()).default([]),
  shapeOfInformation: z.string().optional(),
});
export type Beat = z.infer<typeof BeatSchema>;

/** Template variables. Unknown keys are preserved so templates can extend the bag. */
export const VariablesSchema = z
  .object({
    text: z.string().optional(),
    src: z.string().optional(),
    color: z.string().optional(),
    background: z.string().optional(),
    fontSize: z.number().positive().optional(),
    clauseId: z.string().optional(),
    heroFraction: z.number().min(0).max(1).optional(),
    titleSafe: z.number().min(0).max(1).optional(),
    actionSafe: z.number().min(0).max(1).optional(),
    playerNumbers: z.array(z.number()).optional(),
  })
  .catchall(z.unknown());
export type Variables = z.infer<typeof VariablesSchema>;

export const MotionIntentSchema = z.object({
  kind: z.enum(MOTION_KINDS),
  selector: z.string().default(''),
  bySec: z.number().nonnegative().optional(),
  a: z.string().optional(),
  b: z.string().optional(),
});
export type MotionIntent = z.infer<typeof MotionIntentSchema>;

export const ShotSchema = z.object({
  id: z.string(),
  type: z.enum(SHOT_TYPES, { error: 'unknown shot type: expected demo|board|rule|shot3d|title|caption' }),
  template: z.string().default(''),
  beatId: z.string().optional(),
  /** Compiled from narration word times — never authored by hand. */
  start: z.number().nonnegative().optional(),
  duration: z.number().positive().optional(),
  minReadableSec: z.number().nonnegative().optional(),
  wordsOnScreen: z.number().int().nonnegative().optional(),
  variables: VariablesSchema.default({}),
  mediaRef: z.string().optional(),
  annotations: z.array(z.record(z.string(), z.unknown())).default([]),
  motionIntent: z.array(MotionIntentSchema).default([]),
  audio: z.record(z.string(), z.unknown()).optional(),
  sourceRefs: z.array(z.string()).default([]),
});
export type Shot = z.infer<typeof ShotSchema>;

export const AssetSchema = z.object({
  id: z.string(),
  kind: z.enum(ASSET_KINDS),
  path: z.string(),
  sha256: z.string().optional(),
  ffprobe: ProbeSchema.optional(),
  provenance: z.string().optional(),
  license: z.string().optional(),
  status: z.enum(ASSET_STATUSES).default('required'),
  spec: z.string().optional(),
});
export type Asset = z.infer<typeof AssetSchema>;

export const TimelineClipSchema = z.object({
  id: z.string(),
  start: z.number().nonnegative(),
  duration: z.number().positive(),
  file: z.string().default(''),
});
export type TimelineClip = z.infer<typeof TimelineClipSchema>;

export const TimelineSchema = z.object({
  duration: z.number().positive(),
  clips: z.array(TimelineClipSchema).default([]),
});
export type Timeline = z.infer<typeof TimelineSchema>;

export const ProjectSchema = z.object({
  version: z.literal(1).default(1),
  slug: z.string(),
  meta: MetaSchema.default(() => MetaSchema.parse({})),
  idea: IdeaSchema.default(() => IdeaSchema.parse({})),
  beats: z.array(BeatSchema).default([]),
  narration: NarrationSchema.optional(),
  shots: z.array(ShotSchema).default([]),
  assets: z.array(AssetSchema).default([]),
  sourceRefs: z.array(SourceRefSchema).default([]),
  timeline: TimelineSchema.optional(),
  manualOverrides: z.array(ManualOverrideSchema).default([]),
  approvals: ApprovalsSchema.default(() => ApprovalsSchema.parse({})),
});
export type Project = z.infer<typeof ProjectSchema>;

/** Parse and fill defaults. Throws a ZodError whose message names the offending field. */
export function parseProject(input: unknown): Project {
  return ProjectSchema.parse(input);
}
