# Outer-Layer Policy: Branches, PR Stacks, Delegation, and Merge Authority

**Research date:** 2026-12-18
**Question:** When we build the outer layer (`orchestrate <goal>`), what rules should the orchestrator
follow for branch bases, unmerged dependencies, PR stacks, delegation, human escalation, and merge
authority? Which industry practice does each rule copy?
**Status:** partial — GitHub stacked-PR mechanics and Anthropic/Cognition delegation guidance are
verified from primary sources. The merge-authority practice comes from two ADRs that are still
**proposed** and evolving (0095 replaced 0086's tier/approval rules), and the Vercel/Rewind details are
second-hand via ADR 0086.
**Use:** input for `specs/016-outer-layer-orchestration/` (next free number after 015). Uses the spec 008
vocabulary: **orchestrator**, **worker**, **lane**, **helper**, **gate**, **brief**, **escalate**.
Earlier docs call the orchestrator "L0" or "CEO/PM".

---

## 0. TL;DR

- **Stop enumerating cases.** The cases are unbounded. Six deterministic primitives give every case a
  default: a hash-pinned goal contract (with base SHA), a task DAG with file leases, a lane state
  machine, a repo-owned policy file read from the default branch, an approval ledger (human-only
  grants), and host branch protection + merge queue.
- **Branch from `main` by default.** Stack only when the next layer truly depends on one unmerged
  chain. A feature that needs two unmerged PRs is a DAG, not a stack: wait for both to merge, or use
  a temporary integration base. Never open a PR to `main` that carries another PR's commits.
- **Fix feedback in the layer that owns it.** Route the comment or failing check to the owning lane,
  then cascade the stack rebase up, re-run gates, and re-check approvals on the current head. Stacks
  merge bottom-up; a mid-stack merge pulls every layer below it, and auto-merge on a layer arms the
  whole group below and including it.
- **Merge authority is a repo-owned risk floor, not model confidence.** Protected paths and
  policy/gate files always need a human. The orchestrator may *request* auto-merge; it never approves
  its own work and never bypasses branch protection. This repo's current rule stays "human
  review/merge" until the gates are calibrated.
- **Delegate context-heavy, independent, or fresh-context work.** Keep the sequential phases of one
  change in one worker (with its tests). Fan out only for ready DAG nodes with disjoint leases.
  Scope, acceptance, approvals, merges, and escalation answers are never delegated.
- **Unknown case -> escalate with a recommendation.** Never guess and never stall: pause the lane,
  keep the worktree, ask a concrete question, record the answer, resume.

---

## 1. Why the outer layer stalled, and the small set of primitives

The outer layer feels endless because every edge case is treated as a new rule. It is not. Every case
below combines the same six primitives. Fix the primitives and give each a default; the model only
plans work, writes briefs, and judges inside those limits.

| Primitive | Owner | What it fixes |
|---|---|---|
| **Goal contract** (human-approved, hash-pinned) | Human + orchestrator | Goal, non-goals, acceptance criteria, verification commands, allowed paths, stop conditions, budget, **base SHA**. |
| **Task DAG + file leases** | Orchestrator (deterministic code) | Dependencies, merge order, which lanes may run in parallel (disjoint leases). |
| **Lane state machine** | Runtime | One branch + one worktree + one worker. States below. |
| **Policy file** (protected, read from default branch) | Human only | Protected paths, risk tiers, who may approve, stack depth cap, retry budget, concurrency cap. |
| **Approval ledger** | Human surface only | Pending actions keyed by `actionHash`; the orchestrator can request and wait, never grant. |
| **Evidence ledger + host gates** | Gates + host (ruleset/merge queue) | Hash-pinned evidence (including base SHA); host enforces required checks, approvals, merge order. |

**Lane states:** `blocked -> ready -> running -> gated -> awaiting_human -> merge_queued -> merged`,
plus `cancelled`. `gated` returns to `running` on `revise`; retry cap reached => `awaiting_human`.
Any head change or base change makes old evidence stale (`isEvidenceStale`); re-run the gate.

**Prompt rules are not enforcement.** Rules about risky actions, merge rights, and protected paths
must be enforced by harness permission modes/sandbox and PreToolUse hooks (Claude Code's plan/auto
modes and deny hooks are one model), plus host branch protection (ruleset + CODEOWNERS + merge
queue). The prompt tells the orchestrator what to do; the environment makes the rest impossible.
MausBot's approval broker is the reference pattern: a persisted `approval_id`, resolved only on the
human surface.

---

## 2. Branch and stack policy

### 2.1 Base rule (default: `main`)

- **Default:** branch from `main` at the goal contract's pinned SHA. Stacking is an optimization to
  avoid waiting for review, not the default.
- **Stack on another PR's branch only if all hold:**
  1. **Real dependency:** the new layer cannot build or pass its tests without the layer below
     (shared types, schema, API contract).
  2. **One parent chain:** stacks are linear. A branch has one base.
  3. **Different concern:** schema -> API -> UI -> integration tests. Foundational changes go at the
     bottom, dependent changes above. GitHub: "if code in one layer depends on code in another, the
     dependency must be in the same branch or a lower one."
  4. **Parent is gated (and ideally approved):** review the bottom layer before building on it,
     because a mistake in the bottom layer propagates to every branch above it.
  5. **Within limits:** each layer is small enough to review quickly (the tutorial's rule; our
     suggested cap of 3-4 open layers is a policy choice, not a host limit), no lease conflict with
     the parent, and no unresolved conflict in the chain.
- **Do not stack when** the next change is an independent concern (branch from `main`), or when the
  layer boundary cannot be stated in one sentence (it is probably one PR).

### 2.2 Case: a feature needs two unmerged PRs (A and B) from `main`

Two unmerged PRs are a **DAG with two parents, not a stack**. Stacks are linear chains, and GitHub
requires a fully linear history between branches before a layer can merge.

1. **Default: wait in the DAG.** Add edges `A -> F` and `B -> F`; F stays `blocked` until both land
   on `main`, then branches from the new `main`. A and B run in parallel only if their leases are
   disjoint. Merge order is A then B with an integration check after each. This is the trunk-based
   answer and needs no special tooling.
2. **If F must start early: temporary integration base.** Create `integ/<goal>` from `main`, merge
   (or rebase) A and B into it, and branch F from it. F's PR is a **draft** that targets
   `integ/<goal>`, never `main`. When A and B land on `main`, replay **only F's own commits**:
   `git rebase --onto main <integ-tip> F` (a plain `git rebase main` can replay A/B's original
   commits and conflict if they landed as squash or rebase merges), retarget the PR to `main`, and
   re-run every gate. Never merge `integ/<goal>` itself.
3. **Do not** open a PR to `main` while its diff includes commits from A or B. Do not merge B into
   A's branch: that breaks "each PR shows only its layer". Linearize only if one genuinely depends
   on the other; otherwise keep them parallel.
4. **Enforce it:** a gate check rejects any PR whose changed files are not a subset of the lane's
   lease, or whose commits are not all from that lane.

### 2.3 Case: feedback or a failing check on a PR (any PR, then the stack case)

1. **General rule:** route the comment or failing check to the lane that owns the PR. Wake that lane
   if alive; else reopen it from that branch with a brief that carries the feedback and the lease.
   Fix there and re-run the gate: the head changed, so the old evidence is stale.
2. **Stack:** fix the layer that owns the issue; never patch the top branch. Then cascade upward:
   `gh stack rebase`, then `gh stack push` (uses `--force-with-lease`). Each PR above now carries the
   fix; its own diff relative to its parent is meant to stay unchanged.
3. **Conflict during the cascading rebase:** it stops and lists the files. Stop and escalate or
   re-plan. A conflict usually means the layer boundary leaked (two layers edit the same lines):
   serialize them, or merge them into one lane. Do not resolve silently.
4. **Re-run CI and gates on every affected upper layer.** GitHub runs `pull_request` workflows for
   every PR in the stack as if it targeted the stack base, so CI re-triggers after the push.
5. **Re-check approvals on the current head.** GitHub keeps approvals across a stack rebase only
   when the diff did not change, even with dismiss-stale enabled. With rulesets such as
   `require_last_push_approval`, a merge-base change can still dismiss an approval even when the
   tree is identical (gh-stack #313, #490). Do not assume an approval survived; read the merge box or
   gate status and re-request from the policy-allowed reviewer — never from the author or the
   orchestrator.

### 2.4 Merge order, requirements, merge queue, and auto-merge scope

- **Bottom-up.** Merging a PR lands that PR **and every unmerged PR below it** as one operation. A
  mid-stack PR cannot merge in isolation. Merging the bottom PR lands only the bottom layer; the next
  unmerged PR is then rebased automatically to target the trunk.
- **Requirements.** Every PR in a stack is evaluated against the stack base's rules (required
  reviews, status checks, CODEOWNERS, scanning). Before a layer merges: **all PRs below it** also
  meet those requirements, the stack has a **linear history**, and the layer meets every branch
  protection rule of the stack base.
- **Auto-merge scope (GitHub).** Enabling auto-merge on a stacked PR applies to the **entire group
  below and including that PR**. So the orchestrator arms auto-merge on a layer only after it has
  verified every layer from the bottom up to and including that layer against merge policy (gates,
  current-head approvals, risk tiers). If any layer in that group is high risk, do not arm
  auto-merge on it or above it. A human approval on a lower layer can complete the conditions for a
  group already armed higher up, so the approval surface must show the armed group.
- **Merge queue.** All PRs in the stack enter in order; if one is removed or ejected, all PRs above
  it are also removed. Per ADR 0095, the queue checks the original PR head for approval, not the
  synthetic queue commit. To keep a stack together the queue lets a merge group exceed its configured
  maximum size by up to 50%; a larger stack waits as one unit for the next group.
- **Bypass.** GitHub allows bypass rules only on the bottom PR, never for the whole stack. Our
  policy: never bypass branch protection; the orchestrator proposes, the host enforces.

### 2.5 After a merge: post-merge transitions

- **Bottom layer merges:** GitHub automatically rebases and retargets the remaining stack. The base
  SHA changes, so our evidence for every remaining layer is stale even if its diff is unchanged.
  Re-run gates on every layer whose commit or base changed, and re-check approvals.
- **Integration check on `main` after every merge:** if it fails, reopen the last merged lane, block
  every dependent lane, and escalate when the fix is not mechanical. Do not merge the next layer
  while `main` is red.
- **When `main` moves ahead** (unrelated merge) or a lower branch changes, the stack becomes
  non-linear: cascading rebase, then re-run checks. Verdicts are stale because the pinned base SHA
  changed.
- **Queue ejection** removes all layers above the ejected one: fix the failing layer, re-gate, and
  re-queue from the bottom up.

---

## 3. Merge authority: orchestrator vs human review

**Principle:** merge is the irreversible step. The **risk tier and the allowed approver are set by
repo policy, not by the author's or the model's judgment.** Two proposed ADRs document this practice
and one pitfall: ADR 0086 added a deterministic risk floor plus tiered approvals, but bases that
tier partly on the author-supplied report and blast-radius review. ADR 0095 replaced those tier and
approval rules: **every new head needs an effective approval from a reviewer the policy allows**, so
a session cannot talk its own change into "no independent review". The pitfall to copy as a rule:
never let the author's report decide the tier or the approver.

### 3.1 Deterministic floor: human approval (high risk)

A PR is high risk at least when any of these holds, read from the **default branch's** policy,
outside the authoring session (ADR 0086/0095):

- It touches **protected paths**: `.github/`, CI scripts, `.claude/`, `CLAUDE.md`, `AGENTS.md`,
  skills that can run code, meta-tests that guard a control, risk-path lists, CODEOWNERS, review
  config.
- It was **not opened by the orchestrator**, or its changed-file list is truncated/incomplete, or
  its title marks a breaking change (`!`), or validation info is missing.
- ADR 0095 adds: **a push invalidates earlier approvals** (approval must be on the current head),
  and an outstanding request-for-changes blocks either route.

**Our additions (policy choices, not from the ADRs):** name explicit protected paths for auth,
secrets, permissions, infrastructure, destructive data migrations, dependency lockfiles, and public
API breaks. ADR 0086 leaves several of these to the blast-radius review; we prefer a deterministic
floor for them.

The risk gate reads the protected-path list and rules from the default branch and runs without
checking out the PR, so a PR cannot edit the rule that judges it. A fresh-context blast-radius
review can add caution and a "for the reviewer" list; after ADR 0095 it is a report, not the
eligibility gate, and it never lowers the path floor.

High risk => **human approval on the current head**. The orchestrator requests review, posts the
gate reasons, and may enable auto-merge after the human approves; the host performs the merge.

### 3.2 Low risk: auto-merge only through the host, only if all hold

1. All required checks pass on the **current head**, including after any rebase.
2. An effective **approval on the current head** by a policy-allowed reviewer independent of the
   author. A bot reviewer (e.g. CodeRabbit) is allowed only if the repo opts in and the change is
   outside protected paths (ADR 0095).
3. Gate verdicts are `accept` on fresh evidence; no open change request; conversations resolved.
4. The merge queue builds the PR on the latest `main` and passes; the commit that lands was tested.
5. The **repo** opted in to low-risk auto-merge. The orchestrator cannot opt itself in, and a
   stacked layer arms auto-merge only for a fully verified group (§2.4).

**Mechanics:** the orchestrator never runs `gh pr merge` (deny rule; its token cannot merge). A
project script enables host auto-merge / merge queue; branch protection and the risk gate do the
rest. This is the "request, never grant" rule expressed in the host.

**Practice references:** Vercel reported (April 2026, via ADR 0086) that an agent reviews and merges
a majority of PRs in its largest monorepo using a classifier of the diff's blast radius. Rewind's
write-up describes the same split with model findings feeding a **deterministic verdict** and a
protected policy file forcing a human for auth, secrets, infra, and governance files. Reject
"auto-merge when model confidence is high" (Grok Bot's guide): confidence is a model output, not a
verifiable gate.

### 3.3 This repo's current stance

- Spec 008 contract: "human review/merge". Prior research: "No auto-merge, no approval grants
  through MCP, no model-authored acceptance criteria without a pinned contract."
- So **phase 1: the orchestrator prepares a review-ready PR; a human approves and merges every PR.**
  Low-risk auto-merge is a later, explicit repo-level opt-in, allowed only after the gates and judges
  are calibrated (false-accept rate measured by backtest), with the protected-path floor in place.
- Policy, gate, and rubric files are themselves high risk. Only a human promotes a new policy or
  rubric version (immutable constitution rule).

---

## 4. Delegation policy: orchestrator itself, workers, helpers

### 4.1 Do it in the orchestrator when

- The step is **control-plane or read-only**, small, and needs the whole goal context: intake, goal
  contract, reading the repo map and gate results, task DAG and lease assignment, writing briefs,
  budget checks, routing feedback, requesting merge, recording memory. Anthropic's guidance: use the
  orchestrator-workers pattern when subtasks cannot be predicted up front; simple or fixed steps
  stay in one agent (prompt chain / routing) because coordination costs exceed the gain.
- **Never edit source in the orchestrator** (existing architecture rule). If a step needs file edits
  or long file reading, that is a delegation trigger.

### 4.2 Delegate one worker when

- Work is **context-heavy** (implementation, multi-file exploration, long test logs), needs
  **isolation** (own worktree/branch), or is a **sequential phase of one change**. One worker owns
  the change **and its tests** — divide by context boundary, not by role. Splitting planner /
  implementer / tester / reviewer into separate agents creates the "telephone game"; Anthropic
  reports multi-agent systems use 3-10x more tokens, and Cognition's default is a single-threaded
  linear agent with shared full context. Those phases share too much context to split.
- The **verifier** is the one split that works: black-box verification needs little context. It is a
  separate fresh-context helper/gate, not the author (`verifier != author`).

### 4.3 Fan out several workers when (all must hold)

1. At least two tasks in the DAG are **ready** (their dependencies are merged).
2. Their **file leases are disjoint**; overlap => serialize.
3. Interfaces are clean (contracts/types agreed in a lower layer), or the work is independent
   research across separate sources.
4. Each has a **self-contained brief** (objective, allowed files, acceptance criteria, verification
   commands, stop conditions, output format) and the shared plan/contract, so workers do not make
   conflicting assumptions (Cognition principle 2).
5. Concurrency and token budgets allow (our default: 2 workers; max 1 helper per worker at a time).

Otherwise run **one** worker. Parallelism buys throughput and coverage, not safety, and costs 3-10x
tokens.

### 4.4 Helpers

Read-only leaves: explore code, web research, visual check, run tests, judge. They cannot edit and
cannot delegate. Depth stays at 3 levels (orchestrator -> worker -> helper). The judge runs in a fresh
context, ideally on a different model family, with the non-mutation witness (spec 014).

### 4.5 Escalate to the human — deterministic triggers

Escalation is a state (`awaiting_human`), not an abort: keep the worktree and progress, ask a
concrete question with 2-3 options and a recommendation, record the answer, resume. A tool action's
approval level (e.g. the 0-3 command-tier model: 0 safe, 1 caution, 2-3 approval required) is a
different scale from merge risk tiers in §3.

- Gate rejects twice (`judge-plan` round 2 etc.) or the worker reports `BLOCKED`.
- Goal ambiguity, conflicting requirements, or feedback that changes scope/acceptance.
- Any change to protected paths or the policy/gates; any destructive, money-spending, or
  outward-facing action.
- A tool action at approval level 2-3: secrets/credentials, `rm -rf`, `sudo`, force-push to a shared
  branch, deleting data/branches, publishing, deploying; or wildcard/out-of-lease edits. Require
  explicit approval through the approval ledger; never auto-grant (Claude Code's permission modes and
  PreToolUse deny hooks are a harness-level enforcement model).
- Cascade rebase conflict that cannot be resolved mechanically; two lanes need the same file.
- Retry cap or budget exhausted; worker wants to skip or weaken a test or check.
- **Anything not covered by policy:** default = escalate with the closest rule and a
  recommendation. Never guess silently; never stall with no question.

---

## 5. One-page decision table

| Situation | Default rule |
|---|---|
| No dependency on unmerged work | Branch from `main` at pinned SHA. |
| Depends on one unmerged PR chain | Stack on top only if real dependency + different concern + parent gated + small layer + within cap. |
| Depends on two or more unmerged PRs | DAG: block F until all parents merge; or temporary integration base + draft PR, rebased with `--onto` later. |
| Feedback or failing check on any PR | Route to the owning lane, fix there, re-gate; stack: fix owning layer and cascade rebase up. |
| Rebase conflict in cascade | Stop, escalate/re-plan (lease overlap or wrong layer boundary). |
| Bottom PR merges | Remaining stack auto-retargets; base SHA changes => re-gate every remaining layer; run integration check on `main`. |
| `main` integration check fails | Reopen last merged lane, block dependents, escalate if not mechanical. |
| Auto-merge on a stacked layer | Arm only if every layer from the bottom up to it passes policy; any high-risk layer in the group => no auto-merge. |
| Low-risk PR, all checks + current-head approval + repo opted in | Request host auto-merge / merge queue; orchestrator never merges directly. |
| Protected path / policy file / high risk / missing eligibility info | Human approval on the current head. |
| Ready DAG nodes, disjoint leases, self-contained briefs, budget left | Fan out (<= concurrency cap). |
| Sequential phases of one change, or tightly coupled files | One worker. |
| Scope, acceptance, risk tier, approval, merge, escalation answer | Never delegated. |
| Unknown case | Escalate with recommendation. |

---

## 6. What to put in spec 016 (policy file fields)

Put these in a protected, versioned policy file read from the default branch — not in a prompt.
These fields are our proposal, not copied from the ADRs:

- `base`: default ref `main`, pinned SHA per run.
- `stack`: `{enabled, max_depth, require_parent_gate, linear_only}`.
- `protected_paths`: mirrored in CODEOWNERS; the risk gate reads it from the default branch.
- `approval`: `{high: human, low: policy_allowed_independent_reviewer, current_head_only: true}`.
- `delegation`: `{max_parallel_workers, max_helpers_per_worker, token_budget_per_lane}`.
- `retries`: plan/PR retry cap before escalation.
- `merge`: `{auto_merge_low: false (phase 1), merge_queue: true, merge_method}`.
- `escalation_triggers`: the §4.5 list.
- Enforcement: harness permission modes/sandbox + PreToolUse hook + approval ledger + host ruleset
  (required checks, CODEOWNERS, merge queue). The prompt only explains the policy.

**Next step:** write `specs/016-outer-layer-orchestration/` with these rules as requirements, and
measure with the backtest eval (replay human-merged PRs; count false accepts) before enabling any
auto-merge tier.

---

## 7. Open questions

1. Host portability: GitHub stacked PRs are verified here; other hosts need an adapter preserving the
   four invariants: linear stack, bottom-up merge, current-head approval, protected policy read from
   the default branch.
2. Which exact paths are protected in this repo without blocking docs-only work?
3. Does low-risk auto-merge ever turn on here? Decide only after judge calibration and backtest.
4. Both merge-authority ADRs are proposed; Vercel/Rewind details are second-hand via ADR 0086.
   Fetch the primary write-ups if we cite them in a spec.

---

## 8. Sources (accessed 2026-12-18)

Primary:
- GitHub Docs — About stacked pull requests: https://docs.github.com/en/pull-requests/get-started/about-stacked-prs
- GitHub Docs — Stack code changes in pull requests (tutorial): https://docs.github.com/en/pull-requests/tutorials/stack-code-changes-in-pull-requests
- GitHub Docs — Reviewing stacked pull requests: https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/reviewing-stacked-pull-requests
- GitHub Docs — Merging stacked pull requests: https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/merging-stacked-pull-requests
- GitHub Docs — Stacked pull requests reference (rules, CI, rebasing, auto-merge): https://docs.github.com/en/pull-requests/reference/stacked-pull-requests
- northMES ADR 0086 (proposed) — Risk-tiered review and merge of agent pull requests: https://github.com/northMES/northmes/blob/main/docs/adr/0086-risk-tiered-review-and-merge-of-agent-pull-requests.md
- northMES ADR 0095 (proposed) — Current head approval for every agent pull request: https://github.com/northMES/northmes/blob/main/docs/adr/0095-current-head-approval-for-every-agent-pull-request.md
- Anthropic — Building multi-agent systems: when and how to use them: https://claude.com/resources/articles/building-multi-agent-systems-when-and-how-to-use-them
- Anthropic — Building effective agents: https://www.anthropic.com/research/building-effective-agents
- Cognition — Don't Build Multi-Agents: https://cognition.com/blog/dont-build-multi-agents
- Claude Code Docs — Choose a permission mode: https://code.claude.com/docs/en/permission-modes
- Claude Code Docs — Configure permissions (hooks): https://code.claude.com/docs/en/permissions
- gh-stack discussion #313 (rebase dismisses downstream approvals): https://github.com/github/gh-stack/discussions/313
- gh-stack discussion #490 (atomic stack merge + merge-base approval rules): https://github.com/github/gh-stack/discussions/490

Secondary:
- Manually maintained "Exec Approval" 0-3 command risk tiers (example): https://docs.skimpyclaw.xyz/guide/exec-approval.html

Repo ground truth:
- `specs/008-declarative-swe-workflow/spec.md` (vocabulary, contract)
- `specs/014-enforcement-and-core-invariants/spec.md` (core invariants, verifier != author, human at irreversible step)
- `packages/adaptive-workflow/` (evidence staleness, acceptance, delegation policy)
- `docs/research/2026-11-23-outer-layer-vs-mausbot-grokbot-antigravity.md` (approval ledger, no auto-merge by confidence)
- `docs/research/2026-12-15-agent-hierarchy-and-parallel-fanout.md` (depth 3, fan-out point)
