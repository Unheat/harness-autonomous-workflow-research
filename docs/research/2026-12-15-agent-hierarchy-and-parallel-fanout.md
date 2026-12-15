# Agent Hierarchy and Parallel Fan-Out: Claude Duet, MausBot, Antigravity

**Research date:** 2026-12-15
**Question:** Do Claude Duet, MausBot and Google Antigravity have a bot → smaller bot → subagent
hierarchy? How many subagent levels do they use, and where do they spawn work in parallel? How does
that compare with our planned L0 → L1 → L2 design?
**Status:** partial — official docs verify structure and limits; Antigravity does not publish exact
concurrency numbers for `/teamwork`.

---

## 0. TL;DR

- **Claude Duet** is one assistant with channels and a task list. It has no named bot roster and no
  user-built bot hierarchy. It can start and message Claude Code sessions and projects.
- **MausBot** gives one bot = one agent (own model, folder, skills, memory), grouped in channels.
  It is a local transport/control plane for existing CLIs, not an orchestrator. It has no delegation
  tree.
- **Grok Bot** is the product with persistent named bots (manager + specialists + ops in group
  threads). This is the closest to "CEO bot → smaller bot".
- **Antigravity** has no bots. It uses **subagents** started by the `invoke_subagent` tool. A
  subagent can call `invoke_subagent` again. Nesting depth is capped at 10 in the app; in the SDK
  nesting is off by default (`max_subagent_depth=None` = one level) and must be enabled.
- **Depth is 3 for both our design and Antigravity `/teamwork`.** `/swarm` is depth 1. `/boost` is
  depth 3.
- **Parallel fan-out in `/teamwork`** happens at the **Project Orchestrator → Workers** level: one
  Orchestrator spawns several Workers at once for independent work tracks in one milestone, with
  exclusive file ownership. Milestones run in dependency order. **In `/swarm`**, the coordinator
  spawns all named workers and the verifier at once on a shared board.
- **Implication for us:** our L0 → L1 → L2 shape matches `/teamwork` depth and is well below the
  10-level cap. Our parallel point is one level higher: L0 starts several L1 swe-workflows at once.

---

## 1. Claude Duet (Anthropic)

Sources: Claude Duet product page, "Introducing Claude Duet" (2026-10-21), "Work has a new rhythm
with Claude Duet" (2026-12-10), Claude Help Center "Get started with Claude Duet",
AgentConnect analysis (2026-11-23).

**Verified from Anthropic sources:**

- One proactive assistant in one ongoing main thread, plus topic **channels** that share the same
  memory. No named bots or bot roster.
- Runs on one cloud computer with its own browser. A goal is broken into tasks; the **Tasks** tab
  shows active, saved and past tasks and lets the user steer them.
- Runs on Claude Opus 5.5 by default; the user cannot choose the model.
- Can start a project or Claude Code session from the app and message those sessions without a
  permission card each time; Auto mode checks each request.
- Included in Pro, Max, Ultra and Team plans; out of research preview on 2026-12-10.

**Not public / inference:**

- Internal architecture is not public. The UI (one coordinator conversation + task threads)
  behaves like a coordinator plus background task workers, but Anthropic does not describe a
  bot-to-bot tree.
- Third-party analysis (AgentConnect) infers a coordinator + worker-thread model from the UI. Treat
  it as inference, not a vendor guarantee.

**Hierarchy:** flat. User ↔ one assistant ↔ tasks; optional delegation to Claude Code sessions.

---

## 2. MausBot / OpenMausBot

Source: our prior research, `2026-11-23-outer-layer-vs-mausbot-grokbot-antigravity.md` §2.1.

- Channels = per-project context (transcript + instructions + working folder + bot roster).
- One bot = one agent with its own model, folder, skills and memory.
- Local-first harness server that drives existing `claude` / `codex` / `grok` CLIs, with a
  permission broker, routines and a bounded MCP control plane.
- Explicitly **not** an orchestrator engine: no dependency graph, no milestone decomposition, no
  worktree DAG, no subagent delegation chain.

**Hierarchy:** multiple peer bots grouped by channel. No CEO → worker → subagent tree.

---

## 3. Google Antigravity

Sources: Antigravity docs for subagents, `/swarm`, `/teamwork`, `/boost`; Antigravity SDK
subagents docs; accessed 2026-12-15.

### 3.1 Subagents and nesting

- The parent agent calls `invoke_subagent` to start a background session with its own clean context,
  role, tool set and model tier.
- Workspace modes: `inherit`, `branch` (isolated Git worktree), `share`.
- Agents communicate by agent conversation IDs: parent, child or peer. A message wakes an idle
  agent with its prior context.
- **Nesting depth limit: 10 levels** below the primary agent (app docs).
- **SDK default:** `CapabilitiesConfig.max_subagent_depth` is `None`, which allows one level only
  (root can spawn subagents; subagents cannot spawn children). Multi-tier trees require:
  1. `max_subagent_depth=N` on the root,
  2. `BuiltinTools.INVOKE_SUBAGENT` enabled on each intermediate subagent,
  3. top-level registration of every subagent at every tier.

### 3.2 `/teamwork` tree (depth 3)

```text
User / main conversation                              depth 0
│  Phase 1: scoping interview → prompt artifact → user approves
│
└─ Sentinel (coordinator)                              depth 1
   ├─ Success Auditor (final end-to-end check)        depth 2
   └─ Project Orchestrator (milestones)               depth 2
      ├─ Explorer (read-only)                         depth 3
      ├─ Worker (edits files, owns exclusive files)   depth 3
      └─ Critic / Challenger / Auditor (gates)        depth 3
```

- Orchestrator breaks the approved brief into milestones, coordinates parallel work tracks,
  delegates every unit of work, and hands off to a fresh successor between milestones.
- Coordination uses shared workspace artifacts: request, project plan, progress.
- **Open:** docs do not state whether Sentinel is a spawned subagent or the main session taking a
  new role. The depth count above follows the documented spawn chain and a third-party account
  that the approved prompt is delegated via `invoke_subagent`.

### 3.3 `/teamwork` parallel fan-out (3 independent tasks)

```text
Orchestrator (depth 2)
  plan Milestone 1 = task A, task B, task C (no file overlap)
  ══ parallel spawn here ══
  ├─▶ Worker A (owns file A)   depth 3
  ├─▶ Worker B (owns file B)   depth 3
  └─▶ Worker C (owns file C)   depth 3
      all report done
  gates verify candidate (Critic / Challenger / Auditor)
  milestone approved → merge → next milestone with fresh successor Orchestrator
Sentinel spawns Success Auditor (depth 2) before final handoff
```

- Workers run in parallel only when their tracks do not collide. The Orchestrator assigns
  exclusive files ("multiple workers never edit the same file at the same time") and each
  subagent has its own scratch directory.
- Tasks with dependencies run in different milestones or sequential tracks.
- Docs do not publish an exact concurrency number for `/teamwork`, and do not say whether the
  gate agents run concurrently.

### 3.4 `/swarm` (depth 1, flat parallel)

```text
User / main conversation = coordinator               depth 0
  ══ all spawned at once ══
  ├─▶ @worker-1  depth 1
  ├─▶ @worker-2  depth 1
  ├─▶ @worker-3  depth 1
  └─▶ @verifier  depth 1 (wakes when workers report)
      shared append-only board with @mentions; idle workers sleep at zero token
```

- Workers get a public brief (owns / must not touch / done) posted on the board.
- One verifier per 2–4 workers by default.
- Optional per-worker working copies for overlapping edits.
- Docs example: three API handlers, one worker per handler, one verifier running tests on all
  three diffs.

### 3.5 `/boost` (depth 3)

`Orchestrator` → `DeepCoder` or `DeepInvestigator` coordinator → initial and improvement workers.
Iterative pipeline: implement, challenge, fix, re-verify.

### 3.6 Mode comparison

| Mode | Levels below main | Shape | Workspace |
|---|---|---|---|
| `/swarm` | 1 | coordinator → workers + verifier (shared board) | current workspace or per-worker copies |
| `/boost` | 3 | orchestrator → coordinator → workers | isolated subagent contexts |
| `/teamwork` | 3 | Sentinel → Orchestrator → workers + gates | dedicated project dir, exclusive files |

---

## 4. Depth comparison with our design

```text
Antigravity /teamwork:  main → Sentinel → Orchestrator → [Worker A, B, C]     parallel at depth 3
Our L0/L1/L2:           main → L0 Orchestrator → [L1 A, L1 B, L1 C]           parallel at depth 2
                                        each L1 → L2 helper (leaf)             depth 3
```

- Counting from the root main session: L0 = depth 1, L1 = depth 2, L2 = depth 3.
- Our spec (`specs/008`, `docs/references/universal-adaptive-workflow-architecture.md`) says L2
  helpers are read-only leaves and cannot delegate. That keeps the tree at depth 3.
- Antigravity's app cap is 10 levels; the SDK needs explicit `max_subagent_depth` to reach 3.
- If we ever let L1 helpers delegate again, that would be depth 4 and still under the cap — but it
  breaks the "helpers are leaves" rule. Do not widen depth without a spec change.

---

## 5. Open questions

1. Exact concurrency cap for `/teamwork` work tracks (not published).
2. Whether Antigravity gates (`Critic`, `Challenger`, `Auditor`) run in parallel or in sequence.
3. Whether `Sentinel` is a spawned subagent or the main conversation role.
4. Claude Duet internal task scheduling and subagent use (not public).

---

## 6. Sources (accessed 2026-12-15)

Primary:
- Claude Duet product page: https://claude.com/product/claude-duet
- Introducing Claude Duet (2026-10-21): https://claude.com/resources/articles/claude-duet
- Work has a new rhythm with Claude Duet (2026-12-10): https://claude.com/resources/articles/claude-duet-waitlist-lifted
- Get started with Claude Duet (Help Center): https://support.claude.com/en/articles/17631495-get-started-with-claude-duet
- Antigravity custom subagents: https://antigravity.google/docs/subagents
- Antigravity Swarm (`/swarm`): https://antigravity.google/docs/swarm
- Antigravity Teamwork (`/teamwork`): https://antigravity.google/docs/teamwork
- Antigravity SDK subagents: https://antigravity.google/docs/sdk/subagents

Secondary / inference:
- AgentConnect, "How always-on agents split routing, execution, and permissions" (2026-11-23): https://www.agentconnect.md/blog/always-on-agents-router-worker/

Repo ground truth:
- `docs/research/2026-11-23-outer-layer-vs-mausbot-grokbot-antigravity.md`
- `specs/008-declarative-swe-workflow/spec.md`
- `docs/references/universal-adaptive-workflow-architecture.md`
