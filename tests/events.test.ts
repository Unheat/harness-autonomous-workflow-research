import { describe, expect, it } from "bun:test";
import { createEvent, EventLog, WORKFLOW_EVENT_TYPES } from "../packages/adaptive-workflow/src/events.js";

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

describe("append-only EventLog", () => {
  it("assigns monotonic 1-based sequence numbers and freezes events", () => {
    const log = new EventLog("run-1");
    const first = log.append({ type: "run.started", actor: "orchestrator", at: "2026-12-21T00:00:00Z" });
    const second = log.append({ type: "lane.dispatched", actor: "orchestrator", at: "2026-12-21T00:00:01Z", laneId: "lane-1" });
    expect(first.seq).toBe(1);
    expect(second.seq).toBe(2);
    expect(log.length).toBe(2);
    expect(first.runId).toBe("run-1");
    expect(first.data).toEqual({});
    expect(Object.isFrozen(first)).toBe(true);
    expect(log.list().map((item) => item.seq)).toEqual([1, 2]);
    expect(log.append({ type: "run.finished", actor: "orchestrator" }).at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("rejects gaps, wrong run ids and invalid event types without appending", () => {
    const log = new EventLog("run-1");
    log.append({ type: "run.started", actor: "orchestrator", at: "t0" });
    expect(() => log.append({ seq: 3, type: "run.finished", actor: "orchestrator", at: "t1" })).toThrow(/seq must be 2/);
    expect(() => log.append({ runId: "run-2", type: "run.finished", actor: "orchestrator", at: "t1" })).toThrow(/runId/);
    expect(() => log.append({ type: "lane.magic", actor: "orchestrator", at: "t1" })).toThrow(/type/);
    expect(log.length).toBe(1);
    expect(log.append({ type: "run.finished", actor: "orchestrator", at: "t2" }).seq).toBe(2);
  });

  it("serializes to JSONL and reloads an identical log", () => {
    const log = new EventLog("run-1");
    log.append({ type: "run.started", actor: "orchestrator", at: "t0", data: { harness: "fake" } });
    log.append({ type: "run.finished", actor: "orchestrator", at: "t1" });
    const jsonl = log.toJSONL();
    expect(jsonl.trim().split("\n")).toHaveLength(2);
    const reloaded = EventLog.fromJSONL("run-1", jsonl);
    expect(reloaded.list()).toEqual(log.list());
    expect(EventLog.fromJSONL("run-1", "").length).toBe(0);
  });

  it("rejects non-contiguous, wrong-run or malformed stored events", () => {
    const line = (seq: number, runId = "run-1") =>
      JSON.stringify({ seq, runId, type: "run.started", at: "t", actor: "a", data: {} });
    expect(() => new EventLog("run-1", [createEvent(JSON.parse(line(2)))])).toThrow(/seq must be 1/);
    expect(() => EventLog.fromJSONL("run-1", `${line(1)}\n${line(3)}`)).toThrow(/seq must be 2/);
    expect(() => EventLog.fromJSONL("run-1", line(1, "run-2"))).toThrow(/does not match log runId/);
    expect(() => EventLog.fromJSONL("run-1", "{not json}")).toThrow(/not valid JSON/);
  });

  it("keeps the log unchanged when a returned list is mutated", () => {
    const log = new EventLog("run-1");
    log.append({ type: "run.started", actor: "orchestrator", at: "t0" });
    const listed = log.list() as unknown[];
    expect(Object.isFrozen(listed)).toBe(true);
    expect(() => (listed as unknown[]).push("x")).toThrow();
    expect(log.length).toBe(1);
  });
});
