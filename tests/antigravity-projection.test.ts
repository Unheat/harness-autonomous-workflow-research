import './isolated-home';
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const { buildAntigravityMcpEntry, buildAntigravityMcpServers } = await import('../.agent/src/services/antigravity-mcp-dialect');
const { getAntigravityProjectMcpPath, inspectAntigravityProjectMcps, syncAntigravityProjectMcps } = await import(
  '../.agent/src/services/antigravity-project-mcp'
);
const {
  ANTIGRAVITY_CONFIG_DIR,
  ANTIGRAVITY_GLOBAL_MCP_FILE,
  ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST,
  AGENTS_HOME_MCP_FILE,
  GLOBAL_SKILLS_DIR,
  GLOBAL_ZCODE_CONFIG
} = await import('../.agent/src/config');
const { getAntigravityMcpLedgerPath, inspectAntigravityUserMcps, syncAntigravityUserScopeMcps } = await import(
  '../.agent/src/services/antigravity-user-mcp'
);
const { inspectAntigravityGlobalSkills, syncAntigravityGlobalSkills } = await import(
  '../.agent/src/services/antigravity-skills-manifest'
);
const { reconcileWorkspaceAdapters } = await import('../.agent/src/workspace');
const { auditWorkspace, healWorkspace } = await import('../.agent/src/doctor');
const { syncHarnessProjections } = await import('../.agent/src/services/harness-sync-service');

const originalGlobalConfig = fs.readFileSync(GLOBAL_ZCODE_CONFIG, 'utf-8');
let ws: string;

async function installAntigravity(): Promise<void> {
  await fsp.mkdir(ANTIGRAVITY_CONFIG_DIR, { recursive: true });
}

async function readJson(file: string): Promise<any> {
  return JSON.parse(await fsp.readFile(file, 'utf-8'));
}

beforeEach(async () => {
  ws = await fsp.mkdtemp(path.join(os.tmpdir(), 'antigravity-projection-test-'));
  await fsp.rm(path.dirname(ANTIGRAVITY_CONFIG_DIR), { recursive: true, force: true });
});

afterEach(async () => {
  await fsp.rm(ws, { recursive: true, force: true });
  await fsp.rm(path.dirname(ANTIGRAVITY_CONFIG_DIR), { recursive: true, force: true });
  await fsp.rm(AGENTS_HOME_MCP_FILE, { force: true });
  await fsp.writeFile(GLOBAL_ZCODE_CONFIG, originalGlobalConfig, 'utf-8');
});

describe('Antigravity MCP dialect translation', () => {
  test('stdio: keeps command, args, env and cwd and drops hub-only keys', () => {
    const built = buildAntigravityMcpEntry({
      command: '/usr/local/bin/search2ai-mcp',
      args: ['mcp'],
      env: { API_KEY: 'test-123' },
      cwd: '/tmp/repo',
      enabled: true,
      description: 'hub note'
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entry).toEqual({
      command: '/usr/local/bin/search2ai-mcp',
      args: ['mcp'],
      env: { API_KEY: 'test-123' },
      cwd: '/tmp/repo'
    });
  });

  test('remote server maps url and headers without a command', () => {
    const built = buildAntigravityMcpEntry({
      command: 'unused',
      url: 'https://mcp.example.com/mcp',
      headers: { Authorization: 'Bearer x' },
      enabled: true
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entry).toEqual({
      url: 'https://mcp.example.com/mcp',
      headers: { Authorization: 'Bearer x' }
    });
  });

  test('dormant servers stay listed with disabled: true; re-enabling clears it', () => {
    const offByEnabled = buildAntigravityMcpEntry({ command: '/bin/x', enabled: false });
    const offByDisabled = buildAntigravityMcpEntry({ command: '/bin/x', disabled: true });
    expect(offByEnabled.ok && offByEnabled.entry.disabled).toBe(true);
    expect(offByDisabled.ok && offByDisabled.entry.disabled).toBe(true);

    const active = buildAntigravityMcpEntry({ command: '/bin/x', enabled: true, disabled: false });
    expect(active.ok).toBe(true);
    if (active.ok) {
      expect(active.entry.disabled).toBeUndefined();
      expect(active.entry.enabled).toBeUndefined();
    }
  });

  test('rejects legacy SSE, invalid urls and stdio without a command', () => {
    const sse = buildAntigravityMcpEntry({ command: 'x', url: 'https://x/sse', transport: 'sse' });
    expect(sse.ok).toBe(false);
    if (!sse.ok) expect(sse.reason).toContain('legacy SSE');

    const badUrl = buildAntigravityMcpEntry({ command: 'unused', url: 'not a url' } as any);
    expect(badUrl.ok).toBe(false);

    const noCommand = buildAntigravityMcpEntry({} as any);
    expect(noCommand.ok).toBe(false);
    if (!noCommand.ok) expect(noCommand.reason).toContain('command');
  });

  test('skips installer-owned entries and reports rejected declarations', () => {
    const { servers, issues } = buildAntigravityMcpServers({
      mine: { command: '/bin/mine' },
      hindsight: { command: 'node', args: ['x.js'], env: { HINDSIGHT_MCP_HARNESS: 'zcode' } },
      broken: { command: 'x', url: 'https://x/sse', transport: 'sse' }
    });
    expect(Object.keys(servers)).toEqual(['mine']);
    expect(issues).toHaveLength(1);
    expect(issues[0].server).toBe('broken');
  });
});

describe('Antigravity workspace MCP projection', () => {
  test('missing before sync, current after sync, and idempotent on a second sync', async () => {
    const servers = { search2ai: { command: '/bin/search2ai-mcp', enabled: true } };
    expect(inspectAntigravityProjectMcps(ws, servers).state).toBe('missing');

    const first = await syncAntigravityProjectMcps(ws, servers);
    expect(first.state).toBe('current');
    expect(first.changed).toBe(true);

    const second = await syncAntigravityProjectMcps(ws, servers);
    expect(second.state).toBe('current');
    expect(second.changed).toBe(false);

    const written = await readJson(getAntigravityProjectMcpPath(ws));
    expect(written.mcpServers.search2ai).toEqual({ command: '/bin/search2ai-mcp', args: [] });
  });

  test('detects drift and regenerates from the hub; the mcpServers map is manager-owned', async () => {
    const servers = { search2ai: { command: '/bin/search2ai-mcp' } };
    await syncAntigravityProjectMcps(ws, servers);

    const target = getAntigravityProjectMcpPath(ws);
    const tampered = await readJson(target);
    tampered.mcpServers.search2ai.command = '/wrong/path';
    tampered.mcpServers.foreign = { command: '/bin/foreign' };
    await fsp.writeFile(target, JSON.stringify(tampered, null, 2) + '\n', 'utf-8');

    expect(inspectAntigravityProjectMcps(ws, servers).state).toBe('stale');
    expect((await syncAntigravityProjectMcps(ws, servers)).changed).toBe(true);
    expect(inspectAntigravityProjectMcps(ws, servers).state).toBe('current');

    const written = await readJson(target);
    expect(written.mcpServers.foreign).toBeUndefined();
    expect(written.mcpServers.search2ai.command).toBe('/bin/search2ai-mcp');
  });

  test('preserves unrelated top-level keys in the projection file', async () => {
    const target = getAntigravityProjectMcpPath(ws);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, JSON.stringify({ customNote: 'keep me' }), 'utf-8');

    await syncAntigravityProjectMcps(ws, { search2ai: { command: '/bin/search2ai-mcp' } });

    const written = await readJson(target);
    expect(written.customNote).toBe('keep me');
    expect(written.mcpServers.search2ai).toBeDefined();
  });

  test('refuses to write through a symlink into the hub', async () => {
    const target = getAntigravityProjectMcpPath(ws);
    const hub = path.join(ws, '.mcp.json');
    await fsp.writeFile(hub, JSON.stringify({ mcpServers: {} }));
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.symlink(hub, target);

    const result = await syncAntigravityProjectMcps(ws, { search2ai: { command: '/bin/search2ai-mcp' } });
    expect(result.state).toBe('blocked');
    expect(result.changed).toBe(false);
    expect((await readJson(hub)).mcpServers.search2ai).toBeUndefined();
  });
});

describe('Antigravity user-scope MCP projection', () => {
  test('does nothing on a machine without ~/.gemini/config', async () => {
    expect(inspectAntigravityUserMcps({ search2ai: { command: '/bin/search' } }).state).toBe('current');
    const report = await syncAntigravityUserScopeMcps({ search2ai: { command: '/bin/search' } });
    expect(report.changed).toBe(false);
    expect(fs.existsSync(ANTIGRAVITY_CONFIG_DIR)).toBe(false);
  });

  test('creates the config from user scope while preserving foreign rows', async () => {
    await installAntigravity();
    await fsp.writeFile(ANTIGRAVITY_GLOBAL_MCP_FILE, JSON.stringify({
      mcpServers: { foreign: { command: '/bin/foreign' } },
      otherSetting: true
    }, null, 2));

    const first = await syncAntigravityUserScopeMcps({
      search2ai: { command: '/bin/search', args: ['mcp'], enabled: true },
      rea: { command: '/bin/rea', enabled: false }
    });
    expect(first.state).toBe('current');
    expect(first.changed).toBe(true);

    const written = await readJson(ANTIGRAVITY_GLOBAL_MCP_FILE);
    expect(written.otherSetting).toBe(true);
    expect(written.mcpServers.foreign).toEqual({ command: '/bin/foreign' });
    expect(written.mcpServers.search2ai).toEqual({ command: '/bin/search', args: ['mcp'] });
    expect(written.mcpServers.search2ai.enabled).toBeUndefined();
    expect(written.mcpServers.rea.disabled).toBe(true);

    const second = await syncAntigravityUserScopeMcps({
      search2ai: { command: '/bin/search', args: ['mcp'], enabled: true },
      rea: { command: '/bin/rea', enabled: false }
    });
    expect(second.changed).toBe(false);
    expect(second.state).toBe('current');
  });

  test('prunes a server removed from user scope via the ledger, leaving foreign rows intact', async () => {
    await installAntigravity();
    await fsp.writeFile(ANTIGRAVITY_GLOBAL_MCP_FILE, JSON.stringify({
      mcpServers: { foreign: { command: '/bin/foreign' } }
    }, null, 2));

    await syncAntigravityUserScopeMcps({
      search2ai: { command: '/bin/search' },
      rea: { command: '/bin/rea' }
    });
    expect((await readJson(getAntigravityMcpLedgerPath())).servers).toEqual(['rea', 'search2ai']);

    const inspected = await inspectAntigravityUserMcps({ search2ai: { command: '/bin/search' } });
    expect(inspected.state).toBe('stale');
    expect(inspected.drift).toEqual(['rea']);

    await syncAntigravityUserScopeMcps({ search2ai: { command: '/bin/search' } });
    const written = await readJson(ANTIGRAVITY_GLOBAL_MCP_FILE);
    expect(written.mcpServers.rea).toBeUndefined();
    expect(written.mcpServers.search2ai.command).toBe('/bin/search');
    expect(written.mcpServers.foreign).toEqual({ command: '/bin/foreign' });
    expect((await readJson(getAntigravityMcpLedgerPath())).servers).toEqual(['search2ai']);
  });

  test('reports drift for managed rows that differ from user scope', async () => {
    await installAntigravity();
    await fsp.writeFile(ANTIGRAVITY_GLOBAL_MCP_FILE, JSON.stringify({
      mcpServers: { search2ai: { command: '/bin/old' } }
    }, null, 2));

    const inspected = inspectAntigravityUserMcps({
      search2ai: { command: '/bin/search' },
      hyperresearch: { command: '/bin/hyper', args: ['mcp'] }
    });
    expect(inspected.state).toBe('stale');
    expect(inspected.drift).toEqual(['hyperresearch', 'search2ai']);
  });

  test('refuses symlinked or unreadable global configs', async () => {
    await installAntigravity();
    const hub = path.join(ANTIGRAVITY_CONFIG_DIR, 'hub.json');
    await fsp.writeFile(hub, JSON.stringify({ mcpServers: {} }));
    await fsp.symlink(hub, ANTIGRAVITY_GLOBAL_MCP_FILE);

    const blocked = await syncAntigravityUserScopeMcps({ search2ai: { command: '/bin/search' } });
    expect(blocked.state).toBe('blocked');
    expect(blocked.changed).toBe(false);
    expect((await readJson(hub)).mcpServers.search2ai).toBeUndefined();

    await fsp.unlink(ANTIGRAVITY_GLOBAL_MCP_FILE);
    await fsp.writeFile(ANTIGRAVITY_GLOBAL_MCP_FILE, 'not json', 'utf-8');
    expect(inspectAntigravityUserMcps({ search2ai: { command: '/bin/search' } }).state).toBe('blocked');
  });
});

describe('Antigravity global skills manifest', () => {
  test('does nothing on a machine without ~/.gemini/config', async () => {
    expect(inspectAntigravityGlobalSkills().state).toBe('current');
    const report = await syncAntigravityGlobalSkills();
    expect(report.changed).toBe(false);
    expect(fs.existsSync(ANTIGRAVITY_CONFIG_DIR)).toBe(false);
  });

  test('creates the manifest with ~/.agents/skills and is idempotent', async () => {
    await installAntigravity();
    expect(inspectAntigravityGlobalSkills().state).toBe('missing');

    const first = await syncAntigravityGlobalSkills();
    expect(first.changed).toBe(true);
    expect(await readJson(ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST)).toEqual({
      entries: [{ path: '~/.agents/skills' }]
    });

    const second = await syncAntigravityGlobalSkills();
    expect(second.changed).toBe(false);
    expect(inspectAntigravityGlobalSkills().state).toBe('current');
  });

  test('keeps existing entries and inherits, and accepts an absolute path to the store', async () => {
    await installAntigravity();
    await fsp.writeFile(ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST, JSON.stringify({
      inherits: [{ path: '/shared/skills.json' }],
      entries: [{ path: '/team/skills', exclude: ['experimental'] }]
    }, null, 2));

    await syncAntigravityGlobalSkills();
    const written = await readJson(ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST);
    expect(written.inherits).toEqual([{ path: '/shared/skills.json' }]);
    expect(written.entries[0]).toEqual({ path: '/team/skills', exclude: ['experimental'] });
    expect(written.entries[1]).toEqual({ path: '~/.agents/skills' });

    await fsp.writeFile(ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST, JSON.stringify({
      entries: [{ path: GLOBAL_SKILLS_DIR }]
    }));
    expect(inspectAntigravityGlobalSkills().state).toBe('current');
  });

  test('refuses a symlinked or unreadable manifest', async () => {
    await installAntigravity();
    const hub = path.join(ANTIGRAVITY_CONFIG_DIR, 'skills-hub.json');
    await fsp.writeFile(hub, JSON.stringify({ entries: [] }));
    await fsp.symlink(hub, ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST);
    expect((await syncAntigravityGlobalSkills()).state).toBe('blocked');

    await fsp.unlink(ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST);
    await fsp.writeFile(ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST, 'not json', 'utf-8');
    expect(inspectAntigravityGlobalSkills().state).toBe('blocked');
  });
});

describe('Antigravity workspace adapter and doctor integration', () => {
  test('reconcileWorkspaceAdapters prunes a symlinked .agents/mcp_config.json and keeps a generated file', async () => {
    const target = path.join(ws, '.agents', 'mcp_config.json');
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(path.join(ws, '.mcp.json'), JSON.stringify({ mcpServers: {} }));
    await fsp.symlink('../.mcp.json', target);

    const actions = await reconcileWorkspaceAdapters(ws);
    expect(await fsp.lstat(target).catch(() => null)).toBeNull();
    expect(actions.some(action => action.includes('Pruned poisonous .agents/mcp_config.json'))).toBe(true);

    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, JSON.stringify({ mcpServers: {} }), 'utf-8');
    await reconcileWorkspaceAdapters(ws);
    expect((await fsp.lstat(target)).isFile()).toBe(true);
  });

  test('doctor reports a missing projection and heal regenerates it', async () => {
    await fsp.writeFile(path.join(ws, '.mcp.json'), JSON.stringify({
      mcpServers: { search2ai: { command: '/bin/search2ai-mcp', enabled: true } }
    }));

    const before = await auditWorkspace(ws);
    expect(before.issues.some(issue => issue.message.includes('Antigravity projection'))).toBe(true);

    await healWorkspace(ws);
    expect(fs.existsSync(getAntigravityProjectMcpPath(ws))).toBe(true);

    const after = await auditWorkspace(ws);
    expect(after.issues.some(issue => issue.message.includes('Antigravity projection'))).toBe(false);
  });

  test('syncHarnessProjections refreshes workspace and user projections plus the skills manifest', async () => {
    await installAntigravity();
    await fsp.writeFile(GLOBAL_ZCODE_CONFIG, JSON.stringify({
      mcp: { servers: { search2ai: { command: '/bin/search2ai-mcp', args: ['mcp'] } } }
    }, null, 2));
    await fsp.writeFile(path.join(ws, '.mcp.json'), JSON.stringify({
      mcpServers: { hyperresearch: { command: '/bin/hyperresearch', args: ['mcp'], enabled: true } }
    }, null, 2));

    const report = await syncHarnessProjections(ws);

    expect((await readJson(getAntigravityProjectMcpPath(ws))).mcpServers.hyperresearch).toBeDefined();
    expect((await readJson(ANTIGRAVITY_GLOBAL_MCP_FILE)).mcpServers.search2ai).toEqual({
      command: '/bin/search2ai-mcp',
      args: ['mcp']
    });
    expect((await readJson(ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST)).entries).toEqual([{ path: '~/.agents/skills' }]);
    expect(report.actions.some(action => action.includes('.agents/mcp_config.json'))).toBe(true);
    expect(report.actions.some(action => action.includes('mcp_config.json') && action.includes('user-scope'))).toBe(true);
  });
});
