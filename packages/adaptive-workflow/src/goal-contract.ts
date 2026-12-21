/**
 * Goal contract: the pinned, human-approved definition of what a run must achieve.
 * A draft is not executable. Approval pins the draft by content hash; later edits
 * cannot change a pinned contract and need a new, explicitly approved version.
 */

import { deepFreeze } from "./contracts.js";
import {
  requireArrayOfStrings,
  requireNonEmptyString,
  requireRecord,
  ValidationError,
} from "./errors.js";
import { stableHash } from "./hash.js";

export interface RunBudget {
  readonly maxUsd: number;
  readonly maxMinutes: number;
}

export interface GoalContractDraft {
  readonly id: string;
  readonly goal: string;
  readonly nonGoals: readonly string[];
  readonly acceptanceCriteria: readonly string[];
  readonly verificationCommands: readonly string[];
  readonly allowedPaths: readonly string[];
  readonly stopConditions: readonly string[];
  readonly budget: RunBudget;
  readonly baseSha: string;
}

export interface ApprovalRecord {
  readonly approvedBy: string;
  readonly approvedAt: string;
  readonly contentHash: string;
  readonly version: number;
}

export interface GoalContract extends GoalContractDraft {
  readonly version: number;
  readonly contentHash: string;
  readonly approval: ApprovalRecord;
}

function requirePositiveNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new ValidationError("INVALID_TYPE", `${field} must be a positive number`);
  }
  return value;
}

function parseDraft(input: unknown): GoalContractDraft {
  const raw = requireRecord(input, "goalContract");
  const budgetRaw = requireRecord(raw.budget, "budget");
  return {
    id: requireNonEmptyString(raw.id, "id"),
    goal: requireNonEmptyString(raw.goal, "goal"),
    nonGoals: requireArrayOfStrings(raw.nonGoals, "nonGoals"),
    acceptanceCriteria: requireArrayOfStrings(raw.acceptanceCriteria, "acceptanceCriteria", { minItems: 1 }),
    verificationCommands: requireArrayOfStrings(raw.verificationCommands, "verificationCommands", { minItems: 1 }),
    allowedPaths: requireArrayOfStrings(raw.allowedPaths, "allowedPaths", { minItems: 1 }),
    stopConditions: requireArrayOfStrings(raw.stopConditions, "stopConditions", { minItems: 1 }),
    budget: {
      maxUsd: requirePositiveNumber(budgetRaw.maxUsd, "budget.maxUsd"),
      maxMinutes: requirePositiveNumber(budgetRaw.maxMinutes, "budget.maxMinutes"),
    },
    baseSha: requireNonEmptyString(raw.baseSha, "baseSha"),
  };
}

export function createGoalContractDraft(input: unknown): GoalContractDraft {
  return deepFreeze(parseDraft(input));
}

/** Pin a draft to a human approval. Pass `previous` to record a new approved version. */
export function approveGoalContract(
  draft: unknown,
  approval: { approvedBy: string; approvedAt: string; previous?: GoalContract },
): GoalContract {
  const record = requireRecord(approval, "approval");
  const approvedBy = requireNonEmptyString(record.approvedBy, "approval.approvedBy");
  const approvedAt = requireNonEmptyString(record.approvedAt, "approval.approvedAt");
  const parsed = parseDraft(draft);
  const contentHash = stableHash(parsed);
  let version = 1;
  if (record.previous !== undefined) {
    const previous = record.previous as GoalContract;
    if (!isGoalContractIntact(previous)) {
      throw new ValidationError("INVALID_STATE", "previous goal contract failed its integrity check");
    }
    if (previous.contentHash === contentHash) {
      throw new ValidationError("INVALID_STATE", "goal contract is unchanged; no new approval is needed");
    }
    version = previous.version + 1;
  }
  return deepFreeze({
    ...parsed,
    version,
    contentHash,
    approval: { approvedBy, approvedAt, contentHash, version },
  });
}

/** Recompute the pinned hash; false means a field, version or approval link changed after pinning. */
export function isGoalContractIntact(contract: GoalContract): boolean {
  try {
    const parsed = parseDraft(contract);
    if (!Number.isInteger(contract.version) || contract.version < 1) return false;
    if (stableHash(parsed) !== contract.contentHash) return false;
    return (
      contract.approval?.contentHash === contract.contentHash &&
      contract.approval?.version === contract.version
    );
  } catch (error) {
    if (error instanceof ValidationError) return false;
    throw error;
  }
}

/** Reject an unapproved edit to a pinned contract (US1.3). */
export function assertGoalContractUnchanged(contract: GoalContract, revisedDraft: unknown): void {
  if (!isGoalContractIntact(contract)) {
    throw new ValidationError("INVALID_STATE", "pinned goal contract failed its integrity check");
  }
  const revisedHash = stableHash(parseDraft(revisedDraft));
  if (revisedHash !== contract.contentHash) {
    throw new ValidationError("POLICY_DENIED", "goal contract changed; a human must approve a new version");
  }
}
