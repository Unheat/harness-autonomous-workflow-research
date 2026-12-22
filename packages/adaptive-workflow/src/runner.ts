/**
 * Outer-loop M2 runner: check the approved goal contract, validate the task
 * graph, dispatch ready lanes through a WorkerAdapter within the concurrency
 * budget, pin evidence and stop accepted lanes at merge_queued with a
 * merge.requested event. The runner never merges.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { DispatchHandle, WorkerAdapter } from "./adapter.js";
import { ValidationError, isRecord, requireNonEmptyString, requireRecord } from "./errors.js";
import { createEvidence, type EvidenceRecord } from "./evidence.js";
import { EventLog, type WorkflowEvent } from "./events.js";
import { isGoalContractIntact, type GoalContract } from "./goal-contract.js";
import type { HarnessBinding } from "./harness-binding.js";
import { LaneStateMachine, type LaneSnapshot } from "./lane-state.js";
import {
  ORCHESTRATE_PROFILES_DIR,
  loadProfileDirectory,
  type ProfileRegistry,
} from "./profile-registry.js";
import { createBrief, createRunReport, type Brief, type RunReport, type WorkerReport } from "./report.js";
import {
  pickWithinBudget,
  readyTaskIds,
  validateTaskGraph,
  type TaskNode,
  type ValidatedTaskGraph,
} from "./task-graph.js";

export const RUNS_DIR = ".workflow/runs";
const SAFE_RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SAFE_LANE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface OrchestratePlan {
  readonly goalContract: unknown;
  readonly taskGraph: unknown;
}

export interface RunOrchestrationOptions {
  readonly root: string;
  readonly binding: HarnessBinding;
  readonly plan: OrchestratePlan;
  readonly adapter: WorkerAdapter;
  readonly profiles?: ProfileRegistry;
  readonly runId?: string;
  readonly now?: () => string;
}

export interface RunOrchestrationResult {
  readonly runId: string;
  readonly runDir: string;
  readonly report: RunReport;
  readonly events: readonly WorkflowEvent[];
  readonly evidence: readonly EvidenceRecord[];
  readonly lanes: Readonly<Record<string, LaneSnapshot>>;
}

export function parseOrchestratePlan(input: unknown): OrchestratePlan {
  const raw = requireRecord(input, "plan");
  if (!("goalContract" in raw)) throw new ValidationError("EMPTY_VALUE", "plan.goalContract is required");
  if (!("taskGraph" in raw)) throw new ValidationError("EMPTY_VALUE", "plan.taskGraph is required");
  return { goalContract: raw.goalContract, taskGraph: raw.taskGraph };
}

export function loadOrchestratePlan(filePath: string): OrchestratePlan {
  let text: string;
  try {
    text = readFileSync(filePath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ValidationError("INVALID_STATE", `cannot read plan file ${filePath}: ${message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ValidationError("INVALID_TYPE", `plan file ${filePath} is not valid JSON`);
  }
  return parseOrchestratePlan(parsed);
}

function assertApprovedGoalContract(value: unknown): GoalContract {
  if (!isRecord(value)) {
    throw new ValidationError("INVALID_TYPE", "plan.goalContract must be an object");
  }
  if (value.approval === undefined) {
    throw new ValidationError("POLICY_DENIED", "goal contract is a draft; human approval is required before any dispatch");
  }
  const contract = value as unknown as GoalContract;
  if (!isGoalContractIntact(contract)) {
    throw new ValidationError("POLICY_DENIED", "goal contract failed its pin or integrity check");
  }
  const approval = contract.approval;
  if (
    typeof approval?.approvedBy !== "string" ||
    approval.approvedBy.trim().length === 0 ||
    typeof approval.approvedAt !== "string" ||
    approval.approvedAt.trim().length === 0
  ) {
    throw new ValidationError("POLICY_DENIED", "goal contract needs a recorded human approval (approvedBy, approvedAt)");
  }
  return contract;
}

function writeJson(filePath: string, value: unknown): void {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function laneIdFor(taskId: string): string {
  const laneId = `lane-${taskId}`;
  if (!SAFE_LANE_ID.test(laneId)) {
    throw new ValidationError("INVALID_TYPE", `task id "${taskId}" does not produce a safe lane id`);
  }
  return laneId;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function escalationQuestion(action: string, task: TaskNode, detail: string): string {
  return `${action} for task ${task.id}: ${detail}. How should the lane proceed?`;
}

export async function runOrchestration(options: RunOrchestrationOptions): Promise<RunOrchestrationResult> {
  const root = resolve(requireNonEmptyString(options.root, "root"));
  const binding = requireRecord(options.binding, "binding") as unknown as HarnessBinding;
  if (binding.transport !== options.adapter.transport) {
    throw new ValidationError(
      "INVALID_STATE",
      `adapter transport "${options.adapter.transport}" does not match binding transport "${binding.transport}"`,
    );
  }
  const contract = assertApprovedGoalContract(options.plan?.goalContract);
  const profiles =
    options.profiles ?? loadProfileDirectory(join(root, ORCHESTRATE_PROFILES_DIR), { relativeTo: root });
  const validated: ValidatedTaskGraph = validateTaskGraph(options.plan?.taskGraph, { profiles });
  const graph = validated.graph;
  if (graph.goalContractHash !== contract.contentHash) {
    throw new ValidationError("POLICY_DENIED", "task graph goalContractHash does not match the approved goal contract");
  }
  const laneIds = new Map(graph.tasks.map((task) => [task.id, laneIdFor(task.id)]));
  const runId =
    options.runId === undefined
      ? `run-${Date.now().toString(36)}`
      : requireNonEmptyString(options.runId, "runId");
  if (!SAFE_RUN_ID.test(runId)) {
    throw new ValidationError("INVALID_TYPE", `runId must be a safe path segment; got "${runId}"`);
  }
  const runDir = join(root, RUNS_DIR, runId);
  if (existsSync(join(runDir, "events.jsonl"))) {
    throw new ValidationError("INVALID_STATE", `run directory already contains events: ${runId}`);
  }
  const reportsDir = join(runDir, "reports");
  const evidenceDir = join(runDir, "evidence");
  const eventsPath = join(runDir, "events.jsonl");
  mkdirSync(reportsDir, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });
  mkdirSync(join(runDir, "dispatches"), { recursive: true });
  writeJson(join(runDir, "contract.json"), contract);

  const now = options.now ?? (() => new Date().toISOString());
  const log = new EventLog(runId);
  const emit = (input: {
    type: string;
    actor: string;
    laneId?: string;
    taskId?: string;
    data?: Record<string, unknown>;
  }): WorkflowEvent => {
    const event = log.append({ ...input, at: now() });
    appendFileSync(eventsPath, `${JSON.stringify(event)}\n`);
    return event;
  };

  emit({
    type: "run.started",
    actor: "orchestrator",
    data: {
      goalContractHash: contract.contentHash,
      harnessId: binding.id,
      transport: binding.transport,
      revision: graph.revision,
      tasks: graph.tasks.length,
    },
  });
  emit({
    type: "goal.approved",
    actor: contract.approval.approvedBy,
    data: {
      version: contract.version,
      contentHash: contract.contentHash,
      approvedBy: contract.approval.approvedBy,
      approvedAt: contract.approval.approvedAt,
    },
  });

  const waveById = new Map<string, number>();
  validated.waves.forEach((ids, index) => ids.forEach((id) => waveById.set(id, index)));
  const lanes = new Map<string, LaneStateMachine>();
  for (const task of graph.tasks) lanes.set(task.id, new LaneStateMachine(laneIds.get(task.id)!));
  const laneResults = new Map<string, { report: WorkerReport; evidenceId: string }>();
  const evidenceRecords: EvidenceRecord[] = [];

  function escalateLane(lane: LaneStateMachine, task: TaskNode, laneId: string, question: string): void {
    const escalation = {
      question,
      options: ["Retry with an updated brief", "Change the lane scope", "Cancel the lane"],
      recommendation: "Retry with an updated brief",
    };
    const snapshot = lane.escalate(escalation);
    emit({
      type: "lane.escalated",
      actor: "orchestrator",
      laneId,
      taskId: task.id,
      data: { ...escalation, state: snapshot.state },
    });
  }

  async function runLane(task: TaskNode): Promise<void> {
    const lane = lanes.get(task.id)!;
    const laneId = laneIds.get(task.id)!;
    const profile = profiles.get(task.profile);
    lane.markReady();
    emit({
      type: "lane.scheduled",
      actor: "orchestrator",
      laneId,
      taskId: task.id,
      data: { wave: waveById.get(task.id) ?? 0 },
    });
    lane.dispatch();
    const brief: Brief = createBrief({
      runId,
      laneId,
      taskId: task.id,
      objective: task.objective,
      owns: task.owns,
      mustNotTouch: task.mustNotTouch,
      baseCommit: task.baseCommit,
      acceptanceCriteria: task.acceptanceCriteria,
      verificationCommands: task.verificationCommands,
      stopConditions: [...new Set([task.stopCondition, ...contract.stopConditions])],
      outputFormat: `worker report JSON at ${RUNS_DIR}/${runId}/reports/${laneId}.json`,
      profile: profiles.pinned(profile.name),
    });
    let handle: DispatchHandle;
    try {
      handle = await options.adapter.dispatch(brief);
    } catch (error) {
      escalateLane(lane, task, laneId, escalationQuestion("Worker dispatch failed", task, errorMessage(error)));
      return;
    }
    emit({
      type: "lane.dispatched",
      actor: "orchestrator",
      laneId,
      taskId: task.id,
      data: {
        transport: handle.transport,
        sessionId: handle.sessionId,
        profile: brief.profile.name,
        attempt: lane.snapshot.retries + 1,
      },
    });
    let report: WorkerReport;
    try {
      report = await options.adapter.collect(handle);
    } catch (error) {
      escalateLane(lane, task, laneId, escalationQuestion("Worker session failed or timed out", task, errorMessage(error)));
      return;
    }
    if (report.taskId !== task.id || report.laneId !== laneId) {
      escalateLane(
        lane,
        task,
        laneId,
        escalationQuestion("Worker report does not match the task and lane", task, `${report.taskId}/${report.laneId}`),
      );
      return;
    }
    writeJson(join(reportsDir, `${laneId}.json`), report);
    emit({
      type: "lane.reported",
      actor: "orchestrator",
      laneId,
      taskId: task.id,
      data: { status: report.status, branch: report.branch, commits: report.commits, evidenceIds: report.evidenceIds },
    });
    if (report.status !== "done") {
      const detail = report.status === "blocked" ? report.blockers.join("; ") : report.summary;
      escalateLane(lane, task, laneId, escalationQuestion(`Worker reported ${report.status}`, task, detail));
      return;
    }
    const head = report.commits[report.commits.length - 1] ?? task.baseCommit;
    const base = task.baseCommit;
    const evidence = createEvidence({
      id: `ev-${laneId}`,
      kind: "observation",
      stageId: "lane-report",
      summary: `Lane ${laneId} reported done for task ${task.id}`,
      inputs: [
        { label: "report", content: JSON.stringify(report) },
        { label: "verification-commands", content: brief.verificationCommands.join("\n") },
      ],
      pins: { head, base },
    });
    evidenceRecords.push(evidence);
    writeJson(join(evidenceDir, `${evidence.id}.json`), evidence);
    lane.accept();
    emit({
      type: "gate.verdict",
      actor: "orchestrator",
      laneId,
      taskId: task.id,
      data: {
        verdict: "accept",
        requiredGates: profile.gates,
        evidenceId: evidence.id,
        head,
        base,
      },
    });
    lane.queueMerge();
    emit({
      type: "merge.requested",
      actor: "orchestrator",
      laneId,
      taskId: task.id,
      data: { branch: report.branch, commits: report.commits, evidenceId: evidence.id, base, head },
    });
    laneResults.set(task.id, { report, evidenceId: evidence.id });
  }

  const merged = new Set<string>();
  const finished = new Set<string>();
  for (;;) {
    const candidates = readyTaskIds(graph, [...merged])
      .filter((id) => !finished.has(id) && lanes.get(id)!.state === "blocked")
      .map((id) => graph.tasks.find((task) => task.id === id)!);
    const picked = pickWithinBudget(candidates, graph.concurrencyBudget);
    if (picked.length === 0) break;
    await Promise.all(picked.map((task) => runLane(task)));
    for (const task of picked) finished.add(task.id);
  }

  const report = createRunReport({
    runId,
    goalContractHash: contract.contentHash,
    items: graph.tasks.map((task) => {
      const laneId = laneIds.get(task.id)!;
      const lane = lanes.get(task.id)!;
      const result = laneResults.get(task.id);
      if (lane.state === "merge_queued" && result !== undefined) {
        return {
          outcome: "achieved" as const,
          statement: `Task ${task.id} (${task.title}) is accepted and queued for human merge in ${laneId}`,
          evidenceIds: [result.evidenceId],
        };
      }
      if (lane.state === "awaiting_human") {
        return {
          outcome: "remaining" as const,
          statement: `Task ${task.id} escalated: ${lane.snapshot.escalation?.question ?? "human decision needed"}`,
          evidenceIds: [],
        };
      }
      const waiting =
        task.dependsOn.length > 0
          ? `waits on unmerged dependencies: ${task.dependsOn.join(", ")}`
          : "was not dispatched";
      return { outcome: "remaining" as const, statement: `Task ${task.id} ${waiting}`, evidenceIds: [] };
    }),
  });
  writeJson(join(runDir, "report.json"), report);
  emit({
    type: "run.finished",
    actor: "orchestrator",
    data: {
      achieved: report.items.filter((item) => item.outcome === "achieved").length,
      remaining: report.items.filter((item) => item.outcome === "remaining").length,
      waived: report.items.filter((item) => item.outcome === "waived").length,
      mergesRequested: report.items.filter((item) => item.outcome === "achieved").length,
    },
  });
  writeFileSync(eventsPath, log.toJSONL());

  const laneSnapshots: Record<string, LaneSnapshot> = {};
  for (const [taskId, lane] of lanes) laneSnapshots[taskId] = lane.snapshot;
  return Object.freeze({
    runId,
    runDir,
    report,
    events: log.list(),
    evidence: Object.freeze([...evidenceRecords]),
    lanes: Object.freeze(laneSnapshots),
  });
}
