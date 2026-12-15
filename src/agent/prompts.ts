import type { Project } from '../schema/project.js';
import type { Stage } from './orchestrator.js';

export const MODEL = 'claude-opus-5-5';

export const SYSTEM_PROMPT = [
  '你是篮球教学视频流水线的语义层编排 agent。',
  '唯一事实来源是 projects/<slug>/project.json：只改它，绝不直接写 compositions/*.html。',
  'project.json 的 shots[].start/duration 与 timeline 是编译产物，不要手写秒数；解说为时钟。',
  '一个片子只讲一个点；规则类说法逐字引自用户自己的讲义条目，不改写条文、不联网查规则。',
  '中文术语（走步、中枢脚）不得擅自替换；素材路径一律 assets/... 相对路径。',
].join('\n');

export function stagePrompt(stage: Stage, p: Project, materialSpecs = ''): string {
  const shared = [
    `项目：${p.slug}（${p.meta.category}），观众：${p.meta.audience || '篮球初学者'}`,
    '收敛到一个点、一个具体例子、观众的起点与错误认知；一个片子只讲懂一个点。',
    '讲义条目只能逐字引用（用 sourceRefs[].id 精确指向），不得改写措辞、不得模糊命中相近条目。',
    '只写 project.json 的语义字段，写完后会跑确定性 validator 并把 findings 反馈给你自修。',
  ];
  const byStage: Record<Stage, string> = {
    idea: 'S0 想法：访谈澄清，把 idea.point 收敛成一句话要讲懂的一个点，记录 clarifications 问答。',
    script: 'S1 脚本：产出 beats[]（id、narration 权威文本、onScreenText、sourceRefs、shapeOfInformation）。每拍约 19 个解说词，只有顺序与文字，没有秒数；一整条中文解说按 script.md 顺序一次录完。',
    storyboard: 'S2 分镜：把 beats 映射成带类型的 shots（demo/board/rule/title/caption），声明模板变量与逐拍揭示关系；主体 ≥ 40%、标题安全区 80%、动作安全区 90%，文字满足 0.5s + 0.3s/字的最小可读约束。',
    materials: `S3 素材清单：用自然语言写清拍摄要点；清单由 mediaRef 机械推导，不可自由发挥。\n${materialSpecs}`,
  };
  return `${SYSTEM_PROMPT}\n\n${shared.join('\n')}\n\n${byStage[stage]}`;
}

export function revisePrompt(p: Project, instruction: string): string {
  return [
    SYSTEM_PROMPT,
    '',
    `用户用自然语言发起一次语义修订：${instruction}`,
    `当前 project.json：${JSON.stringify({ idea: p.idea, beats: p.beats, shots: p.shots.map(s => ({ id: s.id, type: s.type, variables: s.variables })) })}`,
    '只改语义层，保持镜头 id 稳定；Studio 手改过的锁定元素不得覆盖。',
    '讲义条目逐字引用，一个片子只讲一个点。',
  ].join('\n');
}
