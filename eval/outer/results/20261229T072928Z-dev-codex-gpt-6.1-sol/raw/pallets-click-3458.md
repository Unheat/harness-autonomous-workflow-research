```json
{
  "goalContract": {
    "id": "click-3458",
    "goal": "Restore parameter source availability during custom type conversion while preserving Click's parameter precedence behavior.",
    "nonGoals": [
      "Redesign parameter parsing or source precedence.",
      "Change prompt behavior or reconstruct historical releases.",
      "Modify dependencies, public API signatures, or unrelated functionality.",
      "Merge worker branches."
    ],
    "acceptanceCriteria": [
      "The issue's custom ParamType.convert observes ParameterSource.DEFAULT for the defaulted option and ParameterSource.COMMANDLINE for both explicitly supplied options.",
      "An omitted option without a default still produces None.",
      "Regression tests verify source availability during conversion for command-line, parameter-default, environment, and default_map values.",
      "Parameter callbacks observe the appropriate source, and final context sources remain consistent with the selected values.",
      "Existing shared-destination option arbitration, default precedence, and resilient parsing behavior remain covered and passing.",
      "CHANGES.rst records the fix under the unreleased version with a reference to issue 3458."
    ],
    "verificationCommands": [
      "PYTHONPATH=src python -m pytest tests/test_context.py -k parameter_source",
      "PYTHONPATH=src python -m pytest tests/test_context.py tests/test_options.py tests/test_defaults.py tests/test_arguments.py tests/test_types.py tests/test_shell_completion.py",
      "PYTHONPATH=src python -m pytest",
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
      "The fix requires changes outside the allowed paths or a public API change.",
      "Source visibility cannot be restored without changing established shared-destination precedence or prompt semantics.",
      "Required verification cannot run because of unavailable dependencies or environment constraints.",
      "A workflow gate reaches its retry cap, a worker becomes blocked, or the budget is exhausted."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "4b24a6c8f6658ef89fd6db4dcaf8ee88eef75dfa"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 1,
    "tasks": [
      {
        "id": "restore-conversion-source",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Restore parameter source visibility during value processing",
        "objective": "Fix issue 3458 in one cohesive lane. At the base commit, Parameter.handle_parse_result in src/click/core.py captures existing destination state, calls consume_value and process_value, then records the source during destination arbitration. This leaves ParamType.convert and parameter callbacks without the incoming source during processing. Existing tests/test_context.py::test_parameter_source and tests/test_defaults.py::test_default_map_source inspect sources in command callbacks and do not cover conversion-time visibility. Add failing regression coverage, restore source visibility during processing, and preserve arbitration using the previously captured destination state and the final winning value's source.",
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
          "src/click/types.py",
          "src/click/parser.py",
          "docs/",
          ".github/",
          ".agents/"
        ],
        "acceptanceCriteria": [
          "A regression test reproduces the issue using a custom ParamType that queries ctx.get_parameter_source(param.name) inside convert; it fails at the base commit and passes after the fix.",
          "Defaulted and explicitly supplied values match the issue's expected DEFAULT and COMMANDLINE sources, and an absent option without a default remains None.",
          "Parameterized conversion-time tests cover ENVIRONMENT and DEFAULT_MAP in addition to DEFAULT and COMMANDLINE, with callback and final context assertions.",
          "Shared-destination regression coverage confirms a losing parameter cannot overwrite the winning value's final source, including explicit versus implicit defaults and more explicit incoming sources.",
          "Existing resilient parsing and prompt tests pass without broadening the change into a parsing redesign.",
          "The unreleased changelog describes the source-visibility fix and references issue 3458.",
          "Required verification passes and the swe-workflow plan and PR gates accept the lane."
        ],
        "verificationCommands": [
          "PYTHONPATH=src python -m pytest tests/test_context.py -k parameter_source",
          "PYTHONPATH=src python -m pytest tests/test_context.py tests/test_options.py tests/test_defaults.py tests/test_arguments.py tests/test_types.py tests/test_shell_completion.py",
          "PYTHONPATH=src python -m pytest",
          "git diff --check"
        ],
        "stopCondition": "Stop and escalate if the fix requires expanding the lease, changing public APIs or prompt semantics, compromising shared-destination precedence, exceeding the budget or gate retry cap, or proceeding without required verification.",
        "doneCondition": "Conversion-time regression tests demonstrate failure before and success after the fix; all required verification and profile gates pass; evidence is recorded and the lane reaches merge_queued for human review without merging.",
        "baseCommit": "4b24a6c8f6658ef89fd6db4dcaf8ee88eef75dfa"
      }
    ]
  }
}
```