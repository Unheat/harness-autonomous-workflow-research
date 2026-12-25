import './isolated-home';
import fs from 'node:fs';
import { describe, test, expect } from 'bun:test';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import yaml from 'yaml';

const { syncDshProfileMcps, buildDshMcpEntry, inspectDshProfileMcps, removeDshProfileMcp, enabledDshServerNames, dshLedgerPath, DSH_DESKTOP_PATCH, DSH_MCP_CLIENT_PLUGIN } = await import('../.agent/src/mcp-dsh');
const { saveLocalMcps } = await import('../.agent/src/mcp');
const { createLocalSkill, addSkill, removeSkill, listLocalSkills } = await import('../.agent/src/skills');
const { ensureWorkspaceDirs, reconcileWorkspaceAdapters } = await import('../.agent/src/workspace');

describe('DSH Sync & Edge Cases Engine', () => {
  describe('MCP Profile Synchronization', () => {
    test('buildDshMcpEntry: formats stdio and streamable-http configurations accurately', () => {
      // stdio server
      const stdioEntry = buildDshMcpEntry('search2ai', {
        command: '/usr/local/bin/search2ai-mcp',
        args: ['--verbose'],
        env: { API_KEY: 'test-123' },
        enabled: true
      });
      expect(stdioEntry.id).toBe('mcp-search2ai');
      expect(stdioEntry.name).toBe('@deepseek-ai/dsh-mcp-client');
      expect(stdioEntry.config.serverName).toBe('search2ai');
      expect(stdioEntry.config.transport).toBe('stdio');
      expect(stdioEntry.config.command).toBe('/usr/local/bin/search2ai-mcp');
      expect(stdioEntry.config.args).toEqual(['--verbose']);
      expect(stdioEntry.config.env).toEqual({ API_KEY: 'test-123' });

      // streamable-http remote server
      const httpEntry = buildDshMcpEntry('remote-mcp', {
        url: 'https://mcp.example.com/api',
        headers: { Authorization: 'Bearer token' },
        enabled: true
      });
      expect(httpEntry.id).toBe('mcp-remote-mcp');
      expect(httpEntry.config.transport).toBe('streamable-http');
      expect(httpEntry.config.url).toBe('https://mcp.example.com/api');
      expect(httpEntry.config.headers).toEqual({ Authorization: 'Bearer token' });
      expect(httpEntry.config.command).toBeUndefined();
    });

    test('syncDshProfileMcps: preserves existing comments, configurations and !!js tags while syncing', async () => {
      const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-test-'));
      const patchFile = path.join(tmpDir, 'cordis.patch.yml');

      const initialYaml = `# Existing DSH User Configuration
- id: ui-settings
  name: '@deepseek-ai/dsh-client-ui-settings'
  config:
    enabled: true
- id: llm-provider
  config:
    key: !!js process.env.API_KEY
- insert:
    - id: old-plugin
      name: 'some-custom-bundle'
`;
      await fsp.writeFile(patchFile, initialYaml, 'utf-8');

      // 1. Sync active and dormant MCPs
      const localServers = {
        'search2ai': {
          command: '/bin/search2ai',
          enabled: true
        },
        'codebase-memory': {
          command: '/bin/codebase-memory',
          enabled: true
        },
        'hound': {
          command: '/bin/hound',
          enabled: false,
          disabled: true
        }
      };

      const res = await syncDshProfileMcps(localServers, patchFile);
      expect(res).toBe(true);

      const updatedContent = await fsp.readFile(patchFile, 'utf-8');

      // Must preserve original comments and !!js expression
      expect(updatedContent).toContain('# Existing DSH User Configuration');
      expect(updatedContent).toContain('!!js process.env.API_KEY');
      expect(updatedContent).toContain('old-plugin');

      // Must contain enabled servers under insert
      expect(updatedContent).toContain('mcp-search2ai');
      expect(updatedContent).toContain('mcp-codebase-memory');

      // Must NOT contain disabled/dormant servers
      expect(updatedContent).not.toContain('mcp-hound');

      // 2. Idempotency test: syncing again with identical input produces no duplicate entries
      await syncDshProfileMcps(localServers, patchFile);
      const secondContent = await fsp.readFile(patchFile, 'utf-8');
      expect(secondContent).toBe(updatedContent);

      // 3. Disabling a server removes it from cordis.patch.yml
      localServers['search2ai'].enabled = false;
      await syncDshProfileMcps(localServers, patchFile);
      const afterDisable = await fsp.readFile(patchFile, 'utf-8');
      expect(afterDisable).not.toContain('mcp-search2ai');
      expect(afterDisable).toContain('mcp-codebase-memory');

      // 4. Disabling ALL servers removes the insert directive cleanly
      localServers['codebase-memory'].enabled = false;
      await syncDshProfileMcps(localServers, patchFile);
      const allDisabled = await fsp.readFile(patchFile, 'utf-8');
      expect(allDisabled).not.toContain('mcp-codebase-memory');
      expect(allDisabled).not.toContain('mcp-search2ai');
      expect(allDisabled).toContain('# Existing DSH User Configuration');
      expect(allDisabled).toContain('old-plugin');

      await fsp.rm(tmpDir, { recursive: true, force: true });
    });

    test('syncDshProfileMcps: prunes only rows it wrote, never a foreign declaration', async () => {
 const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-ledger-test-'));
 const patchFile = path.join(tmpDir, 'cordis.patch.yml');
 const ledgerFile = path.join(tmpDir, '.harness-mcp-projection.json');

 await fsp.writeFile(
 patchFile,
 `- insert:
    - id: mcp-foreign
      name: '${DSH_MCP_CLIENT_PLUGIN}'
      config:
        serverName: foreign
        transport: stdio
        command: /bin/foreign
`,
 'utf-8'
 );

 // The manager has no record of writing "foreign", so sync must not delete it.
 await syncDshProfileMcps({ mine: { command: '/bin/mine' } }, patchFile, ledgerFile);
 const first = await fsp.readFile(patchFile, 'utf-8');
 expect(first).toContain('mcp-mine');
 expect(first).toContain('mcp-foreign');

 const inspected = await inspectDshProfileMcps(patchFile, ledgerFile);
 // A row whose name the manager already declares counts as its own before the ledger exists, so
 // the first run against an older profile does not report the manager's own server as foreign.
 const adopted = await inspectDshProfileMcps(patchFile, ledgerFile, ['foreign']);
 expect(adopted.unmanaged).toEqual([]);
 expect(inspected.projected).toEqual(['foreign', 'mine']);
 expect(inspected.unmanaged).toEqual(['foreign']);
 expect(inspected.missing).toEqual([]);

 // A row the manager did write (ledger) is pruned once it stops being enabled.
 await syncDshProfileMcps({}, patchFile, ledgerFile);
 const second = await fsp.readFile(patchFile, 'utf-8');
 expect(second).not.toContain('mcp-mine');
 expect(second).toContain('mcp-foreign');
 expect((await inspectDshProfileMcps(patchFile, ledgerFile)).missing).toEqual([]);

 // Removing a foreign row is an explicit request, never a side effect.
 expect(await removeDshProfileMcp('foreign', patchFile, ledgerFile)).toBe(true);
 const third = await fsp.readFile(patchFile, 'utf-8');
 expect(third).not.toContain('mcp-foreign');

 await fsp.rm(tmpDir, { recursive: true, force: true });
 });

 test('syncDshProfileMcps: adopts a row with the same serverName instead of duplicating it', async () => {
 const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-adopt-test-'));
 const patchFile = path.join(tmpDir, 'cordis.patch.yml');
 const ledgerFile = path.join(tmpDir, '.harness-mcp-projection.json');

 await fsp.writeFile(
 patchFile,
 `- insert:
    - id: mcp-search2ai
      name: '${DSH_MCP_CLIENT_PLUGIN}'
      config:
        serverName: search2ai
        transport: stdio
        command: /bin/old-search2ai
`,
 'utf-8'
 );

 // A pre-existing row with a matching name must be replaced in place, never stacked twice.
 await syncDshProfileMcps({ search2ai: { command: '/bin/new-search2ai' } }, patchFile, ledgerFile);
 const content = await fsp.readFile(patchFile, 'utf-8');
 const occurrences = content.match(/mcp-search2ai/g) || [];
 expect(occurrences).toHaveLength(1);
 expect(content).toContain('/bin/new-search2ai');
 expect(content).not.toContain('/bin/old-search2ai');
 expect((await inspectDshProfileMcps(patchFile, ledgerFile)).unmanaged).toEqual([]);

 await fsp.rm(tmpDir, { recursive: true, force: true });
 });

 test('inspectDshProfileMcps: reports a ledger row the profile lost as missing', async () => {
 const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-missing-test-'));
 const patchFile = path.join(tmpDir, 'cordis.patch.yml');
 const ledgerFile = path.join(tmpDir, '.harness-mcp-projection.json');

 await fsp.writeFile(patchFile, `- id: ui-settings
  name: '@deepseek-ai/dsh-client-ui-settings'
`, 'utf-8');
 await syncDshProfileMcps({ search2ai: { command: '/bin/search2ai' } }, patchFile, ledgerFile);
 expect((await inspectDshProfileMcps(patchFile, ledgerFile)).missing).toEqual([]);

 // Someone rewrote the profile by hand: the manager must report the gap, not assume agreement.
 await fsp.writeFile(patchFile, `- id: ui-settings
  name: '@deepseek-ai/dsh-client-ui-settings'
`, 'utf-8');
 const inspected = await inspectDshProfileMcps(patchFile, ledgerFile);
 expect(inspected.projected).toEqual([]);
 expect(inspected.unmanaged).toEqual([]);
 expect(inspected.missing).toEqual(['search2ai']);

 await fsp.rm(tmpDir, { recursive: true, force: true });
 });

 test('a disabled global server is not expected in the DSH profile', async () => {
 const { saveGlobalMcps, listGlobalMcps } = await import('../.agent/src/mcp-global');
 const { syncHarnessProjections } = await import('../.agent/src/services/harness-sync-service');
 const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-disabled-test-'));
 await fsp.mkdir(path.dirname(DSH_DESKTOP_PATCH), { recursive: true });
 await fsp.writeFile(DSH_DESKTOP_PATCH, "- id: ui-settings\n  name: '@deepseek-ai/dsh-client-ui-settings'\n", 'utf-8');

 await saveGlobalMcps({
 search2ai: { command: '/bin/search2ai' },
 'logic-pro': { command: '/bin/logic-pro', enabled: false },
 });

 const report = await syncHarnessProjections(tmpDir);
 expect(report.warnings.some(w => w.includes('DSH profile is missing'))).toBe(false);

 const inspected = await inspectDshProfileMcps(
 DSH_DESKTOP_PATCH,
 dshLedgerPath(DSH_DESKTOP_PATCH),
 enabledDshServerNames(await listGlobalMcps())
 );
 expect(inspected.projected).toEqual(['search2ai']);
 expect(inspected.missing).toEqual([]);

 await fsp.rm(tmpDir, { recursive: true, force: true });
 });

 test('saveLocalMcps: workspace toggles never rewrite the machine-wide DSH profile', async () => {
 const wsDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-scope-test-'));

 // The isolated HOME is where the DSH desktop profile lives, so this is the exact file a workspace
 // toggle used to overwrite with the workspace's own server set.
 await fsp.mkdir(path.dirname(DSH_DESKTOP_PATCH), { recursive: true });
 const userPatch = "- id: ui-settings\n  name: '@deepseek-ai/dsh-client-ui-settings'\n";
 await fsp.writeFile(DSH_DESKTOP_PATCH, userPatch, 'utf-8');

 await saveLocalMcps(wsDir, { 'workspace-only': { command: '/bin/workspace-only', enabled: true } });

 expect(await fsp.readFile(DSH_DESKTOP_PATCH, 'utf-8')).toBe(userPatch);
 expect((await inspectDshProfileMcps(DSH_DESKTOP_PATCH, dshLedgerPath(DSH_DESKTOP_PATCH))).projected).toEqual([]);

 await fsp.rm(wsDir, { recursive: true, force: true });
 });

 test('syncDshProfileMcps: handles non-existent patch file gracefully without throwing', async () => {
      const nonExistent = '/tmp/definitely-not-existing-cordis-patch-file.yml';
      const res = await syncDshProfileMcps({ server1: { command: 'test', enabled: true } }, nonExistent);
      expect(res).toBe(false);
    });
  });

  describe('Skills DSH Parity Lifecycle', () => {
    test('local skill operations immediately reflect in .dsh/skills via adapter symlink', async () => {
      const wsDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-ws-skills-'));
      await ensureWorkspaceDirs(wsDir);
      await reconcileWorkspaceAdapters(wsDir);

      const dshSkillsDir = path.join(wsDir, '.dsh', 'skills');

      // 1. Create local skill
      await createLocalSkill(wsDir, 'my-custom-skill');

      // Check reflection in .dsh/skills
      const dshSkillFile = path.join(dshSkillsDir, 'my-custom-skill', 'SKILL.md');
      const existsInDsh = await fsp.stat(dshSkillFile).then(() => true).catch(() => false);
      expect(existsInDsh).toBe(true);

      // 2. Disable (move to dormant)
      const disableRes = await removeSkill(wsDir, 'my-custom-skill', false);
      expect(disableRes.success).toBe(true);
      const existsWhileDormant = await fsp.stat(dshSkillFile).then(() => true).catch(() => false);
      expect(existsWhileDormant).toBe(false);

      // 3. Re-enable (restore from dormant)
      const restoreRes = await addSkill(wsDir, 'my-custom-skill');
      expect(restoreRes.success).toBe(true);
      const existsAfterRestore = await fsp.stat(dshSkillFile).then(() => true).catch(() => false);
      expect(existsAfterRestore).toBe(true);

      // 4. Permanently remove skill
      const permRes = await removeSkill(wsDir, 'my-custom-skill', true);
      expect(permRes.success).toBe(true);
      const existsAfterRemove = await fsp.stat(dshSkillFile).then(() => true).catch(() => false);
      expect(existsAfterRemove).toBe(false);

      await fsp.rm(wsDir, { recursive: true, force: true });
    });
  });
});
