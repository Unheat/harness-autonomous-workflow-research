```json
{
  "goalContract": {
    "id": "click-fish-multiline-help",
    "goal": "Fix fish shell completion so option help text containing line breaks and commas remains a single valid completion record instead of producing extra arguments or shell parsing errors.",
    "nonGoals": [
      "Changing bash or zsh completion behavior.",
      "Changing command help rendering outside fish completion.",
      "Redesigning Click's shell completion API or changing the protocol used by other shells.",
      "Adding documentation or changelog entries."
    ],
    "acceptanceCriteria": [
      "For an option whose help contains embedded line breaks and a comma, as in the reported reproduction, fish completion emits one output line for that option and does not emit help fragments as separate completion records.",
      "The generated fish completion function parses the emitted record without interpreting help text after a comma as additional metadata or as another completion.",
      "A regression test covers the multiline-help case, and existing fish completion behavior and the full test suite continue to pass."
    ],
    "verificationCommands": [
      "python -m pytest -q tests/test_shell_completion.py",
      "python -m pytest -q"
    ],
    "allowedPaths": [
      "src/click/shell_completion.py",
      "tests/test_shell_completion.py"
    ],
    "stopConditions": [
      "Stop if a correct fix requires changing bash or zsh completion behavior.",
      "Stop if the fish completion protocol cannot represent the reproduction without changing the public completion API.",
      "Stop if the verification commands cannot run because required project dependencies or interpreters are unavailable."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "c69643b60cf971cd5d8e5d3902632807ceab9b8f"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "fish-multiline-help",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Handle multiline help text in fish completions",
        "objective": "Update fish completion formatting and the generated fish completion script as needed so a completion item's help text with embedded line breaks and commas stays within one record and is parsed correctly, while preserving existing completions for single-line help.",
        "dependsOn": [],
        "owns": [
          "src/click/shell_completion.py",
          "tests/test_shell_completion.py"
        ],
        "mustNotTouch": [
          "src/click/core.py",
          "src/click/parser.py",
          "src/click/types.py",
          "docs",
          "CHANGES.rst"
        ],
        "acceptanceCriteria": [
          "Reproducing fish completion for an option using help=\"\\b\\nAttachment with explicit mimetype,\\n--at image.jpg image/jpeg\" yields a single completion record for the option, with no continuation line from its help treated as another completion.",
          "The generated fish completion function parses commas in completion values or descriptions without splitting them into additional metadata or discarding the description after a comma.",
          "A regression test exercises multiline fish completion help, and existing fish completion tests still pass."
        ],
        "verificationCommands": [
          "python -m pytest -q tests/test_shell_completion.py",
          "python -m pytest -q"
        ],
        "stopCondition": "Stop and report if the fix would need changes outside the allowed paths, affects other shells, or if the verification commands cannot run in the environment.",
        "doneCondition": "The fish completion fix is implemented only in the owned files, regression coverage for multiline help is present, and all listed verification commands pass.",
        "baseCommit": "c69643b60cf971cd5d8e5d3902632807ceab9b8f"
      }
    ]
  }
}
```