#!/usr/bin/env python3
"""Freeze the Q3 planner eval cases from pallets/click 2026 history.

The bundle is derived only from git/GitHub history: merged PRs, their closing
issue links, merge commits and changed files. Issue snapshots are cut before
the first linked PR and sanitized so no PR title, number or link reaches the
planner prompt. Labels and provenance live in labels.json, separate from the
planner inputs in cases.json.

Usage:
    python3 eval/outer/runners/freeze_planner_cases.py \
        --out eval/outer/planner
"""

import argparse
import hashlib
import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

REPO = "pallets/click"
WINDOW_START = "2026-01-01"
FROZEN_AT = "2026-12-29"

# Case selection, fixed before any planner run. `expected_prs` cross-checks the
# PRs GitHub history links to each issue.
CASE_SPECS = [
    # Test set: decision run only.
    {"issue": 2745, "split": "test", "kind": "observed-one-pr", "expected_prs": [3364]},
    {"issue": 2819, "split": "test", "kind": "observed-one-pr", "expected_prs": [3678]},
    {"issue": 2869, "split": "test", "kind": "observed-one-pr", "expected_prs": [3781]},
    {"issue": 3571, "split": "test", "kind": "observed-one-pr", "expected_prs": [3769]},
    {"issue": 3572, "split": "test", "kind": "observed-one-pr", "expected_prs": [3653]},
    {"issue": 2205, "split": "test", "kind": "split-proven", "expected_prs": [3924, 3940]},
    {"issue": 2757, "split": "test", "kind": "split-proven", "expected_prs": [3315, 3897]},
    {"issue": 3156, "split": "test", "kind": "split-proven", "expected_prs": [3929, 3940]},
    {"issue": 3449, "split": "test", "kind": "split-proven", "expected_prs": [3482, 3533]},
    {"issue": 3731, "split": "test", "kind": "split-proven", "expected_prs": [3739, 3764]},
    # Dev set: prompt fixes and smoke only, never part of the decision gate.
    {"issue": 3458, "split": "dev", "kind": "observed-one-pr", "expected_prs": [3484]},
    {"issue": 3822, "split": "dev", "kind": "observed-one-pr", "expected_prs": [3858]},
    {"issue": 2899, "split": "dev", "kind": "split-proven", "expected_prs": [3470, 3499]},
    {"issue": 3043, "split": "dev", "kind": "split-proven", "expected_prs": [3126, 3504, 3508]},
]

OTHER_REPOS_CHECKED = {
    "pallets/werkzeug": {"multi_pr_issues": 1, "note": "PRs overlap src/werkzeug/wsgi.py and CHANGES.rst"},
    "python-poetry/poetry": {"multi_pr_issues": 1, "note": "PRs touch the same poetry.lock and pyproject.toml"},
    "urfave/cli": {"multi_pr_issues": 2, "note": "PRs overlap docs/v3/binary-size.md and command_setup.go"},
    "derailed/k9s": {"multi_pr_issues": 1, "note": "PRs overlap README.md; one PR needs the other's API"},
    "pallets/flask": {"multi_pr_issues": 0},
    "encode/httpx": {"multi_pr_issues": 0},
    "Textualize/rich": {"multi_pr_issues": 0},
    "Textualize/textual": {"multi_pr_issues": 0},
    "pallets/jinja": {"multi_pr_issues": 0},
    "encode/starlette": {"multi_pr_issues": 0},
    "psf/requests": {"multi_pr_issues": 0},
    "pydantic/pydantic": {"multi_pr_issues": 0},
    "alecthomas/kong": {"multi_pr_issues": 0},
    "jesseduffield/lazygit": {"multi_pr_issues": 0},
    "charmbracelet/lipgloss": {"multi_pr_issues": 0},
    "charmbracelet/bubbletea": {"multi_pr_issues": 0},
    "sharkdp/fd": {"multi_pr_issues": 0},
    "sharkdp/bat": {"multi_pr_issues": 0},
    "BurntSushi/ripgrep": {"multi_pr_issues": 0},
    "junegunn/fzf": {"multi_pr_issues": 0},
}


def gh_api(path: str, paginate: bool = False):
    cmd = ["gh", "api", path]
    if paginate:
        cmd.insert(2, "--paginate")
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"gh api {path} failed: {result.stderr.strip()[:300]}")
    text = result.stdout.strip()
    if paginate:
        # --paginate concatenates JSON arrays; decode them into one list.
        decoder = json.JSONDecoder()
        items, index = [], 0
        while index < len(text):
            while index < len(text) and text[index].isspace():
                index += 1
            if index >= len(text):
                break
            value, index = decoder.raw_decode(text, index)
            items.extend(value if isinstance(value, list) else [value])
        return items
    return json.loads(text)


def merged_prs_2026() -> dict[int, list[int]]:
    result = subprocess.run(
        [
            "gh", "pr", "list", "-R", REPO, "--state", "merged", "--limit", "500",
            "--search", f"merged:>={WINDOW_START}",
            "--json", "number,mergedAt,closingIssuesReferences",
        ],
        capture_output=True, text=True,
    )
    if result.returncode != 0:
        raise RuntimeError(f"gh pr list failed: {result.stderr.strip()[:300]}")
    prs = json.loads(result.stdout)
    by_issue: dict[int, list[int]] = {}
    for pr in prs:
        for ref in pr.get("closingIssuesReferences") or []:
            by_issue.setdefault(int(ref["number"]), []).append(int(pr["number"]))
    return by_issue


PR_URL_RE = re.compile(r"(?:https?://)?github\.com/" + re.escape(REPO) + r"/pull/\d+(?:/[^\s)\]>\"']*)?")
PULL_REF_RE = re.compile(r"\bpull/(\d+)\b")
HASH_REF_RE = re.compile(r"#(\d+)\b")
HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.DOTALL)
REDACTED_LINK = "[pull request link removed]"
REDACTED_NUMBER = "[pull request removed]"


class PrNumberCache:
    def __init__(self) -> None:
        self._is_pr: dict[int, bool] = {}

    def is_pr(self, number: int) -> bool:
        if number not in self._is_pr:
            try:
                issue = gh_api(f"repos/{REPO}/issues/{number}")
                self._is_pr[number] = "pull_request" in issue
            except RuntimeError:
                self._is_pr[number] = False
        return self._is_pr[number]


def sanitize_text(text: str, linked_prs: set[int], cache: PrNumberCache, stats: dict) -> str:
    def drop_html_comment(_match: re.Match) -> str:
        stats["html_comments"] += 1
        return ""

    text = HTML_COMMENT_RE.sub(drop_html_comment, text)

    def replace_link(match: re.Match) -> str:
        stats["pr_links"] += 1
        return REDACTED_LINK

    text = PR_URL_RE.sub(replace_link, text)

    def replace_pull_ref(match: re.Match) -> str:
        stats["pr_numbers"] += 1
        return REDACTED_NUMBER

    text = PULL_REF_RE.sub(replace_pull_ref, text)

    def replace_hash_ref(match: re.Match) -> str:
        number = int(match.group(1))
        if number in linked_prs or cache.is_pr(number):
            stats["pr_numbers"] += 1
            return REDACTED_NUMBER
        return match.group(0)

    return HASH_REF_RE.sub(replace_hash_ref, text)


def normalize_title(title: str) -> str:
    return re.sub(r"\s+", " ", title.replace("`", "").lower()).strip()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="eval/outer/planner")
    args = parser.parse_args()
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    by_issue = merged_prs_2026()
    cache = PrNumberCache()
    cases = []
    labels = {}
    redaction_stats = {"pr_links": 0, "pr_numbers": 0, "html_comments": 0}
    leak_warnings: list[str] = []

    for spec in CASE_SPECS:
        issue_number = spec["issue"]
        linked = sorted(set(by_issue.get(issue_number, [])))
        if linked != sorted(spec["expected_prs"]):
            raise RuntimeError(
                f"issue #{issue_number}: history links PRs {linked}, expected {spec['expected_prs']}"
            )
        if len(linked) < 2 and spec["kind"] == "split-proven":
            raise RuntimeError(f"issue #{issue_number}: split-proven needs 2+ PRs, got {linked}")
        if len(linked) != 1 and spec["kind"] == "observed-one-pr":
            raise RuntimeError(f"issue #{issue_number}: observed-one-pr needs 1 PR, got {linked}")

        issue = gh_api(f"repos/{REPO}/issues/{issue_number}")
        comments = gh_api(f"repos/{REPO}/issues/{issue_number}/comments?per_page=100", paginate=True)

        pr_details = []
        for number in linked:
            pr = gh_api(f"repos/{REPO}/pulls/{number}")
            if pr.get("merged_at") is None:
                raise RuntimeError(f"PR #{number} is not merged")
            if not str(pr["merged_at"]).startswith("2026-"):
                raise RuntimeError(f"PR #{number} merged outside 2026: {pr['merged_at']}")
            files = gh_api(f"repos/{REPO}/pulls/{number}/files?per_page=100", paginate=True)
            commit = gh_api(f"repos/{REPO}/commits/{pr['merge_commit_sha']}")
            parent = commit["parents"][0]["sha"] if commit.get("parents") else None
            if parent is None:
                raise RuntimeError(f"PR #{number} merge commit has no parent")
            pr_details.append({
                "number": number,
                "title": pr["title"],
                "url": pr["html_url"],
                "created_at": pr["created_at"],
                "merged_at": pr["merged_at"],
                "merge_commit": pr["merge_commit_sha"],
                "merge_parent": parent,
                "base_ref": pr["base"]["ref"],
                "base_sha": pr["base"]["sha"],
                "files": [f["filename"] for f in files],
            })

        pr_details.sort(key=lambda item: item["merged_at"])
        first_pr = pr_details[0]
        base_commit = first_pr["merge_parent"]
        cutoff = min(item["created_at"] for item in pr_details)
        # The base state must be the commit just before the first merge; record when
        # GitHub's recorded base sha differs (PR rebased or branch moved).
        base_sha_differs = first_pr["base_sha"] != base_commit

        linked_set = set(linked)
        kept_comments = [c for c in comments if str(c["created_at"]) < cutoff]
        issue_body = sanitize_text(issue.get("body") or "", linked_set, cache, redaction_stats)
        comments_out = []
        for c in kept_comments:
            body = sanitize_text(c.get("body") or "", linked_set, cache, redaction_stats)
            comments_out.append({
                "author": c["user"]["login"],
                "created_at": c["created_at"],
                "body": body,
            })

        state_at_cutoff = "closed" if issue.get("closed_at") and str(issue["closed_at"]) < cutoff else "open"
        case_id = f"{REPO.replace('/', '-')}-{issue_number}"
        cases.append({
            "id": case_id,
            "split": spec["split"],
            "repo": REPO,
            "base_commit": base_commit,
            "cutoff": cutoff,
            "issue": {
                "number": issue_number,
                "title": issue["title"],
                "author": issue["user"]["login"],
                "created_at": issue["created_at"],
                "state_at_cutoff": state_at_cutoff,
                "labels": sorted(label["name"] for label in issue.get("labels", [])),
                "body": issue_body,
                "comments": comments_out,
            },
        })

        # Leak check: linked PR numbers, links and titles must not survive in the snapshot.
        snapshot_text = "\n".join(
            [issue["title"], issue_body] + [c["body"] for c in comments_out]
        )
        for item in pr_details:
            if f"pull/{item['number']}" in snapshot_text:
                leak_warnings.append(f"{case_id}: PR #{item['number']} link remains")
            if re.search(rf"#{item['number']}\b", snapshot_text):
                leak_warnings.append(f"{case_id}: PR #{item['number']} number remains")
            norm_title = normalize_title(item["title"])
            if len(norm_title) >= 12 and norm_title in normalize_title(snapshot_text):
                leak_warnings.append(f"{case_id}: PR #{item['number']} title remains: {item['title']}")

        file_sets = [set(item["files"]) for item in pr_details]
        disjoint = True
        for i in range(len(file_sets)):
            for j in range(i + 1, len(file_sets)):
                if file_sets[i] & file_sets[j]:
                    disjoint = False
        merged_separately = len({item["merge_commit"] for item in pr_details}) == len(pr_details)
        parallel_gold = bool(spec["kind"] == "split-proven" and disjoint and merged_separately)
        if spec["kind"] == "split-proven" and not disjoint:
            overlap = sorted(
                {f for i in range(len(file_sets)) for j in range(i + 1, len(file_sets)) for f in file_sets[i] & file_sets[j]}
            )
        else:
            overlap = []

        labels[case_id] = {
            "split": spec["split"],
            "kind": spec["kind"],
            "gold_split": spec["kind"] == "split-proven",
            "parallel_gold": parallel_gold,
            "disjoint_files": disjoint,
            "merged_separately": merged_separately,
            "overlapping_files": overlap,
            "issue_number": issue_number,
            "prs": [
                {
                    "number": item["number"],
                    "title": item["title"],
                    "url": item["url"],
                    "created_at": item["created_at"],
                    "merged_at": item["merged_at"],
                    "merge_commit": item["merge_commit"],
                    "base_ref": item["base_ref"],
                    "files": item["files"],
                }
                for item in pr_details
            ],
            "base_commit": base_commit,
            "base_sha_differs_from_pr_base": base_sha_differs,
            "evidence_url": issue["html_url"],
            "label_source": "git-history",
            "labeled_by": "freeze_planner_cases.py via gh api (closingIssuesReferences, merged PRs, files, merge commits)",
            "labeled_at": FROZEN_AT,
        }

    if leak_warnings:
        print("LEAK WARNINGS:", file=sys.stderr)
        for warning in leak_warnings:
            print("  -", warning, file=sys.stderr)
        return 1

    cases_doc = {
        "schema": "outer-planner-cases/v1",
        "frozen_at": FROZEN_AT,
        "cases": cases,
    }
    labels_doc = {
        "schema": "outer-planner-labels/v1",
        "frozen_at": FROZEN_AT,
        "cases": labels,
    }
    meta_doc = {
        "schema": "outer-planner-meta/v1",
        "frozen_at": FROZEN_AT,
        "repo": REPO,
        "window": f"merged PRs {WINDOW_START}..{FROZEN_AT}",
        "method": (
            "Issue links come from merged PR closingIssuesReferences. "
            "observed-one-pr: issue closed by one merged PR; split-proven: issue closed by 2+ merged PRs. "
            "Base commit is the parent of the first merged linked PR's merge commit; issue comments at or after "
            "the first linked PR's created_at are dropped. Labels and provenance are in labels.json; planner "
            "inputs are in cases.json only."
        ),
        "selection_notes": [
            "pallets/click 2026 history had 16 multi-PR issue links; dedupe by PR group left 10 distinct groups.",
            "Excluded #3930 (still open on the freeze date) and #3907 (release chore).",
            "Checked 20 other active repos for multi-PR issues; the few found overlap or depend on each other, "
            "so no other repo contributed a disjoint split-proven case.",
            "Split-proven #2757 is parallel gold (disjoint files, separate docs); the other split-proven cases "
            "overlap and are split-needed gold only, per plan.md.",
        ],
        "dev_test_split": {
            "test": [c["id"] for c in cases if c["split"] == "test"],
            "dev": [c["id"] for c in cases if c["split"] == "dev"],
        },
        "counts": {
            "test": sum(1 for c in cases if c["split"] == "test"),
            "dev": sum(1 for c in cases if c["split"] == "dev"),
            "observed_one_pr": sum(1 for s in CASE_SPECS if s["kind"] == "observed-one-pr"),
            "split_proven": sum(1 for s in CASE_SPECS if s["kind"] == "split-proven"),
        },
        "leakage_control": {
            "cutoff_rule": "comments with created_at >= first linked PR created_at are dropped",
            "redactions": "HTML template comments removed; PR links replaced with [pull request link removed]; PR numbers replaced with [pull request removed]",
            "redaction_counts": redaction_stats,
            "workspace": "runner fetches only the base commit (depth 1), removes the remote and leaves no other refs",
            "network": "codex runs with --sandbox read-only (blocks network and writes) and the prompt forbids network use",
            "residual": (
                "pallets/click is public; a model may have seen the repository or issue in training. "
                "Issue text can mention earlier unrelated PRs/issues; those references stay as issue context "
                "unless they are a PR link or PR number."
            ),
        },
        "other_repos_checked": OTHER_REPOS_CHECKED,
        "limits": [
            "observed-one-pr does not prove no split was possible.",
            "The real split is one valid answer, not the only one.",
            "Report split decisions as rates, not absolute errors. No LLM judge in v1.",
        ],
    }

    def write_json(name: str, doc) -> None:
        (out_dir / name).write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    write_json("cases.json", cases_doc)
    write_json("labels.json", labels_doc)
    write_json("meta.json", meta_doc)

    manifest_lines = []
    for name in ("cases.json", "labels.json", "meta.json"):
        digest = hashlib.sha256((out_dir / name).read_bytes()).hexdigest()
        manifest_lines.append(f"{digest}  {name}")
    (out_dir / "manifest.sha256").write_text("\n".join(manifest_lines) + "\n", encoding="utf-8")

    print(json.dumps({
        "cases": len(cases),
        "test": meta_doc["counts"]["test"],
        "dev": meta_doc["counts"]["dev"],
        "redactions": redaction_stats,
        "labels": {k: (v["kind"], v["parallel_gold"]) for k, v in labels.items()},
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
