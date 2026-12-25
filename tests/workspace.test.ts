import { afterEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  laneBranchName,
  laneWorktreePath,
  prepareGitWorktree,
} from "../packages/adaptive-workflow/src/workspace.js";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  temps.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return (result.stdout ?? "").trim();
}

function createRepo(): { root: string; base: string; head: string } {
  const root = tempDir("aw-workspace-");
  git(root, ["init", "-q"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["config", "user.name", "Test"]);
  writeFileSync(join(root, ".gitignore"), ".workflow/\n");
  writeFileSync(join(root, "base.txt"), "base\n");
  git(root, ["add", "."]);
  git(root, ["commit", "-qm", "base"]);
  const base = git(root, ["rev-parse", "HEAD"]);
  writeFileSync(join(root, "main.txt"), "main\n");
  git(root, ["add", "."]);
  git(root, ["commit", "-qm", "main"]);
  return { root, base, head: git(root, ["rev-parse", "HEAD"]) };
}

describe("lane worktree names", () => {
  it("builds safe branch and path names", () => {
    expect(laneBranchName("run-1", "lane-a")).toBe("workflow/run-1/lane-a");
    expect(laneWorktreePath("/repo", "run-1", "lane-a")).toBe("/repo/.workflow/worktrees/run-1/lane-a");
    expect(() => laneBranchName("../escape", "lane-a")).toThrow(/runId/);
    expect(() => laneWorktreePath("/repo", "run-1", "../escape")).toThrow(/laneId/);
  });
});

describe("prepareGitWorktree", () => {
  it("creates one worktree and branch per lane from the task base commit", () => {
    const { root, base, head } = createRepo();
    expect(base).not.toBe(head);
    const workspace = prepareGitWorktree({ root, runId: "run-a", laneId: "lane-a", baseCommit: base });
    expect(workspace.branch).toBe("workflow/run-a/lane-a");
    expect(workspace.path).toBe(join(root, ".workflow/worktrees/run-a/lane-a"));
    expect(existsSync(workspace.path)).toBe(true);
    expect(git(workspace.path, ["branch", "--show-current"])).toBe("workflow/run-a/lane-a");
    expect(git(workspace.path, ["rev-parse", "HEAD"])).toBe(base);
    expect(existsSync(join(workspace.path, "base.txt"))).toBe(true);
    expect(existsSync(join(workspace.path, "main.txt"))).toBe(false);

    const second = prepareGitWorktree({ root, runId: "run-a", laneId: "lane-b", baseCommit: head });
    expect(second.branch).toBe("workflow/run-a/lane-b");
    expect(git(second.path, ["rev-parse", "HEAD"])).toBe(head);
    expect(git(root, ["status", "--porcelain"])).toBe("");
    expect(existsSync(join(root, "main.txt"))).toBe(true);
  });

  it("rejects bad input, non-git roots, subdirectories and existing worktrees", () => {
    const { root, base } = createRepo();
    expect(() =>
      prepareGitWorktree({ root, runId: "run-a", laneId: "lane-a", baseCommit: "not-a-sha" }),
    ).toThrow(/baseCommit/);
    expect(() =>
      prepareGitWorktree({ root, runId: "run-a", laneId: "lane-a", baseCommit: "f".repeat(40) }),
    ).toThrow(/rev-parse/);
    const nonGit = tempDir("aw-workspace-nogit-");
    expect(() =>
      prepareGitWorktree({ root: nonGit, runId: "run-a", laneId: "lane-a", baseCommit: base }),
    ).toThrow(/git repository/);
    const subdir = join(root, "sub");
    mkdirSync(subdir);
    expect(() =>
      prepareGitWorktree({ root: subdir, runId: "run-a", laneId: "lane-a", baseCommit: base }),
    ).toThrow(/top level/);

    prepareGitWorktree({ root, runId: "run-a", laneId: "lane-a", baseCommit: base });
    expect(() =>
      prepareGitWorktree({ root, runId: "run-a", laneId: "lane-a", baseCommit: base }),
    ).toThrow(/already exists/);
  });
});
