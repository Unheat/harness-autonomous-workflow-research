```json
{
  "goalContract": {
    "id": "click-3731-tempfile-pager",
    "goal": "Fix Windows echo_via_pager so _tempfilepager yields a text-writable stream that get_pager_file can wrap, and always closes the temporary file before unlinking so original errors are not masked by WinError 32.",
    "nonGoals": [
      "Do not redesign _pipepager, _nullpager, or pager command selection.",
      "Do not change the public signatures or documented behavior of echo_via_pager or get_pager_file.",
      "Do not add Windows-only dependencies or require a real Windows terminal for regression coverage."
    ],
    "acceptanceCriteria": [
      "Writes of str through echo_via_pager and get_pager_file reach the tempfile pager without TypeError.",
      "_tempfilepager closes its temporary file before unlinking it on both success and exception paths.",
      "Exceptions raised while writing to the pager propagate after cleanup without being replaced by PermissionError or WinError 32.",
      "ANSI stripping and color preservation continue to work for tempfile pager output.",
      "Regression tests cover the tempfile pager path on non-Windows CI by forcing the relevant branch, and the existing pager tests pass."
    ],
    "verificationCommands": [
      "python -m pytest -q tests/test_utils/test_echo_via_pager.py tests/test_termui.py",
      "python -m pytest -q"
    ],
    "allowedPaths": [
      "src/click/_termui_impl.py",
      "tests/test_utils/test_echo_via_pager.py",
      "tests/test_termui.py"
    ],
    "stopConditions": [
      "Stop and escalate if the fix requires changing public pager APIs or backend selection.",
      "Stop and escalate if the regression cannot be exercised without Windows-specific CI or external pager binaries.",
      "Stop and escalate if unrelated pager behavior or files must be changed."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "9c4dfdaebe0e6b2aabc566eb81f6f10eb5cd6ea1"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 1,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Fix tempfile pager text wrapping and cleanup ordering",
        "objective": "In src/click/_termui_impl.py, make _tempfilepager yield a text stream backed by the temporary binary file so get_pager_file installs MaybeStripAnsi correctly, capture the filename for invocation, and close the stream before unlinking in both normal and exceptional exits. Add focused regressions in the pager tests covering str writes, color handling, successful pager invocation and cleanup, and exception propagation without masking cleanup failures.",
        "dependsOn": [],
        "owns": [
          "src/click/_termui_impl.py",
          "tests/test_utils/test_echo_via_pager.py",
          "tests/test_termui.py"
        ],
        "mustNotTouch": [
          "src/click/termui.py",
          "src/click/utils.py",
          "src/click/_compat.py",
          "pyproject.toml",
          ".github/**"
        ],
        "acceptanceCriteria": [
          "_tempfilepager yields a text-writable object whose binary buffer is discoverable by get_pager_file, allowing echo_via_pager to write str values.",
          "The tempfile pager closes its file before unlinking on successful completion and when writing raises an exception.",
          "A write-time exception propagates unchanged and leaves no open temporary file or unlink error behind.",
          "Tempfile pager output honors color=True and color=False consistent with existing MaybeStripAnsi behavior.",
          "Regression tests exercise the tempfile pager path on non-Windows CI by monkeypatching the platform/tty branch, and all existing pager tests remain passing."
        ],
        "verificationCommands": [
          "python -m pytest -q tests/test_utils/test_echo_via_pager.py tests/test_termui.py",
          "python -m pytest -q"
        ],
        "stopCondition": "Stop and escalate if the fix requires altering public pager APIs, changing platform backend selection, adding Windows-only test infrastructure, or touching files outside the lane lease.",
        "doneCondition": "The tempfile pager writes text successfully, closes before unlink in all exit paths, regression tests cover success and failure cleanup, and the listed verification commands pass.",
        "baseCommit": "9c4dfdaebe0e6b2aabc566eb81f6f10eb5cd6ea1"
      }
    ]
  }
}
```