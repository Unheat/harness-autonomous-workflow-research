# Feature Specification: Capy Harness Support

**Feature Branch**: `017-capy-harness-support`
**Created**: 2026-12-22
**Status**: Implemented
**Input**: User request: "read their doc carefully and add those capy support" (after asking how the manager can support Capy at `https://docs.capy.ai/welcome`).

---

## Scope

Capy (web and desktop, cloud and paired-device threads) documents this customization model
(`docs.capy.ai`: welcome, skills, instructions, integrations/mcp, plugins, drive, environment, desktop):

| Resource | Capy location | Reading model |
|---|---|---|
| Repository skills | `.agents/skills/<name>/SKILL.md` (preferred) or `.claude/skills/<name>/SKILL.md`, repository root only | Native reader; needs both `name` and `description` frontmatter, or Capy skips the skill without an error; cloud threads read the branch, paired-device threads read disk |
| Global skills | Drive `skills/<name>/SKILL.md` (organization, project, personal, project + personal scopes) | App-managed Drive outside git; no local user skill root and no folder sync |
| MCP | Settings → MCP & plugins (organization/only-you; all projects/one project), or plugin `mcp.json` | No repository file is read, including `.mcp.json`, `.agents/mcp.json` and `.agents/mcp_config.json`; Advanced import accepts Claude Code `mcpServers` JSON or Codex TOML; Capy does not expand `$VAR`; STDIO runs on the thread's machine |
| Instructions | Global Drive `AGENTS.md` (Personal/Organization); repo root `AGENTS.md` (fallback `CLAUDE.md`), nested `AGENTS.md`, `.capy/rules/*.{md,mdc}`, `.cursor/rules/*.{md,mdc}`; Captain Drive `AGENTS.md` (Captain only) and `CREW.md` (every crew thread) | Native; not managed. Layers stack; see `docs/research/2026-12-24-capy-thread-captain-orchestration.md` |
| Setup | `.capy/setup.json` (read from the GitHub branch) | Capy's machine setup (scripts, startup, commands); not managed |
| Subagents, hooks, LSP | ignored; only plugin `extensions["ai.capy"]` TypeScript/JavaScript hooks and UI | Unsupported → write nothing |

This spec adds Capy to the manager without inventing a second truth:

1. **Repository skills are native.** Capy reads `.agents/skills` directly. `NATIVE_SKILL_DISCOVERY_HARNESSES`
   gains `.capy`, so a symlink `.capy/skills -> ../.agents/skills` is pruned and the manager never
   creates `.capy/skills`. Capy reads `.claude/skills` too; that symlink belongs to Claude Code and stays.
2. **Skill frontmatter covers Capy's silent-skip rule.** A repository skill without `name` is skipped by
   Capy. `inspectSkillLoadability` warns when `name` is missing (missing `description` stays a blocker),
   so `harness doctor` and `harness status` report it.
3. **MCP has no file carrier, so the manager exports instead of projecting.** `harness mcp export capy`
   prints paste-ready Claude Code `mcpServers` JSON for the Capy app's Advanced → Parse / Review servers
   form. It exports the workspace's effective active servers (user scope overrides workspace scope, as the
   manager resolves them), keeps stdio `command`/`args`/`env`/`cwd` and remote `type: "http"`/`url`/`headers`,
   strips hub-only keys, and skips declarations Capy would refuse or misread. Stdout is JSON only; notes,
   skipped declarations and warnings go to stderr.
4. **Global skills have no local carrier.** Drive is app-managed and outside git; the manager writes
   nothing. Documentation names Drive or a repository copy as the path.
5. **Diagnostics are impact-gated.** Only a workspace that carries `.capy/` reports that its active MCP
   servers do not load from `.mcp.json`; other repositories stay quiet.
6. **Coverage is recorded.** `docs/ARCHITECTURE.md` §3.2, `docs/references/harness-primitives.md` §9,
   the `harness-protocol` skill and the README list name Capy and its cells.

## User Stories

### User Story 1 - A Capy workspace loads the manager's repository skills (P1)

1. Given a workspace with skills in `.agents/skills`, when a Capy thread starts, then Capy finds those
   skills with no adapter file (managed skills carry `name` and `description`).
2. Given a stray `.capy/skills` symlink into the hub, when `harness heal` runs, then the link is pruned
   and a physical `.capy/skills` folder is left alone.
3. Given a repository skill whose frontmatter has no `name`, when `harness doctor` runs, then it warns
   that Capy skips repository skills without both fields.

### User Story 2 - Export active MCP servers for the Capy app (P2)

1. Given active workspace stdio and remote servers, when `harness mcp export capy` runs, then stdout is
   `{"mcpServers": ...}` in Claude Code shape with hub-only keys removed.
2. Given dormant servers, a global dormant row over an active local row, legacy SSE, an invalid URL, an
   invalid Capy key or an installer-owned entry, when exporting, then those servers are left out and the
   reason is printed to stderr.
3. Given an env or header value that looks like `$VAR` or `${VAR}`, when exporting, then a warning says
   Capy imports the text literally.
4. Given a `.capy/` workspace with active servers, when `harness doctor` or `harness status` runs, then it
   names the export command; a workspace without `.capy/` gets no warning.

## Out of Scope

- **Capy Drive writes**: Drive skills and drive `AGENTS.md` are app-managed and outside git; the manager
  never writes `~/.capy/drive` or calls the Capy API.
- **`.capy/setup.json` management**: Capy's machine setup is not a manager resource.
- **Capy hooks, UI plugins, subagents and LSP**: Capy ignores subagents and third-party `hooks.json`;
  plugin-only surfaces stay plugin-owned.
- **Automatic MCP sync**: the Capy app owns MCP storage, so export is explicit, never a background write.
- **Unverified**: whether Capy dedupes a skill name found in both `.agents/skills` and the `.claude/skills`
  symlink (docs name `.agents/skills` first in repository order). Check with `$` in a live Capy thread.
