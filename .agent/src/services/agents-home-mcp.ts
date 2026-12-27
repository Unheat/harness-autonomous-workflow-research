import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { AGENTS_HOME_MCP_FILE } from '../config';
import type { McpServerConfig } from '../types';
import {
  buildFreebuffMcpEntry,
  freebuffEntryProblems,
  isFreebuffDormant
} from './freebuff-mcp-dialect';

/**
 * Freebuff user-scope MCP projection.
 *
 * Freebuff reads `.agents/mcp.json` from the project, its parents and `~/.agents/mcp.json`
 * (later overrides), and it reads neither `.mcp.json` nor `~/.zcode/cli/config.json`. The home
 * file is therefore the only place a user-scope server can reach a Freebuff session in a
 * repository that declares no `.agents/mcp.json` of its own — without this projection the
 * manager reports a server as globally ON while Freebuff loads nothing.
 *
 * Freebuff validates the file with a strict schema: any extra key (`enabled`, `disabled`,
 * `description`, ...) invalidates the WHOLE file, so dormant servers are omitted instead of
 * being written with a marker. The home file is shared with hand-written declarations the
 * manager does not own, so this projection MERGES: managed names are upserted (or removed when
 * dormant) and every other row is preserved verbatim. A path that is a symlink into the hub is
 * refused instead of written through.
 */

export type AgentsHomeMcpState = 'current' | 'missing' | 'stale' | 'blocked';

export interface AgentsHomeMcpReport {
  state: AgentsHomeMcpState;
  path: string;
  /** Managed servers written to the projection. */
  servers: number;
  /** Managed names the file lacks, declares differently, or still lists while dormant. */
  missing: string[];
  /** Rows in the file Freebuff would reject (any extra key invalidates the whole file). */
  invalid: string[];
  /** True only when a sync actually rewrote the file. */
  changed: boolean;
}

function isDormant(cfg: McpServerConfig): boolean {
  return isFreebuffDormant(cfg);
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
 * Builds one projected row in Freebuff's strict dialect.
 *
 * @param cfg Hub declaration for the server.
 * @returns A Freebuff-valid declaration, or null when the server is dormant (omitted).
 */
export function buildAgentsHomeMcpEntry(cfg: McpServerConfig): Record<string, any> | null {
  if (isDormant(cfg)) return null;
  const built = buildFreebuffMcpEntry(cfg);
  return built.ok ? built.entry : null;
}

/** True when the projection path is a symlink, which would re-enter the hub. */
function isSymlinked(target: string): boolean {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Names of rows in the home file that Freebuff's strict schema would reject. */
function invalidRowNames(existing: Record<string, any>): string[] {
  return Object.entries(existing)
    .filter(([, entry]) => freebuffEntryProblems(entry).length > 0)
    .map(([name]) => name);
}

/** True when a managed server's row is out of step with its expected Freebuff projection. */
function isOutOfStep(existing: Record<string, any>, name: string, cfg: McpServerConfig): boolean {
  const expected = buildAgentsHomeMcpEntry(cfg);
  if (expected === null) return name in existing;
  return JSON.stringify(existing[name]) !== JSON.stringify(expected);
}

/**
 * Computes the projection state without writing anything.
 *
 * @param globalServers User-scope declarations from `~/.zcode/cli/config.json`.
 * @returns State, path and the managed names the file is missing or out of step on.
 */
export async function inspectAgentsHomeMcps(
  globalServers: Record<string, McpServerConfig>
): Promise<AgentsHomeMcpReport> {
  const managed = Object.keys(globalServers);
  if (isSymlinked(AGENTS_HOME_MCP_FILE)) {
    return { state: 'blocked', path: AGENTS_HOME_MCP_FILE, servers: managed.length, missing: [], invalid: [], changed: false };
  }
  const parsed = await readHomeFile();
  if (!parsed) {
    return { state: 'missing', path: AGENTS_HOME_MCP_FILE, servers: managed.length, missing: managed, invalid: [], changed: false };
  }
  const existing = serverMap(parsed);
  const missing = managed.filter(name => isOutOfStep(existing, name, globalServers[name]));
  return {
    state: missing.length > 0 ? 'stale' : 'current',
    path: AGENTS_HOME_MCP_FILE,
    servers: managed.length,
    missing,
    invalid: invalidRowNames(existing),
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
    return { state: 'blocked', path: AGENTS_HOME_MCP_FILE, servers: managed.length, missing: [], invalid: [], changed: false };
  }
  const parsed = (await readHomeFile()) ?? { mcpServers: {} };
  const existing = serverMap(parsed);
  let changed = false;
  for (const [name, cfg] of Object.entries(globalServers)) {
    const next = buildAgentsHomeMcpEntry(cfg);
    if (next === null) {
      if (name in existing) {
        delete existing[name];
        changed = true;
      }
      continue;
    }
    if (JSON.stringify(existing[name]) !== JSON.stringify(next)) {
      existing[name] = next;
      changed = true;
    }
  }
  if (!changed) {
    return {
      state: 'current',
      path: AGENTS_HOME_MCP_FILE,
      servers: managed.length,
      missing: [],
      invalid: invalidRowNames(existing),
      changed: false
    };
  }
  parsed.mcpServers = existing;
  await fsp.mkdir(path.dirname(AGENTS_HOME_MCP_FILE), { recursive: true });
  const tmp = `${AGENTS_HOME_MCP_FILE}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(parsed, null, 2) + '\n', 'utf-8');
  await fsp.rename(tmp, AGENTS_HOME_MCP_FILE);
  return {
    state: 'current',
    path: AGENTS_HOME_MCP_FILE,
    servers: managed.length,
    missing: [],
    invalid: invalidRowNames(existing),
    changed: true
  };
}
