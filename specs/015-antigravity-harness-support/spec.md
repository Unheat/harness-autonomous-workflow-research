# Feature Specification: Antigravity Harness Support

**Feature Branch**: `015-antigravity-harness-support`
**Created**: 2026-12-15
**Status**: Implemented
**Input**: User request: "yes add support to it as well" (after asking where Antigravity is in the harness list).

---

## Scope

Google Antigravity (App, CLI, IDE) is not covered by the manager today. Its customization model is
documented in the bundled `agy-customizations` skill and at `https://antigravity.google/docs/mcp/`:

| Resource | Antigravity location | Reading model |
|---|---|---|
| Workspace skills | `.agents/skills/<name>/SKILL.md` (also `.agents/skills.json`) | Native `.agents` reader, no adapter |
| Global skills | `~/.gemini/config/skills.json` `entries` (path list) + `~/.gemini/config/skills/` | Manifest-declared roots |
| Workspace MCP | `<workspace>/.agents/mcp_config.json` | Own dialect (`mcpServers`, `disabled: true`) |
| Global MCP | `~/.gemini/config/mcp_config.json` | Own dialect; shared with user-authored rows |
| Rules | `AGENTS.md`, `GEMINI.md`, `.agents/rules/` | Not managed |
| Plugins / Hooks | `.agents/plugins`, `.agents/hooks.json`, `~/.gemini/config/plugins/` | Not managed |

This spec makes the manager cover skills and MCP for Antigravity without inventing a second truth:

1. **Workspace skills** load natively from `.agents/skills`. No adapter link is created or pruned.
2. **Workspace MCP** is a generated projection `<workspace>/.agents/mcp_config.json`, comparable to
   `.pi/mcp.json` and `.opencode/opencode.json`. It is regenerated from `.mcp.json` on every write
   and on `harness mcp sync` / `harness heal`, and a symlink at that path is a poisonous adapter.
3. **User-scope MCP** is projected into `~/.gemini/config/mcp_config.json` with a ledger
   (`~/.gemini/config/.harness-mcp-projection.json`): manager names are upserted, foreign rows are
   preserved, and rows the manager wrote are pruned when the server leaves user scope. Nothing is
   created when `~/.gemini/config` does not exist.
4. **User-scope skills** are carried through `~/.gemini/config/skills.json`. The manager ensures one
   entry points at `~/.agents/skills` (the manager's global skill store) and preserves every other
   entry, field and inherited manifest.
5. **Declarations, not deletions**: foreign rows in the global Antigravity config are reported by
   `discoverUnmigratedHarnessMcps` and centralized into `~/.agents/catalog/mcps.json` by
   `harness clean-global` / `harness heal`, like pi-like and Freebuff rows.

## User Stories

### User Story 1 - Antigravity loads exactly what the manager shows (P1)

**Acceptance Scenarios**
1. Given an active workspace MCP server in `.mcp.json`, when `harness mcp on` / `harness heal` /
   `harness mcp sync` runs, then `.agents/mcp_config.json` exists with that server in Antigravity
   dialect (`enabled`/`description`/`type` stripped, `args` defaulted).
2. Given a dormant server (`enabled: false` or `disabled: true`), when projected, then it stays
   listed with `disabled: true`; re-enabling removes the key.
3. Given a legacy SSE declaration, an invalid URL or a stdio server without `command`, when
   projecting, then it is skipped and reported (`harness doctor`, `harness mcp sync` warnings).
4. Given a server enabled in user scope, when `harness mcp global on` runs and `~/.gemini/config`
   exists, then `~/.gemini/config/mcp_config.json` contains it; removing it from user scope prunes
   the manager-written row on the next sync while foreign rows stay.
5. Given user-scope active skills, when `~/.gemini/config/skills.json` does not list
   `~/.agents/skills`, then `harness heal` / `harness mcp sync` adds that entry and keeps existing
   entries and `inherits`.

### User Story 2 - Projections never re-enter the hub (P1)

1. A `.agents/mcp_config.json` symlink is `blocked` for sync (no write happens), is flagged as a
   poisonous adapter by `harness doctor`, and is pruned by `harness heal`; a generated physical
   file survives reconciliation.
2. A symlinked or non-JSON global `mcp_config.json` or `skills.json` in `~/.gemini/config` is
   `blocked`; the manager refuses to write and reports the fix instead.

### User Story 3 - Drift is visible (P2)

1. `harness doctor` reports missing/stale workspace projection and missing/stale global MCP or
   skills-manifest projection with the prescribed `harness heal` / `harness mcp sync` command.
2. `harness status` prints the Antigravity workspace projection state (servers, synced/stale).

## Out of Scope

- **Workspace trust**: Antigravity asks "Do you trust the contents of this project?" and stores
  `trustedWorkspaces` in its settings. The exact per-surface file is not verified here, so
  `harness trust` does not write it and does not claim there is no gate.
- **Custom subagents**: no project/global custom-subagent discovery path is documented in the
  bundled Antigravity customization guide; only builtin subagents and plugin packaging exist.
- **Rules, plugins, hooks**: owned by Antigravity/plugin authors, not generated by the manager.
