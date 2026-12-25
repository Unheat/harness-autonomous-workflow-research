import { describe, expect, it } from "bun:test";
import {
  createBrief,
  createRunReport,
  createWorkerReport,
  WORKER_REPORT_STATUSES,
} from "../packages/adaptive-workflow/src/report.js";
import {
  DEFAULT_RETRY_CAP,
  LANE_STATES,
  LaneStateMachine,
} from "../packages/adaptive-workflow/src/lane-state.js";

const brief = {
  runId: "run-1",
  laneId: "lane-1",
  taskId: "task-1",
  objective: "Implement the contract",
  owns: ["packages/adaptive-workflow/src/report.ts"],
  mustNotTouch: ["AGENTS.md"],
  baseCommit: "2c5370c",
  acceptanceCriteria: ["Report parses"],
  verificationCommands: ["bun test tests/report.test.ts"],
  stopConditions: ["Budget spent"],
  outputFormat: "worker report JSON",
  profile: {
    name: "swe-workflow",
    file: ".agents/skills/orchestrate/profiles/swe-workflow.md",
    hash: "b".repeat(64),
  },
};

const workerReport = {
  taskId: "task-1",
  laneId: "lane-1",
  status: "done",
  summary: "done",
  branch: "lane/task-1",
  commits: ["abc123"],
  evidenceIds: ["ev-1"],
  deviations: [],
  blockers: [],
};

describe("brief", () => {
  it("parses and freezes the self-contained brief", () => {
    const parsed = createBrief(brief);
    expect(parsed).toEqual(brief);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.profile)).toBe(true);
  });

  it("requires a complete profile reference and non-empty fields", () => {
    expect(() => createBrief({ ...brief, profile: { ...brief.profile, hash: "" } })).toThrow(/profile.hash/);
    expect(() => createBrief({ ...brief, owns: [] })).toThrow(/owns/);
    expect(() => createBrief({ ...brief, outputFormat: "" })).toThrow(/outputFormat/);
  });

  it("accepts optional branch and worktreePath together", () => {
    const withWorkspace = {
      ...brief,
      branch: "workflow/run-1/lane-1",
      worktreePath: "/tmp/worktrees/run-1/lane-1",
    };
    const parsed = createBrief(withWorkspace);
    expect(parsed).toEqual(withWorkspace);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(() => createBrief({ ...brief, branch: "workflow/run-1/lane-1" })).toThrow(/together/);
    expect(() => createBrief({ ...brief, worktreePath: "/tmp/worktrees/lane-1" })).toThrow(/together/);
  });
});

describe("worker report", () => {
  it("accepts done, blocked and stopped reports", () => {
    expect([...WORKER_REPORT_STATUSES]).toEqual(["done", "blocked", "stopped"]);
    expect(createWorkerReport(workerReport).status).toBe("done");
    const blocked = createWorkerReport({
      ...workerReport,
      status: "blocked",
      blockers: ["Missing API key"],
    });
    expect(blocked.status).toBe("blocked");
    expect(Object.isFrozen(blocked)).toBe(true);
  });

  it("rejects blocked reports without a blocker and unknown statuses", () => {
    expect(() => createWorkerReport({ ...workerReport, status: "blocked" })).toThrow(/blocker/);
    expect(() => createWorkerReport({ ...workerReport, status: "failed" })).toThrow(/status/);
  });
});

describe("run report", () => {
  it("requires evidence for achieved items and accepts remaining or waived ones", () => {
    const report = createRunReport({
      runId: "run-1",
      goalContractHash: "a".repeat(64),
      items: [
        { outcome: "achieved", statement: "Contract exists", evidenceIds: ["ev-1"] },
        { outcome: "remaining", statement: "No UI yet", evidenceIds: [] },
        { outcome: "waived", statement: "Budget stop", evidenceIds: ["ev-2"] },
      ],
    });
    expect(report.items).toHaveLength(3);
    expect(Object.isFrozen(report.items[0])).toBe(true);
    expect(() =>
      createRunReport({
        runId: "run-1",
        goalContractHash: "a".repeat(64),
        items: [{ outcome: "achieved", statement: "x", evidenceIds: [] }],
      }),
    ).toThrow(/evidence/);
    expect(() =>
      createRunReport({
        runId: "run-1",
        goalContractHash: "a".repeat(64),
        items: [{ outcome: "lost", statement: "x", evidenceIds: [] }],
      }),
    ).toThrow(/outcome/);
  });
});

describe("lane state machine", () => {
  it("lists the lane states and walks the accepted path", () => {
    expect([...LANE_STATES]).toEqual([
      "blocked",
      "ready",
      "running",
      "gated",
      "awaiting_human",
      "merge_queued",
      "merged",
      "cancelled",
    ]);
    const lane = new LaneStateMachine("lane-a");
    expect(lane.state).toBe("blocked");
    expect(lane.snapshot.state).toBe("blocked");
    expect(lane.markReady().state).toBe("ready");
    expect(lane.dispatch().state).toBe("running");
    expect(lane.accept().state).toBe("gated");
    expect(lane.queueMerge().state).toBe("merge_queued");
    expect(lane.recordMerge().state).toBe("merged");
    expect(Object.isFrozen(lane.snapshot)).toBe(true);
  });

  it("rejects illegal transitions and bad constructor input", () => {
    const lane = new LaneStateMachine("lane-a");
    expect(() => lane.dispatch()).toThrow(/cannot move from blocked to running/);
    expect(() => lane.queueMerge()).toThrow(/cannot move from blocked to merge_queued/);
    lane.markReady();
    lane.dispatch();
    expect(() => lane.markReady()).toThrow(/cannot move from running to ready/);
    expect(() => new LaneStateMachine("", {})).toThrow(/laneId/);
    expect(() => new LaneStateMachine("lane-a", { maxRetries: -1 })).toThrow(/maxRetries/);
  });

  it("retries a revision until the retry cap then escalates to awaiting_human", () => {
    expect(DEFAULT_RETRY_CAP).toBe(2);
    const lane = new LaneStateMachine("lane-a", { maxRetries: 1 });
    lane.markReady();
    lane.dispatch();
    const retried = lane.revise();
    expect(retried.state).toBe("ready");
    expect(retried.retries).toBe(1);
    lane.dispatch();
    const capped = lane.revise();
    expect(capped.state).toBe("awaiting_human");
    expect(capped.retries).toBe(1);
    expect(capped.escalation?.question).toMatch(/retry cap \(1\)/);
    expect(capped.escalation?.options).toHaveLength(3);
    expect(capped.escalation?.recommendation).toBeTruthy();
    expect(Object.isFrozen(capped.escalation)).toBe(true);
    expect(() => lane.revise()).toThrow(/cannot revise from awaiting_human/);
  });

  it("accepts a custom retry-cap escalation and a human answer resumes the lane", () => {
    const lane = new LaneStateMachine("lane-b", { maxRetries: 0 });
    lane.markReady();
    lane.dispatch();
    const capped = lane.revise({
      question: "Gate still rejects. Continue?",
      options: ["Retry", "Cancel"],
      recommendation: "Retry",
    });
    expect(capped.state).toBe("awaiting_human");
    expect(capped.escalation?.question).toBe("Gate still rejects. Continue?");
    const resumed = lane.answerEscalation("Retry with a narrower lease");
    expect(resumed.state).toBe("ready");
    expect(resumed.escalation?.answer).toBe("Retry with a narrower lease");
    expect(lane.dispatch().state).toBe("running");
    expect(() => lane.answerEscalation("again")).toThrow(/no escalation/);
  });

  it("escalates blocked work with a 2-3 option question and validates input", () => {
    const lane = new LaneStateMachine("lane-c");
    const escalated = lane.escalate({
      question: "Missing API key. How should the lane proceed?",
      options: ["Provide a test key", "Stop the lane"],
      recommendation: "Provide a test key",
    });
    expect(escalated.state).toBe("awaiting_human");
    const other = new LaneStateMachine("lane-d");
    expect(() => other.escalate({ question: "q", options: ["only"], recommendation: "r" })).toThrow(/at least 2/);
    expect(() => other.escalate({ question: "q", options: ["a", "b", "c", "d"], recommendation: "r" })).toThrow(/2 or 3/);
    expect(() => other.escalate({ question: "q", options: ["a", "b"], recommendation: "" })).toThrow(/recommendation/);
    expect(() => other.answerEscalation("x")).toThrow(/no escalation/);
    expect(other.state).toBe("blocked");
  });

  it("cancels non-terminal lanes and keeps merged lanes final", () => {
    const lane = new LaneStateMachine("lane-e");
    expect(lane.cancel().state).toBe("cancelled");
    expect(() => lane.cancel()).toThrow(/cannot cancel from cancelled/);
    const done = new LaneStateMachine("lane-f");
    done.markReady();
    done.dispatch();
    done.accept();
    done.queueMerge();
    done.recordMerge();
    expect(() => done.cancel()).toThrow(/cannot cancel from merged/);
  });
});
