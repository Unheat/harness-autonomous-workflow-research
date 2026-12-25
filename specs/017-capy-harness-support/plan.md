# Plan: Capy Harness Support

**Spec**: `specs/017-capy-harness-support/spec.md`

## Architecture

Capy is a **native skill reader** and has **no MCP file carrier**. Follow the existing patterns:

- Native skill discovery gets a prune-only entry (like `.pi`, `.zcode`, `.freebuff`): the manager
  never writes `.capy/skills` and removes a hub symlink there.
- MCP is an **export**, not a projection: a pure builder in `services/` turns the manager's effective
  active servers into the Claude Code `mcpServers` JSON shape Capy imports, with the same
  dialect-validation discipline as `antigravity-mcp-dialect.ts` (skip and report what the harness
  would refuse, skip installer-owned entries, never emit a file).
- Diagnostics reuse the impact gate pattern: report only when the workspace carries `.capy/`.

## Files

| File | Change |
|---|---|
| `.agent/src/config.ts` | `CAPY_PROJECT_DIR` |
| `.agent/src/services/capy-mcp-export.ts` | `buildCapyMcpEntry`, `buildCapyMcpExport`, `isCapyWorkspace`, key grammar |
| `.agent/src/workspace.ts` | `.capy` in `NATIVE_SKILL_DISCOVERY_HARNESSES` |
| `.agent/src/services/skill-loadability.ts` | warn when frontmatter has no `name` |
| `.agent/scripts/cli-commands.ts` | `harness mcp export capy` handler and usage text |
| `.agent/src/doctor.ts` | `.capy`-gated warning for active MCP servers |
| `.agent/src/cli-printers.ts` | `status` Capy line and `help` entry |
| `tests/capy-projection.test.ts` | unit + integration coverage |
| `tests/skill-loadability.test.ts` | no-name warning expectation |
| `docs/ARCHITECTURE.md` §3.2 | Capy row + rule 7 |
| `docs/references/harness-primitives.md` §9 | Capy row |
| `.agents/skills/harness-protocol/SKILL.md` | Capy protocol bullet + export command |
| `README.md` | target list + Capy support bullet |

## Verification

- `bun test ./tests/capy-projection.test.ts ./tests/skill-loadability.test.ts ./tests/doctor.test.ts ./tests/pi-projection.test.ts`
- `bun test ./tests/*.test.ts` (full suite)
- Tests import `tests/isolated-home.ts`; no real `~/.capy` or home config is written.
