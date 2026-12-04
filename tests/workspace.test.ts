import './isolated-home';
import { describe, test, expect } from 'bun:test';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const { findWorkspaceRoot, getWorkspacePaths, ensureWorkspaceDirs, initWorkspace, reconcileWorkspaceAdapters } = await import('../.agent/src/workspace');

describe('workspace module', () => {
  test('findWorkspaceRoot: discovers root with .git / .agents', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-test-ws-'));
    const nested = path.join(tmpDir, 'src', 'components', 'deep');
    await fsp.mkdir(nested, { recursive: true });

    // Before creating marker: falls back to start directory
    const rootBefore = findWorkspaceRoot(nested);
    expect(rootBefore).toBe(path.resolve(nested));

    // Create .agents directory as marker
    await fsp.mkdir(path.join(tmpDir, '.agents'), { recursive: true });

    const rootAfter = findWorkspaceRoot(nested);
    expect(rootAfter).toBe(path.resolve(tmpDir));

    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  test('findWorkspaceRoot: does not match home directory when ascending from subfolder', async () => {
    // isolated-home has ~/.agents fixture created
    const subDir = path.join(os.homedir(), 'projects', 'my-subproject');
    await fsp.mkdir(subDir, { recursive: true });

    // Should return the subproject directory, not os.homedir()
    const resolved = findWorkspaceRoot(subDir);
    expect(resolved).toBe(path.resolve(subDir));

    await fsp.rm(path.join(os.homedir(), 'projects'), { recursive: true, force: true });
  });

  test('getWorkspacePaths: maps paths correctly', () => {
    const wsRoot = '/tmp/dummy-workspace';
    const paths = getWorkspacePaths(wsRoot);

    expect(paths.root).toBe(path.resolve(wsRoot));
    expect(paths.name).toBe('dummy-workspace');
    expect(paths.skillsDir).toBe(path.join(path.resolve(wsRoot), '.agents', 'skills'));
    expect(paths.mcpFile).toBe(path.join(path.resolve(wsRoot), '.mcp.json'));
    expect(paths.agentMcpSymlink).toBe(path.join(path.resolve(wsRoot), '.agents', 'mcp.json'));
  });

  test('ensureWorkspaceDirs: creates .agents/skills and reconciles .agents/mcp.json symlink', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-test-ensure-'));
    const mcpFile = path.join(tmpDir, '.mcp.json');
    await fsp.writeFile(mcpFile, JSON.stringify({ mcpServers: {} }));

    await ensureWorkspaceDirs(tmpDir);

    const skillsDir = path.join(tmpDir, '.agents', 'skills');
    const agentMcp = path.join(tmpDir, '.agents', 'mcp.json');

    const skillsStat = await fsp.stat(skillsDir);
    expect(skillsStat.isDirectory()).toBe(true);

    const mcpStat = await fsp.lstat(agentMcp);
    expect(mcpStat.isSymbolicLink()).toBe(true);

    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  test('initWorkspace: scaffolds 3-layer adapter architecture', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-test-init-'));
    const res = await initWorkspace(tmpDir);

    expect(res.success).toBe(true);
    expect(res.name).toBe(path.basename(tmpDir));

    // Verify adapters exist
    const claudeSkills = path.join(tmpDir, '.claude', 'skills');
    const zcodeSkills = path.join(tmpDir, '.zcode', 'skills');
    const dshAgents = path.join(tmpDir, '.dsh', 'agents');

    expect((await fsp.lstat(claudeSkills)).isSymbolicLink()).toBe(true);
    expect(await fsp.lstat(zcodeSkills).catch(() => null)).toBeNull();
    expect((await fsp.lstat(dshAgents)).isSymbolicLink()).toBe(true);

    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  test('reconcileWorkspaceAdapters: prunes a redundant .freebuff/skills link (native discovery)', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-test-freebuff-'));
    await fsp.mkdir(path.join(tmpDir, '.agents', 'skills'), { recursive: true });
    await fsp.mkdir(path.join(tmpDir, '.freebuff'), { recursive: true });
    await fsp.symlink('../.agents/skills', path.join(tmpDir, '.freebuff', 'skills'));

    const actions = await reconcileWorkspaceAdapters(tmpDir);

    // Freebuff reads .agents/skills itself, so the second pointer is a duplicate, not an adapter.
    expect(await fsp.lstat(path.join(tmpDir, '.freebuff', 'skills')).catch(() => null)).toBeNull();
    expect(actions.some(action => action.includes('Pruned redundant .freebuff/skills'))).toBe(true);

    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  test('reconcileWorkspaceAdapters: keeps a physical .freebuff/skills folder', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'harness-test-freebuff-physical-'));
    await fsp.mkdir(path.join(tmpDir, '.agents', 'skills'), { recursive: true });
    await fsp.mkdir(path.join(tmpDir, '.freebuff', 'skills'), { recursive: true });

    await reconcileWorkspaceAdapters(tmpDir);

    // Only links are pruned; a real folder is never the manager's to delete.
    expect((await fsp.lstat(path.join(tmpDir, '.freebuff', 'skills'))).isSymbolicLink()).toBe(false);

    await fsp.rm(tmpDir, { recursive: true, force: true });
  });
});
