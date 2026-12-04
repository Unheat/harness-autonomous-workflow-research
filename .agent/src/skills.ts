import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { GLOBAL_CATALOG_SKILLS_DIR, GLOBAL_SKILLS_DIR } from './config';
import { ensureSkillInvocable } from './catalog';
import { getWorkspacePaths, ensureWorkspaceDirs } from './workspace';
import type { LocalSkillInfo, OperationResult, SkillRemoveResult, SkillCreateResult } from './types';

import { isValidSkillName, sanitizeSkillName, globalSkillRoots } from './skill-paths';
import { materializeSkill, readSkillProjection } from './services/skill-projection';

export function isSkillActiveGlobally(skillName: string): boolean {
  return isValidSkillName(skillName) && globalSkillRoots().some(root => fs.existsSync(path.join(root, skillName, 'SKILL.md')));
}

/**
 * Lists all active and dormant skills in a workspace.
 */
export async function listLocalSkills(workspaceRoot: string): Promise<LocalSkillInfo[]> {
  const { skillsDir, dormantSkillsDir } = getWorkspacePaths(workspaceRoot);
  const skills: LocalSkillInfo[] = [];

  if (fs.existsSync(skillsDir)) {
    try {
      const entries = await fsp.readdir(skillsDir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(skillsDir, entry.name);
        const isLink = entry.isSymbolicLink();
        let target: string | undefined;
        if (isLink) {
          try { target = await fsp.readlink(fullPath); } catch {}
        }
        if (isLink || fs.existsSync(path.join(fullPath, 'SKILL.md'))) {
          skills.push({ name: entry.name, isLink, target, isDormant: false });
        }
      }
    } catch {}
  }

  // An active entry is the only truth for a name: a leftover dormant copy with the same name
  // must never shadow it, otherwise the manager reports a loaded skill as dormant.
  const activeNames = new Set(skills.map(s => s.name));

  if (fs.existsSync(dormantSkillsDir)) {
    try {
      const dormantEntries = await fsp.readdir(dormantSkillsDir, { withFileTypes: true });
      for (const entry of dormantEntries) {
        if (activeNames.has(entry.name)) continue;
        const fullPath = path.join(dormantSkillsDir, entry.name);
        if (fs.existsSync(path.join(fullPath, 'SKILL.md'))) {
          skills.push({ name: entry.name, isLink: false, isDormant: true });
        }
      }
    } catch {}
  }

  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Removes a dormant copy that duplicates an active skill name.
 * Returns true when something was actually removed.
 */
async function discardDormantTwin(dormantTarget: string): Promise<boolean> {
  const stat = await fsp.lstat(dormantTarget).catch(() => null);
  if (!stat) return false;
  await fsp.rm(dormantTarget, { recursive: true, force: true });
  return true;
}

/**
 * Activates a skill in the workspace.
 * Restores from dormant if present, otherwise installs a real folder copied from the catalog.
 * A symlink would be invisible to harnesses that do not follow links (Freebuff Desktop).
 */
export async function addSkill(workspaceRoot: string, rawSkillName: string): Promise<OperationResult> {
  const skillName = (rawSkillName || '').trim();
  if (!isValidSkillName(skillName)) {
    return { success: false, message: `Invalid skill name: "${rawSkillName}"` };
  }

  await ensureWorkspaceDirs(workspaceRoot);
  const { skillsDir, dormantSkillsDir } = getWorkspacePaths(workspaceRoot);
  const localTarget = path.join(skillsDir, skillName);
  const dormantTarget = path.join(dormantSkillsDir, skillName);
  let catalogSource = path.join(GLOBAL_CATALOG_SKILLS_DIR, skillName);
  if (!fs.existsSync(catalogSource)) {
    catalogSource = path.join(GLOBAL_SKILLS_DIR, skillName);
  }

  const localStat = await fsp.lstat(localTarget).catch(() => null);
  if (localStat) {
    const staleDormant = await discardDormantTwin(dormantTarget);
    return {
      success: true,
      message: staleDormant
        ? `Skill "${skillName}" is already active in this workspace (removed stale dormant copy).`
        : `Skill "${skillName}" is already active in this workspace.`
    };
  }

  if (fs.existsSync(dormantTarget)) {
    try {
      await fsp.rename(dormantTarget, localTarget);
      await ensureSkillInvocable(localTarget);
      return { success: true, message: `Enabled local skill "${skillName}" (restored from dormant).` };
    } catch (err: any) {
      return { success: false, message: `Failed to restore dormant skill: ${err.message}` };
    }
  }

  if (isSkillActiveGlobally(skillName)) {
    return {
      success: true,
      message: `Skill "${skillName}" is already active machine-wide via Global scope. No local symlink created (avoids duplicate prompt injection).`
    };
  }

  if (fs.existsSync(catalogSource)) {
    try {
      await materializeSkill(catalogSource, localTarget, skillName);
      return { success: true, message: `Enabled skill "${skillName}" (installed as a real folder; every harness can read it).` };
    } catch (err: any) {
      return { success: false, message: `Failed to install skill copy: ${err.message}` };
    }
  }

  return { success: false, message: `Skill "${skillName}" not found in dormant skills or catalog.` };
}

/**
 * Deactivates a skill. If symlink, safely unlinks.
 * If local physical directory, moves to .agents/dormant/ so code is never lost.
 */
export async function removeSkill(
  workspaceRoot: string,
  rawSkillName: string,
  permanentDelete = false
): Promise<SkillRemoveResult> {
  const skillName = (rawSkillName || '').trim();
  if (!isValidSkillName(skillName)) {
    return { success: false, message: `Invalid skill name: "${rawSkillName}"` };
  }

  const { skillsDir, dormantSkillsDir } = getWorkspacePaths(workspaceRoot);
  const localTarget = path.join(skillsDir, skillName);
  const dormantTarget = path.join(dormantSkillsDir, skillName);

  const localStat = await fsp.lstat(localTarget).catch(() => null);
  if (!localStat) {
    return { success: false, message: `Skill "${skillName}" is not active in this workspace.` };
  }

  if (localStat.isSymbolicLink()) {
    try {
      await fsp.unlink(localTarget);
      return { success: true, message: `Disabled skill "${skillName}" (symlink removed, catalog file preserved).` };
    } catch (err: any) {
      return { success: false, message: `Failed to remove symlink: ${err.message}` };
    }
  }

  if (await readSkillProjection(localTarget)) {
    // A manager-installed copy is regenerable, and leaving it in dormant would make a later
    // `add` restore a stale snapshot instead of the catalog. Remove it; the catalog keeps the skill.
    try {
      await fsp.rm(localTarget, { recursive: true, force: true });
      return { success: true, message: `Disabled skill "${skillName}" (removed workspace copy; catalog preserved).` };
    } catch (err: any) {
      return { success: false, message: `Failed to remove skill copy: ${err.message}` };
    }
  }

  if (permanentDelete) {
    try {
      await fsp.rm(localTarget, { recursive: true, force: true });
      return { success: true, message: `Permanently deleted local skill folder "${skillName}".` };
    } catch (err: any) {
      return { success: false, message: `Failed to delete folder: ${err.message}` };
    }
  }

  try {
    await fsp.mkdir(dormantSkillsDir, { recursive: true });
    // rename() cannot replace a populated directory, and the active copy is newer than any
    // leftover dormant twin, so the twin is discarded instead of blocking the disable.
    const replacedStale = await discardDormantTwin(dormantTarget);
    await fsp.rename(localTarget, dormantTarget);
    return {
      success: true,
      message: replacedStale
        ? `Disabled local skill "${skillName}" (moved to dormant, replaced stale dormant copy, 0 tokens injected).`
        : `Disabled local skill "${skillName}" (moved to dormant, 0 tokens injected).`
    };
  } catch (err: any) {
    return { success: false, message: `Failed to move skill to dormant: ${err.message}` };
  }
}

/**
 * Creates a project-private local skill (never exported to global catalog).
 */
export async function createLocalSkill(
  workspaceRoot: string,
  rawSkillName: string,
  description = ''
): Promise<SkillCreateResult> {
  const trimmedName = (rawSkillName || '').trim();
  // The folder and the frontmatter `name` must share the strictest harness grammar (DSH's
  // kebab-case); a human-typed name is normalized instead of silently installing a skill that
  // DSH will reject at discovery time.
  const skillName = sanitizeSkillName(trimmedName);
  if (!skillName) {
    return { success: false, message: `Invalid skill name: "${rawSkillName}". Use lowercase a-z, 0-9 and hyphens.` };
  }
  const wasSanitized = skillName !== trimmedName;

  await ensureWorkspaceDirs(workspaceRoot);
  const { skillsDir, dormantSkillsDir } = getWorkspacePaths(workspaceRoot);
  const skillFolder = path.join(skillsDir, skillName);
  const dormantFolder = path.join(dormantSkillsDir, skillName);

  if (fs.existsSync(skillFolder) || fs.existsSync(dormantFolder)) {
    return { success: false, message: `Skill "${skillName}" already exists in .agents/skills/ or .agents/dormant/` };
  }

  const desc = description.trim() || `Project-specific capability for ${skillName}.`;
  const content = `---\nname: ${skillName}\ndescription: "${desc}"\n---\n\n# ${skillName}\n\n${desc}\n\n## Instructions\n\n1. Describe step-by-step guidance here.\n`;

  try {
    await fsp.mkdir(skillFolder, { recursive: true });
    await fsp.writeFile(path.join(skillFolder, 'SKILL.md'), content, 'utf-8');
    return {
      success: true,
      message: `Created project-private skill "${skillName}"${wasSanitized ? ` (sanitized from "${trimmedName}"; DSH silently ignores any other name)` : ''} in .agents/skills/${skillName}/`,
      path: path.join(skillFolder, 'SKILL.md')
    };
  } catch (err: any) {
    return { success: false, message: `Failed to create local skill: ${err.message}` };
  }
}
