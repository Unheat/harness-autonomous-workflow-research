# Plan: Antigravity Harness Support

**Spec**: `specs/015-antigravity-harness-support/spec.md`

## Architecture

Follow the existing projection pattern (pi-like / OpenCode / Freebuff user scope):

- A projection owns a harness config file and is regenerated from the manager stores, never
  hand-maintained and never symlinked.
- A workspace projection owns its server map (`mcpServers`), keeps unrelated top-level keys.
- A shared user-scope file is merged: ledger-tracked manager rows are upserted/pruned, foreign
  rows are preserved. Discovery in `clean-global` centralizes foreign declarations.

## Files

| File | Change |
|---|---|
| `.agent/src/config.ts` | `ANTIGRAVITY_CONFIG_DIR`, `ANTIGRAVITY_GLOBAL_MCP_FILE`, `ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST`, `ANTIGRAVITY_PROJECT_MCP_BASENAME` |
| `.agent/src/services/antigravity-mcp-dialect.ts` | Hub -> Antigravity entry translation, dormant -> `disabled: true`, SSE/URL/command validation |
| `.agent/src/services/antigravity-project-mcp.ts` | Inspect/sync `<workspace>/.agents/mcp_config.json`, preserve other keys, refuse symlink |
| `.agent/src/services/antigravity-user-mcp.ts` | Inspect/sync `~/.gemini/config/mcp_config.json` with ledger, merge foreign rows, gate on `~/.gemini/config` |
| `.agent/src/services/antigravity-skills-manifest.ts` | Inspect/sync `~/.gemini/config/skills.json` to list `~/.agents/skills` |
| `.agent/src/workspace.ts` | `.agents/mcp_config.json` in `GENERATED_PROJECTION_FILES` (prune symlinks) |
| `.agent/src/mcp.ts` | `saveLocalMcps` refreshes the workspace projection |
| `.agent/src/mcp-global.ts` | `saveGlobalMcps` refreshes the user-scope projection |
| `.agent/src/services/harness-sync-service.ts` | `mcp sync` runs all three syncs and reports actions/warnings |
| `.agent/src/doctor.ts` | Audit workspace + user projections and global skills manifest |
| `.agent/src/clean-global.ts` | Discover foreign rows in the global Antigravity config for centralization |
| `.agent/src/cli-printers.ts` | `status` shows the workspace projection state; help text names Antigravity |
| `.gitignore` | Ignore generated `.agents/mcp_config.json` |
| `.agents/skills/harness-protocol/SKILL.md` | Document Antigravity native discovery and generated MCP |
| `tests/antigravity-projection.test.ts` | Unit + integration coverage |

## Verification

- `bun test ./tests/*.test.ts` (existing suites + new Antigravity suite)
- No real `~/.gemini/config` is written by tests: every test imports `tests/isolated-home.ts`.
- Real machine is not mutated by development; user runs `harness mcp sync` / `harness heal`.
