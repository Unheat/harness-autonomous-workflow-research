```json
{
  "goalContract": {
    "id": "click-confirm-ansi",
    "goal": "Make CliRunner with color=False strip ANSI escape codes from click.confirm and click.prompt output, matching click.echo behavior.",
    "nonGoals": [
      "Do not change the ANSI stripping algorithm or public API.",
      "Do not alter output when CliRunner color=True.",
      "Do not change unrelated terminal, pager, progress bar, or error output formatting.",
      "Do not add support for terminal environments beyond the existing test runner behavior."
    ],
    "acceptanceCriteria": [
      "Invoking a command that calls click.confirm(click.style('Hello World!', fg='green'), abort=True) with CliRunner input='Y' and color=False produces exactly 'Hello World! [y/N]: Y\\n' with no ANSI escape sequences.",
      "The equivalent click.prompt prompt text is stripped when the runner uses color=False, including styled prompt text.",
      "CliRunner with color=True preserves ANSI codes in prompt output.",
      "Existing confirm, prompt, and color-related tests continue to pass."
    ],
    "verificationCommands": [
      "pytest -q tests/test_testing.py tests/test_termui.py"
    ],
    "allowedPaths": [
      "src/click/testing.py",
      "src/click/termui.py",
      "tests/test_testing.py",
      "tests/test_termui.py",
      "CHANGES.md"
    ],
    "stopConditions": [
      "Stop and escalate if fixing the bug requires changing echo's color semantics, public APIs, or files outside allowedPaths.",
      "Stop and escalate if the prompt fix would break color=True output or cause unrelated test failures."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 45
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
        "title": "Strip ANSI codes from click.confirm and prompt output when CliRunner color is disabled",
        "objective": "Trace how CliRunner's prompt capture writes click.confirm and click.prompt text, then make color=False strip ANSI escape codes from the rendered prompt while preserving color=True behavior and existing echo stripping.",
        "dependsOn": [],
        "owns": [
          "src/click/testing.py",
          "src/click/termui.py",
          "tests/test_testing.py",
          "tests/test_termui.py"
        ],
        "mustNotTouch": [
          "src/click/utils.py",
          "src/click/_compat.py",
          "docs"
        ],
        "acceptanceCriteria": [
          "A regression test reproduces the issue: CliRunner(input='Y').invoke(confirm command, color=False) outputs exactly 'Hello World! [y/N]: Y\\n' without ANSI codes.",
          "Styled click.prompt text is also stripped when color=False.",
          "color=True continues to preserve ANSI escape codes in prompt output.",
          "Existing tests in tests/test_testing.py and tests/test_termui.py pass."
        ],
        "verificationCommands": [
          "pytest -q tests/test_testing.py tests/test_termui.py"
        ],
        "stopCondition": "Stop and escalate if the required change touches files outside owns or would change color=True output, echo behavior, or unrelated terminal formatting.",
        "doneCondition": "Regression tests cover click.confirm and click.prompt with color=False and color=True, the focused test suite passes, and only owned files are changed.",
        "baseCommit": "6ec99f89261b32f8a50848786eca055e1967659f"
      }
    ]
  }
}
```