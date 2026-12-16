import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const COMMANDS = ['idea', 'script', 'storyboard', 'materials', 'revise'] as const;
const RULES = ['唯一事实来源', '逐字', '解说为时钟', 'assets/', '一个片子只讲一个点'];
const AGENTS = {
  'clause-check': {
    description: '查证用户讲义中的具体条目编号与原文，供规则镜头引用',
    prompt: '只从 knowledge/ 与 project.json 的 sourceRefs 精确取条目，逐字回报原文，不查网络、不改写条文。',
    tools: 'Read, Grep',
  },
  'tactic-breakdown': {
    description: '把战术跑位拆成有序步骤与球员记号',
    prompt: '把战术拆解成按拍揭示的顺序步骤与 5 个球员记号，不改 project.json。',
    tools: 'Read',
  },
} as const;

const commandPath = (name: string) => `.claude/commands/${name}.md`;
const agentPath = (name: string) => `.claude/agents/${name}.md`;
const read = (path: string) => readFileSync(path, 'utf8');

function frontmatter(text: string): { fields: Record<string, string>; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error('缺少 --- frontmatter');
  const fields: Record<string, string> = {};
  for (const line of match[1].split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) fields[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { fields, body: match[2] };
}

test('test_claude_md_holds_inviolable_rules_and_command_map', () => {
  const claude = read('CLAUDE.md');
  for (const rule of [...RULES, 'approve']) expect(claude).toContain(rule);
  for (const name of COMMANDS) expect(claude).toContain(`/${name}`);
  for (const gate of ['idea', 'script', 'storyboard', 'materials', 'preview']) {
    expect(claude).toContain(`approve ${gate}`);
  }
  for (const command of ['init', 'gate', 'views', 'ingest', 'compile', 'preview', 'qa', 'render']) {
    expect(claude).toContain(command);
  }
  expect(claude).toContain('init → /idea → approve idea → /script');
  expect(claude).toContain('ingest → approve materials → compile → preview → approve preview → qa/render');
  // Domain knowledge lives only in the skill, not in CLAUDE.md.
  expect(claude).not.toContain('投篮力学');
  expect(claude).not.toContain('掩护、挡拆');
});

test('test_command_files_hold_workflows_only', () => {
  const required: Record<string, string[]> = {
    idea: ['init', 'views'],
    script: ['views'],
    storyboard: ['views'],
    materials: ['materials', 'ingest'],
    revise: ['catch-up', 'revise'],
  };
  for (const name of COMMANDS) {
    const path = commandPath(name);
    expect(existsSync(path), `${path} 不存在`).toBe(true);
    const text = read(path);
    expect(text, path).toMatch(/\$ARGUMENTS|<slug>/);
    expect(text, path).toContain('gate');
    for (const needle of required[name]) expect(text, `${path} 缺少 ${needle}`).toContain(needle);
    for (const rule of RULES) expect(text, `${path} 不应复述 ${rule}`).not.toContain(rule);
  }
  const revise = read(commandPath('revise'));
  expect(revise.indexOf('catch-up')).toBeLessThan(revise.indexOf('npm run cli -- revise'));
  expect(revise).toContain('`gate preview` 已要求 `materials` 及前置关卡由人工确认过；`qa`/`render` 仍需 `approve preview`');
});

test('test_agent_files_preserve_sdk_agent_definitions', () => {
  for (const [name, spec] of Object.entries(AGENTS)) {
    const path = agentPath(name);
    expect(existsSync(path), `${path} 不存在`).toBe(true);
    const { fields, body } = frontmatter(read(path));
    expect(fields.name, path).toBe(name);
    expect(fields.description, path).toBe(spec.description);
    expect(fields.tools, path).toBe(spec.tools);
    expect(body, path).toContain(spec.prompt);
    expect(body, path).toMatch(/不联网|不改写条文|不改 project\.json/);
    expect(fields, path).not.toHaveProperty('model');
  }
});

test('test_skill_indexes_stage_commands', () => {
  expect(read('.claude/skills/basketball-video/SKILL.md')).toContain('.claude/commands/');
});
