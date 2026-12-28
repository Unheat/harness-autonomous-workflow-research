/**
 * In-project install: copy the orchestrate and setup skills into a project,
 * copy available missing profile skills without overwriting existing ones,
 * add one marked pointer line to AGENTS.md, ignore `.workflow/`, and write a
 * small launcher for the helper CLI. Safe to run again; --dry-run writes
 * nothing. Re-runs report unchanged pieces instead of rewriting them.
 */

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { requireRecord, ValidationError } from "./errors.js";

export const ORCHESTRATE_SKILL_REL = ".agents/skills/orchestrate";
export const SETUP_GUIDE_REL = ".agents/skills/orchestrate/SETUP.md";
export const PROFILE_SKILLS = ["swe-workflow", "judge-plan", "judge-pr", "research"] as const;

// Source repo paths for assets that are managed outside this repo's git tree
// on some machines. The first existing directory wins; a missing skill is
// reported and skipped, never fatal.
const PROFILE_SKILL_SOURCES: Record<(typeof PROFILE_SKILLS)[number], readonly string[]> = {
  "swe-workflow": [".agents/skills/swe-workflow"],
  "judge-plan": [".agents/skills/judge-plan", ".agents/dormant/judge-plan"],
  "judge-pr": [".agents/skills/judge-pr", ".agents/dormant/judge-pr"],
  research: [".agents/skills/research", ".agents/dormant/research"],
};
export const AGENTS_POINTER_START = "<!-- orchestrate:start -->";
export const AGENTS_POINTER_END = "<!-- orchestrate:end -->";
export const AGENTS_POINTER_LINE = `${AGENTS_POINTER_START} For multi-lane work, follow \`.agents/skills/orchestrate/SKILL.md\`. ${AGENTS_POINTER_END}`;
export const WORKFLOW_GITIGNORE_LINE = ".workflow/";

export interface InstallOptions {
  readonly sourceRoot: string;
  readonly target: string;
  readonly dryRun?: boolean;
  readonly bunPath?: string;
}

export interface InstallResult {
  readonly target: string;
  readonly skillDir: string;
  readonly cliPath: string;
  readonly setupGuide: string;
  readonly agentsFile: string;
  readonly agentsAction: "created" | "appended" | "updated" | "unchanged";
  readonly gitignoreAction: "created" | "appended" | "unchanged";
  readonly dryRun: boolean;
  readonly actions: readonly string[];
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** True when every entry in source exists in target with the same content and type. Extra target files are allowed. */
function treeMatchesSource(source: string, target: string): boolean {
  if (!existsSync(target)) return false;
  const sourceStat = lstatSync(source);
  const targetStat = lstatSync(target);
  if (sourceStat.isSymbolicLink() || targetStat.isSymbolicLink()) {
    return (
      sourceStat.isSymbolicLink() &&
      targetStat.isSymbolicLink() &&
      readlinkSync(source) === readlinkSync(target)
    );
  }
  if (sourceStat.isDirectory() && targetStat.isDirectory()) {
    return readdirSync(source).every((name) => treeMatchesSource(join(source, name), join(target, name)));
  }
  if (sourceStat.isFile() && targetStat.isFile()) {
    if (sourceStat.size !== targetStat.size) return false;
    if ((sourceStat.mode & 0o111) !== (targetStat.mode & 0o111)) return false;
    return readFileSync(source).equals(readFileSync(target));
  }
  return false;
}

/**
 * Compares a managed skill tree with its source, ignoring the generated `bin/` launcher.
 *
 * The launcher is written per install (it embeds absolute paths), so a copy of the source
 * repo's own launcher must neither satisfy the comparison nor be copied into a target.
 */
function skillTreeMatchesSource(source: string, target: string): boolean {
  if (!existsSync(target)) return false;
  return readdirSync(source)
    .filter((name) => name !== "bin")
    .every((name) => treeMatchesSource(join(source, name), join(target, name)));
}

function findProfileSkillSource(sourceRoot: string, name: (typeof PROFILE_SKILLS)[number]): string | undefined {
  for (const relative of PROFILE_SKILL_SOURCES[name]) {
    const candidate = join(sourceRoot, relative);
    if (existsSync(candidate) && statSync(candidate).isDirectory()) return candidate;
  }
  return undefined;
}

function launcherScript(cliPath: string, bunPath: string): string {
  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'BUN="${ORCHESTRATE_BUN:-}"',
    `if [ -z "$BUN" ]; then BUN=${shellSingleQuote(bunPath)}; fi`,
    'CLI="${ORCHESTRATE_CLI:-}"',
    `if [ -z "$CLI" ]; then CLI=${shellSingleQuote(cliPath)}; fi`,
    'exec "$BUN" "$CLI" "$@"',
    "",
  ].join("\n");
}

function updateAgentsFile(filePath: string, dryRun: boolean): "created" | "appended" | "updated" | "unchanged" {
  const existed = existsSync(filePath);
  const current = existed ? readFileSync(filePath, "utf8") : "";
  let updated: string;
  let action: "created" | "appended" | "updated" | "unchanged";
  const markerPattern = /<!-- orchestrate:start -->[\s\S]*?<!-- orchestrate:end -->/g;
  if (current.includes(AGENTS_POINTER_START) && current.includes(AGENTS_POINTER_END)) {
    let seen = false;
    updated = current.replace(markerPattern, () => {
      if (seen) return "";
      seen = true;
      return AGENTS_POINTER_LINE;
    });
    action = updated === current ? "unchanged" : "updated";
  } else {
    const base = current.length === 0 ? "" : current.endsWith("\n") ? `${current}\n` : `${current}\n\n`;
    updated = `${base}${AGENTS_POINTER_LINE}\n`;
    action = existed ? "appended" : "created";
  }
  if (!dryRun && action !== "unchanged") {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, updated);
  }
  return action;
}

function isGitIgnored(target: string, relativePath: string): boolean {
  const result = spawnSync("git", ["-C", target, "check-ignore", "-q", relativePath], { encoding: "utf8" });
  return result.status === 0;
}

function updateGitignoreFile(filePath: string, dryRun: boolean): "created" | "appended" | "unchanged" {
  const existed = existsSync(filePath);
  const current = existed ? readFileSync(filePath, "utf8") : "";
  const hasEntry = current
    .split(/\r?\n/)
    .some((line) => line.trim() === WORKFLOW_GITIGNORE_LINE || line.trim() === ".workflow");
  if (hasEntry) return "unchanged";
  const base = current.length === 0 ? "" : current.endsWith("\n") ? current : `${current}\n`;
  const updated = `${base}${WORKFLOW_GITIGNORE_LINE}\n`;
  if (!dryRun) {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, updated);
  }
  return existed ? "appended" : "created";
}

export function installWorkflow(options: InstallOptions): InstallResult {
  const raw = requireRecord(options, "installOptions");
  const sourceRoot = resolve(String(raw.sourceRoot ?? ""));
  const target = resolve(String(raw.target ?? ""));
  const dryRun = raw.dryRun === true;
  const bunPath = typeof raw.bunPath === "string" && raw.bunPath.length > 0 ? raw.bunPath : process.execPath;
  if (!existsSync(sourceRoot) || !statSync(sourceRoot).isDirectory()) {
    throw new ValidationError("INVALID_STATE", `workflow source root does not exist: ${sourceRoot}`);
  }
  if (!existsSync(target) || !statSync(target).isDirectory()) {
    throw new ValidationError("INVALID_STATE", `install target directory does not exist: ${target}`);
  }
  const sourceSkillDir = join(sourceRoot, ORCHESTRATE_SKILL_REL);
  if (!existsSync(sourceSkillDir) || !statSync(sourceSkillDir).isDirectory()) {
    throw new ValidationError("INVALID_STATE", `orchestrate skill source not found: ${sourceSkillDir}`);
  }
  const targetSkillDir = join(target, ORCHESTRATE_SKILL_REL);
  const cliPath = join(targetSkillDir, "bin", "orchestrate");
  const actions: string[] = [];

  function syncManagedSkill(sourceDir: string, targetDir: string, relPath: string): void {
    if (existsSync(targetDir) && realpathSync(targetDir) === realpathSync(sourceDir)) {
      actions.push(`skill already in place at ${relPath}`);
    } else if (existsSync(targetDir) && skillTreeMatchesSource(sourceDir, targetDir)) {
      actions.push(`${relPath} already up to date`);
    } else {
      actions.push(`${existsSync(targetDir) ? "update" : "copy"} ${relPath} in ${target}`);
      if (!dryRun) {
        mkdirSync(dirname(targetDir), { recursive: true });
        cpSync(sourceDir, targetDir, {
          recursive: true,
          force: true,
          filter: (src) => resolve(src) !== resolve(sourceDir, "bin"),
        });
      }
    }
  }

  syncManagedSkill(sourceSkillDir, targetSkillDir, ORCHESTRATE_SKILL_REL);

  // A known harness has one canonical binding in the source repo. Keep an
  // unexpected project-only binding, but surface it so it is not mistaken for
  // a second source of truth.
  const sourceHarnessesDir = join(sourceSkillDir, "harnesses");
  const targetHarnessesDir = join(targetSkillDir, "harnesses");
  if (existsSync(sourceHarnessesDir) && existsSync(targetHarnessesDir)) {
    const canonical = new Set(readdirSync(sourceHarnessesDir).filter((name) => name.endsWith(".yaml")));
    for (const name of readdirSync(targetHarnessesDir).filter((entry) => entry.endsWith(".yaml")).sort()) {
      if (!canonical.has(name)) actions.push(`keep extra harness binding ${name} (not in source repo)`);
    }
  }

  for (const name of PROFILE_SKILLS) {
    const targetProfileDir = join(target, ".agents/skills", name);
    const sourceProfileDir = findProfileSkillSource(sourceRoot, name);
    if (sourceProfileDir === undefined) {
      actions.push(
        existsSync(targetProfileDir)
          ? `profile skill ${name} already present`
          : `profile skill ${name} not found in source repo; skipped`,
      );
    } else if (!existsSync(targetProfileDir)) {
      actions.push(`copy profile skill ${name} into ${target}`);
      if (!dryRun) {
        mkdirSync(dirname(targetProfileDir), { recursive: true });
        cpSync(sourceProfileDir, targetProfileDir, { recursive: true, force: true });
      }
    } else if (treeMatchesSource(sourceProfileDir, targetProfileDir)) {
      actions.push(`profile skill ${name} already up to date`);
    } else {
      actions.push(`keep existing profile skill ${name} (differs from source)`);
    }
    if (
      (sourceProfileDir !== undefined || existsSync(targetProfileDir)) &&
      isGitIgnored(target, `.agents/skills/${name}`)
    ) {
      actions.push(`profile skill ${name} is ignored by .gitignore; add !.agents/skills/${name}/`);
    }
  }

  const sourceCli = join(sourceRoot, ".agent/scripts/orchestrate.ts");
  const launcher = launcherScript(sourceCli, bunPath);
  const launcherUpToDate =
    existsSync(cliPath) &&
    readFileSync(cliPath, "utf8") === launcher &&
    (statSync(cliPath).mode & 0o111) !== 0;
  if (launcherUpToDate) {
    actions.push("helper launcher already up to date");
  } else {
    actions.push(`write helper launcher ${join(ORCHESTRATE_SKILL_REL, "bin", "orchestrate")}`);
    if (!dryRun) {
      mkdirSync(dirname(cliPath), { recursive: true });
      writeFileSync(cliPath, launcher);
      chmodSync(cliPath, 0o755);
    }
  }

  const agentsFile = join(target, "AGENTS.md");
  const agentsAction = updateAgentsFile(agentsFile, dryRun);
  if (agentsAction !== "unchanged") actions.push(`${agentsAction} ${AGENTS_POINTER_LINE} in AGENTS.md`);

  const gitignoreAction = updateGitignoreFile(join(target, ".gitignore"), dryRun);
  if (gitignoreAction !== "unchanged") actions.push(`${gitignoreAction} .workflow/ in .gitignore`);

  return Object.freeze({
    target,
    skillDir: targetSkillDir,
    cliPath,
    setupGuide: join(target, SETUP_GUIDE_REL),
    agentsFile,
    agentsAction,
    gitignoreAction,
    dryRun,
    actions: Object.freeze(actions),
  });
}
