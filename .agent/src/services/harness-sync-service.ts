import { listLocalMcps } from '../mcp';
import { listGlobalMcps } from '../mcp-global';
import { syncDshProfileMcps, inspectDshProfileMcps, enabledDshServerNames } from '../mcp-dsh';
import { syncPiProjectMcps, syncPiUserScopeMcps } from './pi-mcp-projection';
import { syncOpencodeProjectMcps } from './opencode-mcp-projection';
import { syncAgentsHomeMcps } from './agents-home-mcp';
import { syncFreebuffProjectMcps } from './freebuff-mcp-projection';
import { syncAntigravityProjectMcps } from './antigravity-project-mcp';
import { syncAntigravityUserScopeMcps } from './antigravity-user-mcp';
import { syncAntigravityGlobalSkills } from './antigravity-skills-manifest';
import { isFreebuffWorkspace } from './skill-projection';

/**
 * Harness projection sync.
 *
 * The manager's stores are the ground truth: `~/.zcode/cli/config.json` for user scope and the
 * workspace `.mcp.json` for project scope. Harnesses that cannot read those files get generated
 * projections instead of symlinks, and this service is the single place that refreshes them:
 *
 * - DeepSeek Harness -> `cordis.patch.yml` (user scope)
 * - pi-like harnesses -> `<agentDir>/mcp.json` (user scope) and `<workspace>/.pi/mcp.json` (project
 *   scope)
 * - OpenCode 2 -> `<workspace>/.opencode/opencode.json` (project scope, `mcp.servers`)
 * - Antigravity -> `<workspace>/.agents/mcp_config.json` (project scope) and
 *   `~/.gemini/config/mcp_config.json` (user scope, ledger-backed merge); its global
 *   `skills.json` manifest is also kept listing `~/.agents/skills`
 *
 * `harness mcp sync` runs exactly this, so "what the manager shows" and "what a harness loads"
 * cannot diverge without a visible report.
 */

export interface HarnessSyncReport {
  /** Human-readable actions for projections that were written or refused. */
  actions: string[];
  /** Warnings that explain why a projection will not take effect. */
  warnings: string[];
}

/**
 * Refreshes every generated harness projection from the manager's stores.
 *
 * Non-destructive: it never migrates or deletes harness declarations (that is `clean-global`'s job)
 * and never grants harness trust.
 *
 * @param workspaceRoot Absolute workspace path.
 * @returns Actions performed and warnings collected.
 */
export async function syncHarnessProjections(workspaceRoot: string): Promise<HarnessSyncReport> {
  const actions: string[] = [];
  const warnings: string[] = [];

  const localServers = await listLocalMcps(workspaceRoot);
  const globalServers = await listGlobalMcps();

  const agentsHome = await syncAgentsHomeMcps(globalServers).catch(() => null);
  if (agentsHome?.state === 'blocked') {
    warnings.push(`${agentsHome.path} is a symlink into the hub; run \`harness heal\` to prune it`);
  } else if (agentsHome?.changed) {
    actions.push(`Projected ${agentsHome.servers} user-scope server(s) into ${agentsHome.path}`);
  }
  for (const name of agentsHome?.invalid ?? []) {
    warnings.push(`Freebuff rejects ${agentsHome.path}: server "${name}" has keys outside Freebuff's strict mcp.json schema, so Freebuff loads no servers from the file. Fix or remove it by hand.`);
  }

  const dshSynced = await syncDshProfileMcps(globalServers).catch(() => false);
  if (dshSynced) actions.push('Refreshed DeepSeek Harness profile from user scope');

 // DSH reads a machine-wide profile, so it can only honour user scope. Report the two ways the
 // dashboard and the harness could disagree instead of assuming they agree.
 const dshState = await inspectDshProfileMcps(undefined, undefined, enabledDshServerNames(globalServers)).catch(() => null);
 if (dshState) {
 for (const name of dshState.unmanaged) {
 warnings.push(`DeepSeek Harness loads MCP server "${name}", which the manager never wrote (foreign declaration, left untouched). Run \`harness mcp dismiss ${name}\` to remove it.`);
 }
 for (const name of dshState.missing) {
 warnings.push(`DeepSeek Harness profile is missing "${name}" although user scope declares it; re-run \`harness mcp sync\`.`);
 }
 }
 const workspaceOnlyServers: string[] = [];
 for (const [name, cfg] of Object.entries(localServers || {})) {
 if (!cfg || cfg.enabled === false || (cfg as any).disabled === true) continue;
 if (!(name in globalServers)) {
 warnings.push(`MCP server "${name}" is workspace scope only; DeepSeek Harness reads user scope, so it will not load there. Enable it globally to use it in DSH.`);
 workspaceOnlyServers.push(name);
 }
 };

 // Freebuff Desktop registers the servers it offers a session from `~/.agents/mcp.json` (the
 // user-scope carrier above). A workspace-only server therefore never appears there, which looks
 // exactly like a broken toggle. Gated on `.freebuff` so other repositories stay quiet.
 if (isFreebuffWorkspace(workspaceRoot)) {
 for (const name of workspaceOnlyServers) {
 warnings.push(`MCP server "${name}" is workspace scope only; Freebuff registers session servers from \`~/.agents/mcp.json\` (user scope), so it is not offered there. Run \`harness mcp global on ${name}\` to publish it to user scope.`);
 }
 }

  const project = await syncPiProjectMcps(workspaceRoot, localServers);
  if (project.state === 'blocked') {
    warnings.push(`${project.path} is a symlink into the hub; run \`harness heal\` to prune it`);
  } else if (project.changed && project.servers > 0) {
    actions.push(`Projected ${project.servers} workspace server(s) into ${project.path}`);
  }
  for (const issue of project.issues) {
    warnings.push(`pi-like harness would reject MCP server "${issue.server}": ${issue.reason}`);
  }

  const freebuffProject = await syncFreebuffProjectMcps(workspaceRoot, localServers);
  if (freebuffProject.state === 'blocked') {
    warnings.push(`${freebuffProject.path} is a symlink into the hub; run \`harness heal\` to prune it`);
  } else if (freebuffProject.changed && freebuffProject.servers > 0) {
    actions.push(`Projected ${freebuffProject.servers} workspace server(s) into ${freebuffProject.path}`);
  }
  for (const issue of freebuffProject.issues) {
    warnings.push(`Freebuff would reject MCP server "${issue.server}": ${issue.reason}`);
  }

  const opencode = await syncOpencodeProjectMcps(workspaceRoot, localServers);
  if (opencode.state === 'blocked') {
    warnings.push(`${opencode.path} is a symlink into the hub; run \`harness heal\` to prune it`);
  } else if (opencode.changed && opencode.servers > 0) {
    actions.push(`Projected ${opencode.servers} workspace server(s) into ${opencode.path}`);
  }

  const antigravityProject = await syncAntigravityProjectMcps(workspaceRoot, localServers);
  if (antigravityProject.state === 'blocked') {
    warnings.push(`${antigravityProject.path} is a symlink into the hub; run \`harness heal\` to prune it`);
  } else if (antigravityProject.changed) {
    actions.push(`Projected ${antigravityProject.servers} workspace server(s) into ${antigravityProject.path}`);
  }
  for (const issue of antigravityProject.issues) {
    warnings.push(`Antigravity would reject MCP server "${issue.server}": ${issue.reason}`);
  }

  for (const userScope of await syncPiUserScopeMcps(globalServers)) {
    if (userScope.state === 'blocked') {
      warnings.push(`${userScope.path} is a symlink; run \`harness heal\` to prune it`);
      continue;
    }
    if (userScope.changed && userScope.servers > 0) {
      actions.push(`Projected ${userScope.servers} user-scope server(s) into ${userScope.path}`);
    }
  }

  const antigravityUser = await syncAntigravityUserScopeMcps(globalServers);
  if (antigravityUser.state === 'blocked') {
    warnings.push(`${antigravityUser.path} is ${antigravityUser.reason ?? 'blocked'}; fix it by hand so Antigravity keeps loading the right servers`);
  } else if (antigravityUser.changed) {
    actions.push(`Projected ${antigravityUser.servers} user-scope server(s) into ${antigravityUser.path}`);
  }
  for (const issue of antigravityUser.issues) {
    warnings.push(`Antigravity would reject MCP server "${issue.server}": ${issue.reason}`);
  }

  const antigravitySkills = await syncAntigravityGlobalSkills();
  if (antigravitySkills.state === 'blocked') {
    warnings.push(`${antigravitySkills.path} is ${antigravitySkills.reason ?? 'blocked'}; fix it by hand so user-scope skills keep loading in Antigravity`);
  } else if (antigravitySkills.changed) {
    actions.push(`Registered ~/.agents/skills in ${antigravitySkills.path} (Antigravity global skills)`);
  }

  return { actions, warnings };
}
