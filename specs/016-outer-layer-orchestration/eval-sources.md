# Eval source pool (selection notes)

Supporting note for [plan.md](plan.md). Metadata was read from the GitHub API on 2026-12-19.
Counts will change; re-check before freezing.

Method:

```bash
gh api repos/<owner>/<repo> \
  --jq '[.full_name, .stargazers_count, .archived, .pushed_at[0:10], .size, .language, .open_issues_count] | @tsv'

gh pr list -R <owner>/<repo> --state merged --limit 300 \
  --search "merged:>=2026-01-01" \
  --json number,title,mergedAt,closingIssuesReferences
```

"Linked" means a merged PR with a closing issue reference. "Multi-PR issues" means distinct
issues closed by two or more PRs in the same sample. PR counts are a lower bound when a repo
merged more than 300 PRs in the window.

## Full metadata check

| Repo | Language | Stars | Size | Last push | Open issues | Merged PRs (>= 2026-01-01) | Linked | Multi-PR issues | Decision |
|---|---|---|---|---|---|---|---|---|---|
| `pallets/click` | Python | 17,890 | 5.8 MB | 2026-12-10 | 84 | 191 | 74 | 10 | chosen |
| `charmbracelet/bubbletea` | Go | 46,127 | 6.1 MB | 2026-12-16 | 247 | 93 | 27 | 0 | chosen |
| `sharkdp/fd` | Rust | 45,452 | 2.7 MB | 2026-12-13 | 189 | 157 | 38 | 0 | reserve |
| `fastapi/typer` | Python | 20,605 | 4.9 MB | 2026-12-19 | 51 | 71 (since 2026-08-01) | 0 | 0 | not chosen |
| `spf13/cobra` | Go | 44,961 | 2.1 MB | 2026-12-19 | 531 | 2 (since 2026-08-01) | 0 | 0 | not chosen |
| `sindresorhus/execa` | JavaScript | 7,729 | 3.5 MB | 2026-11-18 | 1 | 0 (since 2026-08-01) | 0 | 0 | not chosen |
| `iamkun/dayjs` | JavaScript | 48,617 | 5.8 MB | 2026-12-17 | 1,457 | 5 (since 2026-08-01) | 1 | 0 | not chosen |
| `httpie/cli` | Python | 38,764 | 6.9 MB | 2024-12-17 | 377 | - | - | - | stale |
| `pallets/itsdangerous` | Python | 3,147 | 894 KB | 2025-06-14 | 4 | - | - | - | stale |

Why the chosen three:

- `pallets/click`: active; many issue-linked merged PRs; enough multi-PR issue history to seed
  the planner eval and test whether real splits exist. Tests are pytest-based.
- `charmbracelet/bubbletea`: active; issue-linked merged PRs; a second ecosystem (Go) so the
  eval is not single-language. `go test` is fast.
- `sharkdp/fd`: active; small repo; many issue-linked merged PRs; a backup if `click` or
  `bubbletea` yields too few clean bundles.

## Other repos checked for multi-PR history

Same PR query (merged since 2026-01-01, limit 300), counts only:

| Repo | Merged PRs | Linked | Multi-PR issues |
|---|---|---|---|
| `pallets/flask` | 19 | 8 | 0 |
| `encode/httpx` | 7 | 0 | 0 |
| `Textualize/rich` | 35 | 14 | 0 |
| `sharkdp/bat` | 229 | 49 | 0 |
| `junegunn/fzf` | 83 | 32 | 0 |

## Candidate filters before freezing

Outcome tasks (from merged PRs, `pallets/click` and `charmbracelet/bubbletea`):

- PR merges in 2026; linked to an issue; base commit before the PR.
- Test files are separable from source files; test patch fails on base and passes with the
  source patch; full suite passes; tests run offline in five minutes or less.
- No secret, paid service or flaky external dependency.
- Bundle has no PR number, title or link in the prompt; checkout at base without later refs.

Planner cases (10 goals):

- 5 `observed-one-pr`: issue closed by one merged PR.
- 5 `split-proven`: issue closed by 2+ merged PRs, with disjoint file sets at merge base and
  separate behavior checks. `pallets/click` had 10 multi-PR issue links in the sample above;
  some are the same PR pair closing several issues, so dedupe and filter.
- If fewer than 5 `split-proven` cases survive, extend the click window or add another
  active repo with multi-PR history. Do not relax the disjointness filter; mark overlapping
  cases as split-needed only, not parallel.

Freeze date and provenance are recorded in each bundle's `meta.json`; this note is only the
selection pool.
