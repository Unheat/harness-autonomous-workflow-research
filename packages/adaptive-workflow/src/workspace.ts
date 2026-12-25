/**
 * Per-lane git worktree and branch. One lane gets one fresh worktree, one
 * branch and one worker session. The main checkout stays with the chief, and
 * the worktree is kept after the run for human review and merge.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { requireNonEmptyString, requireRecord, ValidationError } from "./errors.js";
import { assertSafeSegment } from "./run-paths.js";

export const WORKTREES_DIR = ".workflow/worktrees";
const COMMIT_PATTERN = /^[0-9a-fA-F]{7,40}$/;

export interface LaneWorkspaceInput {
  readonly root: string;
  readonly runId: string;
  readonly laneId: string;
  readonly baseCommit: string;
}

export interface LaneWorkspace {
  readonly path: string;
  readonly branch: string;
}

export type WorkspacePreparer = (input: LaneWorkspaceInput) => LaneWorkspace;

function runGit(root: string, args: readonly string[]): string {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (result.error) throw new ValidationError("INVALID_STATE", `git failed: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = (result.stderr ?? "").trim() || (result.stdout ?? "").trim();
    throw new ValidationError("INVALID_STATE", `git ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
  }
  return (result.stdout ?? "").trim();
}

export function laneBranchName(runId: string, laneId: string): string {
  return `workflow/${assertSafeSegment(runId, "runId")}/${assertSafeSegment(laneId, "laneId")}`;
}

export function laneWorktreePath(root: string, runId: string, laneId: string): string {
  return join(resolve(root), WORKTREES_DIR, assertSafeSegment(runId, "runId"), assertSafeSegment(laneId, "laneId"));
}

/** Create one git worktree and a new branch for the lane from the task base commit. */
export function prepareGitWorktree(input: LaneWorkspaceInput): LaneWorkspace {
  const raw = requireRecord(input, "workspaceInput");
  const root = resolve(requireNonEmptyString(raw.root, "root"));
  const runId = assertSafeSegment(requireNonEmptyString(raw.runId, "runId"), "runId");
  const laneId = assertSafeSegment(requireNonEmptyString(raw.laneId, "laneId"), "laneId");
  const baseCommit = requireNonEmptyString(raw.baseCommit, "baseCommit");
  if (!COMMIT_PATTERN.test(baseCommit)) {
    throw new ValidationError("INVALID_TYPE", `baseCommit must be a 7-40 character hex commit; got "${baseCommit}"`);
  }
  if (!existsSync(root)) {
    throw new ValidationError("INVALID_STATE", `root does not exist: ${root}`);
  }
  let rootReal: string;
  try {
    rootReal = realpathSync(root);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ValidationError("INVALID_STATE", `cannot resolve root ${root}: ${message}`);
  }
  const top = realpathSync(runGit(root, ["rev-parse", "--show-toplevel"]));
  if (top !== rootReal) {
    throw new ValidationError("INVALID_STATE", `root must be the top level of a git repository; got ${root}`);
  }
  runGit(root, ["rev-parse", "--verify", `${baseCommit}^{commit}`]);
  const branch = laneBranchName(runId, laneId);
  const path = laneWorktreePath(root, runId, laneId);
  if (existsSync(path)) {
    throw new ValidationError("INVALID_STATE", `lane worktree already exists: ${path}`);
  }
  mkdirSync(dirname(path), { recursive: true });
  runGit(root, ["worktree", "add", "-b", branch, path, baseCommit]);
  return Object.freeze({ path, branch });
}
