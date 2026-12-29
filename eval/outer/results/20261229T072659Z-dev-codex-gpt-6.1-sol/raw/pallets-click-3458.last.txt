```json
{
  "goalContract": {
    "id": "click-3458",
    "goal": "Restore parameter source visibility during custom type conversion while preserving Click's existing parameter precedence and shared-name option arbitration.",
    "nonGoals": [
      "Redesign parameter parsing or change the public parameter source API.",
      "Change source precedence, feature-switch default selection, or prompt behavior.",
      "Upgrade dependencies or modify unrelated functionality."
    ],
    "acceptanceCriteria": [
      "The issue's custom ParamType.convert observes ParameterSource.DEFAULT for the declared default and ParameterSource.COMMANDLINE for explicitly supplied options.",
      "An omitted option without a default still produces None.",
      "Conversion observes ENVIRONMENT and DEFAULT_MAP when those sources supply the value.",
      "Existing callback and command-level source reporting remains correct.",
      "Shared-name options retain existing value selection, explicit-default tie-breaking, and final source reporting.",
      "Regression tests fail on the base revision and pass after the fix, and the full default test suite passes.",
      "The unreleased changelog records the fix for issue #3458."
    ],
    "verificationCommands": [
      "PYTHONPATH=src python -m pytest -q tests/test_context.py tests/test_options.py tests/test_defaults.py",
      "PYTHONPATH=src python -m pytest -q",
      "git diff --check"
    ],
    "allowedPaths": [
      "src/click/core.py",
      "tests/test_context.py",
      "tests/test_options.py",
      "tests/test_defaults.py",
      "CHANGES.rst"
    ],
    "stopConditions": [
      "The fix requires changes outside the allowed paths or changes to public source precedence.",
      "Preserving shared-name option arbitration conflicts with restoring conversion-time source visibility.",
      "Required verification cannot run with available local dependencies.",
      "The workflow retry cap or the time or cost budget is reached."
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
        "title": "Restore conversion-time parameter source reporting",
        "objective": "Fix the ordering regression in Parameter.handle_parse_result: consume_value resolves the source before process_value runs, but set_parameter_source currently occurs afterward during shared-name slot arbitration. Make the incoming source available during processing while retaining the captured prior slot state and the winning option's final source. Extend tests/test_context.py, whose existing test_parameter_source reads the source only from the command body, with conversion-time regression coverage. Preserve the feature-switch arbitration covered by tests/test_options.py and document the fix in CHANGES.rst.",
        "dependsOn": [],
        "owns": [
          "src/click/core.py",
          "tests/test_context.py",
          "tests/test_options.py",
          "tests/test_defaults.py",
          "CHANGES.rst"
        ],
        "mustNotTouch": [
          "pyproject.toml",
          "uv.lock",
          "src/click/parser.py",
          ".github",
          "examples",
          "docs"
        ],
        "acceptanceCriteria": [
          "Add a custom ParamType regression matching the issue: conversion sees DEFAULT for '/tmp/file', COMMANDLINE for supplied values, and an omitted no-default option remains None.",
          "Cover conversion-time source reporting for explicit environment variables, automatic environment variables, and default_map.",
          "Verify parameter callbacks still observe the incoming source and command-level lookups report the final selected source.",
          "Preserve shared-name option precedence and explicit-default arbitration; add a targeted regression showing that processing a losing sibling does not overwrite the winning option's final source.",
          "Record failing regression evidence against the base implementation and passing evidence after the fix.",
          "Pass the focused tests, full default suite, required profile gates, and whitespace validation.",
          "Add an unreleased changelog entry referencing issue #3458."
        ],
        "verificationCommands": [
          "PYTHONPATH=src python -m pytest -q tests/test_context.py tests/test_options.py tests/test_defaults.py",
          "PYTHONPATH=src python -m pytest -q",
          "git diff --check"
        ],
        "stopCondition": "Stop and escalate if the repair requires broader parsing or prompt changes, violates existing shared-name arbitration, needs files outside the leases, cannot be verified locally, or reaches the profile retry cap or contract budget.",
        "doneCondition": "The regression is demonstrated failing before the repair and passing afterward, all acceptance criteria and verification commands pass, the swe-workflow plan and PR gates accept the lane, and the evidence-backed report is ready for merge_queued without merging.",
        "baseCommit": "4b24a6c8f6658ef89fd6db4dcaf8ee88eef75dfa"
      }
    ]
  }
}
```