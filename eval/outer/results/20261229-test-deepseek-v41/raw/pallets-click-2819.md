```json
{
  "goalContract": {
    "id": "click-2819-help-collision",
    "goal": "Resolve automatic help conflicts with user parameters whose Python destination name is `help`, so declaring `@click.argument(\"help\")` or a custom help-named parameter no longer corrupts parsing or parameter values.",
    "nonGoals": [
      "Redesign Click's general option parsing, callback ordering, or duplicate-parameter arbitration beyond what the automatic help option requires.",
      "Turn documented conflict resolution into a declaration error or warning that forces users to rename an existing `help` parameter.",
      "Change help formatting, ordinary `--help` behavior on commands without a conflicting parameter, or unrelated custom `click.help_option()` declarations.",
      "Add a new public configuration API or release machinery."
    ],
    "acceptanceCriteria": [
      "A regression test reproduces the issue: a command with `@click.argument(\"help\")` invoked with positional value `\"this\"` exits successfully and passes `\"this\"` to the callback instead of failing with errors about `--help`, a boolean value, or a missing `HELP` argument.",
      "Conflict resolution detects declared parameter destination names as well as option flags when deciding whether Click may add its automatic help option. A parameter whose destination is `help` suppresses the automatic help option, consistent with the documented behavior and with an explicitly declared `--help` option.",
      "With the automatic help option suppressed for a command declaring an argument named `help`, `--help` is not intercepted by an automatic help option; the value can still be supplied as a positional value after `--`.",
      "An explicit custom option such as `@click.option(\"--help\", default=\"this_2\")` remains authoritative: with no arguments the callback receives `\"this_2\"`, and the option follows its declared argument behavior instead of having its value overwritten by Click's help option.",
      "Existing auto-help behavior remains intact when no parameter collides: `--help` renders the command help and exits successfully, `add_help_option=False` still disables it, and configured `help_option_names` continue to work, including when a generated help name would collide with a declared parameter destination.",
      "New regression tests cover the positional-`help` case, a custom help-named option, the non-conflicting help path, and custom help option names; the relevant existing test modules and the full test suite pass.",
      "CHANGES.md records the bug fix under the unreleased 8.5.0 section."
    ],
    "verificationCommands": [
      "pytest -q tests/test_commands.py tests/test_options.py tests/test_arguments.py tests/test_formatting.py",
      "pytest -q tests"
    ],
    "allowedPaths": [
      "src/click/",
      "tests/",
      "docs/documentation.md",
      "CHANGES.md"
    ],
    "stopConditions": [
      "The required behavior would need a broad parser or public API redesign rather than resolving the automatic help collision.",
      "A proposed regression test conflicts with an existing documented contract that cannot be reconciled with the issue snapshot.",
      "Required test dependencies or the repository test environment cannot be run.",
      "The lane reaches its retry limit or encounters a protected-path or scope conflict."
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
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Resolve automatic help conflicts with help-named parameters",
        "objective": "Fix automatic help conflict resolution so a declared parameter whose Python destination name collides with Click's generated help option suppresses the conflicting automatic help option instead of allowing two parameters to consume the same parse destination. Add failing-then-passing regression tests for `@click.argument(\"help\")`, custom `--help` options, non-conflicting auto help, and custom help option names, and record the fix in CHANGES.md.",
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
          ".github/",
          "examples/"
        ],
        "acceptanceCriteria": [
          "A command decorated with `@click.argument(\"help\")` accepts a positional value `\"this\"`, exits 0, and invokes the callback with `help == \"this\"`; it does not report an invalid boolean for `--help` or a missing `HELP` argument.",
          "Automatic help option generation accounts for declared parameter destination names, not only declared option flags, and omits the conflicting automatic help option for commands that declare a parameter named `help`.",
          "An explicitly declared `@click.option(\"--help\", default=\"this_2\")` remains the only `--help` option and preserves its default and argument requirements.",
          "Commands without a conflicting parameter still show help for `--help`, and existing `add_help_option=False` and `help_option_names` behavior remains covered and passing.",
          "Regression tests cover the collision cases and fail on the base commit before the implementation change.",
          "CHANGES.md includes an entry under 8.5.0 for the issue 2819 fix."
        ],
        "verificationCommands": [
          "pytest -q tests/test_commands.py tests/test_options.py tests/test_arguments.py tests/test_formatting.py",
          "pytest -q tests"
        ],
        "stopCondition": "Stop if the fix requires changing unrelated parsing or callback-order semantics, if tests expose a conflict with documented behavior beyond automatic help resolution, or if the repository test environment cannot run.",
        "doneCondition": "The implementation resolves the help destination collision without regressing ordinary help behavior, all new regression tests fail on the base revision and pass with the fix, both verification commands pass, and CHANGES.md is updated.",
        "baseCommit": "8c1a0a7abbc1c36f70d1f65f3604acc46c5ce6ab"
      }
    ]
  }
}
```