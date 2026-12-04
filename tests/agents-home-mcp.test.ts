import './isolated-home';
import { describe, test, expect, beforeEach } from 'bun:test';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const { AGENTS_HOME_MCP_FILE } = await import('../.agent/src/config');
const { buildAgentsHomeMcpEntry, inspectAgentsHomeMcps, syncAgentsHomeMcps } = await import(
  '../.agent/src/services/agents-home-mcp'
);

/** Writes a home file in the shape Freebuff reads. */
async function writeHome(servers: Record<string, any>): Promise<void> {
  await fsp.mkdir(path.dirname(AGENTS_HOME_MCP_FILE), { recursive: true });
  await fsp.writeFile(AGENTS_HOME_MCP_FILE, JSON.stringify({ mcpServers: servers }, null, 2));
}

async function readHome(): Promise<Record<string, any>> {
  const parsed = JSON.parse(await fsp.readFile(AGENTS_HOME_MCP_FILE, 'utf-8'));
  return parsed.mcpServers || parsed;
}

describe('Freebuff user-scope MCP projection', () => {
  beforeEach(() => {
    fs.rmSync(AGENTS_HOME_MCP_FILE, { force: true });
  });

  test('creates the file when absent and projects the hub spelling to disabled', async () => {
    const report = await syncAgentsHomeMcps({
      hyperresearch: { command: '/bin/hyperresearch', args: ['mcp'] },
      rea: { command: '/bin/rea', args: ['mcp'], enabled: false }
    });

    expect(report.state).toBe('current');
    expect(report.changed).toBe(true);

    const home = await readHome();
    expect(home.hyperresearch.command).toBe('/bin/hyperresearch');
    expect(home.hyperresearch.args).toEqual(['mcp']);
    // Hub says enabled: false; Freebuff only understands disabled: true.
    expect(home.rea.disabled).toBe(true);
    expect(home.rea.enabled).toBeUndefined();
  });

  test('preserves unmanaged declarations the manager does not own', async () => {
    await writeHome({ 'desktop-commander': { command: 'node', args: ['server.js'] } });

    await syncAgentsHomeMcps({ search2ai: { command: '/bin/search2ai-mcp' } });

    const home = await readHome();
    expect(home['desktop-commander']).toEqual({ command: 'node', args: ['server.js'] });
    expect(home.search2ai.command).toBe('/bin/search2ai-mcp');
  });

  test('clears the dormant marker when the hub re-enables a server', async () => {
    await writeHome({ hyperresearch: { command: '/bin/hyperresearch', args: ['mcp'], disabled: true } });

    await syncAgentsHomeMcps({ hyperresearch: { command: '/bin/hyperresearch', args: ['mcp'] } });

    const home = await readHome();
    expect(home.hyperresearch.disabled).toBeUndefined();
  });

  test('is idempotent: a second sync reports no change', async () => {
    const servers = { hyperresearch: { command: '/bin/hyperresearch', args: ['mcp'] } };
    await syncAgentsHomeMcps(servers);
    const second = await syncAgentsHomeMcps(servers);

    expect(second.changed).toBe(false);
    expect(second.state).toBe('current');
  });

  test('refuses to write through a symlink back into the hub', async () => {
    const hub = path.join(path.dirname(AGENTS_HOME_MCP_FILE), 'hub-mcp.json');
    await fsp.writeFile(hub, JSON.stringify({ mcpServers: {} }));
    await fsp.symlink(hub, AGENTS_HOME_MCP_FILE);

    const report = await syncAgentsHomeMcps({ hyperresearch: { command: '/bin/hyperresearch' } });

    expect(report.state).toBe('blocked');
    expect(JSON.parse(await fsp.readFile(hub, 'utf-8')).mcpServers.hyperresearch).toBeUndefined();
  });

  test('inspect reports managed names the file lacks or declares differently', async () => {
    await writeHome({ search2ai: { command: '/bin/old' } });

    const report = await inspectAgentsHomeMcps({
      search2ai: { command: '/bin/search2ai-mcp' },
      hyperresearch: { command: '/bin/hyperresearch', args: ['mcp'] }
    });

    expect(report.state).toBe('stale');
    expect(report.missing.sort()).toEqual(['hyperresearch', 'search2ai']);
  });

  test('buildAgentsHomeMcpEntry strips hub-only keys', () => {
    const entry = buildAgentsHomeMcpEntry({
      command: '/bin/x',
      enabled: false,
      description: 'hub note'
    });

    expect(entry.enabled).toBeUndefined();
    expect(entry.description).toBeUndefined();
    expect(entry.disabled).toBe(true);
  });
});
