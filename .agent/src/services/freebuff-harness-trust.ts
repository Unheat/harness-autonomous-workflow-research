import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  FREEBUFF_AGENT_FILE_EXTENSIONS,
  FREEBUFF_AGENTS_SUBPATH,
  FREEBUFF_CONFIG_DIR_BASENAME,
  FREEBUFF_CONFIG_DIR_ENV,
  FREEBUFF_TRUST_AGENT_DIRS_ENV,
  FREEBUFF_TRUST_BASENAME
} from '../config';

/**
 * Freebuff harness trust resolution.
 *
 * Freebuff loads repository-scoped `.agents` directories only after the user trusted them, because
 * `loadLocalAgents` imports executable `.ts`/`.js` agent modules and `loadMCPConfigSync` reads an
 * `mcp.json` whose stdio servers are spawned with this process's environment. Trust is recorded per
 * absolute directory in `<configDir>/trusted-agent-dirs.json`; `~/.agents` never needs it, and a
 * directory holding only `skills/` markdown does not either.
 *
 * A headless run (CI, hosted, scripted) cannot prompt, so it silently skips an untrusted directory —
 * the most common reason a correct declaration appears to do nothing. The manager only reports the
 * gap: the store belongs to Freebuff's own approval prompt, so nothing here writes it.
 *
 * Scope note: the gate is the CLI's. Freebuff's SDK docs state that a caller which omits
 * `agentDirs`/`configDirs` keeps the default search, "so Desktop and external SDK consumers behave
 * as before" — and Desktop's config directory on this machine holds no trust store. The warning is
 * therefore worded for a CLI run and never claims that Desktop enforces (or skips) it.
 */

/**
 * Directories `listLocalAgentFiles` never descends into: dot-directories, `node_modules`, and the
 * `scripts/` + `skills/` folders that belong to skills rather than agents. Mirrored exactly, so an
 * archived skill's helper `.mjs` is not mistaken for an executable agent.
 *
 * @param name Directory basename.
 * @returns True when the loader would skip this directory.
 */
function shouldSkipAgentDirectory(name: string): boolean {
  return name.startsWith('.')
    || name === 'node_modules'
    || name === 'scripts'
    || name === 'skills'
    || name.startsWith('skills-');
}

/** Bounded recursion: a deep tree cannot turn a doctor run into a filesystem walk. */
const MAX_SCAN_DEPTH = 3;

export interface FreebuffAgentDirInventory {
  dir: string;
  /** Executable agent modules the loader would import, relative to `dir`. */
  agentFiles: string[];
  /** Whether `dir` holds an `mcp.json` whose servers would be spawned. */
  hasMcpJson: boolean;
  /** True when loading this directory would execute repository-supplied code. */
  needsTrust: boolean;
}

export type FreebuffTrustStore = Record<string, { trustedAt: string }>;

/**
 * Canonical form Freebuff uses for trust-store keys.
 *
 * @param dir Directory as spelled by the caller.
 * @returns Real path when it exists, otherwise a resolved absolute path.
 */
export function normalizeFreebuffAgentDir(dir: string): string {
  const resolved = path.resolve(dir);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

/**
 * Mirrors the loader's extension filter, minus type declarations and test files.
 *
 * @param name File basename.
 * @returns True when Freebuff would import the file as an agent module.
 */
export function isFreebuffAgentFile(name: string): boolean {
  if (name.endsWith('.d.ts')) return false;
  // Exactly the loader's own test-file filter (`/["./", "(test|spec)", extension]/`).
  if (/[./](test|spec)\.[cm]?[tj]sx?$/.test(name)) return false;
  return FREEBUFF_AGENT_FILE_EXTENSIONS.some(extension => name.endsWith(extension));
}

/**
 * Collects executable agent modules under a directory.
 *
 * @param dir Directory the loader would scan.
 * @param base Current recursion level (defaults to `dir`).
 * @param depth Current depth, bounded by {@link MAX_SCAN_DEPTH}.
 * @returns Sorted paths relative to `dir`.
 */
function collectAgentFiles(dir: string, base: string = dir, depth = 0): string[] {
  if (depth > MAX_SCAN_DEPTH) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(base, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(base, entry.name);
    if (entry.isDirectory()) {
      if (shouldSkipAgentDirectory(entry.name)) continue;
      files.push(...collectAgentFiles(dir, full, depth + 1));
      continue;
    }
    if (entry.isFile() && isFreebuffAgentFile(entry.name)) files.push(path.relative(dir, full));
  }
  return files.sort();
}

/**
 * Inventories one repository `.agents` directory the way Freebuff's trust gate does.
 *
 * @param dir Absolute `.agents` directory.
 * @returns Agent files, `mcp.json` presence and whether trust is required.
 */
export function inspectFreebuffAgentDir(dir: string): FreebuffAgentDirInventory {
  const agentFiles = collectAgentFiles(dir);
  let hasMcpJson = false;
  try {
    hasMcpJson = fs.statSync(path.join(dir, 'mcp.json')).isFile();
  } catch {
    hasMcpJson = false;
  }
  return { dir, agentFiles, hasMcpJson, needsTrust: agentFiles.length > 0 || hasMcpJson };
}

/**
 * Enumerates the config directories a Freebuff install on this machine may use.
 *
 * `FREEBUFF_CONFIG_DIR` wins when set (the CLI refuses a relative value); otherwise the default is
 * `~/.config/manicode`, with `manicode-<environment>` siblings used by development stacks.
 *
 * @returns Absolute config directories, existing or not.
 */
export function freebuffConfigDirs(): string[] {
  const configured = process.env[FREEBUFF_CONFIG_DIR_ENV]?.trim();
  if (configured && path.isAbsolute(configured)) return [configured];

  const base = path.join(os.homedir(), '.config');
  const dirs = [path.join(base, FREEBUFF_CONFIG_DIR_BASENAME)];
  try {
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!entry.name.startsWith(`${FREEBUFF_CONFIG_DIR_BASENAME}-`)) continue;
      dirs.push(path.join(base, entry.name));
    }
  } catch {
    // No `~/.config` means no Freebuff install: the default candidate is enough.
  }
  return dirs;
}

/**
 * Reads one trust store, tolerating a missing, malformed or foreign file.
 *
 * @param storePath Absolute `trusted-agent-dirs.json` path.
 * @returns Map of canonical directory to its approval record; empty on any read failure.
 */
export function readFreebuffTrustStore(storePath: string): FreebuffTrustStore {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(storePath, 'utf-8').replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const store: FreebuffTrustStore = {};
    for (const [dir, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object') continue;
      const trustedAt = (entry as { trustedAt?: unknown }).trustedAt;
      if (typeof trustedAt === 'string') store[dir] = { trustedAt };
    }
    return store;
  } catch {
    return {};
  }
}

/** Store paths across every config directory this machine may have. */
export function freebuffTrustStorePaths(): string[] {
  return freebuffConfigDirs().map(dir => path.join(dir, FREEBUFF_TRUST_BASENAME));
}

/**
 * Reads the server names an `mcp.json` declares.
 *
 * A healed workspace always carries `.agents/mcp.json` (the ZCode/Codex adapter), so the trust gap
 * is only worth reporting when that file actually declares something Freebuff would start.
 *
 * @param mcpPath Path of the gated `mcp.json`.
 * @returns Server names; `null` when the file is absent, unreadable or schema-invalid.
 */
function readMcpServerNames(mcpPath: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(mcpPath, 'utf-8').replace(/^\uFEFF/, ''));
    const servers = (parsed as { mcpServers?: unknown })?.mcpServers;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return null;
    return Object.keys(servers);
  } catch {
    return null;
  }
}

/**
 * Resolves whether Freebuff would load a directory, mirroring its exact-path store lookup.
 *
 * Freebuff does not walk ancestors: the key is the normalized directory itself, so a trusted parent
 * does not cover a nested repository.
 *
 * @param dir Repository `.agents` directory.
 * @returns True when any discovered store approves this exact directory.
 */
export function isFreebuffAgentDirTrusted(dir: string): boolean {
  const key = normalizeFreebuffAgentDir(dir);
  return freebuffTrustStorePaths().some(storePath =>
    Object.prototype.hasOwnProperty.call(readFreebuffTrustStore(storePath), key)
  );
}

/**
 * Whether the one-run opt-in is active (`CODEBUFF_TRUST_AGENT_DIRS=1|true|yes`).
 *
 * @param env Environment to read (injectable for tests).
 * @returns True when the operator opted in for this run.
 */
export function isFreebuffTrustOptedIn(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env[FREEBUFF_TRUST_AGENT_DIRS_ENV];
  return value !== undefined && /^(1|true|yes)$/i.test(value.trim());
}

/**
 * Lists the repository `.agents` directories Freebuff considers for a workspace.
 *
 * Freebuff loads `{cwd}/.agents` and `{cwd}/../.agents`. The user's own `~/.agents` never needs
 * trust, so it is excluded here.
 *
 * @param workspaceRoot Workspace being audited.
 * @returns Existing, deduplicated directories nearest-first.
 */
export function listFreebuffAgentDirs(workspaceRoot: string): string[] {
  const home = normalizeFreebuffAgentDir(os.homedir());
  const candidates = [
    path.join(workspaceRoot, FREEBUFF_AGENTS_SUBPATH),
    path.join(path.dirname(path.resolve(workspaceRoot)), FREEBUFF_AGENTS_SUBPATH)
  ];

  const seen = new Set<string>();
  const dirs: string[] = [];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const key = normalizeFreebuffAgentDir(candidate);
    if (key === home || seen.has(key)) continue;
    seen.add(key);
    dirs.push(candidate);
  }
  return dirs;
}

/**
 * Describes the trust-gated resources a workspace would lose, for the warning text.
 *
 * Skills are deliberately absent: Freebuff loads `skills/` markdown from an untrusted directory, so
 * naming them would overstate the gap.
 *
 * @param workspaceRoot Workspace being audited.
 * @returns Labels such as `.agents/mcp.json (codebase-memory)`; empty when nothing is gated.
 */
export function listFreebuffTrustGatedResources(workspaceRoot: string): string[] {
  const resources: string[] = [];
  for (const dir of listFreebuffAgentDirs(workspaceRoot)) {
    const inventory = inspectFreebuffAgentDir(dir);
    if (inventory.agentFiles.length > 0) {
      const label = path.relative(workspaceRoot, dir) || FREEBUFF_AGENTS_SUBPATH;
      resources.push(`${label} agents (${inventory.agentFiles.join(', ')})`);
    }
    if (inventory.hasMcpJson) {
      const mcpPath = path.join(dir, 'mcp.json');
      const servers = readMcpServerNames(mcpPath);
      // An empty or invalid file starts nothing, so it is not a gap worth a warning.
      if (servers && servers.length > 0) {
        const relative = path.relative(workspaceRoot, mcpPath) || path.join(FREEBUFF_AGENTS_SUBPATH, 'mcp.json');
        resources.push(`${relative} (${servers.join(', ')})`);
      }
    }
  }
  return resources;
}

/**
 * Reports Freebuff trust gaps that silently disable declared project resources.
 *
 * @param workspaceRoot Workspace being audited.
 * @returns One warning per repository `.agents` directory a CLI run would skip.
 */
export function describeFreebuffTrustGaps(workspaceRoot: string): string[] {
  const resources = listFreebuffTrustGatedResources(workspaceRoot);
  // Nothing trust-gated: Freebuff loads the workspace unconditionally, so a warning would be a lie.
  if (resources.length === 0) return [];
  // The one-run opt-in loads every repository directory, so there is no gap for this run.
  if (isFreebuffTrustOptedIn()) return [];


  // Prefer a store that exists; otherwise name the path the CLI would create.
  const storePaths = freebuffTrustStorePaths();
  const storePath = storePaths.find(candidate => fs.existsSync(candidate)) ?? storePaths[0];

  return listFreebuffAgentDirs(workspaceRoot).flatMap(dir => {
    if (!inspectFreebuffAgentDir(dir).needsTrust) return [];
    if (isFreebuffAgentDirTrusted(dir)) return [];
    return [
      `The Freebuff/Codebuff CLI skips ${resources.join(', ')} in ${dir}: a repository .agents directory ` +
      'declaring mcp.json or executable agent modules must be trusted first, and a non-interactive run ' +
      `(CI, hosted, scripted) has no prompt. Run the CLI interactively once in this workspace and answer ` +
      `"y", or start the run with ${FREEBUFF_TRUST_AGENT_DIRS_ENV}=1. Trust is recorded in ${storePath} by ` +
      'the harness\'s own approval prompt — the manager must never grant it on the harness\'s behalf.'
    ];
  });
}
