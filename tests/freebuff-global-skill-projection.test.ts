import './isolated-home';
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const {
  syncFreebuffGlobalSkills,
  readSkillProjection,
  SKILL_PROJECTION_MARKER
} = await import('../.agent/src/services/skill-projection');
const { enableGlobalSkill, disableGlobalSkill } = await import('../.agent/src/skills-global');
const { GLOBAL_CATALOG_SKILLS_DIR, GLOBAL_SKILLS_DIR } = await import('../.agent/src/config');
const { healWorkspace } = await import('../.agent/src/doctor');

let sandbox: string;
let workspace: string;

function skillMd(name: string, body = 'fixture'): string {
  return `---\nname: ${name}\ndescription: ${body}\n---\n\n# ${name}\n`;
}

async function seedCatalogSkill(name: string): Promise<void> {
  const dir = path.join(GLOBAL_CATALOG_SKILLS_DIR, name);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'SKILL.md'), skillMd(name));
}

async function enableGlobally(name: string): Promise<void> {
  await seedCatalogSkill(name);
  const result = await enableGlobalSkill(name);
  expect(result.success).toBe(true);
}

async function freebuffWorkspace(openedByFreebuff = true): Promise<string> {
  const ws = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-freebuff-global-'));
  await fsp.mkdir(path.join(ws, '.agents', 'skills'), { recursive: true });
  if (openedByFreebuff) await fsp.mkdir(path.join(ws, '.freebuff'), { recursive: true });
  return ws;
}

beforeEach(async () => {
  sandbox = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-freebuff-sandbox-'));
  workspace = await freebuffWorkspace();
});

afterEach(async () => {
  await fsp.rm(sandbox, { recursive: true, force: true });
  await fsp.rm(workspace, { recursive: true, force: true });
});

describe('Freebuff projection of user scope', () => {
  test('installs a globally enabled skill as a real project folder Freebuff can read', async () => {
    await enableGlobally('fb-global-fixture');

    const actions = await syncFreebuffGlobalSkills(workspace);

    const target = path.join(workspace, '.agents', 'skills', 'fb-global-fixture');
    expect(await fsp.readFile(path.join(target, 'SKILL.md'), 'utf-8')).toContain('fb-global-fixture');
    // A real folder, never a link: Freebuff Desktop indexes only physical directories.
    expect((await fsp.lstat(target)).isSymbolicLink()).toBe(false);
    expect((await readSkillProjection(target))?.origin).toBe('global');
    expect(actions).toContain('Projected globally active skill for Freebuff: fb-global-fixture');

    await disableGlobalSkill('fb-global-fixture');
  });

  test('does nothing in a workspace Freebuff never opened', async () => {
    const plain = await freebuffWorkspace(false);
    try {
      await enableGlobally('fb-noop-fixture');

      expect(await syncFreebuffGlobalSkills(plain)).toEqual([]);
      expect(await fsp.lstat(path.join(plain, '.agents', 'skills', 'fb-noop-fixture')).catch(() => null)).toBeNull();
    } finally {
      await disableGlobalSkill('fb-noop-fixture');
      await fsp.rm(plain, { recursive: true, force: true });
    }
  });

  test('a second sync is a no-op, so heal never rewrites what already matches', async () => {
    await enableGlobally('fb-idempotent-fixture');

    await syncFreebuffGlobalSkills(workspace);
    const second = await syncFreebuffGlobalSkills(workspace);

    expect(second).toEqual([]);
    await disableGlobalSkill('fb-idempotent-fixture');
  });

  test('removes the projection once the skill is turned off globally', async () => {
    await enableGlobally('fb-off-fixture');
    await syncFreebuffGlobalSkills(workspace);
    const target = path.join(workspace, '.agents', 'skills', 'fb-off-fixture');
    expect(await fsp.lstat(target).then(() => true)).toBe(true);

    await disableGlobalSkill('fb-off-fixture');
    const actions = await syncFreebuffGlobalSkills(workspace);

    expect(await fsp.lstat(target).catch(() => null)).toBeNull();
    expect(actions.join('\n')).toContain('Removed Freebuff projection of fb-off-fixture');
  });

  test('never overwrites a project declaration or resurrects a dormant one', async () => {
    await enableGlobally('fb-project-wins-fixture');
    await enableGlobally('fb-dormant-fixture');
    const local = path.join(workspace, '.agents', 'skills', 'fb-project-wins-fixture');
    const dormant = path.join(workspace, '.agents', 'dormant', 'fb-dormant-fixture');
    await fsp.mkdir(local, { recursive: true });
    await fsp.writeFile(path.join(local, 'SKILL.md'), skillMd('fb-project-wins-fixture', 'private variant'));
    await fsp.mkdir(dormant, { recursive: true });
    await fsp.writeFile(path.join(dormant, 'SKILL.md'), skillMd('fb-dormant-fixture'));

    await syncFreebuffGlobalSkills(workspace);

    expect(await fsp.readFile(path.join(local, 'SKILL.md'), 'utf-8')).toContain('private variant');
    expect(await fsp.lstat(path.join(local, SKILL_PROJECTION_MARKER)).catch(() => null)).toBeNull();
    expect(await fsp.lstat(path.join(workspace, '.agents', 'skills', 'fb-dormant-fixture')).catch(() => null)).toBeNull();

    await disableGlobalSkill('fb-project-wins-fixture');
    await disableGlobalSkill('fb-dormant-fixture');
  });

  test('refreshes an untouched projection when user scope changed, and keeps an edited copy', async () => {
    await enableGlobally('fb-refresh-fixture');
    await enableGlobally('fb-edited-fixture');
    await syncFreebuffGlobalSkills(workspace);

    const refreshed = path.join(workspace, '.agents', 'skills', 'fb-refresh-fixture');
    const edited = path.join(workspace, '.agents', 'skills', 'fb-edited-fixture');
    await fsp.writeFile(path.join(edited, 'SKILL.md'), skillMd('fb-edited-fixture', 'mine now'));
    await fsp.rm(path.join(GLOBAL_SKILLS_DIR, 'fb-refresh-fixture'), { recursive: true, force: true });
    await fsp.rm(path.join(GLOBAL_SKILLS_DIR, 'fb-edited-fixture'), { recursive: true, force: true });
    await fsp.rm(path.join(GLOBAL_CATALOG_SKILLS_DIR, 'fb-refresh-fixture'), { recursive: true, force: true });
    await fsp.rm(path.join(GLOBAL_CATALOG_SKILLS_DIR, 'fb-edited-fixture'), { recursive: true, force: true });
    await enableGlobally('fb-refresh-fixture');
    const updated = path.join(GLOBAL_CATALOG_SKILLS_DIR, 'fb-refresh-fixture');
    await fsp.writeFile(path.join(updated, 'SKILL.md'), skillMd('fb-refresh-fixture', 'catalog v2'));

    const actions = await syncFreebuffGlobalSkills(workspace);

    expect(await fsp.readFile(path.join(refreshed, 'SKILL.md'), 'utf-8')).toContain('catalog v2');
    expect(actions).toContain('Refreshed Freebuff projection from user scope: fb-refresh-fixture');
    // A copy the user edited is theirs: it is reported, never overwritten.
    expect(await fsp.readFile(path.join(edited, 'SKILL.md'), 'utf-8')).toContain('mine now');
    expect(actions.join('\n')).toContain('Kept edited Freebuff projection: fb-edited-fixture');

    await disableGlobalSkill('fb-refresh-fixture');
  });

  test('harness heal projects user scope so a Freebuff session sees it', async () => {
    await enableGlobally('fb-heal-fixture');

    const actions = await healWorkspace(workspace);

    expect(actions).toContain('Projected globally active skill for Freebuff: fb-heal-fixture');
    expect(await fsp.readFile(path.join(workspace, '.agents', 'skills', 'fb-heal-fixture', 'SKILL.md'), 'utf-8'))
      .toContain('fb-heal-fixture');
    await disableGlobalSkill('fb-heal-fixture');
  });

  test('enabling globally inside a Freebuff workspace keeps the project carrier', async () => {
    await seedCatalogSkill('fb-toggle-fixture');

    const result = await enableGlobalSkill('fb-toggle-fixture', workspace);

    expect(result.success).toBe(true);
    expect(result.message).toContain('Projected into this Freebuff workspace');
    expect(await fsp.readFile(path.join(workspace, '.agents', 'skills', 'fb-toggle-fixture', 'SKILL.md'), 'utf-8'))
      .toContain('fb-toggle-fixture');
    await disableGlobalSkill('fb-toggle-fixture');
  });
});
