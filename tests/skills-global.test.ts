import './isolated-home';
import { describe, test, expect } from 'bun:test';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const { listGlobalActiveSkills, getEffectiveSkillsList, enableGlobalSkill, disableGlobalSkill } = await import('../.agent/src/skills-global');
const { createLocalSkill, removeSkill, addSkill } = await import('../.agent/src/skills');
const { GLOBAL_CATALOG_SKILLS_DIR } = await import('../.agent/src/config');

describe('Skills Global & Scope Engine', () => {
  test('listGlobalActiveSkills: discovers global user skills', async () => {
    const globals = await listGlobalActiveSkills();
    expect(Array.isArray(globals)).toBe(true);
    // At minimum harness-protocol is in ~/.zcode/skills/
    const hasHarnessProtocol = globals.some(g => g.name === 'harness-protocol');
    expect(hasHarnessProtocol).toBe(true);
  });

  test('getEffectiveSkillsList: distinguishes Global, Project, and Catalog scopes', async () => {
    const tmpWs = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-test-skills-eff-'));

    try {
      // 1. Create a project-private skill
      await createLocalSkill(tmpWs, 'my-scoped-project-skill', 'Exclusive to project');

      const list1 = await getEffectiveSkillsList(tmpWs);

      // Check project skill
      const projectSkill = list1.find(s => s.name === 'my-scoped-project-skill');
      expect(projectSkill).toBeDefined();
      expect(projectSkill!.scope).toBe('project');
      expect(projectSkill!.isProjectActive).toBe(true);
      expect(projectSkill!.effectiveActive).toBe(true);
      expect(projectSkill!.isGlobalActive).toBe(false);

      // Check global skill
      const globalSkill = list1.find(s => s.name === 'harness-protocol');
      expect(globalSkill).toBeDefined();
      expect(globalSkill!.scope).toBe('global');
      expect(globalSkill!.isGlobalActive).toBe(true);
      expect(globalSkill!.effectiveActive).toBe(true);

      // 2. Move project skill to dormant
      await removeSkill(tmpWs, 'my-scoped-project-skill');
      const list2 = await getEffectiveSkillsList(tmpWs);
      const dormantSkill = list2.find(s => s.name === 'my-scoped-project-skill');
      expect(dormantSkill).toBeDefined();
      expect(dormantSkill!.scope).toBe('project');
      expect(dormantSkill!.isDormant).toBe(true);
      expect(dormantSkill!.effectiveActive).toBe(false);

      // 3. Re-enable project skill
      await addSkill(tmpWs, 'my-scoped-project-skill');
      const list3 = await getEffectiveSkillsList(tmpWs);
      const reenabledSkill = list3.find(s => s.name === 'my-scoped-project-skill');
      expect(reenabledSkill!.effectiveActive).toBe(true);
      expect(reenabledSkill!.isDormant).toBe(false);
    } finally {
      await fsp.rm(tmpWs, { recursive: true, force: true });
    }
  });

  test('getEffectiveSkillsList: a stale dormant copy never shadows an active skill', async () => {
    const tmpWs = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-test-skills-shadow-'));

    try {
      await createLocalSkill(tmpWs, 'shadowed-skill', 'Active copy');
      const dormantDir = path.join(tmpWs, '.agents', 'dormant', 'shadowed-skill');
      await fsp.mkdir(dormantDir, { recursive: true });
      await fsp.writeFile(path.join(dormantDir, 'SKILL.md'), '---\nname: shadowed-skill\n---\nStale copy\n');

      const list = await getEffectiveSkillsList(tmpWs);
      const entries = list.filter(s => s.name === 'shadowed-skill');
      expect(entries.length).toBe(1);
      expect(entries[0].isDormant).toBe(false);
      expect(entries[0].isProjectActive).toBe(true);
      expect(entries[0].effectiveActive).toBe(true);
    } finally {
      await fsp.rm(tmpWs, { recursive: true, force: true });
    }
  });

  test('enableGlobalSkill: drops an untouched project copy but keeps an edited one', async () => {
    const tmpWs = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-test-skills-global-dedupe-'));
    const catalogSkill = path.join(GLOBAL_CATALOG_SKILLS_DIR, 'global-dedupe-test');

    try {
      await fsp.mkdir(catalogSkill, { recursive: true });
      await fsp.writeFile(path.join(catalogSkill, 'SKILL.md'), '---\nname: global-dedupe-test\ndescription: x\n---\n');
      expect((await addSkill(tmpWs, 'global-dedupe-test')).success).toBe(true);

      const local = path.join(tmpWs, '.agents', 'skills', 'global-dedupe-test');
      expect(await fsp.stat(local).then(() => true)).toBe(true);

      // Untouched projection: enabling it globally removes the project copy (no double injection).
      expect((await enableGlobalSkill('global-dedupe-test', tmpWs)).success).toBe(true);
      expect(await fsp.stat(local).then(() => true).catch(() => false)).toBe(false);

      // Edited projection: disable global, reinstall, edit, enable again -> the user's copy survives.
      await disableGlobalSkill('global-dedupe-test');
      expect((await addSkill(tmpWs, 'global-dedupe-test')).success).toBe(true);
      await fsp.writeFile(path.join(local, 'SKILL.md'), '---\nname: global-dedupe-test\ndescription: mine\n---\nmine\n');
      await enableGlobalSkill('global-dedupe-test', tmpWs);
      expect(await fsp.readFile(path.join(local, 'SKILL.md'), 'utf-8')).toContain('mine');
    } finally {
      await disableGlobalSkill('global-dedupe-test').catch(() => {});
      await fsp.rm(catalogSkill, { recursive: true, force: true });
      await fsp.rm(tmpWs, { recursive: true, force: true });
    }
  });
});
