# adaptive-workflow

Self-contained, typed TypeScript contracts for an adaptive, evidence-first
workflow engine. Pure TypeScript library: no model calls, no network. Runs on
Bun (tests) and any ESM-capable TS host with `yaml`.

## Provenance

- All code in this package is original, written for this repository.
- No third-party or copied source (explicitly: nothing taken from CodePath or
  any unlicensed material). Runtime dependencies are Node/Bun built-ins
  (`node:crypto`, `node:fs`, `node:path`, `node:child_process`) and `yaml` for
  profile frontmatter and harness binding files.
- Hashing is deterministic canonical JSON (recursively key-sorted) so hashes
  pin content, never key order.

## Modules (`src/`)

| Module               | Responsibility                                                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `contracts.ts`       | Shared enums (`bug/feature/refactor/docs/research`, `accept/revise/blocked`, `L0/L1/L2`, evidence kinds) + `deepFreeze` helper. |
| `errors.ts`          | Boundary validation helpers; typed `ValidationError` with codes. Fail fast at every public entry point.                        |
| `hash.ts`            | `stableHash` (canonical JSON), `inputHash` (raw artifacts), `sha256Hex`.                                                        |
| `workflow-version.ts`| Immutable, hash-pinned workflow version documents (stages, permissions, resources) + `WorkflowRegistry` promote/rollback/pin.   |
| `evidence.ts`        | `EvidenceRecord` with per-input hashes, staleness invalidation (`isEvidenceStale`), tamper check, `EvidenceLedger`.             |
| `acceptance.ts`      | Task-kind acceptance policy combining an independent reviewer verdict with deterministic evidence gates. Never self-claimed.    |
| `delegation.ts`      | Logical delegation policy: exactly-one-level descent (L2→L1→L0), depth cap 2, concurrency budget. Denies L2 delegation.         |
| `goal-contract.ts`   | Goal contract draft, content-hash pinning, human approval record, unapproved-edit rejection.                                  |
| `task-graph.ts`      | Task node and task graph shapes, lease overlap check, split rule (`decideSplit`).                                              |
| `report.ts`          | Brief, worker report (`done`/`blocked`/`stopped`) and run report (achieved/remaining/waived) schemas.                         |
| `events.ts`          | Workflow event schema and event types; append-only `EventLog` with monotonic 1-based `seq`.                                    |
| `adapter.ts`         | Worker transport list, async `dispatch(brief)` / `collect(handle)` boundary and M0 stub.                                      |
| `scope.ts`           | Diff scope check against `owns`, `mustNotTouch` and protected paths.                                                           |
| `profile-registry.ts`| Worker profile frontmatter loader, file-hash pinning and unique kind -> profile map.                                           |
| `lane-state.ts`      | Lane state machine with retry cap escalation (`awaiting_human`).                                                               |
| `harness-binding.ts` | One YAML binding per harness, loaded by explicit id, with required pair validation.                                            |
| `tmux-tui.ts`        | Tmux TUI constants and pane parsing (ready prompt, model/effort selection).                                                 |
| `tmux-exec.ts`       | Tmux process executor boundary (args include `-L <socket>`).                                                                   |
| `dispatch-message.ts`| Compose one lane dispatch message (worker prompt, helpers mode, report path, profile, brief).                                  |
| `tmux-adapter.ts`    | Session transport adapter: tmux start, `/model` picker, dispatch paste, report-file collect, teardown.                        |
| `fake-adapter.ts`    | Dry-run worker adapter that records dispatches and returns valid reports.                                                      |
| `plan.ts`            | Plan file parsing plus approved-contract and allowed-path checks.                                                              |
| `run-paths.ts`       | One owner for `.workflow/runs/<runId>` paths, safe segments and JSON artifact writes.                                          |
| `lane-executor.ts`   | Execute one lane: brief, dispatch, report, evidence pins, `merge.requested`; escalation and no merge.                          |
| `runner.ts`          | Validate contract/graph, dispatch lanes within budget, pin evidence, stop at `merge_queued`.                                   |
| `index.ts`           | Barrel export of the full public API.                                                                                          |

## Core guarantees

1. **Versioned workflows**: version documents are deep-frozen at creation and
   pinned by `contentHash`. Registry promote/rollback only moves an "active"
   pointer; `pin()` snapshots for active runs are immutable forever. Version
   numbers are never reused; no-op promotes (identical content) are rejected.
2. **Evidence integrity**: every record pins the SHA-256 of each raw input.
   Changed or missing inputs invalidate the record (`stale`), and post-hoc
   edits are caught by `verifyEvidenceIntegrity`.
3. **Acceptance is not self-claimed**: a structured reviewer verdict from an
   actor different from the implementer is required; bug tasks additionally
   require a symptom-specific repro (anchored generic patterns such as bare
   `exit code 1` are rejected), feature tasks require passing acceptance
   tests, refactor tasks require baseline/post behavior parity, docs and
   research tasks require validator sections and cited sources plus a passing
   deterministic check.
4. **Bounded delegation**: delegation must descend exactly one level
   (L2→L1, L1→L0); L0 leaves cannot delegate, L2 children are never allowed,
   logical depth is capped at 2, and concurrent children are bounded by an
   explicit budget (hard-capped at 16).

## Commands

```sh
cd packages/adaptive-workflow
bun test        # 34 tests (normal + negative + boundary cases)
```

## Integration contract (orchestrator-facing)

- `createWorkflowVersion({name, version, stages, permissions, resources})` → frozen `WorkflowDocument`
- `WorkflowRegistry`: `register` / `promote(name, content)` / `rollback(name, toVersion?)` / `pin(name, version?)` / `active` / `get` / `history`
- `createEvidence({id, kind, stageId, summary, inputs})` → frozen record; `isEvidenceStale(record, currentInputs)`; `verifyEvidenceIntegrity(record)`; `EvidenceLedger.add/get/validateFresh`
- `evaluateAcceptance(AcceptanceRequest)` → `{verdict: "accept"|"revise"|"blocked", reasons[]}`
- `planDelegation(DelegationRequest)` → decision; `requireDelegation(request)` → child depth (throws `ValidationError` with code `POLICY_DENIED` on denial)
- All boundary inputs are validated; violations throw `ValidationError` with a machine-readable `code`.
