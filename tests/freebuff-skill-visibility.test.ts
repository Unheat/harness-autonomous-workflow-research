import './isolated-home';
import { describe, test, expect } from 'bun:test';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const { auditWorkspace } = await import('../.agent/src/doctor');
const { GLOBAL_SKILLS_DIR } = await import('../.agent/src/config');

const SKILL_MD = '---\nname: deep-research\ndescription: fixture\n---\n';

/** A workspace that has been opened by Freebuff at least once. */
async function freebuffWorkspace(): Promise<string> {
  const ws = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-freebuff-ws-'));
  await fsp.mkdir(path.join(ws, '.freebuff'), { recursive: true });
  await fsp.mkdir(path.join(ws, '.agents', 'skills'), { recursive: true });
  return ws;
}

/** Installs a skill the way `harness skill global on` does: a real folder in the global root. */
async function installGlobalSkill(name: string): Promise<void> {
  const dir = path.join(GLOBAL_SKILLS_DIR, name);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'SKILL.md'), SKILL_MD.replace('deep-research', name));
}

describe('Freebuff skill visibility audit', () => {
  test('warns when a user-scope skill was never materialized in the workspace', async () => {
    const ws = await freebuffWorkspace();
    await installGlobalSkill('global-only-fixture');

    const report = await auditWorkspace(ws);
    const messages = report.issues.map(issue => issue.message).join('\n');

    expect(messages).toContain('global-only-fixture');
    expect(messages).toContain('project-scope');
  });

  test('stays quiet when the workspace carries the skill as a real folder', async () => {
    const ws = await freebuffWorkspace();
    await installGlobalSkill('materialized-fixture');
    const localDir = path.join(ws, '.agents', 'skills', 'materialized-fixture');
    await fsp.mkdir(localDir, { recursive: true });
    await fsp.writeFile(path.join(localDir, 'SKILL.md'), SKILL_MD.replace('deep-research', 'materialized-fixture'));

    const report = await auditWorkspace(ws);
    const messages = report.issues.map(issue => issue.message).join('\n');

    expect(messages).not.toContain('materialized-fixture');
  });

  test('does not warn in a repo Freebuff never opened', async () => {
    const ws = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-nofreebuff-ws-'));
    await fsp.mkdir(path.join(ws, '.agents', 'skills'), { recursive: true });
    await installGlobalSkill('no-freebuff-fixture');

    const report = await auditWorkspace(ws);
    const messages = report.issues.map(issue => issue.message).join('\n');

    expect(messages).not.toContain('no-freebuff-fixture');
  });
});
