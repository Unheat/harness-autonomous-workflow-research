```json
{
  "goalContract": {
    "id": "click-2899",
    "goal": "Make pager tests pass reliably under parallel tox execution while preserving Click's intended pager behavior.",
    "nonGoals": [
      "Make CliRunner or isolated_filesystem thread safe.",
      "Serialize tox environments or disable pager tests.",
      "Refactor unrelated terminal handling or change the supported interpreter matrix."
    ],
    "acceptanceCriteria": [
      "Identify and reproduce the pager failure under parallel tox execution or a controlled equivalent, recording the relevant terminal environment and selected pager backend.",
      "Pager tests pass in serial and parallel tox environments with identical output and exception assertions.",
      "Regression coverage controls the environmental condition responsible for the failure and demonstrates failure before the fix and success afterward.",
      "Existing pager selection, fallback, color, and exception behavior remains covered and passing."
    ],
    "verificationCommands": [
      "python -m pytest tests/test_utils.py tests/test_termui.py -k pager",
      "python -m tox run -e py3.13,py3.12 -- tests/test_utils.py tests/test_termui.py -k pager",
      "python -m tox p -e py3.13,py3.12 -- tests/test_utils.py tests/test_termui.py -k pager",
      "python -m tox p -e py3.13,py3.12"
    ],
    "allowedPaths": [
      "tests/test_utils.py",
      "tests/test_termui.py",
      "src/click/_termui_impl.py",
      "pyproject.toml"
    ],
    "stopConditions": [
      "Required tox tooling, two supported interpreters, or pager executables are unavailable and prevent meaningful parallel verification.",
      "The failure cannot be reproduced under parallel tox or a controlled equivalent; report evidence before proposing speculative changes.",
      "The fix requires paths outside the allowed scope or unrelated public behavior changes.",
      "A worker is blocked, a gate reaches its retry cap, or the time or cost budget is exhausted."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "e0d1678ebc10cc663f2bc1973e0399b31415f8db"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Stabilize pager tests under parallel tox execution",
        "objective": "Investigate and fix the terminal-environment dependency behind issue #2899 in one lane. At this base, tests/test_utils.py::test_echo_via_pager already forces PAGER and click._termui_impl.isatty, redirects subprocess output to a per-test file, and exercises cat and less variants. Trace the remaining inherited environment and subprocess behavior before choosing a fix. Compare serial and parallel tox execution, accounting for the fact that tox environments use separate processes rather than shared CliRunner threads. Add a controlled regression for the demonstrated cause, then apply the smallest justified correction, preferably in test setup when the defect is an uncontrolled test assumption. Change production pager logic or tox configuration only if reproduction establishes a defect there. Preserve all existing output and exception assertions.",
        "dependsOn": [],
        "owns": [
          "tests/test_utils.py",
          "tests/test_termui.py",
          "src/click/_termui_impl.py",
          "pyproject.toml"
        ],
        "mustNotTouch": [
          "src/click/testing.py",
          "tests/conftest.py",
          "docs",
          ".github",
          "requirements"
        ],
        "acceptanceCriteria": [
          "Record a failing reproduction and explain which terminal or pager condition causes the observed assertion failure.",
          "Add regression coverage that fails before the correction and passes afterward without depending on the developer's terminal settings.",
          "Retain coverage for the existing cat and less command variants, generators, exceptions, keyboard interrupts, and stdout/stderr separation.",
          "Focused pager tests pass directly and through both serial and parallel tox execution.",
          "The full suite passes in two parallel supported tox test environments without suppressing failures, skipping affected cases, or serializing execution."
        ],
        "verificationCommands": [
          "python -m pytest tests/test_utils.py tests/test_termui.py -k pager",
          "python -m tox run -e py3.13,py3.12 -- tests/test_utils.py tests/test_termui.py -k pager",
          "python -m tox p -e py3.13,py3.12 -- tests/test_utils.py tests/test_termui.py -k pager",
          "python -m tox p -e py3.13,py3.12",
          "git diff --check"
        ],
        "stopCondition": "Stop and report if reproduction remains unconfirmed, prerequisites prevent parallel verification, scope exceeds the leases, a required gate reaches its retry cap, or the budget is exhausted. If the named interpreters are unavailable, document an equivalent pair from the configured supported test environments; escalate if no pair is available.",
        "doneCondition": "The demonstrated failure has a passing regression, focused serial and parallel checks and the full parallel suite pass, required swe-workflow gates accept the change, and the lane reports pinned evidence and requests human merge at merge_queued without merging.",
        "baseCommit": "e0d1678ebc10cc663f2bc1973e0399b31415f8db"
      }
    ]
  }
}
```