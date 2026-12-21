import { describe, expect, it } from "bun:test";
import { createStubAdapter, WORKER_TRANSPORTS } from "../packages/adaptive-workflow/src/adapter.js";
import { ValidationError } from "../packages/adaptive-workflow/src/errors.js";

const brief = {
  runId: "run-1",
  laneId: "lane-1",
  taskId: "task-1",
  objective: "Implement the contract",
  owns: ["packages/adaptive-workflow/src/adapter.ts"],
  mustNotTouch: ["AGENTS.md"],
  baseCommit: "2c5370c",
  acceptanceCriteria: ["Adapter dispatches a brief"],
  verificationCommands: ["bun test tests/adapter.test.ts"],
  stopConditions: ["Budget spent"],
  outputFormat: "worker report JSON",
  profile: {
    name: "swe-workflow",
    file: ".agents/skills/orchestrate/profiles/swe-workflow.md",
    hash: "b".repeat(64),
  },
};

describe("worker adapter contract", () => {
  it("lists the four transports", () => {
    expect([...WORKER_TRANSPORTS]).toEqual(["subagent", "session", "account", "inline"]);
  });

  it("stub dispatches a validated brief into a fresh session handle", async () => {
    const adapter = createStubAdapter("session");
    expect(adapter.transport).toBe("session");
    const [first, second] = await Promise.all([adapter.dispatch(brief), adapter.dispatch(brief)]);
    expect(first.laneId).toBe("lane-1");
    expect(first.transport).toBe("session");
    expect(first.sessionId).not.toBe(second.sessionId);
    await expect(adapter.dispatch({ ...brief, objective: "" })).rejects.toThrow(/objective/);
  });

  it("rejects unknown transports and a stub collect", async () => {
    expect(() => createStubAdapter("tmux")).toThrow(ValidationError);
    const adapter = createStubAdapter();
    expect(adapter.transport).toBe("session");
    const handle = await adapter.dispatch(brief);
    await expect(adapter.collect(handle)).rejects.toThrow(/stub adapter/);
  });
});
