/**
 * One owner for run artifact paths and safe path segments. Run artifacts live
 * in-repo under `.workflow/runs/<runId>/` (contract, events, reports, evidence).
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ValidationError } from "./errors.js";

export const RUNS_DIR = ".workflow/runs";
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function assertSafeSegment(value: string, field: string): string {
  if (!SAFE_SEGMENT.test(value)) {
    throw new ValidationError("INVALID_TYPE", `${field} must be a safe path segment; got "${value}"`);
  }
  return value;
}

export function runDirFor(root: string, runId: string): string {
  return join(root, RUNS_DIR, runId);
}

export function reportRelativePath(runId: string, laneId: string): string {
  return `${RUNS_DIR}/${runId}/reports/${laneId}.json`;
}

export function writeJson(filePath: string, value: unknown): void {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}
