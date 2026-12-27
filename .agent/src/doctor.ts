import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { GLOBAL_ZCODE_CONFIG, CLAUDE_MANAGED_MCP_CONFIG } from './config';
import { ensureWorkspaceDirs, ADAPTER_SYMLINKS, reconcileWorkspaceAdapters, GENERATED_PROJECTION_FILES } from './workspace';
import { listGlobalActiveSkills } from './skills-global';
import { listLocalSkills } from './skills';
import { inspectSkillLoadability } from './services/skill-loadability';
import { cleanGlobal, discoverUnmigratedHarnessMcps, centralizeHarnessMcps } from './clean-global';
import { listLocalMcps } from './mcp';
import { listGlobalMcps } from './mcp-global';
import { inspectPiProjection, inspectPiUserScope } from './services/pi-mcp-projection';
import { inspectOpencodeProjection } from './services/opencode-mcp-projection';
import { inspectCodexSubagentProjection } from './services/subagent-projection';
import { describePiTrustGaps, listExistingPiAgentDirs } from './services/pi-harness-trust';
import { describeFreebuffTrustGaps } from './services/freebuff-harness-trust';
import { inspectAgentsHomeMcps } from './services/agents-home-mcp';
import { inspectFreebuffProjectMcps } from './services/freebuff-mcp-projection';
import { inspectAntigravityProjectMcps } from './services/antigravity-project-mcp';
import { inspectAntigravityUserMcps } from './services/antigravity-user-mcp';
import { inspectAntigravityGlobalSkills } from './services/antigravity-skills-manifest';
import { buildCapyMcpExport, isCapyWorkspace } from './services/capy-mcp-export';
import { syncHarnessProjections } from './services/harness-sync-service';
import { reconcileSkillFolders, listSymlinkedCatalogSkills, listStaleSkillProjections, syncFreebuffGlobalSkills, isFreebuffWorkspace } from './services/skill-projection';
import type { AuditResult, AuditIssue } from './types';

export { cleanGlobal, discoverUnmigratedHarnessMcps, centralizeHarnessMcps };

export { ADAPTER_SYMLINKS } from './workspace';
export type { AdapterSymlinkDef } from './workspace';

/**
 * Detects Claude Code's administrator MCP policy, which silently disables the hub there.
 *
 * @param managedMcpPath Path of `managed-mcp.json` (injectable for tests).
 * @returns A warning when the policy file exists, otherwise null.
 */
export function checkClaudeManagedMcpPolicy(
  managedMcpPath: string = CLAUDE_MANAGED_MCP_CONFIG
): string | null {
  if (!fs.existsSync(managedMcpPath)) return null;
  return (
    `Claude Code is under an administrator MCP policy (${managedMcpPath}). It ignores user, project and ` +
    '`--mcp-config` servers, so .mcp.json and the workspace hub have no effect in that harness.'
  );
}

/**
 * Audits workspace configuration across all harnesses.
 */
export async function auditWorkspace(workspaceRoot: string): Promise<AuditResult> {
  const issues: AuditIssue[] = [];
  const root = path.resolve(workspaceRoot);

  const isHome = root === path.resolve(os.homedir());

  // Global harness directories are not project adapters.
  for (const item of isHome ? [] : ADAPTER_SYMLINKS) {
    const fullPath = path.join(root, item.link);
    const stat = await fsp.lstat(fullPath).catch(() => null);

    if (!stat) {
      issues.push({ severity: 'warning', message: `Missing adapter link: ${item.link}` });
      continue;
    }
    if (!stat.isSymbolicLink()) {
      if (item.link.endsWith('/mcp.json') && stat.isFile()) {
        continue; // Harness GUIs (ZCode/Cursor/DSH) may edit mcp.json directly in lockstep sync
      }
      issues.push({ severity: 'error', message: `${item.link} is a physical directory, not a symlink! Causes duplication.` });
      continue;
    }

    try {
      const currentTarget = await fsp.readlink(fullPath);
      if (currentTarget !== item.target) {
        issues.push({ severity: 'warning', message: `${item.link} target is "${currentTarget}", expected "${item.target}".` });
      }
      if (!fs.existsSync(fullPath)) {
        issues.push({ severity: 'error', message: `${item.link} is a broken / dangling symlink.` });
      }
    } catch (err: any) {
      issues.push({ severity: 'error', message: `Cannot read symlink ${item.link}: ${err.message}` });
    }
  }

  // 2. Audit dangling and redundant skills in .agents/skills
  const skillsDir = path.join(root, '.agents', 'skills');
  const globalActive = await listGlobalActiveSkills();
  const globalNames = new Set(globalActive.map(g => g.name));

  if (fs.existsSync(skillsDir)) {
    try {
      const entries = await fsp.readdir(skillsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isSymbolicLink()) {
          const p = path.join(skillsDir, entry.name);
          if (!fs.existsSync(p)) {
            issues.push({ severity: 'error', message: `Dangling skill symlink in .agents/skills/${entry.name}` });
          } else if (!isHome && globalNames.has(entry.name)) {
            issues.push({
              severity: 'warning',
              message: `Skill "${entry.name}" is active in both Global User Scope and Workspace Scope. Both declarations are preserved; review scope explicitly.`
            });
          }
        }
      }
    } catch {}
  }

  // 3. Audit skills the harnesses will silently refuse to load (.agents/skills links, global scope)
  const skillDirsToAudit: string[] = [];
  if (fs.existsSync(skillsDir)) {
    const entries = await fsp.readdir(skillsDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory() || entry.isSymbolicLink()) skillDirsToAudit.push(path.join(skillsDir, entry.name));
    }
  }
  for (const skill of globalActive) skillDirsToAudit.push(path.dirname(skill.path));
  for (const skillDir of skillDirsToAudit) {
    const health = inspectSkillLoadability(skillDir);
    const skillName = path.basename(skillDir);
    if (!health.loadable) {
      issues.push({
        severity: 'error',
        message: `Skill "${skillName}" is installed but no harness can load it: ${health.reason}. Fix SKILL.md frontmatter to make it visible.`
      });
    } else if (health.warnings.length > 0) {
      issues.push({
        severity: 'warning',
        message: `Skill "${skillName}" deviates from the Agent Skills spec: ${health.warnings.join('; ')}.`
      });
    }
  }

  // 3b. Audit installed skill copies against the catalog: an untouched copy whose source changed
  // is safe to refresh; an edited copy is the user's and is never reported as drift.
  const staleSkillCopies = await listStaleSkillProjections(root);
  if (staleSkillCopies.length > 0) {
    issues.push({
      severity: 'warning',
      message: `Skill copy out of date with the catalog: ${staleSkillCopies.join(', ')}. Run \`harness heal\` to refresh untouched copies.`
    });
  }

  // 4. Audit global MCP shadowing and unmigrated harness MCP configs
  const unmigratedMcps = await discoverUnmigratedHarnessMcps();
  for (const item of unmigratedMcps) {
    const srvNames = Object.keys(item.servers).join(', ');
    issues.push({
      severity: 'warning',
      message: `Found unmigrated harness MCP declaration(s) in ${item.harness} (${path.basename(item.filePath)}: ${srvNames})! Run \`harness heal\` or \`harness clean-global\` to centralize into ~/.agents/catalog/mcps.json.`
    });
  }

  if (fs.existsSync(GLOBAL_ZCODE_CONFIG)) {
    try {
      const zcfg = JSON.parse(await fsp.readFile(GLOBAL_ZCODE_CONFIG, 'utf-8'));
      const zservers = zcfg?.mcp?.servers || {};
      const localMcpFile = path.join(root, '.mcp.json');
      const localServers = fs.existsSync(localMcpFile) ? JSON.parse(await fsp.readFile(localMcpFile, 'utf-8'))?.mcpServers || {} : {};

      for (const [name, cfg] of Object.entries(zservers) as [string, any][]) {
        if (!isHome && cfg.enabled === false && localServers[name] && localServers[name].enabled !== false) {
          issues.push({
            severity: 'error',
            message: `MCP server "${name}" is enabled locally, but blocked by Global ZCode config! Run \`harness mcp global rm ${name}\` to unblock.`
          });
        }
        if (['rea', 'local-pdf-rag'].includes(name) && cfg.enabled !== false) {
          issues.push({
            severity: 'error',
            message: `Global ZCode config has heavy server "${name}" enabled! This leaks 100+ tools into all projects.`
          });
        }
      }
    } catch {}
  }

  // 5. Audit poisonous harness projections (.dsh/mcp.json, symlinked .pi/mcp.json)
  for (const projection of GENERATED_PROJECTION_FILES) {
    const full = path.join(root, projection.path);
    const stat = await fsp.lstat(full).catch(() => null);
    if (!stat) continue;
    if (projection.keepPhysicalFile && !stat.isSymbolicLink()) continue;
    issues.push({
      severity: 'error',
      message: `Found poisonous adapter ${projection.path}! ${projection.reason}. Run \`harness heal\` to prune.`
    });
  }

  // 6. Audit the pi-like harness projection against the hub declarations
  const localMcps = await listLocalMcps(root);
  const piProjection = inspectPiProjection(root, localMcps);
  if (piProjection.state === 'missing' || piProjection.state === 'stale') {
    issues.push({
      severity: 'warning',
      message: `pi-like projection ${piProjection.path} is ${piProjection.state} (${piProjection.servers} server(s) expected). Run \`harness heal\` to regenerate.`
    });
  }
  // 6b. Audit the OpenCode project projection against the same hub declarations
  const opencodeProjection = inspectOpencodeProjection(root, localMcps);
  if (opencodeProjection.state === 'blocked') {
    issues.push({
      severity: 'error',
      message: `OpenCode projection ${opencodeProjection.path} is a symlink into the hub. Run \`harness heal\` to prune.`
    });
  } else if (opencodeProjection.state === 'missing' || opencodeProjection.state === 'stale') {
    issues.push({
      severity: 'warning',
      message: `OpenCode projection ${opencodeProjection.path} is ${opencodeProjection.state} (${opencodeProjection.servers} server(s) expected). Run \`harness heal\` to regenerate.`
    });
  }

  // 6b2. Audit the Antigravity workspace projection against the same hub declarations
  const antigravityProjection = inspectAntigravityProjectMcps(root, localMcps);
  if (antigravityProjection.state === 'blocked') {
    issues.push({
      severity: 'error',
      message: `Antigravity projection ${antigravityProjection.path} is a symlink into the hub. Run \`harness heal\` to prune.`
    });
  } else if (antigravityProjection.state === 'missing' || antigravityProjection.state === 'stale') {
    issues.push({
      severity: 'warning',
      message: `Antigravity projection ${antigravityProjection.path} is ${antigravityProjection.state} (${antigravityProjection.servers} server(s) expected). Run \`harness heal\` to regenerate.`
    });
  }
  for (const issue of antigravityProjection.issues) {
    issues.push({
      severity: 'warning',
      message: `Antigravity would reject MCP server "${issue.server}": ${issue.reason}.`
    });
  }

  // 6b3. Audit the Freebuff workspace projection: Freebuff validates `.agents/mcp.json` with a
  // strict schema, so hub keys (enabled/disabled) make it reject the whole file and load nothing.
  const freebuffProjection = inspectFreebuffProjectMcps(root, localMcps);
  if (freebuffProjection.state === 'blocked') {
    issues.push({
      severity: 'error',
      message: `Freebuff projection ${freebuffProjection.path} is a symlink into the hub. Run \`harness heal\` to prune.`
    });
  } else if (freebuffProjection.state === 'missing' || freebuffProjection.state === 'stale') {
    issues.push({
      severity: 'warning',
      message: `Freebuff projection ${freebuffProjection.path} is ${freebuffProjection.state} (${freebuffProjection.servers} server(s) expected). Run \`harness heal\` to regenerate.`
    });
  }
  for (const issue of freebuffProjection.issues) {
    issues.push({
      severity: 'warning',
      message: `Freebuff would reject MCP server "${issue.server}": ${issue.reason}.`
    });
  }

  for (const issue of piProjection.issues) {
    issues.push({
      severity: 'warning',
      message: `pi-like harness would reject MCP server "${issue.server}": ${issue.reason}.`
    });
  }
  // Only warns when the workspace actually has trust-gated project resources (skills/MCP projection).
  for (const warning of describePiTrustGaps(root)) {
    issues.push({ severity: 'warning', message: warning });
  }
  // 6c. Audit the Freebuff trust gate: a skipped repo `.agents` silently drops its mcp.json/agents.
  for (const warning of describeFreebuffTrustGaps(root)) {
    issues.push({ severity: 'warning', message: warning });
  }
  // 6d. Freebuff Desktop indexes only physical folders under .agents/skills. A catalog symlink is
  // invisible in its `/` menu and skills UI even though the skill is active for every other harness.
  // Impact-gated on `.freebuff`: a workspace Freebuff never opened does not pay for this warning.
  if (fs.existsSync(path.join(root, '.freebuff'))) {
    const symlinkedSkills = await listSymlinkedCatalogSkills(root);
    if (symlinkedSkills.length > 0) {
      issues.push({
        severity: 'warning',
        message: `Freebuff Desktop skips symlinked skill folders, so ${symlinkedSkills.join(', ')} will not appear in its skills UI. Run \`harness heal\` to install real folders.`
      });
    }
  }

  // 6e. Freebuff resolves skills from project scope only (`includeHomeSkills` defaults to false in
// @codebuff/sdk, and Desktop leaves it unset), so a user-scope skill that was never materialized
// in this workspace is active everywhere except Freebuff. `harness heal` projects it; until then
// the divergence is named, because nothing else reports it.
if (isFreebuffWorkspace(root)) {
  const workspaceSkills = new Set(
    (await listLocalSkills(root)).filter(skill => !skill.isDormant).map(skill => skill.name)
  );
  const globalOnly = (await listGlobalActiveSkills()).filter(skill => !workspaceSkills.has(skill.name));
  if (globalOnly.length > 0) {
    issues.push({
      severity: 'warning',
      message: `Skill(s) ${globalOnly.map(skill => skill.name).join(', ')} are enabled at user scope but not installed in this workspace; Freebuff resolves project-scope skills only (includeHomeSkills defaults to false), so they will not appear there. Run \`harness heal\` to project them into this workspace, or \`harness skill global off <name>\` then \`harness skill add <name>\` to make one project-scoped.`
    });
  }
}

// 7. Audit user-scope projections: `<agentDir>/mcp.json` must mirror the manager's global scope
  const globalMcps = await listGlobalMcps();
  for (const agentDir of listExistingPiAgentDirs()) {
    const userScope = inspectPiUserScope(agentDir, globalMcps);
    if (userScope.state === 'missing' || userScope.state === 'stale') {
      issues.push({
        severity: 'warning',
        message: `${userScope.path} is ${userScope.state} (${userScope.servers} user-scope server(s) expected). Run \`harness mcp sync\` to align it with the manager.`
      });
    }
  }

  // 7a2. Capy reads MCP servers only from the Capy app; the hub and every generated projection are
  // invisible to it. Report the gap only in a workspace that carries `.capy/` (setup.json or rules),
  // so repositories Capy is not configured for stay quiet.
  if (isCapyWorkspace(root)) {
    const capyExport = buildCapyMcpExport(localMcps, globalMcps);
    if (capyExport.included.length > 0) {
      issues.push({
        severity: 'warning',
        message: `Capy reads MCP servers only from the Capy app, so ${capyExport.included.join(', ')} do not load from .mcp.json. Run \`harness mcp export capy\` and import the JSON under Settings → MCP & plugins → Advanced.`
      });
    }
  }

  // 7b. Audit the Freebuff user-scope projection: Freebuff reads `~/.agents/mcp.json`, never the
  // hub or `~/.zcode/cli/config.json`, so a stale file means user-scope servers load everywhere
  // except Freebuff — exactly the divergence principle 1 forbids.
  const agentsHome = await inspectAgentsHomeMcps(globalMcps).catch(() => null);
  if (agentsHome?.state === 'blocked') {
    issues.push({
      severity: 'error',
      message: `Freebuff user scope ${agentsHome.path} is a symlink into the hub. Run \`harness heal\` to prune.`
    });
  } else if (agentsHome && agentsHome.missing.length > 0) {
    issues.push({
      severity: 'warning',
      message: `Freebuff user scope ${agentsHome.path} is out of step with the manager for ${agentsHome.missing.join(', ')}; Freebuff loads neither .mcp.json nor ~/.zcode/cli/config.json, so those servers will not load there. Run \`harness mcp sync\`.`
    });
  }
  for (const name of agentsHome?.invalid ?? []) {
    issues.push({
      severity: 'warning',
      message: `Freebuff rejects ${agentsHome.path}: server "${name}" has keys outside Freebuff's strict mcp.json schema, so Freebuff loads no servers from the file. Fix or remove it by hand.`
    });
  }

  // 7c. Audit the Antigravity user-scope projections: its global mcp_config.json and the global
  // skills manifest that must list ~/.agents/skills for user-scope skills to load there.
  const antigravityUser = inspectAntigravityUserMcps(globalMcps);
  if (antigravityUser?.state === 'blocked') {
    issues.push({
      severity: 'error',
      message: `Antigravity user scope ${antigravityUser.path} is ${antigravityUser.reason ?? 'blocked'}. Fix it by hand; the manager never overwrites it.`
    });
  } else if (antigravityUser && antigravityUser.drift.length > 0) {
    issues.push({
      severity: 'warning',
      message: `Antigravity user scope ${antigravityUser.path} is out of step with the manager for ${antigravityUser.drift.join(', ')}; Antigravity reads its own mcp_config.json, so those servers load differently there. Run \`harness mcp sync\`.`
    });
  }
  for (const issue of antigravityUser?.issues ?? []) {
    issues.push({
      severity: 'warning',
      message: `Antigravity would reject MCP server "${issue.server}": ${issue.reason}.`
    });
  }
  const antigravitySkills = inspectAntigravityGlobalSkills();
  if (antigravitySkills.state === 'blocked') {
    issues.push({
      severity: 'error',
      message: `Antigravity skills manifest ${antigravitySkills.path} is ${antigravitySkills.reason ?? 'blocked'}. Fix it by hand; the manager never overwrites it.`
    });
  } else if (antigravitySkills.state === 'missing' || antigravitySkills.state === 'stale') {
    issues.push({
      severity: 'warning',
      message: `Antigravity skills manifest ${antigravitySkills.path} is ${antigravitySkills.state}: it must list ~/.agents/skills so user-scope skills load in Antigravity. Run \`harness heal\` or \`harness mcp sync\`.`
    });
  }

  // 8. Audit administrator-level harness policy that silently disables the hub
  const claudePolicyWarning = checkClaudeManagedMcpPolicy();
  if (claudePolicyWarning) issues.push({ severity: 'warning', message: claudePolicyWarning });

  // 9. Audit subagent token shields
  const subagentsDir = path.join(root, '.agent', 'agents');
  if (fs.existsSync(subagentsDir)) {
    try {
      const files = await fsp.readdir(subagentsDir);
      for (const file of files) {
        if (file.endsWith('.md')) {
          const content = await fsp.readFile(path.join(subagentsDir, file), 'utf-8');
          if (!content.includes('disallowedTools: Skill') && !content.includes('Skill')) {
            issues.push({
              severity: 'error',
              message: `Subagent ${file} is missing tool 'Skill' stripping! Will leak 8,000+ preview tokens.`
            });
          }
        }
      }
    } catch {}
  }

  // 10. Audit the Codex subagent projection: Codex reads TOML, so Markdown agents are invisible
  // there and a `.codex/agents` symlink reports nothing at all.
  const codexAgents = await inspectCodexSubagentProjection(root);
  for (const message of codexAgents.issues) {
    issues.push({ severity: 'warning', message });
  }

  return {
    passed: issues.length === 0,
    issues
  };
}

/**
 * Repairs workspace adapters and prunes dead skill links without changing user scope.
 */
export async function healWorkspace(workspaceRoot: string): Promise<string[]> {
  const root = path.resolve(workspaceRoot);
  const isHome = root === path.resolve(os.homedir());
  const actions: string[] = [];
  if (!isHome) {
    await ensureWorkspaceDirs(root);
    await fsp.mkdir(path.join(root, '.agent', 'agents'), { recursive: true });
    actions.push(...await reconcileWorkspaceAdapters(root));
  } else {
    actions.push('Global user scope: project adapter repair skipped; native harness folders preserved.');
    for (const projection of GENERATED_PROJECTION_FILES) {
      const full = path.join(root, projection.path);
      const stat = await fsp.lstat(full).catch(() => null);
      if (!stat) continue;
      if (projection.keepPhysicalFile && !stat.isSymbolicLink()) continue;
      await fsp.unlink(full);
      actions.push(`Pruned poisonous ${projection.path} adapter (${projection.reason})`);
    }
  }

  // Prune dead skill links, sanitize invocation policy, and install catalog links as real
  // folders: Freebuff Desktop indexes only physical folders under .agents/skills.
  actions.push(...await reconcileSkillFolders(root));

  // Mirror user scope into a Freebuff workspace: it reads project-scope skills only, so without
  // this a globally enabled skill is active everywhere except the harness running here.
  actions.push(...await syncFreebuffGlobalSkills(root));

  // Centralize any unmigrated global harness MCPs into ~/.agents/catalog/mcps.json
  const mcpMigrationActions = await centralizeHarnessMcps();
  actions.push(...mcpMigrationActions);

  // Refresh every generated harness projection from the manager's stores
  const syncReport = await syncHarnessProjections(root);
  actions.push(...syncReport.actions, ...syncReport.warnings);

  return actions;
}
