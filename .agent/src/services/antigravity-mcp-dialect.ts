import type { McpServerConfig } from '../types';
import { isHostManagedMcpEntry } from './host-managed';

/**
 * Antigravity MCP dialect translation.
 *
 * Antigravity (App, CLI and IDE) reads a `mcp_config.json` with an `mcpServers` map. The shared
 * hub `.mcp.json` uses a near-identical shape, but three differences make a symlink wrong:
 *
 * - Antigravity accepts only `command`, `args`, `env`, `cwd` (stdio) and `url`/`serverUrl`,
 *   `headers` (Streamable HTTP); hub-only keys (`enabled`, `description`, `type`, `transport`)
 *   are not part of its schema;
 * - dormancy is spelled `disabled: true`, not `enabled: false`;
 * - the legacy SSE transport is not supported at all, so a declaration that asks for it has to
 *   be skipped and reported rather than written verbatim.
 */

export interface AntigravityProjectionIssue {
  server: string;
  reason: string;
}

/** True when the hub declaration asks the manager to keep the server off. */
function isDormant(config: McpServerConfig): boolean {
  return config.enabled === false || config.disabled === true;
}

/**
 * Translates one hub server declaration into an Antigravity-valid entry.
 *
 * @param config Hub server declaration from `.mcp.json` or user scope.
 * @returns The Antigravity entry plus a reason when Antigravity would refuse the declaration.
 */
export function buildAntigravityMcpEntry(
  config: McpServerConfig
): { ok: true; entry: Record<string, unknown> } | { ok: false; reason: string } {
  if (!config || typeof config !== 'object') {
    return { ok: false, reason: 'declaration is not an object' };
  }
  const raw = config as McpServerConfig & Record<string, unknown>;
  if (raw.transport === 'sse' || raw.type === 'sse') {
    return { ok: false, reason: 'Antigravity rejects legacy SSE transport; redeclare the server with a streamable HTTP url' };
  }

  const entry: Record<string, unknown> = {};
  const url = typeof raw.url === 'string' && raw.url
    ? raw.url
    : (typeof raw.serverUrl === 'string' && raw.serverUrl ? raw.serverUrl : undefined);
  const isHttp = Boolean(url) || raw.transport === 'streamable-http';

  if (isHttp) {
    if (!url) return { ok: false, reason: 'http transport requires a url' };
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, reason: `url "${url}" is not a valid URL` };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: `url "${url}" must use http or https` };
    }
    entry.url = url;
    if (raw.headers && Object.keys(raw.headers).length > 0) entry.headers = raw.headers;
  } else {
    if (!raw.command || typeof raw.command !== 'string') {
      return { ok: false, reason: 'stdio transport requires a command' };
    }
    entry.command = raw.command;
    entry.args = Array.isArray(raw.args) ? raw.args : [];
    if (raw.env && Object.keys(raw.env).length > 0) entry.env = raw.env;
    if (raw.cwd) entry.cwd = raw.cwd;
  }

  if (isDormant(config)) entry.disabled = true;
  return { ok: true, entry };
}

/**
 * Builds the whole Antigravity server map from hub declarations.
 *
 * @param servers Hub server declarations (workspace `.mcp.json` or user scope).
 * @returns Antigravity `mcpServers` payload plus every declaration Antigravity would refuse.
 */
export function buildAntigravityMcpServers(servers: Record<string, McpServerConfig>): {
  servers: Record<string, unknown>;
  issues: AntigravityProjectionIssue[];
} {
  const projected: Record<string, unknown> = {};
  const issues: AntigravityProjectionIssue[] = [];

  for (const [name, config] of Object.entries(servers ?? {})) {
    // An entry owned by another harness installer must not be projected into a second harness.
    if (isHostManagedMcpEntry(config, name)) continue;
    const built = buildAntigravityMcpEntry(config);
    if (!built.ok) {
      issues.push({ server: name, reason: built.reason });
      continue;
    }
    projected[name] = built.entry;
  }

  return { servers: projected, issues };
}
