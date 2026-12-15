import { join } from 'node:path';
import { PROJECT_ROOT } from '../schema/project.js';
import { revise, runStage, type AgentRunner, type Stage } from '../agent/orchestrator.js';
import { compileProject } from '../stages/compile.js';
import { ingestInbox } from '../stages/ingest.js';
import { syncFromStudio } from '../stages/catchup.js';
import { writeMaterialRequest } from '../stages/materials.js';
import { writeViews } from '../stages/views.js';
import { defaultRunner, type CommandRunner } from '../util/command.js';
import { requireApproval, setApproval, type Gate } from './approvals.js';

export type CliDeps = {
  commandRunner?: CommandRunner;
  agentRunner?: AgentRunner;
  httpCheck?: (url: string) => Promise<number>;
  out?: (line: string) => void;
};

export type { Gate } from './approvals.js';

const GATE_NAMES = ['idea', 'script', 'storyboard', 'materials', 'preview'];
const STAGES: Stage[] = ['idea', 'script', 'storyboard', 'materials'];
const COMMANDS = [...STAGES, 'compile', 'preview', 'qa', 'render', 'revise', 'catch-up', 'approve'];

const previousForStage: Record<Stage, Gate | undefined> = {
  idea: undefined,
  script: 'idea',
  storyboard: 'script',
  materials: 'storyboard',
};

async function loadStage(name: string): Promise<Record<string, unknown>> {
  // Runtime wiring for Task 11's qa/render handlers avoids a static import cycle.
  return import(/* @vite-ignore */ `../stages/${name}.js`) as Promise<Record<string, unknown>>;
}

async function defaultHttpCheck(url: string): Promise<number> {
  try { return (await fetch(url)).status; } catch { return 0; }
}

/** CLI entry point; returns an exit code. No local web console. */
export async function run(argv: string[], deps: CliDeps = {}): Promise<number> {
  const out = deps.out ?? console.log;
  const commandRunner = deps.commandRunner ?? defaultRunner;
  const httpCheck = deps.httpCheck ?? defaultHttpCheck;
  const [command, ...rest] = argv;
  try {
    if (!command || !COMMANDS.includes(command)) {
      out(`用法：${COMMANDS.join('|')} <slug> ...；approve <gate> <slug>`);
      return 2;
    }
    if (command === 'approve') {
      const gate = GATE_NAMES.includes(rest[0]) ? rest[0] as Gate : rest[1] as Gate;
      const slug = GATE_NAMES.includes(rest[0]) ? rest[1] : rest[0];
      setApproval(slug, gate);
      out(`已确认关卡 ${gate} (${slug})`);
      return 0;
    }
    const slug = rest[0];
    if (!slug) { out('缺少 slug'); return 2; }
    const dir = join(PROJECT_ROOT, slug);
    if (STAGES.includes(command as Stage)) {
      const stage = command as Stage;
      const previous = previousForStage[stage];
      if (previous) requireApproval(slug, previous);
      if (stage === 'materials') {
        writeMaterialRequest(slug);
        await ingestInbox(slug, commandRunner);
      }
      await runStage(stage, slug, deps.agentRunner);
      writeViews(slug);
      out(`阶段 ${stage} 完成，视图已重建：projects/${slug}/script.md、storyboard.md`);
      return 0;
    }
    switch (command) {
      case 'compile': {
        requireApproval(slug, 'materials');
        const result = compileProject(slug);
        out(`已编译 ${result.files.length} 个文件，根时长 ${result.rootDuration}s`);
        return 0;
      }
      case 'preview': {
        const result = await commandRunner.run('npx', ['hyperframes', 'preview', '--background', dir]);
        if (result.code !== 0) {
          out(`preview --background 启动失败（退出码 ${result.code}）：${result.stderr || '无错误输出'}`);
          return 1;
        }
        const portText = result.stdout.match(/"port"\s*:\s*(\d+)/)?.[1] ?? result.stdout.match(/localhost:(\d+)/)?.[1];
        if (!portText) { out('preview 未返回 Studio 端口，无法确认预览就绪'); return 1; }
        const port = Number(portText);
        const url = `http://localhost:${port}/#project/${slug}`;
        const status = await httpCheck(url);
        if (status !== 200) { out(`Studio 预览未就绪：HTTP ${status} (${url})`); return 1; }
        out(`Studio 预览：${url}（HTTP 200）；确认后运行 approve preview ${slug}`);
        return 0;
      }
      case 'revise': {
        await revise(slug, rest.slice(1).join(' '), deps.agentRunner, commandRunner);
        out('已按自然语言修订并外科式重编译');
        return 0;
      }
      case 'catch-up': {
        await syncFromStudio(slug, commandRunner);
        out('Studio 改动已回流 project.json');
        return 0;
      }
      case 'qa': {
        requireApproval(slug, 'preview');
        const mod = await loadStage('qa');
        const report = await (mod.runQa as (s: string, r: CommandRunner) => Promise<{ ok: boolean }>)(slug, commandRunner);
        out(`check --json / snapshot --review：${report.ok ? '通过' : '未通过'}`);
        return report.ok ? 0 : 1;
      }
      case 'render': {
        requireApproval(slug, 'preview');
        const mod = await loadStage('render');
        const result = await (mod.runRender as (s: string, q: string, r: CommandRunner) => Promise<{ output: string }>)(slug, 'delivery', commandRunner);
        out(`已渲染 ${result.output}`);
        return 0;
      }
      default:
        return 2;
    }
  } catch (err) {
    out(err instanceof Error ? err.message : String(err));
    return 1;
  }
}
