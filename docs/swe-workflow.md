# swe-workflow — inner-loop workflow plug-in

`swe-workflow` is the first worker profile of the outer loop. It is standalone: it works in any
git repository without `harness-manager`, has its own repo at
`/Users/dangtruongan/study/swe-workflow` ([Unheat/swe-workflow](https://github.com/Unheat/swe-workflow)),
and has a 1-line curl installer. Never mix SWE workflow prompt templates into other tools.

## Workspace assets

- Skills (active): `.agents/skills/swe-workflow/SKILL.md`, `.agents/skills/judge-plan/`,
  `.agents/skills/judge-pr/`; `f2p-protocol` is dormant at `.agents/dormant/f2p-protocol/SKILL.md`
- Outer-loop research helper skill (dormant source; install copies it into the project's skills):
  `.agents/dormant/research/SKILL.md`
- Subagent prompts: `.agent/agents/judge-plan.md`, `.agent/agents/judge-pr.md`,
  `.agent/agents/sdd-worker.md` (compatibility leaf)
- Evals: `eval/judge-plan/`, `eval/judge-pr/`
- Prompt wiring tests: `tests/test_workflow_prompts.py`

## Workflow Routing (`swe-workflow`)

- *Small/Trivial Tasks* (1-file typo, quick question, simple inspection): Execute immediately and
  conversationally using standard default harness tools without extra ceremony.
- *Non-Trivial Tasks* (feature implementation, multi-file bugfixes, PR deliverables): Invoke the
  `swe-workflow` skill. This activates the disciplined 4-step pipeline (F2P Red Test -> Plan &
  `judge-plan` -> Implementation -> `judge-pr` -> Draft PR) while keeping the lead engineer
  hands-on.

## Judge Evals

Before claiming a judge calibrated, run at least 10 distinct cases per judge on a real model with
the deployed prompt. Include valid, invalid, borderline and adversarial variants; measure
false accepts and false rejects. Freeze labels before running; no cherry-picking easy wins.
Smoke runs are not calibration.

## Product vs. Development

Develop this repository using the normal/default harness process; do not activate or require the
SWE workflow being built here. Its main-agent/judge lifecycle is a product for other repositories,
tested only in explicit evals/fixtures. Consumer projects keep their docs/skill conventions in
their own `AGENTS.md`, not the reusable core.
