import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  composeHelperDispatch,
  evaluateHelperGates,
  helperErrorResult,
  helperExchangePaths,
  isHelperResult,
  isJudgeHelper,
  parseHelperBriefResult,
  parseHelperRequest,
  parseHelperResultText,
  worktreeSnapshot,
} from "../packages/adaptive-workflow/src/helpers.js";
import { createBrief } from "../packages/adaptive-workflow/src/report.js";

const brief = createBrief({
  runId: "run-1",
  laneId: "lane-a",
  taskId: "a",
  objective: "Add greeting helper",
  owns: ["src/greeting.ts"],
  mustNotTouch: ["specs/"],
  baseCommit: "1".repeat(40),
  acceptanceCriteria: ["Greeting works"],
  verificationCommands: ["bun test tests/greeting.test.ts"],
  stopConditions: ["Budget spent"],
  outputFormat: "worker report JSON",
  profile: {
    name: "swe-workflow",
    file: ".agents/skills/orchestrate/profiles/swe-workflow.md",
    hash: "a".repeat(64),
  },
});

describe("helper session exchange", () => {
  it("lays out request, result and dispatch dirs under the run lane", () => {
    const paths = helperExchangePaths("/repo/.workflow/runs/run-1", "lane-a");
    expect(paths.rootDir).toBe("/repo/.workflow/runs/run-1/helpers/lane-a");
    expect(paths.requestsDir).toBe("/repo/.workflow/runs/run-1/helpers/lane-a/requests");
    expect(paths.resultsDir).toBe("/repo/.workflow/runs/run-1/helpers/lane-a/results");
    expect(paths.dispatchesDir).toBe("/repo/.workflow/runs/run-1/helpers/lane-a/dispatches");
    expect(paths.verdictsDir).toBe("/repo/.workflow/runs/run-1/helpers/lane-a/verdicts");
  });

  it("parses valid helper requests and rejects bad names, missing prompts and non-objects", () => {
    expect(parseHelperRequest({ helper: "judge-plan", prompt: "Review .workflow/plan.md" })).toEqual({
      helper: "judge-plan",
      prompt: "Review .workflow/plan.md",
    });
    expect(() => parseHelperRequest({ helper: "Judge_Plan", prompt: "x" })).toThrow(/kebab-case/);
    expect(() => parseHelperRequest({ helper: "../judge", prompt: "x" })).toThrow(/kebab-case/);
    expect(() => parseHelperRequest({ helper: "judge-plan", prompt: "  " })).toThrow(/non-empty/);
    expect(() => parseHelperRequest({ helper: "judge-plan", prompt: 3 })).toThrow(/must be a non-empty string/);
    expect(() => parseHelperRequest({ helper: 1, prompt: "x" })).toThrow(/must be a non-empty string/);
    expect(() => parseHelperRequest("judge-plan")).toThrow(/must be an object/);
  });

  it("composes a read-only helper dispatch with the skill, result path, brief and worker prompt", () => {
    const message = composeHelperDispatch({
      helper: "judge-plan",
      skillPath: "/wt/.agents/skills/judge-plan/SKILL.md",
      resultPath: "/repo/.workflow/runs/run-1/helpers/lane-a/results/1-judge-plan.json",
      prompt: "Review the plan at .workflow/plan.md",
      brief,
    });
    expect(message).toContain("You are a read-only helper: judge-plan.");
    expect(message).toContain("Read and follow this helper skill first: /wt/.agents/skills/judge-plan/SKILL.md");
    expect(message).toContain("Write the final JSON verdict (no Markdown fences) to: /repo/.workflow/runs/run-1/helpers/lane-a/results/1-judge-plan.json");
    expect(message).toContain("Do not modify any repository file or the worktree.");
    expect(message).toContain('"taskId": "a"');
    expect(message).toContain("Review the plan at .workflow/plan.md");
  });

  it("extracts helper verdict JSON from bare, fenced and prose-wrapped text", () => {
    const verdict = {
      item: "lane-a",
      checks: [{ name: "grounded-cause", grade: "pass", evidence: "plan.md:3" }],
      verdict: "accept",
      feedback: "",
    };
    expect(parseHelperResultText(JSON.stringify(verdict))).toEqual(verdict);
    expect(parseHelperResultText(`\`\`\`json\n${JSON.stringify(verdict)}\n\`\`\``)).toEqual(verdict);
    expect(parseHelperResultText(`Here is my review:\n${JSON.stringify(verdict)}`)).toEqual(verdict);
    expect(parseHelperResultText("{partial")).toBeUndefined();
    expect(parseHelperResultText("no json here")).toBeUndefined();
    expect(parseHelperResultText("[1,2,3]")).toBeUndefined();
    expect(parseHelperResultText("")).toBeUndefined();
  });

  it("accepts only verdict or explicit error results", () => {
    expect(isHelperResult({ verdict: "accept" })).toBe(true);
    expect(isHelperResult({ verdict: "reject" })).toBe(true);
    expect(isHelperResult(helperErrorResult("helper skill not installed"))).toBe(true);
    expect(isHelperResult({ verdict: "error" })).toBe(false);
    expect(isHelperResult({ error: "  " })).toBe(false);
    expect(isHelperResult({})).toBe(false);
    expect(isHelperResult({ verdict: "maybe" })).toBe(false);
  });

  it("treats judge-* helpers as gate helpers and others as free-form brief helpers", () => {
    expect(isJudgeHelper("judge-plan")).toBe(true);
    expect(isJudgeHelper("judge-pr")).toBe(true);
    expect(isJudgeHelper("research")).toBe(false);
    expect(isJudgeHelper("explore-code")).toBe(false);
  });

  it("composes a loose brief contract for research instead of a verdict", () => {
    const message = composeHelperDispatch({
      helper: "research",
      skillPath: "/repo/.agents/skills/research/SKILL.md",
      resultPath: "/repo/.workflow/runs/run-1/helpers/lane-a/results/1-research.json",
      prompt: "Which API is current for Next.js 15 caching?",
      brief,
    });
    expect(message).toContain("You are a read-only helper: research.");
    expect(message).toContain("Read and follow this helper skill first: /repo/.agents/skills/research/SKILL.md");
    expect(message).toContain("Write your brief to: /repo/.workflow/runs/run-1/helpers/lane-a/results/1-research.json");
    expect(message).toContain("No verdict or fixed schema is required.");
    expect(message).not.toContain('"verdict" field');
    expect(message).toContain("Do not modify any repository file or the worktree.");
    expect(message).toContain("Which API is current for Next.js 15 caching?");
  });

  it("accepts any non-empty research brief and only explicit JSON errors as errors", () => {
    expect(parseHelperBriefResult("# Findings\n\nUse `cacheTag`.\n\nSource: https://nextjs.org/docs", "research")).toEqual({
      helper: "research",
      brief: "# Findings\n\nUse `cacheTag`.\n\nSource: https://nextjs.org/docs",
    });
    expect(parseHelperBriefResult('{"brief":"use cacheTag","sources":["https://nextjs.org/docs"]}', "research")).toEqual({
      helper: "research",
      brief: '{"brief":"use cacheTag","sources":["https://nextjs.org/docs"]}',
    });
    expect(parseHelperBriefResult('{"error":"search tool unavailable"}', "research")).toEqual({
      error: "search tool unavailable",
    });
    expect(parseHelperBriefResult("   \n", "research")).toBeUndefined();
    expect(parseHelperBriefResult("", "research")).toBeUndefined();
  });

  it("returns no worktree snapshot outside a git repository", () => {
    expect(worktreeSnapshot(join("/tmp", "definitely-not-a-worktree-xyz"))).toBeUndefined();
  });
});

describe("helper gate evaluation", () => {
  const temps: string[] = [];
  afterEach(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function tempRun(): { root: string; runDir: string; requestsDir: string; resultsDir: string } {
    const root = mkdtempSync(join(tmpdir(), "aw-helper-gates-"));
    temps.push(root);
    const runDir = join(root, ".workflow/runs/run-1");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    mkdirSync(requestsDir, { recursive: true });
    mkdirSync(resultsDir, { recursive: true });
    return { root, runDir, requestsDir, resultsDir };
  }

  function addExchange(
    dirs: { requestsDir: string; resultsDir: string },
    name: string,
    helper: string,
    result?: Record<string, unknown>,
  ): void {
    writeFileSync(join(dirs.requestsDir, `${name}.json`), JSON.stringify({ helper, prompt: "review" }));
    if (result !== undefined) writeFileSync(join(dirs.resultsDir, `${name}.json`), JSON.stringify(result));
  }

  it("accepts only when every gate helper has an accept verdict", () => {
    const dirs = tempRun();
    addExchange(dirs, "1-judge-plan", "judge-plan", { verdict: "accept", checks: [], feedback: "" });
    addExchange(dirs, "2-judge-pr", "judge-pr", { verdict: "accept", checks: [], feedback: "" });
    const evaluation = evaluateHelperGates({
      runDir: dirs.runDir,
      laneId: "lane-a",
      gates: ["plan", "pr"],
      helpers: ["judge-plan", "judge-pr"],
    });
    expect(evaluation.accepted).toBe(true);
    expect(evaluation.verdicts.map((item) => item.verdict)).toEqual(["accept", "accept"]);
    expect(evaluation.verdicts[0]?.requestFile).toBe("1-judge-plan.json");
    expect(evaluation.verdicts[0]?.resultFile).toBe("results/1-judge-plan.json");
    expect(evaluation.verdicts[0]?.verdictSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(evaluation.verdicts[0]!.verdictJson!)).toMatchObject({ verdict: "accept" });
  });

  it("reports missing, rejected and errored verdicts with reasons", () => {
    const missing = tempRun();
    const noRequest = evaluateHelperGates({
      runDir: missing.runDir,
      laneId: "lane-a",
      gates: ["plan"],
      helpers: ["judge-plan"],
    });
    expect(noRequest.accepted).toBe(false);
    expect(noRequest.verdicts[0]).toMatchObject({ verdict: "missing", summary: "no judge-plan request found" });

    const notListed = evaluateHelperGates({
      runDir: missing.runDir,
      laneId: "lane-a",
      gates: ["plan"],
      helpers: [],
    });
    expect(notListed.verdicts[0]).toMatchObject({
      verdict: "missing",
      summary: "profile does not list helper judge-plan",
    });

    const noResult = tempRun();
    addExchange(noResult, "1-judge-plan", "judge-plan");
    const missingResult = evaluateHelperGates({
      runDir: noResult.runDir,
      laneId: "lane-a",
      gates: ["plan"],
      helpers: ["judge-plan"],
    });
    expect(missingResult.verdicts[0]).toMatchObject({
      verdict: "missing",
      summary: "no judge-plan verdict for request 1-judge-plan.json",
    });

    const rejected = tempRun();
    addExchange(rejected, "1-judge-plan", "judge-plan", {
      verdict: "reject",
      checks: [],
      feedback: "grounded cause is wrong",
    });
    const rejectEval = evaluateHelperGates({
      runDir: rejected.runDir,
      laneId: "lane-a",
      gates: ["plan"],
      helpers: ["judge-plan"],
    });
    expect(rejectEval.verdicts[0]).toMatchObject({
      verdict: "reject",
      summary: "grounded cause is wrong",
    });

    const errored = tempRun();
    addExchange(errored, "1-judge-plan", "judge-plan", { error: "helper timed out" });
    const errorEval = evaluateHelperGates({
      runDir: errored.runDir,
      laneId: "lane-a",
      gates: ["plan"],
      helpers: ["judge-plan"],
    });
    expect(errorEval.verdicts[0]).toMatchObject({ verdict: "error", summary: "helper timed out" });
    expect(errorEval.verdicts[0]?.verdictJson).toBeUndefined();

    const invalid = tempRun();
    addExchange(invalid, "1-judge-plan", "judge-plan", { verdict: "maybe" });
    const invalidEval = evaluateHelperGates({
      runDir: invalid.runDir,
      laneId: "lane-a",
      gates: ["plan"],
      helpers: ["judge-plan"],
    });
    expect(invalidEval.verdicts[0]).toMatchObject({ verdict: "error", summary: "verdict file is not valid helper JSON" });
  });

  it("uses the latest request for each gate helper", () => {
    const dirs = tempRun();
    addExchange(dirs, "1-judge-plan", "judge-plan", { verdict: "reject", checks: [], feedback: "first try" });
    addExchange(dirs, "2-judge-plan", "judge-plan", { verdict: "accept", checks: [], feedback: "" });
    const evaluation = evaluateHelperGates({
      runDir: dirs.runDir,
      laneId: "lane-a",
      gates: ["plan"],
      helpers: ["judge-plan"],
    });
    expect(evaluation.accepted).toBe(true);
    expect(evaluation.verdicts[0]?.requestFile).toBe("2-judge-plan.json");
    expect(evaluation.verdicts[0]?.verdict).toBe("accept");
  });

  it("ignores non-gate helpers such as research when evaluating gates", () => {
    const dirs = tempRun();
    addExchange(dirs, "1-research", "research", { helper: "research", brief: "Use cacheTag." });
    addExchange(dirs, "2-judge-plan", "judge-plan", { verdict: "accept", checks: [], feedback: "" });
    const evaluation = evaluateHelperGates({
      runDir: dirs.runDir,
      laneId: "lane-a",
      gates: ["plan"],
      helpers: ["judge-plan", "research"],
    });
    expect(evaluation.accepted).toBe(true);
    expect(evaluation.verdicts.map((item) => item.helper)).toEqual(["judge-plan"]);
    expect(evaluation.verdicts[0]?.verdict).toBe("accept");
  });
});
