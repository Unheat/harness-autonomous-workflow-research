"""Wiring checks for repo-owned docs and prompt references.

Phrase checks on external prompt text are not behavior tests. These tests check
that pointers, required files and read-only roles resolve. Judge behavior is
checked by real-model evals (docs/swe-workflow.md).
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SWE_WORKFLOW_SKILL = ROOT / ".agents/skills/swe-workflow"
PROMPT_ROOTS = (".agents/", ".agent/", "references/", "docs/", "specs/", "tests/", "eval/")


def read(relative):
    return (ROOT / relative).read_text()


def flat(text):
    return " ".join(text.split())


def frontmatter(text):
    parts = text.split("---\n", 2)
    if len(parts) < 3 or parts[0] != "":
        raise AssertionError("missing frontmatter")
    fields = {}
    for line in parts[1].splitlines():
        if ":" in line and not line.startswith((" ", "\t")):
            key, value = line.split(":", 1)
            fields[key.strip()] = value.strip()
    return fields


def expand_braces(token):
    match = re.search(r"\{([^{}]+)\}", token)
    if not match:
        return [token]
    out = []
    for option in match.group(1).split(","):
        out.extend(expand_braces(token[:match.start()] + option + token[match.end():]))
    return out


def resolve(token):
    paths = []
    for expanded in expand_braces(token):
        base = SWE_WORKFLOW_SKILL if expanded.startswith("references/") else ROOT
        paths.append(base / expanded)
    return paths


class RepoWiring(unittest.TestCase):
    def test_pointer_paths_exist(self):
        rows = [line for line in read("AGENTS.md").splitlines() if line.startswith("|")]
        self.assertGreater(len(rows), 2, "pointer table not found")
        for row in rows:
            cells = row.strip("|").split("|")
            if len(cells) < 2:
                continue
            for token in re.findall(r"`([^`]+)`", cells[1]):
                if "/" not in token:
                    continue
                with self.subTest(pointer=token):
                    for path in resolve(token):
                        self.assertTrue(path.exists(), f"missing pointer target: {token}")

    def test_workflow_assets_exist(self):
        text = read("docs/swe-workflow.md")
        start = text.index("## Workspace assets")
        end = text.find("\n## ", start + 1)
        body = text[start:] if end == -1 else text[start:end]
        tokens = re.findall(r"`([^`]+)`", body)
        paths = [token for token in tokens if "/" in token]
        self.assertTrue(paths, "no asset paths found")
        for token in paths:
            with self.subTest(asset=token):
                for path in resolve(token):
                    self.assertTrue(path.exists(), f"missing asset: {token}")

    def test_workflow_doc_sections_have_content(self):
        text = read("docs/swe-workflow.md")
        for heading in ("Workflow Routing", "Judge Evals", "Product vs. Development"):
            with self.subTest(heading=heading):
                marker = f"## {heading}"
                self.assertIn(marker, text)
                start = text.index(marker) + len(marker)
                end = text.find("\n## ", start)
                body = text[start:] if end == -1 else text[start:end]
                self.assertTrue(body.strip(), f"empty section: {heading}")

    def test_agent_prompt_references_exist(self):
        for prompt in sorted((ROOT / ".agent/agents").glob("*.md")):
            text = prompt.read_text()
            for token in re.findall(r"`([^`\n]+)`", text):
                if not token.startswith(PROMPT_ROOTS):
                    continue
                with self.subTest(prompt=prompt.name, reference=token):
                    for path in resolve(token):
                        self.assertTrue(path.exists(), f"missing reference: {token}")

    def test_judge_agents_are_read_only(self):
        for name in ("judge-plan", "judge-pr"):
            with self.subTest(name=name):
                meta = frontmatter(read(f".agent/agents/{name}.md"))
                self.assertEqual(meta.get("name"), name)
                tools = {tool.strip() for tool in meta.get("tools", "").split(",")}
                self.assertFalse(tools & {"Edit", "Write", "Agent", "Skill"})
                denied = {tool.strip() for tool in meta.get("disallowedTools", "").split(",")}
                self.assertTrue({"Edit", "Write", "Agent"} <= denied)

    def test_sdd_worker_cannot_delegate(self):
        meta = frontmatter(read(".agent/agents/sdd-worker.md"))
        self.assertEqual(meta.get("name"), "sdd-worker")
        denied = {tool.strip() for tool in meta.get("disallowedTools", "").split(",")}
        self.assertTrue({"Agent", "Skill"} <= denied)

    def test_outer_loop_setup_assets(self):
        setup = read(".agents/skills/orchestrate/SETUP.md")
        for relative in (
            ".agents/skills/orchestrate/harnesses/freebuff.yaml",
            ".agents/skills/orchestrate/harnesses/capy.yaml",
            "docs/research/2026-12-24-capy-thread-captain-orchestration.md",
        ):
            with self.subTest(asset=relative):
                self.assertTrue((ROOT / relative).is_file(), f"missing asset: {relative}")
        setup_flat = flat(setup)
        for needle in (
            "Decision needed",
            "Setup report",
            "SETUP.md",
            "already set up",
            "set up with user action pending",
            "profile skills",
            "install --target",
            "Two harnesses in one workspace",
            "do not open or compare other harness bindings",
            "active harness",
        ):
            with self.subTest(needle=needle):
                self.assertIn(needle, setup_flat)
        freebuff = read(".agents/skills/orchestrate/harnesses/freebuff.yaml")
        capy = read(".agents/skills/orchestrate/harnesses/capy.yaml")
        self.assertIn("mode: session", freebuff)
        self.assertIn("start: thread", capy)
        self.assertIn("mode: subagent", capy)
        worker = flat(read(".agents/skills/orchestrate/worker.md"))
        for needle in (
            "Helper requests",
            "Helper results",
            "`session`",
            "independent judge",
            "Do not read harness binding files",
            "`research`",
            "cited research brief",
        ):
            with self.subTest(worker_needle=needle):
                self.assertIn(needle, worker)
        chief = flat(read(".agents/skills/orchestrate/SKILL.md"))
        for needle in (
            "One workspace can hold bindings for several harnesses",
            "Read only",
            "never fall back",
            "active harness",
            "/orchestrate --harness capy <goal>",
        ):
            with self.subTest(chief_needle=needle):
                self.assertIn(needle, chief)

    def test_installed_workflow_skills_are_complete(self):
        for name in ("swe-workflow", "judge-plan", "judge-pr"):
            with self.subTest(name=name):
                self.assertTrue((ROOT / f".agents/skills/{name}/SKILL.md").is_file())
        for name in ("judge-plan", "judge-pr"):
            for filename in ("rubric.md", "procedure.md"):
                with self.subTest(name=name, file=filename):
                    self.assertTrue((ROOT / f".agents/skills/{name}/{filename}").is_file())
        self.assertTrue((ROOT / ".agents/dormant/research/SKILL.md").is_file())


if __name__ == "__main__":
    unittest.main()
