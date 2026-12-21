/**
 * Append-only event log contract. Events are the only source for `board` and `why`;
 * the log implementation lives in M1. Each event has a 1-based sequence number within
 * its run and an immutable payload.
 */

import { deepFreeze } from "./contracts.js";
import { requireEnum, requireInt, requireNonEmptyString, requireRecord, ValidationError } from "./errors.js";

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

export interface EventEntry {
  readonly type: string;
  readonly actor: string;
  readonly at?: string;
  readonly laneId?: string;
  readonly taskId?: string;
  readonly data?: Record<string, unknown>;
}

/** Append-only in-memory event log with a 1-based monotonic sequence per run. */
export class EventLog {
  readonly runId: string;
  readonly #events: WorkflowEvent[] = [];

  constructor(runId: string, existing: readonly WorkflowEvent[] = []) {
    this.runId = requireNonEmptyString(runId, "runId");
    let expected = 1;
    for (const raw of existing) {
      const event = createEvent(raw);
      if (event.runId !== this.runId) {
        throw new ValidationError("INVALID_STATE", `event runId ${event.runId} does not match log runId ${this.runId}`);
      }
      if (event.seq !== expected) {
        throw new ValidationError("INVALID_STATE", `event seq must be ${expected}; got ${event.seq}`);
      }
      this.#events.push(event);
      expected += 1;
    }
  }

  get length(): number {
    return this.#events.length;
  }

  append(input: unknown): WorkflowEvent {
    const raw = requireRecord(input, "eventEntry");
    const expected = this.#events.length + 1;
    if (raw.runId !== undefined && raw.runId !== this.runId) {
      throw new ValidationError("INVALID_STATE", `event runId ${String(raw.runId)} does not match log runId ${this.runId}`);
    }
    if (raw.seq !== undefined) {
      const seq = requireInt(raw.seq, "seq", { min: 1 });
      if (seq !== expected) {
        throw new ValidationError("INVALID_STATE", `event seq must be ${expected}; got ${seq}`);
      }
    }
    const event = createEvent({
      ...raw,
      seq: expected,
      runId: this.runId,
      at: raw.at ?? new Date().toISOString(),
    });
    this.#events.push(event);
    return event;
  }

  list(): readonly WorkflowEvent[] {
    return Object.freeze([...this.#events]);
  }

  toJSONL(): string {
    if (this.#events.length === 0) return "";
    return `${this.#events.map((event) => JSON.stringify(event)).join("\n")}\n`;
  }

  static fromJSONL(runId: string, jsonl: string): EventLog {
    const lines = jsonl
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const events = lines.map((line, index) => {
      try {
        return JSON.parse(line) as unknown;
      } catch {
        throw new ValidationError("INVALID_TYPE", `event line ${index + 1} is not valid JSON`);
      }
    });
    return new EventLog(runId, events as WorkflowEvent[]);
  }
}
