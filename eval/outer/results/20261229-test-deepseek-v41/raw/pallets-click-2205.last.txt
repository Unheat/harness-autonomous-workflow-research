```json
{
  "goalContract": {
    "id": "rewrite-parser-2205",
    "goal": "Replace Click's optparse-derived parser bridge with a parser that works directly from Click Command, Option, and Argument definitions while preserving existing parsing, command dispatch, completion, error, and deprecation behavior.",
    "nonGoals": [
      "Fixing every linked parsing or processing issue (#473, #590, #602, #611, #619, #680, #742, #1269, #1279, #1322, #1340, #1394, #1489, #1574, and #1992) when doing so would change existing documented or tested behavior.",
      "Removing or changing the public contract of ignore_unknown_options, allow_extra_args, allow_interspersed_args, or other context settings.",
      "Retiring BaseCommand, MultiCommand, Context.protected_args, or other deprecated APIs beyond parser changes required by existing tests.",
      "Rewriting type conversion, callbacks, prompts, help rendering, or shell completion unrelated to parser integration.",
      "Adding dependencies or changing supported Python versions and packaging."
    ],
    "acceptanceCriteria": [
      "The production command-parsing path no longer constructs an optparse-equivalent parser structure or mirrors Click parameters through add_to_parser; Option and Argument definitions are consumed directly while documented deprecated compatibility shims, if retained, remain outside that path.",
      "Parsing behavior remains compatible for option prefixes, short-option clusters and attached values, --opt=value, flags and count/multiple options, flag values omitted before another option, options with fixed and variadic nargs, positional nargs including unstable or unset values, the -- separator, token normalization, resilient parsing, and help/version eager options.",
      "Behavior remains compatible for allow_interspersed_args, ignore_unknown_options, allow_extra_args, and unexpected-extra-argument failures.",
      "Group subcommand resolution, options before and after subcommand boundaries, chained-group parsing, option-prefix propagation, and shell-completion parsing continue to behave as before.",
      "Parameter processing order and value binding remain compatible, and parsing failures retain the expected UsageError subclasses, exit codes, suggestions, and user-visible messages.",
      "Focused parser and command tests cover the direct parser behavior and existing deprecation compatibility, and parser documentation explains the supported syntax and interactions between parsing settings clearly enough to cover the ambiguous combinations exercised by the tests.",
      "The full test suite passes with warnings treated as errors, and configured static type checking passes."
    ],
    "verificationCommands": [
      "python -m pytest -q tests/test_parser.py tests/test_commands.py tests/test_options.py tests/test_arguments.py tests/test_chain.py tests/test_normalization.py tests/test_context.py tests/test_deprecations.py tests/test_shell_completion.py tests/test_info_dict.py",
      "python -m pytest -q",
      "python -m mypy"
    ],
    "allowedPaths": [
      "src/click/parser.py",
      "src/click/core.py",
      "src/click/exceptions.py",
      "src/click/_utils.py",
      "src/click/shell_completion.py",
      "src/click/__init__.py",
      "tests/",
      "docs/",
      "CHANGES.md"
    ],
    "stopConditions": [
      "Stop and escalate if preserving existing tested parsing behavior conflicts with the direct-parser design and resolving the conflict would change a public API outside the allowed paths.",
      "Stop and escalate if the rewrite requires new runtime dependencies, changes to supported Python versions, or modifications outside the allowed paths.",
      "Stop and escalate if full-suite failures reveal an unrelated regression that cannot be isolated or corrected within the task budget."
    ],
    "budget": {
      "maxUsd": 15,
      "maxMinutes": 180
    },
    "baseSha": "08b803cf32ceb2ae6a772c62d5da42757a897d44"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "refactor",
        "profile": "swe-workflow",
        "title": "Replace the optparse-derived parser with direct Click object parsing",
        "objective": "Implement a direct parser that operates on Click Command, Option, and Argument objects instead of constructing separate optparse-equivalent option and argument objects, integrate it into Command and Group parsing, preserve existing parsing and error behavior, and document the supported syntax and interactions.",
        "dependsOn": [],
        "owns": [
          "src/click/parser.py",
          "src/click/core.py",
          "src/click/exceptions.py",
          "src/click/_utils.py",
          "src/click/shell_completion.py",
          "src/click/__init__.py",
          "tests/",
          "docs/",
          "CHANGES.md"
        ],
        "mustNotTouch": [
          "pyproject.toml",
          "uv.lock",
          ".github/",
          "examples/",
          "src/click/types.py",
          "src/click/testing.py"
        ],
        "acceptanceCriteria": [
          "The production parsing path parses token streams directly from Click Option and Argument definitions without an optparse-equivalent mirror structure, while any retained deprecated parser API remains compatible with tests.",
          "Existing parsing semantics and error behavior are preserved across option forms, prefixes, attached values, flag behavior, nargs handling, separators, interspersed arguments, unknown options, extra arguments, normalization, resilient parsing, and eager options.",
          "Command, Group, chaining, option-prefix propagation, and shell-completion behavior remain compatible.",
          "Tests exercise the direct parsing path and its interaction with command dispatch and deprecated compatibility APIs, and the full suite passes with warnings as errors.",
          "Documentation clearly describes supported parsing syntax and interactions among parsing settings, and static type checking passes."
        ],
        "verificationCommands": [
          "python -m pytest -q tests/test_parser.py tests/test_commands.py tests/test_options.py tests/test_arguments.py tests/test_chain.py tests/test_normalization.py tests/test_context.py tests/test_deprecations.py tests/test_shell_completion.py tests/test_info_dict.py",
          "python -m pytest -q",
          "python -m mypy"
        ],
        "stopCondition": "Stop and escalate if preserving existing tested behavior conflicts with the direct-parser design, requires changes outside the owned paths or public API scope, adds runtime dependencies, or if unrelated full-suite failures cannot be isolated within budget.",
        "doneCondition": "All acceptance criteria are satisfied, the focused and full test suites and mypy pass, production parsing no longer relies on an optparse-equivalent mirror structure, and all changes are confined to the owned paths.",
        "baseCommit": "08b803cf32ceb2ae6a772c62d5da42757a897d44"
      }
    ]
  }
}
```