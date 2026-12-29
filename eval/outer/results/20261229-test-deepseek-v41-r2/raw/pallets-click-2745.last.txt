```json
{
  "goalContract": {
    "id": "click-default-map-callback-docs",
    "goal": "Document that Click 8 validates values loaded from ctx.default_map through normal parameter processing and explain how parameter callbacks and eager processing determine when map mutations take effect.",
    "nonGoals": [
      "Do not change parameter parsing, type casting, default_map precedence, or callback ordering.",
      "Do not make scalar strings valid defaults for parameters with nargs greater than one or multiple enabled.",
      "Do not modify runtime code, tests, or unrelated documentation."
    ],
    "acceptanceCriteria": [
      "docs/commands.md explains that values read from default_map are converted and validated using the parameter's type, nargs, and multiple settings before the parameter callback runs.",
      "docs/commands.md states that a nargs=2 option requires an iterable containing two values, so assigning a scalar string to its default_map entry raises 'Value must be an iterable'.",
      "docs/commands.md explains that mutating ctx.default_map in a callback affects parameters processed later, including subcommand defaults populated by a parent group callback, and notes that eager parameters are processed first.",
      "docs/commands.md includes a concise example based on the reported scenario that assigns correctly shaped tuple values and demonstrates successful parsing.",
      "The documentation builds with warnings treated as errors, and existing default/option/argument tests continue to pass."
    ],
    "verificationCommands": [
      "sphinx-build -E -W -b dirhtml docs docs/_build/dirhtml",
      "python -m pytest -q -p no:cacheprovider tests/test_defaults.py tests/test_options.py tests/test_arguments.py"
    ],
    "allowedPaths": [
      "docs/commands.md"
    ],
    "stopConditions": [
      "Stop if the existing tests or runtime behavior contradict the documented tuple/list shape, or if the required clarification would require changing parser behavior."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "8a2b48901a08b3d2ec3a9bbd151948a9765368c6"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "docs",
        "profile": "direct",
        "title": "Clarify default_map validation and callback mutation semantics",
        "objective": "Expand the Overriding Defaults section in docs/commands.md to explain shape requirements for multi-value options, callback timing, and how to correctly populate ctx.default_map from callbacks, using the reported settings-to-nargs example.",
        "dependsOn": [],
        "owns": [
          "docs/commands.md",
          "docs/_build"
        ],
        "mustNotTouch": [
          "src/click",
          "tests",
          "CHANGES.rst",
          "pyproject.toml"
        ],
        "acceptanceCriteria": [
          "The documentation explains that default_map values undergo the same type conversion and nargs/multiple validation as command-line and parameter defaults before callbacks run.",
          "The documentation gives the concrete rule and failure mode for a nargs=2 option receiving a scalar string, and shows tuple/list values as the accepted shape.",
          "The documentation explains callback ordering: mutations affect only parameters processed afterward, eager parameters run first, and a group callback can set defaults for a subcommand before its context is created.",
          "An issue-derived example assigns tuple data for the nargs=2 option and shows that the option and parameter callbacks process the expected values.",
          "Source changes are limited to docs/commands.md, and both verification commands pass."
        ],
        "verificationCommands": [
          "sphinx-build -E -W -b dirhtml docs docs/_build/dirhtml",
          "python -m pytest -q -p no:cacheprovider tests/test_defaults.py tests/test_options.py tests/test_arguments.py"
        ],
        "stopCondition": "Escalate if the intended explanation conflicts with existing tests or requires a runtime behavior change.",
        "doneCondition": "docs/commands.md contains the validation and callback-timing guidance with a working example, and the documentation build and targeted tests pass.",
        "baseCommit": "8a2b48901a08b3d2ec3a9bbd151948a9765368c6"
      }
    ]
  }
}
```