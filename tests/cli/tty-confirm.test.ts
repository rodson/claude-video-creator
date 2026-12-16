import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { parseProject } from '../../src/schema/project';
import { readProject, writeProject } from '../../src/schema/io';

const SLUG = 't10-cli-tty';
const dir = join('projects', SLUG);

/** Node has no pty API; this stdlib harness gives the CLI a real terminal and types `y` after the prompt. */
const PTY_HARNESS = `
import os, pty, select, sys, time
slug = sys.argv[1]
pid, fd = pty.fork()
if pid == 0:
    os.execvp('npm', ['npm', 'run', 'cli', '--', 'approve', 'idea', slug])
out = b''
sent = False
deadline = time.time() + 10
while time.time() < deadline:
    r, _, _ = select.select([fd], [], [], 0.2)
    if not r:
        continue
    try:
        chunk = os.read(fd, 4096)
    except OSError:
        break
    if not chunk:
        break
    out += chunk
    sys.stdout.buffer.write(chunk)
    sys.stdout.buffer.flush()
    if not sent and '请输入 y 确认'.encode() in out:
        time.sleep(0.2)
        os.write(fd, b'y\\n')
        sent = True
_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status))
`;

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function approveOnPty(): Promise<{ code: number | null; stdout: string }> {
  const child = spawn('python3', ['-I', '-c', PTY_HARNESS, SLUG]);
  let stdout = '';
  child.stdout.on('data', chunk => { stdout += chunk.toString(); });
  child.stderr.on('data', chunk => { stdout += chunk.toString(); });
  return new Promise(resolve => {
    const killTimer = setTimeout(() => child.kill(), 15000);
    child.on('exit', code => {
      clearTimeout(killTimer);
      resolve({ code, stdout });
    });
  });
}

test('test_tty_confirmation_waits_for_y_typed_after_prompt', async () => {
  writeProject(SLUG, parseProject({ version: 1, slug: SLUG }));
  const { code, stdout } = await approveOnPty();
  expect(stdout, stdout).toContain('已确认关卡 idea');
  expect(code).toBe(0);
  expect(readProject(SLUG).approvals.idea).toBe(true);
}, 20000);
