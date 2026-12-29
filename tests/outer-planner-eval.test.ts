import { afterEach, describe, expect, it } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  findLeaks,
  loadPlannerBundle,
  verifyManifest,
  type PlannerCase,
  type PlannerIssue,
  type PlannerLabel,
} from "../eval/outer/shared/bundle.js";
import {
  approvePlannerDraft,
  parallelLeaseOverlaps,
  scorePlannerCase,
} from "../eval/outer/shared/score_planner.js";
import { loadProfileDirectory } from "../packages/adaptive-workflow/src/profile-registry.js";

const repoRoot = resolve(import.meta.dir, "..");
const bundleDir = join(repoRoot, "eval/outer/planner");
const profiles = loadProfileDirectory(join(repoRoot, ".agents/skills/orchestrate/profiles"), { relativeTo: repoRoot });
const approval = { approvedBy: "human:test", approvedAt: "2026-12-29T00:00:00Z" };

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), "outer-planner-"));
  temps.push(dir);
  cpSync(bundleDir, dir, { recursive: true });
  return dir;
}

const baseCommit = "a".repeat(40);
const mergeCommit = "b".repeat(40);

function makeCase(overrides: Partial<PlannerCase> = {}): PlannerCase {
  return {
    id: "case-1",
    split: "test",
    repo: "o/r",
    base_commit: baseCommit,
    cutoff: "2026-05-01T00:00:00Z",
    issue: {
      number: 7,
      title: "Bug in core",
      author: "someone",
      created_at: "2026-04-01T00:00:00Z",
      state_at_cutoff: "open",
      labels: ["bug"],
      body: "The core helper returns the wrong value.",
      comments: [],
    },
    ...overrides,
  };
}

function makeLabel(overrides: Partial<PlannerLabel> = {}): PlannerLabel {
  return {
    split: "test",
    kind: "observed-one-pr",
    gold_split: false,
    parallel_gold: false,
    disjoint_files: true,
    merged_separately: true,
    overlapping_files: [],
    issue_number: 7,
    prs: [
      {
        number: 10,
        title: "Fix core helper",
        url: "https://github.com/o/r/pull/10",
        created_at: "2026-04-20T00:00:00Z",
        merged_at: "2026-05-02T00:00:00Z",
        merge_commit: mergeCommit,
        base_ref: "main",
        files: ["src/core.py", "tests/test_core.py"],
      },
    ],
    base_commit: baseCommit,
    base_sha_differs_from_pr_base: false,
    evidence_url: "https://github.com/o/r/issues/7",
    label_source: "git-history",
    labeled_by: "test",
    labeled_at: "2026-12-29",
    ...overrides,
  };
}

function makeTask(id: string, owns: string[], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    kind: "bug",
    profile: "swe-workflow",
    title: `Task ${id}`,
    objective: `Do ${id}`,
    dependsOn: [],
    owns,
    mustNotTouch: ["specs/"],
    acceptanceCriteria: ["Behavior fixed"],
    verificationCommands: ["python3 -m pytest -q"],
    stopCondition: "Blocked or over budget",
    doneCondition: "Verification passes",
    baseCommit,
    ...overrides,
  };
}

function makeDraft(tasks: Record<string, unknown>[], overrides: { allowedPaths?: string[]; baseSha?: string } = {}): Record<string, unknown> {
  return {
    goalContract: {
      id: "case-1",
      goal: "Fix the issue",
      nonGoals: ["Unrelated changes"],
      acceptanceCriteria: ["Behavior fixed"],
      verificationCommands: ["python3 -m pytest -q"],
      allowedPaths: overrides.allowedPaths ?? ["src", "tests", "docs", "CHANGES.rst", "CHANGES.md"],
      stopConditions: ["Blocked or over budget"],
      budget: { maxUsd: 5, maxMinutes: 60 },
      baseSha: overrides.baseSha ?? baseCommit,
    },
    taskGraph: { revision: 1, concurrencyBudget: 2, tasks },
  };
}

function score(draft: unknown, label = makeLabel(), entry = makeCase()) {
  return scorePlannerCase({ case: entry, label, draft, profiles, approval });
}

describe("frozen planner bundle", () => {
  it("verifies the manifest, schema, provenance and leak checks", () => {
    const result = loadPlannerBundle(bundleDir);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    const bundle = result.bundle!;
    const testCases = bundle.cases.filter((entry) => entry.split === "test");
    const devCases = bundle.cases.filter((entry) => entry.split === "dev");
    expect(testCases).toHaveLength(10);
    expect(devCases).toHaveLength(4);
    const testLabels = testCases.map((entry) => bundle.labels[entry.id]!);
    expect(testLabels.filter((label) => label.kind === "observed-one-pr")).toHaveLength(5);
    expect(testLabels.filter((label) => label.kind === "split-proven")).toHaveLength(5);
    expect(testLabels.some((label) => label.parallel_gold)).toBe(true);
    for (const entry of bundle.cases) {
      const label = bundle.labels[entry.id]!;
      expect(label.label_source.length).toBeGreaterThan(0);
      expect(label.labeled_by.length).toBeGreaterThan(0);
      expect(label.labeled_at.length).toBeGreaterThan(0);
      expect(label.evidence_url).toContain(`/issues/${entry.issue.number}`);
      expect(label.base_commit).toBe(entry.base_commit);
      expect(label.prs.every((pr) => pr.merged_at.startsWith("2026-"))).toBe(true);
      if (label.kind === "observed-one-pr") expect(label.prs).toHaveLength(1);
      else expect(label.prs.length).toBeGreaterThanOrEqual(2);
      expect(findLeaks(entry.issue, label)).toEqual([]);
    }
  });

  it("rejects a changed case file or an unlisted file", () => {
    const tampered = tempCopy();
    const casesPath = join(tampered, "cases.json");
    writeFileSync(casesPath, readFileSync(casesPath, "utf8").replace("rewrite the parser", "rewrite the parser "));
    const changed = verifyManifest(tampered);
    expect(changed.ok).toBe(false);
    expect(changed.errors.join("\n")).toContain("cases.json sha256 mismatch");

    const extra = tempCopy();
    writeFileSync(join(extra, "extra.json"), "{}\n");
    const unlisted = verifyManifest(extra);
    expect(unlisted.ok).toBe(false);
    expect(unlisted.errors.join("\n")).toContain("unlisted file in bundle: extra.json");

    const missing = tempCopy();
    rmSync(join(missing, "labels.json"));
    const gone = loadPlannerBundle(missing);
    expect(gone.ok).toBe(false);
    expect(gone.errors.join("\n")).toContain("labels.json is listed in manifest.sha256 but missing");
  });

  it("flags PR links, numbers and titles in an issue snapshot", () => {
    const label = makeLabel({
      kind: "split-proven",
      gold_split: true,
      prs: [
        {
          number: 10,
          title: "Fix core helper",
          url: "https://github.com/o/r/pull/10",
          created_at: "2026-04-20T00:00:00Z",
          merged_at: "2026-05-02T00:00:00Z",
          merge_commit: mergeCommit,
          base_ref: "main",
          files: ["src/core.py"],
        },
        {
          number: 11,
          title: "Add regression coverage",
          url: "https://github.com/o/r/pull/11",
          created_at: "2026-04-21T00:00:00Z",
          merged_at: "2026-05-03T00:00:00Z",
          merge_commit: "c".repeat(40),
          base_ref: "main",
          files: ["tests/test_core.py"],
        },
      ],
    });
    const issue: PlannerIssue = {
      ...makeCase().issue,
      body: "See https://github.com/o/r/pull/10 and #11, fix core helper and add regression coverage",
    };
    const leaks = findLeaks(issue, label);
    expect(leaks.join("\n")).toContain("PR #10 link");
    expect(leaks.join("\n")).toContain("PR #11 number");
    expect(leaks.join("\n")).toContain("PR #10 title");
  });
});

describe("planner scorer", () => {
  it("scores a valid observed-one-pr plan against the real PR file set", () => {
    const result = score(makeDraft([makeTask("task-1", ["src/core.py", "tests/test_core.py"])]));
    expect(result.validatorPass).toBe(true);
    expect(result.baseShaMatches).toBe(true);
    expect(result.taskCount).toBe(1);
    expect(result.predictedSplit).toBe(false);
    expect(result.splitMatch).toBe(true);
    expect(result.overSplit).toBe(false);
    expect(result.overSplitParallel).toBe(false);
    expect(result.fileSetF1).toBeCloseTo(1, 6);
    expect(result.matchedPrGroups).toBe(1);
    expect(result.matchesRealPrGroups).toBe(false);
    expect(result.parallelLeaseOverlapPairs).toBe(0);
  });

  it("counts over-split and penalizes unmatched tasks in the F1 denominator", () => {
    const result = score(
      makeDraft([
        makeTask("task-1", ["src/core.py", "tests/test_core.py"]),
        makeTask("task-2", ["docs/extra.md"]),
      ]),
    );
    expect(result.validatorPass).toBe(true);
    expect(result.overSplit).toBe(true);
    expect(result.overSplitParallel).toBe(true);
    expect(result.splitMatch).toBe(false);
    expect(result.fileSetF1).toBeCloseTo(0.5, 6);
  });

  it("scores split-proven plans with a one-to-one task/PR assignment", () => {
    const label = makeLabel({
      kind: "split-proven",
      gold_split: true,
      parallel_gold: true,
      prs: [
        {
          number: 10,
          title: "Fix core helper",
          url: "https://github.com/o/r/pull/10",
          created_at: "2026-04-20T00:00:00Z",
          merged_at: "2026-05-02T00:00:00Z",
          merge_commit: mergeCommit,
          base_ref: "main",
          files: ["src/a.py", "tests/test_a.py"],
        },
        {
          number: 11,
          title: "Fix other helper",
          url: "https://github.com/o/r/pull/11",
          created_at: "2026-04-21T00:00:00Z",
          merged_at: "2026-05-03T00:00:00Z",
          merge_commit: "c".repeat(40),
          base_ref: "main",
          files: ["src/b.py", "tests/test_b.py"],
        },
      ],
    });
    const result = score(
      makeDraft([
        makeTask("task-1", ["src/a.py", "tests/test_a.py"]),
        makeTask("task-2", ["src/b.py", "tests/test_b.py"]),
      ]),
      label,
    );
    expect(result.validatorPass).toBe(true);
    expect(result.splitMatch).toBe(true);
    expect(result.matchesRealPrGroups).toBe(true);
    expect(result.matchedPrGroups).toBe(2);
    expect(result.fileSetF1).toBeCloseTo(1, 6);
    expect(result.parallelLeaseOverlapPairs).toBe(0);
    expect(result.assignment.map((row) => row.prNumber).sort()).toEqual([10, 11]);
  });

  it("keeps one-to-one assignment when tasks overlap or share directories", () => {
    const label = makeLabel({
      kind: "split-proven",
      gold_split: true,
      prs: [
        { ...makeLabel().prs[0]!, number: 10, files: ["src/a.py"] },
        { ...makeLabel().prs[0]!, number: 11, files: ["src/b.py"] },
      ],
    });
    const result = score(
      makeDraft([
        makeTask("task-1", ["src"]),
        makeTask("task-2", ["src"]),
      ]),
      label,
    );
    expect(result.validatorPass).toBe(true);
    expect(result.assignment).toHaveLength(2);
    expect(result.assignment.map((row) => row.prNumber).sort()).toEqual([10, 11]);
    expect(result.fileSetF1).toBeCloseTo(2 / 3, 6);
    expect(result.parallelLeaseOverlapPairs).toBeGreaterThan(0);
  });

  it("rejects dependency lease overlap, cycles, unknown profiles and leases outside allowed paths", () => {
    const dependencyOverlap = score(
      makeDraft([
        makeTask("task-1", ["src/core.py"]),
        makeTask("task-2", ["src/core.py"], { dependsOn: ["task-1"] }),
      ]),
    );
    expect(dependencyOverlap.validatorPass).toBe(false);
    expect(dependencyOverlap.validationErrors.join("\n")).toContain("leases overlap");
    expect(dependencyOverlap.splitMatch).toBe(false);

    const cycle = score(
      makeDraft([
        makeTask("task-1", ["src/a.py"], { dependsOn: ["task-2"] }),
        makeTask("task-2", ["src/b.py"], { dependsOn: ["task-1"] }),
      ]),
    );
    expect(cycle.validatorPass).toBe(false);
    expect(cycle.validationErrors.join("\n")).toContain("cycle");

    const profile = score(makeDraft([makeTask("task-1", ["src/core.py"], { profile: "nope" })]));
    expect(profile.validatorPass).toBe(false);
    expect(profile.validationErrors.join("\n")).toContain("unknown profile");

    const outside = score(makeDraft([makeTask("task-1", ["src/core.py", "tests/test_core.py"])], { allowedPaths: ["src"] }));
    expect(outside.validatorPass).toBe(false);
    expect(outside.validationErrors.join("\n")).toContain("outside goal contract allowedPaths");

    const missingDone = score(makeDraft([makeTask("task-1", ["src/core.py"], { doneCondition: "" })]));
    expect(missingDone.validatorPass).toBe(false);
  });

  it("pins a fresh approval and ignores planner-supplied approval fields", () => {
    const draft = makeDraft([makeTask("task-1", ["src/core.py"])]) as Record<string, unknown>;
    const contract = draft.goalContract as Record<string, unknown>;
    contract.approval = { approvedBy: "planner", approvedAt: "2026-01-01T00:00:00Z", contentHash: "f".repeat(64), version: 99 };
    contract.contentHash = "f".repeat(64);
    contract.version = 99;
    const approved = approvePlannerDraft(draft, { ...approval, profiles });
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.contract.approval.approvedBy).toBe("human:test");
    expect(approved.contract.version).toBe(1);
    expect(approved.graph.goalContractHash).toBe(approved.contract.contentHash);
    expect(approved.contract.contentHash).not.toBe("f".repeat(64));
  });

  it("reports a mismatched base sha without failing the validator", () => {
    const result = score(makeDraft([makeTask("task-1", ["src/core.py"])], { baseSha: "d".repeat(40) }));
    expect(result.validatorPass).toBe(true);
    expect(result.baseShaMatches).toBe(false);
  });

  it("reports parallel lease overlaps independently of the validator", () => {
    const approved = approvePlannerDraft(
      makeDraft([
        makeTask("task-1", ["src/click"]),
        makeTask("task-2", ["src/click/core.py"]),
      ]),
      { ...approval, profiles },
    );
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    const overlaps = parallelLeaseOverlaps(approved.graph);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]).toMatchObject({ taskA: "task-1", taskB: "task-2" });
  });

  it("shows overlapping split-proven gold cannot pass the validator and the overlap gate together", () => {
    const pr = makeLabel().prs[0]!;
    const label = makeLabel({
      kind: "split-proven",
      gold_split: true,
      parallel_gold: false,
      disjoint_files: false,
      overlapping_files: ["src/core.py"],
      prs: [
        { ...pr, number: 10, files: ["src/core.py", "tests/test_core.py"] },
        { ...pr, number: 11, files: ["src/core.py", "tests/test_core.py"] },
      ],
    });
    const dependent = score(
      makeDraft([
        makeTask("task-1", ["src/core.py", "tests/test_core.py"]),
        makeTask("task-2", ["src/core.py", "tests/test_core.py"], { dependsOn: ["task-1"] }),
      ]),
      label,
    );
    expect(dependent.validatorPass).toBe(false);
    expect(dependent.validationErrors.join("\n")).toContain("leases overlap");
    const independent = score(
      makeDraft([
        makeTask("task-1", ["src/core.py", "tests/test_core.py"]),
        makeTask("task-2", ["src/core.py", "tests/test_core.py"]),
      ]),
      label,
    );
    expect(independent.validatorPass).toBe(true);
    expect(independent.splitMatch).toBe(true);
    expect(independent.matchesRealPrGroups).toBe(true);
    expect(independent.parallelLeaseOverlapPairs).toBeGreaterThan(0);
  });
});
