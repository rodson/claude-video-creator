import { closeSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CATEGORIES, GATES, PROJECT_ROOT, type Project } from '../schema/project.js';
import { readProject } from '../schema/io.js';
import { compileProject } from '../stages/compile.js';
import { ingestInbox } from '../stages/ingest.js';
import { syncFromStudio } from '../stages/catchup.js';
import { writeMaterialRequest } from '../stages/materials.js';
import { renderSpec } from '../stages/spec.js';
import { writeViews } from '../stages/views.js';
import { validateKnowledge } from '../validators/knowledge.js';
import { validateScript } from '../validators/script.js';
import { validateStoryboard } from '../validators/storyboard.js';
import { defaultRunner, type CommandRunner } from '../util/command.js';
import { previousGate, requireApproval, setApproval, type Gate } from './approvals.js';
import { HookInputError, runHook } from './hook.js';
import { initProject } from './init.js';
import { baselinePath, planRevise, readBaseline, writeBaseline } from './revise.js';

export type CliDeps = {
  commandRunner?: CommandRunner;
  httpCheck?: (url: string) => Promise<number>;
  out?: (line: string) => void;
  confirm?: (message: string) => boolean;
};

export type { Gate } from './approvals.js';

const COMMANDS = ['init', 'gate', 'approve', 'materials', 'ingest', 'views', 'validate', 'hook', 'compile', 'preview', 'catch-up', 'revise', 'qa', 'render'];

async function loadStage(name: string): Promise<Record<string, unknown>> {
  // Runtime wiring for the qa/render handlers avoids a static import cycle.
  return import(/* @vite-ignore */ `../stages/${name}.js`) as Promise<Record<string, unknown>>;
}

async function defaultHttpCheck(url: string): Promise<number> {
  try { return (await fetch(url)).status; } catch { return 0; }
}

/** stdin JSON -> guard -> hook JSON on stdout; errors go to stderr with a non-zero exit. */
function hookCommand(eventName: string | undefined, out: (line: string) => void): number {
  if (eventName !== 'PreToolUse' && eventName !== 'PostToolUse') {
    process.stderr.write(`hook 事件名只接受 PreToolUse|PostToolUse，实际：${eventName ?? '(缺少)'}\n`);
    process.exitCode = 1;
    return 1;
  }
  try {
    out(runHook(eventName, readFileSync(0, 'utf8')));
    return 0;
  } catch (err) {
    const message = err instanceof HookInputError ? err.message : `hook 内部错误：${err instanceof Error ? err.message : String(err)}`;
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
    return 1;
  }
}

function flagValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

/** CLI entry point; returns an exit code. No local web console. */
export async function run(argv: string[], deps: CliDeps = {}): Promise<number> {
  const out = deps.out ?? console.log;
  const commandRunner = deps.commandRunner ?? defaultRunner;
  const httpCheck = deps.httpCheck ?? defaultHttpCheck;
  const [command, ...rest] = argv;
  // Never let the generic error fallback print hook failures onto hook stdout.
  if (command === 'hook') return hookCommand(rest[0], out);
  try {
    if (!command || !COMMANDS.includes(command)) {
      out(`用法：${COMMANDS.join('|')} <slug> ...；approve <gate> <slug>；gate <stage> <slug>`);
      return 2;
    }
    if (command === 'approve') {
      const gate = rest[0] as Gate;
      const slug = rest[1];
      if (!GATES.includes(gate) || !slug) { out(`用法：approve <${GATES.join('|')}> <slug>`); return 2; }
      if (!deps.confirm) { out('approve 需要 TTY 人工确认，非交互调用不能代签关卡'); return 1; }
      if (!deps.confirm(`确认关卡 ${gate} (${slug})？`)) { out(`关卡 ${gate} 未确认`); return 1; }
      setApproval(slug, gate);
      out(`已确认关卡 ${gate} (${slug})`);
      return 0;
    }
    if (command === 'gate') {
      const stage = rest[0] as Gate;
      const slug = rest[1];
      if (!GATES.includes(stage) || !slug) { out(`用法：gate <${GATES.join('|')}> <slug>`); return 2; }
      const previous = previousGate(stage);
      if (previous) requireApproval(slug, previous);
      else readProject(slug);
      out(`关卡护栏 ${stage} 已通过 (${slug})`);
      return 0;
    }
    const slug = rest[0];
    if (!slug || slug.startsWith('--')) { out('缺少 slug'); return 2; }
    const dir = join(PROJECT_ROOT, slug);
    switch (command) {
      case 'init': {
        const category = flagValue(rest, '--category');
        if (category !== undefined && !CATEGORIES.includes(category as Project['meta']['category'])) {
          out(`--category 只接受 ${CATEGORIES.join('|')}`);
          return 2;
        }
        initProject(slug, { category: category as Project['meta']['category'] | undefined, title: flagValue(rest, '--title') });
        out(`已初始化 projects/${slug}/project.json`);
        return 0;
      }
      case 'materials': {
        requireApproval(slug, 'storyboard');
        writeMaterialRequest(slug);
        writeViews(slug);
        out(`素材清单与视图已重建：projects/${slug}/material-request.json、script.md、storyboard.md`);
        return 0;
      }
      case 'ingest': {
        requireApproval(slug, 'storyboard');
        await ingestInbox(slug, commandRunner);
        writeViews(slug);
        out(`inbox 素材已接入，视图已重建：projects/${slug}/script.md、storyboard.md`);
        return 0;
      }
      case 'views': {
        writeViews(slug);
        out(`视图已重建：projects/${slug}/script.md、storyboard.md`);
        return 0;
      }
      case 'validate': {
        const p = readProject(slug);
        const findings = [...validateScript(p), ...validateStoryboard(p), ...validateKnowledge(p)];
        out(JSON.stringify(findings));
        return findings.length > 0 ? 1 : 0;
      }
      case 'compile': {
        requireApproval(slug, 'materials');
        const i = rest.indexOf('--only');
        const only = i === -1 ? undefined : rest.slice(i + 1).filter(a => !a.startsWith('--'));
        const result = compileProject(slug, only && only.length > 0 ? { only } : {});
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
      case 'catch-up': {
        await syncFromStudio(slug, commandRunner);
        writeBaseline(slug, readProject(slug));
        out('Studio 改动已回流 project.json，revise baseline 已写入');
        return 0;
      }
      case 'revise': {
        const plan = planRevise(readBaseline(slug), readProject(slug));
        requireApproval(slug, 'materials');
        const result = compileProject(slug, plan.only ? { only: plan.only } : {});
        writeFileSync(join(dir, 'SPEC.md'), renderSpec(readProject(slug)), 'utf8');
        for (const id of plan.staleSceneIds) {
          rmSync(join(dir, 'compositions', `${id}.html`), { force: true });
          rmSync(join(dir, `${id}.motion.json`), { force: true });
        }
        writeViews(slug);
        rmSync(baselinePath(slug), { force: true });
        out(`已按差量重编译 ${result.files.length} 个文件，SPEC.md 与视图已刷新`);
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

function ttyConfirm(message: string): boolean {
  process.stdout.write(`${message} 请输入 y 确认：`);
  const buffer = Buffer.alloc(64);
  try {
    // libuv 把 fd 0 设成非阻塞，直接 readSync(0, ...) 会在人敲键前抛 EAGAIN；
    // 新开的 /dev/tty fd 是阻塞的，能等到终端里那一整行。
    const fd = openSync('/dev/tty', 'r');
    try {
      const bytes = readSync(fd, buffer, 0, buffer.length, null);
      return /^(y|yes)$/i.test(buffer.subarray(0, bytes).toString('utf8').trim());
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  const argv = process.argv.slice(2);
  const deps: CliDeps = process.stdin.isTTY ? { confirm: ttyConfirm } : {};
  process.exitCode = argv[0] === 'hook' ? hookCommand(argv[1], console.log) : await run(argv, deps);
}
