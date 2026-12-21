/**
 * Task graph contracts and the split rule. A task graph is a validated, hash-pinned
 * task DAG. This module fixes the shapes and the split decision; full graph validation
 * and scheduling live in M1.
 */

import { deepFreeze, TASK_KINDS, type TaskKind } from "./contracts.js";
import {
  requireArrayOfStrings,
  requireBoolean,
  requireEnum,
  requireInt,
  requireNonEmptyString,
  requireRecord,
  ValidationError,
} from "./errors.js";

export const DEFAULT_CONCURRENCY_BUDGET = 2;

export const SPLIT_RULE =
  "one lane unless 2+ ready tasks have no dependency between them, disjoint owns leases, and each task pays for its own plan and merge time";

export interface TaskNode {
  readonly id: string;
  readonly kind: TaskKind;
  readonly profile: string;
  readonly title: string;
  readonly objective: string;
  readonly dependsOn: readonly string[];
  readonly owns: readonly string[];
  readonly mustNotTouch: readonly string[];
  readonly acceptanceCriteria: readonly string[];
  readonly verificationCommands: readonly string[];
  readonly stopCondition: string;
  readonly doneCondition: string;
  readonly baseCommit: string;
}

export interface TaskGraph {
  readonly goalContractHash: string;
  readonly revision: number;
  readonly concurrencyBudget: number;
  readonly tasks: readonly TaskNode[];
}

export interface SplitProposal {
  readonly candidates: readonly TaskNode[];
  readonly concurrencyBudget?: number;
  /** True only when each task is big enough to pay for its own plan and merge time. */
  readonly overheadJustified: boolean;
}

export interface SplitDecision {
  readonly split: boolean;
  readonly reasons: readonly string[];
}

export function createTaskNode(input: unknown): TaskNode {
  const raw = requireRecord(input, "task");
  return deepFreeze({
    id: requireNonEmptyString(raw.id, "id"),
    kind: requireEnum(raw.kind, "kind", TASK_KINDS),
    profile: requireNonEmptyString(raw.profile, "profile"),
    title: requireNonEmptyString(raw.title, "title"),
    objective: requireNonEmptyString(raw.objective, "objective"),
    dependsOn: requireArrayOfStrings(raw.dependsOn, "dependsOn"),
    owns: requireArrayOfStrings(raw.owns, "owns", { minItems: 1 }),
    mustNotTouch: requireArrayOfStrings(raw.mustNotTouch, "mustNotTouch"),
    acceptanceCriteria: requireArrayOfStrings(raw.acceptanceCriteria, "acceptanceCriteria", { minItems: 1 }),
    verificationCommands: requireArrayOfStrings(raw.verificationCommands, "verificationCommands", { minItems: 1 }),
    stopCondition: requireNonEmptyString(raw.stopCondition, "stopCondition"),
    doneCondition: requireNonEmptyString(raw.doneCondition, "doneCondition"),
    baseCommit: requireNonEmptyString(raw.baseCommit, "baseCommit"),
  });
}

export function createTaskGraph(input: unknown): TaskGraph {
  const raw = requireRecord(input, "taskGraph");
  if (!Array.isArray(raw.tasks) || raw.tasks.length === 0) {
    throw new ValidationError("EMPTY_VALUE", "tasks must be a non-empty array");
  }
  const tasks = raw.tasks.map(createTaskNode);
  const ids = new Set<string>();
  for (const task of tasks) {
    if (ids.has(task.id)) {
      throw new ValidationError("INVALID_STATE", `duplicate task id: ${task.id}`);
    }
    ids.add(task.id);
  }
  return deepFreeze({
    goalContractHash: requireNonEmptyString(raw.goalContractHash, "goalContractHash"),
    revision: requireInt(raw.revision, "revision", { min: 0 }),
    concurrencyBudget:
      raw.concurrencyBudget === undefined
        ? DEFAULT_CONCURRENCY_BUDGET
        : requireInt(raw.concurrencyBudget, "concurrencyBudget", { min: 1 }),
    tasks,
  });
}

function normalizeLease(lease: string): string {
  return lease.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

/** True when two leases share a path or one is a directory prefix of the other. */
export function leasesOverlap(a: string, b: string): boolean {
  const left = normalizeLease(a);
  const right = normalizeLease(b);
  if (left === right) return true;
  return left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

function reaches(task: TaskNode, targetId: string, byId: Map<string, TaskNode>): boolean {
  const seen = new Set<string>();
  const stack = [...task.dependsOn];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === targetId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = byId.get(id);
    if (node) stack.push(...node.dependsOn);
  }
  return false;
}

/** Apply the split rule: default one lane; split only when two candidate tasks qualify. */
export function decideSplit(proposal: unknown): SplitDecision {
  const raw = requireRecord(proposal, "splitProposal");
  if (!Array.isArray(raw.candidates)) {
    throw new ValidationError("INVALID_TYPE", "candidates must be an array");
  }
  const candidates = raw.candidates.map(createTaskNode);
  const concurrencyBudget =
    raw.concurrencyBudget === undefined
      ? DEFAULT_CONCURRENCY_BUDGET
      : requireInt(raw.concurrencyBudget, "concurrencyBudget", { min: 1 });
  const overheadJustified = requireBoolean(raw.overheadJustified, "overheadJustified");
  if (candidates.length < 2) {
    return deepFreeze({ split: false, reasons: ["fewer than two candidate tasks"] });
  }
  if (concurrencyBudget < 2) {
    return deepFreeze({
      split: false,
      reasons: [`concurrencyBudget ${concurrencyBudget} is below 2`],
    });
  }
  if (!overheadJustified) {
    return deepFreeze({ split: false, reasons: ["split overhead is not justified for every task"] });
  }
  const byId = new Map(candidates.map((task) => [task.id, task]));
  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      const left = candidates[i]!;
      const right = candidates[j]!;
      if (reaches(left, right.id, byId) || reaches(right, left.id, byId)) continue;
      const overlapping = left.owns.some((x) => right.owns.some((y) => leasesOverlap(x, y)));
      if (overlapping) continue;
      return deepFreeze({
        split: true,
        reasons: [`tasks ${left.id} and ${right.id} are independent with disjoint owns leases`],
      });
    }
  }
  return deepFreeze({ split: false, reasons: ["no pair of independent tasks has disjoint owns leases"] });
}
