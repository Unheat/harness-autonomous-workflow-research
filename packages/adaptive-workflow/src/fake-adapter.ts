/**
 * Fake worker adapter for dry runs and runner tests. It never starts a real
 * session; it records dispatch briefs and returns a valid worker report.
 */

import type { DispatchHandle, WorkerAdapter } from "./adapter.js";
import { requireNonEmptyString, requireRecord, ValidationError } from "./errors.js";
import { createBrief, createWorkerReport, type Brief, type WorkerReport } from "./report.js";

export interface FakeAdapterOptions {
  readonly reports?: Readonly<
    Record<string, Partial<WorkerReport> | ((brief: Brief) => Partial<WorkerReport>)>
  >;
}

export interface FakeAdapter extends WorkerAdapter {
  readonly dispatched: readonly Brief[];
  readonly collected: readonly DispatchHandle[];
}

export function createFakeAdapter(options: FakeAdapterOptions = {}): FakeAdapter {
  let counter = 0;
  const dispatched: Brief[] = [];
  const collected: DispatchHandle[] = [];
  return {
    transport: "session",
    get dispatched(): readonly Brief[] {
      return Object.freeze([...dispatched]);
    },
    get collected(): readonly DispatchHandle[] {
      return Object.freeze([...collected]);
    },
    async dispatch(brief: Brief): Promise<DispatchHandle> {
      const parsed = createBrief(brief);
      dispatched.push(parsed);
      counter += 1;
      return Object.freeze({
        transport: "session",
        laneId: parsed.laneId,
        sessionId: `fake-session-${parsed.laneId}-${counter}`,
      });
    },
    async collect(handle: DispatchHandle): Promise<WorkerReport> {
      const raw = requireRecord(handle, "handle");
      const laneId = requireNonEmptyString(raw.laneId, "handle.laneId");
      const brief = [...dispatched].reverse().find((item) => item.laneId === laneId);
      if (brief === undefined) {
        throw new ValidationError("INVALID_STATE", `fake adapter has no dispatched brief for lane ${laneId}`);
      }
      collected.push(handle);
      const entry = options.reports?.[brief.taskId];
      const override = typeof entry === "function" ? entry(brief) : entry;
      return createWorkerReport({
        taskId: brief.taskId,
        laneId: brief.laneId,
        status: "done",
        summary: `Fake worker completed ${brief.taskId}`,
        branch: `lane/${brief.laneId}`,
        commits: [`fake-${brief.taskId}`],
        evidenceIds: [`fake-evidence-${brief.taskId}`],
        deviations: [],
        blockers: [],
        ...(override ?? {}),
      });
    },
  };
}
