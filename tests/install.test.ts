import { afterEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AGENTS_POINTER_LINE,
  installWorkflow,
} from "../packages/adaptive-workflow/src/install.js";

const repoRoot = resolve(import.meta.dir, "..");
const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempTarget(): string {
  const dir = mkdtempSync(join(tmpdir(), "aw-install-"));
  temps.push(dir);
  return dir;
}

describe("installWorkflow", () => {
  it("dry-run reports planned actions without writing", () => {
    const target = tempTarget();
    writeFileSync(join(target, "AGENTS.md"), "# Pilot\n\nRules.\n");
    const result = installWorkflow({ sourceRoot: repoRoot, target, dryRun: true });
    expect(result.dryRun).toBe(true);
    expect(result.agentsAction).toBe("appended");
    expect(result.gitignoreAction).toBe("created");
    expect(result.actions.length).toBeGreaterThan(0);
    expect(existsSync(join(target, ".agents"))).toBe(false);
    expect(existsSync(join(target, ".gitignore"))).toBe(false);
    expect(readFileSync(join(target, "AGENTS.md"), "utf8")).toBe("# Pilot\n\nRules.\n");
  });

  it("copies the skill, writes one marked pointer, ignores .workflow and runs as a launcher", () => {
    const target = tempTarget();
    writeFileSync(join(target, "AGENTS.md"), "# Pilot\n\nRules.\n");
    const result = installWorkflow({ sourceRoot: repoRoot, target });
    expect(result.dryRun).toBe(false);
    expect(result.agentsAction).toBe("appended");
    expect(result.gitignoreAction).toBe("created");
    expect(existsSync(join(result.skillDir, "SKILL.md"))).toBe(true);
    expect(existsSync(join(result.skillDir, "worker.md"))).toBe(true);
    expect(existsSync(join(result.skillDir, "profiles/direct.md"))).toBe(true);
    expect(existsSync(join(result.skillDir, "profiles/swe-workflow.md"))).toBe(true);
    expect(existsSync(join(result.skillDir, "harnesses/freebuff.yaml"))).toBe(true);
    expect(existsSync(join(result.skillDir, "harnesses/capy.yaml"))).toBe(true);
    const setupGuide = join(target, ".agents/skills/orchestrate/SETUP.md");
    expect(existsSync(setupGuide)).toBe(true);
    expect(result.setupGuide).toBe(setupGuide);
    expect(readFileSync(setupGuide, "utf8")).toContain("Outer-loop setup guide");
    for (const name of ["swe-workflow", "judge-plan", "judge-pr", "research"]) {
      expect(existsSync(join(target, ".agents/skills", name, "SKILL.md"))).toBe(true);
      expect(result.actions).toContain(`copy profile skill ${name} into ${target}`);
    }
    expect(result.actions).toContain("write helper launcher .agents/skills/orchestrate/bin/orchestrate");
    const agents = readFileSync(result.agentsFile, "utf8");
    expect(agents).toContain("# Pilot");
    expect(agents).toContain("Rules.");
    expect(agents.match(/<!-- orchestrate:start -->/g)).toHaveLength(1);
    expect(agents).toContain(AGENTS_POINTER_LINE);
    expect(readFileSync(join(target, ".gitignore"), "utf8")).toBe(".workflow/\n");
    expect(existsSync(result.cliPath)).toBe(true);
    expect(statSync(result.cliPath).mode & 0o111).not.toBe(0);
    const help = spawnSync(result.cliPath, ["--help"], { cwd: target, encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("orchestrate validate");
    expect(help.stdout).toContain("orchestrate run");

    const again = installWorkflow({ sourceRoot: repoRoot, target });
    expect(again.agentsAction).toBe("unchanged");
    expect(again.gitignoreAction).toBe("unchanged");
    expect(readFileSync(result.agentsFile, "utf8")).toBe(agents);
    expect(readFileSync(join(target, ".gitignore"), "utf8")).toBe(".workflow/\n");
    expect(again.actions).toEqual([
      ".agents/skills/orchestrate already up to date",
      "profile skill swe-workflow already up to date",
      "profile skill judge-plan already up to date",
      "profile skill judge-pr already up to date",
      "profile skill research already up to date",
      "helper launcher already up to date",
    ]);
  });

  it("updates a stale marked pointer, creates a missing AGENTS.md and keeps gitignore entries", () => {
    const stale = tempTarget();
    writeFileSync(
      join(stale, "AGENTS.md"),
      "# Pilot\n\n<!-- orchestrate:start --> old text <!-- orchestrate:end -->\n\nTail.\n",
    );
    writeFileSync(join(stale, ".gitignore"), "node_modules/\n");
    const updated = installWorkflow({ sourceRoot: repoRoot, target: stale });
    expect(updated.agentsAction).toBe("updated");
    expect(updated.gitignoreAction).toBe("appended");
    const agents = readFileSync(updated.agentsFile, "utf8");
    expect(agents).toContain(AGENTS_POINTER_LINE);
    expect(agents).not.toContain("old text");
    expect(agents).toContain("Tail.");
    expect(agents.match(/<!-- orchestrate:start -->/g)).toHaveLength(1);
    expect(readFileSync(join(stale, ".gitignore"), "utf8")).toBe("node_modules/\n.workflow/\n");

    const fresh = tempTarget();
    const created = installWorkflow({ sourceRoot: repoRoot, target: fresh });
    expect(created.agentsAction).toBe("created");
    expect(created.gitignoreAction).toBe("created");
    expect(readFileSync(created.agentsFile, "utf8")).toBe(`${AGENTS_POINTER_LINE}\n`);
  });

  it("keeps an existing profile skill that differs from source and reports drift", () => {
    const target = tempTarget();
    mkdirSync(join(target, ".agents/skills/judge-plan"), { recursive: true });
    writeFileSync(join(target, ".agents/skills/judge-plan/SKILL.md"), "# local judge-plan\n");
    const result = installWorkflow({ sourceRoot: repoRoot, target });
    expect(readFileSync(join(target, ".agents/skills/judge-plan/SKILL.md"), "utf8")).toBe(
      "# local judge-plan\n",
    );
    expect(result.actions).toContain("keep existing profile skill judge-plan (differs from source)");
    expect(readFileSync(join(target, ".agents/skills/judge-pr/SKILL.md"), "utf8")).toContain("name: judge-pr");
  });

  it("updates a stale managed skill and then reports it as up to date", () => {
    const target = tempTarget();
    const first = installWorkflow({ sourceRoot: repoRoot, target });
    writeFileSync(join(target, ".agents/skills/orchestrate/SKILL.md"), "# stale\n");
    const updated = installWorkflow({ sourceRoot: repoRoot, target });
    expect(updated.actions).toContain(`update .agents/skills/orchestrate in ${target}`);
    expect(first.skillDir).toBe(join(target, ".agents/skills/orchestrate"));
    expect(readFileSync(join(target, ".agents/skills/orchestrate/SKILL.md"), "utf8")).toBe(
      readFileSync(join(repoRoot, ".agents/skills/orchestrate/SKILL.md"), "utf8"),
    );
    const upToDate = installWorkflow({ sourceRoot: repoRoot, target });
    expect(upToDate.actions).toContain(".agents/skills/orchestrate already up to date");
    expect(upToDate.actions.some((action) => action.startsWith("update "))).toBe(false);
  });

  it("reports a project-only harness binding without deleting it", () => {
    const target = tempTarget();
    installWorkflow({ sourceRoot: repoRoot, target });
    const extra = join(target, ".agents/skills/orchestrate/harnesses/custom.yaml");
    writeFileSync(extra, "id: custom\n");
    const result = installWorkflow({ sourceRoot: repoRoot, target, dryRun: true });
    expect(result.actions).toContain("keep extra harness binding custom.yaml (not in source repo)");
    expect(existsSync(extra)).toBe(true);
  });

  it("reports installed profile skills that the target .gitignore ignores", () => {
    const target = tempTarget();
    spawnSync("git", ["init", "-q"], { cwd: target });
    writeFileSync(join(target, ".gitignore"), ".agents/skills/*\n!.agents/skills/\n");
    const result = installWorkflow({ sourceRoot: repoRoot, target });
    expect(result.actions).toContain(
      "profile skill research is ignored by .gitignore; add !.agents/skills/research/",
    );
    expect(result.actions).toContain(
      "profile skill judge-plan is ignored by .gitignore; add !.agents/skills/judge-plan/",
    );

    writeFileSync(
      join(target, ".gitignore"),
      [
        ".agents/skills/*",
        "!.agents/skills/",
        "!.agents/skills/swe-workflow/",
        "!.agents/skills/judge-plan/",
        "!.agents/skills/judge-pr/",
        "!.agents/skills/research/",
        "",
      ].join("\n"),
    );
    const again = installWorkflow({ sourceRoot: repoRoot, target });
    expect(again.actions.some((action) => action.includes("is ignored by .gitignore"))).toBe(false);
  });

  it("skips absent profile skills from a minimal source repo but keeps one already in the target", () => {
    const source = tempTarget();
    mkdirSync(join(source, ".agents/skills/orchestrate"), { recursive: true });
    writeFileSync(join(source, ".agents/skills/orchestrate/SKILL.md"), "# orchestrate\n");
    const target = tempTarget();
    mkdirSync(join(target, ".agents/skills/swe-workflow"), { recursive: true });
    writeFileSync(join(target, ".agents/skills/swe-workflow/SKILL.md"), "# local swe\n");
    const result = installWorkflow({ sourceRoot: source, target });
    expect(result.actions).toContain("profile skill swe-workflow already present");
    expect(result.actions).toContain("profile skill judge-plan not found in source repo; skipped");
    expect(result.actions).toContain("profile skill judge-pr not found in source repo; skipped");
    expect(result.actions).toContain("profile skill research not found in source repo; skipped");
    expect(readFileSync(join(target, ".agents/skills/swe-workflow/SKILL.md"), "utf8")).toBe(
      "# local swe\n",
    );
    expect(existsSync(join(target, ".agents/skills/judge-plan"))).toBe(false);
  });

  it("rejects a missing target or source skill", () => {
    const root = tempTarget();
    expect(() => installWorkflow({ sourceRoot: repoRoot, target: join(root, "missing") })).toThrow(
      /install target/,
    );
    expect(() => installWorkflow({ sourceRoot: root, target: root })).toThrow(/skill source/);
  });
});
