# Solution: Freebuff reads `.agents` natively — skills, `.agents/mcp.json`, no Markdown agents

**Problem**: A skill was active in `.agents/skills` (a valid catalog symlink) yet a Freebuff session listed only a
few skills, and the workspace carried no Freebuff wiring at all. The manager's matrix did not name Freebuff, so an
agent following `harness-protocol` had no way to know whether `.freebuff/skills` or `.freebuff/mcp.json` should
exist — and a first pass at the matrix filled its MCP and subagent cells from a plausible guess.

**Verified facts** (Freebuff's own `docs/agents-and-tools.md` and `tips/mcp-servers`, plus a live machine check):

1. **Skills — native, physical folders only.** Freebuff's bundled SDK loads `.agents/skills` (`SKILL.md` per
   folder) alongside `.claude/skills`; `.freebuff/skills` is not in its resolver. The CLI's SDK loader follows symlinks (`fs.statSync`), but **Freebuff
   Desktop indexes only real directories**: a workspace whose only skills were catalog symlinks showed an empty
   `/skills` menu and listed none of them, while a workspace with physical `speckit-*` folders listed those and
   skipped its four symlinked entries. The manager therefore **installs activation as a real folder**, not a link
   (`.agent/src/services/skill-projection.ts`); the marker `.harness-projection.json` records the catalog origin so
   `skill remove` deletes the copy instead of stashing it as if it were a private skill, and `harness heal` migrates
   legacy links. A `.freebuff/skills` adapter is pointless — it is not a skills root — and `.freebuff/` is also
   Freebuff's own state directory (`project-id`).
2. **MCP — `.agents/mcp.json`, never root `.mcp.json`.** Search order is `{cwd}/.agents/mcp.json` →
   `{cwd}/../.agents/mcp.json` → `~/.agents/mcp.json`, later overriding earlier. Confirmed on this machine: the
   session's live servers were exactly the keys of `~/.agents/mcp.json` (`hindsight`, `search2ai`,
   `desktop-commander`), while enabled servers in root `.mcp.json` (`codebase-memory`, `gitmcp`) were absent.
   Root `.mcp.json` is the manager's hub, and `.agents/mcp.json` is the harness's projection — the two being the
   same bytes is a coincidence the manager maintains, not the harness reading the hub.
3. **Agents — executable, not Markdown.** `loadLocalAgents` dynamically imports `.ts`/`.tsx`/`.js`/`.mjs`/`.cjs`
   files under `{cwd}/.agents` and `{cwd}/../.agents` as `AgentDefinition` modules. A Markdown
   `.agents/agents/*.md` is never read, so it is an **unsupported** cell: write nothing rather than a link that
   looks configured but is invisible at runtime.
4. **Trust gate.** A repository `.agents` directory containing at least one executable agent file or an
   `mcp.json` needs consent: an interactive launch prompts `Load and run these? [y/N]`, a non-interactive run
   skips the directory unless `CODEBUFF_TRUST_AGENT_DIRS=1` or `--trust-agents` is set, and the store lives in
   `<configDir>/trusted-agent-dirs.json`. `~/.agents` never needs trust. Skills load from an untrusted directory;
   only agents and `mcp.json` are withheld. The manager must report this gap and never grant trust itself.

**Fix**:

- `.agent/src/workspace.ts` — `.freebuff` added to `NATIVE_SKILL_DISCOVERY_HARNESSES`, so
  `reconcileWorkspaceAdapters` prunes a `.freebuff/skills` hub link and keeps a physical folder.
- `docs/ARCHITECTURE.md` §3.2 + `docs/references/harness-primitives.md` §9 — Freebuff row with the cells above,
  plus invariants "verify a cell before writing it" and "the trust gate belongs to the harness".
- `tests/workspace.test.ts` — pins prune-link and keep-folder behaviour.

**Trust report** (`.agent/src/services/freebuff-harness-trust.ts`, called from `auditWorkspace`): `harness doctor`
now warns when a repository `.agents` declares `mcp.json` servers or executable agent modules that a
Freebuff/Codebuff **CLI** run would skip. It mirrors the harness exactly: store keyed by `realpathSync` of the
directory itself (no ancestor lookup), `FREEBUFF_CONFIG_DIR` when absolute else `~/.config/manicode` plus
`manicode-*` siblings, directories `{cwd}/.agents` and `{cwd}/../.agents` with `~/.agents` never gated, and
`CODEBUFF_TRUST_AGENT_DIRS=1|true|yes` as the one-run opt-in. It reads only — the store belongs to Freebuff's own
approval prompt, never to the manager.

Two calibrations that running it against this machine forced:

- **Impact gate, not an install gate.** `harness heal` always creates `.agents/mcp.json` (the ZCode/Codex adapter),
  so an unconditional warning fires on every healthy workspace and breaks the audit's "healed means clean"
  contract. The gap is reported only when that file declares at least one server (or agent modules exist).
- **Scope is the CLI.** Freebuff's SDK docs say a caller omitting `agentDirs`/`configDirs` keeps the default search,
  "so Desktop and external SDK consumers behave as before", and Desktop's config directory
  (`~/.config/freebuff-desktop`) contains no `trusted-agent-dirs.json`. The warning therefore says the CLI skips, and
  never claims Desktop enforces the gate — an earlier draft did, and a real `harness doctor` run disproved it.

The agent-file scan mirrors `listLocalAgentFiles` rather than approximating it: `.ts/.tsx/.js/.mjs/.cjs`, minus
`.d.ts` and `*.test.*`/`*.spec.*`, recursing but skipping dot-directories, `node_modules`, `scripts/` and
`skills*`. A first draft skipped only `skills`/`node_modules`/`.git` and flagged
`.agents/dormant/paperclip/scripts/*.mjs` — a helper script the loader never imports.

**One further hazard found while verifying (not yet enforced)**: the MCP search order is
`{cwd}/.agents` → `{cwd}/../.agents` → `~/.agents`, later **overriding** earlier, so a global `~/.agents/mcp.json`
beats a project server of the same name. The schema hazard below was later verified and fixed.

**Desktop skill-index finding (2026-12-02)**: the failure mode is *silent and workspace-shaped*. In `workflow`,
`harness-protocol` and the `speckit-*` folders (physical) appeared in the `/` menu; `judge-plan`, `judge-pr`,
`swe-workflow` and `playwright-cli` (catalog symlinks) did not. In `music`, the single skill (`avoid-ai-writing`)
was a symlink and the menu showed no skills at all. All five `SKILL.md` files had valid names, descriptions and
schema-accepted frontmatter, so parsing was never the cause. `harness doctor` now warns when a Freebuff workspace
still has catalog symlinks (gated on `.freebuff/` so other projects stay quiet), and `.agents/skills/<name>` is a
real folder with the catalog's bytes.

**Correction (2026-12-02, later)**: that A/B read the `/` menu, but Freebuff documents project skills as
`/skill:<name>` commands — `/` lists built-in commands only. The Desktop UI is served remotely, while its bundled
Bun orchestrator uses the same symlink-following SDK loader as the CLI, so the A/B was not evidence that Freebuff
skips symlinked skill folders. The real-folder projection is retained as the defensive shape for file-indexing
harnesses and because activation must not depend on a link, but the `/` menu never proved the requirement.

The Desktop bundle settles the alternative: its bundled SDK's `resolveSkillsDirs` is exactly `{cwd}/.claude/skills`
+ `{cwd}/.agents/skills` (home roots only when a host opts in), and it never reads `.freebuff/skills`. A
`.freebuff`-only copy would therefore be invisible to the agent even though the directory name suggests otherwise.
Because `.agents/skills` is the single hub that every adapter (`.claude/skills`, `.cursor/skills`, ...) points at,
a real folder there adds no second listing: each skill still appears once per harness. The trade-off is bytes, not
duplicates, so every projection records a content hash: `harness heal` refreshes an untouched copy when the
catalog changed, preserves a copy the user edited, and `harness doctor` reports stale copies. Enabling a skill
globally removes an untouched project projection for the same reason the old code removed an identical symlink —
otherwise a global+project pair injects the same skill twice.

**Global scope had no Freebuff carrier (2026-12-04, verified in the Desktop bundle)**. `harness status` reported 12
skills `[Global: active]` while the running Freebuff session listed only the workspace's own skills. The bundled
SDK is explicit: `resolveSkillsDirs` returns `{cwd}/.claude/skills` + `{cwd}/.agents/skills`, and the home roots are
appended only when a host passes `includeHomeSkills`, which defaults to `false` — the bundle's own comment says
"CLI and Desktop run alongside their repo and correctly leave this unset". A user-scope skill therefore had **no
carrier at all** in Freebuff, so "global ON" and "loads here" disagreed with nothing to report it.

Fix: `syncFreebuffGlobalSkills` (`.agent/src/services/skill-projection.ts`) installs a real project folder for every
user-scope skill in a workspace that carries `.freebuff/`, with the projection marker recording `origin: 'global'`.
`harness heal` runs it; `harness skill global on <name>` runs it for that workspace; the marker is what keeps the
contract honest in both directions — untouched copies are refreshed when user scope changes, user-edited copies are
kept and reported, and a copy is deleted once its skill leaves user scope (a leftover would be exactly the stale
"manager says OFF, harness loads it" divergence). Project declarations and dormant copies win over user scope. The
hash check now runs *before* source resolution, so a vanished source can never report an edited copy as an orphan
and delete the user's work.

**MCP: user scope only, as registered.** The same session's live servers were exactly the keys of
`~/.agents/mcp.json` (minus one whose binary failed), while both servers enabled in the workspace `.agents/mcp.json`
were absent. `loadMCPConfigSync` resolves `{cwd}/.agents`, `{cwd}/../.agents`, `~/.agents` with `process.cwd()`, and
Desktop's Connectors registry is the home file (`CONFIG_DISPLAY_PATH = "~/.agents/mcp.json"`), so a long-lived
orchestrator started outside the project cannot see its `.agents/mcp.json`. The manager already projects user scope
into that file (`syncAgentsHomeMcps`, hub-only keys stripped); the remaining gap is scope, not plumbing, so
`syncHarnessProjections` now names each workspace-only server the way it already did for DSH, with the command that
publishes it to user scope. Do not claim Desktop enforces the repo trust gate — nothing in the bundle reads
`trusted-agent-dirs.json`, and the doctor warning stays worded for the CLI.

**Strict schema: hub keys invalidate the whole file (2026-12-25, verified in Freebuff 0.2.39)**. The trust prompt
printed `mcp.json: invalid mcp.json` for this repository. The Freebuff binary's `mcp.json` schema is
`{ mcpServers: Record<string, je> }` where `je` is a union of two **strict** objects:
stdio `{ type?: "stdio", command, args?, env? }` and http/sse `{ type?: "http" | "sse", url, params?, headers? }`.
Both the runtime loader (`loadMCPConfigSync`) and the trust-prompt display use it, and `safeParse` fails on any
extra key — so the hub's `enabled`/`disabled`/`description` keys (and the manager's old `disabled: true` dormant
marker in `~/.agents/mcp.json`) made Freebuff reject the **entire file** and load zero servers. The earlier note
that dormant servers "are not dormant for Freebuff" understated it: nothing loaded at all.

Fix: `.agents/mcp.json` is now a generated projection in Freebuff's strict dialect
(`freebuff-mcp-dialect.ts` + `freebuff-mcp-projection.ts`), like `.pi/mcp.json` and `.agents/mcp_config.json`:
active servers only, no hub keys, dormant servers omitted (Freebuff has no disabled marker), `cwd` refused with an
issue rather than silently dropped. It is no longer a symlink into the hub or a lockstep copy: `ADAPTER_SYMLINKS`
drops it, `GENERATED_PROJECTION_FILES` keeps a physical file and prunes a symlink, `saveLocalMcps`/`heal`/`init`
regenerate it, and the shell auto-heal hook prunes a link instead of creating one. `syncAgentsHomeMcps` projects
user scope in the same dialect and removes a managed row when the hub marks it dormant; unmanaged rows stay
verbatim and rows Freebuff would reject are reported (`invalid`) by doctor and sync. `harness doctor` audits the
workspace projection (missing/stale/blocked) and the home file's invalid rows. The old `.mcp.json` ↔
`.agents/mcp.json` bi-directional sync is gone: `.mcp.json` is the single project-scope source of truth, and a
newer projection never overwrites it.

**General rule**: a native reader missing from `NATIVE_SKILL_DISCOVERY_HARNESSES` is worse than an undocumented
harness — the manager cannot prune the duplicate it creates, and every turn pays for it in context. And for a
harness whose config dialect differs (Freebuff: `.agents/mcp.json`), the projection contract is "same declaration,
harness-native carrier", never "symlink the hub and hope". The same rule applies to a harness whose **file index**
rejects links: the carrier must be the shape it reads, even when another harness would have followed a link. A
strict schema raises the stakes: one stray key does not degrade a single server, it invalidates the whole file.
