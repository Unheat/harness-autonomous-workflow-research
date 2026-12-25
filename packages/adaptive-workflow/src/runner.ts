/**
 * Outer-loop M2 runner: validate the approved goal contract and task graph,
 * run ready lanes within the concurrency budget, pin evidence and stop
 * accepted lanes at merge_queued with a merge.requested event. Never merges.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ValidationError, requireNonEmptyString, requireRecord } from "./errors.js";
import type { EvidenceRecord } from "./evidence.js";
import { EventLog, type WorkflowEvent } from "./events.js";
import type { GoalContract } from "./goal-contract.js";
import { harnessBindingRelPath, type HarnessBinding } from "./harness-binding.js";
import { createLaneExecutor, type EmitEventInput } from "./lane-executor.js";
import { LaneStateMachine, type LaneSnapshot } from "./lane-state.js";
import { assertApprovedGoalContract, assertTaskLeasesAllowed, type OrchestratePlan } from "./plan.js";
import { ORCHESTRATE_PROFILES_DIR, loadProfileDirectory, type ProfileRegistry } from "./profile-registry.js";
import { createRunReport, type RunReport, type WorkerReport } from "./report.js";
import { assertSafeSegment, runDirFor, writeJson } from "./run-paths.js";
import { selectReadyTasks, validateTaskGraph, type ValidatedTaskGraph } from "./task-graph.js";
import type { WorkspacePreparer } from "./workspace.js";

export interface RunOrchestrationOptions {
  readonly root: string;
  readonly binding: HarnessBinding;
  readonly plan: OrchestratePlan;
  readonly adapter: import("./adapter.js").WorkerAdapter;
  readonly prepareWorkspace?: WorkspacePreparer;
  readonly profiles?: ProfileRegistry;
  readonly runId?: string;
  /** Actual binding file read by the caller; defaults to the standard repo path. */
  readonly bindingFile?: string;
  readonly now?: () => string;
  /** Default: true when the binding uses helper mode session. */
  readonly enforceHelperGates?: boolean;
}

export interface RunOrchestrationResult {
  readonly runId: string;
  readonly runDir: string;
  readonly report: RunReport;
  readonly events: readonly WorkflowEvent[];
  readonly evidence: readonly EvidenceRecord[];
  readonly lanes: Readonly<Record<string, LaneSnapshot>>;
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
  const contract: GoalContract = assertApprovedGoalContract(options.plan?.goalContract);
  const profiles =
    options.profiles ?? loadProfileDirectory(join(root, ORCHESTRATE_PROFILES_DIR), { relativeTo: root });
  const validated: ValidatedTaskGraph = validateTaskGraph(options.plan?.taskGraph, { profiles });
  const graph = validated.graph;
  if (graph.goalContractHash !== contract.contentHash) {
    throw new ValidationError("POLICY_DENIED", "task graph goalContractHash does not match the approved goal contract");
  }
  assertTaskLeasesAllowed(contract, graph.tasks);
  const laneIds = new Map(graph.tasks.map((task) => [task.id, `lane-${assertSafeSegment(task.id, "task id")}`]));
  const runId =
    options.runId === undefined
      ? `run-${Date.now().toString(36)}`
      : assertSafeSegment(requireNonEmptyString(options.runId, "runId"), "runId");
  const runDir = runDirFor(root, runId);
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
  const emit = (input: EmitEventInput): WorkflowEvent => {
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
      bindingFile: options.bindingFile ?? harnessBindingRelPath(binding.id),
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
  const enforceHelperGates =
    options.enforceHelperGates ?? (binding.helpers.mode === "session" && options.adapter.helperExchange === true);
  const runLane = createLaneExecutor({
    root,
    runId,
    contract,
    adapter: options.adapter,
    profiles,
    reportsDir,
    evidenceDir,
    waveById,
    emit,
    prepareWorkspace: options.prepareWorkspace,
    enforceHelperGates,
  });
  const laneResults = new Map<string, WorkerReport>();
  const evidenceRecords: EvidenceRecord[] = [];
  const merged = new Set<string>();
  const finished = new Set<string>();
  for (;;) {
    const picked = selectReadyTasks(graph, [...merged], { exclude: [...finished] }).filter(
      (task) => lanes.get(task.id)!.state === "blocked",
    );
    if (picked.length === 0) break;
    const executions = await Promise.all(
      picked.map((task) => runLane(task, lanes.get(task.id)!, laneIds.get(task.id)!)),
    );
    picked.forEach((task, index) => {
      const execution = executions[index]!;
      if (execution.report !== undefined) laneResults.set(task.id, execution.report);
      if (execution.evidence !== undefined) evidenceRecords.push(execution.evidence);
      finished.add(task.id);
    });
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
          evidenceIds: [`ev-${laneId}`],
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
