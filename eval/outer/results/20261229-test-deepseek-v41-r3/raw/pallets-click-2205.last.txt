```json
{
  "goalContract": {
    "id": "click-parser-rewrite",
    "goal": "Replace Click's optparse-derived parser and parallel parser object model with a parser that operates directly on Click Context, Command, Option, and Argument objects while preserving existing command-line behavior.",
    "nonGoals": [
      "Removing or breaking support for ignore_unknown_options or other documented Context settings.",
      "Removing the deprecated public parser aliases or BaseCommand and MultiCommand before Click 9.0.",
      "Fixing every issue linked from #2205 or changing unrelated command, type, prompt, or shell-completion APIs.",
      "Introducing new command-line syntax or intentional user-visible parsing changes without documenting and testing them."
    ],
    "acceptanceCriteria": [
      "Active command parsing uses a parser that reads Click Context, Command, Option, and Argument objects directly instead of constructing the optparse-style _Option, _Argument, and _ParsingState object graph.",
      "Existing parsing behavior remains compatible across option forms, clusters and attached values, custom prefixes and token normalization, nargs, flags with optional values, interspersed arguments, unknown options, groups, chained commands, resilient parsing, and reported option prefixes.",
      "Focused tests in tests/test_parser.py exercise parsing of Click objects directly and cover any edge cases affected by the rewrite.",
      "Documentation clarifies parsing syntax, option and argument ordering, and interactions among allow_extra_args, allow_interspersed_args, and ignore_unknown_options.",
      "The full test suite, lint checks, and static type checks pass without introducing unrelated public API changes."
    ],
    "verificationCommands": [
      "python -m pytest -q tests/test_parser.py tests/test_options.py tests/test_arguments.py tests/test_basic.py tests/test_chain.py tests/test_commands.py tests/test_deprecations.py tests/test_imports.py tests/test_shell_completion.py",
      "python -m pytest -q",
      "ruff check --no-fix src/click/parser.py src/click/core.py tests/test_parser.py",
      "mypy src/click/parser.py src/click/core.py"
    ],
    "allowedPaths": [
      "src/click/parser.py",
      "src/click/core.py",
      "src/click/exceptions.py",
      "tests/",
      "docs/options.md",
      "docs/arguments.md",
      "docs/advanced.md",
      "CHANGES.md"
    ],
    "stopConditions": [
      "Preserving a documented behavior requires changing a public API outside the parser integration or removing a feature such as ignore_unknown_options.",
      "The implementation requires edits outside allowedPaths.",
      "A parsing behavior is ambiguous after checking existing tests and documentation; report the competing cases and available evidence.",
      "The same verification failure remains unresolved after two focused implementation attempts."
    ],
    "budget": {
      "maxUsd": 8,
      "maxMinutes": 90
    },
    "baseSha": "08b803cf32ceb2ae6a772c62d5da42757a897d44"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 1,
    "tasks": [
      {
        "id": "parser-rewrite",
        "kind": "refactor",
        "profile": "swe-workflow",
        "title": "Rewrite Click's parser to operate directly on Click objects",
        "objective": "Replace the optparse-derived parsing engine in src/click/parser.py and its registration path in src/click/core.py with a parser that consumes Click Context, Command, Option, and Argument objects directly. Preserve existing parsing behavior and deprecated compatibility exports, add targeted parser tests, and update the documentation of syntax and interacting parsing settings.",
        "dependsOn": [],
        "owns": [
          "src/click/parser.py",
          "src/click/core.py",
          "src/click/exceptions.py",
          "tests/",
          "docs/options.md",
          "docs/arguments.md",
          "docs/advanced.md",
          "CHANGES.md"
        ],
        "mustNotTouch": [
          "src/click/shell_completion.py",
          "src/click/types.py",
          "src/click/testing.py",
          "src/click/termui.py",
          "src/click/_compat.py"
        ],
        "acceptanceCriteria": [
          "Command.parse_args uses a parser that reads Click Parameter objects directly; the optparse-style _Option, _Argument, and _ParsingState registration path is removed from active command parsing or retained only as an unused compatibility shim.",
          "Behavior remains compatible for short and long options, clustered short options, attached values, custom prefixes, token normalization, nargs, flags with optional values, interspersed and non-interspersed arguments, ignore_unknown_options, groups, chained commands, resilient parsing, and option-prefix reporting for shell completion.",
          "Deprecated parser imports and deprecation tests continue to work without warnings-as-errors regressions.",
          "tests/test_parser.py covers direct parsing against Click objects and any parsing edge cases changed or clarified by the implementation.",
          "docs/options.md and docs/arguments.md accurately describe parsing syntax, ordering, and interactions among allow_extra_args, allow_interspersed_args, and ignore_unknown_options.",
          "No unrelated public API changes are introduced."
        ],
        "verificationCommands": [
          "python -m pytest -q tests/test_parser.py tests/test_options.py tests/test_arguments.py tests/test_basic.py tests/test_chain.py tests/test_commands.py tests/test_deprecations.py tests/test_imports.py tests/test_shell_completion.py",
          "python -m pytest -q",
          "ruff check --no-fix src/click/parser.py src/click/core.py tests/test_parser.py",
          "mypy src/click/parser.py src/click/core.py"
        ],
        "stopCondition": "Stop and escalate if compatibility requires an undocumented public API change, if a required edit falls outside owns, if existing tests and documentation leave parsing behavior ambiguous, or if the same verification failure persists after two focused implementation attempts.",
        "doneCondition": "The direct-to-Click parser is integrated into active command parsing, the obsolete parsing path is removed from that flow, documentation and focused tests are updated, and every verification command passes on the lane branch for human review and merge.",
        "baseCommit": "08b803cf32ceb2ae6a772c62d5da42757a897d44"
      }
    ]
  }
}
```