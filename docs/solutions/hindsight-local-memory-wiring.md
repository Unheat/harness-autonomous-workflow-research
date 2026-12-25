# Hindsight memory: local topology, per-harness wiring, and how to change it

**Goal**: one local memory store per repository, written and read by every harness, with no cloud hop and no
second copy of the truth. This note records what is wired, why each piece is that way, and how to undo or
retarget it.

---

## 1. Topology (what "local" actually covers)

| Layer | Where | Local? |
|---|---|---|
| Memory store | Postgres via `pg0://hindsight-embed-coding-agent` (`~/.pg0/instances/...`) | ✅ |
| API / extraction engine | `hindsight-api@1.3.0` on `127.0.0.1:8888`, launched by launchd `io.hindsight.embed` → `~/.local/bin/hindsight-embed` from the pinned uv tool env (see §9) | ✅ |
| Embeddings | local `hindsight-embed` daemon | ✅ |
| **LLM used for extraction/consolidation** | `openai`-protocol against `http://localhost:20128/v1` (9router) | ❌ routes to hosted providers |

So the *storage and pipeline* are local; the *thinking* is still a hosted model behind 9router. Anyone claiming
"fully local" must deal with that last row.

One database holds one bank per repository:

```
coding-agent::Kites      coding-agent::workflow     coding-agent::math426
coding-agent::career-ops coding-agent::denied       coding-agent::draft-…
```

`bankIdTemplate` is `coding-agent::{gitProject}` and is deliberately **harness-neutral**, so every harness writes
the *same* bank for a workspace. The harness is only a tag on the documents (`harness:pi`, `harness:zcode`, …),
used for provenance, `{harness}` placeholders, and `harnesses.<name>` overrides — never for routing.

---

## 2. Two ways memory happens

| Mechanism | Who triggers | Coverage | Where it exists on this machine |
|---|---|---|---|
| **Native** (hook or plugin) | the host, silently: SessionStart / UserPromptSubmit / Stop | full transcript + first-prompt injection | `zcode`, `dsh`, `claude-code`, `codex`, `cursor-cli`, `antigravity-cli`, `opencode`, `pi` |
| **MCP tools** | the model, deliberately | only what it chooses to write | any MCP-capable host (fallback) |

The installer supports more targets than we use (`opencode2`, `kilo`, `cline-cli`, `copilot-cli`, `grok-build`,
`qwen-code`, `kimi-code`, `devin-cli`, `factory-droid`, `trae code`, `workbuddy`, `codebuddy`, `prime-agent`,
`dcode`). `dcode` is a **hook** target, not this pi-based IDE, so it was not installed for it.

Consequence for repos with a project `AGENTS.md`: where native capture exists, a "write memory after a task" rule
must not duplicate it. `Kites/AGENTS.md` §13 says exactly that (check `hindsight_sync_status` first).

---

## 3. How pi was wired (the special case)

The installer hardcodes `join($HOME, ".pi", "agent")` for both installation and history import — it does not read
`PI_CODING_AGENT_DIR`. This IDE relocates the agent dir to
`~/.deepai-code/userdata/deepai/pi/deepai`, so a plain `install pi` would write an extension the host never reads.

Fix — make the stock path canonical with a symlink:

```bash
mkdir -p ~/.pi
ln -sfn ~/.deepai-code/userdata/deepai/pi/deepai ~/.pi/agent
```

After that, `install pi` writes `~/.pi/agent/extensions/...` (here: `settings.json` →
`extensions: ["~/.hindsight/coding-agents/dist/pi.js"]`), which the host does read. Same trick fixes
`piHistory` session import. If the host's user-data dir ever changes, move this symlink with it.

---

## 4. Ownership: what the harness manager may and may not touch

Hindsight's installer owns its artifacts; the manager must never migrate or prune them.

| Artifact | Identification | Rule |
|---|---|---|
| MCP entries it writes (`~/.zcode/cli/config.json` → `mcp.servers.hindsight`, `~/.cursor/mcp.json`, `~/.codex/config.toml`, `~/.gemini/config/mcp_config.json`) | `env.HINDSIGHT_MCP_HARNESS` present | skipped by `isHostManagedMcpEntry()` in `clean-global.ts` — never counted as an unmigrated declaration |
| DSH plugin row | block wrapped in `# HINDSIGHT_CODING_AGENTS_DSH_START/END` in `~/.dsh/cordis.patch.yml` | not in the profile file we manage; marker block must be preserved verbatim if we ever write there |
| Skill directories | physical dirs at `~/.agents/skills/hindsight-coding-agent`, `~/.claude/skills/…`, `~/.zcode/skills/…`, `~/.cursor/skills/…` | the installer copies a real directory and fails on a symlink (`ERR_FS_CP_DIR_TO_NON_DIR`); the catalog symlink for **this one skill** was retired so the installer owns it |

Detection is by marker, not by server name: a user's own server called `hindsight` is still managed normally.

**Where the shared hub entry went.** With every installed harness wired natively, the `.mcp.json` entry for
`hindsight` became a second connection (transcript hook *plus* MCP server) for the same host, and its single
`HINDSIGHT_MCP_HARNESS` value could only ever name one harness. It was removed from the workspace hub
(`harness mcp rm hindsight`) and its env marker was dropped from `~/.agents/catalog/mcps.json`, so the catalog
definition survives as a label-free **fallback** for hosts with no native wiring. Per-harness labels now come from
the installer's own entries (`cursor-cli`, `codex`, …), which are correct by construction.

**Intentional removal (2026-12-24).** The user removed the hub `hindsight` entry themselves on purpose — do not
re-add it to `.mcp.json` or treat its absence as drift.

**Stale second copies in `~/.mcp.json` (home) — found and removed 2026-11-21.** An old-scheme
`install zcode` had written the hindsight MCP there; the published contract for ZCode is three hooks plus
`mcp.servers.hindsight`, both in `~/.zcode/cli/config.json`, with the companion skill in `~/.zcode/skills`. With
that entry sitting disabled, every ZCode session ran hooks-only while the session banner still advertised the
`hindsight_*` tools — 0 of 424 recorded ZCode turns ever called one. Re-running `install zcode` (v0.8.7) merged
the server into `~/.zcode/cli/config.json` and installed the skill at `~/.zcode/skills/hindsight-coding-agent`;
the home-file copies (the installer-flipped hindsight duplicate plus a disabled `search2ai` duplicate of the
workspace entry) were deleted, leaving `~/.mcp.json` with an empty `mcpServers`. The tools registered in the
same ZCode session with no app restart, and `hindsight_diagnose` resolved `harness: zcode` against bank
`coding-agent::workflow` — ZCode picks up `mcp.servers` changes live. Two enabled hindsight declarations would
have meant the second-connection duplicate this section removed the hub entry to avoid; the home file must stay
empty.

---

## 5. Configuration surfaces

| File | Holds | Read when |
|---|---|---|
| `~/.hindsight/coding-agent.json` (client) | `serverMode`, `apiUrl`, `autoInject`, `retainSessions`, `bankIdTemplate`, `harnesses.<name>`, `paths`, `banks` | every hook invocation / plugin load |
| `~/.hindsight/profiles/coding-agent.env` (server, mode `0600`) | `HINDSIGHT_API_LLM_PROVIDER/MODEL/BASE_URL/API_KEY`, `HINDSIGHT_API_DATABASE_URL` | at `hindsight-api` start |
| `~/Library/LaunchAgents/io.hindsight.embed.plist` | launchd wrapper: `~/.local/bin/hindsight-embed -p coding-agent daemon start`, `StartInterval` 300 — **not** `uvx` (see §9) | at login |

Applying an env change requires a real restart — `launchctl kickstart` alone kept the old process alive:

```bash
hindsight-embed -p coding-agent daemon stop
hindsight-embed -p coding-agent daemon start
ps eww -p $(pgrep -f bin/hindsight-api | tail -1) | tr ' ' '\n' | grep HINDSIGHT_API_LLM_MODEL
```

---

## 6. Model choice is a hard constraint, not a preference

Consolidation sends ~23k-token requests. Any route below that budget fails **after** the document is stored, so the
write looks successful while observations never form.

Observed on this machine:

| 9router combo | Routes to | Result |
|---|---|---|
| `hindsight-9router` | Groq `openai/gpt-oss-120b`, 8k TPM | `HTTP 413 Request too large … Limit 8000` on consolidation |
| `hindsight-9router` (2026-12-01 re-test) | — | 14,081-token consolidation prompt went through, `CONSOLIDATION COMPLETE … 9 processed`; the 413 no longer reproduces, so the cap moved rather than disappeared — re-verify before assuming 23k is safe |
| `stacks` | `deepseek-v4.1-flash-free` | handled ~7k prompt fine; `CONSOLIDATION COMPLETE … 10 processed` |
| `rotation`, `strong` | `codex/gpt-6*-sol` | `429 usage limit` at the time of testing |

Also: a 9router api key can be **inactive** while still listing models (`/v1/models` is open, chat returns 401
`Invalid API key`). Check `apiKeys.isActive` in `~/.9router/db/data.sqlite` before blaming hindsight.

Verify a write end-to-end, never trust `ok: true`:

```bash
curl -s localhost:8888/v1/default/banks/coding-agent::<Repo>/documents/<doc_id>   # parked?
tail -40 ~/.hindsight/profiles/coding-agent.log | grep -Ei 'ProviderAuthError|413|CONSOLIDATION'
```

---

## 7. Customize / disable / uninstall

```bash
# wire another harness later (adds hooks/plugins/skills); needs --server for a non-TTY run
node ~/.hindsight/coding-agents/dist/installer.js install <harness> --server self-hosted --api-url http://localhost:8888

# remove exactly what install added
node ~/.hindsight/coding-agents/dist/installer.js uninstall <harness|all>

# refresh the runtime only, leaving host configs untouched
node ~/.hindsight/coding-agents/dist/installer.js update

# per-harness off switch (keeps the wiring, silences it)
# ~/.hindsight/coding-agent.json
{ "harnesses": { "pi": { "disabled": true } } }
```

| Want | Change |
|---|---|
| Memory off for one repo | `bankIdTemplate` stays; add `banks: { "coding-agent::<repo>": { "disabled": true } }` |
| No auto-injection, tools only | `"autoInject": "none"` |
| No transcript capture | `"retainSessions": false` |
| Store raw text, no LLM extraction | `retainExtractionMode: "chunks"` — then set `recallOptions.types` to `["world","experience"]` or `null`, because observations never form |
| Only these projects remember anything | `"optInOnly": true` + `optInPaths` |
| Different bank for a folder | `mapPathToBank` |
| Another LLM/provider per harness or repo | `harnesses.<name>` / `banks.<id>` / `paths.<prefix>` sections, or the profile `.env` for the server |

---

## 8. What the harness manager learned from this

- `isHostManagedMcpEntry()` (`clean-global.ts`): installer-owned entries carry `HINDSIGHT_MCP_HARNESS`; migration and
  clean-global skip them, so a repair can never break an agent's memory.
- Native-skill readers are pruned, not linked (`NATIVE_SKILL_DISCOVERY_HARNESSES`), but a **harness-installed physical
  skill directory** is preserved — the two coexist.
- "Configured but silent" remains the dominant failure mode: an installer writing to a path the host does not read,
  a write that parks because extraction failed, and a project file ignored because the project is untrusted. Every
  check in this document exists to catch one of those.

---

## 9. 2026-12-01 outage: the openai SDK moved to httpx2

**Symptom.** Memory went silent for **every** harness at once (`reflect_failed` / `pages_failed` / `retain_failed`
with `ECONNREFUSED` from `2026-12-01T03:50Z`). Nothing listened on `:8888`; the launchd job was loaded, retried
every 300 s, and exited 1 on each attempt:

```
hindsight_api/engine/providers/openai_compatible_llm.py:1087  AsyncOpenAI(**client_kwargs)
openai/_base_client.py:1676                                   AsyncHttpxClientWrapper(timeout=...)
httpx2/_config.py:132  TypeError: Invalid timeout: expected a number, `None`,
                       a tuple or `httpx2.Timeout`, got <class 'httpx.Timeout'>
```

**Root cause.** `build_sdk_timeout()` (`hindsight_api/engine/llm_transport.py:52`) defaults to
`timeout_cls=httpx.Timeout`, but **openai ≥ 3.55 depends on `httpx2<3,>=2.12.0`** and its async client type-checks
an `httpx2.Timeout`. hindsight-api only special-cased that for anthropic — its own comment cites issue #4683 — and
1.3.0 (still the newest release) never did it for openai. The provider path used here is openai-compatible against
9router, so the server could not construct its client and died during initialization.

**Why it picked that day.** The launcher re-resolved its Python env (uv archive mtime `2026-11-30 23:45`, daemon log
rotated `03:26Z`) and landed on `openai 3.61.0` + `httpx2 2.17.0`.

**What does not work.** Patching site-packages (wiped on the next env re-resolution), and
`uvx --with 'openai<3' hindsight-embed …` — embed ignores it because it spawns `hindsight-api` from a *separately
resolved* env. `_find_api_command()` (`hindsight_embed/daemon_embed_manager.py`) prefers a `hindsight-api` entry point
in the same scripts dir and otherwise falls back to `uvx hindsight-api@<version>`, which is the env that crashed.

**Fix — give embed a pinned tool venv and point launchd at it:**

```bash
uv tool install 'hindsight-embed==1.3.0' --with 'hindsight-api==1.3.0' --with 'openai<3' --force
# then in ~/Library/LaunchAgents/io.hindsight.embed.plist, ProgramArguments:
#   /Users/<you>/.local/bin/hindsight-embed -p coding-agent daemon start   (not uvx)

launchctl bootout gui/$(id -u)/io.hindsight.embed
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/io.hindsight.embed.plist
```

`_find_api_command()` now finds `hindsight-api` inside the tool venv, so the pinned resolution wins over the uvx
fallback. The pin is recorded in `~/.local/share/uv/tools/hindsight-embed/uv-receipt.toml`
(`{ name = "openai", specifier = "<3" }`), so `uv tool upgrade` re-resolves with it instead of silently climbing
back to openai 3.x. `include-system-site-packages = false` in that venv's `pyvenv.cfg` keeps it isolated even though
its base interpreter is anaconda's 3.12.

**Verification that matters** (all re-run 2026-12-01):

```bash
curl -s -o /dev/null -w '%{http_code}\n' localhost:8888/health          # 200
curl -s localhost:8888/v1/default/banks/coding-agent::workflow/stats    # 2629 nodes, 187 docs
kill $(lsof -ti:8888); launchctl kickstart -k gui/$(id -u)/io.hindsight.embed   # back in ~40 s
hindsight_sync_status                                                   # synced: true
```

**Latency follow-on.** Once the server was warm, one consolidation LLM call cost ~23 s on the 9router route, so the
default 15 s `reflectTimeoutMs` could never win the per-turn injection — it timed out and fell back to page search
every time (which did work: 7.6 k chars injected). Rather than raise the timeout and stall each turn, DSH is set to
retrieval-only injection:

```json
{ "harnesses": { "dsh": { "autoInject": "pages", "injectTimeoutMs": 8000 } } }
```

`reflect` stays available as the agent-invoked tool (`reflectToolTimeoutMs` 330 s). A persistent plugin reads this
file once per workspace, so the change lands on the next DSH start, not mid-session.

**Loose end — a shadowed second plugin.** `~/.dsh/profiles/desktop/package.json` also bundles `dsh-hindsight@0.4.0`,
whose patch inserts a row with id `hindsight` — the same id the official marker block in `~/.dsh/cordis.patch.yml`
uses. The official row wins, so none of its `hindsight_remember/recall/…` tools exist; it is dead weight whose
`bankId: "hermes"` would silently take over if that marker block were ever removed. Remove it or leave it knowingly.

