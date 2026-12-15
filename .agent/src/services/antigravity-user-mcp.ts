import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { ANTIGRAVITY_CONFIG_DIR, ANTIGRAVITY_GLOBAL_MCP_FILE } from '../config';
import type { McpServerConfig } from '../types';
import { buildAntigravityMcpServers, type AntigravityProjectionIssue } from './antigravity-mcp-dialect';

/**
 * Antigravity user-scope MCP projection.
 *
 * Antigravity reads `~/.gemini/config/mcp_config.json` (App, CLI and IDE) and never the manager's
 * user store (`~/.zcode/cli/config.json`) or `.mcp.json`. The file is shared with declarations a
 * user wrote by hand, so this projection MERGES: names the manager declares are upserted, rows it
 * never wrote are preserved verbatim. A ledger beside the config records the names the manager
 * wrote, so a server removed from user scope is pruned from Antigravity without touching foreign
 * rows. Nothing is created on a machine that has no `~/.gemini/config`.
 */

export const ANTIGRAVITY_MCP_LEDGER_BASENAME = '.harness-mcp-projection.json';

export type AntigravityUserMcpState = 'current' | 'missing' | 'stale' | 'blocked';

export interface AntigravityUserMcpReport {
  state: AntigravityUserMcpState;
  path: string;
  /** User-scope servers the manager wants Antigravity to load (or list as disabled). */
  servers: number;
  /** Managed names whose row is absent, different, or still present after removal. */
  drift: string[];
  issues: AntigravityProjectionIssue[];
  /** True only when a sync actually rewrote the file. */
  changed: boolean;
  /** Why a blocked target was refused (symlink, unreadable JSON). */
  reason?: string;
}

/** True when Antigravity is configured on this machine (its global config root exists). */
export function isAntigravityInstalled(): boolean {
  return fs.existsSync(ANTIGRAVITY_CONFIG_DIR);
}

/** Ledger of rows this manager wrote, beside the global Antigravity config. */
export function getAntigravityMcpLedgerPath(): string {
  return path.join(ANTIGRAVITY_CONFIG_DIR, ANTIGRAVITY_MCP_LEDGER_BASENAME);
}

function isSymlink(target: string): boolean {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
}

function readJsonObject(target: string): { ok: boolean; value: Record<string, any> | null } {
  if (!fs.existsSync(target)) return { ok: true, value: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(target, 'utf-8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, value: null };
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, value: null };
  }
}

function serverMap(root: Record<string, any>): Record<string, any> {
  const map = root.mcpServers;
  return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
}

/** Server names recorded by earlier syncs as manager-written. */
function readLedger(): string[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(getAntigravityMcpLedgerPath(), 'utf-8'));
    const servers = Array.isArray(parsed?.servers) ? parsed.servers : [];
    return servers.filter((name: unknown): name is string => typeof name === 'string');
  } catch {
    return [];
  }
}

async function writeLedger(names: string[]): Promise<void> {
  await fsp.mkdir(ANTIGRAVITY_CONFIG_DIR, { recursive: true });
  const payload = JSON.stringify({ version: 1, servers: [...new Set(names)].sort() }, null, 2) + '\n';
  await fsp.writeFile(getAntigravityMcpLedgerPath(), payload, 'utf-8');
}

/**
 * Computes the Antigravity user-scope projection state without writing anything.
 *
 * @param globalServers User-scope declarations from `~/.zcode/cli/config.json`.
 * @returns State, path, drift and per-server issues.
 */
export function inspectAntigravityUserMcps(
  globalServers: Record<string, McpServerConfig>
): AntigravityUserMcpReport {
  const projected = buildAntigravityMcpServers(globalServers);
  const expected = projected.servers;
  const count = Object.keys(expected).length;
  const base = { path: ANTIGRAVITY_GLOBAL_MCP_FILE, servers: count, issues: projected.issues, changed: false };

  if (!isAntigravityInstalled()) return { ...base, state: 'current', drift: [] };
  if (isSymlink(ANTIGRAVITY_GLOBAL_MCP_FILE)) {
    return { ...base, state: 'blocked', drift: [], reason: 'a symlink into another config' };
  }
  const parsed = readJsonObject(ANTIGRAVITY_GLOBAL_MCP_FILE);
  if (!parsed.ok) {
    return { ...base, state: 'blocked', drift: [], reason: 'not a valid JSON object' };
  }
  if (parsed.value === null) {
    return { ...base, state: count > 0 ? 'missing' : 'current', drift: Object.keys(expected).sort() };
  }

  const existing = serverMap(parsed.value);
  const ledger = readLedger();
  const drift = new Set<string>();
  for (const name of Object.keys(expected)) {
    if (JSON.stringify(existing[name]) !== JSON.stringify(expected[name])) drift.add(name);
  }
  // A row the manager wrote that is no longer declared in user scope must be pruned on sync.
  for (const name of ledger) {
    if (!(name in expected) && name in existing) drift.add(name);
  }
  return { ...base, state: drift.size > 0 ? 'stale' : 'current', drift: [...drift].sort() };
}

/**
 * Projects user scope into the global Antigravity config, preserving foreign rows.
 *
 * @param globalServers User-scope declarations from `~/.zcode/cli/config.json`.
 * @returns State after the sync; `changed` is false when nothing was written.
 */
export async function syncAntigravityUserScopeMcps(
  globalServers: Record<string, McpServerConfig>
): Promise<AntigravityUserMcpReport> {
  const inspected = inspectAntigravityUserMcps(globalServers);
  if (inspected.state === 'blocked' || inspected.state === 'current') return inspected;

  const { servers: expected } = buildAntigravityMcpServers(globalServers);
  const parsed = readJsonObject(ANTIGRAVITY_GLOBAL_MCP_FILE);
  const existingRoot = parsed.ok && parsed.value ? parsed.value : { mcpServers: {} };
  const existing = serverMap(existingRoot);

  // Own names are the ledger (written earlier) plus the current declaration set (adopted).
  const managed = new Set([...readLedger(), ...Object.keys(expected)]);
  for (const name of managed) delete existing[name];
  for (const [name, entry] of Object.entries(expected)) existing[name] = entry;

  const payload = { ...existingRoot, mcpServers: existing };
  await fsp.mkdir(ANTIGRAVITY_CONFIG_DIR, { recursive: true });
  const tmpPath = `${ANTIGRAVITY_GLOBAL_MCP_FILE}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf-8');
  await fsp.rename(tmpPath, ANTIGRAVITY_GLOBAL_MCP_FILE);
  await writeLedger(Object.keys(expected));

  return { ...inspected, state: 'current', drift: [], changed: true };
}
