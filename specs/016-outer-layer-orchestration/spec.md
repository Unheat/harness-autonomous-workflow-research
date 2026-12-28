# Feature Specification: Outer-Layer Orchestration

**Feature Branch**: `016-outer-layer-orchestration`
**Created**: 2026-12-18
**Status**: In progress (M0-M2, install, lane worktrees, docs pilot, CEO-driven Freebuff code pilot, helper-session workaround with live Freebuff helper pilot, Freebuff and Capy bindings and setup skill done; M3 eval assets next)
**Input**: "The main thing about this repo is system thinking and dispatch task. How to make an orchestrator
intelligent enough, like a CEO, to know what to spawn and how to divide tasks, and auto-spawn workflows that
are hard to be broken?" Built on spec 008 vocabulary (`orchestrate`, worker, lane, helper, gate, brief,
escalate) and the research notes of 2026-11-23, 2026-12-15 and 2026-12-18.

## Problem

The inner loop exists (`swe-workflow`) and the domain contracts exist (`packages/adaptive-workflow`).
The outer loop does not. Nothing turns a goal into a validated task graph, picks the right workflow per
task, dispatches lanes, gates results and integrates them in order. This loop is the core product.
The resource manager, the SWE workflow and helpers only support it.

Fleet products (Kiro Crew, Grok Bot, Antigravity, MausBot) ship execution and transport. They leave scope,
acceptance and proof to the model. We keep the governance part; we do not rebuild their UI or scheduler.

There are two separate problems:

1. **Semantic core**: how the chief is prompted, how the worker is prompted, how the inner and
   outer workflows run, and what the rails enforce. Every harness shares it (the shared prompts
   and `profiles/`). This is the product; evals measure it.
2. **Harness nature**: who is the chief, who the workers are, and how a worker starts. On Muse the
   chief is one account and workers are other accounts; Claude Code has predefined subagents;
   Freebuff has none, so a worker is a second TUI session that its prompt tells it is a worker.
   This is one binding file per harness (`harnesses/<id>.yaml`).

## The orchestrator is three layers, not one prompt

A "CEO prompt" is not enough. Dispatch has two sources of intelligence and one extension point:

| Layer | What it is | Who owns it |
|---|---|---|
| **Planner** (model) | Proposes the goal contract, gap list, task graph, profile per task and briefs | Any capable model; swappable |
| **Rails** (deterministic code) | Validates and pins the plan, computes order, enforces leases, state machine, budgets, staleness, gates, escalation | The runtime; a model cannot bypass it |
| **Worker profiles** (plug-in) | Bind a task kind to an inner workflow + acceptance policy + gates + helpers | Repo-owned, versioned, hash-pinned |

`orchestrate --harness <id> <goal>` repeats one loop until the goal contract is met, a stop condition is hit, or the
run escalates:

```text
intake -> goal contract (human-approved, pinned)
  -> survey (repo + memory + tests) -> evidence-backed gap list
  -> decompose -> task graph + leases + profile per task
  -> validate (deterministic) -> schedule ready lanes (disjoint leases, budget)
  -> dispatch worker per lane in its worktree -> gates -> hash-pinned evidence
  -> fan in in graph order -> integration check on main -> reassess gaps
  -> repeat | stop | escalate
```

Why this is hard to break: the model may only *propose*. Pinning, ordering, lease checks, staleness,
gate ownership, merge order and escalation are computed by code. The inner workflow never decides scope
or merge, and the planner never contains SWE logic. Adding a kind of work means adding a profile,
not editing the orchestrator.

## Worker sessions and the depth rule

A worker run needs its own context and, for the `swe-workflow` profile, its own read-only helpers
(`judge-plan`, `judge-pr`, explorer, researcher). A subagent inside the orchestrator session does
not give that: harnesses cap nesting (Freebuff at one subagent level), and a subagent inherits the
orchestrator session history.

Depth is fixed at three levels: orchestrator -> worker session -> inner subagents. Inner subagents
are read-only leaves. Workers never start another worker session and never merge.

The adapter binds a lane to one transport (see
`docs/research/2026-12-19-worker-session-depth-and-transports.md`):

| Transport | How a lane worker runs | Use |
|---|---|---|
| `subagent` | Fresh subagent in the orchestrator session | Helper only; fits depth 2 only |
| `session` | Fresh top-level agent session in its own process, started headless by the adapter | Default worker transport for eval runners and single-machine harnesses |
| `account` | Pre-existing top-level agent with its own machine, skills, MCP, memory and subagents | Fleet or remote deployment (for example Muse) |
| `inline` | Same session as the orchestrator | Cheap single-lane fallback only; no independent judge claim |

Transport is an adapter detail. The orchestrator core, briefs, gates and verdicts are the same for
every transport.

## Worker profiles

A worker profile is shared and harness-free. It defines what a task kind runs.

- Profile files: `.agents/skills/orchestrate/profiles/<name>.md`. Frontmatter:

| Field | Meaning |
|---|---|
| `name` | Must match the file stem `<name>`. |
| `kinds` | Non-empty subset of `TASK_KINDS`. No kind is served by two profiles. |
| `workflow` | Workflow the worker runs: a skill name (`swe-workflow`) or `direct`. |
| `gates` | Gate names the lane must pass (`plan`, `pr`); empty for none. |
| `helpers` | Read-only helper names the workflow may start (`judge-plan`, `judge-pr`, `research`); empty for none. |

- An unknown kind or a kind served by two profiles -> registry error. Coverage is checked per
  task at graph validation: a task whose kind has no serving profile, or whose `profile` does not
  serve its `kind`, is rejected; the planner proposes a profile or escalates. A new kind is a
  contract change (`TASK_KINDS`); a new profile for an existing kind is config only. Acceptance
  rules stay keyed by task kind in `acceptance.ts`.
- The registry hashes and pins each profile. The brief carries the profile reference (`name`,
  `file`, `hash`), never a harness binding.

## Harness binding config

One config file per harness declares the chief and the worker for that harness and how a worker
starts. Nothing else lives there.

- Path: `.agents/skills/orchestrate/harnesses/<id>.yaml`. Files coexist, so several harnesses on
  one machine never replace each other; `id` matches the file name.
- Selection: `orchestrate --harness <id> <goal>`, or a skill call that names it
  (`/orchestrate --harness freebuff <goal>`). The caller supplies the id; the chief loads that
  file and never guesses from folders, environment or process name. No id or missing file -> stop
  with an error.
- Guidance: the shared chief prompt (`SKILL.md`) explains the config once: where binding files
  live, that the file declares the chief and the worker for this harness, and that the caller
  selects it. The binding holds no split, acceptance, gate, merge or prompt rules.
- Worker identity: a worker learns its role from the dispatch message, never from the harness.
  The chief (or the runner on its behalf) composes one dispatch message: the worker prompt path
  (`worker.md`), the brief and the pinned profile reference; the adapter delivers it through
  `worker.brief`. The `Brief` contract is unchanged. This works with predefined subagents and
  with Freebuff, which has none.
- Helper start mode has one owner: the binding's `helpers.mode`. The profile only lists the
  helper names it may use; the dispatch message states the mode.
- Roles are data, not prompt branches:

| Harness | Chief (`orchestrator`) | Worker (`worker`) |
|---|---|---|
| Freebuff | the agent in the current Freebuff session | a fresh Freebuff TUI session via tmux (`start: tmux`, `command`) |
| Capy | one Captain for the project (`where: account`, `handle`) | a fresh crew thread the Captain starts (`start: thread`), reached by message |
| Muse | the lead account (`where: account`, `handle`) | other accounts (`handles`), reached by message |

- Fields (the M2 loader validates this table):

| Field | Required | Meaning |
|---|---|---|
| `id` | always | Must match the file name `<id>.yaml`. |
| `transport` | always | One of `WORKER_TRANSPORTS`. `subagent` and `inline` are not worker bindings in M0-M5. |
| `orchestrator` | always | `{ where: "current-session" }` or `{ where: "account", handle }`. |
| `worker.start` | `session` or `account` | `tmux` (TUI in an isolated tmux server) or `cli` (headless command) for `session`; `thread` (fresh worker thread the chief starts) for `account`. |
| `worker.command` | `session` | Command line that starts the worker. |
| `worker.model`, `worker.effort` | optional | Model and reasoning effort the adapter sets at start (`session` only). |
| `worker.handles` | `account` without `start` | Pre-existing worker account handles; cannot combine with `worker.start: thread`. |
| `worker.brief` | always | How the dispatch message reaches the worker: `paste` (`start: tmux`), `stdin` (`start: cli`), `message` (`transport: account`). |
| `worker.collect` | always | How the report returns: `report-file` (`tmux`, `account`), `stdout` (`cli`). |
| `helpers.mode` | always | How a worker runs read-only helpers: `subagent`, `registry`, `session` (fresh helper session through the orchestrator exchange) or `inline` (self-audit only, not an independent judge). |
| `timeoutMinutes` | always | Max minutes for one worker session. |

Required pairs: `tmux` + `paste`, `cli` + `stdin`, `thread`/`handles` + `message`; `collect` is
`report-file` for `tmux` and `account`, `stdout` for `cli`.

### Helper mode `session` (Freebuff workaround)

The Freebuff CLI 0.2.39 worker exposes no subagent tool. With `helpers.mode: session` the adapter creates
`.workflow/runs/<runId>/helpers/<laneId>/{requests,results,dispatches}/` and the dispatch message gives
the worker the requests and results dirs. For each helper the profile lists, the worker writes one
request JSON atomically: `{"helper":"judge-plan","prompt":"..."}`. During `collect` the tmux adapter
starts one fresh helper session per request in the lane worktree (same model/effort picker, separate tmux
session), pastes a helper dispatch with the helper skill path, lane brief and result path, waits for the
result JSON (`verdict: accept|reject`, or `error`), checks git-visible worktree non-mutation, and kills
the helper session. Gate helpers (`judge-<gate>`) return a verdict; other helpers such as `research`
return a free-form cited brief (`{helper, brief}` or `error`) with no verdict or fixed schema. A missing
helper skill, invalid request or timed-out helper writes an `error` result;
a helper that changes the worktree has its result discarded. Helper sessions run one at a time.
Known limits: the worktree check reads git status/HEAD (ignored-file content changes are not seen); the
judge is the same model family as the worker; quota is charged as run time x model rate (Flash Fast = 3x,
rounded to the minute), not a flat fee per session.

### Capy mapping

On Capy one Captain per project is the chief (`transport: account`, `orchestrator: { where: account,
handle: captain }`); each lane is a fresh crew thread (`worker.start: thread`, `brief: message`,
`collect: report-file`); profile helpers are thread subagents (`helpers.mode: subagent`), default nesting
depth 3 (Settings -> Threads, range 1-8). Captain Drive (`AGENTS.md`, `CREW.md`, `NOTES.md`, `skills/`)
is app-managed; repo skills load from `.agents/skills` on the branch the thread starts from. The local
runner supports the `session` transport only: a real `run --harness capy` stops with a clear message,
while `--dry-run` works; the Captain runs the loop natively from `SKILL.md`.

- Run artifacts live in-repo under `.workflow/runs/<runId>/` (contract, events, reports, evidence).
  A `report-file` collector reads `.workflow/runs/<runId>/reports/<laneId>.json` (worker-report
  schema) until `timeoutMinutes`, then stops the session.

## In-project install and lane worktrees

Install behaves like a skill plug-in: copy `.agents/skills/orchestrate/` (including the setup guide
`SETUP.md`) into the target project, add one marked pointer line to the
project `AGENTS.md`, ensure `.workflow/` is ignored, and write the helper launcher
`.agents/skills/orchestrate/bin/orchestrate`. The chief and the
worker share the same `AGENTS.md`. The chief follows the pointer to `SKILL.md`; the worker gets
its role from the dispatch message and reads `worker.md`. Install is idempotent and supports
`--dry-run`.

The local setup guide `.agents/skills/orchestrate/SETUP.md` takes a harness id, reads its binding
and docs, inspects the project, picks the binding and helper mode, runs the safe install steps, and
stops for a user decision before any complex or risky workaround (with a fixed decision report:
findings, 2-3 options, recommendation, needed input). It handles unknown harnesses, missing tools,
existing installs, helper skill gaps and Capy app-managed settings, and reports changed files, checks,
unverified items and the next action. It is a guide, not a skill, so it costs no always-on skill
preview; the user points the agent to it on first setup.

The installed helper CLI exposes `install`, `validate` and `run`. `validate` checks the approved
goal contract, task graph, profiles and leases before dispatch. A real `run` creates one git
worktree at `.workflow/worktrees/<runId>/<laneId>` and one branch `workflow/<runId>/<laneId>`
from the task's `baseCommit` for each lane, starts the worker in that worktree, and passes
`branch` and `worktreePath` in the brief. The worker verifies both before editing. A profile may
write ignored lane-local files under `<worktree>/.workflow/`; main-repo run artifacts stay
protected. The tmux adapter retries Freebuff's released-session modal up to twice. A report branch
mismatch escalates to `awaiting_human`. Worktrees and branches are kept after the run; the chief
never merges.

## Contracts (M0)

Field names are fixed in `packages/adaptive-workflow/src/` and exported from the package root. Every
boundary input is validated; violations throw `ValidationError`.

| Contract | Module | Fields |
|---|---|---|
| Goal contract draft | `goal-contract.ts` | `id`, `goal`, `nonGoals`, `acceptanceCriteria`, `verificationCommands`, `allowedPaths`, `stopConditions`, `budget{maxUsd,maxMinutes}`, `baseSha` |
| Pinned goal contract | `goal-contract.ts` | draft + `version`, `contentHash`, `approval{approvedBy,approvedAt,contentHash,version}`; `contentHash = sha256(canonical draft)` |
| Task node | `task-graph.ts` | `id`, `kind`, `profile`, `title`, `objective`, `dependsOn`, `owns`, `mustNotTouch`, `acceptanceCriteria`, `verificationCommands`, `stopCondition`, `doneCondition`, `baseCommit` |
| Task graph | `task-graph.ts` | `goalContractHash`, `revision`, `concurrencyBudget` (default 2), `tasks` |
| Brief | `report.ts` | `runId`, `laneId`, `taskId`, `objective`, `owns`, `mustNotTouch`, `baseCommit`, `acceptanceCriteria`, `verificationCommands`, `stopConditions`, `outputFormat`, `profile{name,file,hash}`, optional `branch`, `worktreePath` (given together) |
| Worker report | `report.ts` | `taskId`, `laneId`, `status` (`done`, `blocked`, `stopped`), `summary`, `branch`, `commits`, `evidenceIds`, `deviations`, `blockers` |
| Run report | `report.ts` | `runId`, `goalContractHash`, `items[{outcome: achieved\|remaining\|waived, statement, evidenceIds}]`; an `achieved` item needs at least one evidence id |
| Event | `events.ts` | `seq` (1-based, monotonic per run), `runId`, `type`, `at`, `actor`, optional `laneId`, `taskId`, `data` |
| Dispatch handle | `adapter.ts` | `transport`, `laneId`, `sessionId`; `WorkerAdapter` has async `dispatch(brief)` and `collect(handle)` |

Goal contract rules: a draft has no approval and starts no lane. `approveGoalContract` pins the hash
and records the human approval; edits to a pinned contract fail with `POLICY_DENIED` unless a human
approves a new `version`. `isGoalContractIntact` detects post-approval edits.

**Split rule** (`SPLIT_RULE`, `decideSplit` in `task-graph.ts`): one lane unless there are 2
candidate tasks with no dependency path between them, disjoint `owns` leases,
`concurrencyBudget >= 2`, and `overheadJustified: true` (each task pays for its own plan and merge
time). Leases are paths; overlap includes directory prefixes (`src/auth` overlaps
`src/auth/token.ts`).

Event types: `run.started`, `goal.drafted`, `goal.approved`, `plan.revised`, `lane.scheduled`,
`lane.dispatched`, `lane.reported`, `gate.verdict`, `merge.requested`, `merge.recorded`,
`lane.escalated`, `run.finished`.

Transports: `subagent`, `session`, `account`, `inline` (`WORKER_TRANSPORTS`). The M0 stub validates a
brief and returns a fresh `sessionId`; `collect` fails until the M2 `session` runner exists.

## User Stories

### US1 - Goal becomes a pinned, validated contract (P1)
1. Given a vague goal, when `orchestrate --harness <id> <goal>` starts, then a draft goal contract is emitted: goal,
   non-goals, acceptance criteria, verification commands, allowed paths, stop conditions, budget, base SHA.
2. Given the draft without human approval, no worker lane starts.
3. Given approval, the contract is pinned by content hash. Later edits are rejected unless a human
   approves a new version.
4. Given a narrow task, the run uses one lane and one worker, with no milestone ceremony.

### US2 - The plan is a validated task graph, not prose (P1)
1. Planning produces nodes that each carry: task kind, worker profile, dependencies, file lease,
   acceptance criteria, verification commands, stop condition, done condition.
2. Before dispatch, validation rejects cycles, nodes without profile/lease/done condition, and
   dependencies with overlapping leases. Fix and re-plan; never dispatch an invalid graph.
3. Ready nodes with disjoint leases run in parallel up to the concurrency budget (default 2).
   Overlapping leases serialize in graph order.
4. A node that depends on unmerged work stays `blocked`. Stacking is allowed only under the policy in
   `docs/research/2026-12-18-outer-layer-branch-stack-delegation-policy.md` (linear, real dependency,
   parent gated, within depth cap).

### US3 - Auto-spawn the right inner workflow for each task (P1)
1. The orchestrator selects the worker profile for the task kind (`bug`, `feature`, `refactor`, `docs`,
   `research`; `swe-workflow` is the first profile) and pins its content hash for the run.
2. Each lane starts in a fresh worktree, branch and worker session. The worker gets only a
   self-contained brief and profile references, and runs that inner workflow inside the lane.
3. No registered profile for a task kind -> the planner proposes one or escalates. It never improvises
   an unreviewed workflow.
4. Changing a profile affects later runs only; in-flight runs stay on their pinned hash.

### US4 - Gates and evidence that model output cannot weaken (P1)
1. Every verdict binds command + exit code + SHA-256 of each input. A changed head or base makes the
   evidence stale; the gate re-runs.
2. Goal contract, acceptance criteria, rubrics, profiles and policy live outside worker write scope.
   A worker that edits them fails its lane.
3. Verifier is not the author: fresh context, independent actor, a different model where available;
   held-out checks and the non-mutation witness where the harness cannot block writes (spec 014).
4. Retry cap reached, worker `BLOCKED`, scope change, protected path or unknown case -> lane state
   `awaiting_human` with a concrete question, 2-3 options and a recommendation. Keep the worktree,
   record the answer, resume. Never guess; never stall.

### US5 - Ordered fan-in, integration and reassessment (P1)
1. Accepted lanes merge in graph order only through repo policy and host gates. The orchestrator
   requests; it never grants or runs a merge. Phase 1: every merge is human-approved.
2. After each merge an integration check runs on the new `main`. Failure reopens the owning lane and
   blocks every dependent lane.
3. After each milestone the orchestrator compares real state to the goal contract, refreshes the gap
   list, and rotates planner context with only the pinned contract and progress artifacts.
4. The run ends when every acceptance criterion is verified, a stop condition triggers, or the budget
   is spent. The report lists achieved, remaining and waived items, each with evidence.

### US6 - The planner is measured and improves from evidence (P2)
1. Every run appends an event log (plan revisions, dispatch, verdict, merge, escalate). The `board`
   and `why` CLI views read only this log.
2. A backtest replays human-merged PRs from the pre-PR state. The planner gets goal + repo only.
   Score the goal contract, task split, lease validity and final diff against ground truth. Report
   false accepts, false rejects and re-plan rate.
3. No claim that the orchestrator is "smarter" without backtest results over >= 10 frozen cases. Keep
   a planner/profile change only if the score does not drop.
4. At run end, verified causes (symptom -> cause -> fix) are written to repo memory; the next survey
   reads them.

## Requirements

- **FR-001**: Headless entry point `orchestrate --harness <id> <goal>` emits structured events.
  Harness UI is a thin consumer.
- **FR-002**: Goal contract schema, content hash, human approval gate and pinning.
- **FR-003**: Task graph schema and deterministic validator: acyclic, complete fields, lease conflict
  with a dependency rejected, concurrency budget enforced.
- **FR-004**: Worker profile registry: versioned, hash-pinned, binds task kind to inner workflow,
  acceptance policy, gates and helper needs. `swe-workflow` is the first entry, not a hard dependency.
- **FR-005**: Lane state machine (`blocked`, `ready`, `running`, `gated`, `awaiting_human`,
  `merge_queued`, `merged`, `cancelled`); one worktree, one branch, one worker; evidence staleness on
  head or base change.
- **FR-006**: Brief schema: objective, allowed files (lease), acceptance criteria, verification
  commands, stop conditions, output format, profile reference.
- **FR-007**: Gate invariants from spec 014: verifier != author, lease check on touched files, hashed
  evidence, non-mutation witness, held-out cases, parameter immunity to worker edits.
- **FR-008**: Fan-in in graph order; integration check after every merge; red `main` blocks all merges;
  merge only by repo policy and human; the orchestrator has no merge capability.
- **FR-009**: Escalation as state with a recorded question, options, recommendation and human answer.
- **FR-010**: Reassessment after each milestone; planner context rotation; stop conditions; final report.
- **FR-011**: Append-only event log; CLI `board` and `why` built from it only.
- **FR-012**: Backtest command that replays merged PRs and scores planner and gates.
- **FR-013**: Harness adapter contract (ACP / JSON / stream-JSON) for headless worker and helper
  dispatch, with transports `subagent`, `session`, `account` and `inline`. The orchestrator core is
  harness-agnostic. Depth stays orchestrator -> worker session -> inner subagents (read-only leaves).
- **FR-014**: Planning model is swappable and recorded in the run; the verifier model is recorded in
  every verdict.
- **FR-015**: Harness binding config: one YAML file per harness under
  `.agents/skills/orchestrate/harnesses/` (`freebuff.yaml`, `capy.yaml`), selected by explicit
  `--harness <id>`, declaring only the chief and the worker for that harness and how a worker
  starts (transport, orchestrator, worker start/brief/collect, helpers mode including `session`,
  timeout). Account workers may start as pre-existing `handles` or as a fresh `thread`. Worker
  profiles stay in the semantic core and do not depend on the binding. One workspace may hold
  bindings for several harnesses; each invocation selects exactly one id and reads only
  `.agents/skills/orchestrate/harnesses/<id>.yaml` (no listing, scanning, fallback or merging of
  other bindings; no active-harness file). `run.started` records `harnessId` and `bindingFile`;
  workers learn their role from the dispatch message and do not read binding files.
- **FR-016**: In-project install copies the orchestrate skill (including its setup guide
  `SETUP.md`), copies
  missing profile skills (`swe-workflow`, `judge-plan`, `judge-pr`, `research`) when available without
  overwriting an existing profile skill, and reports unchanged versus updated files so re-runs are
  idempotent. It adds one marked pointer line to `AGENTS.md`, ignores `.workflow/`, and provides
  helper CLI commands `install`, `validate` and `run`. Harness bindings live once per harness in
  the workflow source repo and are copied unchanged by install; the setup guide never creates a
  second per-project binding for a known harness. Each real lane gets one git worktree and one
  branch from `baseCommit`; the worker verifies both, ignored lane-local `.workflow/` files are
  allowed, the tmux adapter retries a released session modal, helper mode `session` runs fresh
  read-only helper sessions through the request/result exchange with a non-mutation check, and a
  report branch mismatch escalates. The adapter loads helper skills only from the main repo,
  rejects pre-existing result files, keeps raw helper output in `verdicts/`, writes normalized
  results itself, and the runner enforces required helper gate verdicts in `gate.verdict`
  (missing, reject or error escalates without `merge.requested`).
- **FR-017**: Local setup guide `.agents/skills/orchestrate/SETUP.md` accepts a harness id,
  reads the harness binding and docs plus the project structure, selects the binding/helper mode,
  installs safe pieces, covers edge cases, and stops with a clear decision report before any
  complex or risky workaround. When the project is already set up for that harness, it checks the
  existing install and reports `already set up` with no file changes, no duplicate pointer and no
  duplicate config. It states the config model: bindings once per harness in the source repo,
  project files per project, app settings per harness account, and Capy Captain rules once per
  project's Captain. In a shared multi-harness workspace it handles one named harness at a
  time, reads only that binding, leaves other bindings alone and writes no active-harness state.

## Out of Scope

- Rebuilding fleet UI, scheduler dashboard, chat transport or approval panel (use existing tools as a
  front end, never as the source of truth).
- Auto-merge by model confidence; approval grants through the orchestrator; worker-editable policy,
  rubrics or profiles.
- SWE specifics inside the orchestrator (stay in `swe-workflow` and its profile).
- Triggers, schedules and webhooks with unbounded queues (later adapter with skip / queue(1) / reject).
- Recursion deeper than three levels.

## Measurement

- Validator unit tests: cycle, missing field, lease conflict rejected; disjoint ready nodes scheduled;
  budget respected.
- State machine tests: evidence stale after head/base change; retry cap enters `awaiting_human`.
- Gate tests: editing contract/profile/rubric fails the lane; self-verdict rejected; tampered evidence
  rejected.
- Stub-profile integration test: DAG where A and B run in parallel and C depends on A; correct worktree
  isolation, merge order and `main`-red block.
- Backtest: >= 10 replayed human-merged cases, frozen labels, reports false accepts, false rejects and
  task-split quality.
- Portability: one run through two harness adapters produces the same verdicts.

## Open Questions

1. Which two harnesses get headless dispatch adapters first?
2. How to score task-split quality in the backtest (rubric or ground-truth diff regions)?
3. Structured gap list vs `docs/gaps.md` (left open by spec 001).
4. Freebuff CLI 0.2.39 worker exposes no subagent tool. Workaround implemented and live-verified
   2026-12-24 (`run-my18lj1k`): `helpers.mode: session` starts fresh helper sessions through the
   request/result exchange. Runner gate evaluation of those verdicts and same-family judge
   strength stay open until M4.
5. Capy native loop: does a Captain read repository `.agents/skills` directly, and can crew threads
   share `.workflow/runs` artifacts on their own machines? Needs a live Capy pilot.
