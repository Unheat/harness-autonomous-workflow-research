```json
{
  "goalContract": {
    "id": "click-3043",
    "goal": "Fix fish completion serialization so multi-line help text cannot produce malformed completion records or fish parsing errors.",
    "nonGoals": [
      "Redesign the shell completion protocol.",
      "Change Bash or Zsh completion behavior.",
      "Change normal command help rendering.",
      "Modify external applications or require users to regenerate completion scripts."
    ],
    "acceptanceCriteria": [
      "The issue's option help containing a backspace marker, newlines, a comma, and a line beginning with -- produces one valid fish completion record per option alias.",
      "Fish descriptions contain no embedded record-breaking newlines and remain readable.",
      "The fix works with the existing fish source template.",
      "Regression tests cover the reported option aliases and custom CompletionItem help, along with unchanged single-line and absent-help behavior.",
      "The shell completion tests and full default test suite pass."
    ],
    "verificationCommands": [
      "PYTHONPATH=src python -m pytest -q tests/test_shell_completion.py",
      "PYTHONPATH=src python -m pytest -q",
      "git diff --check"
    ],
    "allowedPaths": [
      "src/click/shell_completion.py",
      "tests/test_shell_completion.py",
      "CHANGES.rst"
    ],
    "stopConditions": [
      "The fix requires changes outside the allowed paths or changes to Bash, Zsh, or normal help rendering.",
      "Compatibility requires replacing already-installed fish completion scripts.",
      "Required verification cannot run with available local dependencies; report the limitation without fetching dependencies.",
      "The lane reaches its workflow retry cap or exceeds the time or cost budget."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "c69643b60cf971cd5d8e5d3902632807ceab9b8f"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 1,
    "tasks": [
      {
        "id": "fix-fish-multiline-help",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Normalize multi-line descriptions in fish completion output",
        "objective": "Fix the serialization boundary in FishComplete.format_completion, which currently interpolates item.help directly into a newline-delimited response consumed by _SOURCE_FISH. Add regression coverage beside test_full_complete for the reported option and both aliases, plus direct formatter coverage for custom CompletionItem help. Keep descriptions readable within a single record and preserve compatibility with the existing fish script. Add an unreleased changelog entry referencing issue 3043.",
        "dependsOn": [],
        "owns": [
          "src/click/shell_completion.py",
          "tests/test_shell_completion.py",
          "CHANGES.rst"
        ],
        "mustNotTouch": [
          "src/click/core.py",
          "docs/",
          "pyproject.toml",
          "uv.lock",
          ".github/"
        ],
        "acceptanceCriteria": [
          "A regression test using --at and --attachment-type with type=(str, str), multiple=True, and help=\"\\b\\nAttachment with explicit mimetype,\\n--at image.jpg image/jpeg\" fails on the base commit and passes after the fix.",
          "Invoking fish_complete for the reported option produces exactly one physical output line per alias, retaining the type/value prefix and a readable tab-separated description.",
          "Direct formatter tests cover ordinary multi-line custom CompletionItem help, the issue's backspace marker, single-line help, empty help, and absent help.",
          "Help normalization does not mutate the original CompletionItem or change ordinary command help rendering.",
          "The existing fish source template remains compatible, and existing Bash, Zsh, plain, file, and directory completion behavior remains unchanged.",
          "CHANGES.rst records the fix under the unreleased version with an issue 3043 reference.",
          "Focused and full default pytest runs pass, and git diff --check reports no whitespace errors."
        ],
        "verificationCommands": [
          "PYTHONPATH=src python -m pytest -q tests/test_shell_completion.py",
          "PYTHONPATH=src python -m pytest -q",
          "git diff --check"
        ],
        "stopCondition": "Stop and escalate if the fix requires a broader protocol or source-template change, changes outside the leases, unavailable verification dependencies, a workflow retry-cap breach, or exhaustion of the goal budget.",
        "doneCondition": "Regression evidence demonstrates failure before and success after the fix; all acceptance criteria and verification commands pass; the swe-workflow plan and PR gates accept the lane; evidence is recorded and the lane stops at merge_queued for human merging.",
        "baseCommit": "c69643b60cf971cd5d8e5d3902632807ceab9b8f"
      }
    ]
  }
}
```