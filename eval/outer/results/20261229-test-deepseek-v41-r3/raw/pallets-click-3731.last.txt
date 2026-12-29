```json
{
  "goalContract": {
    "id": "click-win-tempfile-pager-3731",
    "goal": "Fix the Windows tempfile pager so text writes succeed and cleanup closes the temporary file before unlinking, preventing WinError 32 from masking the underlying error.",
    "nonGoals": [
      "Changing public pager APIs or the behavior of POSIX pipe pagers.",
      "Adding dependencies or altering pager command discovery.",
      "Addressing unrelated pager terminal or subprocess behavior."
    ],
    "acceptanceCriteria": [
      "When the tempfile pager backend is selected, get_pager_file and echo_via_pager provide a stream that accepts str writes, preserves encoding, and applies or strips ANSI codes according to color.",
      "The temporary file is closed before it is unlinked on both successful completion and exceptions raised while writing or consuming the pager stream.",
      "An exception raised during writing propagates as the original exception instead of being replaced by a cleanup error.",
      "Regression tests exercise the tempfile pager path on every platform without a Windows-only skip, including successful text writes and mid-write failure cleanup.",
      "Existing pager behavior, including POSIX pipe paging and borrowed-stream ownership, remains intact."
    ],
    "verificationCommands": [
      "python -m pytest tests/test_termui.py tests/test_utils/test_echo_via_pager.py -q",
      "ruff check src/click/_termui_impl.py tests/test_termui.py"
    ],
    "allowedPaths": [
      "src/click/_termui_impl.py",
      "tests/test_termui.py",
      "tests/test_utils/test_echo_via_pager.py"
    ],
    "stopConditions": [
      "Stop and escalate if the fix requires changing a public API, altering POSIX pipe pager behavior, or modifying files outside the allowed paths.",
      "Stop and escalate if the failure cannot be exercised through the tempfile pager path on the current platform without relying on an actual Windows host."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "9c4dfdaebe0e6b2aabc566eb81f6f10eb5cd6ea1"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Fix Windows tempfile pager text writes and cleanup order",
        "objective": "Correct the tempfile pager so its yielded stream works for text writes through get_pager_file and echo_via_pager, including ANSI handling and encoding, and ensure the temporary file is always closed before unlinking so cleanup cannot mask write exceptions. Add cross-platform regression coverage that forces the tempfile pager backend.",
        "dependsOn": [],
        "owns": [
          "src/click/_termui_impl.py",
          "tests/test_termui.py",
          "tests/test_utils/test_echo_via_pager.py"
        ],
        "mustNotTouch": [
          "src/click/termui.py",
          "pyproject.toml"
        ],
        "acceptanceCriteria": [
          "The tempfile pager yields or supplies a text-writable stream that accepts str through get_pager_file and echo_via_pager while preserving the selected encoding and color behavior.",
          "Temporary file cleanup closes the handle before unlinking on success and on exceptions during writing or generator consumption, allowing the original exception to propagate.",
          "Regression tests force the tempfile pager backend without relying on host OS detection and do not skip the regression path on any platform.",
          "The existing pipe and null pager paths retain their current stream ownership and formatting behavior."
        ],
        "verificationCommands": [
          "python -m pytest tests/test_termui.py tests/test_utils/test_echo_via_pager.py -q",
          "ruff check src/click/_termui_impl.py tests/test_termui.py"
        ],
        "stopCondition": "Stop and escalate if the fix requires changing public APIs, modifying POSIX pipe pager behavior, touching files outside the lease, or if the tempfile path cannot be deterministically exercised in tests.",
        "doneCondition": "The tempfile pager accepts text writes and closes its temporary file before unlinking on success and failure, cross-platform regression tests pass, and both verification commands succeed.",
        "baseCommit": "9c4dfdaebe0e6b2aabc566eb81f6f10eb5cd6ea1"
      }
    ]
  }
}
```