import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const SETTINGS = '.claude/settings.json';
const COMMANDS = {
  PreToolUse: 'npx tsx src/cli/main.ts hook PreToolUse',
  PostToolUse: 'npx tsx src/cli/main.ts hook PostToolUse',
} as const;

function settings(): Record<string, unknown> {
  return JSON.parse(readFileSync(SETTINGS, 'utf8')) as Record<string, unknown>;
}

test('test_settings_hooks_use_fail_closed_command_hooks', () => {
  const config = settings();
  expect(Object.keys(config)).toEqual(['hooks']);
  expect(config).not.toHaveProperty('model');
  expect(config).not.toHaveProperty('permissions');
  expect(config).not.toHaveProperty('env');
  const hooks = config.hooks as Record<string, unknown>;
  expect(Object.keys(hooks).sort()).toEqual(['PostToolUse', 'PreToolUse']);
  for (const [event, command] of Object.entries(COMMANDS)) {
    const entries = hooks[event] as Array<{ matcher?: string; hooks?: unknown[] }>;
    expect(entries).toHaveLength(1);
    expect(entries[0].matcher).toBe('Write|Edit|MultiEdit');
    const commands = entries[0].hooks;
    expect(commands).toHaveLength(1);
    expect(commands?.[0]).toMatchObject({
      type: 'command',
      command,
      timeout: 60,
      onFailure: 'block',
    });
  }
});

test('test_settings_hooks_fail_closed_and_bad_stdin_exits_nonzero', () => {
  let failure: unknown;
  try {
    execFileSync('npx', ['tsx', 'src/cli/main.ts', 'hook', 'PostToolUse'], {
      input: 'not-json',
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    failure = err;
  }
  expect(failure).toBeDefined();
  const { status, stderr, stdout } = failure as { status?: number; stderr?: string; stdout?: string };
  expect(status).toBeGreaterThan(0);
  expect(stderr).toBeTruthy();
  expect(stdout ?? '').toBe('');
  expect(stdout ?? '').not.toContain('"decision":"block"');
});
