```json
{
  "goalContract": {
    "id": "click-2745-default-map-docs",
    "goal": "Document that Click 8 processes default_map values like other parameter defaults, so options with nargs or multiple require explicitly shaped iterable values, with an example showing the correct representation.",
    "nonGoals": [
      "Changing Click's runtime parsing or validation behavior",
      "Making string default_map values split automatically for nargs or multiple options",
      "Changing the Click 7 to Click 8 compatibility contract",
      "Editing unrelated documentation, source code, or tests"
    ],
    "acceptanceCriteria": [
      "docs/commands.md explains that values supplied through Context.default_map undergo the same type conversion and validation as other parameter value sources.",
      "docs/commands.md explains that an option with nargs > 1 expects an iterable of the required length, so a plain string raises the 'Value must be an iterable.' error.",
      "docs/commands.md includes a runnable default_map example for an option with nargs=2 or multiple=True that uses an explicit list or tuple of the required shape, including the case where a callback populates default_map.",
      "The existing default_map and parsing tests continue to pass."
    ],
    "verificationCommands": [
      "git diff --check",
      "python -m pytest tests/test_defaults.py tests/test_commands.py"
    ],
    "allowedPaths": [
      "docs/commands.md"
    ],
    "stopConditions": [
      "Stop and escalate if the clarification cannot be documented without changing Click's parsing or validation behavior.",
      "Stop and escalate if repository documentation conventions conflict with the requested example format.",
      "Stop if verification fails for a reason unrelated to the documentation change."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 30
    },
    "baseSha": "8a2b48901a08b3d2ec3a9bbd151948a9765368c6"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 1,
    "tasks": [
      {
        "id": "task-docs-default-map-processing",
        "kind": "docs",
        "profile": "direct",
        "title": "Document default_map value processing for nargs and multiple options",
        "objective": "Update the default_map section of docs/commands.md to explain why Click 8 rejects string values for options with nargs > 1, document that default_map entries are type-converted and validated like other defaults, and show the correct explicit sequence form with a runnable example.",
        "dependsOn": [],
        "owns": [
          "docs/commands.md"
        ],
        "mustNotTouch": [
          "src/",
          "tests/",
          "CHANGES.rst"
        ],
        "acceptanceCriteria": [
          "The default_map documentation states that mapped values pass through the parameter's type conversion and validation, matching the behavior of other default sources.",
          "The documentation clearly identifies why a string value for an option with nargs > 1 fails with 'Value must be an iterable.' and gives the correct fix using an explicit list or tuple.",
          "The documentation includes a runnable example where a default_map entry for an option with nargs=2 or multiple=True is populated, including a callback that mutates default_map.",
          "Only docs/commands.md is modified."
        ],
        "verificationCommands": [
          "git diff --check",
          "python -m pytest tests/test_defaults.py tests/test_commands.py"
        ],
        "stopCondition": "Stop and escalate if the documentation cannot accurately describe the behavior without changing Click's parsing or validation code, or if verification fails for unrelated reasons.",
        "doneCondition": "docs/commands.md contains the clarified default_map behavior and runnable example, only that file is modified, and both verification commands pass.",
        "baseCommit": "8a2b48901a08b3d2ec3a9bbd151948a9765368c6"
      }
    ]
  }
}
```