```json
{
  "goalContract": {
    "id": "pager-closed-stream-3449",
    "goal": "Fix get_pager_file so echo_via_pager no longer closes CliRunner's stdout stream, while preserving existing pager behavior.",
    "nonGoals": [
      "Changing CliRunner capture or isolation modes.",
      "Changing the public get_pager_file or echo_via_pager APIs.",
      "Updating release notes, metadata, or unrelated pager behavior."
    ],
    "acceptanceCriteria": [
      "A CliRunner invocation of a command calling echo_via_pager completes with exit code 0, captures the pager text, and raises no closed-file error during runner cleanup.",
      "Exiting a get_pager_file context leaves caller-owned text streams and their underlying buffers open and usable.",
      "Existing pager behavior remains intact, including ANSI stripping and preservation, flushing on exceptions, real pager output, and fallback behavior.",
      "A regression test covering echo_via_pager under CliRunner is added to the owned test file."
    ],
    "verificationCommands": [
      "python -m pytest tests/test_termui.py tests/test_testing.py -q",
      "python -m pytest tests/test_utils.py -k echo_via_pager -q"
    ],
    "allowedPaths": [
      "src/click/_termui_impl.py",
      "tests/test_termui.py"
    ],
    "stopConditions": [
      "Stop and report if the fix requires changing CliRunner isolation or capture semantics, the public pager APIs, or files outside the owned leases.",
      "Stop and report if preserving caller-owned streams conflicts with the existing real pager stream-ownership tests."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "a5f5aa6d4012d256ccca24638f2642fc371e9f77"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 1,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Preserve caller-owned streams in get_pager_file",
        "objective": "Prevent get_pager_file's TextIO wrapper from closing the underlying buffer of a caller-owned stream such as CliRunner's sys.stdout, restoring echo_via_pager under CliRunner without breaking pager output or resource handling. Add a regression test reproducing the reported command.",
        "dependsOn": [],
        "owns": [
          "src/click/_termui_impl.py",
          "tests/test_termui.py"
        ],
        "mustNotTouch": [
          "src/click/testing.py",
          "src/click/termui.py",
          "src/click/core.py",
          "pyproject.toml"
        ],
        "acceptanceCriteria": [
          "CliRunner().invoke on a command calling echo_via_pager(\"Hello, Click!\") returns exit code 0, records no exception, contains the expected pager text, and finishes runner cleanup without ValueError.",
          "After the get_pager_file context exits, a caller-owned text stream and its shared underlying buffer remain open and can still be written and flushed.",
          "Pager output with ANSI stripping or preservation, flushing on exceptions, real pager binary streams, and missing-pager fallbacks continue to behave as tested.",
          "The regression test exercises echo_via_pager through CliRunner and is included in tests/test_termui.py."
        ],
        "verificationCommands": [
          "python -m pytest tests/test_termui.py tests/test_testing.py -q",
          "python -m pytest tests/test_utils.py -k echo_via_pager -q"
        ],
        "stopCondition": "Stop and report if the fix requires changing CliRunner isolation or capture semantics, the public pager APIs, or files outside the owned leases, or if real pager stream ownership cannot be preserved.",
        "doneCondition": "The fix is implemented within the owned paths, the regression test is present, and all verification commands pass.",
        "baseCommit": "a5f5aa6d4012d256ccca24638f2642fc371e9f77"
      }
    ]
  }
}
```