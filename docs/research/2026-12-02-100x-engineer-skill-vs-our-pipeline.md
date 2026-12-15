# 100x-engineer-skill vs. our pipeline

Source: <https://github.com/DeadInternetStudios/100x-engineer-skill> (v0.1.4 pinned release; MIT).
Read for this note: `README.md`, `docs/pipeline.md`, `docs/verification.md`, `docs/install.md`,
`docs/design.md`, `skills/100x/SKILL.md`. Evaluated 2026-12-02.

Our side of the comparison: `swe-workflow` (inner, shipped as prompts), `orchestrate <goal>`
(outer, vocabulary in 008, no spec), judges (`judge-plan`, `judge-pr`), and the core invariants
in `specs/014-enforcement-and-core-invariants/spec.md`.

## 0. TL;DR

**100x is an inner-layer pipeline with a supervised run queue on top.** It is not a single-lane
worker run in every mode, and it is not our outer loop either.

Default mode is one brief, one workspace, one thread. **`/100x-overnight` over several briefs adds
real supervision** (corrected 2026-12-02 after reading `skills/100x-overnight/SKILL.md`):
`100x night start --brief ... --parallel N` creates one folder per brief, `100x night next --json`
hands out work under a concurrency cap (default 2), completion is detected from each project's own
files, a stalled child is retried once and then `100x night block <slug> "<reason>"`, and
`100x night end` produces a ranking. That is a queue + dispatcher + terminal states — the
supervisor half of L0.

It is still not our outer layer, because the half it lacks is the half that defines ours for a
**shared repo**:

1. **No task graph.** The queue is a list of briefs the owner wrote, not a DAG derived from gaps
   against a goal. `night next` is FIFO-ish, not topological, and nothing decides what work should
   exist.
2. **No lane isolation in one repo.** Each brief gets its *own folder* (`<project>-v2`, …), so two
   lanes never touch the same files. No worktree, no branch per lane, no file lease — and therefore
   nothing to serialize and no `Gap 2` merge-divergence problem to solve. It is a portfolio of
   independent artifacts, not concurrent changes to one codebase.
3. **No fan-in.** The end of a night is a *ranking*: the owner opens the best one. Losers are
   discarded, never integrated. There is no merge order, no post-merge integration pass, no
   re-validation of an earlier lane.

Their own doc is honest about maturity: the multi-child night is listed as **unproven** ("a real
night of several children in one app" was never run), and `variants.parallel` is "opt in and has
not been run end to end". And it never pushes and never deploys to production, so there is no merge
step by design (`docs/design.md`: it "drops pstack's PR endings").

Naming it precisely: **inner loop + portfolio supervisor** — L0-shaped supervision over units that
are deliberately isolated from each other. Autonomy is not the same axis as orchestration scope:
a single unattended run is still one worker, however many hours it runs.

Correct placement in our vocabulary: **inner loop, with a better finish than ours at the
"did the evidence really happen" seam.**

## 1. What it is

Two parts, one install:

- **13 skills** (Agent Skills-spec folders, each standalone) — `100x` plus modes
  (`100x-mockup`, `-overnight`, `-wrapup`, `-solo`, `-judge`, `-grind`, `-status`, `-continue`,
  `-report`, `-adhd`, `-setup`, `-bakeoff`) and a companion `unslop-text`.
- **One CLI** (`100x`, Node 22+) that does what a prompt cannot: clock, Playwright screenshots,
  judge dispatch, evidence verification, report generation. State in `~/.100x` (global) and
  `<project>/.100x` (per run); the property ledger in `<project>/verify/ledger.tsv`.

Eight stages, all in one thread:

| # | Stage | What it does |
|---|---|---|
| 0 | Open | Rewrites your one-line brief into a ~1000-word prompt: goal, rules, riskiest unknown, per-ask proof, scope, moment, the one thing that must not break. `100x prompt check`. |
| 1 | Core | Builds only the riskiest slice, scores it, may pivot twice, may stop cheaply. |
| 2 | Build | First full version + quick check. |
| 3 | Depth | Top predicted next asks, each behind one seam with a cut hint. |
| 4 | Polish | Three passes, screenshot-measured, a fresh judge per pass that must be answered. |
| 5 | Must not break | One hard test of the thing that matters (money math, resolution scaling, …). |
| 6 | Review | A different model, up to 5 rounds, "is this ready to ship, be brutal"; every finding gets accept/reject/defer with a reason. |
| 7 | Ship | Preview only, never production. |
| 8 | Finish | `100x finish` refuses unevidenced claims, writes `REPORT.html`. |

Its strongest single idea is **formal verification of blocks**, not of the app: six property kinds
per block (state, transitions, preconditions, postconditions, invariants, liveness) checked by a
dependency-free explicit-state checker that calls your real functions; levels recorded honestly as
`exhaustive` / `bounded` / `sampled`; a ledger row is `holds` only if it is green, current, **and
has failed once on a planted bug** (`unproven` otherwise); `covers_hash` makes a row `stale` when
the covered code changes; `verify mutate` plants single-edit defects in copies and reports how many
the check noticed.

## 2. How to use it

```bash
# 1. install (pinned release, checksum first — do not use a floating npx)
curl -fsSLO https://github.com/DeadInternetStudios/100x-engineer-skill/releases/download/v0.1.4/100x-engineer-skill-0.1.4.tgz &&
echo "0872d58759c8a35a2f662f22a5b429270147b00e92e0f84fbf7ac285fbb424ef  100x-engineer-skill-0.1.4.tgz" | shasum -a 256 -c - &&
npm install -g ./100x-engineer-skill-0.1.4.tgz && 100x install

100x doctor            # verify links + install
100x browsers          # Playwright, if missing
```

`100x install` links skills into `~/.agents/skills` (Cursor and Pi read it), and `--also claude,codex,opencode`
links them where those apps read. Any other app: `--also-dir <folder>`. Then in the agent:

```
/100x-setup            # one question: your plan → which model builds, which judges (Codex: $100x-setup, Pi: /skill:100x-setup)
/100x a tip splitter that handles cents exactly
/100x-overnight 3 versions of a farming game, for 8 hours, max 3 subagents
```

Number phrases are the only words that change the run: `3 versions`, `for 10 hours` / `until 6am`,
`5 rounds of judging`, `max N subagents`, and `no verification` (removes work). Control surface:
`/100x-status` (≤6 lines), `/100x-continue` (resume after a usage limit, from `.100x/STATE.md`),
`/100x-report` (gallery), `/100x-judge`, `/100x-grind` (review→fix→review until green, max 15 rounds),
`/100x-mockup` (~15 min, UNREVIEWED), `/100x-wrapup` (deadline), `/100x-solo` (one model, self-judged
and labelled), `/100x-bakeoff` (A/B its own value).

Artifacts you keep: `.100x/REPORT.html` + `REPORT.md`, `verify/ledger.tsv` / `history.tsv`,
`.100x/decisions.tsv` (append-only `ts phase decision why evidence result`), per-stage screenshot
dirs and git tags `100x/*`.

Cost: a normal run is hours and a large slice of a plan; `100x config preset lite --global` cuts
the polish/review rounds. Its own docs say it is not for one-line fixes or questions — and its
Stage 0 says so too (a small edit gets made, checked once, committed, replied in three lines).

## 3. Capability matrix

Legend: ✅ present, ◐ partial / prompt-level / spec-only, ❌ absent.

| Capability | 100x | Ours |
|---|---|---|
| Brief → explicit asks, each with a stated proof | ✅ Stage 0 prompt + `prompt check` | ◐ one `decisive-test` per plan |
| De-risk before building everything | ✅ Core stage, scored, may pivot or stop | ❌ |
| Fail-first evidence required | ✅ red file + `verify mutate` + `unproven` state | ◐ F2P required, not machine-checked |
| Plan gate before code | ❌ | ✅ `judge-plan` (4 criteria) |
| Independent reviewer, different model | ✅ stage 6, up to 5 rounds, triage with reasons | ✅ `judge-pr` (model usually optional) |
| Reviewer independence *provable* (fresh context + non-mutation + held-out + calibration) | ❌ | ◐ spec 014 |
| Evidence computed, not narrated | ✅ `finish` refuses typed numbers, stale matrices, unclosed asks | ◐ 014 FR-003; hash-pinned evidence exists in `packages/adaptive-workflow` |
| Staleness detection over covered code | ✅ `covers_hash` → `stale` | ◐ verdict pins inputs |
| Repo policy obligations (PR template, changelog, docs sync) | ❌ | ✅ Phase 0 discovery, `judge-pr` plan-fidelity |
| Diff hygiene / clean-diff gate | ◐ plain local commits, no PR | ✅ |
| Durable cross-run memory with correction | ❌ `decisions.tsv` per run, `runs.jsonl` gallery | ✅ Hindsight |
| Human at the irreversible step | ✅ never push, never prod | ✅ rule (no mechanism) |
| Task graph / gap discovery | ❌ | ◐ 008 vocabulary only |
| Lanes, worktrees, file leases | ❌ one thread, one folder | ◐ spec |
| Ordered fan-in + post-merge integration | ❌ | ◐ spec |
| Cross-harness portability | ◐ Claude/Cursor/Codex/Pi, own installer | ✅ manager projections |
| One declaration, no second source of truth | ❌ writes its own links and state | ✅ CORE DESIGN LAW |
| Proportional cost for small work | ◐ has a small-edit path, full run = hours | ✅ routing in SKILL.md |
| Claim taxonomy (measured / inferred / guess) | ✅ required per claim | ◐ evidence table, untyped |

## 4. What to borrow (concrete, each with a target)

1. **A finish command that computes instead of trusting notes.** Target: 014 FR-003 /
   `packages/adaptive-workflow`. We already hash-pin evidence inputs; what is missing is the
   *refusal* — a gate that fails when a plan field is unwritten, an ask has no evidence row, or a
   verdict's input hash moved. Cheap, and it closes invariant 4 mechanically.
2. **Prove the test can fail, objectively.** Target: `references/f2p-protocol.md`. Our F2P is
   authored by the fixer, so a tautological reproducer passes the gate. "Plant the defect; the
   check must go red; only then does it count as proof" — plus a mutation score as a strength
   measure — turns invariant 1 into something measurable rather than asserted.
3. **An `unproven` state for checks.** A green check that has never been seen failing is not
   proof. Same idea as our judge-calibration rule, one level down.
4. **`measured | inferred | guess` per claim.** Zero machinery, prevents the "it works" sentence
   that 014 was written to stop.

Do **not** borrow: the eight-stage prototype ceremony (our tasks are existing-repo bugfixes and
features, not new apps), `Polish`/`Depth`/`Wrapup` stages, the block-property protocol as a
*default* (it fits money math, schedulers, parsers — make it an `acceptanceProfile`, not the norm),
and its installer model, which happily creates a second source of truth beside a manager.

## 5. Where our pipeline is genuinely ahead

Outer loop (all of it), the PR/deliverable layer (repo obligations, diff hygiene, publication
authority), provable verifier independence, durable memory with correction, and the fact that we
can claim "same declaration, same behaviour" across harnesses. 100x cannot do any of these and
does not try to.

## 6. Risks if adopted

- **A model is not the program.** The checker proves the code against the six properties you wrote.
  State the wrong promise and it passes. 100x's own doc admits this.
- **Exhaustive is bounded.** `MAX_STATES` / `MAX_OFF_MODEL` → `BOUNDED`; liveness is then
  undecided. A pass is not a proof.
- **Self-authored measures.** Its 95/95 mutation score is against an example whose author already
  knew the 18 survivors; the doc says to measure someone else's checker.
- **Same-machine trust.** Agent and tool share a machine, so evidence can be faked; the human look
  is the last check, by their own admission.
- **Install surface.** npm global + symlinks into `~/.agents/skills` + Playwright download +
  `@cursor/sdk` helper (pinned with SHA-512, scripts off). Verify the tarball checksum and, if you
  care, the build attestation, before installing on a work machine.
- **State collisions in a governed repo.** `.100x/`, `verify/` at the root and `100x/*` git tags
  compete with Spec Kit artifacts and our commit conventions. Do not install it in this repo.

## 7. Harness-manager recommendation

Treat 100x as a **catalog-tier, externally-owned resource**, not a per-project copy: let its own
installer own `~/.agents/skills`, and have the manager treat that folder as the source it projects
into `.claude/skills`, `.codex/` and the rest — or record it in the catalog with an explicit
"installer-owned" marker, the same treatment `docs/solutions/installer-owned-mcp-entries.md`
describes for MCP entries. What must not happen is the manager and 100x both writing the same
links, because then `status` and the harness disagree and the "manager = ground truth" law breaks.

## 8. Three-way: 100x vs ECC vs Superpowers

These three are not competitors on one axis. Each is centred on a different layer, and the repo
already adopted from two of them (`specs/001-universal-workflow-engine/architecture.md` rows 3 and 5):

| | 100x | ECC (`affaan-m/ECC`) | Superpowers (`obra/superpowers`) |
|---|---|---|---|
| Centre of gravity | delivery pipeline for **one artifact** | **resource + enforcement layer** ("agent harness OS") | **process/methodology** |
| Layer in our vocabulary | inner loop | resource layer (our manager's rival) | inner loop + workspace + finish |
| Breadth | 13 skills + 1 CLI | 72 agents, 328 skills, 99 command shims, hooks, rules, AgentShield | ~16 skills, one methodology |
| Trigger | explicit `/100x` mode; a word in the brief never picks a mode | plugin + auto skills/agents/hooks, `/ecc:` commands | auto-triggers on intent; "mandatory workflows, not suggestions" |
| Context cost | stage references read on entry | 15k+ tokens of always-loaded instructions | bootstrap skill + progressive disclosure |
| Proof of "done" | property ledger + `finish` refuses unevidenced claims | tests + hooks that enforce, not prove; AgentShield scans prompts/perms | TDD cycle + `verification-before-completion` |
| Reviewer independence | different model, rounds, triage with reasons | fresh-context review agents | fresh subagent per task, two-stage review |
| Isolation | branch `100x/<slug>` or a new folder; **no worktree** | permission boundaries; no workspace model | `using-git-worktrees` is first-class |
| Delivery | preview only; never pushes | PR/CI-oriented (GitHub App, review bots) | merge/PR/keep/discard branch workflow |
| Memory | `decisions.tsv` + run gallery | memory, continuous learning, "instincts" | none beyond plans on disk |
| Harnesses | Claude/Cursor/Codex/Pi + `--also-dir` | 7 native + adapters for ~15, Claude best | ~15, own plugin path per harness |
| Ownership of truth | its own symlinks + state | its own `~/.claude/rules`, plugin caches | its own plugin installs |
| Failure mode | hours per run; proves the model, not the program | context bloat, duplicate installs if stacked | subagent context/token burn; reviewer restraint is prompt-only |

Read as a stack, not a choice: ECC says *what the harness can enforce*, Superpowers says *how the
loop runs*, 100x says *what counts as proof*. Our repo took the enforcement idea from ECC and the
SDD/TDD loop from Superpowers (wrapping the latter in `sdd-worker`/`sdd-reviewer` with the token
shield); 100x's ledger and finish gate are the third thing, and none of the three has the outer
loop, the single-declaration projection or Hindsight-style memory.

Practical consequence: do **not** install all three into one harness. They each write their own
projection (ECC into `~/.claude/rules` + plugin cache, Superpowers as per-harness plugins, 100x into
`~/.agents/skills`), and `status` in our manager then reports a state no harness actually loads.
If a teammate wants one, catalogue it as installer-owned and project from its folder, per §7.
