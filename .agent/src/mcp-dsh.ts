import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import yaml from 'yaml';
import type { McpServerConfig } from './types';
import { isHostManagedMcpEntry } from './services/host-managed';

export const DSH_DESKTOP_PATCH = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');

/**
 * Plugin name every MCP client row uses, including DSH's own documentation examples.
 * Ownership is decided by this name, never by an id prefix: DSH ships stock plugins such as
 * `mcp-resources` (`@deepseek-ai/dsh-mcp-resources`) whose id also starts with `mcp-`.
 */
export const DSH_MCP_CLIENT_PLUGIN = '@deepseek-ai/dsh-mcp-client';

/** Bookkeeping file recording which client rows this manager wrote, per profile. */
export function dshLedgerPath(patchPath: string = DSH_DESKTOP_PATCH): string {
  return path.join(path.dirname(patchPath), '.harness-mcp-projection.json');
}

/**
 * Builds an @deepseek-ai/dsh-mcp-client entry from an McpServerConfig.
 * Accurately handles stdio vs streamable-http/sse, command, args, url, headers, and env.
 */
export function buildDshMcpEntry(name: string, cfg: McpServerConfig): any {
  const isHttp = Boolean(cfg.url) || cfg.transport === 'streamable-http' || cfg.transport === 'sse';
  const transport = isHttp ? 'streamable-http' : 'stdio';

  const config: Record<string, any> = {
    serverName: name,
    transport
  };

  if (isHttp) {
    if (cfg.url) config.url = cfg.url;
    if (cfg.headers && Object.keys(cfg.headers).length > 0) {
      config.headers = cfg.headers;
    }
  } else {
    if (cfg.command) config.command = cfg.command;
    config.args = Array.isArray(cfg.args) ? cfg.args : [];
  }

  if (cfg.env && Object.keys(cfg.env).length > 0) {
    config.env = cfg.env;
  }

  return {
    id: `mcp-${name}`,
    name: DSH_MCP_CLIENT_PLUGIN,
    config
  };
}

/**
 * Reports whether a YAML node is an MCP client row (whoever wrote it).
 *
 * @param node Parsed YAML map node (or anything else found in the profile sequence).
 * @returns True only for entries carrying the MCP client plugin name.
 */
function isClientRow(node: any): boolean {
  return typeof node?.get === 'function' && node.get('name') === DSH_MCP_CLIENT_PLUGIN;
}

/** Declared server name of a client row, or null when the row carries no serverName. */
function rowServerName(node: any): string | null {
  const config = typeof node?.get === 'function' ? node.get('config') : null;
  const name = config && typeof config.get === 'function' ? config.get('serverName') : null;
  return typeof name === 'string' && name.length > 0 ? name : null;
}

/** One client row located in the profile document, with the sequence that holds it. */
interface ClientRowLocation {
  /** Declared server name, null for a malformed row. */
  name: string | null;
  /** Owner sequence (top level or an insert block). */
  seq: any;
  /** Index inside that sequence. */
  index: number;
}

/**
 * Collects every MCP client row in the document, including rows nested in `insert` blocks.
 *
 * @param seq Top-level profile sequence node.
 * @returns Locations of the client rows found.
 */
function collectClientRows(seq: any): ClientRowLocation[] {
  const found: ClientRowLocation[] = [];
  const items: any[] = Array.isArray(seq?.items) ? seq.items : [];
  items.forEach((item: any, index: number) => {
    if (isClientRow(item)) {
      found.push({ name: rowServerName(item), seq, index });
      return;
    }
    const insertSeq = typeof item?.get === 'function' ? item.get('insert') : null;
    if (insertSeq && Array.isArray(insertSeq.items)) {
      insertSeq.items.forEach((child: any, childIndex: number) => {
        if (isClientRow(child)) found.push({ name: rowServerName(child), seq: insertSeq, index: childIndex });
      });
    }
  });
  return found;
}

/**
 * Reads the ledger of client rows this manager wrote.
 *
 * @param ledgerPath Ledger file beside the profile patch.
 * @returns Server names the manager owns, empty when the ledger is missing or unreadable.
 */
async function readLedger(ledgerPath: string): Promise<string[]> {
  try {
    const raw = await fsp.readFile(ledgerPath, 'utf-8');
    const parsed = JSON.parse(raw);
    const servers = Array.isArray(parsed?.servers) ? parsed.servers : [];
    return servers.filter((name: unknown): name is string => typeof name === 'string');
  } catch {
    return [];
  }
}

/**
 * Records which client rows the manager owns after a sync.
 *
 * @param ledgerPath Ledger file beside the profile patch.
 * @param names Server names written by this manager.
 */
async function writeLedger(ledgerPath: string, names: string[]): Promise<void> {
  const payload = JSON.stringify({ version: 1, servers: [...new Set(names)].sort() }, null, 2) + '\n';
  await fsp.mkdir(path.dirname(ledgerPath), { recursive: true });
  await fsp.writeFile(ledgerPath, payload, 'utf-8');
}

/** Drift between what the manager declares and what the DSH profile actually loads. */
export interface DshProfileMcpState {
  /** Server names present in the profile. */
  projected: string[];
  /** Names present in the profile that this manager never wrote (someone else's declaration). */
  unmanaged: string[];
  /** Names the manager believes it wrote that are absent from the profile. */
  missing: string[];
}

/**
 * Inspects the DSH profile and reports what it actually loads, so "what the manager shows" can be
 * compared with "what the harness loads" instead of being assumed.
 *
 * @param patchPath Profile patch to read.
 * @param ledgerPath Ledger written by previous syncs (defaults next to the patch).
 * @returns Projected, unmanaged and missing server names.
 */
export async function inspectDshProfileMcps(
  patchPath: string = DSH_DESKTOP_PATCH,
  ledgerPath: string = dshLedgerPath(patchPath),
 knownNames: Iterable<string> = []
): Promise<DshProfileMcpState> {
  if (!fs.existsSync(patchPath)) return { projected: [], unmanaged: [], missing: [] };
  const raw = await fsp.readFile(patchPath, 'utf-8');
  const doc = yaml.parseDocument(raw);
  const contents: any = doc?.contents;
  if (!contents || !Array.isArray(contents.items)) return { projected: [], unmanaged: [], missing: [] };

  const ledger = new Set(await readLedger(ledgerPath));
  const projected = collectClientRows(contents)
    .map(row => row.name)
    .filter((name): name is string => Boolean(name));
 // A row whose name the manager already declares is its own by definition, even before a
 // ledger exists: first run against a profile written by an older manager version.
 const owned = new Set([...ledger, ...knownNames]);
 const projectedSet = new Set(projected);

 return {
 projected: [...projectedSet].sort(),
 unmanaged: [...projectedSet].filter(name => !owned.has(name)).sort(),
 missing: [...owned].filter(name => !projectedSet.has(name)).sort()
 };
}

/**
 * Repairs drift by dropping a client row the manager did not write, at the user's explicit request.
 *
 * @param serverName Server name as declared in the profile.
 * @param patchPath Profile patch to edit.
 * @param ledgerPath Ledger beside the patch.
 * @returns True when a row was removed.
 */
export async function removeDshProfileMcp(
  serverName: string,
  patchPath: string = DSH_DESKTOP_PATCH,
  ledgerPath: string = dshLedgerPath(patchPath)
): Promise<boolean> {
  if (!fs.existsSync(patchPath)) return false;
  const raw = await fsp.readFile(patchPath, 'utf-8');
  const doc = yaml.parseDocument(raw);
  const contents: any = doc?.contents;
  if (!contents || !Array.isArray(contents.items)) return false;

  const rows = collectClientRows(contents).filter(row => row.name === serverName);
  if (rows.length === 0) return false;
  for (const row of rows.sort((a, b) => b.index - a.index)) {
    row.seq.items.splice(row.index, 1);
  }
  const next = doc.toString();
  if (next !== raw) await fsp.writeFile(patchPath, next, 'utf-8');
  const ledger = (await readLedger(ledgerPath)).filter(name => name !== serverName);
  await writeLedger(ledgerPath, ledger);
  return true;
}

/**
 * Names the manager projects into the DSH profile: enabled, non-host-managed user-scope servers.
 * Disabled declarations stay in the store but must not be expected in the profile.
 *
 * @param servers User-scope server declarations (the manager's store).
 * @returns Server names the DSH profile should carry.
 */
export function enabledDshServerNames(servers: Record<string, McpServerConfig>): string[] {
  return Object.entries(servers || {})
    .filter(([name, cfg]) => cfg && cfg.enabled !== false && (cfg as any).disabled !== true && !isHostManagedMcpEntry(cfg, name))
    .map(([name]) => name);
}

/**
 * Synchronizes enabled user-scope MCP servers into the DeepSeek Harness profile.
 *
 * Ownership rule: only rows this manager wrote (recorded in the ledger) are pruned. A named client
 * row the manager never wrote is somebody else's declaration — it is preserved and reported by
 * `inspectDshProfileMcps` as unmanaged, never silently deleted. A row carrying the same server name
 * is adopted rather than duplicated. Uses AST-preserving YAML edits to protect comments and `!!js`.
 *
 * @param servers User-scope server declarations (the manager's store).
 * @param patchPath Profile patch to rewrite.
 * @param ledgerPath Ledger beside the patch.
 * @returns True when the profile file changed.
 */
export async function syncDshProfileMcps(
  servers: Record<string, McpServerConfig>,
  patchPath: string = DSH_DESKTOP_PATCH,
  ledgerPath: string = dshLedgerPath(patchPath)
): Promise<boolean> {
  if (!fs.existsSync(patchPath)) return false;

  try {
    const raw = await fsp.readFile(patchPath, 'utf-8');
    const doc = yaml.parseDocument(raw);
    if (!doc || !doc.contents || !('items' in (doc.contents as any))) {
      return false;
    }

    const seq: any = doc.contents;
    const enabled = enabledDshServerNames(servers);
    const enabledSet = new Set(enabled);
    const ledger = new Set(await readLedger(ledgerPath));

    // Prune only what this manager owns: ledger rows that are no longer enabled, plus same-name
    // rows being adopted. A named row nobody here wrote is another owner's declaration.
    const rows = collectClientRows(seq);
    for (const row of rows.sort((a, b) => b.index - a.index)) {
      const owned = row.name === null || ledger.has(row.name) || enabledSet.has(row.name);
      if (owned) row.seq.items.splice(row.index, 1);
    }

    // Drop insert blocks that existed only to carry manager rows.
    for (let i = seq.items.length - 1; i >= 0; i--) {
      const insertSeq = typeof seq.items[i]?.get === 'function' ? seq.items[i].get('insert') : null;
      if (insertSeq && Array.isArray(insertSeq.items) && insertSeq.items.length === 0) {
        seq.items.splice(i, 1);
      }
    }

    const mcpEntries = enabled.map(name => buildDshMcpEntry(name, servers[name]));
    if (mcpEntries.length > 0) {
      seq.items.push(doc.createNode({ insert: mcpEntries }));
    }

    // Only rewrite when the serialized document actually changed, so repeated syncs stay silent
    // and a reported action always means real drift was repaired.
    const next = doc.toString();
    const changed = next !== raw;
    if (changed) await fsp.writeFile(patchPath, next, 'utf-8');
    await writeLedger(ledgerPath, enabled);
    return changed;
  } catch {
    return false;
  }
}
