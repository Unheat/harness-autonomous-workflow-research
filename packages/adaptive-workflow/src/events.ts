/**
 * Append-only event log contract. Events are the only source for `board` and `why`;
 * the log implementation lives in M1. Each event has a 1-based sequence number within
 * its run and an immutable payload.
 */

import { deepFreeze } from "./contracts.js";
import { requireEnum, requireInt, requireNonEmptyString, requireRecord } from "./errors.js";

export const WORKFLOW_EVENT_TYPES = [
  "run.started",
  "goal.drafted",
  "goal.approved",
  "plan.revised",
  "lane.scheduled",
  "lane.dispatched",
  "lane.reported",
  "gate.verdict",
  "merge.requested",
  "merge.recorded",
  "lane.escalated",
  "run.finished",
] as const;
export type WorkflowEventType = (typeof WORKFLOW_EVENT_TYPES)[number];

export interface WorkflowEvent {
  readonly seq: number;
  readonly runId: string;
  readonly type: WorkflowEventType;
  readonly at: string;
  readonly actor: string;
  readonly laneId?: string;
  readonly taskId?: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export function createEvent(input: unknown): WorkflowEvent {
  const raw = requireRecord(input, "event");
  const data = raw.data === undefined ? {} : { ...requireRecord(raw.data, "data") };
  return deepFreeze({
    seq: requireInt(raw.seq, "seq", { min: 1 }),
    runId: requireNonEmptyString(raw.runId, "runId"),
    type: requireEnum(raw.type, "type", WORKFLOW_EVENT_TYPES),
    at: requireNonEmptyString(raw.at, "at"),
    actor: requireNonEmptyString(raw.actor, "actor"),
    ...(raw.laneId === undefined ? {} : { laneId: requireNonEmptyString(raw.laneId, "laneId") }),
    ...(raw.taskId === undefined ? {} : { taskId: requireNonEmptyString(raw.taskId, "taskId") }),
    data,
  });
}
