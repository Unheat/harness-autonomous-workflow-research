import './isolated-home';
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const { sanitizeSkillName, isDshSkillName } = await import('../.agent/src/skill-paths');
const { createLocalSkill, listLocalSkills } = await import('../.agent/src/skills');
const { inspectSkillLoadability } = await import('../.agent/src/services/skill-loadability');

let ws: string;

beforeEach(async () => {
  ws = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-skill-name-'));
});

afterEach(async () => {
  await fsp.rm(ws, { recursive: true, force: true });
});

describe('cross-harness skill names (DSH kebab-case)', () => {
  test('sanitizeSkillName rewrites human input into the DSH grammar', () => {
    expect(sanitizeSkillName('Next N Jobs')).toBe('next-n-jobs');
    expect(sanitizeSkillName('  --Bad__Name--  ')).toBe('bad-name');
    expect(sanitizeSkillName('next-N-jobs')).toBe('next-n-jobs');
    expect(sanitizeSkillName('a'.repeat(80))).toHaveLength(64);
    expect(sanitizeSkillName('---')).toBe('');
  });

  test('isDshSkillName matches the regex DSH ships', () => {
    expect(isDshSkillName('next-n-jobs')).toBe(true);
    expect(isDshSkillName('next-N-jobs')).toBe(false);
    expect(isDshSkillName('next--jobs')).toBe(false);
    expect(isDshSkillName('-next')).toBe(false);
  });

  test('createLocalSkill installs the sanitized folder and frontmatter name', async () => {
    const created = await createLocalSkill(ws, 'Next N Jobs', 'Pipeline');
    expect(created.success).toBe(true);
    expect(created.message).toContain('sanitized');

    const skills = await listLocalSkills(ws);
    expect(skills.map(s => s.name)).toEqual(['next-n-jobs']);

    const md = await fsp.readFile(path.join(ws, '.agents', 'skills', 'next-n-jobs', 'SKILL.md'), 'utf-8');
    expect(md).toContain('name: next-n-jobs\n');
  });

  test('rejects input that has no usable characters left', async () => {
    const created = await createLocalSkill(ws, '---', 'Nothing');
    expect(created.success).toBe(false);
    expect(created.message).toContain('Invalid skill name');
  });

  test('warns that DSH drops a non-kebab name the manager still loads', async () => {
    const dir = path.join(ws, '.agents', 'skills', 'next-N-jobs');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'SKILL.md'), '---\nname: next-N-jobs\ndescription: Pipeline.\n---\n');

    const health = inspectSkillLoadability(dir);
    expect(health.loadable).toBe(true);
    expect(health.warnings.length).toBe(1);
    expect(health.warnings[0]).toContain('DSH');
    expect(health.warnings[0]).toContain('kebab-case');
  });
});
