/**
 * Scope check: a worker diff must stay inside its `owns` lease and must not
 * touch `mustNotTouch` or repo-protected paths (contracts, profiles, bindings,
 * run artifacts, specs and policy).
 */

import { posix } from "node:path";
import { deepFreeze } from "./contracts.js";
import {
  requireArrayOfStrings,
  requireNonEmptyString,
  requireRecord,
  ValidationError,
} from "./errors.js";

export const PROTECTED_PATHS = [
  ".agents/skills/orchestrate",
  ".agents/skills/judge-plan",
  ".agents/skills/judge-pr",
  ".agents/skills/research",
  ".workflow/runs",
  "specs",
  "AGENTS.md",
] as const;

export type ScopeViolationRule = "protected" | "must-not-touch" | "outside-lease";

export interface ScopeViolation {
  readonly file: string;
  readonly rule: ScopeViolationRule;
  readonly matchedPath?: string;
}

export interface ScopeCheckResult {
  readonly ok: boolean;
  readonly violations: readonly ScopeViolation[];
}

export function normalizeRepoPath(path: string): string {
  const raw = requireNonEmptyString(path, "path").replace(/\\/g, "/");
  if (raw.startsWith("/")) {
    throw new ValidationError("INVALID_TYPE", `path must be repo-relative: ${path}`);
  }
  const normalized = posix.normalize(raw).replace(/\/+$/, "");
  if (normalized.length === 0) throw new ValidationError("EMPTY_VALUE", "path is empty after normalization");
  if (normalized === ".." || normalized.startsWith("../")) {
    throw new ValidationError("INVALID_TYPE", `path escapes the repository: ${path}`);
  }
  return normalized;
}

/** True when `path` equals `root` or sits inside it (directory prefix aware). */
export function pathWithin(path: string, root: string): boolean {
  const left = normalizeRepoPath(path);
  const right = normalizeRepoPath(root);
  if (right === ".") return true;
  return left === right || left.startsWith(`${right}/`);
}

export function checkScope(changedFiles: unknown, ruleInput: unknown): ScopeCheckResult {
  if (!Array.isArray(changedFiles)) {
    throw new ValidationError("INVALID_TYPE", "changedFiles must be an array");
  }
  const rawRule = requireRecord(ruleInput, "scopeRule");
  const owns = requireArrayOfStrings(rawRule.owns, "owns", { minItems: 1 });
  const mustNotTouch = requireArrayOfStrings(rawRule.mustNotTouch, "mustNotTouch");
  const protectedPaths =
    rawRule.protectedPaths === undefined
      ? [...PROTECTED_PATHS]
      : requireArrayOfStrings(rawRule.protectedPaths, "protectedPaths");

  const files = [
    ...new Set(
      changedFiles.map((value, index) =>
        normalizeRepoPath(requireNonEmptyString(value, `changedFiles[${index}]`)),
      ),
    ),
  ];
  const violations: ScopeViolation[] = [];
  for (const file of files) {
    const protectedHit = protectedPaths.find((path) => pathWithin(file, path));
    if (protectedHit !== undefined) {
      violations.push({ file, rule: "protected", matchedPath: normalizeRepoPath(protectedHit) });
      continue;
    }
    const forbiddenHit = mustNotTouch.find((path) => pathWithin(file, path));
    if (forbiddenHit !== undefined) {
      violations.push({ file, rule: "must-not-touch", matchedPath: normalizeRepoPath(forbiddenHit) });
      continue;
    }
    if (!owns.some((path) => pathWithin(file, path))) {
      violations.push({ file, rule: "outside-lease" });
    }
  }
  return deepFreeze({ ok: violations.length === 0, violations });
}
