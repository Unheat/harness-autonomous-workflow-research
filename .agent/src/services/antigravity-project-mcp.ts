import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { ANTIGRAVITY_PROJECT_MCP_BASENAME } from '../config';
import type { McpServerConfig } from '../types';
import { buildAntigravityMcpServers, type AntigravityProjectionIssue } from './antigravity-mcp-dialect';

/**
 * Antigravity workspace MCP projection.
 *
 * Antigravity reads `<workspace>/.agents/mcp_config.json` and never the shared `.mcp.json` hub.
 * Without a generated projection the manager shows workspace servers as ON while Antigravity
 * loads none of them. The file is therefore GENERATED from the hub (never symlinked): the
 * dialects differ, and an Antigravity-side write must not mutate `.mcp.json` through a link.
 * The `mcpServers` map is owned by the manager; unrelated top-level keys in the file are kept.
 */

export type AntigravityProjectionState = 'current' | 'missing' | 'stale' | 'blocked';

export interface AntigravityProjectMcpReport {
  state: AntigravityProjectionState;
  path: string;
  /** Servers the manager wants Antigravity to load (or list as disabled). */
  servers: number;
  issues: AntigravityProjectionIssue[];
  /** True only when a sync actually rewrote the file. */
  changed: boolean;
}

/**
 * Resolves the generated Antigravity workspace MCP config path.
 *
 * @param workspaceRoot Absolute workspace path.
 * @returns Absolute path of `<workspace>/.agents/mcp_config.json`.
 */
export function getAntigravityProjectMcpPath(workspaceRoot: string): string {
  return path.join(path.resolve(workspaceRoot), '.agents', ANTIGRAVITY_PROJECT_MCP_BASENAME);
}

function isSymlink(target: string): boolean {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Reads an existing config object, returning `{}` when it is absent or unreadable. */
function readConfigObject(target: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(fs.readFileSync(target, 'utf-8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function readServerMap(root: Record<string, unknown>): Record<string, unknown> {
  const map = root.mcpServers;
  return map && typeof map === 'object' && !Array.isArray(map) ? map as Record<string, unknown> : {};
}

/**
 * Computes the project projection state without writing anything.
 *
 * @param workspaceRoot Workspace being inspected.
 * @param localServers Servers declared in the workspace `.mcp.json`.
 * @returns State, path, projected server count and per-server issues.
 */
export function inspectAntigravityProjectMcps(
  workspaceRoot: string,
  localServers: Record<string, McpServerConfig>
): AntigravityProjectMcpReport {
  const target = getAntigravityProjectMcpPath(workspaceRoot);
  const { servers: expected, issues } = buildAntigravityMcpServers(localServers);
  const count = Object.keys(expected).length;

  if (isSymlink(target)) return { state: 'blocked', path: target, servers: count, issues, changed: false };
  if (!fs.existsSync(target)) {
    return { state: count > 0 ? 'missing' : 'current', path: target, servers: count, issues, changed: false };
  }

  const actual = readServerMap(readConfigObject(target));
  const matches = JSON.stringify(actual) === JSON.stringify(expected);
  return { state: matches ? 'current' : 'stale', path: target, servers: count, issues, changed: false };
}

/**
 * Regenerates the Antigravity workspace projection from the hub declarations.
 *
 * A symlink at the target is refused (heal prunes it), and a workspace with no servers and no
 * file yet is left untouched so Antigravity is never materialised needlessly.
 *
 * @param workspaceRoot Workspace being synced.
 * @param localServers Servers declared in the workspace `.mcp.json`.
 * @returns State after the sync, path, server count and issues.
 */
export async function syncAntigravityProjectMcps(
  workspaceRoot: string,
  localServers: Record<string, McpServerConfig>
): Promise<AntigravityProjectMcpReport> {
  const inspected = inspectAntigravityProjectMcps(workspaceRoot, localServers);
  if (inspected.state === 'blocked' || inspected.state === 'current') return inspected;

  const { servers } = buildAntigravityMcpServers(localServers);
  if (Object.keys(servers).length === 0 && !fs.existsSync(inspected.path)) return inspected;

  await fsp.mkdir(path.dirname(inspected.path), { recursive: true });
  const payload = { ...readConfigObject(inspected.path), mcpServers: servers };
  const tmpPath = `${inspected.path}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf-8');
  await fsp.rename(tmpPath, inspected.path);

  return { ...inspected, state: 'current', changed: true };
}
