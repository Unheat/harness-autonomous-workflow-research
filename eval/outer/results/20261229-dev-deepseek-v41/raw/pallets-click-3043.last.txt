```json
{
  "goalContract": {
    "id": "click-fish-multiline-help",
    "goal": "Fix fish shell completion so options and commands with multi-line help text produce valid fish completion records without errors or spurious completions.",
    "nonGoals": [
      "Change bash or zsh completion behavior or wire formats.",
      "Redesign the CompletionItem API or fish completion protocol.",
      "Change how option and command help is rendered in normal --help output.",
      "Address unrelated shell completion bugs or test compatibility across fish versions."
    ],
    "acceptanceCriteria": [
      "A fish completion response containing multi-line help text has exactly one output line per completion item, with no raw line breaks embedded in a completion record.",
      "The example help text containing an embedded newline no longer produces extra option-like records or causes fish's string split to fail.",
      "Single-line help, missing help, directory, file, and plain completion records keep their existing fish formatting.",
      "Regression tests in tests/test_shell_completion.py exercise fish completion with multi-line help and verify the formatted output contains no spurious records while retaining the completion value and help information.",
      "The shell completion test suite and full test suite pass."
    ],
    "verificationCommands": [
      "pytest -q tests/test_shell_completion.py",
      "pytest -q"
    ],
    "allowedPaths": [
      "src/click/shell_completion.py",
      "tests/test_shell_completion.py",
      "CHANGES.rst"
    ],
    "stopConditions": [
      "Stop and escalate if a correct fix requires changing shell completion behavior outside fish or modifying files outside allowedPaths.",
      "Stop and escalate if the fish completion format cannot be made line-safe without breaking existing single-line completion behavior."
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
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Make fish completion output safe for multi-line help text",
        "objective": "Update fish completion formatting in src/click/shell_completion.py so help text containing line breaks cannot split a completion into additional fish response lines, and add a regression test in tests/test_shell_completion.py based on the reported multi-line option help example.",
        "dependsOn": [],
        "owns": [
          "src/click/shell_completion.py",
          "tests/test_shell_completion.py",
          "CHANGES.rst"
        ],
        "mustNotTouch": [
          "pyproject.toml",
          "uv.lock",
          "src/click/core.py",
          "src/click/parser.py",
          "docs/shell-completion.md"
        ],
        "acceptanceCriteria": [
          "Fish completion formatting normalizes or escapes line breaks in help text so each CompletionItem produces exactly one newline-delimited fish completion record.",
          "Reproducing the reported option help with an embedded newline yields a valid fish response with no extra lines that fish would interpret as additional completions.",
          "The completion value and its associated help text remain available to fish, while single-line help and no-help fish completions retain their existing format.",
          "A regression test in tests/test_shell_completion.py covers multi-line help through fish_complete and asserts the exact or protocol-valid line structure.",
          "pytest -q tests/test_shell_completion.py and pytest -q pass."
        ],
        "verificationCommands": [
          "pytest -q tests/test_shell_completion.py",
          "pytest -q"
        ],
        "stopCondition": "Stop and escalate if the fix requires changing non-fish completion classes, altering files outside owns, or breaking the documented fish completion format for existing cases.",
        "doneCondition": "The fish formatter is safe for multi-line help text, regression coverage passes, the full test suite passes, and changes are confined to the owned files.",
        "baseCommit": "c69643b60cf971cd5d8e5d3902632807ceab9b8f"
      }
    ]
  }
}
```