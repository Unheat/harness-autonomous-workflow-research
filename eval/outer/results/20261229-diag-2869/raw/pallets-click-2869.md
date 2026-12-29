```json
{
  "goalContract": {
    "id": "click-edit-pathlike-filename",
    "goal": "Allow click.edit to accept pathlib.Path and other os.PathLike[str] values as filenames while preserving existing text, string filename, and iterable filename behavior.",
    "nonGoals": [
      "Change editor selection, command parsing, or pager behavior",
      "Add pathlib-specific runtime dependencies",
      "Change click.edit return values or temporary-file text editing behavior"
    ],
    "acceptanceCriteria": [
      "click.edit accepts pathlib.Path and os.PathLike[str] values for filename without requiring str() or type casts.",
      "Passing a single pathlib.Path as filename invokes the configured editor on that exact path and returns None.",
      "Existing behavior for str filenames, iterables of str filenames, and text editing remains unchanged.",
      "Mypy and Pyright accept a typed call passing pathlib.Path as click.edit's filename argument.",
      "The relevant termui tests pass."
    ],
    "verificationCommands": [
      "python -m pytest tests/test_termui.py",
      "python -m mypy",
      "pyright --ignoreexternal --verifytypes click"
    ],
    "allowedPaths": [
      "src/click/termui.py",
      "src/click/_termui_impl.py",
      "tests/test_termui.py",
      "tests/typing"
    ],
    "stopConditions": [
      "Supporting PathLike requires changing unrelated termui APIs or tool configuration.",
      "Runtime and static verification cannot both pass within the task scope."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "2103e157683c5e4cadc8ee1838df526a54bde9a4"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 1,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Accept PathLike filenames in click.edit",
        "objective": "Update click.edit's public annotations and runtime filename handling so pathlib.Path and other os.PathLike[str] values are treated as filenames, with matching internal typing and regression coverage for runtime behavior and static typing.",
        "dependsOn": [],
        "owns": [
          "src/click/termui.py",
          "src/click/_termui_impl.py",
          "tests/test_termui.py",
          "tests/typing"
        ],
        "mustNotTouch": [
          "pyproject.toml",
          "src/click/types.py",
          "src/click/utils.py"
        ],
        "acceptanceCriteria": [
          "The filename parameter in click.edit is annotated to accept os.PathLike[str] (including pathlib.Path), str, an iterable of accepted filename values, or None.",
          "A single PathLike filename is passed to the editor as one file rather than being treated as an iterable of characters.",
          "Existing string, iterable-of-string, and text editing behavior is preserved.",
          "Tests cover editing a single pathlib.Path filename and verify the editor receives that path and click.edit returns None.",
          "A typing test calls click.edit(filename=pathlib.Path(...)) and passes mypy and pyright."
        ],
        "verificationCommands": [
          "python -m pytest tests/test_termui.py",
          "python -m mypy",
          "pyright --ignoreexternal --verifytypes click"
        ],
        "stopCondition": "Stop and report if the fix requires changing unrelated editor, pager, or public APIs, or if static and runtime verification cannot both succeed within the assigned paths.",
        "doneCondition": "click.edit accepts PathLike filenames at runtime and in its type signatures; regression and typing coverage passes the listed verification commands.",
        "baseCommit": "2103e157683c5e4cadc8ee1838df526a54bde9a4"
      }
    ]
  }
}
```