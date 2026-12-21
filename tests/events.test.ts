import { describe, expect, it } from "bun:test";
import { createEvent, WORKFLOW_EVENT_TYPES } from "../packages/adaptive-workflow/src/events.js";

const event = {
  seq: 1,
  runId: "run-1",
  type: "lane.dispatched",
  at: "2026-12-21T00:00:00Z",
  actor: "orchestrator",
  laneId: "lane-1",
  taskId: "task-1",
  data: { transport: "session" },
};

describe("workflow event contract", () => {
  it("parses and freezes events with optional fields and default data", () => {
    const parsed = createEvent(event);
    expect(parsed).toEqual(event);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.data)).toBe(true);
    const minimal = createEvent({
      seq: 1,
      runId: "run-1",
      type: "run.started",
      at: "2026-12-21T00:00:00Z",
      actor: "orchestrator",
    });
    expect(minimal.data).toEqual({});
    expect(minimal.laneId).toBeUndefined();
  });

  it("covers the event types used by board and why", () => {
    for (const type of [
      "plan.revised",
      "lane.dispatched",
      "gate.verdict",
      "merge.recorded",
      "lane.escalated",
    ] as const) {
      expect(WORKFLOW_EVENT_TYPES).toContain(type);
    }
  });

  it("rejects bad sequence numbers, unknown types and missing actors", () => {
    expect(() => createEvent({ ...event, seq: 0 })).toThrow(/seq/);
    expect(() => createEvent({ ...event, seq: 1.5 })).toThrow(/integer/);
    expect(() => createEvent({ ...event, type: "lane.magic" })).toThrow(/type/);
    expect(() => createEvent({ ...event, actor: "" })).toThrow(/actor/);
    expect(() => createEvent({ ...event, data: [] })).toThrow(/data/);
  });
});
