```json
{
  "goalContract": {
    "id": "click-parameter-source-3458",
    "goal": "Restore get_parameter_source() reporting during parameter type conversion so ParamType.convert sees COMMANDLINE, DEFAULT, and other resolved sources instead of None.",
    "nonGoals": [
      "Changing parameter source precedence or the feature-switch arbitration rules introduced for #3403.",
      "Changing ParameterSource values or public API signatures."
    ],
    "acceptanceCriteria": [
      "The issue reproducer reports DEFAULT in ParamType.convert for an option using its default and COMMANDLINE for both options when supplied on the command line.",
      "Existing get_parameter_source() behavior for default_map, environment variables, prompts, and competing options sharing a variable name remains intact.",
      "Regression tests cover source visibility during type conversion for defaults and command-line values and pass in the test suite."
    ],
    "verificationCommands": [
      "python -m pytest tests/test_context.py tests/test_defaults.py -q",
      "python -m pytest tests/test_options.py -q",
      "python -m pytest -q"
    ],
    "allowedPaths": [
      "src/click/core.py",
      "tests/test_context.py",
      "tests/test_defaults.py"
    ],
    "stopConditions": [
      "The fix requires changing public ParameterSource semantics.",
      "Preserving #3403 arbitration and fixing conversion-time visibility prove mutually incompatible."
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
        "title": "Record parameter source before type conversion",
        "objective": "Update Parameter.handle_parse_result (or an equivalent internal step) so the resolved parameter source is recorded before Parameter.process_value invokes ParamType.convert, while preserving slot arbitration for options sharing a variable name, and add regression tests for defaults and command-line values.",
        "dependsOn": [],
        "owns": [
          "src/click/core.py",
          "tests/test_context.py",
          "tests/test_defaults.py"
        ],
        "mustNotTouch": [
          "src/click/types.py",
          "docs/",
          "CHANGES.rst"
        ],
        "acceptanceCriteria": [
          "In ParamType.convert, ctx.get_parameter_source(param.name) returns ParameterSource.DEFAULT for a default-supplied option and ParameterSource.COMMANDLINE for a command-line-supplied option.",
          "The existing feature-switch and shared-variable behavior from #3403 remains unchanged, including tests in tests/test_options.py.",
          "New regression tests fail on the base commit and pass with the fix."
        ],
        "verificationCommands": [
          "python -m pytest tests/test_context.py tests/test_defaults.py -q",
          "python -m pytest tests/test_options.py -q",
          "python -m pytest -q"
        ],
        "stopCondition": "Stop and report if recording the source before conversion cannot be reconciled with the existing shared-variable source arbitration.",
        "doneCondition": "The source is visible during type conversion for defaults and command-line values, regression tests are added, and the targeted and full test suites pass.",
        "baseCommit": "4b24a6c8f6658ef89fd6db4dcaf8ee88eef75dfa"
      }
    ]
  }
}
```