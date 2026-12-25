/**
 * Transport-neutral worker adapter boundary. M0 defines the async dispatch/collect
 * contract and a stub; the first harness runner (M2) implements it with `session`.
 */

import { requireEnum, requireRecord, ValidationError } from "./errors.js";
import { createBrief, type Brief, type WorkerReport } from "./report.js";

export const WORKER_TRANSPORTS = ["subagent", "session", "account", "inline"] as const;
export type WorkerTransport = (typeof WORKER_TRANSPORTS)[number];

export interface DispatchHandle {
  readonly transport: WorkerTransport;
  readonly laneId: string;
  readonly sessionId: string;
}

export interface WorkerAdapter {
  readonly transport: WorkerTransport;
  /** True when the adapter runs helper mode `session` and its results can gate a lane. */
  readonly helperExchange?: boolean;
  dispatch(brief: Brief): Promise<DispatchHandle>;
  collect(handle: DispatchHandle): Promise<WorkerReport>;
}

/** M0 stub: validates the brief and allocates a fresh session id; it runs no worker. */
export function createStubAdapter(transport: unknown = "session"): WorkerAdapter {
  const kind = requireEnum(transport, "transport", WORKER_TRANSPORTS);
  let counter = 0;
  return {
    transport: kind,
    async dispatch(brief: Brief): Promise<DispatchHandle> {
      const parsed = createBrief(brief);
      counter += 1;
      return Object.freeze({
        transport: kind,
        laneId: parsed.laneId,
        sessionId: `stub-${kind}-${parsed.laneId}-${counter}`,
      });
    },
    async collect(handle: DispatchHandle): Promise<WorkerReport> {
      const raw = requireRecord(handle, "handle");
      requireEnum(raw.transport, "handle.transport", WORKER_TRANSPORTS);
      throw new ValidationError(
        "INVALID_STATE",
        "stub adapter does not run a worker; use the M2 session runner",
      );
    },
  };
}
