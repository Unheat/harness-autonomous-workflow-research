# Solution: dsh-plannotator Fork, Install and Upgrade Flow

## Why a fork exists

Upstream `eightHundreds/dsh-plannotator@0.2.0` does not work on DSH with session format v4. It breaks in two independent places:

1. `isPlanModeActive()` read `agent.session.events`, which format v4 replaced with `session.snapshotEvents()`. The intercept never fired and `exit_plan_mode` fell back to the native review card — see [dsh-plannotator-snapshot-events.md](./dsh-plannotator-snapshot-events.md).
2. Injected notices used the retired `{ kind: 'plugin', plugin: 'plannotator' }` source, rejected at admission with `format v4 message requires a producer-owned source kind` — see [dsh-plannotator-v4-source-kind.md](./dsh-plannotator-v4-source-kind.md).

The earlier repair edited those two files inside `node_modules`, so a single `pnpm install` would have silently restored both bugs. The fix now lives in source, under version control, on a fork.

## Where things live

| Piece | Location |
| --- | --- |
| Fork source | `~/study/dsh-plannotator` (`origin` = `Unheat/dsh-plannotator`, `upstream` = `eightHundreds/dsh-plannotator`) |
| Release | tag `v0.2.1` (commit `dfc2227`), pushed to GitHub |
| Profile dependency | `~/.dsh/profiles/desktop/package.json` → `"dsh-plannotator": "github:Unheat/dsh-plannotator#v0.2.1"` |
| Locked artifact | `pnpm-lock.yaml` resolves to `codeload.github.com/Unheat/dsh-plannotator/tar.gz/dfc2227...` |

Because the dependency is a GitHub spec, any machine running `pnpm install` in that profile gets the fixed code. Nothing depends on local disk state any more.

## The fix, as source

- `lib/session-text.js` — `sessionEvents(agent)` prefers `snapshotEvents()`, falls back to `session.events`, returns `[]` when neither exists (a throwing accessor also falls back).
- `lib/source.js` — `PLUGIN_SOURCE_KIND = 'plugin:dsh-plannotator'` and a single `pluginNotice(summary, text)` builder, so no call site hand-rolls a message source.
- `lib/plan.js`, `lib/commands.js` — consume both helpers.
- Tests: `tests/session-text.test.js` (accessor precedence, fallbacks), `tests/plan.test.js` (snapshot-only regression, last-event-wins, source kind), `tests/source-format.test.js` (format-v4 guard).

Verified red→green: 4 tests fail against the pre-fix code (53/57), 62/62 pass after.

## Upgrade flow

    cd ~/study/dsh-plannotator
    git fetch upstream && git merge upstream/main   # or cherry-pick
    node --test                                     # must stay green
    pnpm version patch                              # or edit version, then commit
    git push origin main --follow-tags

Then repoint the profile:

    cd ~/.dsh/profiles/desktop
    pnpm add dsh-plannotator@github:Unheat/dsh-plannotator#v0.3.0

Restart DSH afterwards — the plugin module is loaded at startup, so a running app keeps the old code until relaunch.

## Known friction

- **`pnpm install` in a DSH profile may abort with `ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY`.** pnpm wants to purge `node_modules` and needs a TTY to confirm. Do not answer that with `CI=true` on a live profile: it purges the whole tree the running app is using. Either run it interactively, or update the declaration (`package.json` + `pnpm install --lockfile-only`) and swap the single package directory by hand, as was done for v0.2.1.
- **Peer dependencies are supplied by the DSH host, not the profile.** `autoInstallPeers: false` in `pnpm-workspace.yaml` is intentional; a bare `node --test` in the profile is not a meaningful check.
- **The old `web` profile carried a different bridge**, `@dsh-external/dsh-plannotator` from `titanwings/dsh-plannotator`. It was removed on 2026-12-01 along with its bundle entry, so no profile can silently load an unpatched implementation again.
