import './isolated-home';
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const { buildCapyMcpEntry, buildCapyMcpExport, CAPY_SERVER_KEY_PATTERN } = await import(
  '../.agent/src/services/capy-mcp-export'
);
const { reconcileWorkspaceAdapters } = await import('../.agent/src/workspace');
const { auditWorkspace } = await import('../.agent/src/doctor');
const { executeCliCommand } = await import('../.agent/scripts/cli-commands');
const { GLOBAL_ZCODE_CONFIG } = await import('../.agent/src/config');

const originalGlobalConfig = fs.readFileSync(GLOBAL_ZCODE_CONFIG, 'utf-8');
let ws: string;

async function setGlobalServers(servers: Record<string, unknown>): Promise<void> {
  await fsp.writeFile(GLOBAL_ZCODE_CONFIG, JSON.stringify({ mcp: { servers } }, null, 2) + '\n', 'utf-8');
}

beforeEach(async () => {
  ws = await fsp.mkdtemp(path.join(os.tmpdir(), 'capy-projection-test-'));
  await setGlobalServers({});
});

afterEach(async () => {
  await fsp.rm(ws, { recursive: true, force: true });
  await fsp.writeFile(GLOBAL_ZCODE_CONFIG, originalGlobalConfig, 'utf-8');
});

describe('Capy MCP export', () => {
  test('exports active stdio and remote servers in Claude Code mcpServers shape', () => {
    const report = buildCapyMcpExport({
      'codebase-memory': {
        command: '/bin/mem',
        args: ['--stdio'],
        env: { DEBUG: '1' },
        description: 'hub note',
        enabled: true
      },
      'remote-docs': {
        url: 'https://mcp.example.com/mcp',
        headers: { 'X-Key': 'abc' },
        enabled: true
      },
      'off-server': { command: '/bin/off', enabled: false, disabled: true }
    }, {});

    expect(report.included).toEqual(['codebase-memory', 'remote-docs']);
    expect(report.payload).toEqual({
      mcpServers: {
        'codebase-memory': { command: '/bin/mem', args: ['--stdio'], env: { DEBUG: '1' } },
        'remote-docs': { type: 'http', url: 'https://mcp.example.com/mcp', headers: { 'X-Key': 'abc' } }
      }
    });
    expect(report.skipped).toEqual([]);
    expect(report.warnings).toEqual([]);
  });

  test('user scope overrides workspace scope and a dormant global row blocks a local server', () => {
    const report = buildCapyMcpExport(
      {
        shared: { command: '/bin/local-shared', enabled: true },
        blocked: { command: '/bin/local-blocked', enabled: true },
        'local-only': { command: '/bin/local-only', enabled: true }
      },
      {
        shared: { command: '/bin/global-shared' },
        blocked: { command: '/bin/global-blocked', enabled: false }
      }
    );

    expect(report.included).toEqual(['local-only', 'shared']);
    expect(report.payload.mcpServers.shared).toEqual({ command: '/bin/global-shared' });
    const blocked = report.skipped.find(issue => issue.server === 'blocked');
    expect(blocked?.reason).toContain('disabled in user scope');
  });

  test('skips declarations Capy would refuse and installer-owned entries', () => {
    const report = buildCapyMcpExport({
      sse: { url: 'https://x/sse', transport: 'sse' },
      'bad-url': { url: 'not a url' },
      'no-command': { args: ['--stdio'] } as any,
      Bad_Name: { command: '/bin/x' },
      hindsight: { command: 'node', args: ['x.js'], env: { HINDSIGHT_MCP_HARNESS: 'claude' } },
      bili: { command: 'node', args: ['/opt/node_modules/billion-context/dist/mcp.js'] }
    }, {});

    expect(report.included).toEqual([]);
    expect(report.skipped).toHaveLength(6);
    const reasonOf = (name: string) => report.skipped.find(issue => issue.server === name)?.reason ?? '';
    expect(reasonOf('sse')).toContain('Streamable HTTP');
    expect(reasonOf('bad-url')).toContain('not a valid URL');
    expect(reasonOf('no-command')).toContain('command');
    expect(reasonOf('Bad_Name')).toContain('lowercase letter');
    expect(reasonOf('hindsight')).toContain('installer');
    expect(reasonOf('bili')).toContain('installer');
  });

  test('warns on variable-reference values because Capy does not expand variables', () => {
    const report = buildCapyMcpExport({
      auth: { url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer $MY_TOKEN' }, enabled: true },
      'env-ref': { command: '/bin/x', env: { API_KEY: '${API_KEY}' }, enabled: true }
    }, {});

    expect(report.included).toEqual(['auth', 'env-ref']);
    expect(report.warnings).toHaveLength(2);
    expect(report.warnings.join(' ')).toContain('does not expand variables');
    expect(report.warnings.join(' ')).toContain('headers.Authorization');
    expect(report.warnings.join(' ')).toContain('env.API_KEY');
  });

  test('returns an empty map when no server is active', () => {
    const report = buildCapyMcpExport({}, {});
    expect(report).toEqual({ payload: { mcpServers: {} }, included: [], skipped: [], warnings: [] });
  });

  test('accepts Capy key grammar and rejects keys Capy cannot use as a tool prefix', () => {
    expect(CAPY_SERVER_KEY_PATTERN.test('search2ai')).toBe(true);
    expect(CAPY_SERVER_KEY_PATTERN.test('1bad')).toBe(false);
    expect(CAPY_SERVER_KEY_PATTERN.test('Bad_Name')).toBe(false);

    const built = buildCapyMcpEntry('docs', { command: '/bin/docs', cwd: '/tmp/repo', enabled: true });
    expect(built.ok).toBe(true);
    if (built.ok) expect(built.entry).toEqual({ command: '/bin/docs', cwd: '/tmp/repo' });
  });
});

describe('Capy native skill discovery', () => {
  test('prunes a redundant .capy/skills symlink, keeps a physical folder and never creates .capy', async () => {
    await fsp.mkdir(path.join(ws, '.agents', 'skills'), { recursive: true });
    await fsp.mkdir(path.join(ws, '.capy'), { recursive: true });
    const link = path.join(ws, '.capy', 'skills');
    await fsp.symlink('../.agents/skills', link);

    const actions = await reconcileWorkspaceAdapters(ws);
    expect(await fsp.lstat(link).catch(() => null)).toBeNull();
    expect(actions.some(action => action.includes('Pruned redundant .capy/skills adapter'))).toBe(true);

    await fsp.mkdir(link, { recursive: true });
    await reconcileWorkspaceAdapters(ws);
    expect((await fsp.lstat(link)).isDirectory()).toBe(true);

    const fresh = await fsp.mkdtemp(path.join(os.tmpdir(), 'capy-fresh-'));
    try {
      await fsp.mkdir(path.join(fresh, '.agents', 'skills'), { recursive: true });
      await reconcileWorkspaceAdapters(fresh);
      expect(fs.existsSync(path.join(fresh, '.capy'))).toBe(false);
    } finally {
      await fsp.rm(fresh, { recursive: true, force: true });
    }
  });
});

describe('Capy workspace diagnostics', () => {
  test('warns only in a .capy workspace that active MCP servers do not load from .mcp.json', async () => {
    await fsp.writeFile(path.join(ws, '.mcp.json'), JSON.stringify({
      mcpServers: { docs: { command: '/bin/docs', enabled: true } }
    }));

    const quiet = await auditWorkspace(ws);
    expect(quiet.issues.some(issue => issue.message.includes('Capy reads MCP servers only from the Capy app'))).toBe(false);

    await fsp.mkdir(path.join(ws, '.capy'), { recursive: true });
    const flagged = await auditWorkspace(ws);
    const capyIssue = flagged.issues.find(issue => issue.message.includes('Capy reads MCP servers only from the Capy app'));
    expect(capyIssue?.severity).toBe('warning');
    expect(capyIssue?.message).toContain('docs');
    expect(capyIssue?.message).toContain('harness mcp export capy');
  });
});

describe('harness mcp export capy CLI', () => {
  test('prints JSON to stdout and notes to stderr', async () => {
    await fsp.writeFile(path.join(ws, '.mcp.json'), JSON.stringify({
      mcpServers: {
        docs: { command: '/bin/docs', args: ['mcp'], enabled: true },
        'old-sse': { url: 'https://x/sse', transport: 'sse' }
      }
    }));

    const out: string[] = [];
    const err: string[] = [];
    const originalLog = console.log;
    const originalError = console.error;
    console.log = (...parts: unknown[]) => { out.push(parts.map(String).join(' ')); };
    console.error = (...parts: unknown[]) => { err.push(parts.map(String).join(' ')); };
    try {
      await executeCliCommand('mcp', ['export', 'capy'], ws);
    } finally {
      console.log = originalLog;
      console.error = originalError;
    }

    expect(JSON.parse(out.join('\n'))).toEqual({
      mcpServers: { docs: { command: '/bin/docs', args: ['mcp'] } }
    });
    expect(err.join('\n')).toContain('Skipped "old-sse"');
    expect(err.join('\n')).toContain('Settings → MCP & plugins → Add server → Advanced');
  });
});
