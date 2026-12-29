# Implementation Plan: Outer-Layer Semantic Core and Evaluation

**Branch**: `016-outer-layer-orchestration` | **Spec**: [spec.md](spec.md)
**Status**: Draft v4, 2026-12-24. M0-M2, in-project install, lane worktrees, docs pilot, CEO-driven Freebuff code pilot, helper-session workaround, Freebuff and Capy bindings and setup skill done. Freebuff helpers run as fresh helper sessions (`helpers.mode: session`); Capy maps a Captain to crew threads with subagent helpers. Evaluation design is the main part.

## Scope

Build the semantic outer and inner loop on one harness first. The harness binding is a thin
adapter and comes later. This plan covers the shared contracts, the deterministic rails, the
shared chief and worker prompts, the worker profiles, one runner, and the evaluation system
that decides what to keep. A lane worker is a fresh top-level worker session (own context) that
can start its own inner subagents.

Build one thin end-to-end slice in one pass. Then let evaluation drive the fixes. Do not wait
for the full multi-harness product to start measuring.

## Spec 016 coverage in this cut

| Spec 016 item | First slice (M0-M5) | Deferred |
|---|---|---|
| US1 goal contract, approval, pin | goal contract schema + content hash; recorded human approval; one-lane default | hard budget stop (measure cost first) |
| US2 validated graph, leases, lanes | pre-dispatch validator; waves; lease rules; two-lane dispatch with concurrency cap 2 | branch stacking policy; concurrency tuning |
| US3 worker profiles | `swe-workflow` and `direct` profiles; hash pin; fresh worktree, branch and worker session per lane | profile promote/rollback tooling |
| US4 gates and evidence | SHA-256 evidence with head/base pins and staleness; scope and protected-path check; fresh-context judges; helper gate verdicts enforced in `gate.verdict`; session helper non-mutation check; retry cap; `awaiting_human` | general non-mutation witness for all adapters; held-out checks as production gates; different-model verifier |
| US5 fan-in and reassessment | ordered fan-in list; human-only merge (runner stops at the gated candidate); final report | integration check after merge; reassess and re-plan loop; memory write-back |
| US6 measurement and log | append-only `events.jsonl`; planner and outcome evals; model IDs recorded | `board` and `why` CLI; backtest CLI wrapper |
| FR-013 portability | adapter stub with `session` transport; one harness | second adapter; `account` and `inline` transports; same-verdict portability check |
| FR-015 harness binding config | `harness-binding.ts` loader; `harnesses/freebuff.yaml`, `harnesses/capy.yaml`; helper mode `session`; account `worker.start: thread`; explicit `--harness <id>`; one binding read per invocation with no fallback; `run.started` records `harnessId` and `bindingFile` | auto-detection; more bindings; Capy API adapter |
| FR-016 in-project install | `installWorkflow`: copies orchestrate + setup, copies available missing profile skills without overwriting existing ones, idempotent unchanged/updated actions, pointer, ignore, launcher | installer-owned profile skill updates; uninstall |
| FR-017 setup guide | `.agents/skills/orchestrate/SETUP.md` (named harness input, docs + project read, install, decision report, edge cases, already-set-up fast path, config model, no duplicate config, shared multi-harness workspace rules) | automatic harness probing |

## Lessons adopted

| Source | Lesson | Where it lands |
|---|---|---|
| `swe-workflow` | F2P Red first; fresh-context judges; plan and PR gates; human tie-breaker; mode selection from the live runtime; calibrated judges | Worker profile for code; judge calibration |
| `muse-ai-coding-agent-team` | Task schema (`owns`, `must-not-touch`, `depends`, `tests`, `acceptance`, `revision`, `base_commit`, `type`); chief marks parallel-safe and workers only schedule inside it; player-coach one-lane default; done/blocked/stopped reports; human-only merge | Task schema, validator, chief prompt |
| Harness depth caps | Freebuff allows one subagent level; Muse accounts are top-level agents with their own subagents | Worker session transport and depth rule |
| `packages/adaptive-workflow` | Hash-pinned evidence, staleness, immutable workflow versions | Extend evidence and profile pinning; do not rewrite |
| Spec 012 | Judge calibration can overfit; a held-out split is required | Old eval becomes regression; add a held-out set |
| Spec 016 | Planner proposes, rails validate, human merges; adapter boundary | Layer split and deferred harness work |

## Milestones

| Milestone | Output | Exit gate |
|---|---|---|
| M0 contracts | goal contract, task, brief, report, events and adapter stub; split rule; spec coverage frozen | field names and split rule are referenced from spec 016; no open names |
| M1 rails | validator, scope check, event log, evidence pins, profile registry, report schema and state; unit tests | unit tests pass; fixtures cover cycle, overlap, scope, stale evidence, retry cap |
| M2 prompts and runner | shared chief and worker prompts; two profiles; harness binding loader + Freebuff binding; Freebuff runner (`session` transport) plus fake adapter; per-lane git worktree/branch; in-project install with marked `AGENTS.md` pointer and helper CLI (`install`, `validate`, `run`) | dry run: one-lane and two-lane fixture; valid graph dispatched; bad graph never dispatched; report and pinned evidence produced; a real one-lane Freebuff pilot produces a branch, report and pinned evidence |
| M3 eval assets | frozen task bundles, planner cases, runners, shared manifest checker | every bundle fails on base and passes with the source patch; manifest verified; provenance recorded |
| M4 judge calibration | held-out cases and labels; calibration report | bar met, or judges stay advisory |
| M5 outcome runs | dev runs, then frozen B/G/T runs; scorecard | keep / fix / kill decision by the pre-registered gates |
| M6 hardening | only fixes M5 proves (for example re-plan, profile hardening, second adapter) | new tests pass; M5 rerun if a prompt or gate changed |

Commands (final runner names are fixed in M3):

```bash
bun test tests/goal-contract.test.ts tests/task-graph.test.ts tests/scope.test.ts \
  tests/events.test.ts tests/evidence-pin.test.ts tests/profile-registry.test.ts \
  tests/harness-binding.test.ts tests/workspace.test.ts tests/install.test.ts \
  tests/runner.test.ts tests/report.test.ts
python3 eval/run_eval.py --dir eval/judge-plan
python3 eval/run_eval.py --dir eval/judge-pr
```

## Eval design

### Questions

| # | Question | Layer | Oracle |
|---|---|---|---|
| Q1 | Do the rails enforce the rules? | unit tests | code |
| Q2 | Do the judges agree with human decisions? | judge calibration | real PR outcomes + human labels |
| Q3 | Does the planner split when history says a split was needed? | planner eval | real multi-PR / single-PR history |
| Q4 | Does the loop beat one strong agent on real tasks? | outcome eval | hidden tests from real PRs |
| Q5 | Which part earns its cost: gates or the split? | ablation | same tasks, three arms |

### Oracle order

Use the highest oracle that can answer the question:

1. **Code or history**: test exit codes, diff checks, commit and PR history (merge, revert,
   requested changes, one-PR vs multi-PR closure).
2. **Human spot labels**: the user or another developer, blind, on a small frozen sample.
3. **LLM judge**: only where 1 and 2 cannot answer. A judge result is a measurement, not a
   gold label.

### Runner: which model runs what

The runners call a headless CLI or an HTTP API. They do not use chat subagents (Freebuff,
Claude Code subagents, and so on). Chat subagents have session history, are the same model
family as the author, and cannot be scripted from a runner.

| Transport | Command | Role | State on 2026-12-19 |
|---|---|---|---|
| Codex CLI | `codex exec --sandbox ...` (stdin prompt, final message to stdout) | worker arms B/G/T; judge | installed, logged in; default model `gpt-6.1-sol` |
| Claude CLI | `claude -p --model <name>` (existing `--backend cli` path in `eval/run_eval.py`) | judge; second worker harness | installed, login expired; needs `claude auth login` or `CLAUDE_CODE_OAUTH_TOKEN` |
| OpenAI-compatible HTTP | `POST /v1/chat/completions` (existing `--backend http` path) | judge; second model family | local 9router gateway not running; needs `BASE_URL` and `API_KEY` |

- **Workers (B/G/T)**: one coding-agent CLI in a fresh worktree per run, same CLI and model
  for all arms, caps enforced by the runner. Codex is the first harness; `claude -p` is the
  second when its login is fixed, which also satisfies the two-harness portability check.
- **Judges**: one fresh headless call per verdict. Input is the deployed judge prompt plus
  the package only. No repo access, no chat history. Use the family not used by the worker
  (R7). With only Codex logged in, record the limitation; the judge stays advisory until a
  second family is available.
- **Runner config**: one JSON file per run set (`command`, `model`, `max_wall_clock`,
  `max_tokens`, `workdir`, `sandbox`), committed with results. Each result record keeps the
  CLI version, the model string printed by the CLI, the prompt hash and the UTC time.
- `eval/run_eval.py` already has both judge transports (`--backend http|cli`). The planner
  and outcome runners reuse the same two transport shapes; no new gateway is needed.

### What gets unit tests, and what does not

| Subject | Oracle | Why not a unit test |
|---|---|---|
| Task graph: cycles, missing fields, overlapping parallel `owns:`, dependency vs lease | code validator + unit tests | - |
| Scope: diff vs `owns:` and `must-not-touch:` | code check + unit tests | - |
| Evidence: head/base SHA, command, exit code, stale on change | code + unit tests | - |
| Report contract and state transitions (done/blocked/stopped, retry cap) | parser + unit tests | - |
| Does the patch pass hidden behavior tests? | run the real PR test patch | objective, but needs execution |
| Does the goal need a split? | real issue history | not a rule |
| Is a plan bounded, grounded and startable? | calibrated `judge-plan` + human labels | judgment |
| Is a PR clean, tested and plan-faithful? | calibrated `judge-pr` + human labels | judgment |
| Is a split natural or over-engineered? | human spot check; optional calibrated judge | judgment; no code oracle |

Do not add a judge when a deterministic check can decide the same thing.

### Eval integrity rules

These apply to every eval below.

- **R1**: Every label comes from code execution, git history, or a named human. The assistant
  or the model under test must not write gold labels. It may build bundles and score them.
- **R2**: Every label records `label_source`, `labeled_by`, `labeled_at`, and `evidence_url`.
  Human labels are blind to the system output and, for pairwise checks, to the arm order.
- **R3**: Each bundle has `manifest.sha256`, verified before scoring. Any change makes a new
  version; never edit a label or test because a run failed.
- **R4**: Split dev and test. The test set is used only for the decision run. No tuning on it.
- **R5**: Judge verdicts are measurements, not gold. A judge may block a lane only after it
  clears its calibration bar; below the bar it is advisory.
- **R6**: Acceptance is by behavior, not by matching the real PR diff. The hidden tests decide
  behavior; the PR source patch is only a bundle validity check.
- **R7**: LLM judges use the deployed prompt, a real model, and a different model family from
  the author where available. Record the judge model in every verdict.
- **R8**: Report all runs, including errors, timeouts and dropped tasks. Never drop failures
  silently.
- **R9**: Contamination control: PRs merged in 2026 only, no SWE-bench-family repo, no PR
  title, number or link in the prompt, checkout at the base commit only. Record what leakage
  cannot be removed.
- **R10**: A human does a blind spot check of about 10 outputs to estimate judge reliability.
  This checks the judge; it is not a gold-label set.

### Real sources

Selected pools (metadata and counts in [eval-sources.md](eval-sources.md), checked
2026-12-19):

| Repo | Language | Role |
|---|---|---|
| `pallets/click` | Python | planner multi-PR cases; outcome tasks |
| `charmbracelet/bubbletea` | Go | outcome tasks; second ecosystem |
| `sharkdp/fd` | Rust | reserve |

Selection rules: public, active, not archived; small enough to inspect; tests run offline in
five minutes or less; merged PRs linked to issues in the last 6-12 months; no SWE-bench-family
repo; two ecosystems in the set. Re-check activity before freezing.

### Frozen task bundles

Each outcome task is one merged PR and its issue:

- **Input**: base commit before the PR, repo state, and issue snapshot cut before the first
  linked PR. No PR title, number or link; comments after the cutoff are removed.
- **Hidden tests**: test files (and required fixtures) from the real PR. The source patch stays
  hidden and is used only to validate the bundle.
- **Bundle check**: test patch on base fails the target tests; test patch plus source patch
  passes them; the full suite passes; no network, secret or flaky service. Reject tests that
  assert private internals unless the issue itself requires them.
- **Workspaces**: the agent workspace has no hidden material. Checkout only up to the base
  commit. Do not leave PR refs or later commits in `.git`.
- **Freeze**: `meta.json` plus `manifest.sha256` (repo, base commit, issue URL, cutoff, PR
  numbers, file lists, test patch hash, source patch hash, dev/test split, provenance fields).

### Q3: planner eval from history

- **Cases**: 10 frozen goals. 5 issues observed as one PR (`observed-one-pr`); 5 issues closed
  by 2+ merged PRs (`split-proven`). First pool is `pallets/click` 2026 history, which has 10
  multi-PR issue links. Extend the window or add a repo if fewer than 5 pass the filters.
- **Filters**: for `split-proven`, the PRs touch disjoint files at their merge base, were
  merged separately, and have separate behavior checks. If PRs overlap or one needs the
  other's API, keep the issue as split-needed gold but not as parallel gold.
- **Input**: the same issue snapshots and base state; no PR data.
- **Deterministic scores**: validator pass (must be 100%); split decision match; task file-set
  F1 against the real PR file sets (one-to-one assignment); parallel lease overlap (must be
  0); over-split count on `observed-one-pr`; under-split count on `split-proven`.
- **Limits**: `observed-one-pr` does not prove no split was possible. The real split is one
  valid answer, not the only one. Report both as rates, not as absolute errors. No LLM judge
  in v1.
- **v1 result (2026-12-29)**: `pallets/click` 2026 had only one split-proven issue whose PRs
  touch disjoint files (`#2757`); the other four test split-proven issues have PRs that overlap
  files and were kept as split-needed gold. Those cannot satisfy the validator (a task that
  depends on another with overlapping leases is rejected) and the zero parallel lease overlap
  gate (independent overlapping tasks count as parallel overlap) at the same time. A v2 freeze
  needs 5 split-proven issues whose PRs touch disjoint files at their merge base (extend the
  window or add a repo), or a separate split-needed score that serializes overlapping tasks and
  keeps them out of the parallel-overlap gate. The v1 gate result stands as reported in
  `eval/outer/README.md`.

### Q2: judge calibration

- The existing `eval/judge-plan` and `eval/judge-pr` sets (20 scored plus 4 calibration
  packages each, captured 2026-08-18) become a frozen regression set. Their labels are
  provisional until provenance is recorded. Spec 012 already flagged overfitting risk and
  required a held-out split. Do not tune wording on this set.
- Add at least 10 fresh held-out cases per judge (target 20) from 2026 PRs not used for tuning.
- **Label sources**:
  - `judge-pr` reject: PR reverted, a later commit links the regression, or a maintainer
    requested changes for a named defect. Accept: merged with green CI, no revert in the
    window, and a human says the diff is clean.
  - `judge-plan`: public history does not record plan quality. Use blind human labels for all
    cases (about 10-20 plans, 30-60 minutes).
  - Human time total for this layer: about 1-2 hours (plan labels, PR accept checks, spot
    check). A second developer is fine for any part.
- Run the deployed prompt on a real model. Report agreement, false accepts, false rejects and
  abstentions separately, following R5 and R7.

### Q4 and Q5: outcome eval

- **Dev set**: 5 code tasks (3 `click`, 2 `bubbletea`) for prompt fixes only, plus one
  non-code task to smoke the `direct` profile. Non-code is not in the frozen outcome set for
  this cut.
- **Frozen test set**: 10-20 code tasks, about half per repo. Never used for fixes. Freeze
  before any arm runs.
- **Arms**: same model, task text, base state and caps. Caps are set on dev runs and frozen:
  max wall-clock per task (hard stop; incomplete = fail) and max model-call tokens where the
  harness reports them.
  - **B**: one strong agent, visible tests and CI only. Its accept verdict is its final `done`
    report with visible tests green.
  - **G**: one lane, worker profile, deterministic gates and calibrated judges. Its accept
    verdict is the gated candidate. No split.
  - **T**: full loop (planner, validator, lanes, gates). Its accept verdict is the gated
    candidate. A human still owns the merge; merge is outside the primary run.
  - All arms run each worker in a fresh `session` worker (separate top-level session). No arm
    shares a session with the runner or with another arm.
- **Primary metrics**: hidden target tests pass; full regression suite passes; false accept
  (accept verdict while a hidden target test fails or the suite regresses); scope violations
  outside the planned lease; tokens; wall-clock; human minutes; re-plans; gate rejections;
  lane overlap; serial merge and CI tail.
- **Human review** is a separate small study with the reviewer blind to the arm. The primary
  run has no human in the loop, so arms differ by the loop, not by reviewer mood.
- **Runs**: one run per task first. Repeat a subset (2-3 runs) if results are near a threshold.
  Report per-task results; never decide on one run of one task.

### Decision gates (pre-registered)

Write these values down before the frozen run. Revise only before it, with a plan version
bump. After it starts, the gates do not move.

- **Judge gate (M4)**: zero false accepts in reject categories and 9/10 (or 18/20) agreement
  on the held-out set. Below that, the judge is advisory, not a blocking gate.
- **Planner gate (Q3)**: validator pass 10/10; split decision match at least 8/10; at most 1
  of 5 `observed-one-pr` goals gets 2+ parallel tasks; at least 3 of 5 `split-proven` goals
  get 2+ tasks that match the real PR file groups.
- **Outcome keep rule (M5)**: keep T only if (a) hidden-test pass rate is not worse than B,
  (b) false accepts are not higher than B and ideally zero, (c) at least one of: higher pass
  rate, lower false accepts, lower wall-clock on split-capable tasks, and (d) over-split on
  `observed-one-pr` outcome tasks is at most 1/5 and planner token share is reported. Large
  planner overhead needs an explicit reason. If T fails but G beats B, keep G and drop the
  split.

## Worker sessions and transports

A lane worker is a fresh top-level session with its own context. It runs the inner workflow and
may start that workflow's read-only helpers (for example `judge-plan`, `judge-pr`, `research`). Depth is
orchestrator -> worker session -> inner subagents. A plain subagent inside the orchestrator session
is not enough: harnesses cap nesting (Freebuff allows one subagent level) and it inherits the
orchestrator's session history. Details:
`docs/research/2026-12-19-worker-session-depth-and-transports.md`.

| Transport | How a lane worker runs | Plan use |
|---|---|---|
| `subagent` | Fresh subagent in the orchestrator session | Helper only; fits depth 2, not a full worker |
| `session` | Fresh top-level agent session, started headless by the adapter in its own process | Eval runners and the first harness; default worker transport |
| `account` | Pre-existing top-level agent with its own machine, skills, MCP, memory and subagents | Later deployment transport (for example Muse); not in M0-M5 |
| `inline` | Same session as the orchestrator | Cheap single-lane fallback only; no independent judge claim |

- One worker session per lane. Sessions are never reused across lanes, arms or retries.
- The runner owns session start and teardown and records the session id in the events log.
- A worker session never starts another worker session and never merges.
- `eval/run_eval.py` stays headless CLI/HTTP. Workers use `session`; judges are fresh headless
  calls. Muse is a deployment transport, not an eval transport.

### Harness binding config

Layout and the Freebuff example; the rules and field table are in spec 016 (FR-015).

```text
.agents/skills/orchestrate/
  SKILL.md                 chief prompt (shared, harness-free; explains the binding)
  worker.md                worker prompt (shared)
  profiles/swe-workflow.md code profile, kinds: bug, feature, refactor
  profiles/direct.md       non-code profile, kinds: docs, research
  harnesses/freebuff.yaml  binding for Freebuff (helpers.mode: session)
  harnesses/capy.yaml      binding for Capy (Captain -> crew thread -> subagent)
  harnesses/muse.yaml      later; account transport
```

Freebuff binding (first harness; dispatch mechanics in
`docs/research/2026-12-19-worker-session-depth-and-transports.md`):

```yaml
id: freebuff
transport: session
orchestrator:
  where: current-session
worker:
  start: tmux
  command: "freebuff --trust-agents"
  model: "DeepSeek V4.1 Flash Fast"
  effort: "Max"
  brief: paste
  collect: report-file
helpers:
  mode: session
timeoutMinutes: 30
```

Muse uses the same file shape with `transport: account`,
`orchestrator: { where: account, handle: "@lead" }`, `worker.handles: ["@backend", "@docs"]`,
`worker.brief: message` and `worker.collect: report-file`; no `start` or `command`.

M2 loads each binding and validates it against the spec 016 field table.

## Prompts

- One shared chief prompt and one shared worker prompt. No harness names.
- **Chief**: role, inputs, split rule (one lane unless there are 2+ ready tasks with disjoint
  files, no dependency between them, and each task pays for plan and merge time), task schema,
  "propose; the validator decides", escalation, output format. No SWE steps and no merge.
- **Binding and role**: the chief prompt points to the harness binding; a worker learns its role
  from the dispatch message (`worker.md` + brief + pinned profile), never from the harness.
- **Worker**: brief, profile reference, scope rule, report format. It never sets scope and
  never picks the task type. It runs in a fresh worker session and may start profile subagents
  (for example judges) within the depth rule.
- **Brief to profile mapping**: `owns:` and `must-not-touch:` become the lease check;
  `base_commit` is the worktree base; `tests:` and `acceptance` go to the plan and PR gates;
  `profile` names the profile file and its hash.
- **Profiles**:
  - `swe-workflow` (code): F2P Red, `judge-plan`, implement, `judge-pr`; optional `research`
    helper for Phase 1 discovery (cited brief, not a gate); helpers start in the
    binding's `helpers.mode` (`subagent`, `registry`, `session`, or `inline`; `session` uses the
    request/result file exchange; `inline` claims no independent judge). Output: report, evidence,
    branch and commits.
  - `direct` (non-code): do the work, run any named checks, write files only inside `owns:`.
    No F2P or judge gates. Output: report, evidence, artifacts or PR.
- **Judges**: reuse `.agents/skills/judge-plan` and `.agents/skills/judge-pr`. Fresh context,
  read-only, task plus diff plus evidence plus policy only. A new judge needs calibration first.
  The optional `research` helper skill (`.agents/skills/research`) returns a free-form cited brief,
  not a verdict, so it needs no judge calibration.
- Keep each rule in one file. If a rule appears in two prompts, delete one copy.

## Layout (target)

```text
packages/adaptive-workflow/src/goal-contract.ts    schema, hash, approval record
packages/adaptive-workflow/src/task-graph.ts       schema, validator, waves, parallel check
packages/adaptive-workflow/src/scope.ts            diff vs owns and must-not-touch
packages/adaptive-workflow/src/events.ts           append-only event log
packages/adaptive-workflow/src/evidence.ts         add head/base pins to existing records
packages/adaptive-workflow/src/profile-registry.ts load, hash and pin profile files
packages/adaptive-workflow/src/harness-binding.ts  load and validate harness bindings
packages/adaptive-workflow/src/report.ts           brief/report schema only
packages/adaptive-workflow/src/adapter.ts          dispatch/collect boundary, transports, M0 stub
.agents/skills/orchestrate/SKILL.md                shared chief prompt
.agents/skills/orchestrate/worker.md               shared worker prompt
.agents/skills/orchestrate/profiles/direct.md      non-code profile
.agents/skills/orchestrate/profiles/swe-workflow.md code profile binding
.agents/skills/orchestrate/harnesses/freebuff.yaml  Freebuff binding (dispatch only)
packages/adaptive-workflow/src/workspace.ts       per-lane git worktree and branch
packages/adaptive-workflow/src/install.ts         in-project install, AGENTS.md pointer, launcher
.agent/scripts/orchestrate.ts                      helper CLI: install, validate, run (`session` transport) + fake adapter for tests
eval/outer/tasks/                                  frozen outcome bundles
eval/outer/planner/                                frozen planner cases
eval/outer/runners/                                planner and outcome runners
eval/outer/shared/bundle.ts                        manifest check + bundle validation
eval/outer/results/                                run outputs
tests/goal-contract.test.ts, task-graph.test.ts, adapter.test.ts, scope.test.ts, events.test.ts,
      evidence-pin.test.ts, profile-registry.test.ts, harness-binding.test.ts, workspace.test.ts,
      install.test.ts, runner.test.ts, report.test.ts
```

Exact paths are settled in M0. The adapter is a stub at this stage: one async-capable
`dispatch(brief)` / `collect(handle)` boundary, with sync use allowed for the first harness.

## Risks

- **Public PR leakage**: R9 reduces it but does not remove it. Record the residual risk.
- **Small samples**: 10-20 tasks cannot prove small gains. Report per-task results; repeat
  near-threshold subsets.
- **Unfair hidden tests**: some PR tests assert private details. Review test patches during
  selection and reject tasks that test style or internals.
- **Repo drift**: pin commits, lockfiles and runtime images. Cache dependencies for offline runs.
- **Judge overfitting**: the current 20 packages were used for tuning. Keep them out of the
  held-out score.
- **LLM variance**: record model, date, prompt hash and run count. No single-run claims.
- **Cost**: three arms on real tasks use tokens. Smoke on dev tasks first; set the budget and
  stop conditions before the frozen run.
