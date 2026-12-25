/**
 * Brief and report contracts. A brief is the self-contained packet for one lane worker;
 * reports are the worker's claim (`done` / `blocked` / `stopped`) and the run's final
 * list of achieved, remaining and waived items with evidence references.
 */

import { deepFreeze } from "./contracts.js";
import {
  requireArrayOfStrings,
  requireEnum,
  requireNonEmptyString,
  requireRecord,
  ValidationError,
} from "./errors.js";

export const WORKER_REPORT_STATUSES = ["done", "blocked", "stopped"] as const;
export type WorkerReportStatus = (typeof WORKER_REPORT_STATUSES)[number];

export const REPORT_OUTCOMES = ["achieved", "remaining", "waived"] as const;
export type ReportOutcome = (typeof REPORT_OUTCOMES)[number];

export interface ProfileRef {
  readonly name: string;
  readonly file: string;
  readonly hash: string;
}

export interface Brief {
  readonly runId: string;
  readonly laneId: string;
  readonly taskId: string;
  readonly objective: string;
  readonly owns: readonly string[];
  readonly mustNotTouch: readonly string[];
  readonly baseCommit: string;
  readonly acceptanceCriteria: readonly string[];
  readonly verificationCommands: readonly string[];
  readonly stopConditions: readonly string[];
  readonly outputFormat: string;
  readonly profile: ProfileRef;
  readonly branch?: string;
  readonly worktreePath?: string;
}

export interface WorkerReport {
  readonly taskId: string;
  readonly laneId: string;
  readonly status: WorkerReportStatus;
  readonly summary: string;
  readonly branch: string;
  readonly commits: readonly string[];
  readonly evidenceIds: readonly string[];
  readonly deviations: readonly string[];
  readonly blockers: readonly string[];
}

export interface ReportItem {
  readonly outcome: ReportOutcome;
  readonly statement: string;
  readonly evidenceIds: readonly string[];
}

export interface RunReport {
  readonly runId: string;
  readonly goalContractHash: string;
  readonly items: readonly ReportItem[];
}

function parseProfileRef(value: unknown): ProfileRef {
  const raw = requireRecord(value, "profile");
  return {
    name: requireNonEmptyString(raw.name, "profile.name"),
    file: requireNonEmptyString(raw.file, "profile.file"),
    hash: requireNonEmptyString(raw.hash, "profile.hash"),
  };
}

export function createBrief(input: unknown): Brief {
  const raw = requireRecord(input, "brief");
  const branch = raw.branch === undefined ? undefined : requireNonEmptyString(raw.branch, "branch");
  const worktreePath =
    raw.worktreePath === undefined ? undefined : requireNonEmptyString(raw.worktreePath, "worktreePath");
  if ((branch === undefined) !== (worktreePath === undefined)) {
    throw new ValidationError("EMPTY_VALUE", "brief.branch and brief.worktreePath must be given together");
  }
  return deepFreeze({
    runId: requireNonEmptyString(raw.runId, "runId"),
    laneId: requireNonEmptyString(raw.laneId, "laneId"),
    taskId: requireNonEmptyString(raw.taskId, "taskId"),
    objective: requireNonEmptyString(raw.objective, "objective"),
    owns: requireArrayOfStrings(raw.owns, "owns", { minItems: 1 }),
    mustNotTouch: requireArrayOfStrings(raw.mustNotTouch, "mustNotTouch"),
    baseCommit: requireNonEmptyString(raw.baseCommit, "baseCommit"),
    acceptanceCriteria: requireArrayOfStrings(raw.acceptanceCriteria, "acceptanceCriteria", { minItems: 1 }),
    verificationCommands: requireArrayOfStrings(raw.verificationCommands, "verificationCommands", { minItems: 1 }),
    stopConditions: requireArrayOfStrings(raw.stopConditions, "stopConditions", { minItems: 1 }),
    outputFormat: requireNonEmptyString(raw.outputFormat, "outputFormat"),
    profile: parseProfileRef(raw.profile),
    ...(branch === undefined ? {} : { branch, worktreePath: worktreePath as string }),
  });
}

export function createWorkerReport(input: unknown): WorkerReport {
  const raw = requireRecord(input, "workerReport");
  const status = requireEnum(raw.status, "status", WORKER_REPORT_STATUSES);
  const blockers = requireArrayOfStrings(raw.blockers, "blockers");
  if (status === "blocked" && blockers.length === 0) {
    throw new ValidationError("EMPTY_VALUE", "a blocked report needs at least one blocker");
  }
  return deepFreeze({
    taskId: requireNonEmptyString(raw.taskId, "taskId"),
    laneId: requireNonEmptyString(raw.laneId, "laneId"),
    status,
    summary: requireNonEmptyString(raw.summary, "summary"),
    branch: requireNonEmptyString(raw.branch, "branch"),
    commits: requireArrayOfStrings(raw.commits, "commits"),
    evidenceIds: requireArrayOfStrings(raw.evidenceIds, "evidenceIds"),
    deviations: requireArrayOfStrings(raw.deviations, "deviations"),
    blockers,
  });
}

function parseReportItem(value: unknown, index: number): ReportItem {
  const raw = requireRecord(value, `items[${index}]`);
  const outcome = requireEnum(raw.outcome, `items[${index}].outcome`, REPORT_OUTCOMES);
  const evidenceIds = requireArrayOfStrings(raw.evidenceIds, `items[${index}].evidenceIds`);
  if (outcome === "achieved" && evidenceIds.length === 0) {
    throw new ValidationError("EMPTY_VALUE", `items[${index}] achieved item needs at least one evidence id`);
  }
  return {
    outcome,
    statement: requireNonEmptyString(raw.statement, `items[${index}].statement`),
    evidenceIds,
  };
}

export function createRunReport(input: unknown): RunReport {
  const raw = requireRecord(input, "runReport");
  if (!Array.isArray(raw.items)) {
    throw new ValidationError("INVALID_TYPE", "items must be an array");
  }
  return deepFreeze({
    runId: requireNonEmptyString(raw.runId, "runId"),
    goalContractHash: requireNonEmptyString(raw.goalContractHash, "goalContractHash"),
    items: raw.items.map(parseReportItem),
  });
}
