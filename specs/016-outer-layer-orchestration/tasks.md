# Tasks: Outer-Layer Orchestration

Plan: [plan.md](plan.md). Spec: [spec.md](spec.md).

## M0 contracts (done)

- [x] T001 Goal contract draft, content hash, human approval and unapproved-edit rejection (`goal-contract.ts`)
- [x] T002 Task node, task graph and split rule (`task-graph.ts`)
- [x] T003 Brief, worker report and run report schemas (`report.ts`)
- [x] T004 Event schema and event types (`events.ts`)
- [x] T005 Worker adapter boundary, transports and stub (`adapter.ts`)
- [x] T006 Fix contract names and split rule in spec 016; tests in `tests/{goal-contract,task-graph,report,events,adapter}.test.ts`

## M1 rails (done)

- [x] T007 Task graph validator: cycles, missing profile/lease/done condition, dependency vs lease, waves, parallel check
- [x] T008 Scope check: diff vs `owns` and `mustNotTouch` (`scope.ts`)
- [x] T009 Append-only `EventLog` with monotonic `seq` (`events.ts`)
- [x] T010 Evidence head/base pins and staleness (`evidence.ts`)
- [x] T011 Profile registry: load, hash and pin profile files; resolve task kind -> profile uniquely (`profile-registry.ts`)
- [x] T012 Lane state machine and retry cap
- [x] T013 M1 tests in `tests/{task-graph,scope,events,evidence-pin,profile-registry,report}.test.ts`

## M2 prompts and runner (done)

- [x] T014 Shared chief prompt (`SKILL.md`) and worker prompt (`worker.md`); harness-free; chief prompt explains the binding file and how a worker is told its role
- [x] T015 Worker profiles `swe-workflow` (`bug`, `feature`, `refactor`) and `direct` (`docs`, `research`) with `kinds` frontmatter
- [x] T016 Harness binding loader (`harness-binding.ts`), `harnesses/freebuff.yaml`, explicit `--harness <id>`; chief loads only the named file
- [x] T017 Freebuff tmux session runner behind `WorkerAdapter`: start session, set model/effort, paste brief, collect report file with timeout, teardown
- [x] T018 Fake adapter and dry-run fixtures: one-lane and two-lane; invalid graph never dispatched; report and pinned evidence
- [x] T019 M2 tests in `tests/{harness-binding,runner}.test.ts`

## M2.5 install and lane worktrees (done)

- [x] T020 Per-lane git worktree and branch from `baseCommit`; brief `branch`/`worktreePath`; branch mismatch escalates (`workspace.ts`, `lane-executor.ts`)
- [x] T021 Tmux safety: start in worktree, absolute prompt/report paths, exact session check, automatic/allow rename off (`tmux-adapter.ts`)
- [x] T022 In-project install with idempotent marked `AGENTS.md` pointer, `.workflow/` ignore, launcher; CLI `install` (`install.ts`)
- [x] T023 Helper CLI `validate` and `run`; worker worktree rule; shared `AGENTS.md` pointer; tests in `tests/{workspace,install,runner,report}.test.ts`
- [x] T024 Real one-lane Freebuff pilot; record result
  - 2026-12-22, temp repo, approved `direct` docs task: run `run-mxy0patn`; worker verified worktree and branch, made commit `af8411e` in worktree `workflow/run-mxy0patn/lane-a`, verification passed, report branch matched, evidence `ev-lane-a` pinned real base/head, lane reached `merge_queued`, tmux session closed, main checkout clean, worktree kept.
  - Not covered by this pilot: `swe-workflow` code profile, helper subagents, automated scope/verification gates, budget stop; these are eval/fix targets for M3+.
- [x] T025 CEO-driven Freebuff code pilot with shared `AGENTS.md` and `swe-workflow` profile
  - 2026-12-22, fresh repo installing orchestrate via `install` plus separate swe-workflow/judge skills: run `run-mxy111d8`; worker read `worker.md` and shared `AGENTS.md`, verified profile hash/worktree/branch, made RED commit `0d4d9e3` and GREEN commit `ee46531`, reported `done`, branch matched, full `bun test` passed (5 tests), independent slugify checks passed, evidence pinned real base/head, lane reached `merge_queued`, main checkout clean, tmux session closed, worktree kept.
  - Freebuff CLI 0.2.39 worker exposes no subagent tool (probe listed 70 tools, no `spawn_agents`); worker correctly fell back to `swe-workflow` inline mode with self-audit, no independent judges. Open gap for independent gates.
  - Found and fixed: tmux adapter retries Freebuff's released-session modal (2 retries); `worker.md` now allows ignored lane-local `<worktree>/.workflow/` artifacts and clarifies `evidenceIds`.
  - After the fixes, clean rerun `run-mxy1eug6` (no manual input, 2m03s dispatch to report): commits `3574be1` (RED) and `e0173a2` (GREEN), 6 tests pass, independent slugify checks pass, `.workflow/{plan,evidence,pr_draft}.md` written in the worktree, evidence integrity true/not stale, lane `merge_queued`, main clean, worktree kept.
  - Install copied only orchestrate; code profile still needs separate swe-workflow/judge skill install, and automated scope/verification gates plus budget stop remain open.

## M2.6 harness workaround, Capy binding and setup skill (done)

- [x] T026 Bindings: `freebuff.yaml` uses `helpers.mode: session`; add `capy.yaml` (`transport: account`, Captain chief, `worker.start: thread`, `helpers.mode: subagent`); loader accepts `session` helper mode and account `thread` start (`harness-binding.ts`, tests)
- [x] T027 Helper session exchange: worker request JSON -> fresh helper session in the lane worktree -> read-only helper dispatch -> raw verdict file -> adapter validates non-mutation and writes normalized result JSON -> teardown; error results for bad request, missing skill, disallowed helper, existing result and timeout (`helpers.ts`, `tmux-adapter.ts`, `worker.md`, tests)
- [x] T028 Local setup guide `.agents/skills/orchestrate/SETUP.md`: named harness input, read binding/docs/project, pick binding and helper mode, safe install steps, decision report before hard workarounds, edge cases, setup report
- [x] T029 Research and spec: Capy hierarchy note `docs/research/2026-12-24-capy-thread-captain-orchestration.md`, index, spec 016 FR-015/016/017, plan, AGENTS pointer
- [x] T030 Live Freebuff pilot with `helpers.mode: session` (worker requests `judge-plan` and `judge-pr`; fresh helper sessions run; verdicts recorded; no manual input)
  - 2026-12-24, temp repo `/private/tmp/orchestrate-helper-pilot.BF96og`, run `run-my18lj1k` (dispatch 07:25:21Z, report 07:30:25Z, about 5m04s): worker verified profile hash/worktree/branch, made RED commit `0c71a03` and GREEN commit `309d078`, wrote `.workflow/plan.md`, `.workflow/evidence.md`, `.workflow/pr_draft.md`; helper session `fb-lane-a-1-h-1` ran `judge-plan` in the lane worktree and wrote `1-judge-plan.json` verdict `accept` (4/4 checks), helper session `fb-lane-a-1-h-2` ran `judge-pr` and wrote `2-judge-pr.json` verdict `accept` (5/5 checks); helper sessions were killed after each result; `bun test` 4 pass; report branch matched; main checkout clean; worktree and branch kept; lane reached `merge_queued`; tmux server closed.
  - This pilot ran before helper gate enforcement and verdict hardening (T032). It proved the helper session exchange only. Its verdict files sit in `results/`; new runs write raw helper output to `verdicts/` and adapter-normalized results to `results/`.
  - Still open: no deterministic scope/verification gate, no budget stop; helper result files live under `.workflow/runs/<runId>/helpers/<laneId>/` (ignored).
- [x] T032 Helper exchange audit hardening: enforcing profile helper allow-list and pinned-profile hash in the adapter; helper skills loaded only from the trusted main repo; pre-existing/worker-created results rejected; raw helper verdicts kept in `verdicts/` and normalized by the adapter; stable-size check before malformed-request error; helper gate verdicts enforced in `gate.verdict` with verdict evidence inputs and `helperVerdicts` event data (missing/reject/error escalates without `merge.requested`); edge tests for timeout, forged result, invalid verdict polling, sequential requests, disallowed helper, gates
- [x] T033 One-command install and idempotent setup: install copies available missing profile skills (`swe-workflow`, `judge-plan`, `judge-pr`) without overwriting existing ones, compares managed skills and launcher to report unchanged/updated actions on re-run; setup skill checks an already-configured project first and reports `already set up` with no changes; config model documented (binding once per harness in source repo, project files per project, app settings per harness account, Capy Captain rules once per project's Captain); tests in `tests/install.test.ts`, `tests/runner.test.ts`, `tests/test_workflow_prompts.py`
- [x] T034 Shared multi-harness workspace rules: one binding read per invocation (selected by skill argument or `--harness <id>`), no scanning/comparing other bindings, no fallback or merge, no active-harness file; workers never read bindings; `run.started` records `harnessId` and `bindingFile`; setup skill handles one harness id at a time in a shared workspace, gives the exact binding path in its report, and covers two-harness/concurrent-run/typo edge cases; tests in `tests/harness-binding.test.ts`, `tests/runner.test.ts`, `tests/test_workflow_prompts.py`
- [ ] T031 Live Capy pilot (Captain -> crew thread -> subagent helper); needs user-owned Capy project and Captain Drive rules
- [x] T035 Optional `research` helper for the `swe-workflow` profile: profile helpers include `research`; helper skill `.agents/dormant/research/SKILL.md`; non-judge helpers return a free-form cited brief (`{helper, brief}` or `error`) with no verdict or fixed schema; session exchange waits for a stable brief size; install copies `research`; protected path; tests in `tests/{helpers,runner,install,profile-registry}.test.ts`, `tests/test_workflow_prompts.py`

## M3-M6

See [plan.md](plan.md) Milestones: M3 eval assets, M4 judge calibration, M5 outcome runs, M6
hardening.
