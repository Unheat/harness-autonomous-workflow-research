import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  loadProfileDirectory,
  loadProfileFile,
  ORCHESTRATE_PROFILES_DIR,
  parseProfile,
  ProfileRegistry,
  type WorkerProfile,
} from "../packages/adaptive-workflow/src/profile-registry.js";
import { TASK_KINDS } from "../packages/adaptive-workflow/src/contracts.js";
import { sha256Hex } from "../packages/adaptive-workflow/src/hash.js";
import { ValidationError } from "../packages/adaptive-workflow/src/errors.js";

function profileText(overrides: Record<string, string> = {}): string {
  const fields: Record<string, string> = {
    name: "code",
    kinds: "[bug, feature]",
    workflow: "swe-workflow",
    gates: "[plan, pr]",
    helpers: "[judge-plan, judge-pr]",
    ...overrides,
  };
  const lines = Object.entries(fields)
    .filter(([, value]) => value !== "")
    .map(([key, value]) => `${key}: ${value}`);
  return `---\n${lines.join("\n")}\n---\n\n# ${fields.name}\n\nBody text.\n`;
}

function withTempDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "aw-profiles-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("profile files", () => {
  it("parses frontmatter, checks the file stem and pins the file hash", () => {
    const text = profileText();
    const profile = parseProfile(text, { file: ".agents/skills/orchestrate/profiles/code.md", stem: "code" });
    expect(profile.name).toBe("code");
    expect(profile.kinds).toEqual(["bug", "feature"]);
    expect(profile.workflow).toBe("swe-workflow");
    expect(profile.gates).toEqual(["plan", "pr"]);
    expect(profile.helpers).toEqual(["judge-plan", "judge-pr"]);
    expect(profile.hash).toBe(sha256Hex(text));
    expect(Object.isFrozen(profile)).toBe(true);
    expect(Object.isFrozen(profile.kinds)).toBe(true);
  });

  it("loads a directory, displays repo-relative paths and resolves kinds", () => {
    withTempDir((dir) => {
      const profilesDir = join(dir, ".agents/skills/orchestrate/profiles");
      mkdirSync(profilesDir, { recursive: true });
      writeFileSync(join(profilesDir, "code.md"), profileText());
      writeFileSync(
        join(profilesDir, "direct.md"),
        profileText({ name: "direct", kinds: "[docs, research]", workflow: "direct", gates: "[]", helpers: "[]" }),
      );
      writeFileSync(join(profilesDir, "notes.txt"), "ignored");
      const registry = loadProfileDirectory(profilesDir, { relativeTo: dir });
      expect(registry.list().map((profile) => profile.name)).toEqual(["code", "direct"]);
      expect(registry.get("code").file).toBe(".agents/skills/orchestrate/profiles/code.md");
      expect(registry.resolveKind("feature").name).toBe("code");
      expect(registry.resolveKind("docs").name).toBe("direct");
      expect(registry.findKind("research")?.name).toBe("direct");
      expect(registry.pinned("direct")).toEqual({
        name: "direct",
        file: ".agents/skills/orchestrate/profiles/direct.md",
        hash: registry.get("direct").hash,
      });
      expect(Object.isFrozen(registry.pinned("direct"))).toBe(true);
    });
  });

  it("loads a single file and rejects unreadable paths", () => {
    withTempDir((dir) => {
      const file = join(dir, "code.md");
      writeFileSync(file, profileText());
      expect(loadProfileFile(file, { relativeTo: dir }).file).toBe("code.md");
      expect(() => loadProfileFile(join(dir, "missing.md"))).toThrow(ValidationError);
      expect(() => loadProfileDirectory(join(dir, "missing"))).toThrow(/cannot read profile directory/);
    });
  });

  it("rejects name mismatch, missing frontmatter and invalid fields", () => {
    expect(() => parseProfile(profileText(), { stem: "other" })).toThrow(/file stem/);
    expect(() => parseProfile("# no frontmatter")).toThrow(/frontmatter/);
    expect(() => parseProfile("---\nname: x\n")).toThrow(/unterminated/);
    expect(() => parseProfile("---\n- a\n---\n")).toThrow(/mapping/);
    expect(() => parseProfile(profileText({ kinds: "[]" }))).toThrow(/kinds/);
    expect(() => parseProfile(profileText({ kinds: "[bug, chore]" }))).toThrow(/must be one of/);
    expect(() => parseProfile(profileText({ kinds: "[bug, bug]" }))).toThrow(/duplicate kind/);
    expect(() => parseProfile(profileText({ workflow: "" }))).toThrow(/workflow/);
    expect(() => parseProfile(profileText({ gates: "[lint]" }))).toThrow(/must be one of/);
    expect(() => parseProfile(profileText({ gates: "[plan, plan]" }))).toThrow(/duplicate gate/);
    expect(() => parseProfile(profileText({ helpers: "[judge-plan, judge-plan]" }))).toThrow(/duplicate helper/);
    expect(() => parseProfile(profileText({ helpers: "nope" }))).toThrow(/helpers/);
    expect(() => parseProfile("---\nname: x\nkinds: [bug]\nworkflow: w\ngates: [plan]\n---\n")).toThrow(/helpers/);
  });
});

describe("ProfileRegistry", () => {
  const base = (name: string, kinds: string[]): WorkerProfile =>
    parseProfile(profileText({ name, kinds: `[${kinds.join(", ")}]` }), { file: `${name}.md`, stem: name });

  it("maps each kind to one profile", () => {
    const registry = new ProfileRegistry([base("code", ["bug", "feature"]), base("docs", ["docs"])]);
    expect(registry.has("code")).toBe(true);
    expect(registry.has("missing")).toBe(false);
    expect(() => registry.get("missing")).toThrow(/unknown profile/);
    expect(() => registry.resolveKind("research")).toThrow(/no profile serves task kind/);
    expect(() => registry.resolveKind("chore" as never)).toThrow(/must be one of/);
  });

  it("rejects a kind served by two profiles and duplicate names", () => {
    const registry = new ProfileRegistry();
    registry.register(base("code", ["bug", "feature"]));
    expect(() => registry.register(base("code", ["docs"]))).toThrow(/duplicate profile name/);
    expect(() => registry.register(base("other", ["feature", "docs"]))).toThrow(/served by two profiles: code and other/);
    expect(() => registry.register({ ...base("bad", ["docs"]), name: "" })).toThrow(/profile.name/);
  });
});

describe("repo worker profiles", () => {
  it("loads the shared swe-workflow and direct profiles with unique kind coverage", () => {
    const repoRoot = resolve(import.meta.dir, "..");
    const registry = loadProfileDirectory(join(repoRoot, ORCHESTRATE_PROFILES_DIR), { relativeTo: repoRoot });
    expect(registry.list().map((profile) => profile.name)).toEqual(["direct", "swe-workflow"]);
    const code = registry.resolveKind("bug");
    expect(code.name).toBe("swe-workflow");
    expect(code.file).toBe(".agents/skills/orchestrate/profiles/swe-workflow.md");
    expect(code.kinds).toEqual(["bug", "feature", "refactor"]);
    expect(code.workflow).toBe("swe-workflow");
    expect(code.gates).toEqual(["plan", "pr"]);
    expect(code.helpers).toEqual(["judge-plan", "judge-pr", "research"]);
    expect(code.hash).toBe(sha256Hex(readFileSync(join(repoRoot, code.file), "utf8")));
    const direct = registry.resolveKind("docs");
    expect(direct.name).toBe("direct");
    expect(direct.kinds).toEqual(["docs", "research"]);
    expect(direct.workflow).toBe("direct");
    expect(direct.gates).toEqual([]);
    expect(direct.helpers).toEqual([]);
    for (const kind of TASK_KINDS) {
      expect(registry.resolveKind(kind).name).toBe(["bug", "feature", "refactor"].includes(kind) ? "swe-workflow" : "direct");
    }
  });
});
