```json
{
  "goalContract": {
    "id": "click-3449-pager-stream-ownership",
    "goal": "Fix Click 8.4's pager stream wrapper so echo_via_pager and get_pager_file do not close a caller-owned stream such as CliRunner's captured sys.stdout, while preserving pager output and resource cleanup.",
    "nonGoals": [
      "Do not change CliRunner's capture modes, public API, or stream isolation semantics.",
      "Do not remove get_pager_file's color handling or its flush-on-exit behavior.",
      "Do not change the external pager subprocess lifecycle or terminal-detection rules."
    ],
    "acceptanceCriteria": [
      "The issue reproducer using echo_via_pager('Hello, Click!') inside CliRunner().invoke exits successfully without ValueError: I/O operation on closed file.",
      "The captured runner output contains the pager text, including the trailing newline added by echo_via_pager.",
      "A caller-owned binary-buffered TextIO supplied as the pager fallback remains open after get_pager_file exits, and pager writes still reach that stream with ANSI stripping honored according to color.",
      "get_pager_file still flushes the object it yields on both normal and exceptional exit, and pipe/temp-file pager cleanup remains intact.",
      "Regression tests and existing pager and testing suites pass from the repository root."
    ],
    "verificationCommands": [
      "python -c \"from click import command, echo_via_pager; from click.testing import CliRunner; @command()\\ndef cli(): echo_via_pager('Hello, Click!')\\nr = CliRunner().invoke(cli); assert r.exception is None, r.exception; assert r.output == 'Hello, Click!\\n', repr(r.output)\"",
      "python -m pytest tests/test_termui.py -k 'pager' -q",
      "python -m pytest tests/test_testing.py -q",
      "python -m pytest tests/test_utils.py -k pager -q"
    ],
    "allowedPaths": [
      "src/click/_termui_impl.py",
      "src/click/termui.py",
      "tests/test_termui.py",
      "tests/test_testing.py"
    ],
    "stopConditions": [
      "A worker is blocked or the validation or test retry cap is reached.",
      "The fix requires changing public CliRunner behavior, pager command construction, or files outside allowedPaths.",
      "The worker cannot make the regression test fail before the fix and pass after it, or new failures appear in the pager or testing suites."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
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
        "title": "Preserve caller-owned pager streams",
        "objective": "Fix get_pager_file and echo_via_pager so wrapping a binary-buffered TextIO stream does not close that stream when the pager context exits, while keeping pager output, ANSI handling, flushing, and real pager cleanup behavior intact. Add regression coverage for CliRunner plus echo_via_pager and for a caller-owned stream remaining open after pager use.",
        "dependsOn": [],
        "owns": [
          "src/click/_termui_impl.py",
          "src/click/termui.py",
          "tests/test_termui.py",
          "tests/test_testing.py"
        ],
        "mustNotTouch": [
          "src/click/testing.py",
          "src/click/_compat.py",
          "src/click/core.py",
          "tests/test_utils.py"
        ],
        "acceptanceCriteria": [
          "The issue reproducer succeeds under CliRunner and returns the expected pager text without ValueError: I/O operation on closed file.",
          "A caller-owned TextIO-backed stream remains open after get_pager_file exits, and subsequent writes to the caller's stream still work.",
          "Existing pager behavior for ANSI stripping and preservation, flush on normal and exceptional exit, and real pager process cleanup remains covered by passing tests.",
          "A regression test fails on the base commit and passes with the fix, and the focused pager, testing, and utils suites pass."
        ],
        "verificationCommands": [
          "python -c \"from click import command, echo_via_pager; from click.testing import CliRunner; @command()\\ndef cli(): echo_via_pager('Hello, Click!')\\nr = CliRunner().invoke(cli); assert r.exception is None, r.exception; assert r.output == 'Hello, Click!\\n', repr(r.output)\"",
          "python -m pytest tests/test_termui.py -k 'pager' -q",
          "python -m pytest tests/test_testing.py -q",
          "python -m pytest tests/test_utils.py -k pager -q"
        ],
        "stopCondition": "Stop and escalate if the fix requires changing CliRunner's public stream semantics, modifying files outside owns, or if pager and testing suites cannot pass after a focused fix.",
        "doneCondition": "The pager implementation no longer closes caller-owned streams, regression and existing pager/testing tests pass, and the reproducer succeeds.",
        "baseCommit": "a5f5aa6d4012d256ccca24638f2642fc371e9f77"
      }
    ]
  }
}
```