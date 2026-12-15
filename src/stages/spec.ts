import type { Project } from '../schema/project.js';
import {
  ACTION_SAFE_FRACTION,
  HERO_MIN_FRACTION,
  NEW_INFO_MAX_SEC,
  NEW_INFO_MIN_SEC,
  TEXT_HOLD_BASE_SEC,
  TEXT_HOLD_PER_WORD_SEC,
  TITLE_SAFE_FRACTION,
  WORDS_PER_BEAT,
} from '../validators/constants.js';

/** Numeric director's brief: another pure view of project.json. */
export function renderSpec(p: Project): string {
  const lines = [
    `# SPEC — ${p.meta.title || p.slug}`,
    '',
    '## LOOK',
    `- 画布 ${p.meta.width}×${p.meta.height} / ${p.meta.fps}fps / ${p.meta.language}`,
    '- 中文字体：assets/fonts/NotoSansSC-Regular.woff2，@font-face 声明（SIL OFL 1.1）',
    `- 主体 ≥ 画面 ${HERO_MIN_FRACTION * 100}%；关键文字在 ${TITLE_SAFE_FRACTION * 100}% 标题安全区；内容在 ${ACTION_SAFE_FRACTION * 100}% 动作安全区`,
    '',
    '## MOTION',
    `- 每 ${NEW_INFO_MIN_SEC}–${NEW_INFO_MAX_SEC}s 有新信息；每拍约 ${WORDS_PER_BEAT} 个解说词`,
    `- 文字最短可读时长 ${TEXT_HOLD_BASE_SEC}s + ${TEXT_HOLD_PER_WORD_SEC}s/字`,
    '- 逐拍揭示与字幕时间由一整条解说的词级时间推导；targetDuration 只是软目标',
    `- 根时长 ${(p.narration?.duration ?? p.timeline?.duration ?? 0).toFixed(2)}s`,
    '',
    '## SHOTS',
    '| id | type | start | duration | 字数 | 最短可读 |',
    '| --- | --- | --- | --- | --- | --- |',
    ...p.shots.map(s => `| ${s.id} | ${s.type} | ${(s.start ?? 0).toFixed(2)} | ${(s.duration ?? 0).toFixed(2)} | ${s.wordsOnScreen ?? 0} | ${(s.minReadableSec ?? 0).toFixed(2)} |`),
    '',
    '## BANNED',
    '- Date.now()、未播种 Math.random()、网络请求、定时器、无限 repeat；素材一律 assets/... 相对路径',
    '- agent 直接写 compositions/*.html；条文措辞改写；按拍分文件录音',
    '',
    '## QA',
    '- check --json（含 --caption-zone）无 error；snapshot --review 写 REVIEW.md',
    '- 渲染前 preview 关卡人工确认；ffprobe 时长 === 根 data-duration',
    `- >15s 片子必须有音乐/音效；无黑帧、无静音拉伸、无小字`,
    '',
  ];
  return lines.join('\n');
}
