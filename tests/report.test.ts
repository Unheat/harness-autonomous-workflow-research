import { describe, expect, it } from "bun:test";
import {
  createBrief,
  createRunReport,
  createWorkerReport,
  WORKER_REPORT_STATUSES,
} from "../packages/adaptive-workflow/src/report.js";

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
