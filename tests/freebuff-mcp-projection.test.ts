import './isolated-home';
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const {
  buildFreebuffMcpEntry,
  buildFreebuffMcpServers,
  freebuffEntryProblems,
  isFreebuffDormant
} = await import('../.agent/src/services/freebuff-mcp-dialect');
const {
  getFreebuffProjectMcpPath,
  inspectFreebuffProjectMcps,
  syncFreebuffProjectMcps
} = await import('../.agent/src/services/freebuff-mcp-projection');
const { saveLocalMcps, enableMcp, disableMcp } = await import('../.agent/src/mcp');
const { reconcileWorkspaceAdapters, initWorkspace } = await import('../.agent/src/workspace');
const { auditWorkspace, healWorkspace } = await import('../.agent/src/doctor');
const { syncHarnessProjections } = await import('../.agent/src/services/harness-sync-service');

let ws: string;

async function readJson(file: string): Promise<any> {
  return JSON.parse(await fsp.readFile(file, 'utf-8'));
}

beforeEach(async () => {
  ws = await fsp.mkdtemp(path.join(os.tmpdir(), 'freebuff-mcp-projection-test-'));
});

afterEach(async () => {
  await fsp.rm(ws, { recursive: true, force: true });
});

describe('Freebuff MCP dialect translation', () => {
  test('stdio: keeps command, args and env and drops hub-only keys', () => {
    const built = buildFreebuffMcpEntry({
      command: '/usr/local/bin/search2ai-mcp',
      args: ['mcp'],
      env: { API_KEY: 'test-123' },
      enabled: true,
      description: 'hub note'
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entry).toEqual({
      command: '/usr/local/bin/search2ai-mcp',
      args: ['mcp'],
      env: { API_KEY: 'test-123' }
    });
    expect(freebuffEntryProblems(built.entry)).toEqual([]);
  });

  test('stdio: a declaration without args still projects an empty args array', () => {
    const built = buildFreebuffMcpEntry({ command: '/bin/x', enabled: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entry).toEqual({ command: '/bin/x', args: [] });
  });

  test('remote server maps url and headers to an http entry', () => {
    const built = buildFreebuffMcpEntry({
      command: 'unused',
      url: 'https://mcp.example.com/mcp',
      headers: { Authorization: 'Bearer x' },
      enabled: true
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entry).toEqual({
      type: 'http',
      url: 'https://mcp.example.com/mcp',
      headers: { Authorization: 'Bearer x' }
    });
    expect(freebuffEntryProblems(built.entry)).toEqual([]);
  });

  test('legacy sse transport maps to type sse', () => {
    const built = buildFreebuffMcpEntry({
      command: 'unused',
      url: 'https://mcp.example.com/sse',
      transport: 'sse'
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entry).toEqual({ type: 'sse', url: 'https://mcp.example.com/sse' });
    expect(freebuffEntryProblems(built.entry)).toEqual([]);
  });

  test('cwd is refused instead of silently dropped', () => {
    const built = buildFreebuffMcpEntry({ command: '/bin/x', cwd: '/tmp/repo' });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.reason).toContain('cwd');
  });

  test('invalid url and missing command are refused', () => {
    expect(buildFreebuffMcpEntry({ command: 'x', url: 'not a url' }).ok).toBe(false);
    expect(buildFreebuffMcpEntry({ command: 'x', url: 'ftp://example.com/mcp' }).ok).toBe(false);
    expect(buildFreebuffMcpEntry({} as any).ok).toBe(false);
  });

  test('dormant servers are omitted from the projection', () => {
    const { servers, issues } = buildFreebuffMcpServers({
      active: { command: '/bin/active', enabled: true },
      dormant: { command: '/bin/dormant', enabled: false },
      disabled: { command: '/bin/disabled', disabled: true }
    });
    expect(Object.keys(servers)).toEqual(['active']);
    expect(issues).toEqual([]);
    expect(isFreebuffDormant({ command: '/bin/x', enabled: false })).toBe(true);
    expect(isFreebuffDormant({ command: '/bin/x', disabled: true })).toBe(true);
    expect(isFreebuffDormant({ command: '/bin/x', enabled: true })).toBe(false);
  });

  test('installer-owned entries are not projected into Freebuff', () => {
    const { servers } = buildFreebuffMcpServers({
      hindsight: { command: 'node', args: ['/pkg/dist/mcp.js'], env: { HINDSIGHT_MCP_HARNESS: 'freebuff' } }
    });
    expect(servers).toEqual({});
  });

  test('every projected entry passes the strict schema check', () => {
    const { servers } = buildFreebuffMcpServers({
      stdio: { command: '/bin/x', args: ['a'], env: { K: 'v' }, enabled: true, description: 'note' },
      http: { command: 'unused', url: 'https://example.com/mcp', headers: { A: 'b' } }
    });
    for (const entry of Object.values(servers)) {
      expect(freebuffEntryProblems(entry)).toEqual([]);
    }
  });

  test('strict schema check flags hub keys that invalidate the whole file', () => {
    expect(freebuffEntryProblems({ command: '/bin/x', enabled: true })).toContain('unsupported key "enabled"');
    expect(freebuffEntryProblems({ command: '/bin/x', disabled: true })).toContain('unsupported key "disabled"');
    expect(freebuffEntryProblems({ command: '/bin/x', description: 'note' })).toContain('unsupported key "description"');
    expect(freebuffEntryProblems({ command: '/bin/x', args: [] })).toEqual([]);
  });
});

describe('Freebuff workspace projection lifecycle', () => {
  test('missing before sync, current after sync, and idempotent on a second sync', async () => {
    const servers = { search2ai: { command: '/bin/search2ai-mcp', enabled: true } };
    expect(inspectFreebuffProjectMcps(ws, servers).state).toBe('missing');

    const first = await syncFreebuffProjectMcps(ws, servers);
    expect(first.state).toBe('current');
    expect(first.changed).toBe(true);

    const second = await syncFreebuffProjectMcps(ws, servers);
    expect(second.state).toBe('current');
    expect(second.changed).toBe(false);

    const projected = await readJson(getFreebuffProjectMcpPath(ws));
    expect(projected).toEqual({ mcpServers: { search2ai: { command: '/bin/search2ai-mcp', args: [] } } });
  });

  test('a workspace with no active servers materializes no file', async () => {
    const report = await syncFreebuffProjectMcps(ws, {});
    expect(report.state).toBe('current');
    expect(report.changed).toBe(false);
    expect(fs.existsSync(getFreebuffProjectMcpPath(ws))).toBe(false);
  });

  test('saveLocalMcps keeps the hub payload and projects Freebuff without hub keys', async () => {
    await saveLocalMcps(ws, {
      active: { command: '/bin/active', enabled: true },
      dormant: { command: '/bin/dormant', enabled: false, disabled: true }
    });

    const hub = await readJson(path.join(ws, '.mcp.json'));
    expect(hub.mcpServers.active.enabled).toBe(true);
    expect(hub.mcpServers.dormant.enabled).toBe(false);

    const projected = await readJson(getFreebuffProjectMcpPath(ws));
    expect(projected).toEqual({ mcpServers: { active: { command: '/bin/active', args: [] } } });
  });

  test('mcp on / off keep the Freebuff projection in step with the hub', async () => {
    expect((await enableMcp(ws, 'codebase-memory')).success).toBe(true);
    let projected = await readJson(getFreebuffProjectMcpPath(ws));
    expect(projected.mcpServers['codebase-memory']).toEqual({ command: 'test-memory-server', args: [] });

    expect((await disableMcp(ws, 'codebase-memory')).success).toBe(true);
    projected = await readJson(getFreebuffProjectMcpPath(ws));
    expect(projected.mcpServers['codebase-memory']).toBeUndefined();

    const hub = await readJson(path.join(ws, '.mcp.json'));
    expect(hub.mcpServers['codebase-memory'].enabled).toBe(false);
  });

  test('detects a hub-dialect file as stale and regenerates it', async () => {
    await fsp.writeFile(path.join(ws, '.mcp.json'), JSON.stringify({
      mcpServers: { search2ai: { command: '/bin/search2ai-mcp', enabled: true } }
    }));
    await fsp.mkdir(path.join(ws, '.agents'), { recursive: true });
    await fsp.writeFile(getFreebuffProjectMcpPath(ws), JSON.stringify({
      mcpServers: { search2ai: { command: '/bin/search2ai-mcp', enabled: true } }
    }));

    const servers = { search2ai: { command: '/bin/search2ai-mcp', enabled: true } };
    expect(inspectFreebuffProjectMcps(ws, servers).state).toBe('stale');

    const report = await syncFreebuffProjectMcps(ws, servers);
    expect(report.changed).toBe(true);
    const projected = await readJson(getFreebuffProjectMcpPath(ws));
    expect(projected).toEqual({ mcpServers: { search2ai: { command: '/bin/search2ai-mcp', args: [] } } });
  });

  test('refuses to overwrite a symlink into the hub', async () => {
    await fsp.writeFile(path.join(ws, '.mcp.json'), JSON.stringify({
      mcpServers: { search2ai: { command: '/bin/search2ai-mcp', enabled: true } }
    }));
    await fsp.mkdir(path.join(ws, '.agents'), { recursive: true });
    await fsp.symlink('../.mcp.json', getFreebuffProjectMcpPath(ws));

    const report = await syncFreebuffProjectMcps(ws, {
      search2ai: { command: '/bin/search2ai-mcp', enabled: true }
    });
    expect(report.state).toBe('blocked');

    const hub = await readJson(path.join(ws, '.mcp.json'));
    expect(hub.mcpServers.search2ai.enabled).toBe(true);
  });

  test('reconcileWorkspaceAdapters prunes a symlinked .agents/mcp.json and keeps a generated file', async () => {
    const target = getFreebuffProjectMcpPath(ws);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(path.join(ws, '.mcp.json'), JSON.stringify({ mcpServers: {} }));
    await fsp.symlink('../.mcp.json', target);

    const actions = await reconcileWorkspaceAdapters(ws);
    expect(await fsp.lstat(target).catch(() => null)).toBeNull();
    expect(actions.some(action => action.includes('Pruned poisonous .agents/mcp.json'))).toBe(true);

    await fsp.writeFile(target, JSON.stringify({ mcpServers: {} }), 'utf-8');
    await reconcileWorkspaceAdapters(ws);
    expect((await fsp.lstat(target)).isFile()).toBe(true);
  });

  test('syncHarnessProjections refreshes the Freebuff projection from .mcp.json', async () => {
    await fsp.writeFile(path.join(ws, '.mcp.json'), JSON.stringify({
      mcpServers: { hyperresearch: { command: '/bin/hyperresearch', args: ['mcp'], enabled: true } }
    }, null, 2));

    const report = await syncHarnessProjections(ws);

    const projected = await readJson(getFreebuffProjectMcpPath(ws));
    expect(projected.mcpServers.hyperresearch).toEqual({ command: '/bin/hyperresearch', args: ['mcp'] });
    expect(report.actions.some(action => action.includes('.agents/mcp.json'))).toBe(true);
  });

  test('doctor reports a stale Freebuff projection and heal regenerates it', async () => {
    await fsp.writeFile(path.join(ws, '.mcp.json'), JSON.stringify({
      mcpServers: { search2ai: { command: '/bin/search2ai-mcp', enabled: true } }
    }));
    await fsp.mkdir(path.join(ws, '.agents'), { recursive: true });
    await fsp.writeFile(getFreebuffProjectMcpPath(ws), JSON.stringify({
      mcpServers: { search2ai: { command: '/bin/search2ai-mcp', enabled: true } }
    }));

    const before = await auditWorkspace(ws);
    expect(before.issues.some(issue => issue.message.includes('Freebuff projection'))).toBe(true);

    await healWorkspace(ws);
    const projected = await readJson(getFreebuffProjectMcpPath(ws));
    expect(projected.mcpServers.search2ai).toEqual({ command: '/bin/search2ai-mcp', args: [] });

    const after = await auditWorkspace(ws);
    expect(after.issues.some(issue => issue.message.includes('Freebuff projection'))).toBe(false);
  });

  test('initWorkspace projects existing hub servers into .agents/mcp.json', async () => {
    await fsp.writeFile(path.join(ws, '.mcp.json'), JSON.stringify({
      mcpServers: { search2ai: { command: '/bin/search2ai-mcp', enabled: true } }
    }));

    await initWorkspace(ws);

    const projected = await readJson(getFreebuffProjectMcpPath(ws));
    expect(projected.mcpServers.search2ai).toEqual({ command: '/bin/search2ai-mcp', args: [] });
  });
});
