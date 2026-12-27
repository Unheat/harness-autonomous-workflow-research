import type { McpServerConfig } from '../types';
import { isHostManagedMcpEntry } from './host-managed';

/**
 * Freebuff MCP dialect translation.
 *
 * Freebuff 0.2.39 validates every `.agents/mcp.json` it reads with a strict schema: each server
 * entry must be exactly a stdio object (`type?: "stdio"`, `command`, `args?`, `env?`) or an
 * http/sse object (`type?: "http" | "sse"`, `url`, `params?`, `headers?`). Any extra key —
 * including the hub's `enabled`, `disabled` and `description` — fails validation for the WHOLE
 * file, and Freebuff then loads no servers at all (the trust prompt prints `mcp.json: invalid
 * mcp.json`). Dormancy therefore cannot be expressed in the file: a dormant server is omitted
 * from the projection instead of being written with a marker.
 */

export interface FreebuffProjectionIssue {
  server: string;
  reason: string;
}

/** Keys Freebuff accepts on a stdio entry. */
const FREEBUFF_STDIO_KEYS = ['type', 'command', 'args', 'env'] as const;

/** Keys Freebuff accepts on an http/sse entry. */
const FREEBUFF_REMOTE_KEYS = ['type', 'url', 'params', 'headers'] as const;

/** True when the hub declaration asks the manager to keep the server off. */
export function isFreebuffDormant(config: McpServerConfig): boolean {
  return config.enabled === false || config.disabled === true;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && Object.values(value as Record<string, unknown>).every(item => typeof item === 'string');
}

/**
 * Translates one hub server declaration into a Freebuff-valid entry.
 *
 * @param config Hub server declaration from `.mcp.json` or user scope.
 * @returns The Freebuff entry plus a reason when Freebuff would reject the declaration.
 */
export function buildFreebuffMcpEntry(
  config: McpServerConfig
): { ok: true; entry: Record<string, unknown> } | { ok: false; reason: string } {
  if (!config || typeof config !== 'object') {
    return { ok: false, reason: 'declaration is not an object' };
  }
  const raw = config as McpServerConfig & Record<string, unknown>;
  const isSse = raw.type === 'sse' || raw.transport === 'sse';
  const isHttp = Boolean(raw.url)
    || isSse
    || raw.type === 'http'
    || raw.type === 'streamable-http'
    || raw.transport === 'streamable-http';

  if (raw.cwd) {
    return { ok: false, reason: 'Freebuff does not accept cwd on an MCP server declaration' };
  }

  if (isHttp) {
    const url = raw.url;
    if (!url || typeof url !== 'string') return { ok: false, reason: 'http transport requires a url' };
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, reason: `url "${url}" is not a valid URL` };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: `url "${url}" must use http or https` };
    }
    const entry: Record<string, unknown> = { type: isSse ? 'sse' : 'http', url };
    if (raw.headers !== undefined) {
      if (!isStringRecord(raw.headers)) return { ok: false, reason: 'headers must be a string map' };
      if (Object.keys(raw.headers).length > 0) entry.headers = raw.headers;
    }
    if (raw.params !== undefined) {
      if (!isStringRecord(raw.params)) return { ok: false, reason: 'params must be a string map' };
      if (Object.keys(raw.params).length > 0) entry.params = raw.params;
    }
    return { ok: true, entry };
  }

  if (!raw.command || typeof raw.command !== 'string') {
    return { ok: false, reason: 'stdio transport requires a command' };
  }
  if (raw.args !== undefined && (!Array.isArray(raw.args) || raw.args.some(arg => typeof arg !== 'string'))) {
    return { ok: false, reason: 'args must be an array of strings' };
  }
  const entry: Record<string, unknown> = { command: raw.command };
  entry.args = Array.isArray(raw.args) ? raw.args : [];
  if (raw.env !== undefined) {
    if (!isStringRecord(raw.env)) return { ok: false, reason: 'env must be a string map' };
    if (Object.keys(raw.env).length > 0) entry.env = raw.env;
  }
  return { ok: true, entry };
}

/**
 * Builds the whole Freebuff server map from hub declarations.
 *
 * Dormant servers are omitted: Freebuff has no disabled marker, and writing one would invalidate
 * the file. Host-managed entries are skipped like every other harness projection.
 *
 * @param servers Hub server declarations (workspace `.mcp.json` or user scope).
 * @returns Freebuff `mcpServers` payload plus every declaration Freebuff would refuse.
 */
export function buildFreebuffMcpServers(servers: Record<string, McpServerConfig>): {
  servers: Record<string, unknown>;
  issues: FreebuffProjectionIssue[];
} {
  const projected: Record<string, unknown> = {};
  const issues: FreebuffProjectionIssue[] = [];

  for (const [name, config] of Object.entries(servers ?? {})) {
    if (isHostManagedMcpEntry(config, name)) continue;
    if (isFreebuffDormant(config)) continue;
    const built = buildFreebuffMcpEntry(config);
    if (!built.ok) {
      issues.push({ server: name, reason: built.reason });
      continue;
    }
    projected[name] = built.entry;
  }

  return { servers: projected, issues };
}

/**
 * Checks one raw server entry against Freebuff's strict schema.
 *
 * Used to report rows the manager does not own (for example hand-written rows in
 * `~/.agents/mcp.json`) that would make Freebuff reject the whole file.
 *
 * @param entry Raw server entry from an `mcp.json` file.
 * @returns Human-readable problems; empty when Freebuff would accept the entry.
 */
export function freebuffEntryProblems(entry: unknown): string[] {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return ['entry is not an object'];
  const raw = entry as Record<string, unknown>;
  const problems: string[] = [];
  const isRemote = 'url' in raw || raw.type === 'http' || raw.type === 'sse';
  const allowed: readonly string[] = isRemote ? FREEBUFF_REMOTE_KEYS : FREEBUFF_STDIO_KEYS;

  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) problems.push(`unsupported key "${key}"`);
  }

  if (isRemote) {
    if (typeof raw.url !== 'string' || raw.url.length === 0) problems.push('url must be a non-empty string');
    if (raw.type !== undefined && raw.type !== 'http' && raw.type !== 'sse') {
      problems.push(`unsupported type "${String(raw.type)}"`);
    }
    if (raw.params !== undefined && !isStringRecord(raw.params)) problems.push('params must be a string map');
    if (raw.headers !== undefined && !isStringRecord(raw.headers)) problems.push('headers must be a string map');
  } else {
    if (typeof raw.command !== 'string' || raw.command.length === 0) problems.push('command must be a non-empty string');
    if (raw.type !== undefined && raw.type !== 'stdio') problems.push(`unsupported type "${String(raw.type)}"`);
    if (raw.args !== undefined && (!Array.isArray(raw.args) || raw.args.some(arg => typeof arg !== 'string'))) {
      problems.push('args must be an array of strings');
    }
    if (raw.env !== undefined && !isStringRecord(raw.env)) problems.push('env must be a string map');
  }

  return problems;
}

/**
 * Serializes a Freebuff `mcpServers` map into the exact file shape Freebuff reads.
 *
 * @param servers Projected server map.
 * @returns Pretty-printed JSON with a trailing newline.
 */
export function serializeFreebuffMcpPayload(servers: Record<string, unknown>): string {
  return JSON.stringify({ mcpServers: servers }, null, 2) + '\n';
}
