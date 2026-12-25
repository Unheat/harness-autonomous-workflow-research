import os from 'node:os';
import path from 'node:path';

export const HOME_DIR = os.homedir();
export const GLOBAL_AGENTS_DIR = path.join(HOME_DIR, '.agents');
export const GLOBAL_CATALOG_DIR = path.join(GLOBAL_AGENTS_DIR, 'catalog');
export const GLOBAL_CATALOG_SKILLS_DIR = path.join(GLOBAL_CATALOG_DIR, 'skills');
export const GLOBAL_SKILLS_DIR = path.join(GLOBAL_AGENTS_DIR, 'skills');
export const GLOBAL_MCPS_FILE = path.join(GLOBAL_CATALOG_DIR, 'mcps.json');

/**
 * Freebuff user-scope MCP projection (`~/.agents/mcp.json`). Freebuff resolves project ->
 * parents -> home, so this file is the only user-scope declaration it can see in a repository
 * that declares no `.agents/mcp.json` of its own.
 */
export const AGENTS_HOME_MCP_FILE = path.join(GLOBAL_AGENTS_DIR, 'mcp.json');

export const GLOBAL_ZCODE_CONFIG = path.join(HOME_DIR, '.zcode', 'cli', 'config.json');
export const GLOBAL_CLAUDE_CONFIG = path.join(HOME_DIR, '.claude', 'settings.json');

/**
 * Administrator MCP policy for Claude Code. When this file exists, Claude ignores user, project and
 * `--mcp-config` servers entirely, so the hub symlink and every projection are moot there.
 */
export const CLAUDE_MANAGED_MCP_CONFIG = process.platform === 'darwin'
  ? '/Library/Application Support/ClaudeCode/managed-mcp.json'
  : process.platform === 'win32'
    ? 'C:\\Program Files\\ClaudeCode\\managed-mcp.json'
    : '/etc/claude-code/managed-mcp.json';

/** Project-scope config directory read by pi and every pi-derived harness. */
export const PI_PROJECT_CONFIG_DIR = '.pi';

/** Project-scope MCP file basename inside {@link PI_PROJECT_CONFIG_DIR}. */
export const PI_PROJECT_MCP_BASENAME = 'mcp.json';

/** Project-scope config directory read by OpenCode 2 (`.opencode/opencode.json`). */
export const OPENCODE_PROJECT_CONFIG_DIR = '.opencode';

/** Global Antigravity customization root (`~/.gemini/config`), shared by App, CLI and IDE. */
export const ANTIGRAVITY_CONFIG_DIR = path.join(HOME_DIR, '.gemini', 'config');

/** Global Antigravity MCP config (a generated projection of the manager's user scope). */
export const ANTIGRAVITY_GLOBAL_MCP_FILE = path.join(ANTIGRAVITY_CONFIG_DIR, 'mcp_config.json');

/** Global Antigravity skills manifest; its `entries` list extra skill roots to scan. */
export const ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST = path.join(ANTIGRAVITY_CONFIG_DIR, 'skills.json');

/** Basename of the generated workspace MCP projection inside `.agents/`. */
export const ANTIGRAVITY_PROJECT_MCP_BASENAME = 'mcp_config.json';

/** Generated OpenCode project config basename. */
export const OPENCODE_PROJECT_CONFIG_BASENAME = 'opencode.json';

/** Agent-directory basename holding per-harness trust decisions. */
export const PI_TRUST_BASENAME = 'trust.json';

/** Agent-directory settings file holding `defaultProjectTrust`. */
export const PI_SETTINGS_BASENAME = 'settings.json';

/** Values pi accepts for `defaultProjectTrust` (see its settings schema). */
export const PI_DEFAULT_PROJECT_TRUST_VALUES = ['ask', 'always', 'never'] as const;
export type PiDefaultProjectTrust = typeof PI_DEFAULT_PROJECT_TRUST_VALUES[number];

/** Environment variable with which pi-derived harnesses relocate their agent directory. */
export const PI_AGENT_DIR_ENV = 'PI_CODING_AGENT_DIR';

/** Opt-in registry (`path.delimiter`-separated) for additional relocated agent directories. */
export const PI_LIKE_AGENT_DIRS_ENV = 'PI_LIKE_AGENT_DIRS';

/** Agent directory used by a stock pi install when nothing relocates it. */
export const PI_DEFAULT_AGENT_SUBPATH = [PI_PROJECT_CONFIG_DIR, 'agent'] as const;

/**
 * Freebuff/Codebuff config directory under `~/.config`. Development stacks append `-<environment>`
 * (e.g. `manicode-staging`), which is why discovery enumerates the family instead of one path.
 */
export const FREEBUFF_CONFIG_DIR_BASENAME = 'manicode';

/** Environment variable that relocates the Freebuff/Codebuff config directory (must be absolute). */
export const FREEBUFF_CONFIG_DIR_ENV = 'FREEBUFF_CONFIG_DIR';

/** Per-directory trust store holding approval of repository `.agents` directories. */
export const FREEBUFF_TRUST_BASENAME = 'trusted-agent-dirs.json';

/** One-run opt-in that trusts every repository agent directory, including non-interactive runs. */
export const FREEBUFF_TRUST_AGENT_DIRS_ENV = 'CODEBUFF_TRUST_AGENT_DIRS';

/** Extensions the Freebuff agent loader imports as executable `AgentDefinition` modules. */
export const FREEBUFF_AGENT_FILE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.cjs'] as const;

/** Repository-scoped `.agents` directory that the trust gate applies to. */
export const FREEBUFF_AGENTS_SUBPATH = '.agents';

/**
 * Freebuff's own state directory in a workspace (`project-id` lives here). Its presence is the
 * only reliable signal that a workspace is opened by Freebuff, so every Freebuff-only projection
 * and audit is gated on it instead of charging unrelated repositories.
 */
export const FREEBUFF_PROJECT_DIR = '.freebuff';

/**
 * Capy's repository config directory (`.capy/rules/`, `.capy/setup.json`). Capy reads no skills and
 * no MCP file from it; its presence marks a workspace configured for Capy.
 */
export const CAPY_PROJECT_DIR = '.capy';

export const TOKENS_PER_SKILL_PREVIEW = 350;
export const TOKENS_PER_MCP_SCHEMA = 300;

export const COLORS = {
  CYAN: '\x1b[96m',
  GREEN: '\x1b[92m',
  YELLOW: '\x1b[93m',
  RED: '\x1b[91m',
  MAGENTA: '\x1b[95m',
  BOLD: '\x1b[1m',
  DIM: '\x1b[2m',
  RESET: '\x1b[0m'
} as const;

export type ColorCode = typeof COLORS[keyof typeof COLORS];

/**
 * Returns colorized text if stdout is a TTY, else raw text.
 */
export function colorize(text: string, color: ColorCode | string): string {
  if (process.stdout.isTTY) {
    return `${color}${text}${COLORS.RESET}`;
  }
  return text;
}
