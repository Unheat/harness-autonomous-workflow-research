```json
{
  "goalContract": {
    "id": "click-3449-pager-stream-ownership",
    "goal": "Fix get_pager_file so echo_via_pager no longer closes a caller-owned stdout stream under CliRunner, eliminating the Click 8.4 ValueError regression.",
    "nonGoals": [
      "Redesign pager selection, ANSI handling, or the public echo_via_pager and get_pager_file APIs.",
      "Change CliRunner capture semantics or its stream lifecycle implementation in src/click/testing.py.",
      "Add interactive pager support to CliRunner or require a real terminal or pager binary in tests."
    ],
    "acceptanceCriteria": [
      "A command that calls echo_via_pager succeeds under CliRunner().invoke with exit_code 0, no exception, and the expected captured output, matching the issue reproducer.",
      "The reproducer also succeeds when CliRunner uses capture=\"fd\".",
      "Exiting get_pager_file leaves a caller-owned text stream and its underlying buffer open when paging falls back to a TextIO stream, including CliRunner's redirected sys.stdout.",
      "Existing real-pager, ANSI stripping, flush-on-exception, and pager fallback behavior remains intact, with regression tests covering the stream ownership failure.",
      "CHANGES.rst contains an entry for issue 3449 under the unreleased 8.4.1 section."
    ],
    "verificationCommands": [
      "python -m pytest tests/test_termui.py tests/test_stream_lifecycle.py -q",
      "python -m pytest -q"
    ],
    "allowedPaths": [
      "src/click/_termui_impl.py",
      "src/click/termui.py",
      "tests/test_termui.py",
      "tests/test_stream_lifecycle.py",
      "CHANGES.rst"
    ],
    "stopConditions": [
      "The fix requires changing src/click/testing.py or another file outside allowedPaths.",
      "The focused reproducer still raises ValueError or loses output after the pager stream ownership fix.",
      "Real pager operation or existing public pager behavior cannot be preserved without an API change."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 45
    },
    "baseSha": "a5f5aa6d4012d256ccca24638f2642fc371e9f77"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Preserve caller-owned stdout when paging through get_pager_file",
        "objective": "Reproduce issue 3449, fix pager stream ownership in get_pager_file so wrapping a borrowed TextIO buffer does not close it when the pager context exits, and add regression coverage for echo_via_pager under CliRunner in sys and fd capture modes while preserving real pager behavior.",
        "dependsOn": [],
        "owns": [
          "src/click/_termui_impl.py",
          "src/click/termui.py",
          "tests/test_termui.py",
          "tests/test_stream_lifecycle.py",
          "CHANGES.rst"
        ],
        "mustNotTouch": [
          "src/click/testing.py",
          "src/click/_compat.py",
          "tests/test_testing.py",
          "pyproject.toml"
        ],
        "acceptanceCriteria": [
          "Add a regression test matching the issue reproducer: CliRunner().invoke on a command calling echo_via_pager(\"Hello, Click!\") returns exit_code 0, exception None, and captured \"Hello, Click!\\n\" output.",
          "Cover the echo_via_pager reproducer with both CliRunner capture modes, sys and fd.",
          "Add a lifecycle test proving that exiting get_pager_file does not close a caller-owned TextIO stream or its binary buffer when the fallback pager writes directly to that stream.",
          "Keep existing real pipe-pager and tempfile-pager output, ANSI handling, and exception flushing behavior passing without changing public APIs.",
          "Add an issue 3449 changelog entry under Version 8.4.1 in CHANGES.rst."
        ],
        "verificationCommands": [
          "python -m pytest tests/test_termui.py tests/test_stream_lifecycle.py -q",
          "python -m pytest -q"
        ],
        "stopCondition": "Stop and escalate if the regression cannot be fixed within owns, if the fix requires modifying CliRunner in src/click/testing.py or changing public get_pager_file or echo_via_pager behavior, or if real pager tests fail after the ownership change.",
        "doneCondition": "The new CliRunner echo_via_pager regression tests and caller-owned stream lifecycle test pass on the implemented change, the focused pager and lifecycle suites pass, the full pytest suite passes, and the changelog entry is present.",
        "baseCommit": "a5f5aa6d4012d256ccca24638f2642fc371e9f77"
      }
    ]
  }
}
```