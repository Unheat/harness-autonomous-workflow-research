import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { McpServerConfig, WorkspacePaths, InitWorkspaceResult } from './types';
import { syncPiProjectMcps } from './services/pi-mcp-projection';
import { syncFreebuffProjectMcps } from './services/freebuff-mcp-projection';
import { syncCodexSubagentProjection } from './services/subagent-projection';

export interface AdapterSymlinkDef {
  link: string;
  target: string;
}

/**
 * Harness files that must stay generated projections, never symlinks into the hub.
 * A symlink would feed the hub dialect to that harness and let harness-side writes
 * mutate `.mcp.json` through the link.
 */
export interface GeneratedProjectionDef {
  /** Workspace-relative path of the harness projection. */
  path: string;
  /** Whether a physical file is legitimate (generated) or always poisonous. */
  keepPhysicalFile: boolean;
  /** Why a symlink at this path is poisonous, quoted in doctor/heal output. */
  reason: string;
}

export const GENERATED_PROJECTION_FILES: GeneratedProjectionDef[] = [
  { path: '.dsh/mcp.json', keepPhysicalFile: false, reason: 'DSH toolbox double-mounts raw MCP tools' },
  { path: '.pi/mcp.json', keepPhysicalFile: true, reason: 'pi reads a generated projection, not the hub' },
  { path: '.agents/mcp.json', keepPhysicalFile: true, reason: 'Freebuff reads a strict mcp.json dialect; hub enabled/disabled keys invalidate the whole file' },
  { path: '.agents/mcp_config.json', keepPhysicalFile: true, reason: 'Antigravity reads its own mcp_config.json dialect, not the hub' },
  { path: '.codex/agents', keepPhysicalFile: true, reason: 'Codex reads TOML agent files, not Markdown' }
];

/**
 * Harnesses that read `.agents/skills` without an adapter.
 * ZCode treats the folder as its skills root; pi scans it from the project directory up to the git
 * root (its `.agents/skills` ancestor discovery); Freebuff loads `.agents/skills` (and
 * `.claude/skills` / `.freebuff/skills`) as project skills; Capy reads `.agents/skills`
 * (preferred) and `.claude/skills` at the repo root and never `.capy/skills`. All need pruning,
 * not symlinking: a second pointer would duplicate every skill in the prompt.
 */
export const NATIVE_SKILL_DISCOVERY_HARNESSES: string[] = ['.zcode', '.pi', '.freebuff', '.capy'];

export const ADAPTER_SYMLINKS: AdapterSymlinkDef[] = [
  // Skills adapters
  { link: '.claude/skills', target: '../.agents/skills' },
  { link: '.cursor/skills', target: '../.agents/skills' },
  { link: '.dsh/skills', target: '../.agents/skills' },
  { link: '.codex/skills', target: '../.agents/skills' },
  { link: '.opencode/skills', target: '../.agents/skills' },

  // Subagents adapters (Markdown-agent harnesses). Codex is absent on purpose: it reads
  // generated TOML under `.codex/agents` and would ignore every Markdown link.
  { link: '.claude/agents', target: '../.agent/agents' },
  { link: '.zcode/agents', target: '../.agent/agents' },
  { link: '.cursor/agents', target: '../.agent/agents' },
  { link: '.dsh/agents', target: '../.agent/agents' },
  { link: '.opencode/agents', target: '../.agent/agents' },

  // MCP configuration adapters. `.agents/mcp.json` is absent on purpose: Freebuff reads it with a
  // strict schema, so it is a generated projection (see GENERATED_PROJECTION_FILES).
  { link: '.cursor/mcp.json', target: '../.mcp.json' }
];

/** Only repair links; physical folders and files require an explicit migration. */
export async function reconcileWorkspaceAdapters(root: string): Promise<string[]> {
  const actions: string[] = [];
  for (const { link, target } of ADAPTER_SYMLINKS) {
    if (link.endsWith('/mcp.json') && !fs.existsSync(path.join(root, '.mcp.json'))) continue;
    const full = path.join(root, link);
    await fsp.mkdir(path.dirname(full), { recursive: true });
    const stat = await fsp.lstat(full).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (stat && !stat.isSymbolicLink()) {
      actions.push(`Preserved physical adapter: ${link} (manual migration required)`);
      continue;
    }
    if (stat) {
      if (await fsp.readlink(full) === target) continue;
      await fsp.unlink(full);
    }
    await fsp.symlink(target, full);
    actions.push(`Reconciled adapter: ${link}`);
  }
  // Harnesses that discover `.agents/skills` on their own need no skills adapter: a second pointer
  // would duplicate every skill in the prompt.
  for (const harnessDir of NATIVE_SKILL_DISCOVERY_HARNESSES) {
    const nativeSkills = path.join(root, harnessDir, 'skills');
    const stat = await fsp.lstat(nativeSkills).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (!stat?.isSymbolicLink()) continue;
    const pointsAtHub = path.resolve(path.dirname(nativeSkills), await fsp.readlink(nativeSkills)) === path.join(root, '.agents', 'skills');
    if (!pointsAtHub) continue;
    await fsp.unlink(nativeSkills);
    actions.push(`Pruned redundant ${harnessDir}/skills adapter (native .agents/skills discovery)`);
  }

  // Active safety guard: prune symlinked harness projections that would double-mount or
  // re-enter the hub. Generated physical projections keep working; only links are poisonous.
  for (const projection of GENERATED_PROJECTION_FILES) {
    const full = path.join(root, projection.path);
    const stat = await fsp.lstat(full).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (!stat) continue;
    if (projection.keepPhysicalFile && !stat.isSymbolicLink()) continue;
    await fsp.unlink(full);
    actions.push(`Pruned poisonous ${projection.path} adapter (${projection.reason})`);
  }

  // Codex needs generated TOML, so the subagent projection is refreshed from the same canonical
  // Markdown definitions every other harness links to.
  const codex = await syncCodexSubagentProjection(root);
  actions.push(...codex.actions);

  return actions;
}

/**
 * Ascends directory tree to find repository or workspace root.
 * Marker indicators: .git, .agents, .mcp.json
 */
export function findWorkspaceRoot(startDir: string = process.cwd()): string {
  let current = path.resolve(startDir);
  const root = path.parse(current).root;
  const home = os.homedir();

  while (current !== root) {
    // Never treat HOME_DIR as a workspace when ascending from a subfolder
    // because ~/.agents is the global catalog/storage, not a project root
    if (current === home && path.resolve(startDir) !== home) {
      break;
    }

    if (
      fs.existsSync(path.join(current, '.git')) ||
      fs.existsSync(path.join(current, '.agents')) ||
      fs.existsSync(path.join(current, '.mcp.json'))
    ) {
      return current;
    }
    current = path.dirname(current);
  }

  // Root level check (only if startDir itself was root)
  if (
    fs.existsSync(path.join(root, '.git')) ||
    fs.existsSync(path.join(root, '.agents')) ||
    fs.existsSync(path.join(root, '.mcp.json'))
  ) {
    return root;
  }

  return path.resolve(startDir);
}

/**
 * Returns structured workspace paths.
 */
export function getWorkspacePaths(workspaceRoot: string): WorkspacePaths {
  const root = path.resolve(workspaceRoot);
  const agentsDir = path.join(root, '.agents');
  return {
    root,
    name: path.basename(root),
    agentsDir,
    skillsDir: path.join(agentsDir, 'skills'),
    dormantSkillsDir: path.join(agentsDir, 'dormant'),
    mcpFile: path.join(root, '.mcp.json'),
    agentMcpSymlink: path.join(agentsDir, 'mcp.json'),
    agentDir: path.join(root, '.agent'),
    subagentsDir: path.join(root, '.agent', 'agents'),
    hooksDir: path.join(root, '.agent', 'hooks')
  };
}

/**
 * Ensures required directories and compatibility symlinks exist.
 */
export async function ensureWorkspaceDirs(workspaceRoot: string): Promise<void> {
  const paths = getWorkspacePaths(workspaceRoot);
  await fsp.mkdir(paths.skillsDir, { recursive: true });
  await fsp.mkdir(paths.dormantSkillsDir, { recursive: true });
}

/**
 * Initializes a clean 3-layer cross-harness architecture in a new or existing workspace.
 */
export async function initWorkspace(targetDir: string = process.cwd()): Promise<InitWorkspaceResult> {
  const root = path.resolve(targetDir);
  const paths = getWorkspacePaths(root);

  await fsp.mkdir(paths.skillsDir, { recursive: true });
  await fsp.mkdir(paths.subagentsDir, { recursive: true });
  await fsp.mkdir(paths.hooksDir, { recursive: true });

  // Initialize empty .mcp.json if not present
  if (!fs.existsSync(paths.mcpFile)) {
    await fsp.writeFile(paths.mcpFile, JSON.stringify({ mcpServers: {} }, null, 2) + '\n', 'utf-8');
  }

  await reconcileWorkspaceAdapters(root);

  let localServers: Record<string, McpServerConfig> = {};
  try {
    const parsed = JSON.parse(await fsp.readFile(paths.mcpFile, 'utf-8'));
    if (parsed && typeof parsed === 'object' && parsed.mcpServers && typeof parsed.mcpServers === 'object') {
      localServers = parsed.mcpServers;
    }
  } catch {
    localServers = {};
  }
  await syncPiProjectMcps(root, localServers);
  await syncFreebuffProjectMcps(root, localServers);

  return { success: true, message: `Initialized workspace "${paths.name}"`, root, name: paths.name };
}
