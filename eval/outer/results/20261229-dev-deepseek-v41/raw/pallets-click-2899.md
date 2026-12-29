```json
{
  "goalContract": {
    "id": "click-2899-parallel-pager-tests",
    "goal": "Make Click's pager tests pass reliably when tox environments and pytest workers execute them in parallel by isolating per-test terminal detection, pager selection, subprocess output, and temporary files.",
    "nonGoals": [
      "Do not make CliRunner.isolated_filesystem or process-global working-directory changes safe for concurrent threads in one process.",
      "Do not change the public pager API, supported pager commands, or Click's documented pager behavior.",
      "Do not change the tox environment matrix, CI workflows, or add dependencies.",
      "Do not address unrelated parallel test failures outside pager tests."
    ],
    "acceptanceCriteria": [
      "Pager tests no longer race through shared temporary paths, process-global subprocess redirection, or ambient TTY, PAGER, LESS, TERM, or PATH settings; each test controls and restores its own state.",
      "test_echo_via_pager and the pager tests in tests/test_termui.py produce deterministic output when repeated, random-ordered, run by pytest-xdist workers, and run in concurrent tox environments.",
      "Regression coverage exercises the terminal-detection or pager-selection condition involved in the parallel failure without requiring a real terminal or a specific installed pager.",
      "Existing coverage for iteration, exceptions, keyboard interrupts, colors, missing pager commands, and stream fallback remains passing, and any production change is confined to _termui_impl.py."
    ],
    "verificationCommands": [
      "python -m pytest -q tests/test_utils.py tests/test_termui.py",
      "python -m pytest -q tests/test_utils.py::test_echo_via_pager",
      "tox r -e random -- tests/test_utils.py tests/test_termui.py -k pager",
      "tox p -e py3.10,py3.11 -- tests/test_utils.py tests/test_termui.py -k pager",
      "ruff check src/click/_termui_impl.py tests/test_utils.py tests/test_termui.py tests/conftest.py",
      "python -m pytest -q"
    ],
    "allowedPaths": [
      "src/click/_termui_impl.py",
      "tests/test_utils.py",
      "tests/test_termui.py",
      "tests/conftest.py",
      "CHANGES.rst"
    ],
    "stopConditions": [
      "Stop and escalate if fixing the failure requires changing public pager semantics or making process-global environment or working-directory state thread-safe.",
      "Stop and escalate if failures reproduce outside pager tests or require changing tox configuration, CI workflows, or dependencies.",
      "Stop and escalate if the failure cannot be reproduced or deterministically verified after a focused investigation, including the observed terminal and pager state."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "e0d1678ebc10cc663f2bc1973e0399b31415f8db"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 1,
    "tasks": [
      {
        "id": "pager-parallel-isolation",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Isolate pager tests from parallel execution state",
        "objective": "Reproduce the pager failure pattern under parallel execution, identify the concrete ambient, shared-file, or process-global state causing test_echo_via_pager to observe a different terminal or pager setup, and implement a minimal fix in the pager tests or _termui_impl.py. Add regression coverage that proves pager selection and output remain deterministic when multiple tox environments and pytest workers run concurrently.",
        "dependsOn": [],
        "owns": [
          "src/click/_termui_impl.py",
          "tests/test_utils.py",
          "tests/test_termui.py",
          "tests/conftest.py",
          "CHANGES.rst"
        ],
        "mustNotTouch": [
          ".github/",
          "pyproject.toml",
          "uv.lock",
          "src/click/testing.py",
          "tests/test_stream_lifecycle.py",
          "docs/"
        ],
        "acceptanceCriteria": [
          "The concrete shared or ambient state behind the parallel pager failure is identified and addressed.",
          "Each pager test explicitly controls TTY detection, pager environment variables, and subprocess output, with no shared output path or leaked global monkeypatch between invocations or workers.",
          "Regression coverage fails under the previous shared or ambient-state assumption and passes after the fix, including the relevant non-TTY or terminal-selection path.",
          "Targeted pager tests pass sequentially, with randomized parallel workers, and in concurrent tox environments; the full suite and Ruff checks pass."
        ],
        "verificationCommands": [
          "python -m pytest -q tests/test_utils.py tests/test_termui.py",
          "python -m pytest -q tests/test_utils.py::test_echo_via_pager",
          "tox r -e random -- tests/test_utils.py tests/test_termui.py -k pager",
          "tox p -e py3.10,py3.11 -- tests/test_utils.py tests/test_termui.py -k pager",
          "ruff check src/click/_termui_impl.py tests/test_utils.py tests/test_termui.py tests/conftest.py",
          "python -m pytest -q"
        ],
        "stopCondition": "Stop and escalate if the fix requires changing public pager behavior, making shared process-global environment or working-directory state thread-safe, modifying tox or CI setup, or expanding into unrelated test runner failures.",
        "doneCondition": "The parallel pager failure is reproduced and explained, the minimal fix and regression coverage are in the allowed paths, targeted pager tests pass in sequential, randomized parallel, and concurrent tox runs, and the full suite and Ruff checks pass.",
        "baseCommit": "e0d1678ebc10cc663f2bc1973e0399b31415f8db"
      }
    ]
  }
}
```