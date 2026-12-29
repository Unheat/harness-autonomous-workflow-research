```json
{
  "goalContract": {
    "id": "click-help-parameter-collision-2819",
    "goal": "Make Click's automatically generated help option coexist with user parameters whose Python name is help, so --help triggers help while those parameters still receive and expose their own values.",
    "nonGoals": [
      "Do not change the documented rule that an explicitly declared help option name, such as --help, shadows the generated help option.",
      "Do not redesign Click's parameter model, parser API, or public naming semantics beyond separating the generated help option's internal destination.",
      "Do not add new public configuration or dependencies."
    ],
    "acceptanceCriteria": [
      "A command declaring @click.argument(\"help\") invokes its callback with the supplied positional value, and invoking the same command with --help prints the help page and exits successfully without a boolean conversion error.",
      "A command with an option whose Python destination is named help receives its declared default or parsed value, and invoking the command with --help prints the help page and exits successfully.",
      "Existing help conflict resolution remains intact: an explicitly declared --help or custom help option name still shadows the generated help option, shadowed names are omitted from usage error hints, and custom help_option_names plus eager help ordering tests continue to pass.",
      "Regression tests cover arguments named help, non-help options with destination help, --help handling for both, and preservation of explicit --help shadowing.",
      "The focused regression tests and the full test suite pass."
    ],
    "verificationCommands": [
      "python -m pytest tests/test_arguments.py tests/test_commands.py tests/test_formatting.py tests/test_options.py -q",
      "python -m pytest -q"
    ],
    "allowedPaths": [
      "src/click/",
      "tests/",
      "docs/documentation.md",
      "CHANGES.md"
    ],
    "stopConditions": [
      "Stop and escalate if the fix requires changing the public behavior that explicitly declared help option names shadow the generated help option.",
      "Stop and escalate if the approach requires a new public API or a broad parser rewrite.",
      "Stop and escalate if unrelated existing tests fail in a way that cannot be attributed to this change.",
      "Stop if the budget is exhausted or the same test failure persists after the retry cap."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "8c1a0a7abbc1c36f70d1f65f3604acc46c5ce6ab"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Resolve generated help option collision with a help parameter",
        "objective": "Fix Click's automatically generated help option so its internal destination cannot collide with a user argument or option named help. Preserve the generated --help flag's eager help behavior, custom help_option_names, and explicit help-option shadowing, and add regression coverage for the issue examples.",
        "dependsOn": [],
        "owns": [
          "src/click/",
          "tests/",
          "docs/documentation.md",
          "CHANGES.md"
        ],
        "mustNotTouch": [
          "pyproject.toml",
          "uv.lock",
          ".github/"
        ],
        "acceptanceCriteria": [
          "A command with @click.argument(\"help\") parses and forwards the positional value, while --help prints help and exits 0.",
          "A command with an option destination named help receives that option's default and parsed value, while --help prints help and exits 0.",
          "Explicitly declared help option names still shadow the generated help option and omit shadowed names from usage hints.",
          "Regression tests for the issue examples pass alongside the existing help-option tests.",
          "The focused test command and full test suite pass."
        ],
        "verificationCommands": [
          "python -m pytest tests/test_arguments.py tests/test_commands.py tests/test_formatting.py tests/test_options.py -q",
          "python -m pytest -q"
        ],
        "stopCondition": "Stop and escalate if preserving explicit --help shadowing or custom help_option_names conflicts with the fix, if the change requires a new public API, or if unrelated test failures appear.",
        "doneCondition": "The generated help option no longer collides with user parameters named help, regression tests cover both reported examples and preserved shadowing behavior, and the focused and full test suites pass.",
        "baseCommit": "8c1a0a7abbc1c36f70d1f65f3604acc46c5ce6ab"
      }
    ]
  }
}
```