import { describe, expect, it } from "bun:test";
import {
  createTaskGraph,
  createTaskNode,
  decideSplit,
  DEFAULT_CONCURRENCY_BUDGET,
  leasesOverlap,
  SPLIT_RULE,
} from "../packages/adaptive-workflow/src/task-graph.js";

const task = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  kind: "feature",
  profile: "swe-workflow",
  title: `Task ${id}`,
  objective: `Do ${id}`,
  dependsOn: [],
  owns: [`src/${id}.ts`],
  mustNotTouch: ["specs/"],
  acceptanceCriteria: [`${id} works`],
  verificationCommands: ["bun test"],
  stopCondition: "Budget spent",
  doneCondition: `${id} merged`,
  baseCommit: "2c5370c",
  ...overrides,
});

const graphInput = { goalContractHash: "a".repeat(64), revision: 0, tasks: [task("a")] };

describe("task graph contracts", () => {
  it("parses nodes and graphs with defaults and freezing", () => {
    const node = createTaskNode(task("a"));
    expect(node.id).toBe("a");
    expect(Object.isFrozen(node)).toBe(true);
    const graph = createTaskGraph(graphInput);
    expect(graph.concurrencyBudget).toBe(DEFAULT_CONCURRENCY_BUDGET);
    expect(graph.concurrencyBudget).toBe(2);
    expect(Object.isFrozen(graph.tasks)).toBe(true);
    expect(createTaskGraph({ ...graphInput, concurrencyBudget: 3 }).concurrencyBudget).toBe(3);
  });

  it("rejects malformed nodes, duplicate ids and empty graphs", () => {
    expect(() => createTaskNode(task("a", { kind: "chore" }))).toThrow(/kind/);
    expect(() => createTaskNode(task("a", { owns: [] }))).toThrow(/owns/);
    expect(() => createTaskNode(task("a", { profile: "" }))).toThrow(/profile/);
    expect(() => createTaskGraph({ ...graphInput, tasks: [] })).toThrow(/non-empty array/);
    expect(() => createTaskGraph({ ...graphInput, tasks: [task("a"), task("a")] })).toThrow(/duplicate task id/);
    expect(() => createTaskGraph({ ...graphInput, concurrencyBudget: 0 })).toThrow(/concurrencyBudget/);
  });
});

describe("split rule", () => {
  it("defaults to one lane", () => {
    expect(decideSplit({ candidates: [task("a")], overheadJustified: true }).split).toBe(false);
    expect(SPLIT_RULE).toMatch(/one lane/);
  });

  it("splits when two tasks are independent, disjoint and pay for overhead", () => {
    const decision = decideSplit({ candidates: [task("a"), task("b")], overheadJustified: true });
    expect(decision.split).toBe(true);
    expect(decision.reasons[0]).toMatch(/a and b/);
  });

  it("finds a ready parallel pair inside a larger graph", () => {
    const candidates = [task("a"), task("b", { dependsOn: ["a"] }), task("c")];
    const decision = decideSplit({ candidates, overheadJustified: true });
    expect(decision.split).toBe(true);
    expect(decision.reasons[0]).toMatch(/a and c/);
  });

  it("does not split tasks linked by a transitive dependency", () => {
    const candidates = [task("a"), task("b", { dependsOn: ["a"] }), task("c", { dependsOn: ["b"] })];
    expect(decideSplit({ candidates, overheadJustified: true }).split).toBe(false);
  });

  it("does not split overlapping leases, unpaid overhead or a tight budget", () => {
    const overlapping = [task("a", { owns: ["src/auth"] }), task("b", { owns: ["src/auth/token.ts"] })];
    expect(decideSplit({ candidates: overlapping, overheadJustified: true }).split).toBe(false);
    const unpaid = decideSplit({ candidates: [task("a"), task("b")], overheadJustified: false });
    expect(unpaid.split).toBe(false);
    expect(unpaid.reasons[0]).toMatch(/overhead/);
    const tight = decideSplit({ candidates: [task("a"), task("b")], concurrencyBudget: 1, overheadJustified: true });
    expect(tight.split).toBe(false);
    expect(tight.reasons[0]).toMatch(/below 2/);
  });

  it("detects lease overlap including directory prefixes", () => {
    expect(leasesOverlap("src/a.ts", "src/b.ts")).toBe(false);
    expect(leasesOverlap("src/auth", "src/auth/token.ts")).toBe(true);
    expect(leasesOverlap("./src/a.ts", "src/a.ts/")).toBe(true);
  });

  it("validates the proposal boundary", () => {
    expect(() => decideSplit({ candidates: "nope", overheadJustified: true })).toThrow(/candidates/);
    expect(() => decideSplit({ candidates: [task("a")] })).toThrow(/overheadJustified/);
    expect(() => decideSplit({ candidates: [task("a", { owns: [] })], overheadJustified: true })).toThrow(/owns/);
  });
});
