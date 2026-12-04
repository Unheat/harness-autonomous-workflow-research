import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { AGENTS_HOME_MCP_FILE } from '../config';
import type { McpServerConfig } from '../types';

/**
 * Freebuff user-scope MCP projection.
 *
 * Freebuff reads `.agents/mcp.json` from the project, its parents and `~/.agents/mcp.json`
 * (later overrides), and it reads neither `.mcp.json` nor `~/.zcode/cli/config.json`. The home
 * file is therefore the only place a user-scope server can reach a Freebuff session in a
 * repository that declares no `.agents/mcp.json` of its own — without this projection the
 * manager reports a server as globally ON while Freebuff loads nothing.
 *
 * The home file is shared with hand-written declarations the manager does not own, so this
 * projection MERGES: managed names are upserted and every other row is preserved verbatim. A
 * path that is a symlink into the hub is refused instead of written through, and dormant servers
 * project as `disabled: true` (Freebuff's spelling, not the hub's `enabled: false`).
 */

export type AgentsHomeMcpState = 'current' | 'missing' | 'stale' | 'blocked';

export interface AgentsHomeMcpReport {
  state: AgentsHomeMcpState;
  path: string;
  /** Managed servers written to the projection. */
  servers: number;
  /** Managed names the file lacks or declares differently; drives the doctor warning. */
  missing: string[];
  /** True only when a sync actually rewrote the file. */
  changed: boolean;
}

/** Hub-only keys that must not reach a Freebuff declaration. */
const HUB_ONLY_KEYS = ['enabled', 'description'] as const;

/** Freebuff spelling for a row that is listed but not connected. */
const FREEBUFF_DORMANT_KEY = 'disabled';

function isDormant(cfg: McpServerConfig): boolean {
  return cfg.enabled === false || cfg.disabled === true;
}

/** Reads the home file, or null when it is absent or unparseable. */
async function readHomeFile(): Promise<Record<string, any> | null> {
  if (!fs.existsSync(AGENTS_HOME_MCP_FILE)) return null;
  try {
    const raw = await fsp.readFile(AGENTS_HOME_MCP_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Returns the server map of a parsed home file, tolerating both accepted shapes. */
function serverMap(parsed: Record<string, any>): Record<string, any> {
  return (parsed.mcpServers || parsed) as Record<string, any>;
}

/**
 * Builds one projected row: hub config minus hub-only keys, plus Freebuff's dormant marker.
 *
 * @param cfg Hub declaration for the server.
 * @returns A Freebuff-valid declaration.
 */
export function buildAgentsHomeMcpEntry(cfg: McpServerConfig): Record<string, any> {
  const entry: Record<string, any> = { ...cfg };
  for (const key of HUB_ONLY_KEYS) delete entry[key];
  if (isDormant(cfg)) entry[FREEBUFF_DORMANT_KEY] = true;
  else delete entry[FREEBUFF_DORMANT_KEY];
  return entry;
}

/** True when the projection path is a symlink, which would re-enter the hub. */
function isSymlinked(target: string): boolean {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Computes the projection state without writing anything.
 *
 * @param globalServers User-scope declarations from `~/.zcode/cli/config.json`.
 * @returns State, path and the managed names the file is missing.
 */
export async function inspectAgentsHomeMcps(
  globalServers: Record<string, McpServerConfig>
): Promise<AgentsHomeMcpReport> {
  const managed = Object.keys(globalServers);
  if (isSymlinked(AGENTS_HOME_MCP_FILE)) {
    return { state: 'blocked', path: AGENTS_HOME_MCP_FILE, servers: managed.length, missing: [], changed: false };
  }
  const parsed = await readHomeFile();
  if (!parsed) {
    return { state: 'missing', path: AGENTS_HOME_MCP_FILE, servers: managed.length, missing: managed, changed: false };
  }
  const existing = serverMap(parsed);
  const missing = managed.filter(
    name => JSON.stringify(existing[name]) !== JSON.stringify(buildAgentsHomeMcpEntry(globalServers[name]))
  );
  return {
    state: missing.length > 0 ? 'stale' : 'current',
    path: AGENTS_HOME_MCP_FILE,
    servers: managed.length,
    missing,
    changed: false
  };
}

/**
 * Projects user scope into `~/.agents/mcp.json`, preserving every unmanaged row.
 *
 * @param globalServers User-scope declarations from `~/.zcode/cli/config.json`.
 * @returns The applied state; `changed` is false when the file already matched.
 */
export async function syncAgentsHomeMcps(
  globalServers: Record<string, McpServerConfig>
): Promise<AgentsHomeMcpReport> {
  const managed = Object.keys(globalServers);
  if (isSymlinked(AGENTS_HOME_MCP_FILE)) {
    return { state: 'blocked', path: AGENTS_HOME_MCP_FILE, servers: managed.length, missing: [], changed: false };
  }
  const parsed = (await readHomeFile()) ?? { mcpServers: {} };
  const existing = serverMap(parsed);
  let changed = false;
  for (const [name, cfg] of Object.entries(globalServers)) {
    const next = buildAgentsHomeMcpEntry(cfg);
    if (JSON.stringify(existing[name]) !== JSON.stringify(next)) {
      existing[name] = next;
      changed = true;
    }
  }
  if (!changed) {
    return { state: 'current', path: AGENTS_HOME_MCP_FILE, servers: managed.length, missing: [], changed: false };
  }
  parsed.mcpServers = existing;
  await fsp.mkdir(path.dirname(AGENTS_HOME_MCP_FILE), { recursive: true });
  const tmp = `${AGENTS_HOME_MCP_FILE}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(parsed, null, 2) + '\n', 'utf-8');
  await fsp.rename(tmp, AGENTS_HOME_MCP_FILE);
  return { state: 'current', path: AGENTS_HOME_MCP_FILE, servers: managed.length, missing: [], changed: true };
}
