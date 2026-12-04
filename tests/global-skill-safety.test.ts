import './isolated-home';
import { test, expect } from 'bun:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { enableGlobalSkill, disableGlobalSkill, adoptGlobalSkill, getEffectiveSkillsList, listGlobalActiveSkills } from '../.agent/src/skills-global';
import { removeSkill, isSkillActiveGlobally } from '../.agent/src/skills';
import { deleteSkillPermanent } from '../.agent/src/services/skill-service';

const home = os.homedir();
const roots = ['.zcode/skills', '.claude/skills', '.cursor/skills', '.codex/skills', '.dsh/skills', '.agents/skills', '.config/opencode/skills'];
async function skill(dir: string, name: string, body = 'original') {
  await fs.mkdir(path.join(dir, name), { recursive: true });
  await fs.writeFile(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: regression fixture\n---\n${body}`);
}

test('global enable/disable/re-enable projects readable skills to every supported user root', async () => {
  const name = 'parity-fixture';
  await skill(path.join(home, '.agents/catalog/skills'), name);
  expect((await enableGlobalSkill(name)).success).toBe(true);
  for (const root of roots) expect(await fs.readFile(path.join(home, root, name, 'SKILL.md'), 'utf8')).toContain(name);
  expect((await disableGlobalSkill(name)).success).toBe(true);
  for (const root of roots) expect(await fs.lstat(path.join(home, root, name)).catch(() => null)).toBeNull();
  expect((await enableGlobalSkill(name)).success).toBe(true);
  for (const root of roots) expect(await fs.readFile(path.join(home, root, name, 'SKILL.md'), 'utf8')).toContain(name);
  await disableGlobalSkill(name);
});

test('all destructive skill APIs reject dot and traversal before touching sentinel trees', async () => {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'skill-safety-'));
  await skill(path.join(ws, '.agents/skills'), 'sentinel');
  await skill(path.join(home, '.zcode/skills'), 'sentinel');
  for (const invalid of ['.', '..', '../sentinel', 'a/b', 'a\\b', '']) {
    expect((await removeSkill(ws, invalid, true)).success).toBe(false);
    expect((await deleteSkillPermanent(ws, invalid)).success).toBe(false);
    expect((await enableGlobalSkill(invalid)).success).toBe(false);
    expect((await disableGlobalSkill(invalid)).success).toBe(false);
  }
  expect(await fs.readFile(path.join(ws, '.agents/skills/sentinel/SKILL.md'), 'utf8')).toContain('original');
  expect(await fs.readFile(path.join(home, '.zcode/skills/sentinel/SKILL.md'), 'utf8')).toContain('original');
});

test('global toggles preserve divergent physical skill copies rather than overwriting catalog', async () => {
  const name = 'divergent-fixture';
  await skill(path.join(home, '.agents/catalog/skills'), name, 'catalog version');
  await skill(path.join(home, '.zcode/skills'), name, 'private changed version');
  const original = await fs.readFile(path.join(home, '.zcode/skills', name, 'SKILL.md'), 'utf8');
  expect((await enableGlobalSkill(name)).success).toBe(false);
  expect(await fs.readFile(path.join(home, '.zcode/skills', name, 'SKILL.md'), 'utf8')).toBe(original);
  expect((await disableGlobalSkill(name)).success).toBe(false);
  expect(await fs.readFile(path.join(home, '.zcode/skills', name, 'SKILL.md'), 'utf8')).toBe(original);
});

test('adopt migrates a hand-made global skill into the catalog and turns it off', async () => {
  const name = 'adopt-fixture';
  await skill(path.join(home, '.agents/catalog/skills'), name, 'stale catalog version');
  await skill(path.join(home, '.claude/skills'), name, 'newer private version');

  const refused = await disableGlobalSkill(name);
  expect(refused.success).toBe(false);
  expect(refused.requiresMigration).toBe(true);

  const result = await adoptGlobalSkill(name);
  expect(result.success).toBe(true);
  expect(await fs.lstat(path.join(home, '.claude/skills', name)).catch(() => null)).toBeNull();
  expect(await fs.readFile(path.join(home, '.agents/catalog/skills', name, 'SKILL.md'), 'utf8')).toContain('newer private version');
  expect((await listGlobalActiveSkills()).some(s => s.name === name)).toBe(false);

  const backups = await fs.readdir(path.join(home, '.agents/catalog/.backups/skills'));
  expect(backups.some(entry => entry.startsWith(`${name}-`))).toBe(true);

  // The migrated skill is a normal catalog resource again: toggle on projects owned links, toggle off removes them.
  expect((await enableGlobalSkill(name)).success).toBe(true);
  expect(await fs.lstat(path.join(home, '.zcode/skills', name)).then(stat => stat.isSymbolicLink())).toBe(true);
  expect((await disableGlobalSkill(name)).success).toBe(true);
});

test('adopt leaves manager-owned links alone and rejects invalid names', async () => {
  const name = 'owned-fixture';
  await skill(path.join(home, '.agents/catalog/skills'), name);
  expect((await enableGlobalSkill(name)).success).toBe(true);

  expect((await adoptGlobalSkill(name)).success).toBe(false);
  expect(await fs.lstat(path.join(home, '.zcode/skills', name)).then(stat => stat.isSymbolicLink())).toBe(true);
  expect((await adoptGlobalSkill('../owned-fixture')).success).toBe(false);
  await disableGlobalSkill(name);
});

test('effective list flags physical global skills as needing migration, not owned links', async () => {
  const name = 'needs-migration-fixture';
  await skill(path.join(home, '.claude/skills'), name);
  const list = await getEffectiveSkillsList(home);
  const physical = list.find(s => s.name === name);
  expect(physical?.isGlobalActive).toBe(true);
  expect(physical?.needsMigration).toBe(true);
  expect(list.find(s => s.name === 'harness-protocol')?.needsMigration).toBe(false);
  await adoptGlobalSkill(name);
});

test('permanent delete removes dangling links without touching sibling skills', async () => {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'skill-dangling-'));
  await skill(path.join(ws, '.agents/skills'), 'sentinel');
  const link = path.join(ws, '.agents/skills/broken');
  await fs.symlink('/nonexistent/harness-regression-skill', link);
  expect((await deleteSkillPermanent(ws, 'broken')).success).toBe(true);
  expect(await fs.lstat(link).catch(() => null)).toBeNull();
  expect(await fs.readFile(path.join(ws, '.agents/skills/sentinel/SKILL.md'), 'utf8')).toContain('original');
});

test('ZCode disabled override does not hide a skill still active in another harness', async () => {
  const name = 'scope-fixture';
  const catalog = path.join(home, '.agents/catalog/skills');
  await skill(catalog, name);
  for (const dir of ['.zcode/skills', '.claude/skills']) {
    await fs.mkdir(path.join(home, dir), { recursive: true });
    await fs.symlink(path.join(catalog, name), path.join(home, dir, name));
  }
  const config = path.join(home, '.zcode/cli/config.json');
  const before = await fs.readFile(config, 'utf8');
  const value = JSON.parse(before);
  value.skills = { [await fs.realpath(path.join(catalog, name, 'SKILL.md'))]: { enable: false } };
  await fs.writeFile(config, JSON.stringify(value));
  try {
    expect((await listGlobalActiveSkills()).some(s => s.name === name)).toBe(true);
    expect(isSkillActiveGlobally(name)).toBe(true);
  } finally { await fs.writeFile(config, before); }
});

test('explicit global enable clears only matching ZCode disabled path overrides', async () => {
  const name = 'reenable-fixture';
  await skill(path.join(home, '.agents/catalog/skills'), name);
  const config = path.join(home, '.zcode/cli/config.json');
  const value = JSON.parse(await fs.readFile(config, 'utf8'));
  const md = path.join(home, '.agents/catalog/skills', name, 'SKILL.md');
  value.skills = { [md]: { enable: false }, unrelated: { enable: false } };
  await fs.writeFile(config, JSON.stringify(value));
  expect((await enableGlobalSkill(name)).success).toBe(true);
  const updated = JSON.parse(await fs.readFile(config, 'utf8'));
  expect(updated.skills[md]?.enable).not.toBe(false);
  expect(updated.skills.unrelated.enable).toBe(false);
});

test('global promotion removes identical project alias but preserves private project folders', async () => {
  const name = 'scope-promotion-fixture';
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'skill-promotion-'));
  const catalog = path.join(home, '.agents/catalog/skills', name);
  await skill(path.dirname(catalog), name);
  await fs.mkdir(path.join(ws, '.agents/skills'), { recursive: true });
  const local = path.join(ws, '.agents/skills', name);
  await fs.symlink(catalog, local);
  expect((await enableGlobalSkill(name, ws)).success).toBe(true);
  expect(await fs.lstat(local).catch(() => null)).toBeNull();
  expect(await fs.readFile(path.join(home, '.zcode/skills', name, 'SKILL.md'), 'utf8')).toContain(name);
  await skill(path.join(ws, '.agents/skills'), name, 'private project variant');
  expect((await enableGlobalSkill(name, ws)).success).toBe(true);
  expect(await fs.readFile(path.join(local, 'SKILL.md'), 'utf8')).toContain('private project variant');
});

test('global lifecycle handles DSH directory aliases without duplicate links or broken targets', async () => {
  const name = 'aliased-root-fixture';
  const dsh = path.join(home, '.dsh/skills');
  const saved = path.join(home, '.dsh/skills-before-alias');
  await fs.rename(dsh, saved);
  await fs.symlink('../.agents/skills', dsh);
  try {
    await skill(path.join(home, '.agents/catalog/skills'), name);
    expect((await enableGlobalSkill(name)).success).toBe(true);
    for (const root of roots) expect(await fs.readFile(path.join(home, root, name, 'SKILL.md'), 'utf8')).toContain(name);
    expect((await disableGlobalSkill(name)).success).toBe(true);
    for (const root of roots) expect(await fs.lstat(path.join(home, root, name)).catch(() => null)).toBeNull();
    expect(await fs.readlink(dsh)).toBe('../.agents/skills');
    expect(await fs.readFile(path.join(home, '.agents/catalog/skills', name, 'SKILL.md'), 'utf8')).toContain(name);
  } finally {
    await fs.unlink(dsh);
    await fs.rename(saved, dsh);
  }
});

test('fallback shared symlink stays readable without creating a self-link', async () => {
  const name = 'external-fixture';
  const external = await fs.mkdtemp(path.join(os.tmpdir(), 'external-skill-'));
  await skill(external, name);
  await fs.symlink(path.join(external, name), path.join(home, '.agents/skills', name));
  expect((await enableGlobalSkill(name)).success).toBe(true);
  for (const root of roots) expect(await fs.readFile(path.join(home, root, name, 'SKILL.md'), 'utf8')).toContain(name);
  await disableGlobalSkill(name);
});

test('catalog purge refuses to bypass preservation of physical global content', async () => {
  const name = 'purge-fixture';
  await skill(path.join(home, '.agents/catalog/skills'), name, 'catalog');
  await skill(path.join(home, '.zcode/skills'), name, 'private');
  expect((await deleteSkillPermanent(home, name, { fromCatalog: true, fromWorkspace: false })).success).toBe(false);
  expect(await fs.readFile(path.join(home, '.zcode/skills', name, 'SKILL.md'), 'utf8')).toContain('private');
  expect(await fs.readFile(path.join(home, '.agents/catalog/skills', name, 'SKILL.md'), 'utf8')).toContain('catalog');
});

test('malformed ZCode configuration fails before publishing global adapters', async () => {
  const name = 'malformed-config-fixture';
  await skill(path.join(home, '.agents/catalog/skills'), name);
  const config = path.join(home, '.zcode/cli/config.json');
  const before = await fs.readFile(config, 'utf8');
  await fs.writeFile(config, '{broken');
  try {
    expect((await enableGlobalSkill(name)).success).toBe(false);
    for (const root of roots) expect(await fs.lstat(path.join(home, root, name)).catch(() => null)).toBeNull();
    expect(await fs.readFile(config, 'utf8')).toBe('{broken');
  } finally { await fs.writeFile(config, before); }
});
