# Outer Layer vs. MausBot / Grok Bot / Google Antigravity

**Research date:** 2026-11-23
**Question:** Do MausBot (mausbot.com), Grok Bot, or the new Antigravity orchestration stack solve our
"outer layer"? If not, what is missing, and what do they actually do better than our current plan?

**Scope note:** "grokbot" is read as **Grok Bot** (xAI's closed product, `x.ai/bot`). "MausBot" is the
brand of **OpenMausBot** (`github.com/milind-soni/OpenMausBot`), the open-source local-first clone.
"Antigravity orchestration" is read as **Google Antigravity 2.0 + `/swarm` + `/teamwork` + Agent Manager +
CLI/SDK**, not the original 2025 IDE preview alone.

---

## 0. TL;DR verdict

| Product | Solves the outer layer? | What it actually is |
|---|---|---|
| **MausBot / OpenMausBot** | **No.** Solves the *front-of-house / transport* layer. | Local-first chat control plane + harness server that drives existing `claude` / `codex` / `grok` CLIs, with a permission broker, routines and a bounded MCP control plane. |
| **Grok Bot (xAI)** | **No.** Solves the *fleet-ops / manager* layer. | Closed SaaS "team of AI bots" with persistent cloud computers, routines, bot-to-bot threads, and the ability to spawn/monitor/interrupt Cursor cloud agents. |
| **Google Antigravity** | **Closest, but still not ours.** Solves the *execution choreography* layer (~70–80 % of the shape). | Agent-first app/CLI with projects, native worktrees, subagents, `/swarm` (coordinator + workers + verifier on a shared board) and `/teamwork` (Sentinel + Project Orchestrator + Critic/Challenger/Auditor/Success Auditor). |

**The important part:** none of them is a *governance + correctness* outer layer. All three decide "done"
with a model and a prompt. None owns a repository-level acceptance contract, a hash-pinned evidence
ledger, a calibrated judge, or merge-order reasoning into **your** `main`. That is exactly the part our
specs 001 / 008 / 014 define and that remains unbuilt.

**Strategic consequence:** Antigravity has independently converged on our primitives (worktrees, briefs,
verifiers, milestone gates). The choreography is no longer the differentiator. Our moat moves to:
1. **acceptance as code** (F2P anchored to the reported symptom, held-out cases, non-mutation witness),
2. **a backtest eval** that grades the orchestrator/judge, not just the generated code,
3. **cross-harness resource ownership** (manager = ground truth), which all three lack.

---

## 1. What our "outer layer" actually means (repo ground truth)

From `docs/references/universal-adaptive-workflow-architecture.md`, `specs/001-universal-workflow-engine/`,
and `specs/014-enforcement-and-core-invariants/spec.md`:

```
L0 Executive Orchestrator (CEO/PM)
  goal intake → gap discovery (docs/gaps.md) → milestone decomposition
  → topological sort → lane allocation / concurrency semaphore
  → worktree dispatch → collect verified branches → merge order
  → integration pass on main
  NEVER edits source; dispatches L1.

L1 Milestone Worker (one worktree, fresh context, .brief.md)
  Plan → judge-plan → Repro (RED) → judge-repro → Build → judge-pr
  → clean commit back to L0. Max 1 level of L2 helpers.

L2 Leaf Helper
  explore-code / research / visual check / test runner. Cannot delegate.

Hard constraints already decided:
  - max_parallel_l1 = 2, max_parallel_l2_per_l1 = 1 (concurrency semaphore)
  - topological dependency graph + merge-order reasoning (Storytold pattern)
  - immutable constitution + judge rubrics (anti self-editing degeneration)
  - strict task-brief handoff to prevent context leakage
  - human owns approval; manager never grants harness trust
  - core invariants (014): failing test for the right reason; verifier ≠ author
    (fresh context, different model, held-out cases); declared scope + stop condition;
    evidence (command + exit code) + human at the irreversible step
  - non-mutation witness: fingerprint the tree around reviewer dispatch
```

`specs/014` explicitly lists **worktree isolation, parallel fan-out, `run_workflow`/swarm dispatch** as
*"outer layer, separate spec"* — i.e. it is **planned, not built**. The only shipped code is the pure
domain library in `packages/adaptive-workflow/` (delegation depth, evidence integrity, acceptance policy,
version pinning), with no runtime, scheduler or adapters.

---

## 2. Product-by-product

### 2.1 MausBot / OpenMausBot — "local-first front-of-house", not an orchestrator engine

**Architecture (verified):**
- Two processes: a React chat app and a harness server on `127.0.0.1:8799` that owns every agent process.
- Driver registry normalizes heterogeneous CLIs into one event stream: Claude over stream-JSON, Codex
  over JSON-RPC, Grok over ACP; other CLIs via `customAcp` over stdio. One SSE stream to the app, NDJSON
  per thread on disk (`~/.openmausbot`).
- Permission broker: risky actions (`bash_exec`, file writes) generate an `approval_id`, persist the
  pending action, and wait for a human decision. Approval is **not** exposed through the MCP control plane.
- Bounded stdio MCP control plane for external clients: inspect bots/channels, read/search transcripts,
  create/configure bots, send work, wait, switch models, interrupt. Deliberately **no** approval grants,
  deletion, credentials, arbitrary settings, or computer lifecycle.
- Routines: schedule / webhook / app-event triggers, queue-on-overlap semantics (skip a tick if the
  previous run is still active). Headless CLI contract (`openmausbot run ... --json`, exit codes).
- Channels = per-project context (transcript + instructions + working folder + bot roster). One bot =
  one agent with its own model, folder, skills, memory. Cloud computers via `boat.dev`; computer use via CUA.

**What it solves:**
- Running many heterogeneous agent CLIs on one machine behind one UI/approval surface.
- Per-lane context separation (channels) without cloning agents.
- A safe remote-control API for a coordinator (bounded MCP).

**What it does not solve (relative to our outer layer):**
- **No engineering choreography**: no dependency graph, no milestone decomposition, no F2P gates, no
  merge-order reasoning, no worktree DAG. It explicitly is *not* an orchestrator engine.
- **No acceptance contract or evidence ledger**: "done" is a chat reply, not a hash-pinned verdict.
- **No cross-harness resource catalog**: it drives CLIs, but does not own skills/MCP/subagent declarations
  across harnesses.
- **No judge independence guarantees**: nothing prevents a bot from editing its own instructions or skills.
- **No calibrated eval**: no measurement of false accept / false reject.

**What to borrow:** the driver/event contract, the durable approval broker, the bounded control-plane API,
the trigger overlap policy, and "team as Markdown + YAML" as a packaging format for our roster.

---

### 2.2 Grok Bot (xAI) — "manager of a fleet of cloud agents"

**What it is (verified from xAI's own engineering guide):**
- Bots are AI teammates with persistent cloud computers; each bot has its own working folder, skills and
  memory. Bots can create **Cursor cloud agents**, read transcripts, review proof attached to PRs, queue
  messages or interrupt a run.
- Bots coordinate in group threads: they pass work, assign ownership, and pull the human in for judgment.
- A shared task database (Notion in the guide) is the external state: every 30 minutes bots check PRs for
  review comments, failing CI, merge conflicts, then follow up with the cloud agent.
- Routines/triggers: scheduled audits, P0 process that polls every 5 minutes and steers a stalled agent.
- Merge policy in the guide: auto-merge only when review confidence is high and blast radius is low;
  otherwise a human reviews code + proof.
- Reported scale: one human managing 200+ cloud agents; 2,000+ PRs/month by one engineer.

**What it solves:**
- The **fleet manager / ops** layer: long-running agents, routines, notifications, human hand-off,
  multi-bot coordination, model choice per bot.
- A very good UX model for "my bots report back and wait for approval".

**What it does not solve:**
- **Closed and cloud-first**: not a local, portable control plane; no repository-owned policy; no way to
  audit or replace the judge.
- **No deterministic planning**: the bot decides decomposition and merge safety; "blast radius" is a
  model judgment, not a computed dependency graph.
- **No F2P / evidence standard**: proof is whatever the cloud agent attaches; no anchored RED test, no
  held-out cases, no non-mutation witness.
- **No cross-harness ownership**: it is one vendor's surface, not a manager for ZCode/Claude/Codex/etc.
- **Quota coupling**: parallel agents burn the same subscription allowance; the guide itself warns.

**What to borrow:** trigger/routine semantics, the "manager bot + specialist bots + ops bot" org pattern,
nightly audit as backlog generation, P0 steering, and the discipline of "proof attached to the PR".
Do **not** borrow auto-merge by model confidence.

---

### 2.3 Google Antigravity — the closest thing to our outer layer, shipped

This is the one that matters. As of 2026-11-23 it has four distinct orchestration modes plus an agent
management substrate.

#### Substrate
- **Projects** group settings, resources and permissions for all agents; multiple local folders allowed.
- **Native Git worktrees**: "New Worktree" provisions a worktree before the conversation starts; the main
  agent can autonomously create worktrees for subagents that need isolation and clean them up.
- **Subagents**: `invoke_subagent` with `inherit` / `branch` (isolated worktree) / `share` workspace;
  clean context; async background execution; parent can message/interrupt; idle agents re-awaken on message.
- **Custom subagents**: Markdown + YAML frontmatter in `.agents/agents/<name>.md` or
  `.agents/agents/<name>/agent.md`; fields `name`, `description`, `tools`, `mainAgent`, `subagent`,
  `model` (`inherit|flash|pro`), `commandExecutionPolicy`, `mcpServers`, `skills`.
- **Hooks**: `.agents/hooks.json` (workspace) or `~/.gemini/config/hooks.json` (global), events
  `PreInvocation`, `PostInvocation`, `Stop`, `PreToolUse`, `PostToolUse`; synchronous shell commands.
- **Scheduled tasks**: cron for prompts, background runs, results as conversations.
- **Headless CLI + SDK**: `agy -p ... --output-format json|stream-json`, `--json-schema`, `--print-timeout`;
  Python SDK with the same runtime. This makes external orchestration possible.
- **MCP**: `.agents/mcp_config.json` (workspace) / `~/.gemini/config/mcp_config.json` (global), `mcpServers`
  root, `serverUrl` for remote, `enabledTools`/`disabledTools`, lazy tool loading by default.
- **Skills**: `.agents/skills/<skill>/SKILL.md` — the exact layout this repo already uses.

#### `/swarm` (broad work that splits cleanly)
- Current conversation becomes the **coordinator**; it names workers per file/package (`@parser`,
  `@api-tests`, numbered `@fix-1..4`), adds a `@verifier` per 2–4 workers, and a `@monitor`.
- Each worker gets a **public brief**: what it owns, what it must not touch, what "done" looks like.
- Workers coordinate on a **shared append-only board** with `@mentions`; no private side conversations.
- Idle members **sleep at zero token cost** and wake on mention.
- Optional **per-worker working copies** for overlapping edits; removing a worker deletes its copy after
  landing changes.
- Model pinning per member (e.g. verifier on a different model than workers).
- Live Board / Roster / Graph replay in app and CLI (`/swarm board`).

#### `/teamwork` (multi-milestone, long-horizon)
- **Phase 1 scoping interview**: scope, requirements, independent verification per requirement, acceptance
  criteria, project directory (`~/teamwork_projects/{PROJECT}`). Produces a reviewable **prompt artifact**;
  one human approval starts execution.
- **Phase 2 autonomous execution**:
  - `Sentinel` records the request, routes tasks, reports progress, spawns Success Auditor.
  - `Project Orchestrator` breaks the brief into milestones, coordinates parallel tracks, delegates every
    unit of work, and **hands off to a fresh successor between milestones** to prevent context degradation.
  - `Explorers` are read-only; `Workers` own non-overlapping tracks.
  - Gates: `Critic` (independent review), `Challenger` (adversarial tests/edge cases), `Auditor`
    (validates evidence against real command output, no mocked/skipped tests), `Success Auditor`
    (end-to-end pass before handoff).
  - **Integrity modes**: `development` / `demo` / `benchmark`, chosen in the interview; `benchmark`
    forbids copying OSS core logic, delegating core work, or reading tests to reverse-engineer expected
    behavior, and enforces from-scratch implementation.
  - **Exclusive file ownership** assigned by the Orchestrator; no two workers edit the same file.
  - Per-agent scratch dirs; structured state artifacts (request / project plan / progress).

#### What Antigravity solves
- The **execution choreography**: decomposition, parallel lanes, isolated worktrees, briefs, verifiers,
  milestone gates, adversarial review, evidence audit, context handoff, idle-zero-token coordination,
  human approval at scoping and at tool calls.
- It also solves **cross-model verification** (pin verifier to another model) and **observability**
  (board/roster/graph replay), which our plan does not specify.
- It is the first mainstream harness that **natively reads `.agents/skills/` and `AGENTS.md`**, i.e. it is
  almost a native reader of this repo's hub.

#### What Antigravity still does not solve (for us)
1. **Policy is prompt/model-owned, not repo-owned.** The scoping artifact, plan, milestone boundaries and
   integrity mode live in the model's context and in a `~/teamwork_projects` directory, not in a
   content-hashed contract in our repo. A model can widen scope or reinterpret "done".
2. **No deterministic merge-order reasoning into our `main`.** It has dependency flow and exclusive file
   ownership, but it works in a dedicated project directory; landing multiple lanes back into the real
   repo (order, conflicts, re-running integration after each merge) is not a computed DAG with an
   integration checkpoint. This is exactly Gap 2 in our architecture doc, still open.
3. **No acceptance-as-code.** There is no equivalent of our `evaluateAcceptance` per task kind, no anchored
   F2P requirement, no evidence hash per input, no staleness invalidation.
4. **Verifier independence is not verifiable.** Different role and optionally a different model, but no
   non-mutation witness, no held-out cases the implementer never saw, and no signed verdict. The verifier
   can be talked out of a finding on the shared board.
5. **No judge calibration / backtest.** "Integrity mode" governs how the work is done, not whether the
   judge is accurate. Nothing measures false accepts / false rejects against merged, human-approved PRs.
6. **No immutable constitution.** Rules and agent files are ordinary files; the same agent family can edit
   them unless the user locks the filesystem. Our anti-degeneration rule is not enforceable there.
7. **Single vendor / quota-coupled / not portable.** Gemini-only at the orchestration layer, subscription
   quota, no manager that owns declarations across ZCode/Claude/Codex/Cursor.
8. **Memory is rules/skills, not causal repo memory.** No equivalent of Hindsight's "symptom → cause → fix"
   retrieval with correction, and no link from verdicts to later code state.

---

## 3. Capability matrix against our outer-layer requirements

Legend: ✅ solved, ◐ partial / prompt-level only, ❌ absent.

| Our outer-layer requirement | MausBot | Grok Bot | Antigravity | Ours (planned) |
|---|---|---|---|---|
| Run heterogeneous agent CLIs behind one contract | ✅ ACP/stream-JSON/JSON-RPC | ◐ Cursor cloud agents only | ◐ own runtime only | ❌ (design only) |
| Per-lane context isolation | ✅ channels | ✅ per-bot memory | ✅ clean subagent context | ✅ `.brief.md` (spec) |
| Parallel lanes in isolated worktrees | ❌ | ✅ cloud VMs/agents | ✅ native worktrees | ✅ (spec, unbuilt) |
| Exclusive file ownership before merge | ❌ | ❌ (Notion convention) | ✅ | ❌ (only allowed-files at judge time) |
| Dependency / topological planning | ❌ | ◐ model judgment | ◐ "dependency flow" in plan artifact | ✅ (spec, unbuilt) |
| Merge order + integration pass on `main` | ❌ | ◐ CI/merge-conflict checks | ❌ (dedicated project dir) | ✅ (Storytold, spec) |
| Human approval at irreversible step | ✅ approval broker | ✅ | ✅ tool approvals | ✅ (rule, no mechanism) |
| Bounded control API | ✅ MCP, no approvals | ❌ | ◐ CLI/SDK | ❌ |
| Triggers / routines / schedules | ✅ + overlap-skip | ✅ | ✅ cron | ❌ (explicit non-goal until safe) |
| Shared coordination board | ❌ (chat threads) | ✅ group threads | ✅ append-only board, idle-zero-token | ❌ (brief files) |
| Independent verifier role | ◐ bot review | ◐ bot review | ✅ Critic/Challenger/Auditor/Success | ✅ judge-plan/repro/pr |
| Adversarial / held-out cases | ❌ | ◐ prompt-level | ✅ Challenger | ✅ (014, spec) |
| Evidence = command + exit code, not narration | ◐ transcript | ◐ attached proof | ✅ Auditor checks real output | ✅ (014, spec) |
| Non-mutation witness | ❌ | ❌ | ❌ | ✅ (014, spec) |
| Acceptance policy as code per task kind | ❌ | ❌ | ◐ integrity modes | ✅ `packages/adaptive-workflow` |
| Hash-pinned evidence / staleness | ❌ | ❌ | ❌ | ✅ shipped domain lib |
| Immutable constitution / anti self-edit | ❌ | ❌ | ❌ | ✅ (rule, enforcement uneven) |
| Judge calibration / backtest eval | ❌ | ❌ | ❌ | ✅ (design in potential-resource) |
| Durable repo memory with correction | ◐ skills | ◐ siloed bot memory | ◐ rules/skills | ✅ Hindsight |
| Cross-harness resource ownership | ❌ | ❌ | ❌ | ✅ manager = ground truth |
| Portable / self-hostable / no vendor lock-in | ✅ | ❌ | ❌ | ✅ |

**Reading of the matrix:** Antigravity wins on *execution*; we win on *governance, evidence and
portability*. MausBot wins on *local transport + approval*; Grok Bot wins on *fleet ops + UX*. None wins
on the intersection we actually need.

---

## 4. What they do better than our current plan (and how to adopt it)

These are concrete design improvements, not endorsements.

### 4.1 One runtime event contract over every CLI
MausBot proves it is practical to normalize Claude stream-JSON, Codex JSON-RPC and Grok ACP into one event
stream, with a per-thread NDJSON log. Our plan assumes adapters but never defines the runtime contract.
**Adopt:** `AgentEvent` schema (`turn.started`, `tool.call`, `tool.result`, `approval.requested`,
`turn.finished`, `error`) + a `Driver` interface. Default new CLIs to ACP; keep JSON/stream-JSON fallbacks.
This is also what makes a headless L0 possible.

### 4.2 Durable approval ledger, never exposed to the orchestrator
MausBot persists a pending action and returns an `approval_id`; its MCP surface deliberately cannot grant
approval. Our rule says "human at the irreversible step" but has no mechanism.
**Adopt:** an approval record keyed by `actionHash` (command + cwd + diff hash), stored append-only,
resolvable only through the human surface. The orchestrator can *request* and *wait*, never *grant*.

### 4.3 Bounded control plane
MausBot's MCP exposes inspect/read/send/wait/interrupt but not grants, deletion, credentials or lifecycle.
**Adopt:** same boundary for our L0 API. This is the cleanest expression of "report, do not fake" at the
API level.

### 4.4 Idle-at-zero-token shared board
Antigravity `/swarm`'s append-only board with `@mentions` and sleeping members is strictly better than
polling or file-only handoff for cross-lane questions.
**Adopt:** board as the coordination substrate; keep `.brief.md` as the immutable task contract. Wake on
mention; no busy-wait. It also gives free replay/audit.

### 4.5 File-ownership leases, not just allowed-files at review
Antigravity's Orchestrator assigns exclusive files to workers; our plan only checks "files touched ⊆
allowed files" at `judge-pr`, i.e. after the collision.
**Adopt:** a lane lease = declared paths; the scheduler serializes lanes with overlapping leases; the
judge verifies the lease was honoured. This is a cheap, deterministic substitute for merge-order guessing.

### 4.6 Split the verifier by function
Antigravity separates Critic (quality), Challenger (adversarial), Auditor (did the evidence really happen),
and Success Auditor (end-to-end). We have three gates but one `judge-pr` doing all four jobs.
**Adopt:** keep one verdict contract, but split the *checks*: `auditor` (evidence/non-mutation) →
`judge-pr` (semantic rubric) → `challenger` (held-out cases). This also gives a natural place for the
non-mutation witness from spec 014.

### 4.7 Declare the shortcut policy up front
Antigravity's `development` / `demo` / `benchmark` integrity modes are a clean way to make "what shortcuts
are off-limits" explicit before work starts.
**Adopt:** an `acceptanceProfile` per task (not per project): e.g. `fix` (repro required, no test edits),
`feature` (acceptance tests required), `refactor` (behavior parity), `research` (cited sources). We already
have task kinds in `packages/adaptive-workflow`; this names the shortcut policy alongside them.

### 4.8 Human-approved goal contract, then autonomous execution
`/teamwork` Phase 1 (scoping interview → prompt artifact → one approval) is the right UX for our L0.
**Adopt:** L0 emits `goal.md` with goal, non-goals, acceptance criteria, verification commands, allowed
paths, stop conditions and `acceptanceProfile`; a human approves; the contract is content-hashed and
pinned for the run. This is the missing "stop condition" from spec 014 FR-008.

### 4.9 Fresh successor between milestones
`/teamwork`'s Project Orchestrator hands off to a fresh successor between milestones to prevent context
degradation. Our L0 is a single long-lived context.
**Adopt:** rotate the orchestrator context per milestone, carrying only the plan/progress artifacts and
the pinned contract. Same principle as our L1 `.brief.md`, applied one level up.

### 4.10 Model-per-role, verifier on a different family
Antigravity pins verifier models independently; our plan says "ideally a different model".
**Adopt:** make "different model family where available" a hard judge requirement; record the model in the
verdict so calibration can stratify by model.

### 4.11 Triggers with overlap-skip, not an unbounded queue
MausBot skips a tick if the previous run is active; Antigravity and Grok Bot both ship cron/routines.
**Adopt:** a trigger adapter with `concurrency: skip|queue(1)|reject`, a token budget per tick, and no
unbounded backlog. This closes the "no unbounded autonomous queue" gap without inventing a scheduler UI.

### 4.12 Observability as an event log, not a UI project
Antigravity's board/roster/graph replay is excellent, but building that UI is a distraction for us.
**Adopt:** emit the same events; render a minimal CLI board (`status`, `board`, `why`) from the log.
UI later, if ever.

---

## 5. What is still missing (our defensible core)

1. **Acceptance as code.** Per-task-kind policy, anchored F2P (the test must fail for the reported
   symptom, not just exit non-zero), required acceptance tests, behavior-parity for refactors, cited
   sources for research. Antigravity's integrity modes are close but coarse and prompt-owned.
2. **Evidence integrity.** Every verdict pins the SHA-256 of each raw input; changed inputs invalidate it;
   post-hoc edits are detectable. This exists in `packages/adaptive-workflow` and none of the three has it.
3. **Verifier independence you can prove.** Fresh context + different model + held-out cases + non-mutation
   witness + signed verdict. Antigravity has fresh context and optional different model; the rest is absent.
4. **Deterministic topological scheduling + merge order.** A lane DAG with file leases, merge order,
   post-merge integration, and re-validation of earlier passes. Antigravity works in a side project
   directory; MausBot explicitly does not orchestrate; Grok Bot delegates merge safety to model judgment.
5. **Immutable constitution and rubrics.** Content-hashed, read-only to workers; only a human can promote a
   new version. This is the answer to the alignment trap (Gap 3).
6. **Backtest eval for the orchestrator and judges.** Replay human-merged PRs from the pre-PR checkpoint;
   give the pipeline only the issue and the repo state; grade plan and diff against ground truth; measure
   false accepts / false rejects. This is the only way to claim the outer layer is "better", and none of
   the products publishes anything like it.
7. **Cross-harness ownership and exit.** One declaration, projected into ZCode/Claude/Codex/Cursor/
   Antigravity/pi; no vendor lock-in. This is the repository's original reason to exist.

---

## 6. How the outer layer should look (synthesis)

```
┌─ A. Goal contract (human-approved, hash-pinned) ─────────────────────────────┐
│ goal.md: goal, non-goals, acceptance criteria, verification commands,        │
│ allowed paths, stop conditions, acceptanceProfile, budget                    │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                ▼
┌─ B. Deterministic planner/scheduler (code, not a model) ─────────────────────┐
│ task DAG from goal + repo map → lanes → file leases → concurrency budget     │
│ → merge order → post-merge integration checkpoints → emit briefs             │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                ▼
┌─ C. Runtime adapters + broker (one contract) ────────────────────────────────┐
│ AgentEvent stream (ACP / stream-JSON / headless JSON)                        │
│ approval ledger (human-only grant) · append-only board (mention-wake)       │
│ evidence ledger (hash per input, staleness)                                  │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                ▼
┌─ D. Verifier stack (one verdict contract, split checks) ─────────────────────┐
│ evidence auditor (ran? exit code? non-mutation witness?)                     │
│ → semantic judge (rubric) → adversarial challenger (held-out cases)          │
│ → human at the irreversible step                                             │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                ▼
┌─ E. Memory + eval loop ──────────────────────────────────────────────────────┐
│ Hindsight at orientation; docs/solutions on verified fixes                   │
│ backtest replay of merged PRs → judge/planner calibration → adaptive changes │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                ▼
┌─ F. Surfaces (thin) ─────────────────────────────────────────────────────────┐
│ CLI/headless + minimal board. Optionally *use* MausBot/Antigravity/Grok Bot  │
│ as a front-end/transport — never as the source of truth.                     │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Positioning:**
- **Antigravity** = best *execution engine* and a first-class *harness* in our matrix. If adopted, its
  Sentinel/Orchestrator must consume our pinned `goal.md` and its verdicts must pass our evidence gates.
  Or treat it as a reference implementation and keep our own runtime.
- **MausBot** = optional local *transport + approval panel* for L1 workers; its MCP boundary is a good
  model for our L0 API.
- **Grok Bot** = benchmark for *fleet UX and ops*; not a dependency (closed, quota-coupled, no repo policy).

---

## 7. Antigravity as a harness in our hub (concrete, actionable)

This is the highest-leverage finding of the research: Antigravity's workspace layout is nearly ours.

| Resource | Antigravity path / dialect | Our current state | Action |
|---|---|---|---|
| Rules | `AGENTS.md` (and parents up to repo root) | `AGENTS.md` at root | **native**, nothing to do |
| Skills | `.agents/skills/<skill>/SKILL.md` | `.agents/skills/` exists | **native**, no adapter; do not duplicate into another dir |
| Subagents | `.agents/agents/<name>.md` or `<name>/agent.md`; frontmatter `name, description, tools, mainAgent, subagent, model, commandExecutionPolicy, mcpServers, skills` | canonical `.agent/agents/*.md`; `.zcode/agents` symlink; `.agents/subagents/*.md` | **projection** `.agents/agents/*.md`; invert `disallowedTools` into `tools` allowlist using Antigravity tool names (`view_file`, `replace_file_content`, `grep_search`, `run_command`); set `subagent: true`, `mainAgent: false` |
| MCP | `.agents/mcp_config.json`, root `mcpServers`, `serverUrl` for remote, `timeoutSeconds`, `enabledTools`/`disabledTools` | `.agents/mcp.json` (wrong filename) and root `.mcp.json` | **projection** `.agents/mcp_config.json` from `.mcp.json`; dialect differs, so never symlink |
| Hooks | `.agents/hooks.json`, events `PreInvocation/PostInvocation/Stop/PreToolUse/PostToolUse`, `command` + timeout (default 30 s) | `.agent/hooks/*.sh`, not wired to Antigravity | **projection** `.agents/hooks.json` pointing at the canonical scripts; use `PreToolUse` for write-scope guards |
| Global scope | `~/.gemini/config/{skills,agents,mcp_config.json,hooks.json}` | manager global store `~/.zcode/cli/config.json` + `~/.agents` catalog | **projection** into `~/.gemini/config/` from the catalog; never hand-maintain |

**Repo drift observed while researching (report, do not fake):**
`docs/ARCHITECTURE.md` describes `.agent/` as the canonical hub including `skills/`, but on disk there is
no `.agent/skills/`; project skills live in `.agents/skills/`, which is also ZCode's native discovery path
and Antigravity's workspace path. Before adding Antigravity to the matrix, decide the single owner for
project skills (likely `.agents/skills/`) and make the docs match. Do **not** symlink `.agents/` wholesale
to `.agent/`: `.agents/` is a multi-kind harness directory (skills/agents/mcp_config/hooks), so a blanket
link would create dialect collisions.

**Also note:** Antigravity reads `.agents/skills/` in each parent folder up to the repository root. That
means skill discovery is native and ancestor-based, like pi — a manager should not also install a
`.agents` skill adapter or the same skill will appear twice.

---

## 8. Risks / red flags

- **Model-owned policy.** All three let a model decide scope, decomposition and "done". Without a pinned
  contract, a struggling agent can widen scope or weaken acceptance — the alignment trap in our Gap 3.
- **Auto-merge by confidence.** Grok Bot's guide describes auto-merging low-blast-radius PRs on high review
  confidence. This is exactly the irreversible step our rule reserves for a human. Do not copy.
- **Board as an attack surface.** A shared append-only board and inter-agent messages are prompt-injection
  channels; any agent can post "the verifier approved this". Verdicts must be signed and bound to evidence,
  never read from the board.
- **Quota coupling.** Parallel swarms burn quota fast; both Grok Bot and Antigravity warn about it. Our
  concurrency budget + token pool is the right mitigation; do not relax it for demos.
- **Vendor lock-in.** Antigravity's orchestration is Gemini-only; Grok Bot is xAI/Cursor-only. A strategy
  that depends on either contradicts the repository's cross-harness premise.
- **Silent staleness.** Antigravity's rules/skills have no content hash. A stale skill can silently override
  a newer decision; our evidence/version pinning is the antidote.

---

## 9. Recommendation

1. **Do not adopt any of the three as "the outer layer."** Adopt Antigravity as an execution engine/harness
   and as a reference implementation; borrow MausBot's transport/approval patterns; borrow Grok Bot's ops
   patterns only as product research.
2. **Build the differentiator first:** deterministic planner + acceptance-as-code + evidence ledger +
   backtest eval. That is the part none of them has and the part that makes "outer" trustworthy.
3. **Add Antigravity to the harness matrix** as a projection consumer (agents/mcp/hooks) + native skills,
   after resolving the `.agents/skills` ownership drift.
4. **Keep the human gates.** No auto-merge, no approval grants through MCP, no model-authored acceptance
   criteria without a pinned contract.
5. **Write it as a spec** (next free number, likely `specs/015-outer-layer-orchestration/`) with the
   capability matrix above as the acceptance baseline and the backtest as the measurement.

---

## 10. Sources (accessed 2026-11-23)

Primary:
- MausBot site: https://mausbot.com/
- OpenMausBot repo: https://github.com/milind-soni/OpenMausBot
- MausBot blog, "An AI agent that controls your computer, safely": https://mausbot.com/blog/ai-agent-that-controls-your-computer
- Grok Bot engineering guide: https://x.ai/bot/guides/grok-bot-for-engineering
- Grok Bot 101: https://x.ai/bot/guides/grok-bot-101
- Introducing Grok Bot: https://x.ai/news/introducing-grok-bot
- Antigravity `/swarm` docs: https://antigravity.google/docs/swarm
- Antigravity `/teamwork` docs: https://antigravity.google/docs/teamwork
- Antigravity custom subagents docs: https://antigravity.google/docs/subagents
- Antigravity skills docs: https://antigravity.google/docs/skills
- Antigravity MCP docs: https://antigravity.google/docs/mcp
- Antigravity hooks blog: https://antigravity.google/blog/google-io-2026-feature-deep-dive/
- Antigravity `/swarm` launch: https://antigravity.google/blog/gemini-4-carbon-in-google-antigravity/
- Antigravity SDK: https://antigravity.google/blog/introducing-google-antigravity-sdk/

Secondary / corroboration:
- OpenMausBot architecture write-up: https://dev.to/arshtechpro/openmausbot-a-local-first-open-source-team-of-ai-agents-in-a-chat-app-2haj
- OpenMausBot bounded MCP control plane: https://myslop.shop/a/openmausbot
- Grok Bot manager/agents pattern: https://vibecodershq.com/guides/grok-bot-claude-code-orchestration
- Antigravity custom agents locations: https://atamel.dev/posts/2026/08-20_where_agy_agents/
- Antigravity hooks locations: https://atamel.dev/posts/2026/07-16_where_agy_hooks/
- Antigravity headless CLI: https://opcaios.org/en/blog/antigravity-cli-agy

Repo ground truth used:
- `docs/references/universal-adaptive-workflow-architecture.md`
- `docs/ARCHITECTURE.md`
- `specs/001-universal-workflow-engine/`
- `specs/014-enforcement-and-core-invariants/spec.md`
- `packages/adaptive-workflow/README.md`
- `AGENTS.md` (Core Design Law)
