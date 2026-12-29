"""Unit tests for the Q3 planner eval runner and case sanitization.

The frozen bundle and the deterministic scorer are covered by
tests/outer-planner-eval.test.ts; these tests cover the Python runner helpers
(prompt building, leak-free rendering, output parsing and summary gates).
"""
import importlib.util
import json
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNNERS = ROOT / "eval/outer/runners"
PLANNER_DIR = ROOT / "eval/outer/planner"


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


freeze = load_module("freeze_planner_cases", RUNNERS / "freeze_planner_cases.py")
runner = load_module("planner_eval", RUNNERS / "planner_eval.py")


def read_bundle():
    cases = json.loads((PLANNER_DIR / "cases.json").read_text())["cases"]
    labels = json.loads((PLANNER_DIR / "labels.json").read_text())["cases"]
    return cases, labels


class SanitizeTests(unittest.TestCase):
    def test_redacts_pr_links_and_numbers_but_keeps_issue_refs(self):
        class Cache:
            def is_pr(self, number):
                return number == 9001

        stats = {"pr_links": 0, "pr_numbers": 0, "html_comments": 0}
        text = (
            "<!-- template -->See https://github.com/pallets/click/pull/42 and #42, "
            "also #9001, issue #77 and pull/43."
        )
        out = freeze.sanitize_text(text, {42}, Cache(), stats)
        self.assertNotIn("pull/42", out)
        self.assertNotIn("#42", out)
        self.assertNotIn("#9001", out)
        self.assertNotIn("pull/43", out)
        self.assertNotIn("template", out)
        self.assertIn("#77", out)
        self.assertEqual(stats["pr_links"], 1)
        self.assertEqual(stats["pr_numbers"], 3)
        self.assertEqual(stats["html_comments"], 1)

    def test_normalize_title_folds_case_whitespace_and_backticks(self):
        self.assertEqual(
            freeze.normalize_title("Strip  ANSI from `confirm()`"),
            "strip ansi from confirm()",
        )


class PromptTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.skill_text = runner.SKILL_PATH.read_text()
        cls.profile_texts = {
            name: (runner.PROFILES_DIR / f"{name}.md").read_text() for name in runner.PROMPT_PROFILES
        }
        cls.cases, cls.labels = read_bundle()

    def test_prompt_contains_snapshot_and_base_commit_without_pr_data(self):
        for case in self.cases:
            prompt = runner.build_prompt(case, self.skill_text, self.profile_texts)
            self.assertIn(case["base_commit"], prompt)
            self.assertIn(case["issue"]["title"], prompt)
            self.assertIn("goalContract", prompt)
            self.assertIn("taskGraph", prompt)
            self.assertIn("read-only shell commands", prompt)
            self.assertIn("finish with the fenced JSON block as your final message", prompt)
            label = self.labels[case["id"]]
            for pr in label["prs"]:
                self.assertNotIn(f"pull/{pr['number']}", prompt)
                self.assertIsNone(re.search(rf"#{pr['number']}\b", prompt))
                title = freeze.normalize_title(pr["title"])
                if len(title) >= 12:
                    self.assertNotIn(title, freeze.normalize_title(prompt))

    def test_prompt_uses_cutoff_comments_only(self):
        case = next(entry for entry in self.cases if entry["id"] == "pallets-click-2819")
        prompt = runner.build_prompt(case, self.skill_text, self.profile_texts)
        self.assertIn("I have a created a PR. [pull request removed]", prompt)
        self.assertNotIn("proposed a definitive fix", prompt)
        self.assertNotIn("can you review and test it", prompt)

    def test_render_issue_handles_empty_comments(self):
        case = next(entry for entry in self.cases if entry["id"] == "pallets-click-2869")
        rendered = runner.render_issue(case)
        self.assertIn("Comments (0): none before the cutoff", rendered)


class CodexConfigTests(unittest.TestCase):
    def test_deepseek_overrides_use_9router_and_real_context_limit(self):
        overrides = runner.codex_config_overrides("100milionseek/deepseek-v4.1-flash-free", "high", [])
        self.assertIn('model_reasoning_effort="high"', overrides)
        self.assertIn('model_providers.deepseek.base_url="http://127.0.0.1:20128/v1"', overrides)
        self.assertIn('model_providers.deepseek.wire_api="responses"', overrides)
        self.assertIn('model_providers.deepseek.env_key="NINE_ROUTER_API_KEY"', overrides)
        self.assertIn("model_context_window=198000", overrides)
        self.assertFalse(any("model_max_output_tokens" in item for item in overrides))
        self.assertTrue(any(item.startswith("model_catalog_json=") for item in overrides))
        self.assertIn("features.standalone_web_search=false", overrides)

    def test_other_models_keep_only_reasoning_and_extra_config(self):
        overrides = runner.codex_config_overrides("gpt-6.1-sol", "medium", ['foo="bar"'])
        self.assertEqual(overrides, ['model_reasoning_effort="medium"', 'foo="bar"'])


class ParseTests(unittest.TestCase):
    def test_extracts_fenced_plan_from_prose(self):
        plan = {"goalContract": {"goal": "x"}, "taskGraph": {"tasks": []}}
        text = "Here is the plan:\n\n```json\n" + json.dumps(plan) + "\n```\n\nDone."
        parsed, error = runner.extract_plan_json(text)
        self.assertEqual(parsed, plan)
        self.assertIsNone(error)

    def test_extracts_raw_plan_object(self):
        plan = {"goalContract": {"goal": "x"}, "taskGraph": {"tasks": []}}
        parsed, error = runner.extract_plan_json("prefix " + json.dumps(plan) + " suffix")
        self.assertEqual(parsed, plan)
        self.assertIsNone(error)

    def test_rejects_json_without_plan_fields(self):
        parsed, error = runner.extract_plan_json('```json\n{"hello": "world"}\n```')
        self.assertIsNone(parsed)
        self.assertIn("no JSON object", error)

    def test_picks_last_valid_plan_block(self):
        first = {"goalContract": {"goal": "first"}, "taskGraph": {"tasks": []}}
        second = {"goalContract": {"goal": "second"}, "taskGraph": {"tasks": []}}
        text = f"```json\n{json.dumps(first)}\n```\nrevised:\n```json\n{json.dumps(second)}\n```"
        parsed, error = runner.extract_plan_json(text)
        self.assertIsNone(error)
        self.assertEqual(parsed["goalContract"]["goal"], "second")


class WorkspaceTests(unittest.TestCase):
    def test_workspace_check_requires_single_commit_without_refs_or_remotes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "ws"
            path.mkdir()
            git = lambda *args: subprocess.run(["git", "-C", str(path), *args], check=True, capture_output=True, text=True)
            subprocess.run(["git", "init", "-q", str(path)], check=True)
            git("config", "user.email", "t@example.com")
            git("config", "user.name", "t")
            (path / "a.txt").write_text("hi\n")
            git("add", "a.txt")
            git("commit", "-qm", "init")
            base = git("rev-parse", "HEAD").stdout.strip()
            git("checkout", "-q", "--detach", "HEAD")
            git("branch", "-D", git("for-each-ref", "--format=%(refname:short)", "refs/heads").stdout.strip())
            self.assertTrue(runner.workspace_is_valid(path, base))
            self.assertFalse(runner.workspace_is_valid(path, "0" * 40))
            git("branch", "extra")
            self.assertFalse(runner.workspace_is_valid(path, base))
            git("branch", "-D", "extra")
            self.assertTrue(runner.workspace_is_valid(path, base))
            git("remote", "add", "origin", "https://example.com/repo.git")
            self.assertFalse(runner.workspace_is_valid(path, base))


class SummaryTests(unittest.TestCase):
    def record(self, case_id, kind, *, validator=True, split_match=True, over=False, over_parallel=False,
               under=False, matched=False, overlap=0, f1=0.5, status="ok", parallel_gold=False):
        return {
            "case_id": case_id,
            "kind": kind,
            "parallel_gold": parallel_gold,
            "status": status,
            "scores": {
                "validatorPass": validator,
                "splitMatch": split_match,
                "overSplit": over,
                "overSplitParallel": over_parallel,
                "underSplit": under,
                "matchesRealPrGroups": matched,
                "parallelLeaseOverlapPairs": overlap,
                "fileSetF1": f1 if validator else None,
            },
        }

    def test_decision_gates_pass_when_thresholds_are_met(self):
        records = []
        for index in range(5):
            records.append(self.record(f"o{index}", "observed-one-pr", split_match=index < 5))
        for index in range(5):
            records.append(self.record(
                f"s{index}", "split-proven", split_match=index < 3, under=index >= 3,
                matched=index < 3, f1=1.0 if index < 3 else 0.2,
                parallel_gold=index == 0,
            ))
        summary = runner.summarize(records, "test", 10)
        self.assertEqual(summary["validator_pass"]["count"], 10)
        self.assertEqual(summary["split_decision_match"]["count"], 8)
        self.assertEqual(summary["observed_one_pr"]["over_split_parallel"], 0)
        self.assertEqual(summary["split_proven"]["matched_real_pr_groups"], 3)
        self.assertEqual(summary["decision_gates"], {
            "validator_pass_10_of_10": True,
            "split_match_at_least_8_of_10": True,
            "over_split_parallel_at_most_1_of_5": True,
            "split_proven_matched_at_least_3_of_5": True,
            "parallel_lease_overlap_zero": True,
        })

    def test_gates_fail_on_invalid_overlap_and_over_split(self):
        records = []
        for index in range(5):
            records.append(self.record(
                f"o{index}", "observed-one-pr",
                validator=index != 0, split_match=index > 2,
                over=index < 2, over_parallel=index in (1, 2),
                overlap=1 if index == 1 else 0,
            ))
        for index in range(5):
            records.append(self.record(f"s{index}", "split-proven", under=True, split_match=False))
        summary = runner.summarize(records, "test", 10)
        self.assertFalse(summary["decision_gates"]["validator_pass_10_of_10"])
        self.assertFalse(summary["decision_gates"]["split_match_at_least_8_of_10"])
        self.assertFalse(summary["decision_gates"]["over_split_parallel_at_most_1_of_5"])
        self.assertFalse(summary["decision_gates"]["split_proven_matched_at_least_3_of_5"])
        self.assertFalse(summary["decision_gates"]["parallel_lease_overlap_zero"])
        self.assertEqual(summary["parallel_lease_overlap"]["total_pairs"], 1)

    def test_non_test_split_has_no_decision_gates_and_reports_errors(self):
        records = [
            self.record("d0", "observed-one-pr"),
            {"case_id": "d1", "kind": "split-proven", "parallel_gold": False, "status": "timeout",
             "scores": {"validatorPass": False}},
        ]
        summary = runner.summarize(records, "dev", 10)
        self.assertNotIn("decision_gates", summary)
        self.assertEqual(summary["statuses"], {"ok": 1, "timeout": 1})
        self.assertEqual(summary["validator_pass"]["count"], 1)
        self.assertEqual(summary["split_decision_match"]["count"], 1)


if __name__ == "__main__":
    unittest.main()
