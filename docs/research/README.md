# Research Notes

Durable research findings for this repository.

## Rules

- One note per research question. Path: `docs/research/YYYY-MM-DD-<topic>.md`.
- Every note starts with: **Research date**, **Question**, **Status** (`verified` / `partial` / `open`), **TL;DR**.
- Separate what the source states from what we infer. Mark unverified claims as open questions.
- List primary sources at the end with the date they were accessed.
- `scratch/` is raw work-in-progress only. Move a note here when the findings are stable.
- Add every new note to the index below.

## Index

| Date | Note | Question | Status |
|---|---|---|---|
| 2026-11-23 | [Outer layer vs. MausBot / Grok Bot / Antigravity](./2026-11-23-outer-layer-vs-mausbot-grokbot-antigravity.md) | Do these products solve our outer layer? What is missing? | verified |
| 2026-12-02 | [100x-engineer-skill vs. our pipeline](./2026-12-02-100x-engineer-skill-vs-our-pipeline.md) | Where does 100x sit against our inner and outer loops? | verified |
| 2026-12-15 | [Agent hierarchy and parallel fan-out](./2026-12-15-agent-hierarchy-and-parallel-fanout.md) | Do Claude Duet, MausBot and Antigravity have bot → subagent hierarchies? How does depth and parallel spawn work? | partial (Antigravity concurrency numbers not published) |
| 2026-12-18 | [Outer-layer policy: branches, stacks, delegation, merge authority](./2026-12-18-outer-layer-branch-stack-delegation-policy.md) | What rules should the orchestrator follow for branch bases, PR stacks, delegation, escalation, and merge authority? | partial (merge-authority ADRs are proposed; Vercel/Rewind second-hand) |
| 2026-12-19 | [Worker session depth and dispatch transports](./2026-12-19-worker-session-depth-and-transports.md) | How does a lane worker run an inner workflow that needs its own subagents when a harness caps nesting? | partial (Freebuff CLI code lane verified 2026-12-22, no worker subagent tool; Muse second-hand; other harness limits untested) |
| 2026-12-24 | [Capy thread, Captain and subagent mapping for the outer loop](./2026-12-24-capy-thread-captain-orchestration.md) | How does Capy's native Captain -> crew thread -> subagent hierarchy map to the outer-loop binding and setup? | partial (official docs read 2026-12-24; binding and setup skill dry-run tested; no live Capy run) |
