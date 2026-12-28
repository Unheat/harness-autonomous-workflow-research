import { describe, expect, it } from "bun:test";
import {
  checkScope,
  normalizeRepoPath,
  pathWithin,
  PROTECTED_PATHS,
} from "../packages/adaptive-workflow/src/scope.js";

const rule = { owns: ["src/auth", "src/config.ts"], mustNotTouch: ["src/auth/secret.ts", "docs/private"] };

describe("scope path helpers", () => {
  it("normalizes separator, leading ./ and trailing slash", () => {
    expect(normalizeRepoPath("./src/auth/")).toBe("src/auth");
    expect(normalizeRepoPath("src\\auth\\token.ts")).toBe("src/auth/token.ts");
    expect(normalizeRepoPath("src//auth/token.ts")).toBe("src/auth/token.ts");
  });

  it("matches exact paths and directory prefixes only", () => {
    expect(pathWithin("src/auth/token.ts", "src/auth")).toBe(true);
    expect(pathWithin("src/auth", "src/auth")).toBe(true);
    expect(pathWithin("src/authority.ts", "src/auth")).toBe(false);
    expect(pathWithin("src/auth/token.ts", ".")).toBe(true);
    expect(() => pathWithin("", "src")).toThrow(/non-empty/);
  });

  it("resolves dot segments and rejects paths that escape the repository", () => {
    expect(normalizeRepoPath("src/auth/../secret.ts")).toBe("src/secret.ts");
    const escaped = checkScope(["src/auth/../secret.ts"], { owns: ["src/auth"], mustNotTouch: [] });
    expect(escaped.ok).toBe(false);
    expect(escaped.violations).toEqual([{ file: "src/secret.ts", rule: "outside-lease" }]);
    const forbidden = checkScope(["src/auth/../secret.ts"], {
      owns: ["src/auth", "src/secret.ts"],
      mustNotTouch: ["src/secret.ts"],
    });
    expect(forbidden.violations[0]).toEqual({
      file: "src/secret.ts",
      rule: "must-not-touch",
      matchedPath: "src/secret.ts",
    });
    const protectedHit = checkScope(["src/../AGENTS.md"], { owns: ["src"], mustNotTouch: [] });
    expect(protectedHit.violations[0]).toEqual({ file: "AGENTS.md", rule: "protected", matchedPath: "AGENTS.md" });
    expect(() => normalizeRepoPath("../outside.ts")).toThrow(/escapes the repository/);
    expect(() => normalizeRepoPath("/etc/passwd")).toThrow(/repo-relative/);
    expect(() => checkScope(["../outside.ts"], rule)).toThrow(/escapes/);
  });
});

describe("checkScope", () => {
  it("accepts a diff inside owns and rejects files outside the lease", () => {
    const ok = checkScope(["src/auth/token.ts", "./src/auth", "src/config.ts"], rule);
    expect(ok.ok).toBe(true);
    expect(ok.violations).toEqual([]);
    expect(Object.isFrozen(ok)).toBe(true);
    const outside = checkScope(["src/auth/token.ts", "src/other.ts"], rule);
    expect(outside.ok).toBe(false);
    expect(outside.violations).toEqual([{ file: "src/other.ts", rule: "outside-lease" }]);
  });

  it("rejects mustNotTouch paths even inside owns", () => {
    const result = checkScope(["src/auth/secret.ts", "docs/private/plan.md"], rule);
    expect(result.ok).toBe(false);
    expect(result.violations).toEqual([
      { file: "src/auth/secret.ts", rule: "must-not-touch", matchedPath: "src/auth/secret.ts" },
      { file: "docs/private/plan.md", rule: "must-not-touch", matchedPath: "docs/private" },
    ]);
  });

  it("rejects protected paths even when owns covers them", () => {
    expect(PROTECTED_PATHS).toContain(".agents/skills/orchestrate");
    expect(PROTECTED_PATHS).toContain(".agents/skills/research");
    const wide = { owns: ["."], mustNotTouch: [] };
    const result = checkScope(
      [
        "AGENTS.md",
        "specs/016-outer-layer-orchestration/spec.md",
        ".agents/skills/orchestrate/profiles/direct.md",
        ".agents/skills/research/SKILL.md",
        ".workflow/runs/run-1/contract.json",
      ],
      wide,
    );
    expect(result.ok).toBe(false);
    expect(result.violations.map((item) => item.rule)).toEqual([
      "protected",
      "protected",
      "protected",
      "protected",
      "protected",
    ]);
    expect(result.violations.map((item) => item.matchedPath)).toEqual([
      "AGENTS.md",
      "specs",
      ".agents/skills/orchestrate",
      ".agents/skills/research",
      ".workflow/runs",
    ]);
  });

  it("uses custom protectedPaths when supplied and deduplicates changed files", () => {
    const custom = { ...rule, protectedPaths: ["generated"] };
    const result = checkScope(
      ["generated/a.ts", "generated/a.ts", "AGENTS.md", "src/auth/token.ts"],
      custom,
    );
    expect(result.violations).toEqual([
      { file: "generated/a.ts", rule: "protected", matchedPath: "generated" },
      { file: "AGENTS.md", rule: "outside-lease" },
    ]);
  });

  it("returns ok for an empty diff and validates boundaries", () => {
    expect(checkScope([], rule).ok).toBe(true);
    expect(() => checkScope("src/a.ts", rule)).toThrow(/changedFiles/);
    expect(() => checkScope([""], rule)).toThrow(/non-empty/);
    expect(() => checkScope(["src/a.ts"], { owns: [], mustNotTouch: [] })).toThrow(/owns/);
    expect(() => checkScope(["src/a.ts"], { owns: ["src"], mustNotTouch: [3] })).toThrow(/mustNotTouch/);
  });
});
