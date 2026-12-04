import './isolated-home';
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const {
  describeFreebuffTrustGaps,
  isFreebuffAgentFile,
  listFreebuffTrustGatedResources,
  normalizeFreebuffAgentDir
} = await import('../.agent/src/services/freebuff-harness-trust');
const { FREEBUFF_CONFIG_DIR_ENV, FREEBUFF_TRUST_AGENT_DIRS_ENV, FREEBUFF_TRUST_BASENAME } = await import('../.agent/src/config');
const { auditWorkspace } = await import('../.agent/src/doctor');

let sandbox: string;
let workspace: string;
let configDir: string;
let storePath: string;

async function write(file: string, content: string): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, content, 'utf-8');
}

/** Trust store entry keyed exactly the way Freebuff keys it: the normalized directory. */
function trustStore(...dirs: string[]): string {
  const store: Record<string, { trustedAt: string }> = {};
  for (const dir of dirs) store[normalizeFreebuffAgentDir(dir)] = { trustedAt: '2026-12-01T00:00:00.000Z' };
  return JSON.stringify(store, null, 2);
}

/** A repository `.agents` that would execute something, i.e. it needs trust. */
async function writeGatedAgentsDir(root: string): Promise<void> {
  await write(
    path.join(root, '.agents', 'mcp.json'),
    JSON.stringify({ mcpServers: { 'codebase-memory': { command: '/bin/memory', env: { TOKEN: 'secret' } } } })
  );
}

beforeEach(async () => {
  sandbox = await fsp.mkdtemp(path.join(os.tmpdir(), 'freebuff-trust-'));
  workspace = path.join(sandbox, 'repo');
  await fsp.mkdir(workspace, { recursive: true });
  configDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'freebuff-config-'));
  storePath = path.join(configDir, FREEBUFF_TRUST_BASENAME);
  process.env[FREEBUFF_CONFIG_DIR_ENV] = configDir;
  delete process.env[FREEBUFF_TRUST_AGENT_DIRS_ENV];
});

afterEach(async () => {
  delete process.env[FREEBUFF_CONFIG_DIR_ENV];
  delete process.env[FREEBUFF_TRUST_AGENT_DIRS_ENV];
  await fsp.rm(sandbox, { recursive: true, force: true });
  await fsp.rm(configDir, { recursive: true, force: true });
});

describe('Freebuff trust gate: report, never grant', () => {
  test('warns when .agents/mcp.json is declared but the directory is untrusted', async () => {
    await writeGatedAgentsDir(workspace);

    const gaps = describeFreebuffTrustGaps(workspace);

    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toContain('.agents/mcp.json (codebase-memory)');
    expect(gaps[0]).toContain(`${FREEBUFF_TRUST_AGENT_DIRS_ENV}=1`);
    expect(gaps[0]).toContain(storePath);
    expect(gaps[0]).toContain('never grant it');
    // The warning must never leak a command line or an environment value.
    expect(gaps[0]).not.toContain('/bin/memory');
    expect(gaps[0]).not.toContain('secret');
  });

  test('stays quiet once the store approves that exact directory', async () => {
    await writeGatedAgentsDir(workspace);
    await write(storePath, trustStore(path.join(workspace, '.agents')));

    expect(describeFreebuffTrustGaps(workspace)).toEqual([]);
  });

  test('does not inherit trust from a parent path (Freebuff keys the directory itself)', async () => {
    await writeGatedAgentsDir(workspace);
    await write(storePath, trustStore(workspace));

    expect(describeFreebuffTrustGaps(workspace)).toHaveLength(1);
  });

  test('ignores a skills-only .agents directory, which Freebuff loads without trust', async () => {
    await write(path.join(workspace, '.agents', 'skills', 'harness-protocol', 'SKILL.md'), '---\nname: x\n---\n');

    expect(describeFreebuffTrustGaps(workspace)).toEqual([]);
  });

  test('counts agent modules but not type declarations or test files', async () => {
    expect(isFreebuffAgentFile('agent.ts')).toBe(true);
    expect(isFreebuffAgentFile('agent.mjs')).toBe(true);
    expect(isFreebuffAgentFile('types.d.ts')).toBe(false);
    expect(isFreebuffAgentFile('agent.test.ts')).toBe(false);
    expect(isFreebuffAgentFile('agent.spec.jsx')).toBe(false);

    await write(path.join(workspace, '.agents', 'types.d.ts'), 'export type A = 1;\n');
    await write(path.join(workspace, '.agents', 'agent.test.ts'), 'export const a = 1;\n');
    expect(describeFreebuffTrustGaps(workspace)).toEqual([]);

    await write(path.join(workspace, '.agents', 'agent.ts'), 'export default {};\n');
    const resources = listFreebuffTrustGatedResources(workspace);
    expect(resources.some(resource => resource.includes('agent.ts'))).toBe(true);
  });

  test('honours the one-run CODEBUFF_TRUST_AGENT_DIRS opt-in', async () => {
    await writeGatedAgentsDir(workspace);
    process.env[FREEBUFF_TRUST_AGENT_DIRS_ENV] = '1';

    expect(describeFreebuffTrustGaps(workspace)).toEqual([]);
  });

  test('does not treat a non-opt-in value like "0" as trust', async () => {
    await writeGatedAgentsDir(workspace);
    process.env[FREEBUFF_TRUST_AGENT_DIRS_ENV] = '0';

    expect(describeFreebuffTrustGaps(workspace)).toHaveLength(1);
  });

  test('skips scripts/, skills/ and dot-directories exactly like the loader', async () => {
    await write(path.join(workspace, '.agents', 'dormant', 'paperclip', 'scripts', 'helper.mjs'), 'export {};\n');
    await write(path.join(workspace, '.agents', 'skills', 'x', 'build.js'), 'export {};\n');
    await write(path.join(workspace, '.agents', '.cache', 'hidden.ts'), 'export {};\n');

    // The real loader never imports these, so they must not raise a trust gap.
    expect(describeFreebuffTrustGaps(workspace)).toEqual([]);

    await write(path.join(workspace, '.agents', 'dormant', 'paperclip', 'agent.ts'), 'export default {};\n');
    expect(listFreebuffTrustGatedResources(workspace).some(resource => resource.includes('agent.ts'))).toBe(true);
  });

  test('stays silent when the gated mcp.json declares no servers (every healed workspace has one)', async () => {
    await write(path.join(workspace, '.agents', 'mcp.json'), JSON.stringify({ mcpServers: {} }));

    expect(describeFreebuffTrustGaps(workspace)).toEqual([]);
  });

  test('auditWorkspace surfaces the gap as a warning', async () => {
    await writeGatedAgentsDir(workspace);
    await fsp.mkdir(path.join(workspace, '.agents', 'skills'), { recursive: true });

    const report = await auditWorkspace(workspace);

    const warning = report.issues.find(issue => issue.message.includes('Freebuff/Codebuff CLI skips'));
    expect(warning?.severity).toBe('warning');
    expect(warning?.message).toContain('.agents/mcp.json');
  });
});
