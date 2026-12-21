import { describe, expect, it } from "bun:test";
import {
  approveGoalContract,
  assertGoalContractUnchanged,
  createGoalContractDraft,
  isGoalContractIntact,
  type GoalContract,
} from "../packages/adaptive-workflow/src/goal-contract.js";
import { ValidationError } from "../packages/adaptive-workflow/src/errors.js";

const draft = {
  id: "goal-1",
  goal: "Ship the outer loop contract",
  nonGoals: ["No UI"],
  acceptanceCriteria: ["Contracts parse"],
  verificationCommands: ["bun test tests/goal-contract.test.ts"],
  allowedPaths: ["packages/adaptive-workflow/src"],
  stopConditions: ["Budget spent"],
  budget: { maxUsd: 5, maxMinutes: 30 },
  baseSha: "2c5370c",
};

const approval = (previous?: GoalContract) => ({
  approvedBy: "human:andi",
  approvedAt: "2026-12-21T00:00:00Z",
  previous,
});

describe("goal contract", () => {
  it("creates a frozen, validated draft", () => {
    const created = createGoalContractDraft(draft);
    expect(created).toEqual(draft);
    expect(Object.isFrozen(created)).toBe(true);
    expect(Object.isFrozen(created.budget)).toBe(true);
  });

  it("pins the draft by content hash on human approval", () => {
    const pinned = approveGoalContract(draft, approval());
    expect(pinned.version).toBe(1);
    expect(pinned.contentHash).toHaveLength(64);
    expect(pinned.approval).toEqual({
      approvedBy: "human:andi",
      approvedAt: "2026-12-21T00:00:00Z",
      contentHash: pinned.contentHash,
      version: 1,
    });
    expect(isGoalContractIntact(pinned)).toBe(true);
    expect(approveGoalContract(draft, approval()).contentHash).toBe(pinned.contentHash);
  });

  it("rejects unapproved edits and approves a new version", () => {
    const pinned = approveGoalContract(draft, approval());
    expect(() => assertGoalContractUnchanged(pinned, draft)).not.toThrow();
    const edited = { ...draft, goal: "Different goal" };
    expect(() => assertGoalContractUnchanged(pinned, edited)).toThrow(ValidationError);
    expect(() => assertGoalContractUnchanged(pinned, edited)).toThrow(/human must approve a new version/);
    const next = approveGoalContract(edited, approval(pinned));
    expect(next.version).toBe(2);
    expect(next.contentHash).not.toBe(pinned.contentHash);
    expect(isGoalContractIntact(next)).toBe(true);
    expect(() => assertGoalContractUnchanged(next, draft)).toThrow(/human must approve/);
  });

  it("rejects re-approval without a change and detects tampering", () => {
    const pinned = approveGoalContract(draft, approval());
    expect(() => approveGoalContract(draft, approval(pinned))).toThrow(/unchanged/);
    const editedGoal = { ...pinned, goal: "rewritten after approval" } as GoalContract;
    expect(isGoalContractIntact(editedGoal)).toBe(false);
    expect(() => assertGoalContractUnchanged(editedGoal, draft)).toThrow(/integrity check/);
    const forgedApproval = {
      ...pinned,
      approval: { ...pinned.approval, contentHash: "0".repeat(64) },
    } as GoalContract;
    expect(isGoalContractIntact(forgedApproval)).toBe(false);
    const bumpedVersion = { ...pinned, version: 2 } as GoalContract;
    expect(isGoalContractIntact(bumpedVersion)).toBe(false);
    expect(isGoalContractIntact({} as GoalContract)).toBe(false);
  });

  it("validates boundaries", () => {
    expect(() => createGoalContractDraft({ ...draft, goal: " " })).toThrow(/goal/);
    expect(() => createGoalContractDraft({ ...draft, budget: { maxUsd: 0, maxMinutes: 30 } })).toThrow(/budget.maxUsd/);
    expect(() => createGoalContractDraft({ ...draft, acceptanceCriteria: [] })).toThrow(/acceptanceCriteria/);
    expect(() => approveGoalContract(draft, { approvedBy: "", approvedAt: "now" })).toThrow(/approvedBy/);
  });
});
