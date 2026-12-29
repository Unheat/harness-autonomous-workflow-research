```json
{
  "goalContract": {
    "id": "click-parser-rewrite-2205",
    "goal": "Rewrite Click's optparse-derived parser scaffolding so parsing operates directly on Click command, option, and argument objects while preserving command-line behavior and documented compatibility.",
    "nonGoals": [
      "Do not change Click's option or argument declaration APIs or introduce new command-line syntax.",
      "Do not change parameter type conversion, prompting, callback invocation, or command result semantics.",
      "Do not remove documented context settings such as ignore_unknown_options; preserving forwarding of unknown options is required.",
      "Do not remove deprecated parser or command aliases in this change."
    ],
    "acceptanceCriteria": [
      "Normal command parsing operates directly over Click Command, Option, and Argument metadata instead of constructing a parallel optparse-style model of parser option and argument objects.",
      "Token recognition and value collection are separated cleanly from parameter processing while preserving eager option ordering, defaults, parameter sources, and resilient parsing behavior.",
      "Existing parsing behavior is preserved for long and short options, bundled short options, attached values, '--', interspersed arguments, nargs, multiple, count, flags, optional flag values, custom prefixes, token normalization, and unknown-option forwarding.",
      "Group and chained-command parsing, shell completion argument flow, and the deprecated _OptionParser compatibility surface continue to work with the existing warning behavior.",
      "Regression tests cover direct-object parsing and ambiguous parsing-setting interactions, and parser syntax and setting interactions are clearly documented.",
      "The targeted parser-related suites and the full test suite pass under the repository's warnings-as-errors configuration."
    ],
    "verificationCommands": [
      "python -m pytest -q tests/test_parser.py tests/test_options.py tests/test_arguments.py tests/test_commands.py tests/test_basic.py tests/test_chain.py tests/test_shell_completion.py tests/test_deprecations.py",
      "python -m pytest -q",
      "python -m ruff check src/click/parser.py src/click/core.py src/click/shell_completion.py tests/test_parser.py"
    ],
    "allowedPaths": [
      "src/click/parser.py",
      "src/click/core.py",
      "src/click/__init__.py",
      "src/click/shell_completion.py",
      "tests/test_parser.py",
      "tests/test_options.py",
      "tests/test_arguments.py",
      "tests/test_commands.py",
      "tests/test_basic.py",
      "tests/test_chain.py",
      "tests/test_shell_completion.py",
      "tests/test_deprecations.py",
      "docs/options.md",
      "docs/arguments.md",
      "docs/advanced.md"
    ],
    "stopConditions": [
      "Stop if direct parsing cannot preserve a tested extension or public contract, including Command.make_parser, Parameter.add_to_parser, custom Command.parse_args, resilient_parsing, or shell completion, without an unapproved API break.",
      "Stop if behavior parity tests expose an ambiguous intended behavior that is not established by the issue, documentation, or existing tests.",
      "Stop after two failed repair attempts on the same failing parsing behavior, or if failures occur outside the allowed paths and are attributable to the parser rewrite."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "08b803cf32ceb2ae6a772c62d5da42757a897d44"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 1,
    "tasks": [
      {
        "id": "task-1",
        "kind": "refactor",
        "profile": "swe-workflow",
        "title": "Rewrite parser around Click parameter objects",
        "objective": "Replace the optparse-derived _Option, _Argument, _ParsingState, and _OptionParser model used for normal command parsing with a parser that reads Click Command, Option, and Argument objects directly. Separate token matching and value collection from parameter processing, preserve command/group/chaining and shell-completion behavior, retain the deprecated compatibility surface required by tests, add regression coverage for parsing-setting interactions, and clarify the documented parsing grammar and option interactions.",
        "dependsOn": [],
        "owns": [
          "src/click/parser.py",
          "src/click/core.py",
          "src/click/__init__.py",
          "src/click/shell_completion.py",
          "tests/test_parser.py",
          "tests/test_options.py",
          "tests/test_arguments.py",
          "tests/test_commands.py",
          "tests/test_basic.py",
          "tests/test_chain.py",
          "tests/test_shell_completion.py",
          "tests/test_deprecations.py",
          "docs/options.md",
          "docs/arguments.md",
          "docs/advanced.md"
        ],
        "mustNotTouch": [
          "pyproject.toml",
          "uv.lock",
          "src/click/types.py",
          "tests/typing"
        ],
        "acceptanceCriteria": [
          "Normal Command parsing no longer builds a parallel optparse-derived option, argument, and parsing-state model; it reads Click parameter objects directly and returns raw parsed values and encounter order to the processing pipeline.",
          "Behavior parity tests cover long and short options, short-option bundling, attached values, '--', interspersed arguments, nargs and repeated parameters, flags and optional flag values, custom prefixes, normalization, unknown-option forwarding, groups, chains, resilient parsing, and shell completion.",
          "The three context parsing settings, including ignore_unknown_options and allow_extra_args, retain their documented behavior, and deprecated parser APIs remain available with their existing deprecation warnings.",
          "Regression tests in tests/test_parser.py exercise direct-object parsing and ambiguous combinations of parsing settings and option names.",
          "Parsing syntax and interactions between options, arguments, prefixes, and context settings are documented clearly enough to explain ambiguous cases.",
          "Targeted parser-related tests, the full pytest suite, and ruff checks pass."
        ],
        "verificationCommands": [
          "python -m pytest -q tests/test_parser.py tests/test_options.py tests/test_arguments.py tests/test_commands.py tests/test_basic.py tests/test_chain.py tests/test_shell_completion.py tests/test_deprecations.py",
          "python -m pytest -q",
          "python -m ruff check src/click/parser.py src/click/core.py src/click/shell_completion.py tests/test_parser.py"
        ],
        "stopCondition": "Stop if a tested public or extension contract cannot be preserved without an unapproved API break; if the required behavior is ambiguous after checking the issue, docs, and tests; or after two unsuccessful repair attempts on the same failing behavior.",
        "doneCondition": "Normal parsing reads Click objects directly without constructing the old parser mirror model, compatibility and regression tests pass, documentation describes the parsed syntax and setting interactions, and all verification commands pass with changes confined to the owned paths.",
        "baseCommit": "08b803cf32ceb2ae6a772c62d5da42757a897d44"
      }
    ]
  }
}
```