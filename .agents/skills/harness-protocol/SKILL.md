---
name: harness-protocol
description: Universal guideline and setup protocol for a clean, zero-bloat, cross-harness agent environment (ZCode, Claude Code, Cursor, Codex, DeepSeek Harness, OpenCode, Freebuff, Antigravity, Capy, pi-like hosts). Follow this protocol whenever creating, downloading, installing, activating, deactivating, auditing, trusting, migrating, symlinking, or configuring skills, MCPs, hooks, subagent permissions, or the per-harness projections that carry them.
---

# Universal Cross-Harness Setup & Clean Environment Protocol

Standard specification for managing agent skills, MCP servers, subagents, and hooks across all AI coding harnesses without context pollution or configuration drift.

---

## 1. Primary Operating Interface: Canonical CLI (`harness` / `agn`)

Whenever you (or the user) need to inspect, activate, deactivate, or audit skills, MCP servers, or adapter symlinks, **always use the canonical CLI `harness` (or short alias `agn`)**:

```bash
# Check current workspace tools & token footprint
harness status

# Browse the machine catalog (~/.agents/catalog/skills/ and ~/.agents/catalog/mcps.json)
harness catalog

# Enable/Disable a skill for current project (installs catalog skills safely):
harness skill add <name>        # e.g., harness skill add impeccable (installs a real folder from the catalog)
harness skill remove <name>     # removes only the workspace copy; catalog source remains intact
harness skill create <name>     # scaffolds project-private skill in .agents/skills/<name>

# Enable/Disable an MCP server in local .mcp.json (preserves catalog definition):
harness mcp on <server>         # e.g., harness mcp on rea (enables in local .mcp.json)
harness mcp off <server>        # sets enabled: false (local only; 0 tokens injected)
harness mcp add <name> <cmd>    # registers in catalog (~/.agents/catalog/mcps.json) & enables locally
harness mcp rm <server>         # removes server entry from local .mcp.json

# Audit and self-heal cross-harness integrity:
harness doctor                  # verifies adapter symlinks, token shields, unmigrated harness MCPs & global cleanliness
harness heal                    # restores drifted adapters, installs catalog skills as real folders & centralizes harness MCPs into ~/.agents/catalog/mcps.json
harness mcp sync # re-projects manager truth into DSH, OpenCode, pi-like and Antigravity harnesses (heal runs it too)
harness mcp export capy # print Claude Code mcpServers JSON for Capy's app import (Capy reads no repo MCP file)
harness trust [dir] # records the user's explicit project-trust decision; --list reads it back (doctor/heal never write trust)
harness clean-global            # sets heavy servers (rea, local-pdf-rag) to dormant & migrates global harness MCPs to central catalog

# Scaffold a new workspace with 3-layer cross-harness architecture:
harness init [dir] # scaffolds .agents/skills, .agent/agents, .agent/hooks, .mcp.json and every per-harness adapter/projection

# Launch interactive zero-prefix shell or web UI dashboard:
harness start                   # interactive REPL: [harness: <workspace>] >
harness ui                      # launch local vibe coder dashboard on port 20888
```

---

## 2. Two-Tier Storage Architecture (Under the Hood)

To prevent 10,000–30,000 tokens of unwanted previews from flooding model context windows, environments adhere to a two-tier model:

### Tier 1: Machine Central Catalog (Inactive by Default)
- **Skills**: `~/.agents/catalog/skills/<skill-name>/` (inactive globally).
- **MCP Servers**: `~/.agents/catalog/mcps.json` (canonical configs for `rea`, `hound`, `codebase-memory`, `hindsight`, etc.).
- **Rule**: Catalog definitions MUST NOT be declared as active globally. All harness-specific MCP declarations (~/.zcode, ~/.claude, ~/.cursor) are centralized here without duplication, keeping global harnesses clean.

### Tier 2: Local Project Workspace (Isolated Sandbox)
- **Active Skills**: `.agents/skills/<name>` (real folders: catalog-owned copies carry `.harness-projection.json`; project-exclusive skills are plain folders). A real folder is the one shape every harness can read, so activation never depends on a link being followed.
- **Active MCPs**: Declared locally in `.mcp.json` at repository root.
- **Rule**: Toggling a tool OFF removes/disables only the local pointer. The catalog remains pristine.

---

## 3. Protocol for Installing & Creating Skills

Skill names are kebab-case (`/^[a-z0-9]+(?:-[a-z0-9]+)*$/`). DeepSeek Harness logs `invalid skill name` and drops any other name, so a name outside that grammar is not portable even when every other harness loads it (`harness skill create` sanitizes it, and `harness doctor` / the dashboard flag existing violations).

Whenever an agent or user needs to add a new skill, follow this strict 2-case protocol:

### Case A: Installing an External / Shared Skill (Machine-Wide)
1. **Download/Install into Central Catalog**:
   - Via Vercel Skills CLI:
     ```bash
     npx skills add <author/repo> -a universal
     ```
   - Or clone/create directly in: `~/.agents/catalog/skills/<skill-name>/`
2. **Activate in Current Project**:
   ```bash
   harness skill add <skill-name>
   ```
   *(Installs `.agents/skills/<name>` as a real folder copied from `~/.agents/catalog/skills/<name>`. Harnesses scan skill locations once per session, so restart the harness or start a new session before expecting the skill to appear; the copy carries `.harness-projection.json`, so `skill remove` deletes the copy instead of the catalog).*

### Case B: Creating a Project-Private Skill (Exclusive to Current Repo)
1. **Scaffold locally via CLI**:
   ```bash
   harness skill create <skill-name> "[optional description]"
   ```
   *(Creates a physical folder `.agents/skills/<skill-name>/SKILL.md` inside this repo only. Never leaks to global catalog).*

---

## 4. 3-Layer Cross-Harness Defense Architecture

1. **Layer 1: OS Filesystem Routing (Symlinks)**:
   - Harness adapter folders (`.claude/skills`, `.cursor/skills`, `.codex/skills`, `.dsh/skills`, `.opencode/skills`) are single directory symlinks pointing to `../.agents/skills`.
   - **Native readers get no adapter**: ZCode, pi-like hosts, **Freebuff** and **Antigravity** already read `.agents/skills`, so a `.zcode/skills`, `.pi/skills` or `.freebuff/skills` link is pruned (`NATIVE_SKILL_DISCOVERY_HARNESSES`) — a second pointer would duplicate every skill in the prompt. Freebuff reads `.agents/skills` and `.claude/skills`; `.freebuff/skills` is not in its resolver, and `.freebuff/` is its own state directory (`project-id`), so never create a skills link there.
   - **Antigravity MCP is generated**: Antigravity (App, CLI, IDE) reads `.agents/mcp_config.json` in a workspace and `~/.gemini/config/mcp_config.json` globally — its own `mcpServers` dialect (`disabled: true` for dormant, no `enabled`/`description`/`type`, no legacy SSE). `harness mcp sync` regenerates the workspace file from `.mcp.json` and merges user scope into the global file (ledger-backed, foreign rows preserved). User-scope skills reach it through `~/.gemini/config/skills.json`, which the manager keeps listing `~/.agents/skills`; project-scope skills load natively from `.agents/skills`. Antigravity's workspace trust prompt stays a user decision; the manager never writes it.
   - **Freebuff MCP is not `.mcp.json`**: it reads `.agents/mcp.json` (project → parent → `~/.agents/mcp.json`, later overrides) with a **strict schema** — each server may only carry `command`/`args`/`env` (stdio) or `url`/`headers`/`params` (http/sse); any extra key (`enabled`, `disabled`, `description`) invalidates the **whole file** and Freebuff loads zero servers. `.agents/mcp.json` is therefore a generated projection in Freebuff's dialect (active servers only, dormant servers omitted, never a symlink into the hub), and `~/.agents/mcp.json` is projected the same way. A repository `.agents` holding `mcp.json` or executable `.ts` agents is trust-gated by the harness (skipped in non-interactive runs unless `CODEBUFF_TRUST_AGENT_DIRS=1`); `harness` never grants that trust. Markdown `.agents/agents/*.md` is not a Freebuff agent registry — local agents are executable TypeScript modules. `harness doctor` reports an untrusted, trust-gated `.agents` directory; it never writes `trusted-agent-dirs.json`.
   - **Capy is native for skills and app-managed for MCP**: Capy reads repository skills from `.agents/skills/<name>/SKILL.md` (preferred; `.claude/skills` too) at repo root only, and requires both `name` and `description` frontmatter or it skips a skill silently. It never reads `.capy/skills`, so that path is pruned and never created. User-scope skills have no local carrier — Drive `skills/<name>/SKILL.md` is app-managed and outside git. MCP lives only in Settings → MCP & plugins (or plugin `mcp.json`); `harness mcp export capy` prints Claude Code `mcpServers` JSON for Advanced → Parse / Review servers (STDIO runs on the thread machine). Capy ignores subagents and third-party hooks; `.capy/setup.json` is Capy's machine setup and stays Capy-owned. Instructions load natively from root `AGENTS.md` (fallback `CLAUDE.md`), nested `AGENTS.md`, and `.capy/rules/` + `.cursor/rules/`.
2. **Layer 2: Instruction Protocol (`AGENTS.md`)**:
   - `AGENTS.md` acts as universal law across harnesses, directing agents to follow `harness-protocol` and use `harness` CLI instead of creating arbitrary directories.
3. **Layer 3: Active Safety Net (Hooks)**:
   - **PreToolUse Guard (`guard-skills.py`)**: Intercepts and aborts (exit code 2) any attempt to write directly to adapter folders (`.claude/skills`, `.zcode/skills`).
   - **SessionStart Auto-Heal (`auto-heal-symlinks.sh`)**: Automatically validates and repairs broken or missing symlinks on session launch.

---

## 5. Subagent Context Hygiene (Token Shield)

- All implementer subagent manifests (e.g., `.agent/agents/sdd-worker.md`) MUST enforce:
  ```yaml
  disallowedTools: Skill
  ```
- Stripping the `Skill` tool prevents the harness from injecting 7,000–10,000 tokens of skill previews on every subagent turn. Subagents receive needed context on-demand via Task Brief file paths.
- Toggle or audit it with the CLI (`harness agent shield <name> <on|off>`, `harness agent list`) rather than editing frontmatter by hand.

---

## 6. Project Trust Gates

A harness with a project-trust gate loads nothing from a repository until that folder is trusted, and a headless host cannot show the prompt.

- **Trust is the user's decision, never the manager's.** `harness doctor` / `harness heal` only report trust gaps. The sole way trust gets written is the user running `harness trust [dir]`, and `harness trust --list` reads the decision back without writing. An agent may point at that command; it must never forge a trust store, hand-edit `~/.claude.json` or `~/.codex/config.toml`, or set `CODEBUFF_TRUST_AGENT_DIRS` to bypass the gate.
- **Coverage**: pi (one entry per agent dir), Claude Code, Codex and ZCode (one digest per workspace MCP declaration) store a decision the command writes. Cursor keeps workspace trust in its own UI state, and OpenCode and DSH have no project-trust gate — those are reported as such, not skipped. Freebuff gates a repo `.agents` behind its own env flag, which the manager never sets either.
- **A new session is required**: harnesses read the decision when a thread starts, so restart or open a new session after trusting.
