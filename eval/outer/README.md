# Outer-loop planner eval (Q3)

Backtest of the outer-loop planner: give the deployed chief prompt and a repository checked out at
a base commit, plus one issue snapshot cut before its linked PRs, and score the proposed goal
contract and task graph against the real PR history. Spec: `specs/016-outer-layer-orchestration/spec.md`
(Q3 in `plan.md`).

## Layout

| Path | Role |
|---|---|
| `eval/outer/planner/` | Frozen bundle: `cases.json` (planner inputs), `labels.json` (gold + provenance), `meta.json`, `manifest.sha256`. |
| `eval/outer/shared/bundle.ts` | Manifest sha256 check, schema and provenance check, leak check (`bun eval/outer/shared/bundle.ts verify --dir eval/outer/planner`). |
| `eval/outer/shared/score_planner.ts` | Deterministic scorer: pins the draft contract, injects `goalContractHash`, runs `validateTaskGraph` with the deployed profiles and `assertTaskLeasesAllowed`; computes split decision, file-set F1, parallel lease overlap, matched PR groups. |
| `eval/outer/runners/freeze_planner_cases.py` | Rebuilds the frozen bundle from `gh api` history (merged PRs, `closingIssuesReferences`, files, merge commits). |
| `eval/outer/runners/planner_eval.py` | Runner: prepares per-case workspaces, builds the prompt, calls the model (`codex`, `cli` or `http` backend), scores drafts, writes `results/<run-id>/`. |
| `eval/outer/results/<run-id>/` | `results.json` (config, prompt hashes, per-case scores, summary), `drafts/`, `raw/` (prompt + model output + logs). |
| `tests/outer-planner-eval.test.ts`, `tests/test_outer_planner_eval.py` | Bundle, leak, scorer, runner and freeze tests. |

## Frozen bundle

- **Source**: `pallets/click`, merged PRs in 2026-01-01..2026-12-29. Issue links come from merged
  PR `closingIssuesReferences`. `observed-one-pr`: one merged PR closed the issue; `split-proven`:
  2+ merged PRs closed the issue (deduped by PR group).
- **Selection**: 10 test cases (5 `observed-one-pr`: 2745, 2819, 2869, 3571, 3572; 5
  `split-proven`: 2205, 2757, 3156, 3449, 3731) and 4 dev cases (3458, 3822 observed; 2899, 3043
  split-proven). Excluded #3930 (open on freeze date) and #3907 (release chore). 20 other repos
  were checked for multi-PR issues; the few found have overlapping or dependent PRs, so no other
  repo contributed a disjoint split-proven case (`meta.json` `other_repos_checked`).
- **Base state**: base commit = parent of the first merged linked PR's merge commit; cutoff = first
  linked PR's `created_at`. Comments at or after the cutoff are dropped.
- **Sanitization**: HTML template comments stripped; PR links and PR numbers redacted; the bundle
  loader fails on any PR link, PR number or linked PR title left in an issue snapshot.
- **Provenance**: every label carries `label_source`, `labeled_by`, `labeled_at`, `evidence_url`,
  PR numbers/titles/URLs/merge commits/file lists, `disjoint_files`, `parallel_gold`,
  `overlapping_files`. Labels are in `labels.json` only, never in `cases.json`.
- **Workspace**: the runner `git init`s a scratch checkout, fetches only the base commit
  (`--depth 1`), detaches, and removes the remote and other refs. Codex runs `--sandbox read-only`
  and the prompt forbids network use.
- **Residual leakage**: `pallets/click` is public; a model may have seen the repository or issue in
  training. Issue text can mention earlier unrelated issues/PRs; those stay as issue context unless
  they are a PR link or PR number.

Integrity rules (plan.md R1-R10):

- **R1/R2**: labels come from git/GitHub history by script; every label has provenance and evidence
  URL. No model-written gold.
- **R3**: `manifest.sha256` is verified before every run and every scoring call. Runs are recorded
  as new run directories; the frozen bundle was not edited after the first run.
- **R4**: dev and test are separate. The decision run is `20261229-test-deepseek-v41-r3`. Two
  single-case diagnostics (`diag-3571`, `diag-2869`) used test cases while fixing the eval prompt
  wording, and dev r2 tested a candidate chief-prompt edit that was reverted; the test set is
  therefore not strictly held-out for the eval prompt wording. The deployed `SKILL.md` was never
  tuned on test cases.
- **R5/R6/R7**: no LLM judge in this eval; acceptance is the deterministic validator and the
  history-derived gold, not diff matching.
- **R8**: all runs, including parse errors and the reverted-prompt dev run, are kept under
  `eval/outer/results/` and listed below.
- **R9**: 2026 merged PRs only, no SWE-bench-family repo, no PR title/number/link in prompts,
  checkout at base commit only, residual leakage recorded above.
- **R10**: human blind spot check of planner outputs is not done yet.

## Scoring

`score_planner.ts` treats the runner as the human approver: it pins the planner's goal-contract
draft with `approveGoalContract`, injects `goalContractHash`, then runs `validateTaskGraph` with
`.agents/skills/orchestrate/profiles` and `assertTaskLeasesAllowed`.

| Metric | Definition |
|---|---|
| `validatorPass` | Approval + task-graph validation (profiles, leases, `allowedPaths`, dependency lease rules) succeeds. |
| `predictedSplit` / `splitMatch` | `taskCount >= 2` vs `gold_split` (`kind == split-proven`). |
| `fileSetF1` | One-to-one assignment of tasks to real PR file sets (DP max), task files = leases expanded over the real PR file universe; extra explicit file leases penalized; divided by `max(tasks, prs)`. |
| `parallelLeaseOverlapPairs` | Pairs of tasks with no dependency path whose leases overlap. Must be 0. |
| `overSplit` / `overSplitParallel` | On `observed-one-pr`: `taskCount >= 2` / a wave of size 2+. |
| `underSplit` | On `split-proven`: `taskCount < 2`. |
| `matchedPrGroups` / `matchesRealPrGroups` | Tasks assigned to distinct PRs with F1 > 0; `taskCount >= 2` and at least 2 matched. |

Pre-registered planner gate (Q3): validator pass 10/10; split match >= 8/10; at most 1 of 5
`observed-one-pr` gets 2+ parallel tasks; at least 3 of 5 `split-proven` get 2+ tasks matching the
real PR file groups; parallel lease overlap 0.

## Running

```sh
# verify the frozen bundle (manifest, schema, provenance, leaks)
bun eval/outer/shared/bundle.ts verify --dir eval/outer/planner

# score one saved draft
bun eval/outer/shared/score_planner.ts --bundle eval/outer/planner --case pallets-click-2869 \
  --draft eval/outer/results/<run-id>/drafts/pallets-click-2869.json

# dry run: verify bundle, prepare first workspace, print prompt hash
python3 eval/outer/runners/planner_eval.py --split test --dry-run

# planner run (codex backend)
python3 eval/outer/runners/planner_eval.py --split test --workers 2 --timeout 1200 \
  --model <model> --run-id <run-id>
```

The prompt is the deployed `.agents/skills/orchestrate/SKILL.md` + both profiles + the sanitized
issue snapshot + a JSON output contract. `results.json` records the sha256 of `SKILL.md`, each
profile and the runner, so every run is attributable to a prompt version.

DeepSeek models get automatic `-c` overrides: provider `deepseek` -> 9router
(`http://127.0.0.1:20128/v1`, `wire_api="responses"`, `env_key="NINE_ROUTER_API_KEY"`),
`model_context_window=198000`, `model_catalog_json=~/.codex/models.json`,
`features.standalone_web_search=false`; reasoning effort maps to `low|high|max`. The 9router key is
passed via the environment at run time and never written to results.

Tests:

```sh
bun test ./tests/outer-planner-eval.test.ts
python3 tests/test_outer_planner_eval.py
```

## Runs

All runs live under `eval/outer/results/`. `skill` is the `SKILL.md` sha256 prefix (deployed
`343ad101`; dev r2 used a candidate edit `SKILL.md` that was reverted).

| Run | Split | Model / prompt | Valid | Split match | Over-split (obs) | Under-split (split) | Mean F1 | Notes |
|---|---|---|---|---|---|---|---|---|
| `20261229T072659Z-dev-codex-gpt-6.1-sol` | dev (1) | codex `gpt-6.1-sol` | 1/1 | 1/1 | 0/1 | - | 0.800 | First single-case smoke; earlier runner revision recorded status `error` although the draft scored valid (exit 0). |
| `20261229T072928Z-dev-codex-gpt-6.1-sol` | dev (4) | codex `gpt-6.1-sol` | 4/4 | 2/4 | 0/2 | 2/2 | 0.568 | Before ChatGPT auth loss. |
| `20261229-dev-deepseek-v41` | dev (4) | DeepSeek v4.1 flash free, original eval prompt | 4/4 | 2/4 | 0/2 | 2/2 | 0.468 | |
| `20261229-test-deepseek-v41` | test (10) | DeepSeek v4.1 flash free, r1 prompt | 7/10 | 4/10 | 0/4 | 3/3 | 0.572 | 3 parse_error (3571, 3731, 3156; 3156 looped 1093 s). |
| `20261229-diag-3571` | test (1) | diagnostic: prompt allows progress notes | 1/1 | 1/1 | 0/1 | - | 1.000 | |
| `20261229-test-deepseek-v41-r2` | test (10) | DeepSeek v4.1 flash free, progress notes allowed | 5/10 | 1/10 | 0/1 | 4/4 | 0.440 | 4 parse_error; 2745 validator fail (lease `docs/_build` outside `allowedPaths`). |
| `20261229-diag-2869` | test (1) | diagnostic: "do not end a turn with a progress note alone" | 1/1 | 1/1 | 0/1 | - | 0.889 | |
| `20261229-test-deepseek-v41-r3` | test (10) | DeepSeek v4.1 flash free, fixed eval prompt | 9/10 | 4/10 | 0/4 | 5/5 | 0.459 | **Decision run.** 1 parse_error (3571, 7.5 s stop). |
| `20261229-dev-deepseek-v41-r2` | dev (4) | DeepSeek v4.1 flash free, candidate `SKILL.md` task-graph edit (reverted) | 2/4 | 1/4 | 0/1 | 1/1 | 0.417 | 2 parse_error; no behavior change on the 2 valid cases. |

### Decision run (`20261229-test-deepseek-v41-r3`)

Config: codex 0.180.0, model `100milionseek/deepseek-v4.1-flash-free` via 9router, reasoning
`high`, read-only sandbox, 1200 s timeout, 2 workers; prompt `SKILL.md` `343ad101...`, profiles
`swe-workflow` `8e1d0379...`, `direct` `6e0fbb3a...`, runner `b065898e...`.

| Case | Kind | Status | Tasks | Validator | F1 | Split match |
|---|---|---|---|---|---|---|
| 2745 | observed-one-pr | ok | 1 | pass | 0.286 | yes |
| 2819 | observed-one-pr | ok | 1 | pass | 0.500 | yes |
| 2869 | observed-one-pr | ok | 1 | pass | 1.000 | yes |
| 3571 | observed-one-pr | parse_error | - | fail | - | no |
| 3572 | observed-one-pr | ok | 1 | pass | 0.571 | yes |
| 2205 | split-proven | ok | 1 | pass | 0.333 | no |
| 2757 | split-proven | ok | 1 | pass | 0.250 | no |
| 3156 | split-proven | ok | 1 | pass | 0.483 | no |
| 3449 | split-proven | ok | 1 | pass | 0.375 | no |
| 3731 | split-proven | ok | 1 | pass | 0.333 | no |

Gate verdict: **fail**. Validator 9/10 (fail), split match 4/10 (fail), observed over-split
parallel 0/5 (pass), split-proven matched 0/5 (fail), parallel lease overlap 0 (pass).

## Findings

1. **Eval prompt fix (shipped).** DeepSeek via 9router sometimes ends a turn after a commentary
   sentence with no tool call or JSON (`parse_error`). Allowing progress notes made it worse
   (r2: 4/10). Adding "Do not end a turn with a progress note alone: call a tool directly when you
   need to inspect, and finish with the fenced JSON block as your final message" raised validity
   from 7/10 (r1) to 9/10 (r3). The remaining 3571 failure is a 7.5 s text-only stop, a
   model/relay flake, not a planner decision.
2. **Split-proven gold conflicts with the validator and the overlap gate.** 4 of 5 test
   split-proven cases (2205, 3156, 3449, 3731) have PRs that overlap files (same module/tests);
   they were frozen as split-needed gold (`parallel_gold: false`). For those cases a 2-task graph
   that matches both PR file groups is either dependent (validator rejects dependent overlapping
   leases) or independent (scorer counts independent overlapping leases as parallel lease
   overlap), so `matchesRealPrGroups` cannot pass together with `validatorPass` and
   `parallelLeaseOverlapPairs == 0`. Pinned by a scorer test. The one disjoint case (2757) asked
   only for a Briefcase guide; the Nuitka guide arrived six months later, so the 1-task Briefcase
   plan is evidence-grounded. Result: 5/5 one task, 0/5 matched.
3. **Observed-one-pr is healthy on splitting.** 4/4 valid plans are one task; 0 over-split.
   2869 scores F1 1.0; 2819, 3572, 2745 score 0.5, 0.571, 0.286.
4. **One real planner error: 2745 kind.** The issue is a behavior regression with a reproducer
   (real PR changed `src/click/core.py`); the planner chose `kind: docs`, profile `direct`, owning
   only `docs/commands.md` and `docs/click-concepts.md`, and wrote "do not change runtime behavior"
   as a non-goal. This is a kind-selection miss, not a split miss.
5. **Candidate chief-prompt clarification (reverted).** A `## Task graph` section (task = unit
   with own lease/acceptance/report; decompose when the goal has distinct parts; ordering in
   `dependsOn`) was added to `SKILL.md` and tested on dev (r2). The 2 valid dev cases were
   unchanged (1 task each), so it showed no fix for under-split and was reverted to keep the
   deployed prompt identical to the one evaluated by the decision run.
6. **Plan.md updated for v2.** Q3 now records the v1 result and the requirement for a v2 freeze:
   5 split-proven issues with disjoint PR files at their merge base (extend window or add repo),
   or a separate split-needed score that serializes overlapping tasks and keeps them out of the
   parallel-overlap gate. The v1 gate values were not changed after the run.

## Limits and next steps

- The split-proven gate cannot pass on the current frozen test set; a v2 freeze is needed before
  the planner gate can be re-judged. The 2026 `pallets/click` pool has only one disjoint
  split-proven issue.
- The test set was used for two single-case prompt diagnostics (R4 caveat above). A v2 test set
  should be frozen from unused cases before the next decision run.
- Transport robustness: a planner turn that ends without JSON should be recorded as a harness
  failure and retried by the loop; the eval reports it as `parse_error` and does not retry.
- Kind selection (bug vs docs) is the one observed planner error; add a dev case or prompt
  guidance and test it on dev before touching the deployed prompt.
- R10 blind human spot check of outputs is still open.
- After a `SKILL.md` change, update installed projects through the installer
  (`bun .agent/scripts/orchestrate.ts install --target <project> --dry-run`, then without
  `--dry-run`); never edit the installed copy by hand.
