#!/usr/bin/env python3
"""Planner backtest runner for the Q3 planner eval.

Input per case: the frozen issue snapshot and a repository workspace checked out
at the base commit only (no remote, no later commits, no PR refs). The planner
gets the deployed chief prompt and profiles, returns a goal-contract draft and
task graph, and the deterministic scorer approves and validates it against the
frozen labels.

Usage:
    python3 eval/outer/runners/planner_eval.py --split dev
    python3 eval/outer/runners/planner_eval.py --split test --model gpt-6.1-sol
"""

import argparse
import concurrent.futures
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
EVAL_DIR = REPO_ROOT / "eval"
sys.path.insert(0, str(EVAL_DIR))
import run_eval  # noqa: E402  (reuse the http transport shape)

SKILL_PATH = REPO_ROOT / ".agents/skills/orchestrate/SKILL.md"
PROFILES_DIR = REPO_ROOT / ".agents/skills/orchestrate/profiles"
BUNDLE_TS = REPO_ROOT / "eval/outer/shared/bundle.ts"
SCORER_TS = REPO_ROOT / "eval/outer/shared/score_planner.ts"
PROMPT_PROFILES = ("swe-workflow", "direct")

FENCED_RE = re.compile(r"```(?:json)?\s*\n(.*?)```", re.DOTALL)
STDERR_MODEL_RE = re.compile(r"^model:\s*(.+)$", re.MULTILINE)
STDERR_SESSION_RE = re.compile(r"^session id:\s*(.+)$", re.MULTILINE)
STDERR_CODEX_RE = re.compile(r"^OpenAI Codex\s+(.+)$", re.MULTILINE)


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def display_path(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(REPO_ROOT))
    except ValueError:
        return str(path)


def run_command(cmd: list[str], *, cwd: Path | None = None, timeout: int | None = None,
                input_text: str | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        cwd=str(cwd) if cwd is not None else None,
        input=input_text,
        capture_output=True,
        text=True,
        timeout=timeout,
    )


def verify_bundle(bundle_dir: Path) -> tuple[bool, dict]:
    result = run_command(["bun", str(BUNDLE_TS), "verify", "--dir", str(bundle_dir)], timeout=120)
    try:
        info = json.loads(result.stdout)
    except json.JSONDecodeError:
        info = {"ok": False, "errors": [result.stderr.strip() or result.stdout.strip()]}
    return result.returncode == 0 and bool(info.get("ok")), info


def load_bundle_files(bundle_dir: Path) -> tuple[list[dict], dict, dict]:
    cases_doc = json.loads((bundle_dir / "cases.json").read_text(encoding="utf-8"))
    labels_doc = json.loads((bundle_dir / "labels.json").read_text(encoding="utf-8"))
    meta_doc = json.loads((bundle_dir / "meta.json").read_text(encoding="utf-8"))
    return cases_doc["cases"], labels_doc["cases"], meta_doc


def workspace_is_valid(path: Path, base_commit: str) -> bool:
    if not (path / ".git").exists():
        return False
    head = run_command(["git", "-C", str(path), "rev-parse", "HEAD"])
    if head.returncode != 0 or head.stdout.strip() != base_commit:
        return False
    count = run_command(["git", "-C", str(path), "rev-list", "--all", "--count"])
    if count.returncode != 0 or count.stdout.strip() != "1":
        return False
    refs = run_command(["git", "-C", str(path), "for-each-ref", "--format=%(refname)"])
    if refs.returncode != 0 or refs.stdout.strip() != "":
        return False
    remotes = run_command(["git", "-C", str(path), "remote"])
    if remotes.returncode != 0 or remotes.stdout.strip() != "":
        return False
    return True


def prepare_workspace(workdir: Path, case: dict) -> Path:
    path = workdir / case["id"]
    base_commit = case["base_commit"]
    if workspace_is_valid(path, base_commit):
        return path
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True)
    steps = [
        ["git", "init", "-q"],
        ["git", "remote", "add", "origin", f"https://github.com/{case['repo']}.git"],
        ["git", "fetch", "-q", "--depth", "1", "origin", base_commit],
        ["git", "checkout", "-q", "--detach", "FETCH_HEAD"],
        ["git", "remote", "remove", "origin"],
        ["git", "reflog", "expire", "--expire=now", "--all"],
        ["git", "gc", "-q", "--prune=now"],
    ]
    for step in steps:
        result = run_command(step, cwd=path, timeout=600)
        if result.returncode != 0:
            raise RuntimeError(f"workspace step failed in {path}: {' '.join(step)}: {result.stderr.strip()[:300]}")
    for name in ("FETCH_HEAD", "ORIG_HEAD"):
        target = path / ".git" / name
        if target.exists():
            target.unlink()
    if not workspace_is_valid(path, base_commit):
        raise RuntimeError(f"workspace check failed for {case['id']} at {base_commit}")
    return path


def render_issue(case: dict) -> str:
    issue = case["issue"]
    labels = ", ".join(issue["labels"]) if issue["labels"] else "none"
    parts = [
        f"- Issue: #{issue['number']}",
        f"- Title: {issue['title']}",
        f"- Author: {issue['author']}",
        f"- Created: {issue['created_at']}",
        f"- Labels: {labels}",
        "- Body:",
        "",
        issue["body"].strip() or "(empty body)",
        "",
    ]
    comments = issue["comments"]
    if comments:
        parts.append(f"- Comments ({len(comments)}):")
        for comment in comments:
            parts.extend([
                "",
                f"  [{comment['created_at']}] {comment['author']}:",
                comment["body"].strip(),
            ])
    else:
        parts.append("- Comments (0): none before the cutoff")
    return "\n".join(parts)


OUTPUT_SHAPE = """{
  "goalContract": {
    "id": "short-case-id",
    "goal": "one sentence",
    "nonGoals": ["..."],
    "acceptanceCriteria": ["..."],
    "verificationCommands": ["..."],
    "allowedPaths": ["..."],
    "stopConditions": ["..."],
    "budget": {"maxUsd": 5, "maxMinutes": 60},
    "baseSha": "<base commit>"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "...",
        "objective": "...",
        "dependsOn": [],
        "owns": ["path/or/dir"],
        "mustNotTouch": ["..."],
        "acceptanceCriteria": ["..."],
        "verificationCommands": ["..."],
        "stopCondition": "...",
        "doneCondition": "...",
        "baseCommit": "<base commit>"
      }
    ]
  }
}"""


def build_prompt(case: dict, skill_text: str, profile_texts: dict[str, str]) -> str:
    profiles = "\n\n".join(
        f"### Profile `{name}` ({name}.md)\n\n{profile_texts[name].strip()}" for name in PROMPT_PROFILES
    )
    return f"""\
{skill_text.strip()}

## Worker profiles

{profiles}

---

# Planner eval case

You are the outer-loop planner (chief) for one frozen backtest case. Plan the work described by the issue snapshot below against the repository checked out in the current working directory, which is detached at the base commit. Work only from the issue snapshot and the repository. Do not use the network, do not look up the issue or any pull request, and do not modify the repository.

You may run read-only shell commands to inspect the repository (for example `rg`, `sed -n`, `ls`, `git show`). Keep the inspection brief and read only what you need to ground paths and verification commands. Do not end a turn with a progress note alone: call a tool directly when you need to inspect, and finish with the fenced JSON block as your final message.

The eval runner acts as the human approver: after you answer it pins your goal-contract draft, sets the task graph's `goalContractHash` and runs the validator. Do not run `orchestrate` and do not write files.

- Repository: {case['repo']}
- Base commit: {case['base_commit']}
- Issue snapshot (cut at {case['cutoff']}; later comments removed):

{render_issue(case)}

# Output

Follow the chief prompt's split rule and task schema. Return only one fenced JSON block with this shape (the runner adds approval, version, contentHash and goalContractHash):

```json
{OUTPUT_SHAPE}
```

Rules for the plan draft:
- The task graph may hold one task or several; follow the chief prompt's split rule.
- `goalContract.baseSha` and every task's `baseCommit` must be the base commit above.
- Every task needs a profile that serves its kind (see the profiles above), at least one `owns` lease, at least one acceptance criterion, at least one verification command, and a stop and done condition.
- `verificationCommands` must be runnable from the repository root.
- End your final message with the fenced JSON block and no prose after it.
"""


def extract_plan_json(text: str) -> tuple[dict | None, str | None]:
    for match in reversed(FENCED_RE.findall(text)):
        candidate = match.strip()
        try:
            parsed = json.loads(candidate)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict) and "goalContract" in parsed and "taskGraph" in parsed:
            return parsed, None
    decoder = json.JSONDecoder()
    best = None
    index = 0
    while index < len(text):
        brace = text.find("{", index)
        if brace == -1:
            break
        try:
            parsed, end = decoder.raw_decode(text, brace)
            if isinstance(parsed, dict) and "goalContract" in parsed and "taskGraph" in parsed:
                best = parsed
            index = max(end, brace + 1)
        except json.JSONDecodeError:
            index = brace + 1
    if best is not None:
        return best, None
    return None, "no JSON object with goalContract and taskGraph found in model output"


DEEPSEEK_EFFORTS = ("low", "high", "max")


def codex_config_overrides(model: str, reasoning: str, extra: list[str]) -> list[str]:
    overrides = [f'model_reasoning_effort="{reasoning}"']
    if "deepseek" in model:
        catalog = str(Path.home() / ".codex/models.json")
        overrides.extend([
            'model_provider="deepseek"',
            'model_providers.deepseek.name="9router (100milionseek)"',
            'model_providers.deepseek.base_url="http://127.0.0.1:20128/v1"',
            'model_providers.deepseek.wire_api="responses"',
            'model_providers.deepseek.env_key="NINE_ROUTER_API_KEY"',
            "model_context_window=198000",
            f'model_catalog_json="{catalog}"',
            "features.standalone_web_search=false",
        ])
    overrides.extend(extra)
    return overrides


def call_codex(prompt: str, workspace: Path, model: str, reasoning: str, outfile: Path, timeout: int,
               extra_config: list[str] | None = None) -> dict:
    cmd = [
        "codex", "exec",
        "--sandbox", "read-only",
        "--ephemeral",
        "--ignore-user-config",
        "-m", model,
    ]
    for item in codex_config_overrides(model, reasoning, extra_config or []):
        cmd.extend(["-c", item])
    cmd.extend([
        "-C", str(workspace),
        "--skip-git-repo-check",
        "-o", str(outfile),
        "-",
    ])
    started = time.monotonic()
    try:
        result = run_command(cmd, cwd=workspace, timeout=timeout, input_text=prompt)
        return {
            "stdout": result.stdout,
            "stderr": result.stderr,
            "exit_code": result.returncode,
            "duration_s": round(time.monotonic() - started, 2),
            "timed_out": False,
        }
    except subprocess.TimeoutExpired as error:
        return {
            "stdout": (error.stdout or "") if isinstance(error.stdout, str) else "",
            "stderr": (error.stderr or "") if isinstance(error.stderr, str) else "",
            "exit_code": None,
            "duration_s": round(time.monotonic() - started, 2),
            "timed_out": True,
        }


def call_claude(prompt: str, workspace: Path, model: str, timeout: int) -> dict:
    cmd = ["claude", "-p", "--model", model]
    started = time.monotonic()
    try:
        result = run_command(cmd, cwd=workspace, timeout=timeout, input_text=prompt)
        return {
            "stdout": result.stdout,
            "stderr": result.stderr,
            "exit_code": result.returncode,
            "duration_s": round(time.monotonic() - started, 2),
            "timed_out": False,
        }
    except subprocess.TimeoutExpired as error:
        return {
            "stdout": (error.stdout or "") if isinstance(error.stdout, str) else "",
            "stderr": (error.stderr or "") if isinstance(error.stderr, str) else "",
            "exit_code": None,
            "duration_s": round(time.monotonic() - started, 2),
            "timed_out": True,
        }


def resolve_http_settings(args) -> tuple[str, str, str]:
    file_config = run_eval.load_env_file(EVAL_DIR / ".env")
    endpoint = args.endpoint or os.environ.get("EVAL_BASE_URL") or file_config.get("EVAL_BASE_URL") or run_eval.DEFAULT_BASE_URL
    api_key = args.api_key or os.environ.get("EVAL_API_KEY") or file_config.get("EVAL_API_KEY") or ""
    model = args.model or os.environ.get("EVAL_MODEL") or file_config.get("EVAL_MODEL") or run_eval.DEFAULT_MODEL
    return endpoint, api_key, model


def call_http(prompt: str, model: str, endpoint: str, api_key: str, timeout: int) -> dict:
    started = time.monotonic()
    try:
        text = run_eval.call_http_api(prompt, model, endpoint, api_key, timeout)
        return {
            "stdout": text,
            "stderr": "",
            "exit_code": 0,
            "duration_s": round(time.monotonic() - started, 2),
            "timed_out": False,
        }
    except Exception as error:  # noqa: BLE001 - transport failures are recorded per case
        return {
            "stdout": "",
            "stderr": f"{type(error).__name__}: {error}",
            "exit_code": None,
            "duration_s": round(time.monotonic() - started, 2),
            "timed_out": False,
        }


def score_draft(bundle_dir: Path, case_id: str, draft_path: Path, approved_at: str) -> dict:
    cmd = [
        "bun", str(SCORER_TS),
        "--bundle", str(bundle_dir),
        "--case", case_id,
        "--draft", str(draft_path),
        "--profiles", str(PROFILES_DIR),
        "--approved-by", "human:planner-eval-runner",
        "--approved-at", approved_at,
    ]
    result = run_command(cmd, timeout=120)
    if result.returncode != 0:
        return {
            "caseId": case_id,
            "validatorPass": False,
            "validationErrors": [f"scorer failed: {result.stderr.strip()[:500] or result.stdout.strip()[:500]}"],
        }
    try:
        return json.loads(result.stdout)
    except json.JSONDecodeError:
        return {
            "caseId": case_id,
            "validatorPass": False,
            "validationErrors": [f"scorer returned invalid JSON: {result.stdout[:300]}"],
        }


def run_case(case: dict, label: dict, args, run_dir: Path, prompt_parts: dict) -> dict:
    case_id = case["id"]
    started_at = utc_now()
    prompt = build_prompt(case, prompt_parts["skill"], prompt_parts["profiles"])
    prompt_sha = sha256_text(prompt)
    raw_dir = run_dir / "raw"
    draft_dir = run_dir / "drafts"
    raw_dir.mkdir(parents=True, exist_ok=True)
    draft_dir.mkdir(parents=True, exist_ok=True)
    record = {
        "case_id": case_id,
        "split": case["split"],
        "kind": label["kind"],
        "parallel_gold": label["parallel_gold"],
        "started_at": started_at,
        "prompt_sha256": prompt_sha,
        "status": "error",
    }
    try:
        workspace = prepare_workspace(Path(args.workdir).expanduser(), case)
    except Exception as error:  # noqa: BLE001
        record["error"] = f"workspace: {error}"
        record["finished_at"] = utc_now()
        return record
    record["workspace"] = str(workspace)

    last_message_path = raw_dir / f"{case_id}.last.txt"
    if last_message_path.exists():
        last_message_path.unlink()
    if args.backend == "codex":
        call = call_codex(prompt, workspace, args.model, args.reasoning, last_message_path, args.timeout,
                          args.codex_config)
    elif args.backend == "cli":
        call = call_claude(prompt, workspace, args.model, args.timeout)
    else:
        endpoint, api_key, model = resolve_http_settings(args)
        args.model = model
        call = call_http(prompt, model, endpoint, api_key, args.timeout)

    (raw_dir / f"{case_id}.stderr.log").write_text(call["stderr"], encoding="utf-8")
    (raw_dir / f"{case_id}.stdout.log").write_text(call["stdout"], encoding="utf-8")
    model_reported = None
    session_id = None
    codex_version = None
    if call["stderr"]:
        match = STDERR_MODEL_RE.search(call["stderr"])
        if match:
            model_reported = match.group(1).strip()
        match = STDERR_SESSION_RE.search(call["stderr"])
        if match:
            session_id = match.group(1).strip()
        match = STDERR_CODEX_RE.search(call["stderr"])
        if match:
            codex_version = match.group(1).strip()
    record.update({
        "model_reported": model_reported,
        "session_id": session_id,
        "cli_version": codex_version,
        "duration_s": call["duration_s"],
        "exit_code": call["exit_code"],
    })
    if call["timed_out"]:
        record["status"] = "timeout"
        record["error"] = f"model call exceeded {args.timeout}s"
        record["finished_at"] = utc_now()
        return record
    call_failed = call["exit_code"] not in (0, None)
    if call_failed:
        record["status"] = "error"
        record["error"] = f"model call exited {call['exit_code']}: {call['stderr'][-400:]}"

    final_text = call["stdout"]
    if last_message_path.exists():
        final_text = last_message_path.read_text(encoding="utf-8")
    (raw_dir / f"{case_id}.md").write_text(final_text, encoding="utf-8")
    record["raw_output"] = display_path(raw_dir / f"{case_id}.md")

    draft, parse_error = extract_plan_json(final_text)
    if draft is None:
        record["status"] = "parse_error"
        record["error"] = parse_error
        draft_path = draft_dir / f"{case_id}.json"
        draft_path.write_text(json.dumps({"parse_error": parse_error}, indent=2) + "\n", encoding="utf-8")
    else:
        draft_path = draft_dir / f"{case_id}.json"
        draft_path.write_text(json.dumps(draft, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        if not call_failed:
            record["status"] = "ok"
    record["draft"] = display_path(draft_path)
    score = score_draft(Path(args.bundle), case_id, draft_path, utc_now())
    record["scores"] = score
    record["finished_at"] = utc_now()
    return record


def summarize(records: list[dict], split: str, test_case_count: int) -> dict:
    valid = [record for record in records if record.get("scores", {}).get("validatorPass") is True]
    validator_pass = len(valid)
    split_match = sum(1 for record in valid if record["scores"].get("splitMatch") is True)
    observed = [record for record in valid if record["kind"] == "observed-one-pr"]
    split_proven = [record for record in valid if record["kind"] == "split-proven"]
    overlap_cases = [record for record in valid if (record["scores"].get("parallelLeaseOverlapPairs") or 0) > 0]
    overlap_pairs = sum(record["scores"].get("parallelLeaseOverlapPairs") or 0 for record in valid)
    f1_values = [record["scores"]["fileSetF1"] for record in valid if record["scores"].get("fileSetF1") is not None]
    summary = {
        "total": len(records),
        "scored": len(valid),
        "statuses": {
            status: sum(1 for record in records if record["status"] == status)
            for status in sorted({record["status"] for record in records})
        },
        "validator_pass": {"count": validator_pass, "total": len(records)},
        "split_decision_match": {
            "count": split_match,
            "total": len(records),
            "valid_total": len(valid),
            "rate": round(split_match / len(records), 4) if records else 0.0,
        },
        "observed_one_pr": {
            "count": len(observed),
            "over_split": sum(1 for record in observed if record["scores"].get("overSplit") is True),
            "over_split_parallel": sum(1 for record in observed if record["scores"].get("overSplitParallel") is True),
        },
        "split_proven": {
            "count": len(split_proven),
            "under_split": sum(1 for record in split_proven if record["scores"].get("underSplit") is True),
            "matched_real_pr_groups": sum(1 for record in split_proven if record["scores"].get("matchesRealPrGroups") is True),
            "parallel_gold": sum(1 for record in split_proven if record["parallel_gold"]),
        },
        "parallel_lease_overlap": {"total_pairs": overlap_pairs, "cases_with_overlap": len(overlap_cases)},
        "file_set_f1": {
            "mean": round(sum(f1_values) / len(f1_values), 4) if f1_values else None,
            "per_case": {record["case_id"]: record["scores"].get("fileSetF1") for record in records},
        },
    }
    if split == "test" and len(records) == test_case_count and test_case_count == 10:
        summary["decision_gates"] = {
            "validator_pass_10_of_10": validator_pass == 10,
            "split_match_at_least_8_of_10": split_match >= 8,
            "over_split_parallel_at_most_1_of_5": summary["observed_one_pr"]["over_split_parallel"] <= 1,
            "split_proven_matched_at_least_3_of_5": summary["split_proven"]["matched_real_pr_groups"] >= 3,
            "parallel_lease_overlap_zero": overlap_pairs == 0,
        }
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Planner backtest runner (Q3 planner eval)")
    parser.add_argument("--bundle", default=str(REPO_ROOT / "eval/outer/planner"))
    parser.add_argument("--split", choices=["test", "dev", "all"], default="test")
    parser.add_argument("--backend", choices=["codex", "cli", "http"], default="codex")
    parser.add_argument("--model", default=None)
    parser.add_argument("--reasoning", default="medium", help="codex model_reasoning_effort")
    parser.add_argument("--codex-config", action="append", default=[], metavar="KEY=VALUE",
                        help="extra codex -c override (repeatable); deepseek models also get the 9router DeepSeek provider overrides")
    parser.add_argument("--workdir", default="~/.capy/work/planner-eval/workspaces")
    parser.add_argument("--results-dir", default=str(REPO_ROOT / "eval/outer/results"))
    parser.add_argument("--run-id", default=None)
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--timeout", type=int, default=900)
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--only", default=None, help="comma-separated case ids")
    parser.add_argument("--endpoint", default=None)
    parser.add_argument("--api-key", default=None)
    parser.add_argument("--dry-run", action="store_true", help="verify bundle, prepare workspaces and print the first prompt")
    args = parser.parse_args()

    if args.backend == "codex" and args.model is None:
        args.model = "gpt-6.1-sol"
    if args.backend == "cli" and args.model is None:
        args.model = "sonnet"
    if args.backend == "codex" and "deepseek" in args.model and args.reasoning not in DEEPSEEK_EFFORTS:
        args.reasoning = "high"

    bundle_dir = Path(args.bundle).resolve()
    ok, bundle_info = verify_bundle(bundle_dir)
    if not ok:
        print(json.dumps({"bundle": str(bundle_dir), "ok": False, "errors": bundle_info.get("errors")}, indent=2))
        return 1

    cases, labels, meta = load_bundle_files(bundle_dir)
    selected = [case for case in cases if args.split == "all" or case["split"] == args.split]
    if args.only:
        wanted = {item.strip() for item in args.only.split(",") if item.strip()}
        selected = [case for case in selected if case["id"] in wanted]
    if args.limit is not None:
        selected = selected[: args.limit]
    if not selected:
        print("no cases selected", file=sys.stderr)
        return 2

    skill_text = SKILL_PATH.read_text(encoding="utf-8")
    profile_texts = {name: (PROFILES_DIR / f"{name}.md").read_text(encoding="utf-8") for name in PROMPT_PROFILES}
    prompt_parts = {"skill": skill_text, "profiles": profile_texts}

    if args.dry_run:
        workspace = prepare_workspace(Path(args.workdir).expanduser(), selected[0])
        prompt = build_prompt(selected[0], skill_text, profile_texts)
        print(json.dumps({
            "bundle": bundle_info,
            "case": selected[0]["id"],
            "workspace": str(workspace),
            "prompt_sha256": sha256_text(prompt),
            "prompt_chars": len(prompt),
            "prompt_preview": prompt[:600],
        }, indent=2))
        return 0

    started_at = utc_now()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    run_id = args.run_id or f"{stamp}-{args.split}-{args.backend}-{args.model.replace('/', '-')}"
    run_dir = Path(args.results_dir) / run_id
    run_dir.mkdir(parents=True, exist_ok=True)

    records: list[dict] = []
    if args.workers <= 1:
        for case in selected:
            record = run_case(case, labels[case["id"]], args, run_dir, prompt_parts)
            records.append(record)
            print(f"{case['id']}: {record['status']} validator={record.get('scores', {}).get('validatorPass')}", flush=True)
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
            futures = {
                pool.submit(run_case, case, labels[case["id"]], args, run_dir, prompt_parts): case["id"]
                for case in selected
            }
            for future in concurrent.futures.as_completed(futures):
                record = future.result()
                records.append(record)
                print(f"{record['case_id']}: {record['status']} validator={record.get('scores', {}).get('validatorPass')}", flush=True)
        order = {case["id"]: index for index, case in enumerate(selected)}
        records.sort(key=lambda record: order[record["case_id"]])

    summary = summarize(records, args.split, sum(1 for case in cases if case["split"] == "test"))
    results = {
        "schema": "outer-planner-results/v1",
        "run_id": run_id,
        "started_at": started_at,
        "finished_at": utc_now(),
        "split": args.split,
        "bundle": {
            "dir": display_path(bundle_dir),
            "manifest_sha256": sha256_file(bundle_dir / "manifest.sha256"),
            "files": bundle_info.get("files"),
            "meta_frozen_at": meta.get("frozen_at"),
        },
        "config": {
            "backend": args.backend,
            "model": args.model,
            "reasoning": args.reasoning if args.backend == "codex" else None,
            "codex_config_overrides": codex_config_overrides(args.model, args.reasoning, args.codex_config) if args.backend == "codex" else None,
            "sandbox": "read-only" if args.backend == "codex" else None,
            "network": "blocked by codex read-only sandbox; prompt forbids network use" if args.backend == "codex" else "not sandboxed",
            "timeout_seconds": args.timeout,
            "workers": args.workers,
            "workdir": str(Path(args.workdir).expanduser()),
        },
        "prompt": {
            "skill_path": str(SKILL_PATH.relative_to(REPO_ROOT)),
            "skill_sha256": sha256_text(skill_text),
            "profiles": {name: sha256_text(profile_texts[name]) for name in PROMPT_PROFILES},
            "runner_sha256": sha256_file(Path(__file__)),
        },
        "cases": records,
        "summary": summary,
    }
    results_path = run_dir / "results.json"
    results_path.write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({"run_id": run_id, "results": display_path(results_path), "summary": summary}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
