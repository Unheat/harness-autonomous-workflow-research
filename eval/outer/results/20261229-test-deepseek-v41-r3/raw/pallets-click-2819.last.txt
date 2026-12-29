```json
{
  "goalContract": {
    "id": "pallets-click-2819",
    "goal": "Fix Click's automatic help-option handling so commands with user parameters named help parse positional values and explicit options correctly while preserving the standard --help option and documented flag-shadowing behavior.",
    "nonGoals": [
      "Do not reject valid parameter names named help with a new warning or error.",
      "Do not change unrelated help formatting, shell completion, or option-parsing behavior.",
      "Do not modify packaging, release metadata, or CI configuration."
    ],
    "acceptanceCriteria": [
      "A command using @click.argument('help') accepts a positional value such as 'this' and passes it to the callback, and invoking the command with '--help' prints help and exits successfully.",
      "A command with a user option whose Python parameter name is 'help' but whose option flag differs receives its value normally while the generated help option remains usable.",
      "A user-defined option that claims '--help' is honored according to its declared arity and default without being corrupted by the generated help option.",
      "Existing custom help_option_names behavior, help-flag shadowing, eager help callbacks, and help formatting tests continue to pass.",
      "Regression tests cover argument and option collisions involving the parameter name help, and documentation accurately describes the supported conflict resolution.",
      "The focused test suites and the full test suite pass."
    ],
    "verificationCommands": [
      "python -m pytest tests/test_commands.py tests/test_arguments.py tests/test_options.py tests/test_formatting.py -q",
      "python -m pytest -q"
    ],
    "allowedPaths": [
      "src/click/core.py",
      "src/click/parser.py",
      "tests/test_commands.py",
      "tests/test_arguments.py",
      "tests/test_options.py",
      "docs/documentation.md"
    ],
    "stopConditions": [
      "Stop if the fix requires breaking custom help_option_names, documented --help flag shadowing, eager help callback ordering, or public help-option introspection behavior.",
      "Stop and report alternatives if the expected behavior for an explicitly user-defined --help option cannot be implemented consistently with the documented conflict-resolution contract.",
      "Stop and report if the full suite exposes an unrelated pre-existing failure outside the owned paths."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "8c1a0a7abbc1c36f70d1f65f3604acc46c5ce6ab"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 1,
    "tasks": [
      {
        "id": "fix-help-parameter-collision",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Resolve help parameter collisions with generated help",
        "objective": "Reproduce and fix the parser collision between Click's generated help option and user parameters named help. Commands such as @click.argument('help') must bind positional input to the user parameter and still handle '--help' as the generated help flag. Explicit user options using '--help' must continue to shadow generated help according to the documented contract. Add regression coverage and update the help-customization documentation to describe the actual behavior.",
        "dependsOn": [],
        "owns": [
          "src/click/core.py",
          "src/click/parser.py",
          "tests/test_commands.py",
          "tests/test_arguments.py",
          "tests/test_options.py",
          "docs/documentation.md"
        ],
        "mustNotTouch": [
          "pyproject.toml",
          "uv.lock",
          ".github/"
        ],
        "acceptanceCriteria": [
          "With @click.argument('help'), invoking with ['this'] passes 'this' to the callback and exits 0, while invoking with ['--help'] prints help and exits 0.",
          "A user option declared with a non-help flag but Python name 'help' receives its declared value without colliding with the generated help option, and '--help' still invokes generated help.",
          "An explicit @click.option('--help', ...) remains usable as the user's declared option with its declared arity and default, and generated help does not add a duplicate --help handler.",
          "Existing tests for custom help_option_names, shadowed help flags, eager help callbacks, and help/error hints pass.",
          "New regression tests fail on the base commit and pass with the fix.",
          "docs/documentation.md accurately distinguishes parameter-name collisions from explicit help-flag shadowing."
        ],
        "verificationCommands": [
          "python -m pytest tests/test_commands.py tests/test_arguments.py tests/test_options.py tests/test_formatting.py -q",
          "python -m pytest -q"
        ],
        "stopCondition": "Stop and escalate if correct parsing requires breaking the public get_help_option/get_help_option_names contract, custom help_option_names shadowing, eager callback ordering, or an existing documented behavior for explicitly defined --help options.",
        "doneCondition": "Regression tests for argument, option-name, and explicit --help collisions pass, focused and full suites pass, and the documentation describes the implemented behavior.",
        "baseCommit": "8c1a0a7abbc1c36f70d1f65f3604acc46c5ce6ab"
      }
    ]
  }
}
```