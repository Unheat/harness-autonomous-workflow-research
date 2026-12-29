```json
{
  "goalContract": {
    "id": "click-3572-confirm-ansi",
    "goal": "Restore CliRunner color=False ANSI stripping for styled text passed to click.confirm and the shared prompt path, matching click.echo behavior.",
    "nonGoals": [
      "Changing public prompt or CliRunner APIs",
      "Removing ANSI styling when CliRunner(color=True) or an interactive color terminal is used",
      "Changing prompt input parsing, validation, abort behavior, or unrelated command output"
    ],
    "acceptanceCriteria": [
      "The issue reproduction passes: CliRunner().invoke(cmd_confirm, input=\"Y\", color=False).output equals \"Hello World! [y/N]: Y\\n\" with no ANSI escape sequences.",
      "Styled click.confirm and click.prompt text emitted through CliRunner is stripped with color=False and preserved with color=True.",
      "Prompt return values, validation, abort behavior, and normal click.echo behavior remain unchanged.",
      "Regression tests cover the issue reproduction and the shared prompt path, and the full non-stress test suite passes."
    ],
    "verificationCommands": [
      "python -m pytest tests/test_testing.py tests/test_termui.py -q",
      "python -m pytest -q"
    ],
    "allowedPaths": [
      "src/click/testing.py",
      "src/click/termui.py",
      "tests/test_testing.py",
      "tests/test_termui.py",
      "CHANGES.md"
    ],
    "stopConditions": [
      "Stop if the regression cannot be reproduced from the issue snapshot.",
      "Stop if fixing the regression requires changing public APIs or unrelated ANSI detection semantics.",
      "Stop if tests fail outside prompt and output handling."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "6ec99f89261b32f8a50848786eca055e1967659f"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Strip ANSI from styled CliRunner prompts when color is disabled",
        "objective": "Fix prompt output so ANSI-styled text passed to click.confirm and click.prompt is stripped under CliRunner(color=False), while preserving styling under color=True and in interactive terminals. Add regression tests and a concise 8.5.0 changelog entry.",
        "dependsOn": [],
        "owns": [
          "src/click/testing.py",
          "src/click/termui.py",
          "tests/test_testing.py",
          "tests/test_termui.py",
          "CHANGES.md"
        ],
        "mustNotTouch": [
          "pyproject.toml",
          "uv.lock",
          "src/click/core.py",
          "src/click/_compat.py",
          "src/click/utils.py",
          "docs/",
          "examples/"
        ],
        "acceptanceCriteria": [
          "CliRunner().invoke(cmd_confirm, input=\"Y\", color=False) produces exactly \"Hello World! [y/N]: Y\\n\" with no ANSI escape sequences when confirming click.style(\"Hello World!\", fg=\"green\").",
          "Styled confirm and prompt text follows the runner's color setting: ANSI is stripped for color=False and retained for color=True.",
          "Regression tests cover click.confirm and the shared prompt rendering path without changing prompt results, validation, or abort behavior.",
          "The focused prompt and runner tests plus the full non-stress test suite pass."
        ],
        "verificationCommands": [
          "python -m pytest tests/test_testing.py tests/test_termui.py -q",
          "python -m pytest -q"
        ],
        "stopCondition": "Stop and escalate if the fix requires touching unowned modules, changing public APIs, or if failures appear outside prompt and output handling.",
        "doneCondition": "The ANSI prompt regression is fixed, regression tests pass, and the full non-stress test suite passes.",
        "baseCommit": "6ec99f89261b32f8a50848786eca055e1967659f"
      }
    ]
  }
}
```