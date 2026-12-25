# Worker session depth and dispatch transports

**Research date**: 2026-12-19
**Question**: How does a lane worker run an inner workflow that needs its own subagents when a
harness caps nesting?
**Status**: partial (Freebuff headless tmux session and code lane verified 2026-12-22; Freebuff CLI worker exposes no subagent tool; helper-session workaround `helpers.mode: session` live-verified 2026-12-24; Muse second-hand; other harness limits untested)
**TL;DR**: A lane worker must be a fresh top-level agent session (`session` transport), not a
subagent. Depth is orchestrator -> worker session -> inner subagents (read-only leaves). A harness
that already exposes top-level agents with their own machine can use the `account` transport. Muse
is the known example. On 2026-12-22 the Freebuff CLI 0.2.39 top-level worker exposed no subagent
tool, so `swe-workflow` fell back to inline self-audit. On 2026-12-24 the `helpers.mode: session`
workaround was live-verified: the worker writes helper request JSON, the adapter runs a fresh
read-only helper session in the lane worktree, and the verdict JSON returns by file. The judge is
the same model family, so it stays advisory until calibration.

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
- 2026-12-22 real Freebuff CLI 0.2.39 code lane: the top-level tmux worker session listed 70 tools
  and no `spawn_agents` or child-task tool. `swe-workflow` selected `mode=inline`, so plan/pr gates
  were self-audits, not independent judge verdicts. The Freebuff Desktop host session does expose
  spawn tools; the CLI TUI worker does not.
- 2026-12-24 real Freebuff CLI 0.2.39 code lane with binding `helpers.mode: session` (temp repo,
  run `run-my18lj1k`): the worker wrote `1-judge-plan.json` and `2-judge-pr.json` requests; the
  adapter started fresh helper sessions `fb-lane-a-1-h-1` and `fb-lane-a-1-h-2` in the lane
  worktree; both helpers followed their skill and wrote schema-valid verdict JSON (`accept` 4/4 and
  5/5); the helper sessions were killed after each result; the worker finished in about 5m04s
  with commits `0c71a03`/`309d078`, clean main, kept worktree and lane `merge_queued`. Helper
  requests/results live under `.workflow/runs/<runId>/helpers/<laneId>/`.
- Freebuff CLI 0.2.39 has no print mode; a fresh top-level session runs in tmux (usage below).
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

## Headless Freebuff session via tmux (usage, verified 2026-12-21)

Run the TUI in an isolated tmux server so the user's default tmux server is not touched.

Start a session:

```bash
SOCK=fb-orch
SESSION=fb-1
tmux -L "$SOCK" new-session -d -s "$SESSION" -x 140 -y 45 -c "$PWD" \
  'freebuff --trust-agents'
```

- `--trust-agents` is a **startup flag**: it loads the repo's `.agents` files and
  `.agents/mcp.json` without the `Load and run these? [y/N]` prompt. It is not saved; pass it on
  every launch. (`CODEBUFF_TRUST_AGENT_DIRS=1` does the same for one process. Answering `y` once in
  a normal terminal saves the dir in `trusted-agent-dirs.json`.)
- Ignore the advertising: the startup streak/referral card and the "Ad" box (for example Kraken's
  MCP server) are promotions. They stay on screen during a chat. Do not parse them and do not use
  them as readiness or reply signals.
- First step in a new chat session in a workspace: run `/model` (type `/model`, press Enter),
  highlight `DeepSeek V4.1 Flash Fast`, press Tab for reasoning, pick `Max`, press Enter to save,
  press Enter again to select the model. The status line must read
  `DeepSeek V4.1 Flash Fast • Max · <workspace> · ...`. The choice is saved globally in
  `~/.config/manicode/settings.json` (`freebuffModelKey`, `freebuffCatalogReasoningEfforts`) and
  persists across chats and workspaces. Check the status line at each session start anyway.
- Sometimes after the prompt is submitted, the TUI shows `This session was released. Choose a
  model to start a new session.` with `Enter: retry  Esc: back to draft` (seen 2026-12-22). Press
  `Esc` to return to the draft (the pasted brief stays in the card), then `Enter` to submit again;
  the session becomes active. The tmux adapter retries this modal up to twice.

Wait for the input prompt before typing:

```bash
tmux -L "$SOCK" capture-pane -t "$SESSION" -p | rg -q 'Enter a coding task or / for commands'
```

Send a prompt with bracketed paste (plain `send-keys` drops characters):

```bash
tmux -L "$SOCK" load-buffer -b p brief.txt
tmux -L "$SOCK" paste-buffer -p -b p -t "$SESSION"
tmux -L "$SOCK" send-keys -t "$SESSION" Enter
```

Read the output with `tmux -L "$SOCK" capture-pane -t "$SESSION" -p -S -100`. The reply sits
above the input box; the input prompt returning is the idle signal. Close with
`tmux -L "$SOCK" kill-session -t "$SESSION"`.

For adapter dispatch, completion is the worker report file (spec 016:
`.workflow/runs/<runId>/reports/<laneId>.json`), not pane text.

## Open questions

- Which other harnesses cap subagent nesting, and at what level?
- Can the `account` transport report events and evidence in the same schema as `session`?
- Can a local Freebuff agent definition expose `spawn_agents` to the CLI worker, or does free mode
  remove it? The 2026-12-22 probe only saw the default CLI worker tool list. The 2026-12-24
  helper-session workaround does not depend on this answer.
- Freebuff quota model (2026-12-22/24): fresh sessions cost active run time x model burn rate
  (Flash Fast = 3x, minute-rounded), not a fixed block per session; this keeps helper-per-session
  viable. Reaching 0 and parallel sessions were not tested.

## Sources

- Freebuff session tests in this workspace, 2026-12-19 (subagent depth cap; Codex CLI run; Claude
  CLI auth error; local gateway check).
- Freebuff CLI 0.2.39 + tmux 3.8a tests in this workspace, 2026-12-21 (`freebuff --help`; startup
  prompt; `/model` and reasoning picker; new chat; prompt/reply round trip).
- Repo notes: `specs/016-outer-layer-orchestration/spec.md`,
  `docs/research/2026-12-15-agent-hierarchy-and-parallel-fanout.md`,
  `docs/research/2026-12-18-outer-layer-branch-stack-delegation-policy.md` (Muse fleet), accessed
  2026-12-19.
