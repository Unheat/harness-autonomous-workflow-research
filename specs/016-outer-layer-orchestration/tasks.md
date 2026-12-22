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

## M3-M6

See [plan.md](plan.md) Milestones: M3 eval assets, M4 judge calibration, M5 outcome runs, M6
hardening.
