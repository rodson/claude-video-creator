import { spawn } from 'node:child_process';

export type CommandResult = { stdout: string; stderr: string; code: number };

/** Injectable so every stage can be tested without real ffmpeg / hyperframes calls. */
export type CommandRunner = {
  run(cmd: string, args: string[]): Promise<CommandResult>;
};

export const defaultRunner: CommandRunner = {
  run(cmd, args) {
    return new Promise(resolve => {
      const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', chunk => { stdout += String(chunk); });
      child.stderr?.on('data', chunk => { stderr += String(chunk); });
      child.on('error', err => resolve({ stdout, stderr: `${stderr}${err.message}`, code: 1 }));
      child.on('close', code => resolve({ stdout, stderr, code: code ?? 1 }));
    });
  },
};
