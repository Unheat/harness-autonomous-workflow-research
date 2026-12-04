import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

import { GLOBAL_CATALOG_DIR, GLOBAL_CATALOG_SKILLS_DIR, GLOBAL_SKILLS_DIR, GLOBAL_ZCODE_CONFIG } from './config';
import { inspectSkillProjection, isFreebuffWorkspace, syncFreebuffGlobalSkills } from './services/skill-projection';
import { listLocalSkills } from './skills';
import { ensureSkillInvocable, getCatalogSkills, getSkillDescription, syncSkillToCatalog } from './catalog';
import { globalSkillRoots, isValidSkillName } from './skill-paths';
import type { EffectiveSkillInfo, LocalSkillInfo, SkillScope, OperationResult } from './types';

export interface GlobalActiveSkill {
  name: string;
  source: 'zcode_user' | 'claude_user' | 'agents_global';
  path: string;
  /** True when a manager-owned symlink makes it active; false for a hand-made physical folder. */
  owned: boolean;
}

/**
 * Lists skills that are active globally across harnesses.
 */
export async function listGlobalActiveSkills(): Promise<GlobalActiveSkill[]> {
  const home = os.homedir();
  const zcodeSkillsDir = path.join(home, '.zcode', 'skills');
  const claudeSkillsDir = path.join(home, '.claude', 'skills');

  let disabledMap: Record<string, { enable?: boolean }> = {};
  if (fs.existsSync(GLOBAL_ZCODE_CONFIG)) {
    try {
      const raw = await fsp.readFile(GLOBAL_ZCODE_CONFIG, 'utf-8');
      const zcfg = JSON.parse(raw);
      disabledMap = zcfg?.skills || {};
    } catch {}
  }

  const activeMap = new Map<string, GlobalActiveSkill>();

  const globalDirs = globalSkillRoots().map((dir, index) => ({
    dir, source: (index === 0 ? 'zcode_user' : index === 1 ? 'claude_user' : 'agents_global') as GlobalActiveSkill['source']
  }));

  for (const { dir, source } of globalDirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        if (e.isDirectory() || e.isSymbolicLink()) {
          const md = path.join(dir, e.name, 'SKILL.md');
          if (fs.existsSync(md)) {
            let canonical = md;
            try { canonical = fs.realpathSync(md); } catch {}
            const isDisabled = source === 'zcode_user' && (disabledMap[canonical]?.enable === false || disabledMap[md]?.enable === false);
            if (!isDisabled && !activeMap.has(e.name)) {
              activeMap.set(e.name, { name: e.name, source, path: md, owned: e.isSymbolicLink() });
            }
          }
        }
      }
    } catch {}
  }

  return Array.from(activeMap.values());
}

/**
 * Computes effective resolution for all skills: Global, Project, and Catalog.
 */
export async function getEffectiveSkillsList(workspaceRoot: string): Promise<EffectiveSkillInfo[]> {
  const localSkills = await listLocalSkills(workspaceRoot);
  const globalActiveSkills = await listGlobalActiveSkills();
  const catalogSkills = await getCatalogSkills();

  // Active always wins over dormant for the same name; a lingering dormant directory must not
  // make an active skill look disabled.
  const localMap = new Map<string, LocalSkillInfo>();
  for (const skill of localSkills) {
    const existing = localMap.get(skill.name);
    if (!existing || (existing.isDormant && !skill.isDormant)) {
      localMap.set(skill.name, skill);
    }
  }
  const globalMap = new Map(globalActiveSkills.map(s => [s.name, s]));
  const catalogSet = new Set(catalogSkills);

  const allNames = Array.from(new Set([
    ...localSkills.map(s => s.name),
    ...globalActiveSkills.map(s => s.name),
    ...catalogSkills
  ])).sort();

  const result: EffectiveSkillInfo[] = [];

  for (const name of allNames) {
    const local = localMap.get(name);
    const global = globalMap.get(name);

    const isProjectActive = !!local && !local.isDormant;
    const isGlobalActive = !!global;
    const isDormant = !!local && !!local.isDormant;
    const effectiveActive = isProjectActive || isGlobalActive;

    let scope: SkillScope = 'catalog';
    if (isGlobalActive) {
      scope = 'global';
    } else if (isProjectActive || isDormant) {
      scope = 'project';
    }

    const description = await getSkillDescription(name, workspaceRoot);
    const inCatalog = catalogSet.has(name);

    result.push({
      name,
      scope,
      effectiveActive,
      isProjectActive,
      isGlobalActive,
      isDormant,
      isLink: local ? local.isLink : false,
      inCatalog,
      needsMigration: isGlobalActive && !global?.owned,
      description
    });
  }

  return result;
}

export async function enableGlobalSkill(skillName: string, workspaceRoot?: string): Promise<OperationResult> {
  if (!isValidSkillName(skillName)) return { success: false, message: 'Invalid skill name.' };
  const home = os.homedir();
  const zcodeSkillsDir = path.join(home, '.zcode', 'skills');
  const claudeSkillsDir = path.join(home, '.claude', 'skills');

  let source = path.join(GLOBAL_CATALOG_SKILLS_DIR, skillName);
  if (!fs.existsSync(source)) {
    source = path.join(GLOBAL_SKILLS_DIR, skillName);
  }
  if (!fs.existsSync(path.join(source, 'SKILL.md'))) {
    const cSource = path.join(claudeSkillsDir, skillName);
    const zSource = path.join(zcodeSkillsDir, skillName);
    if (fs.existsSync(path.join(cSource, 'SKILL.md'))) {
      await syncSkillToCatalog(cSource, skillName);
      source = path.join(GLOBAL_CATALOG_SKILLS_DIR, skillName);
    } else if (fs.existsSync(path.join(zSource, 'SKILL.md'))) {
      await syncSkillToCatalog(zSource, skillName);
      source = path.join(GLOBAL_CATALOG_SKILLS_DIR, skillName);
    }
  }

  if (!fs.existsSync(path.join(source, 'SKILL.md'))) {
    return { success: false, message: `Skill "${skillName}" not found in catalog.` };
  }

  const sourceAlias = path.join(source, 'SKILL.md');
  source = await fsp.realpath(source);
  let zcodeRaw: string | undefined;
  let zcodeConfig: any;
  try {
    if (fs.existsSync(GLOBAL_ZCODE_CONFIG)) {
      zcodeRaw = await fsp.readFile(GLOBAL_ZCODE_CONFIG, 'utf8');
      zcodeConfig = JSON.parse(zcodeRaw);
      if (!zcodeConfig || typeof zcodeConfig !== 'object' || Array.isArray(zcodeConfig)) throw new Error('Expected configuration object');
      if (zcodeConfig.skills && (typeof zcodeConfig.skills !== 'object' || Array.isArray(zcodeConfig.skills))) throw new Error('Expected skills object');
    }
  } catch (error: any) { return { success: false, message: `Invalid ZCode config: ${error.message}` }; }
  const roots = globalSkillRoots();
  const targets = [...new Set(roots.map(root => path.join(root, skillName)))];
  // Physical user folders are not disposable adapters. Require explicit migration.
  for (const target of targets) {
    const stat = await fsp.lstat(target).catch(() => null);
    if (stat && !stat.isSymbolicLink()) return physicalCopyResult(skillName, target);
  }
  for (const root of roots) await fsp.mkdir(root, { recursive: true });

  let freebuffNote = '';
  try {
    for (const target of targets) {
      const stat = await fsp.lstat(target).catch(() => null);
      if (stat) {
        if (stat.isSymbolicLink()) {
          const currentLink = await fsp.readlink(target).catch(() => '');
          if (currentLink === source) continue;
          await fsp.unlink(target);
        }

      }
      await fsp.symlink(source, target);
    }
    if (zcodeRaw !== undefined) {
      const raw = zcodeRaw;
      const config = zcodeConfig;
      if (config.skills) {
        const paths = new Set(targets.map(target => path.join(target, 'SKILL.md')));
        paths.add(sourceAlias);
        paths.add(path.join(source, 'SKILL.md'));
        paths.add(await fsp.realpath(path.join(source, 'SKILL.md')));
        for (const key of Object.keys(config.skills)) {
          if (paths.has(key) && config.skills[key] && typeof config.skills[key] === 'object') delete config.skills[key].enable;
        }
        const updated = JSON.stringify(config, null, 2) + '\n';
        if (updated !== raw) await fsp.writeFile(GLOBAL_ZCODE_CONFIG, updated);
      }
    }
    const freebuffWorkspace = !!workspaceRoot && isFreebuffWorkspace(workspaceRoot);
    if (workspaceRoot) {
      const local = path.join(workspaceRoot, '.agents', 'skills', skillName);
      const stat = await fsp.lstat(local).catch(() => null);
      // ZCode deduplicates canonical files before filtering user/workspace scope.
      // Remove only an identical project symlink; private physical copies remain.
      if (stat?.isSymbolicLink()) {
        if (await fsp.realpath(local).catch(() => null) === source) await fsp.unlink(local);
      } else if (stat?.isDirectory()) {
        // A manager-installed copy is regenerable. Removing it keeps the skill from loading through
        // both the global and project roots. A copy the user edited stays private and is kept.
        const projection = await inspectSkillProjection(local);
        // Freebuff reads project scope only, so there the project copy is the global carrier:
        // deleting it would turn a global ON into nothing at all.
        const keepForFreebuff = freebuffWorkspace && projection.marker?.origin === 'global';
        if (!keepForFreebuff && projection.marker && projection.state !== 'edited' && projection.state !== 'orphaned') {
          await fsp.rm(local, { recursive: true, force: true });
        }
      }
      if (freebuffWorkspace) {
        await syncFreebuffGlobalSkills(path.resolve(workspaceRoot));
        freebuffNote = ' Projected into this Freebuff workspace, which resolves project-scope skills only.';
      }
    }
    return { success: true, message: `Skill "${skillName}" enabled globally across supported harnesses.${freebuffNote}` };
  } catch (err: any) {
    return { success: false, message: `Failed to enable global skill: ${err.message}` };
  }
}

export async function disableGlobalSkill(skillName: string): Promise<OperationResult> {
  if (!isValidSkillName(skillName)) return { success: false, message: 'Invalid skill name.' };
  const targets = globalSkillRoots().map(root => path.join(root, skillName));
  for (const target of targets) {
    const stat = await fsp.lstat(target).catch(() => null);
    if (stat && !stat.isSymbolicLink()) return physicalCopyResult(skillName, target);
  }
  let disabledAny = false;
  const seen = new Set<string>();
  try {
    for (const target of targets) {
      // Root adapters can alias the same directory.
      const parent = await fsp.realpath(path.dirname(target)).catch(() => path.dirname(target));
      const key = path.join(parent, skillName);
      if (seen.has(key)) continue;
      seen.add(key);
      if (await fsp.lstat(target).catch(() => null)) {
        await fsp.unlink(target);
        disabledAny = true;
      }
    }
    return { success: disabledAny, message: disabledAny ? `Skill "${skillName}" disabled globally.` : 'Skill was not globally active.' };
  } catch (error: any) {
    return { success: false, message: `Failed to disable global skill: ${error.message}` };
  }
}
/** A hand-made folder is the owner's declaration: report the fix instead of deleting it. */
function physicalCopyResult(skillName: string, target: string): OperationResult {
  return {
    success: false,
    requiresMigration: true,
    message: `Skill "${skillName}" is a physical folder (${target}) the manager does not own; run 'harness skill global adopt ${skillName}' to move it into the catalog first.`
  };
}

/** Physical (non-symlink) skill folders under the native global roots, de-duplicated by real path. */
async function physicalGlobalCopies(skillName: string): Promise<string[]> {
  const copies: string[] = [];
  const seen = new Set<string>();
  for (const root of globalSkillRoots()) {
    const target = path.join(root, skillName);
    const stat = await fsp.lstat(target).catch(() => null);
    if (!stat || stat.isSymbolicLink()) continue;
    if (!fs.existsSync(path.join(target, 'SKILL.md'))) continue;
    const real = await fsp.realpath(target).catch(() => target);
    // A root that aliases the catalog must never be treated as a migration source.
    if (real === GLOBAL_CATALOG_SKILLS_DIR || real.startsWith(GLOBAL_CATALOG_SKILLS_DIR + path.sep)) continue;
    if (seen.has(real)) continue;
    seen.add(real);
    copies.push(target);
  }
  return copies;
}

/**
 * Preserves the catalog copy before it is replaced. Backups live outside the catalog skills
 * folder so they never surface as installable skills.
 */
async function backupCatalogCopy(skillName: string, catalogTarget: string): Promise<string | null> {
  if (!fs.existsSync(catalogTarget)) return null;
  try {
    const backupDir = path.join(GLOBAL_CATALOG_DIR, '.backups', 'skills');
    await fsp.mkdir(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(backupDir, `${skillName}-${stamp}`);
    await fsp.cp(catalogTarget, dest, { recursive: true, dereference: true });
    return dest;
  } catch {
    return null;
  }
}

/**
 * Explicit migration for a physical global skill: its content becomes the catalog copy and the
 * hand-made folders are removed, so the manager owns the resource and can toggle it from now on.
 */
export async function adoptGlobalSkill(skillName: string): Promise<OperationResult> {
  if (!isValidSkillName(skillName)) return { success: false, message: 'Invalid skill name.' };
  const copies = await physicalGlobalCopies(skillName);
  if (copies.length === 0) {
    return { success: false, message: `Skill "${skillName}" has no physical global copy; nothing to migrate.` };
  }

  // Harness roots are scanned once per session, so the most recently edited copy is the live one.
  let source = copies[0];
  let newest = 0;
  for (const copy of copies) {
    const stat = await fsp.stat(path.join(copy, 'SKILL.md')).catch(() => null);
    if (stat && stat.mtimeMs >= newest) {
      newest = stat.mtimeMs;
      source = copy;
    }
  }

  const catalogTarget = path.join(GLOBAL_CATALOG_SKILLS_DIR, skillName);
  const backup = await backupCatalogCopy(skillName, catalogTarget);
  try {
    await fsp.rm(catalogTarget, { recursive: true, force: true });
    await fsp.mkdir(GLOBAL_CATALOG_SKILLS_DIR, { recursive: true });
    await fsp.cp(source, catalogTarget, { recursive: true, dereference: true });
    await ensureSkillInvocable(catalogTarget);
  } catch (error: any) {
    return { success: false, message: `Failed to adopt skill "${skillName}" into the catalog: ${error.message}` };
  }

  const removed: string[] = [];
  try {
    for (const copy of copies) {
      await fsp.rm(copy, { recursive: true, force: true });
      removed.push(copy);
    }
  } catch (error: any) {
    return {
      success: false,
      message: `Catalog now holds "${skillName}" but a physical copy could not be removed: ${error.message}. Remove ${removed.length ? removed.join(', ') : 'the remaining folders'} manually.`
    };
  }

  const backupNote = backup ? ` Previous catalog copy backed up to ${backup}.` : '';
  return {
    success: true,
    message: `Migrated "${skillName}" into the catalog from ${source} and removed ${removed.length} physical global cop${removed.length === 1 ? 'y' : 'ies'}. It no longer loads globally; switch it on to project managed links.${backupNote}`
  };
}
