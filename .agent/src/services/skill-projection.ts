import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { FREEBUFF_PROJECT_DIR, GLOBAL_CATALOG_SKILLS_DIR, GLOBAL_SKILLS_DIR } from '../config';
import { getWorkspacePaths } from '../workspace';
import { globalSkillRoots, isValidSkillName } from '../skill-paths';
import { ensureSkillInvocable } from '../catalog';

/**
 * Real skill folders instead of symlinks.
 *
 * Catalog activation used to symlink `.agents/skills/<name>` at
 * `~/.agents/catalog/skills/<name>`. Harnesses that follow links (Claude Code, Codex, the
 * Freebuff CLI) read that fine, but Freebuff Desktop indexes only physical directories, so
 * every symlinked skill silently vanished from its `/skills` menu. A workspace folder with the
 * bytes in it is the only shape every harness can read, so activation installs a copy and this
 * marker records where it came from. The marker is what lets removal delete the copy (the
 * catalog stays the owner) instead of stashing it in `.agents/dormant`.
 *
 * `origin: 'global'` covers the opposite direction: Freebuff resolves project-scope skills only
 * (`resolveSkillsDirs` never includes the home roots, and `includeHomeSkills` defaults to false),
 * so a user-scope skill has no carrier there unless the workspace holds a copy of it.
 */
export const SKILL_PROJECTION_MARKER = '.harness-projection.json';

/** VCS/tooling plumbing is not part of a skill; a projection must never become a second repo. */
const SKIP_ENTRIES = new Set(['.git', 'node_modules']);

export type SkillProjectionOrigin = 'catalog' | 'global';

export interface SkillProjection {
  version: 1;
  /** `catalog` = installed from the machine catalog; `global` = mirror of user scope. */
  origin: SkillProjectionOrigin;
  name: string;
  syncedAt: string;
  /** Hash of the bytes installed; absent on markers written before hash tracking. */
  contentHash?: string;
}

export type ProjectionState = 'current' | 'stale' | 'edited' | 'legacy' | 'orphaned';

/** Canonical form: on macOS `/var` resolves to `/private/var`, and a temp HOME hits exactly that. */
function canonicalPath(candidate: string): string {
  try {
    return fs.realpathSync(candidate);
  } catch {
    return path.resolve(candidate);
  }
}

/**
 * Canonical form that follows parent directories but not the entry itself: a catalog skill may be
 * `~/.agents/catalog/skills/<name>` -> `~/.agents/catalog/repos/<repo>/skills/<name>`, and the
 * entry is still catalog-owned. Resolving the entry would escape the catalog root.
 */
function canonicalEntry(candidate: string): string {
  const abs = path.resolve(candidate);
  return path.join(canonicalPath(path.dirname(abs)), path.basename(abs));
}

/** True when `candidate` is a path inside the machine catalog (a catalog skill declaration). */
export function isCatalogSkillDir(candidate: string): boolean {
  const resolved = canonicalEntry(candidate);
  return [GLOBAL_CATALOG_SKILLS_DIR, GLOBAL_SKILLS_DIR].some(root => {
    const base = canonicalPath(root);
    return resolved !== base && resolved.startsWith(base + path.sep);
  });
}

/** Reads the origin marker of a workspace skill folder, or null for a project-private folder. */
export async function readSkillProjection(skillDir: string): Promise<SkillProjection | null> {
  try {
    const raw = await fsp.readFile(path.join(skillDir, SKILL_PROJECTION_MARKER), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<SkillProjection>;
    if (parsed.version !== 1 || (parsed.origin !== 'catalog' && parsed.origin !== 'global')) return null;
    // The name must match the folder: a copied marker never claims a different skill.
    if (parsed.name !== path.basename(skillDir)) return null;
    return parsed as SkillProjection;
  } catch {
    return null;
  }
}

/** Canonical hash of a skill tree, used to tell an untouched copy from a user-edited one. */
export async function hashSkillTree(dir: string, prefix = ''): Promise<string> {
  const hash = createHash('sha256');
  await addTreeToHash(dir, prefix, hash);
  return hash.digest('hex');
}

async function addTreeToHash(dir: string, prefix: string, hash: ReturnType<typeof createHash>): Promise<void> {
  const entries = (await fsp.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    // The marker is manager state, not skill content: including it would make every copy
    // compare as edited against its own source.
    if (SKIP_ENTRIES.has(entry.name) || entry.name === SKILL_PROJECTION_MARKER) continue;
    const full = path.join(dir, entry.name);
    const stat = await fsp.stat(full).catch(() => null);
    if (!stat) continue;
    if (stat.isDirectory()) {
      hash.update(`dir:${prefix}${entry.name}\n`);
      await addTreeToHash(full, `${prefix}${entry.name}/`, hash);
    } else if (stat.isFile()) {
      hash.update(`file:${prefix}${entry.name}\n`);
      hash.update(await fsp.readFile(full));
    }
  }
}

/** The catalog folder a projection name installs from, if the machine still has it. */
export function catalogSourceFor(name: string): string | null {
  for (const root of [GLOBAL_CATALOG_SKILLS_DIR, GLOBAL_SKILLS_DIR]) {
    const candidate = path.join(root, name);
    if (fs.existsSync(path.join(candidate, 'SKILL.md'))) return candidate;
  }
  return null;
}

/**
 * The user-scope folder a `global` projection mirrors, if the skill is still enabled globally.
 * Registration order is the manager's own (`globalSkillRoots`), and a symlinked root entry is
 * resolved so the copy is made from the bytes the user actually has.
 */
export function globalSkillSourceFor(name: string): string | null {
  for (const root of globalSkillRoots()) {
    const candidate = path.join(root, name);
    if (!fs.existsSync(path.join(candidate, 'SKILL.md'))) continue;
    try {
      return fs.realpathSync(candidate);
    } catch {
      return candidate;
    }
  }
  return null;
}

/**
 * Compares a projection with both its installed baseline and the catalog.
 * - `stale`: untouched since install, but the catalog changed — safe to refresh.
 * - `edited`: the workspace copy changed — never overwritten, it is now the user's.
 * - `orphaned`: the catalog source disappeared.
 */
export async function inspectSkillProjection(skillDir: string): Promise<{
  state: ProjectionState; source: string | null; marker: SkillProjection | null;
}> {
  const marker = await readSkillProjection(skillDir);
  if (!marker) return { state: 'orphaned', source: null, marker: null };
  const resolveSource = () => marker.origin === 'global' ? globalSkillSourceFor(marker.name) : catalogSourceFor(marker.name);

  // The bytes are checked before the source is resolved: a copy the user edited is theirs whatever
  // happened upstream, so a vanished source must never report it as an orphan and get it deleted.
  if (marker.contentHash) {
    const currentHash = await hashSkillTree(skillDir);
    if (currentHash !== marker.contentHash) return { state: 'edited', source: resolveSource(), marker };
  }

  const source = resolveSource();
  if (!source) return { state: 'orphaned', source: null, marker };
  if (!marker.contentHash) return { state: 'legacy', source, marker };

  const sourceHash = await hashSkillTree(source);
  return { state: sourceHash === marker.contentHash ? 'current' : 'stale', source, marker };
}

async function copySkillTree(sourceDir: string, targetDir: string): Promise<void> {
  await fsp.mkdir(targetDir, { recursive: true });
  const entries = await fsp.readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_ENTRIES.has(entry.name)) continue;
    const from = path.join(sourceDir, entry.name);
    const to = path.join(targetDir, entry.name);
    // stat() follows links inside a skill: the projection must not depend on any link at all.
    const stat = await fsp.stat(from).catch(() => null);
    if (!stat) continue;
    if (stat.isDirectory()) await copySkillTree(from, to);
    else if (stat.isFile()) await fsp.copyFile(from, to);
  }
}

/**
 * Installs `sourceDir` as a real folder at `targetDir`, atomically and with its origin marker.
 * Any existing entry at `targetDir` (a legacy symlink or a stale copy) is replaced, never written
 * through: removing a symlink removes the link, not the catalog folder it points at.
 */
export async function materializeSkill(
  sourceDir: string,
  targetDir: string,
  name: string,
  origin: SkillProjectionOrigin = 'catalog'
): Promise<void> {
  // Sanitize the source rather than the copy: a sanitized copy would differ from the catalog
  // bytes and read as user-edited on the next inspection.
  await ensureSkillInvocable(sourceDir);
  const contentHash = await hashSkillTree(sourceDir);
  const tempDir = path.join(path.dirname(targetDir), `.${name}.projection-${process.pid}`);
  await fsp.rm(tempDir, { recursive: true, force: true });
  try {
    await copySkillTree(sourceDir, tempDir);
    const marker: SkillProjection = {
      version: 1,
      origin,
      name,
      syncedAt: new Date().toISOString(),
      contentHash
    };
    await fsp.writeFile(
      path.join(tempDir, SKILL_PROJECTION_MARKER),
      JSON.stringify(marker, null, 2) + '\n',
      'utf-8'
    );
    await fsp.rm(targetDir, { recursive: true, force: true });
    await fsp.rename(tempDir, targetDir);
  } catch (err) {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

/**
 * Repairs `.agents/skills`: prunes dead links, sanitizes invocation policy, and replaces catalog
 * symlinks with real folders. Symlinks to non-catalog folders are declarations the manager does
 * not own, so they are left alone (and reported by `listSymlinkedCatalogSkills` only when they
 * point into the catalog).
 */
export async function reconcileSkillFolders(workspaceRoot: string): Promise<string[]> {
  const { skillsDir } = getWorkspacePaths(workspaceRoot);
  const entries = await fsp.readdir(skillsDir, { withFileTypes: true }).catch(() => []);
  const actions: string[] = [];

  for (const entry of entries) {
    const full = path.join(skillsDir, entry.name);
    if (entry.isSymbolicLink()) {
      if (!fs.existsSync(full)) {
        await fsp.unlink(full).catch(() => {});
        actions.push(`Pruned dead skill link: ${entry.name}`);
        continue;
      }
      // Ownership is the link target (the catalog declaration); content may resolve into a repo.
      const declared = await fsp.readlink(full)
        .then(link => path.resolve(path.dirname(full), link))
        .catch(() => null);
      if (!declared || !isCatalogSkillDir(declared)) continue;
      const target = await fsp.realpath(full).catch(() => null);
      if (!target) continue;
      try {
        await materializeSkill(target, full, entry.name);
        actions.push(`Installed real skill folder: ${entry.name} (harnesses that skip symlinks can read it)`);
      } catch (err: any) {
        actions.push(`Failed to install ${entry.name} as a real folder: ${err.message}`);
      }
    } else if (entry.isDirectory()) {
      const inspection = await inspectSkillProjection(full);
      if (inspection.marker) {
        if ((inspection.state === 'stale' || inspection.state === 'legacy') && inspection.source) {
          await materializeSkill(inspection.source, full, entry.name, inspection.marker.origin);
          actions.push(inspection.state === 'legacy'
            ? `Recorded projection baseline: ${entry.name}`
            : `Refreshed skill from catalog: ${entry.name}`);
        } else if (inspection.state === 'edited') {
          // The copy no longer matches what was installed: it is the user's now, never overwrite it.
          actions.push(`Kept edited skill copy: ${entry.name} (remove and re-add to reset it to the catalog)`);
        } else if (inspection.state === 'orphaned') {
          actions.push(`Kept skill copy with no catalog source: ${entry.name}`);
        }
        continue;
      }
      if (await ensureSkillInvocable(full)) {
        actions.push(`Sanitized skill invocation policy: ${entry.name}`);
      }
    }
  }

  return actions;
}

/**
 * Untouched projected copies whose catalog source changed (and legacy copies without a baseline).
 * `harness heal` refreshes these; edited copies are deliberately excluded. Read-only.
 */
export async function listStaleSkillProjections(workspaceRoot: string): Promise<string[]> {
  const { skillsDir } = getWorkspacePaths(workspaceRoot);
  const entries = await fsp.readdir(skillsDir, { withFileTypes: true }).catch(() => []);
  const stale: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const inspection = await inspectSkillProjection(path.join(skillsDir, entry.name));
    if (inspection.marker && (inspection.state === 'stale' || inspection.state === 'legacy')) {
      stale.push(entry.name);
    }
  }
  return stale.sort((a, b) => a.localeCompare(b));
}

/**
 * Active skills still stored as catalog symlinks. Freebuff Desktop skips these, so the audit
 * reports them and `harness heal` installs real folders instead. Read-only.
 */
export async function listSymlinkedCatalogSkills(workspaceRoot: string): Promise<string[]> {
  const { skillsDir } = getWorkspacePaths(workspaceRoot);
  const entries = await fsp.readdir(skillsDir, { withFileTypes: true }).catch(() => []);
  const linked: string[] = [];
  for (const entry of entries) {
    if (!entry.isSymbolicLink() || !isValidSkillName(entry.name)) continue;
    const full = path.join(skillsDir, entry.name);
    const declared = await fsp.readlink(full)
      .then(link => path.resolve(path.dirname(full), link))
      .catch(() => null);
    if (!declared || !isCatalogSkillDir(declared)) continue;
    const hasSkillFile = await fsp.stat(path.join(declared, 'SKILL.md')).then(() => true).catch(() => false);
    if (hasSkillFile) linked.push(entry.name);
  }
  return linked.sort((a, b) => a.localeCompare(b));
}

/** True when this workspace is opened by Freebuff, so its native reads have to be honoured. */
export function isFreebuffWorkspace(workspaceRoot: string): boolean {
  return fs.existsSync(path.join(workspaceRoot, FREEBUFF_PROJECT_DIR));
}

/** Names of the skills enabled in the manager's user scope, sorted. */
async function globalActiveSkillNames(): Promise<string[]> {
  const names = new Set<string>();
  for (const root of globalSkillRoots()) {
    const entries = await fsp.readdir(root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!isValidSkillName(entry.name)) continue;
      if (!fs.existsSync(path.join(root, entry.name, 'SKILL.md'))) continue;
      names.add(entry.name);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/**
 * Mirrors user scope into a Freebuff workspace as real project-scope skill folders.
 *
 * Freebuff's SDK resolves skills from `{cwd}/.agents/skills` and `{cwd}/.claude/skills` only; the
 * home roots are added only when a host opts into `includeHomeSkills`, and Desktop deliberately
 * leaves it unset. A globally ON skill therefore has no carrier in Freebuff at all, which is the
 * silent "manager says ON, harness loads nothing" divergence the design law forbids. Copying the
 * bytes into the project is the only shape Freebuff can read, and the `origin: 'global'` marker is
 * what lets this function refresh, keep a user-edited copy, and delete the copy once user scope
 * turns the skill off.
 *
 * Project declarations win: an existing entry (any shape) or a dormant copy means this workspace
 * already has an opinion about that skill, so global scope never overwrites it.
 *
 * @param workspaceRoot Absolute workspace path.
 * @returns Actions performed; empty for a workspace Freebuff has never opened.
 */
export async function syncFreebuffGlobalSkills(workspaceRoot: string): Promise<string[]> {
  if (!isFreebuffWorkspace(workspaceRoot)) return [];
  const { skillsDir, dormantSkillsDir } = getWorkspacePaths(workspaceRoot);
  await fsp.mkdir(skillsDir, { recursive: true });
  const actions: string[] = [];
  const present = new Set<string>();

  for (const entry of await fsp.readdir(skillsDir, { withFileTypes: true }).catch(() => [])) {
    present.add(entry.name);
    // A symlink is a declaration the manager does not own; only real folders can be projections.
    if (!entry.isDirectory()) continue;
    const full = path.join(skillsDir, entry.name);
    const marker = await readSkillProjection(full);
    if (marker?.origin !== 'global') continue;

    const inspection = await inspectSkillProjection(full);
    if (inspection.state === 'orphaned') {
      // User scope no longer has it, so the manager reports the skill OFF: the only copy Freebuff
      // could load has to go as well, otherwise OFF and loaded would disagree.
      await fsp.rm(full, { recursive: true, force: true });
      present.delete(entry.name);
      actions.push(`Removed Freebuff projection of ${entry.name} (no longer enabled globally)`);
      continue;
    }
    if (inspection.state === 'edited') {
      actions.push(`Kept edited Freebuff projection: ${entry.name} (remove and re-add to reset it)`);
      continue;
    }
    if (inspection.state !== 'current' && inspection.source) {
      await materializeSkill(inspection.source, full, entry.name, 'global');
      actions.push(`Refreshed Freebuff projection from user scope: ${entry.name}`);
    }
  }

  const dormant = new Set(
    (await fsp.readdir(dormantSkillsDir, { withFileTypes: true }).catch(() => [])).map(entry => entry.name)
  );

  for (const name of await globalActiveSkillNames()) {
    if (present.has(name) || dormant.has(name)) continue;
    const source = globalSkillSourceFor(name);
    if (!source) continue;
    try {
      await materializeSkill(source, path.join(skillsDir, name), name, 'global');
      actions.push(`Projected globally active skill for Freebuff: ${name}`);
    } catch (err: any) {
      actions.push(`Failed to project ${name} for Freebuff: ${err.message}`);
    }
  }

  return actions;
}
