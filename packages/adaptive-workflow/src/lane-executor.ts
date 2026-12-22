/**
 * Executes one lane: state transitions, brief composition, adapter dispatch
 * and collect, report/evidence artifacts and merge.requested. Escalations stop
 * at awaiting_human; the executor never merges.
 */

import { join } from "node:path";
import type { DispatchHandle, WorkerAdapter } from "./adapter.js";
import { createEvidence, type EvidenceRecord } from "./evidence.js";
import type { WorkflowEvent } from "./events.js";
import type { GoalContract } from "./goal-contract.js";
import type { LaneStateMachine } from "./lane-state.js";
import type { ProfileRegistry } from "./profile-registry.js";
import { createBrief, type Brief, type WorkerReport } from "./report.js";
import { reportRelativePath, writeJson } from "./run-paths.js";
import type { TaskNode } from "./task-graph.js";

export interface EmitEventInput {
  readonly type: string;
  readonly actor: string;
  readonly laneId?: string;
  readonly taskId?: string;
  readonly data?: Record<string, unknown>;
}

export type EmitEvent = (input: EmitEventInput) => WorkflowEvent;

export interface LaneExecutorOptions {
  readonly runId: string;
  readonly contract: GoalContract;
  readonly adapter: WorkerAdapter;
  readonly profiles: ProfileRegistry;
  readonly reportsDir: string;
  readonly evidenceDir: string;
  readonly waveById: ReadonlyMap<string, number>;
  readonly emit: EmitEvent;
}

export interface LaneExecution {
  readonly report?: WorkerReport;
  readonly evidence?: EvidenceRecord;
}

const ESCALATION_OPTIONS = ["Retry with an updated brief", "Change the lane scope", "Cancel the lane"];
const ESCALATION_RECOMMENDATION = "Retry with an updated brief";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function escalationQuestion(action: string, task: TaskNode, detail: string): string {
  return `${action} for task ${task.id}: ${detail}. How should the lane proceed?`;
}

export function createLaneExecutor(
  options: LaneExecutorOptions,
): (task: TaskNode, lane: LaneStateMachine, laneId: string) => Promise<LaneExecution> {
  const { runId, contract, adapter, profiles, reportsDir, evidenceDir, waveById, emit } = options;

  function escalate(lane: LaneStateMachine, task: TaskNode, laneId: string, question: string): void {
    const escalation = {
      question,
      options: [...ESCALATION_OPTIONS],
      recommendation: ESCALATION_RECOMMENDATION,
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

  return async function runLane(
    task: TaskNode,
    lane: LaneStateMachine,
    laneId: string,
  ): Promise<LaneExecution> {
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
      outputFormat: `worker report JSON at ${reportRelativePath(runId, laneId)}`,
      profile: profiles.pinned(profile.name),
    });
    let handle: DispatchHandle;
    try {
      handle = await adapter.dispatch(brief);
    } catch (error) {
      escalate(lane, task, laneId, escalationQuestion("Worker dispatch failed", task, errorMessage(error)));
      return {};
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
      report = await adapter.collect(handle);
    } catch (error) {
      escalate(
        lane,
        task,
        laneId,
        escalationQuestion("Worker session failed or timed out", task, errorMessage(error)),
      );
      return {};
    }
    if (report.taskId !== task.id || report.laneId !== laneId) {
      escalate(
        lane,
        task,
        laneId,
        escalationQuestion("Worker report does not match the task and lane", task, `${report.taskId}/${report.laneId}`),
      );
      return {};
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
      escalate(lane, task, laneId, escalationQuestion(`Worker reported ${report.status}`, task, detail));
      return {};
    }
    if (report.commits.length === 0 || report.evidenceIds.length === 0) {
      escalate(
        lane,
        task,
        laneId,
        escalationQuestion("Worker reported done without commits or evidence", task, "empty commits or evidenceIds"),
      );
      return {};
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
        evaluated: ["report-contract", "evidence-pins"],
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
    return { report, evidence };
  };
}
