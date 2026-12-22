/**
 * Orchestrate plan file and goal-contract checks. A plan runs only when it
 * carries an intact, human-approved goal contract and every task lease stays
 * inside the contract's allowed paths.
 */

import { readFileSync } from "node:fs";
import { ValidationError, isRecord, requireRecord } from "./errors.js";
import { isGoalContractIntact, type GoalContract } from "./goal-contract.js";
import { pathWithin } from "./scope.js";
import type { TaskNode } from "./task-graph.js";

export interface OrchestratePlan {
  readonly goalContract: unknown;
  readonly taskGraph: unknown;
}

export function parseOrchestratePlan(input: unknown): OrchestratePlan {
  const raw = requireRecord(input, "plan");
  if (!("goalContract" in raw)) throw new ValidationError("EMPTY_VALUE", "plan.goalContract is required");
  if (!("taskGraph" in raw)) throw new ValidationError("EMPTY_VALUE", "plan.taskGraph is required");
  return { goalContract: raw.goalContract, taskGraph: raw.taskGraph };
}

export function loadOrchestratePlan(filePath: string): OrchestratePlan {
  let text: string;
  try {
    text = readFileSync(filePath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ValidationError("INVALID_STATE", `cannot read plan file ${filePath}: ${message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ValidationError("INVALID_TYPE", `plan file ${filePath} is not valid JSON`);
  }
  return parseOrchestratePlan(parsed);
}

export function assertApprovedGoalContract(value: unknown): GoalContract {
  if (!isRecord(value)) {
    throw new ValidationError("INVALID_TYPE", "plan.goalContract must be an object");
  }
  if (value.approval === undefined) {
    throw new ValidationError("POLICY_DENIED", "goal contract is a draft; human approval is required before any dispatch");
  }
  const contract = value as unknown as GoalContract;
  if (!isGoalContractIntact(contract)) {
    throw new ValidationError("POLICY_DENIED", "goal contract failed its pin or integrity check");
  }
  const approval = contract.approval;
  if (
    typeof approval?.approvedBy !== "string" ||
    approval.approvedBy.trim().length === 0 ||
    typeof approval.approvedAt !== "string" ||
    approval.approvedAt.trim().length === 0
  ) {
    throw new ValidationError("POLICY_DENIED", "goal contract needs a recorded human approval (approvedBy, approvedAt)");
  }
  return contract;
}

export function assertTaskLeasesAllowed(contract: GoalContract, tasks: readonly TaskNode[]): void {
  for (const task of tasks) {
    for (const lease of task.owns) {
      const allowed = contract.allowedPaths.some((root) => pathWithin(lease, root));
      if (!allowed) {
        throw new ValidationError(
          "POLICY_DENIED",
          `task ${task.id} lease "${lease}" is outside goal contract allowedPaths`,
        );
      }
    }
  }
}
