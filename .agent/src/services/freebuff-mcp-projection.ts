import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import type { McpServerConfig } from '../types';
import {
  buildFreebuffMcpServers,
  serializeFreebuffMcpPayload,
  type FreebuffProjectionIssue
} from './freebuff-mcp-dialect';

/**
 * Freebuff workspace MCP projection.
 *
 * Freebuff reads `<workspace>/.agents/mcp.json` and never the shared `.mcp.json` hub. Its schema
 * is strict, so the hub's `enabled`/`disabled` keys cannot be copied or symlinked through: the
 * file is GENERATED from the hub in Freebuff's dialect (active servers only, no hub keys). A
 * symlink at the target would feed the hub dialect to Freebuff and let a Freebuff-side write
 * mutate `.mcp.json`, so it is refused and `harness heal` prunes it.
 */

export type FreebuffProjectionState = 'current' | 'missing' | 'stale' | 'blocked';

export interface FreebuffProjectMcpReport {
  state: FreebuffProjectionState;
  path: string;
  /** Servers the manager wants Freebuff to load. */
  servers: number;
  issues: FreebuffProjectionIssue[];
  /** True only when a sync actually rewrote the file. */
  changed: boolean;
}

/**
 * Resolves the generated Freebuff workspace MCP config path.
 *
 * @param workspaceRoot Absolute workspace path.
 * @returns Absolute path of `<workspace>/.agents/mcp.json`.
 */
export function getFreebuffProjectMcpPath(workspaceRoot: string): string {
  return path.join(path.resolve(workspaceRoot), '.agents', 'mcp.json');
}

function isSymlink(target: string): boolean {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Computes the project projection state without writing anything.
 *
 * @param workspaceRoot Workspace being inspected.
 * @param localServers Servers declared in the workspace `.mcp.json`.
 * @returns State, path, projected server count and per-server issues.
 */
export function inspectFreebuffProjectMcps(
  workspaceRoot: string,
  localServers: Record<string, McpServerConfig>
): FreebuffProjectMcpReport {
  const target = getFreebuffProjectMcpPath(workspaceRoot);
  const { servers: expected, issues } = buildFreebuffMcpServers(localServers);
  const count = Object.keys(expected).length;

  if (isSymlink(target)) return { state: 'blocked', path: target, servers: count, issues, changed: false };
  if (!fs.existsSync(target)) {
    return { state: count > 0 ? 'missing' : 'current', path: target, servers: count, issues, changed: false };
  }

  let current = '';
  try {
    current = fs.readFileSync(target, 'utf-8');
  } catch {
    current = '';
  }
  const matches = current === serializeFreebuffMcpPayload(expected);
  return { state: matches ? 'current' : 'stale', path: target, servers: count, issues, changed: false };
}

/**
 * Regenerates the Freebuff workspace projection from the hub declarations.
 *
 * A symlink at the target is refused (heal prunes it), and a workspace with no active servers
 * and no file yet is left untouched so Freebuff is never materialised needlessly.
 *
 * @param workspaceRoot Workspace being synced.
 * @param localServers Servers declared in the workspace `.mcp.json`.
 * @returns State after the sync, path, server count and issues.
 */
export async function syncFreebuffProjectMcps(
  workspaceRoot: string,
  localServers: Record<string, McpServerConfig>
): Promise<FreebuffProjectMcpReport> {
  const inspected = inspectFreebuffProjectMcps(workspaceRoot, localServers);
  if (inspected.state === 'blocked' || inspected.state === 'current') return inspected;

  const { servers } = buildFreebuffMcpServers(localServers);
  if (Object.keys(servers).length === 0 && !fs.existsSync(inspected.path)) return inspected;

  await fsp.mkdir(path.dirname(inspected.path), { recursive: true });
  const tmpPath = `${inspected.path}.tmp`;
  await fsp.writeFile(tmpPath, serializeFreebuffMcpPayload(servers), 'utf-8');
  await fsp.rename(tmpPath, inspected.path);

  return { ...inspected, state: 'current', changed: true };
}
