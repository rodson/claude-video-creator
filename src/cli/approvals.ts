import { readProject, writeProject } from '../schema/io.js';
import { GATES, type Approvals } from '../schema/project.js';

export type Gate = keyof Approvals;

export class ApprovalError extends Error {
  readonly gate: Gate;
  constructor(message: string, gate: Gate) {
    super(message);
    this.name = 'ApprovalError';
    this.gate = gate;
  }
}

/** Gate immediately before this one in the five-stage approval chain. */
export function previousGate(gate: Gate): Gate | undefined {
  const i = GATES.indexOf(gate);
  return i > 0 ? GATES[i - 1] : undefined;
}

export function setApproval(slug: string, gate: Gate): void {
  const previous = previousGate(gate);
  if (previous) requireApproval(slug, previous);
  const p = readProject(slug);
  p.approvals[gate] = true;
  writeProject(slug, p);
}

export function requireApproval(slug: string, gate: Gate): void {
  if (!readProject(slug).approvals[gate]) {
    throw new ApprovalError(`关卡 ${gate} 未确认：请先运行 approve ${gate} ${slug}`, gate);
  }
}
