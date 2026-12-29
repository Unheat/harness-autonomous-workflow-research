```json
{
  "goalContract": {
    "id": "click-3458-parameter-source",
    "goal": "Make ctx.get_parameter_source(param.name) return the resolved ParameterSource while a parameter's ParamType.convert method runs, restoring the behavior reported in issue #3458 without changing parameter-source precedence or arbitration.",
    "nonGoals": [
      "Do not change the ParameterSource enum, its ordering, or public method signatures.",
      "Do not change option parsing, value-resolution precedence, feature-switch arbitration, or callback behavior beyond fixing source availability during value processing.",
      "Do not refactor unrelated parsing or type-conversion code."
    ],
    "acceptanceCriteria": [
      "A regression test reproduces issue #3458 and observes ParameterSource.DEFAULT during ParamType.convert for a value supplied by the parameter default and ParameterSource.COMMANDLINE for a value supplied on the command line.",
      "During ParamType.convert, ctx.get_parameter_source(param.name) reflects the source of the value currently being converted for values resolved from the command line, environment, default map, or parameter default.",
      "The final parameter source recorded in the context remains correct after parsing, including for options that share a destination name, and all existing feature-switch arbitration tests continue to pass.",
      "An unset option with no default remains unset as in the issue reproduction, and no public API signature changes.",
      "The added regression test, the affected test modules, and the full test suite pass."
    ],
    "verificationCommands": [
      "python -m pytest tests/test_context.py tests/test_defaults.py tests/test_options.py",
      "python -m pytest"
    ],
    "allowedPaths": [
      "src/click/core.py",
      "tests/test_context.py",
      "tests/test_defaults.py",
      "tests/test_options.py"
    ],
    "stopConditions": [
      "Stop and escalate if restoring source visibility requires changing a public API, ParameterSource ordering, parameter precedence, or feature-switch arbitration semantics.",
      "Stop and escalate if the fix requires edits outside the allowed paths or causes unrelated test failures.",
      "Stop and escalate if existing tests demonstrate conflicting expectations for parameter-source visibility and final source arbitration."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "4b24a6c8f6658ef89fd6db4dcaf8ee88eef75dfa"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Restore parameter source visibility during type conversion",
        "objective": "In src/click/core.py, ensure the resolved ParameterSource is visible through ctx.get_parameter_source(param.name) when ParamType.convert runs, while preserving final source arbitration for parameters sharing a destination name. Add regression coverage for the issue #3458 default and command-line cases and keep all existing parameter-source behavior passing.",
        "dependsOn": [],
        "owns": [
          "src/click/core.py",
          "tests/test_context.py",
          "tests/test_defaults.py",
          "tests/test_options.py"
        ],
        "mustNotTouch": [
          "src/click/types.py",
          "src/click/parser.py",
          "src/click/decorators.py",
          "docs",
          "examples",
          "pyproject.toml",
          "CHANGES.rst"
        ],
        "acceptanceCriteria": [
          "Using the custom ParamType pattern from issue #3458, ctx.get_parameter_source(param.name) returns ParameterSource.DEFAULT during convert when the value comes from a parameter default.",
          "Using the same pattern, ctx.get_parameter_source(param.name) returns ParameterSource.COMMANDLINE during convert when the value comes from the command line.",
          "Source visibility also holds for values resolved from environment variables and default maps, and the final source stored on the context matches existing precedence for every resolution path.",
          "Options sharing a destination name retain the existing value and source arbitration from the feature-switch regression tests, and conversion of each candidate does not corrupt the final recorded source.",
          "Existing tests in tests/test_context.py, tests/test_defaults.py, and tests/test_options.py pass, along with the full pytest suite."
        ],
        "verificationCommands": [
          "python -m pytest tests/test_context.py tests/test_defaults.py tests/test_options.py",
          "python -m pytest"
        ],
        "stopCondition": "Stop and escalate if the fix cannot expose the source during ParamType.convert without changing public APIs, parameter precedence, feature-switch arbitration, or files outside the owned leases, or if unrelated tests fail.",
        "doneCondition": "The source is visible during ParamType.convert for all normal resolution paths, issue #3458 regression tests are in place, the existing parameter-source and arbitration tests still pass, and both verification commands pass with edits confined to the owned paths.",
        "baseCommit": "4b24a6c8f6658ef89fd6db4dcaf8ee88eef75dfa"
      }
    ]
  }
}
```