# Worker session depth and dispatch transports

**Research date**: 2026-12-19
**Question**: How does a lane worker run an inner workflow that needs its own subagents when a
harness caps nesting?
**Status**: partial (Freebuff and Muse first-hand; other harness limits untested)
**TL;DR**: A lane worker must be a fresh top-level agent session (`session` transport), not a
subagent. Depth is orchestrator -> worker session -> inner subagents (read-only leaves). A harness
that already exposes top-level agents with their own machine can use the `account` transport. Muse
is the known example; the Freebuff cap is one subagent level, so `swe-workflow` judges cannot be
spawned from a subagent.

## Evidence

### Depth requirement

The inner workflow (`swe-workflow`) runs `judge-plan` and `judge-pr` as fresh-context helpers, and
may use explorer/researcher leaves. If a lane worker is a subagent, the harness must allow a
subagent to start its own subagents. If it does not, the worker cannot run the inner workflow with
its gates. A subagent also shares the parent session history, which weakens the fresh-context rule
for gates and judges.

Depth is therefore three levels: outer orchestrator -> worker session -> inner subagents. Inner
subagents are read-only leaves.

### First-hand observations (this machine, 2026-12-19)

- Freebuff caps subagents at one level: a subagent cannot start a subagent. So a lane worker
  spawned as a Freebuff subagent cannot start `swe-workflow` judges. Workaround: open the worker as
  a new top-level session (in the adapter, a headless session).
- Codex CLI works headless: `codex exec --sandbox read-only "<prompt>"` returns the final message
  on stdout. Model `gpt-6.1-sol`. This fits the `session` transport shape (one fresh process per
  lane).
- Claude CLI login is expired (`claude -p` fails auth). The local gateway at `127.0.0.1:20128`
  returns no connection. Neither is usable as a second transport yet.

### Muse (from repo notes, not re-verified)

Muse `muse-ai-coding-agent-team` accounts are already top-level agents with their own machine,
skills, MCP, memory and subagents. A lane can be dispatched to an account without inventing a new
session mechanism. That is the `account` transport. It is a deployment transport; the eval runners
stay headless CLI/HTTP.

## Transports

| Transport | How a lane worker runs | Notes |
|---|---|---|
| `subagent` | Fresh subagent in the orchestrator session | Fits depth 2 only; helper use, not a full worker under a 1-level cap |
| `session` | Fresh top-level agent session, started headless in its own process | Default worker transport for eval runners and single-machine harnesses |
| `account` | Pre-existing top-level agent (own machine, skills, MCP, memory, subagents) | Fleet/remote deployment (for example Muse) |
| `inline` | Same session as the orchestrator | Cheap single-lane fallback only; never claim an independent judge |

The transport is an adapter detail. Briefs, gates, verdicts and the orchestrator core stay the same.

## Open questions

- Which other harnesses cap subagent nesting, and at what level?
- How to start a headless top-level Freebuff session from a runner, with its own context and no
  shared history? Not tested yet.
- Can the `account` transport report events and evidence in the same schema as `session`?

## Sources

- Freebuff session tests in this workspace, 2026-12-19 (subagent depth cap; Codex CLI run; Claude
  CLI auth error; local gateway check).
- Repo notes: `specs/016-outer-layer-orchestration/spec.md`,
  `docs/research/2026-12-15-agent-hierarchy-and-parallel-fanout.md`,
  `docs/research/2026-12-18-outer-layer-branch-stack-delegation-policy.md` (Muse fleet), accessed
  2026-12-19.
