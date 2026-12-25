/**
 * Fake worker adapter for dry runs and runner tests. It never starts a real
 * session; it records dispatch briefs and returns a valid worker report.
 */

import { WORKER_TRANSPORTS, type DispatchHandle, type WorkerAdapter, type WorkerTransport } from "./adapter.js";
import { requireEnum, requireNonEmptyString, requireRecord, ValidationError } from "./errors.js";
import { createBrief, createWorkerReport, type Brief, type WorkerReport } from "./report.js";

export interface FakeAdapterOptions {
  readonly transport?: WorkerTransport;
  readonly reports?: Readonly<
    Record<string, Partial<WorkerReport> | ((brief: Brief) => Partial<WorkerReport>)>
  >;
}

export interface FakeAdapter extends WorkerAdapter {
  readonly dispatched: readonly Brief[];
  readonly collected: readonly DispatchHandle[];
}

export function createFakeAdapter(options: FakeAdapterOptions = {}): FakeAdapter {
  const transport: WorkerTransport =
    options.transport === undefined
      ? "session"
      : requireEnum(options.transport, "transport", WORKER_TRANSPORTS);
  let counter = 0;
  const dispatched: Brief[] = [];
  const collected: DispatchHandle[] = [];
  return {
    transport,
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
        transport,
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
