# Capy thread, Captain and subagent mapping for the outer loop

**Research date**: 2026-12-24
**Question**: How does Capy's native agent hierarchy (Captain, crew thread, subagent) map to the
outer-loop binding, helper mode and setup steps?
**Status**: partial (official docs read 2026-12-24; the Capy binding, setup guide and dry-run CLI are
tested; no live Capy Captain/crew run was driven from this repo)
**TL;DR**: Capy already has the outer-loop shape. One **Captain per project** is the chief. Each
lane is a **fresh crew thread** with its own context, machine, subagents and PRs. Inner helpers are
**subagents** inside that thread; subagents nest three levels deep by default (Settings -> Threads,
range 1-8), which is more than the depth-3 rule needs. The binding is therefore `transport: account`
with `orchestrator.where: account`, `worker.start: thread`, `worker.brief: message`,
`worker.collect: report-file` and `helpers.mode: subagent`.

## Evidence (Capy docs, accessed 2026-12-24)

### Subagents

- "A subagent is a full child agent your thread's agent spawns to work in parallel: its own
  conversation, its own tools, and usually its own machine. A subagent can run commands, open PRs,
  and spawn subagents of its own. Subagents nest up to three levels deep by default. To change the
  limit, set **Nested subagent depth** in **Settings -> Threads** to a value from 1 to 8."
- A subagent "starts from its prompt alone. It hasn't seen your thread's history, your earlier
  corrections, or the files the parent explored." It reports its final summary to the parent; the
  parent can answer blocked questions.
- Placement: **Shared** (parent machine, read-only work such as exploring, auditing, summarizing) or
  **Fresh** (own machine with a clean checkout, for writers). Parallel subagents must touch disjoint
  files; stacked subagents build on the previous PR branch.
- Subagents stay inside one thread. Sibling threads are root-level workspaces with their own agent,
  machines, subagents and PRs; the agent can message them when asked.

### Captains (the CEO/bot role)

- "A Captain is a long-lived agent that runs other threads for you." "The threads a Captain runs are
  its crew. Each crew thread is a full thread with its own subagents. The Captain hears from a crew
  thread each time the thread finishes a turn or needs something."
- "You set a Captain's project when you create it. The Captain takes crew threads from that project
  only. Each crew thread gets the project's repositories as they are when the thread starts."
- Captain Drive is app-managed and outside git: `AGENTS.md` (Captain's own rules; crew threads do
  not read it), `CREW.md` (rules every crew thread reads on every turn), `NOTES.md`, `skills/`,
  `reports/`, `renders/`, `handoffs/`.
- The Captain tracks work as issues and assigns each to a crew thread. Crew threads report to the
  Captain; a Captain can start threads, read their reports, and ask the user only for decisions.
- A Captain's project is the context boundary ("each bot is each project"): crew threads live in the
  Captain's project and get that project's repositories.

### Threads, skills and projects

- Threads are durable conversations in the cloud, wake on messages, CI, reviews, subagents, timers
  and watches. A thread has machines, subagents and PRs.
- Repository skills load natively from `.agents/skills/<name>/SKILL.md` (preferred) or
  `.claude/skills/...` at repo root, and need both `name` and `description` frontmatter or Capy
  skips them silently. "Capy reads repository skills from the branch the thread starts from.
  Threads you start after you push a new skill to that branch see it, and running threads don't."
  Capy never reads `.capy/skills`.
- MCP has no repository file carrier; servers live in Settings -> MCP & plugins or a plugin
  `mcp.json`. Projects own repositories, base branches, setup, env vars, snapshots and automations.
- Public API: `https://api.capy.ai/api/v1` with a bearer `CAPY_API_KEY`; `POST /threads` takes
  `requestId` (idempotency), `projectId`, `message`; poll `GET /threads/{threadId}` (`working`,
  `waiting`, `idle`, `failed`); read messages; subagents are read-only via `/subagents`; Captains
  list/create and crew read are exposed. In-app writes need the Capy app; Drive stays app-managed.

## Instruction layers (who reads which file)

Capy stacks instructions; none replaces another. Sources: docs.capy.ai/instructions, /captains,
/skills (read 2026-12-24).

| File | Where it lives | Who reads it | When |
|---|---|---|---|
| Global `AGENTS.md` | Capy Drive: Personal `AGENTS.md` (your threads in all projects) and Organization `AGENTS.md` (team-wide) | Every thread in the org | Always |
| Repo root `AGENTS.md` | Repository root (fallback `CLAUDE.md`) | Every thread working in the repo (Captain, crew, normal threads) | Thread start |
| Nested `AGENTS.md` | Any subdirectory | Threads that touch that subtree | Lazily, first file touch |
| Glob rules | `.capy/rules/*.{md,mdc}`, `.cursor/rules/*.{md,mdc}` | Threads touching matching files | At start if `alwaysApply: true`, else first match |
| Captain Drive `AGENTS.md` | Capy app -> Captain -> Instructions | The Captain only (chief) | Every Captain turn |
| Captain Drive `CREW.md` | Capy app -> Captain -> Instructions | Every crew thread (worker) | Every turn |
| `.agents/skills/orchestrate/SKILL.md` | Repo `.agents/skills/` | The Captain (chief prompt) | When the Captain follows its rule |
| `.agents/skills/orchestrate/worker.md` | Repo `.agents/skills/` | Crew threads (via the dispatch message) | When the crew thread starts its lane |

Consequences for the outer loop:

- A normal thread reads: global Drive `AGENTS.md` + repo root `AGENTS.md` (+ nested/glob rules).
- The Captain reads: global Drive `AGENTS.md` + Captain Drive `AGENTS.md` + repo root `AGENTS.md`
  (+ nested/glob rules). It does not read `CREW.md`.
- A crew thread reads: global Drive `AGENTS.md` + Captain Drive `CREW.md` + repo root `AGENTS.md`
  (+ nested/glob rules) + the dispatch message (worker prompt path, brief, pinned profile, helper
  mode, report path). It does not read Captain Drive `AGENTS.md`.
- Put the chief rule in Captain Drive `AGENTS.md` and the worker rule in Captain Drive `CREW.md`;
  keep the global Drive `AGENTS.md` for cross-project preferences and the repo `AGENTS.md` for
  repository conventions plus the installer's one pointer line. Do not duplicate the role rules
  across layers.

## Outer-loop mapping

| Outer-loop role | Capy object | Binding field |
|---|---|---|
| Chief / orchestrator | one Captain for the project (or the thread that runs the loop) | `orchestrator: { where: account, handle: captain }` |
| Lane worker | fresh crew thread started by the Captain | `worker.start: thread`, `brief: message`, `collect: report-file` |
| Worker context | crew thread's own conversation, machine and worktree | native; no shared context with the Captain |
| Inner helpers (`judge-plan`, `judge-pr`) | subagents inside the crew thread | `helpers: { mode: subagent }` |
| Depth | Captain -> crew thread -> subagent (3 levels; default subagent nesting 3) | fits the depth-3 rule |
| Merge authority | crew thread opens a PR; Captain/human owns merge | chief prompt never merges |

The existing session/tmux runner does not drive Capy. For now the Captain runs `SKILL.md` natively
with binding `capy`; the setup guide prepares the repo skills and gives the user the Captain Drive
rules to paste. `orchestrate run --harness capy --dry-run` exercises the plan flow with the fake
adapter; a real local run stops with a clear message. A future adapter can use the public API to
create crew threads, poll them and read messages with the same brief/report contracts.

## Setup implications (implemented in `orchestrate/SETUP.md`)

- Commit and push `.agents/skills/orchestrate/`, `swe-workflow`, `judge-plan` and `judge-pr` before
  starting a crew thread, because a thread reads skills from its start branch.
- Give the user `AGENTS.md` / `CREW.md` text for Captain settings; do not write Drive from a script.
- MCP stays app-managed; use `harness mcp export capy` when servers are needed.
- Keep one Captain per project; it is the context boundary.

## Open questions

- Live Capy run: does the Captain see the repository `.agents/skills/orchestrate/SKILL.md` directly,
  or only via the user-pasted Captain rules? Not tested from this repo.
- Do Capy crew threads honor the `owns`/`mustNotTouch` lease and `.workflow/runs/<runId>` artifacts
  on their own machines without a shared local run directory? Needs a live pilot.
- API adapter shape and cost: creating threads with `CAPY_API_KEY` is documented, but idempotency,
  org scopes and credit spend on a real project are untested here.

## Sources (accessed 2026-12-24)

- Capy Docs - Subagents: https://docs.capy.ai/subagents
- Capy Docs - Captains: https://docs.capy.ai/captains
- Capy Docs - Threads: https://docs.capy.ai/threads
- Capy Docs - Background work: https://docs.capy.ai/async-work
- Capy Docs - Skills: https://docs.capy.ai/skills
- Capy Docs - Projects: https://docs.capy.ai/projects
- Capy Docs - API overview: https://docs.capy.ai/api-reference/overview
- Capy Docs - API quickstart: https://docs.capy.ai/api-reference/quickstart
