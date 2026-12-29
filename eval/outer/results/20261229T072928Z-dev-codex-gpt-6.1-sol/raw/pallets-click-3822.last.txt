```json
{
  "goalContract": {
    "id": "click-3822",
    "goal": "Make click.Path generic on its path_type so converted values and click.prompt results retain the selected concrete path type.",
    "nonGoals": [
      "Change runtime path conversion, validation, or shell completion behavior.",
      "Redesign prompt overloads or unrelated ParamType subclasses.",
      "Enable stricter type checker settings globally or add ty as a dependency."
    ],
    "acceptanceCriteria": [
      "Mypy and pyright accept the issue's assert_type(path, pathlib.Path) example with an intermediate click.Path(file_okay=False, path_type=pathlib.Path) variable.",
      "Explicit path_type=str, path_type=bytes, and path_type=pathlib.Path infer their respective output types through Path.convert, Path.coerce_path_result, inherited instance calls, and click.prompt.",
      "Omitting path_type or explicitly passing None remains supported with a sound fallback type that accounts for existing pass-through behavior.",
      "Existing path conversion and validation tests pass, including bytes dash handling, filesystem encoding, and symlink resolution.",
      "The change remains compatible with Python 3.10 and introduces no runtime dependency on typing_extensions.",
      "Repository mypy and pyright checks pass without weakening their configuration, and the fix is recorded under the unreleased changelog."
    ],
    "verificationCommands": [
      "uv run --offline --locked mypy",
      "uv run --offline --locked pyright",
      "uv run --offline --locked pyright --ignoreexternal --verifytypes click",
      "uv run --offline --locked pytest tests/test_types/test_Path.py tests/test_utils/test_prompt.py tests/test_arguments.py tests/test_basic.py tests/test_shell_completion.py",
      "uv run --offline --locked pytest"
    ],
    "allowedPaths": [
      "src/click/types.py",
      "tests/typing/typing_prompt.py",
      "tests/typing/typing_path.py",
      "tests/test_types/test_Path.py",
      "CHANGES.md"
    ],
    "stopConditions": [
      "Required changes extend beyond the allowed paths or require changing established runtime path behavior.",
      "A sound default or explicit path_type inference cannot be implemented within the existing Python compatibility policy.",
      "Required verification tools or dependencies are unavailable offline.",
      "A worker is blocked, a required gate rejects at its retry cap, or the time or cost budget is exhausted."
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
        "title": "Preserve path_type inference throughout click.Path",
        "objective": "Fix the hard-coded output union on Path in src/click/types.py by carrying a constructor-inferred path type through its ParamType specialization, stored converter, coerce_path_result, and convert annotations. Add static regressions following tests/typing/typing_prompt.py, runtime coverage in tests/test_types/test_Path.py where needed, and an unreleased changelog entry. Keep implementation and dependent regression coverage in one lane.",
        "dependsOn": [],
        "owns": [
          "src/click/types.py",
          "tests/typing/typing_prompt.py",
          "tests/typing/typing_path.py",
          "tests/test_types/test_Path.py",
          "CHANGES.md"
        ],
        "mustNotTouch": [
          "src/click/termui.py",
          "src/click/core.py",
          "pyproject.toml",
          "uv.lock",
          ".github",
          "docs"
        ],
        "acceptanceCriteria": [
          "A static regression reproduces the issue with an intermediate Path instance and fails on the base commit under mypy and pyright before the fix.",
          "Static assertions cover explicit str, bytes, and pathlib.Path output types for convert, coerce_path_result, inherited instance calls, and prompt; calling a Path instance with None still infers None.",
          "Default construction and explicit path_type=None remain usable without an unresolved generic parameter or an unsound narrowing of existing pass-through results.",
          "Generic implementation and constructor inference work under the repository's Python 3.10 checker configuration without a runtime typing_extensions dependency.",
          "Existing runtime path behavior remains unchanged, including conversion on missing-path and allow_dash branches; focused tests cover concrete result types where current equality-only assertions are insufficient.",
          "All listed verification commands pass without suppressing regressions or weakening type checker settings.",
          "CHANGES.md records the typing fix under Version 8.5.1 with issue 3822."
        ],
        "verificationCommands": [
          "uv run --offline --locked mypy",
          "uv run --offline --locked pyright",
          "uv run --offline --locked pyright --ignoreexternal --verifytypes click",
          "uv run --offline --locked pytest tests/test_types/test_Path.py tests/test_utils/test_prompt.py tests/test_arguments.py tests/test_basic.py tests/test_shell_completion.py",
          "uv run --offline --locked pytest"
        ],
        "stopCondition": "Stop and escalate if the fix requires edits outside the lease, changes runtime path semantics, cannot preserve Python compatibility, requires unavailable offline dependencies, reaches a gate retry cap, or exhausts the goal budget.",
        "doneCondition": "The static regression is demonstrated failing before the fix and passing afterward, acceptance criteria and verification commands pass with recorded evidence, required profile gates accept, and the lane is merge_queued for human review without merging.",
        "baseCommit": "7944461a80b780d060899c8835acab3c273a04a6"
      }
    ]
  }
}
```