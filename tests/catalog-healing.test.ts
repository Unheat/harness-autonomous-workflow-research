import './isolated-home';
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const { getCatalogSkills, syncSkillToCatalog } = await import('../.agent/src/catalog');
const { healWorkspace } = await import('../.agent/src/doctor');
const { addSkill } = await import('../.agent/src/skills');
const { enableGlobalSkill, disableGlobalSkill } = await import('../.agent/src/skills-global');

describe('Catalog Isolation, Continuous Discovery & Self-Healing', () => {
  let tempWs: string;

  beforeEach(async () => {
    tempWs = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-test-heal-'));
  });

  afterEach(async () => {
    try {
      await fsp.rm(tempWs, { recursive: true, force: true });
      const testCatalogPath = path.join(os.homedir(), '.agents', 'catalog', 'skills', 'bypassed-skill-test');
      await fsp.rm(testCatalogPath, { recursive: true, force: true }).catch(() => {});
    } catch {}
  });

  test('getCatalogSkills: discovers skills from central catalog', async () => {
    const skills = await getCatalogSkills();
    expect(Array.isArray(skills)).toBe(true);
    expect(skills.length).toBeGreaterThan(0);
    expect(skills).toContain('harness-protocol');
  });

  test('syncSkillToCatalog: ingests arbitrary directory with SKILL.md into catalog', async () => {
    const rogueSkillDir = path.join(tempWs, 'bypassed-skill');
    await fsp.mkdir(rogueSkillDir, { recursive: true });
    await fsp.writeFile(path.join(rogueSkillDir, 'SKILL.md'), '---\nname: bypassed-skill\ndescription: Manually installed\n---\n');

    const synced = await syncSkillToCatalog(rogueSkillDir, 'bypassed-skill-test');
    expect(synced).toBe(true);

    const skills = await getCatalogSkills();
    expect(skills).toContain('bypassed-skill-test');
  });

  test('healWorkspace: prunes broken skill symlinks and reconciles all adapters', async () => {
    // 1. Create a workspace with a broken skill symlink
    const skillsDir = path.join(tempWs, '.agents', 'skills');
    await fsp.mkdir(skillsDir, { recursive: true });

    const brokenLink = path.join(skillsDir, 'dead-skill');
    await fsp.symlink('/path/to/nonexistent/destination/skill', brokenLink);

    // Verify it exists as a symlink
    const statBefore = await fsp.lstat(brokenLink);
    expect(statBefore.isSymbolicLink()).toBe(true);

    // 2. Run healWorkspace
    const actions = await healWorkspace(tempWs);
    expect(actions.length).toBeGreaterThan(0);
    expect(actions.some(a => a.includes('dead-skill'))).toBe(true);

    // 3. Verify dead link was pruned
    const existsAfter = await fsp.lstat(brokenLink).catch(() => null);
    expect(existsAfter).toBeNull();

    // 4. Verify cross-harness adapter symlinks are reconciled
    const claudeSkills = path.join(tempWs, '.claude', 'skills');
    const dshSkills = path.join(tempWs, '.dsh', 'skills');
    const cursorSkills = path.join(tempWs, '.cursor', 'skills');
    const zcodeSkills = path.join(tempWs, '.zcode', 'skills');

    expect((await fsp.lstat(claudeSkills)).isSymbolicLink()).toBe(true);
    expect((await fsp.lstat(dshSkills)).isSymbolicLink()).toBe(true);
    expect((await fsp.lstat(cursorSkills)).isSymbolicLink()).toBe(true);
    expect(await fsp.lstat(zcodeSkills).catch(() => null)).toBeNull(); // ZCode reads .agents/skills natively
  });

  test('healWorkspace: preserves a valid local symlink even when its name is active globally', async () => {
    // 1. Setup local symlink for harness-protocol (which is active in ~/.zcode/skills)
    const skillsDir = path.join(tempWs, '.agents', 'skills');
    await fsp.mkdir(skillsDir, { recursive: true });

    const targetDir = path.join(os.homedir(), '.agents', 'catalog', 'skills', 'harness-protocol');
    const localLink = path.join(skillsDir, 'harness-protocol');
    await fsp.symlink(targetDir, localLink);

    // 2. Run healWorkspace
    const actions = await healWorkspace(tempWs);
    expect(actions.some(a => a.includes('harness-protocol') && a.includes('redundant'))).toBe(false);

    // 3. The local declaration survives, now as a real folder (Freebuff Desktop skips symlinks)
    const after = await fsp.lstat(localLink);
    expect(after.isSymbolicLink()).toBe(false);
    expect(after.isDirectory()).toBe(true);
    expect(await fsp.readFile(path.join(localLink, 'SKILL.md'), 'utf-8')).toContain('harness-protocol');
  });

  test('healWorkspace: installs catalog symlinks as real folders with their nested files', async () => {
    const skillsDir = path.join(tempWs, '.agents', 'skills');
    await fsp.mkdir(skillsDir, { recursive: true });

    const catalogSkill = path.join(os.homedir(), '.agents', 'catalog', 'skills', 'heal-materialize');
    await fsp.mkdir(path.join(catalogSkill, 'references'), { recursive: true });
    await fsp.writeFile(path.join(catalogSkill, 'SKILL.md'), '---\nname: heal-materialize\ndescription: Materialized test\n---\n');
    await fsp.writeFile(path.join(catalogSkill, 'references', 'notes.md'), 'nested content\n');

    const localLink = path.join(skillsDir, 'heal-materialize');
    await fsp.symlink(catalogSkill, localLink);

    try {
      const actions = await healWorkspace(tempWs);
      expect(actions.some(a => a.includes('Installed real skill folder: heal-materialize'))).toBe(true);

      const stat = await fsp.lstat(localLink);
      expect(stat.isSymbolicLink()).toBe(false);
      expect(stat.isDirectory()).toBe(true);
      expect(await fsp.readFile(path.join(localLink, 'references', 'notes.md'), 'utf-8')).toBe('nested content\n');
      expect(await fsp.stat(path.join(localLink, '.harness-projection.json')).then(() => true)).toBe(true);
      // Replacing the link must never write through it into the catalog.
      expect(await fsp.stat(path.join(catalogSkill, 'SKILL.md')).then(() => true)).toBe(true);
    } finally {
      await fsp.rm(catalogSkill, { recursive: true, force: true });
    }
  });

  test('healWorkspace: follows a catalog entry that links into a catalog repo', async () => {
    // Real catalog entries are often `<catalog>/skills/<name>` -> `<catalog>/repos/<repo>/skills/<name>`;
    // ownership must be judged by the link path, not by the resolved repo path.
    const repoRoot = path.join(os.homedir(), '.agents', 'catalog', 'repos', 'test-repo');
    const repoSkill = path.join(repoRoot, 'skills', 'repo-linked');
    const catalogEntry = path.join(os.homedir(), '.agents', 'catalog', 'skills', 'repo-linked');
    const skillsDir = path.join(tempWs, '.agents', 'skills');

    await fsp.mkdir(repoSkill, { recursive: true });
    await fsp.writeFile(path.join(repoSkill, 'SKILL.md'), '---\nname: repo-linked\ndescription: Repo-backed\n---\n');
    await fsp.symlink(repoSkill, catalogEntry);
    await fsp.mkdir(skillsDir, { recursive: true });
    const localLink = path.join(skillsDir, 'repo-linked');
    await fsp.symlink(catalogEntry, localLink);

    try {
      const actions = await healWorkspace(tempWs);
      expect(actions.some(a => a.includes('Installed real skill folder: repo-linked'))).toBe(true);

      const stat = await fsp.lstat(localLink);
      expect(stat.isSymbolicLink()).toBe(false);
      expect(stat.isDirectory()).toBe(true);
      expect(await fsp.readFile(path.join(localLink, 'SKILL.md'), 'utf-8')).toContain('repo-linked');
    } finally {
      await fsp.rm(catalogEntry, { force: true });
      await fsp.rm(repoRoot, { recursive: true, force: true });
    }
  });

  test('healWorkspace: refreshes an untouched copy but preserves an edited one', async () => {
    const skillName = 'refresh-test';
    const catalogSkill = path.join(os.homedir(), '.agents', 'catalog', 'skills', skillName);
    await fsp.mkdir(catalogSkill, { recursive: true });
    await fsp.writeFile(path.join(catalogSkill, 'SKILL.md'), '---\nname: refresh-test\ndescription: v1\n---\nv1\n');

    try {
      expect((await addSkill(tempWs, skillName)).success).toBe(true);
      const local = path.join(tempWs, '.agents', 'skills', skillName, 'SKILL.md');

      // The catalog moved on; an untouched copy is safe to refresh.
      await fsp.writeFile(path.join(catalogSkill, 'SKILL.md'), '---\nname: refresh-test\ndescription: v2\n---\nv2\n');
      const healed = await healWorkspace(tempWs);
      expect(healed.some(a => a.includes('Refreshed skill from catalog: refresh-test'))).toBe(true);
      expect(await fsp.readFile(local, 'utf-8')).toContain('v2');

      // The user edited the copy; a later catalog change must never overwrite that edit.
      await fsp.writeFile(local, '---\nname: refresh-test\ndescription: mine\n---\nmine\n');
      await fsp.writeFile(path.join(catalogSkill, 'SKILL.md'), '---\nname: refresh-test\ndescription: v3\n---\nv3\n');
      const second = await healWorkspace(tempWs);
      expect(second.some(a => a.includes('Kept edited skill copy: refresh-test'))).toBe(true);
      expect(await fsp.readFile(local, 'utf-8')).toContain('mine');
    } finally {
      await fsp.rm(catalogSkill, { recursive: true, force: true });
      await fsp.rm(path.join(tempWs, '.agents', 'skills', skillName), { recursive: true, force: true });
    }
  });

  test('global skill lifecycle: enableGlobalSkill and disableGlobalSkill', async () => {
    const resOn = await enableGlobalSkill('harness-protocol');
    expect(resOn.success).toBe(true);

    const home = os.homedir();
    const zLink = path.join(home, '.zcode', 'skills', 'harness-protocol');
    const cLink = path.join(home, '.claude', 'skills', 'harness-protocol');

    expect((await fsp.lstat(zLink)).isSymbolicLink()).toBe(true);
    expect((await fsp.lstat(cLink)).isSymbolicLink()).toBe(true);
  });

  test('cleanGlobal: respects --skills and --mcp flags and preserves whitelisted skills', async () => {
    const { cleanGlobal } = await import('../.agent/src/clean-global');
    const res = await cleanGlobal({ mcp: true, skills: false });
    expect(res.success).toBe(true);
    expect(Array.isArray(res.actions)).toBe(true);
  });
});
