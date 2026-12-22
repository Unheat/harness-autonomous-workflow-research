import { describe, expect, it } from "bun:test";
import {
  computeWaves,
  createTaskGraph,
  createTaskNode,
  decideSplit,
  DEFAULT_CONCURRENCY_BUDGET,
  leasesOverlap,
  pickWithinBudget,
  readyTaskIds,
  selectReadyTasks,
  SPLIT_RULE,
  validateTaskGraph,
} from "../packages/adaptive-workflow/src/task-graph.js";
import { parseProfile, ProfileRegistry } from "../packages/adaptive-workflow/src/profile-registry.js";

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
    expect(leasesOverlap("src/auth/../secret.ts", "src/secret.ts")).toBe(true);
  });

  it("validates the proposal boundary", () => {
    expect(() => decideSplit({ candidates: "nope", overheadJustified: true })).toThrow(/candidates/);
    expect(() => decideSplit({ candidates: [task("a")] })).toThrow(/overheadJustified/);
    expect(() => decideSplit({ candidates: [task("a", { owns: [] })], overheadJustified: true })).toThrow(/owns/);
  });
});

const graphOf = (tasks: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
  goalContractHash: "a".repeat(64),
  revision: 1,
  tasks,
  ...extra,
});

const profileRegistry = () => {
  const make = (name: string, kinds: string, workflow = name) =>
    parseProfile(
      `---\nname: ${name}\nkinds: [${kinds}]\nworkflow: ${workflow}\ngates: []\nhelpers: []\n---\n`,
      { file: `${name}.md`, stem: name },
    );
  return new ProfileRegistry([make("swe-workflow", "bug, feature, refactor"), make("direct", "docs, research")]);
};

describe("task graph validator", () => {
  it("accepts a valid graph and computes topological waves", () => {
    const chain = validateTaskGraph(
      graphOf([task("a"), task("b", { dependsOn: ["a"] }), task("c", { dependsOn: ["b"] })]),
    );
    expect(chain.waves).toEqual([["a"], ["b"], ["c"]]);
    expect(Object.isFrozen(chain.waves)).toBe(true);
    const diamond = validateTaskGraph(
      graphOf([
        task("d", { dependsOn: ["b", "c"] }),
        task("a"),
        task("b", { dependsOn: ["a"] }),
        task("c", { dependsOn: ["a"] }),
      ]),
    );
    expect(diamond.waves).toEqual([["a"], ["b", "c"], ["d"]]);
    expect(computeWaves(createTaskGraph(graphOf([task("a")])))).toEqual([["a"]]);
  });

  it("rejects cycles, self-dependencies and unknown dependencies", () => {
    expect(() => validateTaskGraph(graphOf([task("a", { dependsOn: ["b"] }), task("b", { dependsOn: ["a"] })]))).toThrow(/cycle/);
    expect(() => validateTaskGraph(graphOf([task("a", { dependsOn: ["a"] })]))).toThrow(/depends on itself/);
    expect(() =>
      validateTaskGraph(
        graphOf([task("a", { dependsOn: ["c"] }), task("b", { dependsOn: ["a"] }), task("c", { dependsOn: ["b"] })]),
      ),
    ).toThrow(/cycle among/);
    expect(() => validateTaskGraph(graphOf([task("a", { dependsOn: ["missing"] })]))).toThrow(/unknown task missing/);
  });

  it("rejects missing profile, lease or done condition", () => {
    expect(() => validateTaskGraph(graphOf([task("a", { profile: "" })]))).toThrow(/profile/);
    expect(() => validateTaskGraph(graphOf([task("a", { owns: [] })]))).toThrow(/owns/);
    expect(() => validateTaskGraph(graphOf([task("a", { doneCondition: " " })]))).toThrow(/doneCondition/);
  });

  it("rejects overlapping leases between a task and its dependency", () => {
    expect(() =>
      validateTaskGraph(
        graphOf([
          task("a", { owns: ["src/auth"] }),
          task("b", { dependsOn: ["a"], owns: ["src/auth/token.ts"] }),
        ]),
      ),
    ).toThrow(/leases overlap/);
    const independent = validateTaskGraph(
      graphOf([task("a", { owns: ["src/auth"] }), task("b", { owns: ["src/auth/token.ts"] })]),
    );
    expect(independent.graph.tasks).toHaveLength(2);
  });

  it("checks profile-kind coverage through the registry", () => {
    const profiles = profileRegistry();
    expect(validateTaskGraph(graphOf([task("a", { kind: "bug", profile: "swe-workflow" })]), { profiles }).graph.tasks).toHaveLength(1);
    expect(() =>
      validateTaskGraph(graphOf([task("a", { kind: "docs", profile: "swe-workflow" })]), { profiles }),
    ).toThrow(/does not serve kind "docs"; use "direct"/);
    expect(() =>
      validateTaskGraph(graphOf([task("a", { kind: "feature", profile: "unknown" })]), { profiles }),
    ).toThrow(/unknown profile "unknown"; kind feature is served by "swe-workflow"/);
    const partial = new ProfileRegistry([
      parseProfile("---\nname: swe-workflow\nkinds: [bug]\nworkflow: swe\ngates: []\nhelpers: []\n---\n", {
        file: "swe-workflow.md",
        stem: "swe-workflow",
      }),
    ]);
    expect(() =>
      validateTaskGraph(graphOf([task("a", { kind: "docs", profile: "swe-workflow" })]), { profiles: partial }),
    ).toThrow(/no profile serves this kind/);
  });

  it("computes ready tasks and schedules within the concurrency budget", () => {
    const graph = createTaskGraph(
      graphOf(
        [
          task("a", { owns: ["src/auth"] }),
          task("b", { owns: ["src/auth/token.ts"] }),
          task("c", { owns: ["src/c.ts"] }),
          task("d", { dependsOn: ["a"], owns: ["src/d.ts"] }),
        ],
        { concurrencyBudget: 2 },
      ),
    );
    expect(readyTaskIds(graph, [])).toEqual(["a", "b", "c"]);
    expect(readyTaskIds(graph, ["a"])).toEqual(["b", "c", "d"]);
    expect(selectReadyTasks(graph, []).map((node) => node.id)).toEqual(["a", "c"]);
    expect(pickWithinBudget(graph.tasks.slice(0, 3), 3).map((node) => node.id)).toEqual(["a", "c"]);
    expect(selectReadyTasks(graph, ["b", "c"]).map((node) => node.id)).toEqual(["a"]);
    expect(selectReadyTasks(graph, [], { exclude: ["a"] }).map((node) => node.id)).toEqual(["b", "c"]);
    expect(selectReadyTasks(createTaskGraph(graphOf([task("a"), task("b"), task("c")], { concurrencyBudget: 1 })), [])).toHaveLength(1);
    expect(() => pickWithinBudget([], 0)).toThrow(/concurrencyBudget/);
  });
});
