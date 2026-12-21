# Worker session depth and dispatch transports

**Research date**: 2026-12-19
**Question**: How does a lane worker run an inner workflow that needs its own subagents when a
harness caps nesting?
**Status**: partial (Freebuff headless tmux session verified 2026-12-21; Muse second-hand; other harness limits untested)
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

## Sources

- Freebuff session tests in this workspace, 2026-12-19 (subagent depth cap; Codex CLI run; Claude
  CLI auth error; local gateway check).
- Freebuff CLI 0.2.39 + tmux 3.8a tests in this workspace, 2026-12-21 (`freebuff --help`; startup
  prompt; `/model` and reasoning picker; new chat; prompt/reply round trip).
- Repo notes: `specs/016-outer-layer-orchestration/spec.md`,
  `docs/research/2026-12-15-agent-hierarchy-and-parallel-fanout.md`,
  `docs/research/2026-12-18-outer-layer-branch-stack-delegation-policy.md` (Muse fleet), accessed
  2026-12-19.
