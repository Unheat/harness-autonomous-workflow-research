# Tasks: Outer-Layer Orchestration

Plan: [plan.md](plan.md). Spec: [spec.md](spec.md).

## M0 contracts (done)

- [x] T001 Goal contract draft, content hash, human approval and unapproved-edit rejection (`goal-contract.ts`)
- [x] T002 Task node, task graph and split rule (`task-graph.ts`)
- [x] T003 Brief, worker report and run report schemas (`report.ts`)
- [x] T004 Event schema and event types (`events.ts`)
- [x] T005 Worker adapter boundary, transports and stub (`adapter.ts`)
- [x] T006 Fix contract names and split rule in spec 016; tests in `tests/{goal-contract,task-graph,report,events,adapter}.test.ts`

## M1 rails (next)

- [ ] T007 Task graph validator: cycles, missing profile/lease/done condition, dependency vs lease, waves, parallel check
- [ ] T008 Scope check: diff vs `owns` and `mustNotTouch` (`scope.ts`)
- [ ] T009 Append-only `EventLog` with monotonic `seq` (`events.ts`)
- [ ] T010 Evidence head/base pins and staleness (`evidence.ts`)
- [ ] T011 Profile registry: load, hash and pin profile files (`profile-registry.ts`)
- [ ] T012 Lane state machine and retry cap
- [ ] T013 M1 tests in `tests/{task-graph,scope,events,evidence-pin,profile-registry,report}.test.ts`

## M2-M6

See [plan.md](plan.md) Milestones: M2 prompts and session runner, M3 eval assets, M4 judge
calibration, M5 outcome runs, M6 hardening.
