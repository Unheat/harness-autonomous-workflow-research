```json
{
  "goalContract": {
    "id": "click-path-generic-path-type",
    "goal": "Make click.Path generic over its path_type so static type checkers preserve the converted result type through Path.convert and click.prompt without changing runtime behavior.",
    "nonGoals": [
      "Do not redesign ParamType, its input-type parameter, or other click parameter types.",
      "Do not change Path validation, coercion, completion, or runtime return behavior.",
      "Do not add dependencies or alter type-checker configuration and CI files."
    ],
    "acceptanceCriteria": [
      "For Path(path_type=pathlib.Path), mypy and pyright infer pathlib.Path as the result of Path.convert and click.prompt, so the issue's assert_type(path, pathlib.Path) succeeds.",
      "Path(path_type=T) preserves supported value types such as str, bytes, pathlib.Path, and user-defined coercion classes instead of always producing str | bytes | os.PathLike[str].",
      "Unparameterized Path usage remains usable by both type checkers, and existing runtime Path behavior and tests remain unchanged.",
      "Typing regression coverage exercises click.prompt and direct Path conversion, and the documented typing behavior and changelog are updated."
    ],
    "verificationCommands": [
      "uv run --locked --no-default-groups --group typing mypy",
      "uv run --locked --no-default-groups --group typing pyright --ignoreexternal --verifytypes click",
      "uv run --locked --no-default-groups --group tests pytest tests/test_types/test_Path.py tests/test_utils/test_prompt.py"
    ],
    "allowedPaths": [
      "src/click/types.py",
      "src/click/termui.py",
      "tests/typing/",
      "tests/test_types/test_Path.py",
      "tests/test_utils/test_prompt.py",
      "docs/parameter-types.md",
      "CHANGES.md"
    ],
    "stopConditions": [
      "Stop if the required inference cannot be achieved without breaking documented runtime Path behavior or existing ParamType compatibility.",
      "Stop if a fix requires changing files outside the allowed paths, including type-checker configuration or dependencies.",
      "Stop if mypy or pyright still rejects the regression case and resolving it would require an incorrect ignore or cast in tests."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "7944461a80b780d060899c8835acab3c273a04a6"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Make click.Path generic on path_type and preserve inferred result types",
        "objective": "Update click.Path's typing so path_type determines the converted value type through ParamType and click.prompt, add static typing regression assertions for prompt and direct Path conversion, and preserve all runtime and existing typing behavior.",
        "dependsOn": [],
        "owns": [
          "src/click/types.py",
          "src/click/termui.py",
          "tests/typing/",
          "tests/test_types/test_Path.py",
          "tests/test_utils/test_prompt.py",
          "docs/parameter-types.md",
          "CHANGES.md"
        ],
        "mustNotTouch": [
          "pyproject.toml",
          "uv.lock",
          ".github/"
        ],
        "acceptanceCriteria": [
          "click.Path(path_type=pathlib.Path) exposes pathlib.Path as its converted type, and click.prompt with that type satisfies assert_type(..., pathlib.Path) under mypy and pyright.",
          "Static assertions cover at least path_type=str, bytes, pathlib.Path, and a user-defined coercion class for direct Path.convert and Path instance calls.",
          "Unparameterized Path annotations continue to type-check, and all existing runtime Path and prompt tests pass unchanged.",
          "The typing documentation and CHANGES.md describe Path's path_type-sensitive generic behavior."
        ],
        "verificationCommands": [
          "uv run --locked --no-default-groups --group typing mypy",
          "uv run --locked --no-default-groups --group typing pyright --ignoreexternal --verifytypes click",
          "uv run --locked --no-default-groups --group tests pytest tests/test_types/test_Path.py tests/test_utils/test_prompt.py"
        ],
        "stopCondition": "Stop if the implementation requires breaking runtime conversion behavior, cannot satisfy both mypy and pyright without test suppressions, or needs changes outside the owned paths.",
        "doneCondition": "Path is generic over path_type, regression assertions and documentation are updated, and all verification commands pass.",
        "baseCommit": "7944461a80b780d060899c8835acab3c273a04a6"
      }
    ]
  }
}
```