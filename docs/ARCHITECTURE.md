# Cross-Harness Agentic Workflow Architecture

This repository is configured as a **Universal Agentic Workflow Hub**. It provides a single, portable architecture that runs consistently across all major AI agent harnesses (**ZCode, Claude Code, OpenAI Codex, DeepSeek Harness (DSH), OpenCode, Cursor, Freebuff, Capy**) without vendor lock-in and without context pollution.

---

## 1. Core Architecture: Hub & Adapters

```
┌────────────────────────────────────────────────────────────────────────┐
│               CANONICAL HUB: .agent/ (Single Source of Truth)          │
│  ├── agents/       -> sdd-worker.md, sdd-reviewer.md (Defined once)     │
│  ├── skills/       -> Project-specific custom workflow skills          │
│  ├── workflows/    -> Plan & orchestration templates                   │
│  ├── hooks/        -> Reusable enforcement scripts                     │
│  └── scripts/      -> manage.sh (Integrity & pollution inspector)      │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ Symlinks & Thin Adapters
      ┌─────────────────────────────┼────────────────────────────┐
      ▼                             ▼                            ▼
┌──────────────┐             ┌──────────────┐             ┌──────────────┐
│ Claude Code  │             │    ZCode     │             │    Codex     │
│ .claude/     │             │ .zcode/      │             │ .codex/      │
│ └── agents/ ─┼──(symlink)──┤ └── agents/ ─┼──(symlink)──┤ └── agents/  │
│ CLAUDE.md    │             │              │             │ config.toml  │
└──────────────┘             └──────────────┘             └──────────────┘
      ▲                             ▲                            ▲
      │                             │                            │
┌──────────────┐             ┌──────────────┐             ┌──────────────┐
│  DeepSeek    │             │   OpenCode   │             │    Cursor    │
│ .dsh/        │             │ .opencode/   │             │ .cursor/     │
│ ├── presets/ │             │ └── agents/ ─┤             │ └── rules/   │
│ └── agents/ ─┼──(symlink)──┘              │             │ .cursorrules │
└──────────────┘                            └─────────────┴──────────────┘
```

---

## 2. Global Skills vs. Project (Folder) Skills

Modern harnesses discover skills from two distinct scopes:

| Scope | Location | Visibility | Best Use Case | Context Impact |
|---|---|---|---|---|
| **Global Skills** | `~/.agents/skills/`<br>`~/.claude/skills/`<br>`~/.zcode/skills/` | Available in **every conversation** on your machine. | Cross-cutting user preferences (e.g. `caveman`, `ui-ux-pro-max`, `codebase-memory`). | ⚠️ Adds previews to every turn unless model invocation or tool is stripped. |
| **Folder (Project) Skills** | `.agents/skills/`<br>`.claude/skills/`<br>`.zcode/skills/` | Available **only inside this repository**. | Domain workflows (e.g. `speckit-*`, project deployment). | Only impacts sessions opened in this repository. |
| **Reference Knowledge** | `docs/references/*.md` | **Not registered as skills** (Pure Markdown). | Specialized technical guidelines (regex rules, wrapper quirks). | ✅ **Zero token pollution**. Subagents only read files on-demand. |

---

## 3. Solving the Context Pollution Problem

When 30+ global skills exist on a machine, default subagents (`general-purpose`) receive 30+ skill previews on every turn.

**The Solution:**
1. **Tool Stripping in Subagents:**
   `.agent/agents/sdd-worker.md` explicitly declares:
   ```yaml
   tools: Read, Edit, Write, Bash
   disallowedTools: Skill
   ```
   When a subagent lacks the `Skill` tool, the harness **automatically excludes the skill catalog preview** from its system prompt.
2. **Instruction Enforcement (`AGENTS.md`):**
   `AGENTS.md` instructs the coordinator to always dispatch `sdd-worker` instead of `general-purpose`.

---

## 3.1 Hub Adapters: Symlinks vs. Generated Projections

Harnesses fall into two classes, and mixing them up is the most common cross-harness bug:

| Class | Harnesses | Mechanism | Why |
|---|---|---|---|
| **Hub reader** | Claude Code, Cursor, ZCode, Codex, OpenCode | Symlink `.cursor/mcp.json → ../.mcp.json` etc. | They read the shared `mcpServers` dialect verbatim. |
| **Projection consumer** | DeepSeek Harness (`.dsh/`), pi and every pi-like host (`<workspace>/.pi/mcp.json`) | Generated artifact written from the hub on every change | The dialect differs and the harness rewrites its own file; a symlink would feed the hub the harness dialect and let harness writes mutate the hub. |

Rules:

- The hub `.mcp.json` stays the single source of truth; projections are derived, never hand-maintained.
- Projections are written atomically and only when content changes, so drift is detectable and repair is safe.
- `harness doctor` reports drift, refused declarations and harness trust gaps; `harness heal` regenerates.
- A symlinked projection is poisonous: prune it, never write through it.
- Harness trust is never granted by the manager — it belongs to the harness approval flow.
- **Installer-owned artifacts are untouchable**: entries carrying a host-managed marker (e.g. `env.HINDSIGHT_MCP_HARNESS`)
  or matching an installer rule (`HOST_MANAGED_MCP_RULES`: server name + path into that installer's own package, e.g.
  `bili` → `…/billion-context/dist/mcp.js`) and installer-written marker blocks are skipped by migration, cleanup and
  projection (`isHostManagedMcpEntry`). Repair must never break another tool's own wiring — see
  [`docs/solutions/hindsight-local-memory-wiring.md`](solutions/hindsight-local-memory-wiring.md) and
  [`docs/solutions/installer-owned-mcp-entries.md`](solutions/installer-owned-mcp-entries.md).
- Two scopes, one owner: user scope is `~/.zcode/cli/config.json`, project scope is `.mcp.json`. Generated
  projections mirror both (`<agentDir>/mcp.json`, `<workspace>/.pi/mcp.json`), and `harness mcp sync` pushes the
  matrix non-destructively, so a hand-written harness file cannot drift.
- Projected tools default to `direct` exposure: the same `.mcp.json` must mean the same availability in every
  harness. `deferred`/`codemode` stay opt-in per server.

### 3.2 Coverage Matrix: Harness x Resource Kind

Every cell is one of: **native** (harness reads the hub directly, no adapter), **link** (symlink into the hub),
**projection** (generated artifact), or **unsupported** (harness has no such concept — do not fabricate an adapter).

| Harness | Skills | Subagents | MCP |
|---|---|---|---|
| Claude Code | link `.claude/skills` | link `.claude/agents` | native `.mcp.json` |
| Cursor | link `.cursor/skills` | link `.cursor/agents` | link `.cursor/mcp.json` |
| Codex | link `.codex/skills` | **projection** `.codex/agents/*.toml` (Codex does not read Markdown agents) | `~/.codex/config.toml` |
| OpenCode | link `.opencode/skills` | link `.opencode/agents` | `~/.config/opencode/opencode.json` |
| ZCode | **native** `.agents/skills` (adapter pruned) | link `.zcode/agents` | `~/.zcode/cli/config.json` (user scope store) |
| Freebuff | **native** `.agents/skills` (plus `.claude/skills` in the bundled SDK resolver; `.freebuff/skills` is not read; adapters pruned); **Desktop skips symlinked skill folders**, so activation installs a real folder; **project scope only** — user scope reaches it as a generated project copy (`syncFreebuffGlobalSkills`, marker `origin: global`), because the SDK adds the home roots only for a host that opts into `includeHomeSkills` | **Markdown unsupported** — local agents are executable `.agents/*.ts` modules (`AgentDefinition`), so `.agents/agents/*.md` is never read; ships built-in agents | **native** `.agents/mcp.json` (project → parent → `~/.agents/mcp.json`, later overrides) — **not** root `.mcp.json`; **generated projection in Freebuff's strict dialect** (no `enabled`/`disabled`/`description`; dormant servers omitted; any extra key invalidates the whole file); a repository `.agents` holding `mcp.json` is trust-gated |
| DeepSeek Harness (DSH) | link `.dsh/skills` (also scans `.agents/skills` natively; frontmatter `name` must be kebab-case — `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` — or DSH logs `invalid skill name` and drops the skill) | link `.dsh/agents`, but only the `dsh-subagents` plugin reads it — and it reads `$DSH_HOME/agents` (global) only | **projection** `cordis.patch.yml` |
| pi / pi-like | **native** `.agents/skills` (user + ancestors, trust-gated) | **unsupported as a registry** — no `.pi/agents`; child tasks exist through the host (`subagent` when the provider exposes it, else `delegate_task`), so consumers dispatch prompt-only | **projection** `<workspace>/.pi/mcp.json` + `<agentDir>/mcp.json` |
| Capy | **native** `.agents/skills` (preferred; also reads `.claude/skills`, the Claude adapter link; `.capy/skills` is never read, prune); repository skills need both `name` and `description` frontmatter or Capy skips them silently; folder must sit at repo root; **user scope has no local skill root** — Drive `skills/<name>/SKILL.md` is app-managed and outside git | **unsupported** — Capy ignores subagents and third-party `hooks.json`; only plugin `extensions["ai.capy"]` TypeScript/JavaScript hooks exist | **no file carrier** — Capy reads MCP only from Settings → MCP & plugins (organization/only-you; all projects/one project) or a plugin's `mcp.json`; `harness mcp export capy` prints Claude Code `mcpServers` JSON for the app's Advanced → Parse / Review servers import |

Three rules that follow from the matrix:

1. A harness that discovers a hub location natively gets its adapter **pruned**, not created
   (`NATIVE_SKILL_DISCOVERY_HARNESSES`) — otherwise the same skills appear twice in the prompt.
2. An **unsupported** cell stays empty on purpose. Writing `.pi/agents` would be cargo cult: pi never reads
   it, so the files would look configured while being invisible at runtime.
3. A dialect difference is a **projection**, never a link. Codex is the live example: its agents are TOML,
   so `.codex/agents/*.toml` is generated from `.agent/agents/*.md` by `syncCodexSubagentProjection`, and a
   Markdown link there is pruned as poisonous (`harness doctor` reports it).
4. Native discovery is not always obvious, so it must be **recorded, not inferred**. Freebuff loads
   `.agents/skills` alongside `.claude/skills`; its bundled SDK does **not** read `.freebuff/skills`, which makes
   that path the tempting-but-inert adapter (`.freebuff/` is Freebuff's own state directory, holding `project-id`).
   An unlisted native reader is the failure mode this matrix prevents; a cell filled in from a plausible guess
   is the second one.
5. **Verify a cell against the harness's own source or docs before writing it.** Freebuff MCP is the live
   example: it reads `.agents/mcp.json` (project, parent, then `~/.agents/mcp.json`), *not* root `.mcp.json`,
   and a repository `.agents` that holds `mcp.json` or executable agent files is **trust-gated** — skipped in
   non-interactive runs unless `CODEBUFF_TRUST_AGENT_DIRS=1` / `--trust-agents`, with `~/.agents` never gated.
   `harness doctor` reports that gap (`describeFreebuffTrustGaps`) and never writes `trusted-agent-dirs.json`.
   See [`docs/solutions/freebuff-native-discovery.md`](solutions/freebuff-native-discovery.md).
6. A harness that reads **project scope only** needs user scope *projected down*, not merely linked up. Freebuff's
   SDK resolves `{cwd}/.claude/skills` + `{cwd}/.agents/skills` and adds `~/.agents/skills` / `~/.claude/skills` only
   when the host passes `includeHomeSkills` (default `false`; CLI and Desktop leave it unset). So `harness heal`
   installs each globally enabled skill as a real `.agents/skills/<name>` folder marked `origin: 'global'`, refreshes
   it when user scope changes, keeps it when the user edited it, and deletes it once the skill leaves user scope —
   otherwise a global ON is active everywhere except the harness in front of you.
7. A harness with **no file carrier** is not a projection target. Capy takes MCP servers only from its app,
   so the manager exports paste-ready Claude Code `mcpServers` JSON (`harness mcp export capy`) instead of
   fabricating `.capy/mcp.json`; Drive skills and `.capy/setup.json` stay app-managed and outside git.
   Capy's instructions (`AGENTS.md`, nested `AGENTS.md`, `.capy/rules/`, `.cursor/rules/`) load natively.

Consumers that need reviewers on a harness with no registry do not wait for the manager: `swe-workflow`
ships `manual.md` (prompt-only dispatch — agent body as system prompt, brief appended) and `inline.md`
(no child tasks, verdicts labelled `self-audit (no independent judge)`).

"No registry" is not "no subagents": pi has no `.pi/agents` directory, but the host both exposes
app-owned child tasks (`orchestrator_capabilities.features.appOwnedSubagents`, per-provider
`canRunChildTask`) and may expose a native `subagent` tool. Do not report a capability gap where the
gap is only a registration gap.

Detailed pi trust semantics: [`docs/solutions/pi-like-harness-projection.md`](solutions/pi-like-harness-projection.md).

Primitive taxonomy and industry naming (skill / subagent / hook / MCP / plugin / Code Mode, plus the protocol
family MCP–ACP–A2A–AG-UI): [`docs/references/harness-primitives.md`](references/harness-primitives.md).

---

## 4. Multi-Layer Workflow Integration

1. **Spec Layer (GitHub Spec Kit):**
   - For features, run `/speckit-specify` and `/speckit-plan` to create spec and design artifacts under `.specify/` and `specs/`.
   - Requires human review before implementation.
2. **Execution Layer (Superpowers SDD & TDD):**
   - The coordinator breaks the spec into small tasks.
   - For each task, dispatches an isolated `sdd-worker` in a fresh context window.
   - Runs TDD: write failing test (RED) $\rightarrow$ minimal code (GREEN) $\rightarrow$ refactor.
   - Dispatches `sdd-reviewer` to audit diff and test evidence before marking complete.
3. **Isolation Layer (Git Worktrees):**
   - Work happens inside `.worktrees/<branch-name>`.
   - `.worktrees/` is git-ignored to prevent recursive commits.
4. **Memory Layer (Compound Engineering Pattern):**
   - After completing a task, summarize root cause and fix in `docs/solutions/<topic>.md`.
   - Future sessions check `docs/solutions/` before planning.

---

## 5. Verification & Management

Run the management script at any time to verify symlinks and check for context pollution:

```bash
./.agent/scripts/manage.sh
```
