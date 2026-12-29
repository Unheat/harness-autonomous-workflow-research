/**
 * Deterministic planner scorer. Approves (pins) a planner's goal-contract draft,
 * runs the repo's task-graph validator and profiles, and scores the plan against
 * the frozen PR history: split decision, one-to-one file-set F1 and lease overlap.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  approveGoalContract,
  assertApprovedGoalContract,
  assertTaskLeasesAllowed,
  leasesOverlap,
  loadProfileDirectory,
  parseOrchestratePlan,
  pathWithin,
  validateTaskGraph,
  ValidationError,
  type GoalContract,
  type TaskGraph,
  type TaskNode,
} from "../../../packages/adaptive-workflow/src/index.js";
import {
  loadPlannerBundleOrThrow,
  type PlannerBundle,
  type PlannerCase,
  type PlannerLabel,
  type PlannerLabelPr,
} from "./bundle.js";

export interface ApprovalOptions {
  readonly approvedBy: string;
  readonly approvedAt: string;
}

export interface ApprovedPlan {
  readonly ok: true;
  readonly contract: GoalContract;
  readonly graph: TaskGraph;
  readonly waves: readonly (readonly string[])[];
}

export interface RejectedPlan {
  readonly ok: false;
  readonly errors: readonly string[];
}

export interface FileSetAssignment {
  readonly taskId: string;
  readonly prNumber: number;
  readonly f1: number;
  readonly sharedFiles: readonly string[];
}

export interface TaskFileSet {
  readonly taskId: string;
  readonly owns: readonly string[];
  readonly coveredFiles: readonly string[];
  readonly extraFiles: readonly string[];
}

export interface LeaseOverlapPair {
  readonly taskA: string;
  readonly taskB: string;
  readonly leaseA: string;
  readonly leaseB: string;
}

export interface PlannerCaseScore {
  readonly caseId: string;
  readonly kind: PlannerLabel["kind"];
  readonly parallelGold: boolean;
  readonly goldSplit: boolean;
  readonly validatorPass: boolean;
  readonly validationErrors: readonly string[];
  readonly baseShaMatches: boolean | null;
  readonly taskCount: number | null;
  readonly waves: readonly (readonly string[])[] | null;
  readonly parallelism: number | null;
  readonly predictedSplit: boolean | null;
  readonly splitMatch: boolean | null;
  readonly overSplit: boolean | null;
  readonly overSplitParallel: boolean | null;
  readonly underSplit: boolean | null;
  readonly parallelLeaseOverlapPairs: number | null;
  readonly parallelLeaseOverlap: readonly LeaseOverlapPair[];
  readonly fileSetF1: number | null;
  readonly meanMatchedF1: number | null;
  readonly matchedPrGroups: number | null;
  readonly matchedPrGroupsAtLeastHalf: number | null;
  readonly matchesRealPrGroups: boolean | null;
  readonly assignment: readonly FileSetAssignment[];
  readonly perPrBestF1: readonly { readonly prNumber: number; readonly taskId: string; readonly f1: number }[];
  readonly taskFileSets: readonly TaskFileSet[];
}

function errorMessage(error: unknown): string {
  if (error instanceof ValidationError) return `${error.code}: ${error.message}`;
  if (error instanceof Error) return error.message;
  return String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function approvePlannerDraft(
  draft: unknown,
  options: ApprovalOptions & { readonly profiles: ReturnType<typeof loadProfileDirectory> },
): ApprovedPlan | RejectedPlan {
  const errors: string[] = [];
  let contract: GoalContract;
  let graphInput: unknown;
  try {
    const plan = parseOrchestratePlan(draft);
    contract = approveGoalContract(plan.goalContract, {
      approvedBy: options.approvedBy,
      approvedAt: options.approvedAt,
    });
    assertApprovedGoalContract(contract);
    graphInput = isRecord(plan.taskGraph)
      ? { ...plan.taskGraph, goalContractHash: contract.contentHash }
      : plan.taskGraph;
  } catch (error) {
    return { ok: false, errors: [errorMessage(error)] };
  }
  let graph: TaskGraph;
  let waves: readonly (readonly string[])[];
  try {
    const validated = validateTaskGraph(graphInput, { profiles: options.profiles });
    if (validated.graph.goalContractHash !== contract.contentHash) {
      throw new ValidationError("POLICY_DENIED", "task graph goalContractHash does not match the approved goal contract");
    }
    assertTaskLeasesAllowed(contract, validated.graph.tasks);
    graph = validated.graph;
    waves = validated.waves;
  } catch (error) {
    errors.push(errorMessage(error));
    return { ok: false, errors };
  }
  return { ok: true, contract, graph, waves };
}

function reaches(byId: Map<string, TaskNode>, from: TaskNode, targetId: string): boolean {
  const seen = new Set<string>();
  const stack = [...from.dependsOn];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === targetId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = byId.get(id);
    if (node !== undefined) stack.push(...node.dependsOn);
  }
  return false;
}

export function parallelLeaseOverlaps(graph: TaskGraph): LeaseOverlapPair[] {
  const byId = new Map(graph.tasks.map((task) => [task.id, task]));
  const overlaps: LeaseOverlapPair[] = [];
  for (let i = 0; i < graph.tasks.length; i += 1) {
    for (let j = i + 1; j < graph.tasks.length; j += 1) {
      const left = graph.tasks[i]!;
      const right = graph.tasks[j]!;
      if (reaches(byId, left, right.id) || reaches(byId, right, left.id)) continue;
      for (const leaseA of left.owns) {
        for (const leaseB of right.owns) {
          if (leasesOverlap(leaseA, leaseB)) overlaps.push({ taskA: left.id, taskB: right.id, leaseA, leaseB });
        }
      }
    }
  }
  return overlaps;
}

function looksLikeFile(lease: string): boolean {
  const base = lease.split("/").pop() ?? "";
  return !base.startsWith(".") && /\.[A-Za-z0-9]+$/.test(base);
}

export function taskFileSet(task: TaskNode, universe: ReadonlySet<string>): TaskFileSet {
  const covered = new Set<string>();
  const extra = new Set<string>();
  for (const lease of task.owns) {
    for (const file of universe) {
      if (pathWithin(file, lease)) covered.add(file);
    }
    if (looksLikeFile(lease) && !universe.has(lease)) extra.add(lease);
  }
  return {
    taskId: task.id,
    owns: [...task.owns],
    coveredFiles: [...covered].sort(),
    extraFiles: [...extra].sort(),
  };
}

export function f1Score(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (left.size === 0 && right.size === 0) return 0;
  let shared = 0;
  for (const file of left) if (right.has(file)) shared += 1;
  return (2 * shared) / (left.size + right.size);
}

interface AssignmentResult {
  readonly pairs: readonly { readonly taskIndex: number; readonly prIndex: number }[];
  readonly total: number;
}

function bestAssignment(matrix: readonly (readonly number[])[]): AssignmentResult {
  const taskCount = matrix.length;
  const prCount = matrix[0]?.length ?? 0;
  if (taskCount === 0 || prCount === 0) return { pairs: [], total: 0 };
  if (prCount > 14) {
    const usedTasks = new Set<number>();
    const usedPrs = new Set<number>();
    const candidates: { taskIndex: number; prIndex: number; f1: number }[] = [];
    matrix.forEach((row, taskIndex) => row.forEach((f1, prIndex) => candidates.push({ taskIndex, prIndex, f1 })));
    candidates.sort((a, b) => b.f1 - a.f1);
    const pairs: { taskIndex: number; prIndex: number }[] = [];
    let total = 0;
    for (const candidate of candidates) {
      if (candidate.f1 <= 0) break;
      if (usedTasks.has(candidate.taskIndex) || usedPrs.has(candidate.prIndex)) continue;
      usedTasks.add(candidate.taskIndex);
      usedPrs.add(candidate.prIndex);
      pairs.push({ taskIndex: candidate.taskIndex, prIndex: candidate.prIndex });
      total += candidate.f1;
    }
    return { pairs, total };
  }
  const fullMask = 1 << prCount;
  const negative = -1;
  let previous = new Array<number>(fullMask).fill(negative);
  previous[0] = 0;
  const history: number[][] = [];
  for (let taskIndex = 0; taskIndex < taskCount; taskIndex += 1) {
    const next = new Array<number>(fullMask).fill(negative);
    const choice = new Array<number>(fullMask).fill(-1);
    for (let mask = 0; mask < fullMask; mask += 1) {
      const current = previous[mask]!;
      if (current < 0) continue;
      if (current > next[mask]!) {
        next[mask] = current;
        choice[mask] = -2;
      }
      for (let prIndex = 0; prIndex < prCount; prIndex += 1) {
        if ((mask & (1 << prIndex)) !== 0) continue;
        const value = matrix[taskIndex]![prIndex] ?? 0;
        if (value <= 0) continue;
        const nextMask = mask | (1 << prIndex);
        if (current + value > next[nextMask]!) {
          next[nextMask] = current + value;
          choice[nextMask] = prIndex;
        }
      }
    }
    history.push(choice);
    previous = next;
  }
  let bestMask = 0;
  for (let mask = 1; mask < fullMask; mask += 1) {
    if (previous[mask]! > previous[bestMask]!) bestMask = mask;
  }
  const pairs: { taskIndex: number; prIndex: number }[] = [];
  let mask = bestMask;
  for (let taskIndex = taskCount - 1; taskIndex >= 0; taskIndex -= 1) {
    const choice = history[taskIndex]![mask]!;
    if (choice >= 0) {
      pairs.push({ taskIndex, prIndex: choice });
      mask &= ~(1 << choice);
    }
  }
  pairs.reverse();
  return { pairs, total: previous[bestMask]! };
}

export function scoreFileSets(tasks: readonly TaskNode[], prs: readonly PlannerLabelPr[]): {
  readonly fileSetF1: number;
  readonly meanMatchedF1: number;
  readonly matchedPrGroups: number;
  readonly matchedPrGroupsAtLeastHalf: number;
  readonly assignment: readonly FileSetAssignment[];
  readonly perPrBestF1: readonly { readonly prNumber: number; readonly taskId: string; readonly f1: number }[];
  readonly taskFileSets: readonly TaskFileSet[];
} {
  const universe = new Set<string>();
  for (const pr of prs) for (const file of pr.files) universe.add(file);
  const taskSets = tasks.map((task) => taskFileSet(task, universe));
  const taskFiles = taskSets.map((set) => new Set([...set.coveredFiles, ...set.extraFiles]));
  const prFiles = prs.map((pr) => new Set(pr.files));
  const matrix = taskFiles.map((files) => prFiles.map((prSet) => f1Score(files, prSet)));
  const assignment = bestAssignment(matrix);
  const assignmentRows: FileSetAssignment[] = assignment.pairs.map(({ taskIndex, prIndex }) => {
    const shared = [...taskFiles[taskIndex]!].filter((file) => prFiles[prIndex]!.has(file)).sort();
    return {
      taskId: tasks[taskIndex]!.id,
      prNumber: prs[prIndex]!.number,
      f1: matrix[taskIndex]![prIndex]!,
      sharedFiles: shared,
    };
  });
  const matchedPrGroups = assignmentRows.filter((row) => row.f1 > 0).length;
  const matchedPrGroupsAtLeastHalf = assignmentRows.filter((row) => row.f1 >= 0.5).length;
  const perPrBestF1 = prs.map((pr, prIndex) => {
    let best = { prNumber: pr.number, taskId: tasks[0]?.id ?? "", f1: 0 };
    matrix.forEach((row, taskIndex) => {
      if (row[prIndex]! > best.f1) best = { prNumber: pr.number, taskId: tasks[taskIndex]!.id, f1: row[prIndex]! };
    });
    return best;
  });
  const denominator = Math.max(tasks.length, prs.length);
  return {
    fileSetF1: denominator === 0 ? 0 : assignment.total / denominator,
    meanMatchedF1: assignmentRows.length === 0 ? 0 : assignment.total / assignmentRows.length,
    matchedPrGroups,
    matchedPrGroupsAtLeastHalf,
    assignment: assignmentRows,
    perPrBestF1,
    taskFileSets: taskSets,
  };
}

export function scorePlannerCase(input: {
  readonly case: PlannerCase;
  readonly label: PlannerLabel;
  readonly draft: unknown;
  readonly profiles: ReturnType<typeof loadProfileDirectory>;
  readonly approval: ApprovalOptions;
}): PlannerCaseScore {
  const { case: entry, label, draft, profiles, approval } = input;
  const result = approvePlannerDraft(draft, { ...approval, profiles });
  if (!result.ok) {
    const rawTasks = isRecord(draft) && isRecord(draft.taskGraph) && Array.isArray(draft.taskGraph.tasks)
      ? draft.taskGraph.tasks.length
      : null;
    return {
      caseId: entry.id,
      kind: label.kind,
      parallelGold: label.parallel_gold,
      goldSplit: label.gold_split,
      validatorPass: false,
      validationErrors: result.errors,
      baseShaMatches: null,
      taskCount: rawTasks,
      waves: null,
      parallelism: null,
      predictedSplit: null,
      splitMatch: false,
      overSplit: null,
      overSplitParallel: null,
      underSplit: null,
      parallelLeaseOverlapPairs: null,
      parallelLeaseOverlap: [],
      fileSetF1: null,
      meanMatchedF1: null,
      matchedPrGroups: null,
      matchedPrGroupsAtLeastHalf: null,
      matchesRealPrGroups: null,
      assignment: [],
      perPrBestF1: [],
      taskFileSets: [],
    };
  }
  const { graph, waves, contract } = result;
  const taskCount = graph.tasks.length;
  const parallelism = Math.max(...waves.map((wave) => wave.length));
  const predictedSplit = taskCount >= 2;
  const splitMatch = predictedSplit === label.gold_split;
  const overlaps = parallelLeaseOverlaps(graph);
  const files = scoreFileSets(graph.tasks, label.prs);
  return {
    caseId: entry.id,
    kind: label.kind,
    parallelGold: label.parallel_gold,
    goldSplit: label.gold_split,
    validatorPass: true,
    validationErrors: [],
    baseShaMatches: contract.baseSha === entry.base_commit,
    taskCount,
    waves,
    parallelism,
    predictedSplit,
    splitMatch,
    overSplit: label.kind === "observed-one-pr" ? taskCount >= 2 : null,
    overSplitParallel: label.kind === "observed-one-pr" ? parallelism >= 2 : null,
    underSplit: label.kind === "split-proven" ? taskCount < 2 : null,
    parallelLeaseOverlapPairs: overlaps.length,
    parallelLeaseOverlap: overlaps,
    fileSetF1: files.fileSetF1,
    meanMatchedF1: files.meanMatchedF1,
    matchedPrGroups: files.matchedPrGroups,
    matchedPrGroupsAtLeastHalf: files.matchedPrGroupsAtLeastHalf,
    matchesRealPrGroups: taskCount >= 2 && files.matchedPrGroups >= 2,
    assignment: files.assignment,
    perPrBestF1: files.perPrBestF1,
    taskFileSets: files.taskFileSets,
  };
}

export interface ScoreCliOptions {
  readonly bundleDir: string;
  readonly caseId: string;
  readonly draftPath: string;
  readonly profilesDir: string;
  readonly approvedBy: string;
  readonly approvedAt: string;
}

export function runScoreCli(options: ScoreCliOptions): PlannerCaseScore {
  const bundle: PlannerBundle = loadPlannerBundleOrThrow(options.bundleDir);
  const entry = bundle.cases.find((candidate) => candidate.id === options.caseId);
  if (entry === undefined) throw new Error(`unknown case: ${options.caseId}`);
  const label = bundle.labels[options.caseId];
  if (label === undefined) throw new Error(`case ${options.caseId} has no label`);
  const profiles = loadProfileDirectory(options.profilesDir, { relativeTo: resolve(options.profilesDir, "../../../..") });
  let draft: unknown;
  try {
    draft = JSON.parse(readFileSync(options.draftPath, "utf8"));
  } catch (error) {
    return scorePlannerCase({
      case: entry,
      label,
      draft: { invalid: errorMessage(error) },
      profiles,
      approval: { approvedBy: options.approvedBy, approvedAt: options.approvedAt },
    });
  }
  return scorePlannerCase({
    case: entry,
    label,
    draft,
    profiles,
    approval: { approvedBy: options.approvedBy, approvedAt: options.approvedAt },
  });
}

function parseArgs(argv: readonly string[]): ScoreCliOptions {
  const args: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`${token} needs a value`);
    args[key] = value;
    index += 1;
  }
  const required = ["bundle", "case", "draft"] as const;
  for (const key of required) {
    if (args[key] === undefined) throw new Error(`--${key} is required`);
  }
  return {
    bundleDir: args.bundle!,
    caseId: args.case!,
    draftPath: args.draft!,
    profilesDir: args.profiles ?? resolve(import.meta.dir, "../../..", ".agents/skills/orchestrate/profiles"),
    approvedBy: args["approved-by"] ?? "human:planner-eval-runner",
    approvedAt: args["approved-at"] ?? new Date().toISOString(),
  };
}

if (import.meta.main) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const score = runScoreCli(options);
    console.log(JSON.stringify(score, null, 2));
    process.exit(0);
  } catch (error) {
    console.error(errorMessage(error));
    process.exit(2);
  }
}
