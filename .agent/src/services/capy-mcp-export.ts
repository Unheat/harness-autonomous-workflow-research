import fs from 'node:fs';
import path from 'node:path';
import { CAPY_PROJECT_DIR } from '../config';
import type { McpServerConfig } from '../types';
import { isHostManagedMcpEntry } from './host-managed';

/**
 * Capy MCP export.
 *
 * Capy reads MCP servers only from the Capy app (Settings -> MCP & plugins) or a plugin's
 * `mcp.json`. No repository file is read, including `.mcp.json`, `.agents/mcp.json` and
 * Antigravity's `.agents/mcp_config.json`. The manager therefore cannot project MCP into Capy
 * like it does for pi or Antigravity; the bridge is an export that matches the app's Advanced
 * import: pasted Claude Code `mcpServers` JSON, parsed into the add form.
 *
 * The export carries the workspace's effective active servers (user scope overrides workspace
 * scope, exactly as the manager resolves them), strips hub-only keys, normalizes Streamable HTTP
 * to `type: "http"`, and reports every declaration Capy would refuse or misread instead of
 * writing something the app will drop.
 */

/** Capy derives its tool prefix from the server name; its key grammar is stricter than the hub's. */
export const CAPY_SERVER_KEY_PATTERN = /^[a-z][a-z0-9-]*$/;

/** Values that look like shell variable references; Capy imports them literally. */
const VARIABLE_REFERENCE_PATTERN = /\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/;

export interface CapyExportIssue {
  server: string;
  reason: string;
}

export interface CapyMcpExport {
  /** Paste-ready Claude Code `mcpServers` payload. */
  payload: { mcpServers: Record<string, Record<string, unknown>> };
  /** Servers present in the payload, sorted for stable output. */
  included: string[];
  /** Active declarations left out because Capy would refuse them or another installer owns them. */
  skipped: CapyExportIssue[];
  /** Declarations Capy accepts but will misread (no variable expansion). */
  warnings: string[];
}

/** True when the workspace carries Capy configuration (`.capy/rules/` or `.capy/setup.json`). */
export function isCapyWorkspace(workspaceRoot: string): boolean {
  return fs.existsSync(path.join(workspaceRoot, CAPY_PROJECT_DIR));
}

function isDormant(config: McpServerConfig): boolean {
  return config.enabled === false || config.disabled === true;
}

/**
 * Translates one active hub declaration into the Claude Code `mcpServers` entry Capy imports.
 *
 * @param name Server key; Capy requires lowercase letters, digits and hyphens, starting with a letter.
 * @param config Hub server declaration from `.mcp.json` or user scope.
 * @returns The entry plus warnings, or a reason when Capy would refuse the declaration.
 */
export function buildCapyMcpEntry(
  name: string,
  config: McpServerConfig
): { ok: true; entry: Record<string, unknown>; warnings: string[] } | { ok: false; reason: string } {
  if (!config || typeof config !== 'object') {
    return { ok: false, reason: 'declaration is not an object' };
  }
  if (!CAPY_SERVER_KEY_PATTERN.test(name)) {
    return { ok: false, reason: 'Capy server keys must start with a lowercase letter and use only lowercase letters, digits and hyphens' };
  }
  const raw = config as McpServerConfig & Record<string, unknown>;
  if (raw.transport === 'sse' || raw.type === 'sse') {
    return { ok: false, reason: 'Capy documents Streamable HTTP for remote servers; redeclare it with a streamable HTTP url' };
  }

  const entry: Record<string, unknown> = {};
  const url = typeof raw.url === 'string' && raw.url ? raw.url : undefined;
  const isHttp = Boolean(url) || raw.transport === 'streamable-http' || raw.type === 'http' || raw.type === 'streamable-http';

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
    entry.type = 'http';
    entry.url = url;
    if (raw.headers && Object.keys(raw.headers).length > 0) entry.headers = raw.headers;
  } else {
    if (!raw.command || typeof raw.command !== 'string') {
      return { ok: false, reason: 'stdio transport requires a command' };
    }
    entry.command = raw.command;
    if (Array.isArray(raw.args) && raw.args.length > 0) entry.args = raw.args;
    if (raw.env && Object.keys(raw.env).length > 0) entry.env = raw.env;
    if (raw.cwd) entry.cwd = raw.cwd;
  }

  const warnings: string[] = [];
  for (const [scope, values] of [['headers', raw.headers], ['env', raw.env]] as const) {
    if (!values || typeof values !== 'object') continue;
    for (const [key, value] of Object.entries(values)) {
      if (typeof value === 'string' && VARIABLE_REFERENCE_PATTERN.test(value)) {
        warnings.push(`MCP server "${name}" ${scope}.${key} looks like a variable reference; Capy does not expand variables, so the value is imported literally.`);
      }
    }
  }

  return { ok: true, entry, warnings };
}

/**
 * Builds the Capy import payload from the manager's two scopes.
 *
 * User scope wins over workspace scope. A dormant user-scope row blocks an active workspace row
 * (the manager reports that server OFF), so the workspace copy is not exported.
 *
 * @param localServers Servers declared in the workspace `.mcp.json`.
 * @param globalServers User-scope declarations from `~/.zcode/cli/config.json`.
 * @returns Import payload, included names, skipped declarations and warnings.
 */
export function buildCapyMcpExport(
  localServers: Record<string, McpServerConfig>,
  globalServers: Record<string, McpServerConfig>
): CapyMcpExport {
  const names = [...new Set([
    ...Object.keys(globalServers ?? {}),
    ...Object.keys(localServers ?? {})
  ])].sort();
  const mcpServers: Record<string, Record<string, unknown>> = {};
  const skipped: CapyExportIssue[] = [];
  const warnings: string[] = [];

  for (const name of names) {
    const globalConfig = globalServers?.[name];
    const localConfig = localServers?.[name];
    let config: McpServerConfig | undefined;

    if (globalConfig && !isDormant(globalConfig)) {
      config = globalConfig;
    } else if (globalConfig && isDormant(globalConfig)) {
      if (localConfig && !isDormant(localConfig)) {
        skipped.push({ server: name, reason: 'disabled in user scope; global user scope overrides the workspace declaration' });
      }
      continue;
    } else if (localConfig && !isDormant(localConfig)) {
      config = localConfig;
    } else {
      continue;
    }

    if (isHostManagedMcpEntry(config, name)) {
      skipped.push({ server: name, reason: 'owned by its installer; manage it with that installer' });
      continue;
    }
    const built = buildCapyMcpEntry(name, config);
    if (!built.ok) {
      skipped.push({ server: name, reason: built.reason });
      continue;
    }
    mcpServers[name] = built.entry;
    warnings.push(...built.warnings);
  }

  return { payload: { mcpServers }, included: Object.keys(mcpServers), skipped, warnings };
}
