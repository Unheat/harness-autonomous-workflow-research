import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { colorize, COLORS } from '../src/config';
import { getWorkspacePaths, initWorkspace } from '../src/workspace';
import { addSkill, removeSkill, createLocalSkill } from '../src/skills';
import { enableGlobalSkill, disableGlobalSkill, adoptGlobalSkill, deleteSkillPermanent } from '../src/services/skill-service';
import { enableMcp, disableMcp, removeMcp, registerMcpInCatalog, listLocalMcps } from '../src/mcp';
import { enableGlobalMcp, disableGlobalMcp, removeGlobalMcp, listGlobalMcps } from '../src/mcp-global';
import { buildCapyMcpExport } from '../src/services/capy-mcp-export';
import { syncHarnessProjections } from '../src/services/harness-sync-service';
import { removeDshProfileMcp } from '../src/mcp-dsh';
import { toggleSubagentTokenShield, deleteSubagentFile, findSubagentPath } from '../src/services/subagent-service';
import { readConfigFile, resolveConfigPath, type ConfigTarget } from '../src/services/config-service';
import { healWorkspace, cleanGlobal } from '../src/doctor';
import { inspectSkillLoadability, resolveSkillDir } from '../src/services/skill-loadability';
import { trustProject, listTrust, type TrustActionResult } from '../src/services/harness-trust';
import { printStatus, printCatalog, runDoctor, printHelp, printSubagents } from '../src/cli-printers';

export function launchUi(workspaceRoot: string): void {
  const uiServer = path.join(__dirname, '..', 'ui', 'server.ts');
  const child = spawn('bun', [uiServer], { cwd: workspaceRoot, stdio: 'inherit' });
  child.on('exit', () => {});
}

export async function executeCliCommand(cmd: string, args: string[], workspaceRoot: string): Promise<boolean> {
  const c = cmd.toLowerCase();
  const { root } = getWorkspacePaths(workspaceRoot);

  if (['exit', 'quit', 'q'].includes(c)) {
    console.log('Goodbye!');
    return false;
  }
  if (c === 'help') {
    printHelp();
  } else if (c === 'status') {
    await printStatus(root);
  } else if (c === 'init') {
    const target = args[0] ? path.resolve(root, args[0]) : root;
    const res = await initWorkspace(target);
    console.log(colorize(`✅ Initialized clean 3-layer architecture for "${res.name}".`, COLORS.GREEN));
  } else if (['catalog', 'cat'].includes(c)) {
    await printCatalog(root);
  } else if (['skill', 'skills'].includes(c)) {
    await handleSkillCommand(args, root);
  } else if (['mcp', 'mcps'].includes(c)) {
    await handleMcpCommand(args, root);
  } else if (['agent', 'agents', 'subagent', 'subagents'].includes(c)) {
    await handleAgentCommand(args, root);
  } else if (['config', 'cfg'].includes(c)) {
    await handleConfigCommand(args, root);
  } else if (c === 'doctor') {
    await runDoctor(root);
  } else if (c === 'heal') {
    const actions = await healWorkspace(root);
    actions.forEach(a => console.log(colorize(`• ${a}`, COLORS.GREEN)));
    console.log(colorize('✅ Workspace healed and reconciled across all harnesses.', COLORS.GREEN));
  } else if (c === 'trust') {
    await handleTrustCommand(args, root);
  } else if (['clean-global', 'cleanglobal'].includes(c)) {
    const res = await cleanGlobal({
      skills: args.includes('--skills') || args.includes('skills'),
      mcp: args.includes('--mcp') || args.includes('mcp'),
      all: args.includes('--all') || args.includes('all')
    });
    res.actions.forEach(a => console.log(colorize(`• ${a}`, COLORS.GREEN)));
  } else if (c === 'ui') {
    launchUi(root);
  } else {
    console.log(`Unknown command: "${cmd}". Type 'help' for available commands.`);
  }

  return true;
}

async function handleTrustCommand(args: string[], root: string): Promise<void> {
  const list = args.includes('--list') || args[0] === 'list';
  if (list) {
    const results = await listTrust(root);
    console.log(`\n${COLORS.BOLD}Project trust for ${root}${COLORS.RESET}`);
    printTrustResults(results);
    return;
  }
  const target = args[0] ? path.resolve(root, args[0]) : root;
  if (!fs.existsSync(target)) {
    console.log(colorize(`❌ No such folder: ${target}`, COLORS.RED));
    return;
  }
  const results = await trustProject(target);
  console.log(`\n${COLORS.BOLD}Trust requested for ${target}${COLORS.RESET}`);
  printTrustResults(results);
  console.log(colorize('\nRestart each harness (a new session/thread) so it reloads its trust decision.', COLORS.DIM));
}

function printTrustResults(results: TrustActionResult[]): void {
  const icon: Record<TrustActionResult['status'], string> = {
    trusted: colorize('✅ trusted', COLORS.GREEN),
    already: colorize('✅ already trusted', COLORS.GREEN),
    untrusted: colorize('❌ not trusted', COLORS.YELLOW),
    unsupported: colorize('ℹ️  no project-trust gate', COLORS.DIM),
    failed: colorize('❌ failed', COLORS.RED)
  };
  for (const result of results) {
    console.log(`  ${icon[result.status]}  ${COLORS.BOLD}${result.harness.padEnd(18)}${COLORS.RESET} ${COLORS.DIM}${result.detail}${COLORS.RESET}`);
  }
  const failed = results.some(result => result.status === 'failed');
  if (failed) console.log(colorize('\n⚠️  Some harness configs failed; inspect the messages above.', COLORS.YELLOW));
}

/**
 * Reports what will stop a just-linked skill from appearing in a harness, and reminds the user that
 * a harness scans skill locations once per session, so an open thread keeps its old skill list.
 */
function reportSkillActivation(root: string, skillName: string): void {
  const skillDir = resolveSkillDir(skillName, root);
  const health = skillDir ? inspectSkillLoadability(skillDir) : null;
  if (health && !health.loadable) {
    console.log(colorize(`  ⚠️  No harness can load this skill: ${health.reason}. Fix its SKILL.md frontmatter to make it loadable.`, COLORS.YELLOW));
    return;
  }
  for (const warning of health?.warnings ?? []) {
    console.log(colorize(`  ⚠️  ${warning}.`, COLORS.YELLOW));
  }
  console.log(colorize('  ↳ Start a new session/thread in each harness so it rescans skills; open ones keep their old list.', COLORS.DIM));
}

async function handleSkillCommand(args: string[], root: string): Promise<void> {
  const sub = (args[0] || '').toLowerCase();
  const target = args[1];

  if (sub === 'global') {
    const gAct = (args[1] || '').toLowerCase();
    const gTarget = args[2];
    if (['on', 'enable'].includes(gAct) && gTarget) {
      const res = await enableGlobalSkill(gTarget, root);
      console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
    } else if (['off', 'disable'].includes(gAct) && gTarget) {
      const res = await disableGlobalSkill(gTarget);
      console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
      if (res.requiresMigration) console.log(colorize(`  ↳ Migrate with: harness skill global adopt ${gTarget}`, COLORS.DIM));
    } else if (['adopt', 'migrate'].includes(gAct) && gTarget) {
      const res = await adoptGlobalSkill(gTarget);
      console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
    } else {
      console.log('Usage: skill global on <name> | skill global off <name> | skill global adopt <name>');
    }
  } else if (['delete', 'del', 'purge'].includes(sub) && target) {
    const fromCatalog = args.includes('--catalog');
    const res = await deleteSkillPermanent(root, target, { fromWorkspace: true, fromCatalog });
    console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
  } else if (['add', 'on', 'enable'].includes(sub) && target) {
    const res = await addSkill(root, target);
    console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
    if (res.success) reportSkillActivation(root, target);
  } else if (['remove', 'rm', 'off', 'disable'].includes(sub) && target) {
    const res = await removeSkill(root, target);
    console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
  } else if (['create', 'new'].includes(sub) && target) {
    const desc = args.slice(2).join(' ');
    const res = await createLocalSkill(root, target, desc);
    console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
  } else {
    console.log('Usage: skill add <name> | skill remove <name> | skill delete <name> [--catalog] | skill global on/off/adopt <name>');
  }
}

async function handleMcpCommand(args: string[], root: string): Promise<void> {
  const sub = (args[0] || '').toLowerCase();
  const target = args[1];

  if (sub === 'global') {
    const gAct = (args[1] || '').toLowerCase();
    const gTarget = args[2];
    if (['on', 'enable'].includes(gAct) && gTarget) {
      const res = await enableGlobalMcp(gTarget);
      console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
    } else if (['off', 'disable'].includes(gAct) && gTarget) {
      const res = await disableGlobalMcp(gTarget);
      console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
    } else if (['rm', 'remove', 'delete'].includes(gAct) && gTarget) {
      const res = await removeGlobalMcp(gTarget);
      console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
    } else {
      console.log('Usage: mcp global on <srv> | mcp global off <srv> | mcp global rm <srv>');
    }
  } else if (['on', 'enable'].includes(sub) && target) {
    const res = await enableMcp(root, target);
    console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
  } else if (['off', 'disable'].includes(sub) && target) {
    const res = await disableMcp(root, target);
    console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
  } else if (['rm', 'remove', 'delete'].includes(sub) && target) {
    const res = await removeMcp(root, target);
    console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
  } else if (['dismiss', 'unmanage', 'forget'].includes(sub) && target) {
 // A row in DSH's profile that the manager never wrote is somebody else's declaration. Sync
 // preserves it; this is the one explicit request that removes it.
 const removed = await removeDshProfileMcp(target).catch(() => false);
 console.log(colorize(
 removed
 ? `Removed unmanaged MCP row "${target}" from the DeepSeek Harness profile.`
 : `No unmanaged MCP row "${target}" in the DeepSeek Harness profile.`,
 removed ? COLORS.GREEN : COLORS.YELLOW
 ));
 } else if (sub === 'export') {
    const targetHarness = (target || '').toLowerCase();
    if (targetHarness !== 'capy') {
      console.log('Usage: mcp export capy');
      return;
    }
    const report = buildCapyMcpExport(await listLocalMcps(root), await listGlobalMcps());
    console.log(JSON.stringify(report.payload, null, 2));
    for (const issue of report.skipped) {
      console.error(colorize(`⚠️  Skipped "${issue.server}": ${issue.reason}`, COLORS.YELLOW));
    }
    for (const warning of report.warnings) {
      console.error(colorize(`⚠️  ${warning}`, COLORS.YELLOW));
    }
    console.error(colorize('Capy reads MCP servers only from the app. Paste this JSON into Settings → MCP & plugins → Add server → Advanced, then Parse (one server) or Review servers (several). STDIO servers run on the thread machine.', COLORS.DIM));
 } else if (['sync', 'project', 'refresh'].includes(sub)) {
    const report = await syncHarnessProjections(root);
    report.actions.forEach(a => console.log(colorize(`• ${a}`, COLORS.GREEN)));
    report.warnings.forEach(w => console.log(colorize(`⚠️  ${w}`, COLORS.YELLOW)));
    if (report.actions.length === 0 && report.warnings.length === 0) {
      console.log(colorize('• All harness projections already match the manager (no changes).', COLORS.GREEN));
    }
  } else if (['add', 'register'].includes(sub) && target && args[2]) {
    await registerMcpInCatalog(target, { command: args[2], args: args.slice(3) });
    await enableMcp(root, target);
    console.log(colorize(`✅ Registered in catalog and enabled in workspace: ${target}`, COLORS.GREEN));
  } else {
    console.log('Usage: mcp on <srv> | mcp off <srv> | mcp rm <srv> | mcp global on/off/rm <srv> | mcp export capy | mcp sync | mcp dismiss <srv>');
  }
}

async function handleAgentCommand(args: string[], root: string): Promise<void> {
  const sub = (args[0] || '').toLowerCase();
  const target = args[1];

  if (['list', 'status', ''].includes(sub)) {
    await printSubagents(root);
  } else if (sub === 'shield' && target && args[2]) {
    const enable = ['on', 'enable', 'true'].includes(args[2].toLowerCase());
    const match = await findSubagentPath(target, root);
    if (!match) {
      console.log(colorize(`Subagent "${target}" not found.`, COLORS.RED));
      return;
    }
    const res = await toggleSubagentTokenShield(match.filePath, enable);
    console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
  } else if (['delete', 'rm'].includes(sub) && target) {
    const match = await findSubagentPath(target, root);
    if (!match) {
      console.log(colorize(`Subagent "${target}" not found.`, COLORS.RED));
      return;
    }
    const res = await deleteSubagentFile(match.filePath);
    console.log(colorize(res.message, res.success ? COLORS.GREEN : COLORS.YELLOW));
  } else {
    console.log('Usage: agent list | agent shield <name> <on|off> | agent delete <name>');
  }
}

async function handleConfigCommand(args: string[], root: string): Promise<void> {
  const sub = (args[0] || '').toLowerCase();
  const target = (args[1] || 'workspace-mcp') as ConfigTarget;

  if (sub === 'read') {
    const res = await readConfigFile(target, root, args[2]);
    if (res.success) {
      console.log(`\n${COLORS.BOLD}--- ${res.filePath} (${res.format}) ---${COLORS.RESET}\n${res.content}\n`);
    } else {
      console.log(colorize(res.message || 'Failed to read config.', COLORS.RED));
    }
  } else if (sub === 'edit') {
    try {
      const { filePath } = resolveConfigPath(target, root, args[2]);
      const editor = process.env.EDITOR || 'nano';
      const child = spawn(editor, [filePath], { stdio: 'inherit' });
      child.on('exit', code => {
        console.log(`Editor exited with code ${code}.`);
      });
    } catch (err: any) {
      console.log(colorize(`Error: ${err.message}`, COLORS.RED));
    }
  } else {
    console.log('Usage: config read <workspace-mcp|global-mcp-catalog|zcode-global|claude-settings|global-skill-lock|subagent|skill> [name]');
    console.log('       config edit <workspace-mcp|global-mcp-catalog|zcode-global|claude-settings|global-skill-lock|subagent|skill> [name]');
  }
}
